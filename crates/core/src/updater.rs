//! Silent signed plugin-channel updater (ADR-029).

use std::collections::HashSet;
use std::path::Path;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use url::Url;

const PRODUCTION_INDEX_URL: &str = "https://yeetologist.github.io/fetchdeck/plugins/index.json";
/// Raw Ed25519 public key of the production channel.
const PRODUCTION_PUBLIC_KEY: [u8; 32] = [
    179, 27, 233, 182, 245, 28, 168, 136, 123, 24, 119, 72, 249, 12, 230, 3, 23, 112, 88, 175, 139,
    3, 7, 190, 186, 184, 252, 65, 158, 138, 161, 208,
];
const MAX_INDEX_BYTES: usize = 1 << 20;
const MAX_BUNDLE_BYTES: usize = 8 << 20;
const STATE_FILE: &str = ".installed.json";

#[derive(Debug, Error)]
pub enum UpdateError {
    #[error(transparent)]
    Http(#[from] reqwest::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Url(#[from] url::ParseError),
    #[error("plugin channel rejected: {0}")]
    Rejected(String),
}

fn reject(msg: impl Into<String>) -> UpdateError {
    UpdateError::Rejected(msg.into())
}

/// Where the signed index lives and the key it must be signed with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginChannel {
    pub index_url: Url,
    pub public_key: [u8; 32],
}

impl PluginChannel {
    pub fn production() -> Result<Self, UpdateError> {
        Ok(Self {
            index_url: Url::parse(PRODUCTION_INDEX_URL)?,
            public_key: PRODUCTION_PUBLIC_KEY,
        })
    }
}

/// File names touched by one update run.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateReport {
    pub installed: Vec<String>,
    pub updated: Vec<String>,
    pub removed: Vec<String>,
    /// Entries needing a newer `HOST_API` than this build has.
    pub skipped: Vec<String>,
}

impl UpdateReport {
    /// One-line counts, e.g. "3 installed, 1 updated, 0 removed, 0 skipped".
    #[must_use]
    pub fn summary(&self) -> String {
        format!(
            "{} installed, {} updated, {} removed, {} skipped",
            self.installed.len(),
            self.updated.len(),
            self.removed.len(),
            self.skipped.len()
        )
    }
}

#[derive(Deserialize)]
struct Index {
    schema: u32,
    sequence: u64,
    plugins: Vec<Entry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    file: String,
    sha256: String,
    size: u64,
    #[serde(default = "default_min_host_api")]
    min_host_api: u32,
}

const fn default_min_host_api() -> u32 {
    1
}

#[derive(Default, Serialize, Deserialize)]
struct Installed {
    sequence: u64,
    files: Vec<String>,
}

/// Mirrors `^[a-z0-9][a-z0-9._-]*\.js$`: a plain basename the host will load.
fn valid_file_name(name: &str) -> bool {
    name.strip_suffix(".js").is_some_and(|stem| {
        stem.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
            && stem.chars().all(|c| {
                c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-')
            })
    })
}

