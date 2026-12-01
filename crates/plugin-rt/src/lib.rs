//! Sandboxed `QuickJS` plugin host (ADR-004, ADR-011, ADR-012) with an optional `yt-dlp` fallback.

use std::collections::BTreeMap;
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use thiserror::Error;

mod host;
mod jseval;
mod net;
pub mod ytdlp;

pub use host::{HostConfig, ProxySlot, QuickJsHost};
pub use jseval::eval_key_function;

/// Host plugin API level; raised whenever `HostContext` gains a feature (ADR-029).
pub const HOST_API: u32 = 2;

fn default_min_host_api() -> u32 {
    1
}

/// CAPTCHA challenge presented by a plugin via `ctx.captcha.solve(challenge)` (ADR-022).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CaptchaChallenge {
    Image {
        mime: String,
        #[serde(alias = "dataBase64")]
        data_base64: String,
        #[serde(default)]
        hint: Option<String>,
    },
    Token {
        provider: String,
        #[serde(alias = "siteKey")]
        site_key: String,
        #[serde(alias = "pageUrl")]
        page_url: String,
    },
}

/// Async callback invoked when a plugin requests a CAPTCHA solution.
///
/// The solver must eventually resolve; the plugin host does not bound the wait
/// (the core enforces challenge expiry).
pub type CaptchaSolver = Arc<
    dyn Fn(String, CaptchaChallenge) -> Pin<Box<dyn Future<Output = Result<String, String>> + Send>>
        + Send
        + Sync,
>;

/// Picks the proxy URL for a request URL at call time, so edits apply without new clients.
pub type ProxySelector = Arc<dyn Fn(&url::Url) -> Option<url::Url> + Send + Sync>;

/// Metadata declared by a TypeScript-authored plugin bundle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: PluginKind,
    pub url_patterns: Vec<String>,
    /// Lowest `HOST_API` this bundle runs on; newer bundles are refused at load.
    #[serde(default = "default_min_host_api")]
    pub min_host_api: u32,
    /// Populated by the host from `typeof plugin.login === "function"` at load time.
    #[serde(default)]
    pub supports_accounts: bool,
    /// Media-site plugin: `yt-dlp` resolves first when installed, this plugin is the fallback.
    #[serde(default)]
    pub prefer_ytdlp: bool,
}

/// Plaintext account credentials passed transiently to a matching hoster plugin (ADR-021).
#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Credentials {
    pub username: String,
    pub password: String,
    /// Session stored from the last `login`; serialized only when present (`undefined` in JS).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
}

impl fmt::Debug for Credentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Credentials")
            .field("username", &self.username)
            .field("password", &"[REDACTED]")
            .field("session", &self.session.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

/// Result returned by a hoster plugin's optional `login` method.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    pub valid: bool,
    #[serde(default)]
    pub premium: Option<bool>,
    #[serde(default)]
    pub expires_at: Option<i64>,
    #[serde(default)]
    pub traffic_left_bytes: Option<u64>,
    /// Opaque session (cookies, token) the core seals and hands back as `account.session`.
    #[serde(default)]
    pub session: Option<String>,
    /// Multihost plugins: bare domains this account can fetch (ADR-030); empty for hosters.
    #[serde(default)]
    pub hosts: Vec<String>,
}

impl fmt::Debug for AccountInfo {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AccountInfo")
            .field("valid", &self.valid)
            .field("premium", &self.premium)
            .field("expires_at", &self.expires_at)
            .field("traffic_left_bytes", &self.traffic_left_bytes)
            .field("session", &self.session.as_ref().map(|_| "[REDACTED]"))
            .field("hosts", &self.hosts)
            .finish()
    }
}

