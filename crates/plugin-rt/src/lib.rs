use std::collections::BTreeMap;
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use thiserror::Error;

mod cache;
mod host;
mod jseval;
mod net;
pub mod ytdlp;

pub use host::{HostConfig, ProxySlot, QuickJsHost};
pub use jseval::eval_key_function;

pub const HOST_API: u32 = 2;

fn default_min_host_api() -> u32 {
    1
}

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

pub type CaptchaSolver = Arc<
    dyn Fn(String, CaptchaChallenge) -> Pin<Box<dyn Future<Output = Result<String, String>> + Send>>
        + Send
        + Sync,
>;

pub type ProxySelector = Arc<dyn Fn(&url::Url) -> Option<url::Url> + Send + Sync>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: PluginKind,
    pub url_patterns: Vec<String>,
    #[serde(default = "default_min_host_api")]
    pub min_host_api: u32,
    #[serde(default)]
    pub supports_accounts: bool,
    #[serde(default)]
    pub prefer_ytdlp: bool,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
pub struct Credentials {
    pub username: String,
    pub password: String,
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
    #[serde(default)]
    pub session: Option<String>,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountErrorKind {
    Invalid,
    Quota,
    HostUnavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PluginKind {
    Hoster,
    Decrypter,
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
    #[serde(default)]
    pub hls: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecryptedLink {
    pub url: String,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default, alias = "sizeBytes")]
    pub size_bytes: Option<u64>,
}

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