async fn fetch(request: reqwest::RequestBuilder, cap: usize) -> Result<Vec<u8>, UpdateError> {
    let mut response = request.send().await?.error_for_status()?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if body.len() + chunk.len() > cap {
            return Err(reject("response exceeds size limit"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// Writes via a temp name the host never loads (not `*.js`), then renames over `target`.
async fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), UpdateError> {
    let mut tmp = target.as_os_str().to_owned();
    tmp.push(".tmp");
    tokio::fs::write(&tmp, bytes).await?;
    tokio::fs::rename(&tmp, target).await?;
    Ok(())
}

async fn load_state(dir: &Path) -> Result<Installed, UpdateError> {
    match tokio::fs::read(dir.join(STATE_FILE)).await {
        // A corrupt state file must not block updates forever; start over from an empty one.
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).unwrap_or_default()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Installed::default()),
        Err(err) => Err(err.into()),
    }
}

/// Fetches the index and signature and checks everything before any file is written.
async fn fetch_verified_index(
    http: &reqwest::Client,
    channel: &PluginChannel,
    state: &Installed,
) -> Result<Index, UpdateError> {
    let mut sig_url = channel.index_url.clone();
    sig_url.set_path(&format!("{}.sig", channel.index_url.path()));
    let bytes = fetch(http.get(channel.index_url.clone()), MAX_INDEX_BYTES).await?;
    let sig_text = fetch(http.get(sig_url), 1024).await?;
    let sig = BASE64_STANDARD
        .decode(sig_text.trim_ascii())
        .map_err(|_| reject("signature is not base64"))?;
    let sig = Signature::from_slice(&sig).map_err(|_| reject("malformed signature"))?;
    VerifyingKey::from_bytes(&channel.public_key)
        .and_then(|key| key.verify_strict(&bytes, &sig))
        .map_err(|_| reject("bad signature"))?;
    let index: Index = serde_json::from_slice(&bytes)?;
    if index.schema != 1 {
        return Err(reject(format!("unsupported schema {}", index.schema)));
    }
    if index.sequence < state.sequence {
        return Err(reject(format!(
            "sequence {} is older than installed {}",
            index.sequence, state.sequence
        )));
    }
    if let Some(bad) = index.plugins.iter().find(|e| !valid_file_name(&e.file)) {
        return Err(reject(format!("invalid file name {:?}", bad.file)));
    }
    Ok(index)
}

/// Installs or replaces changed bundles from `channel` in `dir` and removes ones the updater
/// installed that left the index. Files it never installed are left alone.
pub async fn update_plugins(
    http: &reqwest::Client,
    channel: &PluginChannel,
    dir: &Path,
) -> Result<UpdateReport, UpdateError> {
    let state = load_state(dir).await?;
    let index = fetch_verified_index(http, channel, &state).await?;
    tokio::fs::create_dir_all(dir).await?;
    let mut report = UpdateReport::default();
    let mut files = Vec::new();
    for entry in &index.plugins {
        let target = dir.join(&entry.file);
        if entry.min_host_api > fetchdeck_plugin_rt::HOST_API {
            report.skipped.push(entry.file.clone());
            // Keep tracking an older copy we installed so it can still be removed later.
            if state.files.contains(&entry.file) {
                files.push(entry.file.clone());
            }
            continue;
        }
        files.push(entry.file.clone());
        let existing = tokio::fs::read(&target).await.ok();
        if existing.as_deref().map(sha256_hex).as_ref() == Some(&entry.sha256) {
            continue;
        }
        let bundle = fetch(
            http.get(channel.index_url.join(&entry.file)?),
            MAX_BUNDLE_BYTES,
        )
        .await?;
        if bundle.len() as u64 != entry.size || sha256_hex(&bundle) != entry.sha256 {
            return Err(reject(format!("{} does not match the index", entry.file)));
        }
        write_atomic(&target, &bundle).await?;
        if existing.is_some() {
            report.updated.push(entry.file.clone());
        } else {
            report.installed.push(entry.file.clone());
        }
    }
    let listed: HashSet<&str> = index.plugins.iter().map(|e| e.file.as_str()).collect();
    for old in state.files.iter().filter(|f| !listed.contains(f.as_str())) {
        // Names come from our own state file, but re-check before deleting anything.
        if !valid_file_name(old) {
            continue;
        }
        match tokio::fs::remove_file(dir.join(old)).await {
            Ok(()) => report.removed.push(old.clone()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
    }
    let state = Installed {
        sequence: index.sequence,
        files,
    };
    write_atomic(&dir.join(STATE_FILE), &serde_json::to_vec(&state)?).await?;
    Ok(report)
}

/// GitHub API endpoint of the app release channel (ADR-029).
pub const PRODUCTION_RELEASES_URL: &str =
    "https://api.github.com/repos/yeetologist/fetchdeck/releases/latest";
const MAX_RELEASE_BYTES: usize = 256 << 10;

/// A published app release newer than this build.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppRelease {
    pub version: String,
    /// Release page to open in the browser.
    pub url: String,
}

#[derive(Deserialize)]
struct LatestRelease {
    tag_name: String,
    html_url: String,
}

/// `major.minor.patch` as numbers; any other shape is `None`.
fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let mut parts = v.split('.').map(|p| p.parse::<u64>().ok());
    let version = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(version)
}

fn is_newer(candidate: &str, current: &str) -> bool {
    matches!((parse_version(candidate), parse_version(current)), (Some(a), Some(b)) if a > b)
}

/// Checks the release channel; `Some` only when its latest release is newer than this build.
pub async fn latest_release(
    http: &reqwest::Client,
    api_url: &Url,
) -> Result<Option<AppRelease>, UpdateError> {
    let request = http
        .get(api_url.clone())
        .header(
            reqwest::header::USER_AGENT,
            concat!("fetchdeck/", env!("CARGO_PKG_VERSION")),
        )
        .header(reqwest::header::ACCEPT, "application/vnd.github+json");
    let body = match fetch(request, MAX_RELEASE_BYTES).await {
        Ok(body) => body,
        // No release published yet.
        Err(UpdateError::Http(err)) if err.status() == Some(reqwest::StatusCode::NOT_FOUND) => {
            return Ok(None);
        }
        Err(err) => return Err(err),
    };
    let release: LatestRelease = serde_json::from_slice(&body)?;
    let version = release.tag_name.trim_start_matches('v');
    Ok(
        is_newer(version, env!("CARGO_PKG_VERSION")).then(|| AppRelease {
            version: version.to_owned(),
            url: release.html_url,
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_versions_compare_numerically() {
        assert!(is_newer("0.1.1", "0.1.0"));
        assert!(is_newer("0.10.0", "0.9.9"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("0.0.9", "0.1.0"));
        assert!(!is_newer("garbage", "0.1.0"));
        assert!(!is_newer("1.0.0-rc.1", "0.1.0"));
        assert!(!is_newer("1.0", "0.1.0"));
    }

    #[test]
    fn production_key_matches_published_base64() {
        let key = BASE64_STANDARD
            .decode("sxvptvUcqIh7GHdI+QzmAxdwWK+LAwe+urj8QZ6KodA=")
            .expect("base64");
        assert_eq!(key, PRODUCTION_PUBLIC_KEY);
        assert!(PluginChannel::production().is_ok());
    }

    #[test]
    fn file_names_are_plain_basenames() {
        for ok in ["bunkr.js", "0x.js", "a.b-c_d.js"] {
            assert!(valid_file_name(ok), "{ok}");
        }
        for bad in [
            "../x.js", "a/b.js", "a\\b.js", ".x.js", "X.js", "x.mjs", ".js", "x.js.tmp",
        ] {
            assert!(!valid_file_name(bad), "{bad}");
        }
    }
}