/// Account-specific failure class raised via the SDK's `accountError` / `hostUnavailableError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountErrorKind {
    Invalid,
    Quota,
    /// A multihost can't fetch this URL's host right now (ADR-030).
    HostUnavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PluginKind {
    Hoster,
    Decrypter,
    /// Premium-link service resolving other hosters' URLs with its own account (ADR-030).
    Multihost,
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

/// Content decryption parameters returned by a hoster plugin (ADR-027).
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContentCipher {
    pub alg: String,
    pub key: String,
    pub iv: String,
}

impl fmt::Debug for ContentCipher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ContentCipher")
            .field("alg", &self.alg)
            .field("key", &"[REDACTED]")
            .field("iv", &"[REDACTED]")
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedDownload {
    pub url: String,
    pub filename: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub cipher: Option<ContentCipher>,
    /// The URL is an HLS playlist (`.m3u8`); the core downloads the stream itself.
    #[serde(default)]
    pub hls: bool,
}

/// Single link returned by a decrypter plugin, with optional metadata (ADR-025).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecryptedLink {
    pub url: String,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default, alias = "sizeBytes")]
    pub size_bytes: Option<u64>,
}

/// Result returned by a decrypter plugin (ADR-025).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecryptedLinks {
    #[serde(default, alias = "packageName")]
    pub package_name: Option<String>,
    pub links: Vec<DecryptedLink>,
}

#[cfg(feature = "replay")]
fn default_get() -> String {
    "GET".to_owned()
}

/// Recorded HTTP response served by `QuickJsHost::set_fetch_replay` (ADR-026).
#[cfg(feature = "replay")]
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RecordedResponse {
    #[serde(default = "default_get")]
    pub method: String,
    pub url: String,
    #[serde(default, alias = "bodyContains")]
    pub body_contains: Vec<String>,
    pub status: u16,
    #[serde(default, alias = "finalUrl")]
    pub final_url: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    pub text: String,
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
    #[error("captcha failed: {0}")]
    Captcha(String),
}

#[cfg(test)]
mod tests {
    use super::{CaptchaChallenge, ContentCipher};

    #[test]
    fn content_cipher_debug_redacts_secrets() {
        let cipher = ContentCipher {
            alg: "aes-128-ctr".to_owned(),
            key: "super-secret-key".to_owned(),
            iv: "super-secret-iv".to_owned(),
        };
        let dbg = format!("{cipher:?}");
        assert!(dbg.contains("aes-128-ctr"), "{dbg}");
        assert!(!dbg.contains("super-secret-key"), "{dbg}");
        assert!(!dbg.contains("super-secret-iv"), "{dbg}");
    }

    #[test]
    fn captcha_challenge_deserializes_camel_case_and_serializes_snake_case() {
        let token_js = r#"{"kind":"token","provider":"p","siteKey":"k","pageUrl":"u"}"#;
        let token: CaptchaChallenge = serde_json::from_str(token_js).expect("parse token");
        assert_eq!(
            token,
            CaptchaChallenge::Token {
                provider: "p".to_owned(),
                site_key: "k".to_owned(),
                page_url: "u".to_owned(),
            }
        );
        let token_wire = serde_json::to_string(&token).expect("serialize token");
        assert!(token_wire.contains("\"site_key\":\"k\""), "{token_wire}");
        assert!(token_wire.contains("\"page_url\":\"u\""), "{token_wire}");
        assert!(!token_wire.contains("siteKey"), "{token_wire}");

        let image_js = r#"{"kind":"image","mime":"image/png","dataBase64":"AAAA","hint":"word"}"#;
        let image: CaptchaChallenge = serde_json::from_str(image_js).expect("parse image");
        assert_eq!(
            image,
            CaptchaChallenge::Image {
                mime: "image/png".to_owned(),
                data_base64: "AAAA".to_owned(),
                hint: Some("word".to_owned()),
            }
        );
        let image_wire = serde_json::to_string(&image).expect("serialize image");
        assert!(
            image_wire.contains("\"data_base64\":\"AAAA\""),
            "{image_wire}"
        );
        assert!(!image_wire.contains("dataBase64"), "{image_wire}");
    }
}
