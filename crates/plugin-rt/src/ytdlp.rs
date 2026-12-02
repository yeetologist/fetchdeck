//! Optional `yt-dlp` subprocess backend for media pages no plugin handles.

use std::collections::BTreeMap;
use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;

use crate::{OnlineCheckResult, OnlineState, PluginError, ResolvedDownload};

/// Media extraction regularly takes longer than a JS plugin call.
const TIMEOUT: Duration = Duration::from_secs(60);
/// Upper bound on waiting for a site-required `available_at` timestamp (e.g. pre-roll ad).
const MAX_AVAILABLE_WAIT: Duration = Duration::from_secs(60);
/// Extra margin to cover integer-second truncation in `yt-dlp`'s `available_at`.
const AVAILABLE_AT_BUFFER: Duration = Duration::from_secs(1);

#[derive(Debug, Deserialize)]
struct RequestedDownload {
    available_at: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct Info {
    url: String,
    title: Option<String>,
    ext: Option<String>,
    filesize: Option<u64>,
    filesize_approx: Option<u64>,
    available_at: Option<f64>,
    #[serde(default)]
    requested_downloads: Vec<RequestedDownload>,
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

    fn available_at(&self) -> Option<f64> {
        self.available_at.or_else(|| {
            self.requested_downloads
                .first()
                .and_then(|d| d.available_at)
        })
    }
}

fn wait_until_available(
    available_at: Option<f64>,
    now_unix: f64,
) -> Result<Option<Duration>, PluginError> {
    let Some(ts) = available_at.filter(|ts| ts.is_finite() && *ts > now_unix) else {
        return Ok(None);
    };
    let delta = ts - now_unix;
    if delta > MAX_AVAILABLE_WAIT.as_secs_f64() {
        return Err(PluginError::Execution(format!(
            "yt-dlp: media not available for {delta:.0}s (exceeds {}s limit)",
            MAX_AVAILABLE_WAIT.as_secs()
        )));
    }
    Ok(Some(Duration::from_secs_f64(delta) + AVAILABLE_AT_BUFFER))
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

/// Result of a `yt-dlp` online check, including the resolved media URL and headers
/// so callers can `HEAD`-probe non-HLS streams when `filesize` is absent.
#[derive(Debug, Clone)]
pub struct OnlineProbe {
    pub check: OnlineCheckResult,
    pub url: String,
    pub headers: BTreeMap<String, String>,
}

pub async fn probe_online(url: &str) -> Result<OnlineProbe, PluginError> {
    let info = probe(url).await?;
    Ok(OnlineProbe {
        check: OnlineCheckResult {
            state: OnlineState::Online,
            filename: info.filename(),
            size_bytes: info.filesize.or(info.filesize_approx),
        },
        url: info.url,
        headers: info.http_headers,
    })
}

pub async fn check_online(url: &str) -> Result<OnlineCheckResult, PluginError> {
    Ok(probe_online(url).await?.check)
}

pub async fn resolve_download(url: &str) -> Result<ResolvedDownload, PluginError> {
    let info = probe(url).await?;
    let now_unix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64();
    if let Some(wait) = wait_until_available(info.available_at(), now_unix)? {
        tokio::time::sleep(wait).await;
    }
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

    #[test]
    fn parses_available_at_top_level_and_fallback() {
        let top_int =
            parse_info(br#"{"url":"https://cdn.example/v.mp4","available_at":1700000005}"#)
                .expect("top int");
        assert_eq!(top_int.available_at(), Some(1_700_000_005.0));

        let top_float =
            parse_info(br#"{"url":"https://cdn.example/v.mp4","available_at":1700000005.5}"#)
                .expect("top float");
        assert_eq!(top_float.available_at(), Some(1_700_000_005.5));

        let fallback = parse_info(
            br#"{"url":"https://cdn.example/v.mp4","requested_downloads":[{"available_at":1700000010}]}"#,
        )
        .expect("fallback");
        assert_eq!(fallback.available_at(), Some(1_700_000_010.0));

        let absent = parse_info(br#"{"url":"https://cdn.example/v.mp4"}"#).expect("absent");
        assert_eq!(absent.available_at(), None);
    }

    #[test]
    fn wait_until_available_bounds() {
        let now = 1_700_000_000.0;
        assert_eq!(wait_until_available(None, now).expect("none"), None);
        assert_eq!(
            wait_until_available(Some(now - 5.0), now).expect("past"),
            None
        );
        assert_eq!(wait_until_available(Some(now), now).expect("equal"), None);
        assert_eq!(
            wait_until_available(Some(f64::NAN), now).expect("nan"),
            None
        );
        assert_eq!(
            wait_until_available(Some(f64::INFINITY), now).expect("inf"),
            None
        );
        assert_eq!(
            wait_until_available(Some(now + 5.0), now).expect("within cap"),
            Some(Duration::from_secs(6))
        );
        assert_eq!(
            wait_until_available(Some(now + 60.0), now).expect("at cap"),
            Some(Duration::from_secs(61))
        );
        let err = wait_until_available(Some(now + 61.0), now).expect_err("over cap");
        assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
    }
}
