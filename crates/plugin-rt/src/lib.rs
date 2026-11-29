//! Sandboxed `QuickJS` plugin host (ADR-004, ADR-011, ADR-012) with an optional `yt-dlp` fallback.

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};
use thiserror::Error;

mod host;
mod net;
pub mod ytdlp;

pub use host::{HostConfig, QuickJsHost};

/// Metadata declared by a TypeScript-authored plugin bundle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: PluginKind,
    pub url_patterns: Vec<String>,
    /// Populated by the host from `typeof plugin.login === "function"` at load time.
    #[serde(default)]
    pub supports_accounts: bool,
}

/// Plaintext account credentials passed transiently to a matching hoster plugin (ADR-021).
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Credentials {
    pub username: String,
    pub password: String,
}

impl fmt::Debug for Credentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Credentials")
            .field("username", &self.username)
            .field("password", &"[REDACTED]")
            .finish()
    }
}

/// Result returned by a hoster plugin's optional `login` method.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    pub valid: bool,
    #[serde(default)]
    pub premium: Option<bool>,
    #[serde(default)]
    pub expires_at: Option<i64>,
    #[serde(default)]
    pub traffic_left_bytes: Option<u64>,
}

/// Account-specific failure class raised via the SDK's `accountError` helper.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountErrorKind {
    Invalid,
    Quota,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PluginKind {
    Hoster,
    Decrypter,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OnlineState {
    Online,
    Offline,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineCheckResult {
    pub state: OnlineState,
    pub filename: Option<String>,
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedDownload {
    pub url: String,
    pub filename: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
}

#[derive(Debug, Error)]
pub enum PluginError {
    #[error("plugin execution failed: {0}")]
    Execution(String),
    #[error("plugin call exceeded its time limit")]
    Timeout,
    #[error("plugin exceeded its memory limit")]
    OutOfMemory,
    #[error("plugin returned an invalid result: {0}")]
    InvalidResult(String),
    #[error("no plugin handles {0}")]
    NoPlugin(String),
    #[error("http client error: {0}")]
    Http(String),
    #[error("account error ({kind:?}): {message}")]
    Account {
        kind: AccountErrorKind,
        message: String,
    },
}
