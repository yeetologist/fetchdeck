//! Optional `yt-dlp` subprocess backend for media pages no plugin handles.

use std::collections::BTreeMap;
use std::process::Stdio;
use std::time::Duration;

use serde::Deserialize;

use crate::{OnlineCheckResult, OnlineState, PluginError, ResolvedDownload};

/// Media extraction regularly takes longer than a JS plugin call.
const TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Deserialize)]
struct Info {
    url: String,
    title: Option<String>,
    ext: Option<String>,
    filesize: Option<u64>,
    filesize_approx: Option<u64>,
    #[serde(default)]
    http_headers: BTreeMap<String, String>,
}

impl Info {
    fn filename(&self) -> Option<String> {
        let name = format!("{}.{}", self.title.as_deref()?, self.ext.as_deref()?);
        Some(
            name.chars()
                .map(|c| {
                    if "/\\:*?\"<>|".contains(c) || c.is_control() {
                        '_'
                    } else {
                        c
                    }
                })
                .collect(),
        )
    }
}

#[must_use]
pub fn available() -> bool {
    let exe = format!("yt-dlp{}", std::env::consts::EXE_SUFFIX);
    std::env::var_os("PATH")
        .is_some_and(|path| std::env::split_paths(&path).any(|dir| dir.join(&exe).is_file()))
}

fn parse_info(json: &[u8]) -> Result<Info, PluginError> {
    serde_json::from_slice(json).map_err(|e| PluginError::InvalidResult(format!("yt-dlp: {e}")))
}

/// `-f b` = best single pre-merged format (no ffmpeg merge); `--ignore-config` keeps the
/// user's own yt-dlp options and cookies out of `FetchDeck`.
async fn probe(url: &str) -> Result<Info, PluginError> {
    let run = tokio::process::Command::new("yt-dlp")
        .args([
            "--ignore-config",
            "-J",
            "--no-playlist",
            "-f",
            "b",
            "--",
            url,
        ])
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(TIMEOUT, run)
        .await
        .map_err(|_| PluginError::Timeout)?
        .map_err(|e| PluginError::Execution(format!("yt-dlp: {e}")))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(PluginError::Execution(format!("yt-dlp: {}", stderr.trim())));
    }
    parse_info(&out.stdout)
}

pub async fn check_online(url: &str) -> Result<OnlineCheckResult, PluginError> {
    let info = probe(url).await?;
    Ok(OnlineCheckResult {
        state: OnlineState::Online,
        filename: info.filename(),
        size_bytes: info.filesize.or(info.filesize_approx),
    })
}

pub async fn resolve_download(url: &str) -> Result<ResolvedDownload, PluginError> {
    let info = probe(url).await?;
    let filename = info.filename();
    Ok(ResolvedDownload {
        url: info.url,
        filename,
        headers: info.http_headers,
        cipher: None,
        hls: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_single_format_info() {
        let json = br#"{"url":"https://cdn.example/v.mp4","title":"A/B: clip","ext":"mp4","filesize":null,"filesize_approx":1234,"http_headers":{"User-Agent":"UA"},"formats":[]}"#;
        let info = parse_info(json).expect("parse");
        assert_eq!(info.filename().as_deref(), Some("A_B_ clip.mp4"));
        assert_eq!(info.filesize.or(info.filesize_approx), Some(1234));
        assert_eq!(
            info.http_headers.get("User-Agent").map(String::as_str),
            Some("UA")
        );
        assert!(parse_info(b"{}").is_err());
    }
}
