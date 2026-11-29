use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Metadata declared by a TypeScript-authored plugin bundle (ADR-011, ADR-012).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: PluginKind,
    pub url_patterns: Vec<String>,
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
pub struct OnlineCheckResult {
    pub state: OnlineState,
    pub filename: Option<String>,
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedDownload {
    pub url: String,
    pub filename: Option<String>,
    pub headers: Vec<(String, String)>,
}

#[derive(Debug, Error)]
pub enum PluginError {
    #[error("plugin runtime not yet initialized: {0}")]
    NotInitialized(String),
    #[error("plugin execution failed: {0}")]
    Execution(String),
}

/// Host contract implemented by the embedded `rquickjs` runtime in Wave 2 (`unit-09`).
pub trait PluginRuntime: Send + Sync {
    fn list_plugins(&self) -> Vec<PluginManifest>;
    fn check_online(&self, plugin_id: &str, url: &str) -> Result<OnlineCheckResult, PluginError>;
    fn resolve_download(&self, plugin_id: &str, url: &str)
    -> Result<ResolvedDownload, PluginError>;
    fn decrypt_links(&self, plugin_id: &str, url: &str) -> Result<Vec<String>, PluginError>;
}
