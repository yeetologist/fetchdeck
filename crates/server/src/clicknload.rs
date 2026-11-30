//! Click'n'Load compatible listener on `127.0.0.1:9666` (ADR-032).
//!
//! Pages and browser extensions submit links here; they always land in the
//! `LinkGrabber` and are never started.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};

use aes::Aes128;
use aes::cipher::{BlockDecryptMut, KeyIvInit, block_padding::NoPadding};
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Form, Router};
use base64::Engine;
use fetchdeck_core::client::{CoreClient, CoreError};
use serde::Deserialize;

/// The fixed loopback endpoint browsers and extensions expect.
pub const CLICKNLOAD_BIND: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 9666);

const OK_BODY: &str = "success\r\n";
const FAILED_BODY: &str = "failed\r\n";
const CROSSDOMAIN_XML: &str = r#"<?xml version="1.0"?>
<!DOCTYPE cross-domain-policy SYSTEM "http://www.adobe.com/xml/dtds/cross-domain-policy.dtd">
<cross-domain-policy>
  <allow-access-from domain="*" />
</cross-domain-policy>
"#;

// shortcut: package name and passwords from Click'n'Load are ignored, upgrade when the LinkGrabber can take them on add
#[derive(Deserialize)]
struct AddForm {
    #[serde(default)]
    urls: String,
}

#[derive(Deserialize)]
struct CryptedForm {
    #[serde(default)]
    crypted: String,
    #[serde(default)]
    jk: String,
}

enum ClickError {
    BadInput,
    Core(CoreError),
}

impl From<CoreError> for ClickError {
    fn from(err: CoreError) -> Self {
        if matches!(err, CoreError::InvalidInput(_)) {
            Self::BadInput
        } else {
            Self::Core(err)
        }
    }
}

impl IntoResponse for ClickError {
    fn into_response(self) -> Response {
        match self {
            Self::BadInput => (StatusCode::BAD_REQUEST, FAILED_BODY).into_response(),
            Self::Core(err) => {
                tracing::warn!(%err, "Click'n'Load submission failed");
                (StatusCode::INTERNAL_SERVER_ERROR, FAILED_BODY).into_response()
            }
        }
    }
}

/// Binds `listener` and serves the Click'n'Load endpoints until the socket closes.
pub async fn serve_clicknload(
    core: CoreClient,
    listener: tokio::net::TcpListener,
) -> std::io::Result<()> {
    axum::serve(listener, router(core)).await
}

/// Binds `addr` and serves Click'n'Load, reporting the bind error to the caller.
pub async fn serve_clicknload_on(core: CoreClient, addr: SocketAddr) -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind(addr).await?;
    serve_clicknload(core, listener).await
}

/// Serves on [`CLICKNLOAD_BIND`]; a busy port only logs and leaves the app running.
pub async fn spawn_clicknload(core: CoreClient) {
    match serve_clicknload_on(core, CLICKNLOAD_BIND).await {
        Ok(()) => {}
        Err(err) => tracing::warn!(
            %err,
            addr = %CLICKNLOAD_BIND,
            "Click'n'Load listener unavailable, app keeps running"
        ),
    }
}

fn router(core: CoreClient) -> Router {
    Router::new()
        .route("/jdcheck.js", get(jdcheck))
        .route("/crossdomain.xml", get(crossdomain))
        .route("/flash/", get(flash_root))
        .route("/flash/add", post(add_plain))
        .route("/flash/addcrypted2", post(add_crypted))
        .with_state(core)
}

async fn jdcheck() -> &'static str {
    "jdownloader=true;\n"
}

async fn crossdomain() -> &'static str {
    CROSSDOMAIN_XML
}

async fn flash_root() -> &'static str {
    "FetchDeck\r\n"
}

async fn add_plain(
    State(core): State<CoreClient>,
    Form(form): Form<AddForm>,
) -> Result<&'static str, ClickError> {
    core.add_links(&form.urls).await?;
    Ok(OK_BODY)
}

async fn add_crypted(
    State(core): State<CoreClient>,
    Form(form): Form<CryptedForm>,
) -> Result<&'static str, ClickError> {
    if form.crypted.is_empty() || form.jk.is_empty() {
        return Err(ClickError::BadInput);
    }
    let ciphertext = base64::engine::general_purpose::STANDARD
        .decode(form.crypted.trim())
        .map_err(|_| ClickError::BadInput)?;
    if ciphertext.is_empty() || ciphertext.len() % 16 != 0 {
        return Err(ClickError::BadInput);
    }
    let jk = form.jk;
    let key_hex = tokio::task::spawn_blocking(move || fetchdeck_plugin_rt::eval_key_function(&jk))
        .await
        .map_err(|err| {
            tracing::warn!(%err, "Click'n'Load key task failed");
            ClickError::BadInput
        })?
        .map_err(|err| {
            tracing::warn!(%err, "Click'n'Load key function failed");
            ClickError::BadInput
        })?;
    let text = decrypt(&ciphertext, key_hex.trim()).ok_or(ClickError::BadInput)?;
    core.add_links(&text).await?;
    Ok(OK_BODY)
}

fn decrypt(ciphertext: &[u8], key_hex: &str) -> Option<String> {
    let key = hex::decode(key_hex).ok()?;
    if key.len() != 16 {
        return None;
    }
    let decryptor = cbc::Decryptor::<Aes128>::new_from_slices(&key, &key).ok()?;
    let mut plain = decryptor
        .decrypt_padded_vec_mut::<NoPadding>(ciphertext)
        .ok()?;
    while plain.last() == Some(&0) {
        plain.pop();
    }
    String::from_utf8(plain).ok()
}
