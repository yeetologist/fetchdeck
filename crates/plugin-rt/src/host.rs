use std::collections::{BTreeMap, HashMap};
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex, RwLock as StdRwLock};
use std::time::{Duration, Instant, SystemTime};

use aes::cipher::{BlockDecryptMut, KeyInit, KeyIvInit, block_padding::NoPadding};
use aes::{Aes128, Aes192, Aes256};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use regex::Regex;
use reqwest::Client;
use rquickjs::function::{Async, Func, Opt, This};
use rquickjs::promise::MaybePromise;
use rquickjs::{
    AsyncContext, AsyncRuntime, CatchResultExt, Ctx, Exception, Function, Module, Object, Value,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio::sync::{OnceCell, RwLock, Semaphore};
use tokio::task::JoinSet;

#[cfg(feature = "replay")]
use crate::RecordedResponse;
use crate::cache::{KindIndex, ManifestCache};
use crate::{
    AccountErrorKind, AccountInfo, CaptchaChallenge, CaptchaSolver, Credentials, DecryptedLink,
    DecryptedLinks, OnlineCheckResult, PluginError, PluginKind, PluginManifest, ProxySelector,
    ResolvedDownload, net,
};

const PLUGIN_GLOBAL: &str = "__fetchdeckPlugin";
const HOST_GLOBAL: &str = "__fetchdeckHost";
const WATCH_INTERVAL: Duration = Duration::from_secs(2);
const ACCOUNT_ERR_INVALID: &str = "[fetchdeck-account:invalid]";
const ACCOUNT_ERR_QUOTA: &str = "[fetchdeck-account:quota]";
const ACCOUNT_ERR_HOST_UNAVAILABLE: &str = "[fetchdeck-account:host-unavailable]";
const CAPTCHA_ERR: &str = "[fetchdeck-captcha]";
const MAX_CAPTCHA_IMAGE_B64: usize = 1024 * 1024;
const MAX_HTML_BYTES: usize = 8 * 1024 * 1024;
const MAX_HTML_RESULT_BYTES: usize = 16 * 1024 * 1024;
const MAX_CRYPTO_BYTES: usize = 1024 * 1024;
const MAX_WAIT_SECS: f64 = 600.0;
const WATCHDOG_POLL: Duration = Duration::from_millis(100);
const DEFAULT_MAX_CONCURRENT_PER_PLUGIN: usize = 8;
const DEFAULT_MAX_IDLE_INSTANCES: usize = 3;

type DeadlineSlot = Arc<StdMutex<Option<Instant>>>;
type CaptchaSlot = Arc<StdRwLock<Option<CaptchaSolver>>>;
/// Shared by every plugin client so a later selector change applies to clients that already exist.
pub type ProxySlot = Arc<StdRwLock<Option<ProxySelector>>>;
#[cfg(feature = "replay")]
type ReplaySlot = Arc<StdRwLock<Option<Vec<RecordedResponse>>>>;

#[derive(Clone)]
struct HostDeps {
    allow_private: bool,
    probe: bool,
    deadline: DeadlineSlot,
    captcha: CaptchaSlot,
    #[cfg(feature = "replay")]
    replay: ReplaySlot,
}

/// Sandbox limits; the defaults are the production policy.
#[derive(Debug, Clone)]
pub struct HostConfig {
    pub call_timeout: Duration,
    pub memory_limit: usize,
    /// Lets `http.fetch` reach loopback / LAN addresses (tests only).
    pub allow_private_network: bool,
    /// Maximum concurrent calls executing against a single plugin bundle.
    pub max_concurrent_per_plugin: usize,
    /// Maximum idle `QuickJS` instances cached per active plugin for reuse.
    pub max_idle_instances: usize,
    /// Optional path to persist extracted plugin manifests across restarts.
    pub manifest_cache_path: Option<PathBuf>,
}

impl Default for HostConfig {
    fn default() -> Self {
        Self {
            call_timeout: Duration::from_secs(30),
            memory_limit: 64 * 1024 * 1024,
            allow_private_network: false,
            max_concurrent_per_plugin: DEFAULT_MAX_CONCURRENT_PER_PLUGIN,
            max_idle_instances: DEFAULT_MAX_IDLE_INSTANCES,
            manifest_cache_path: None,
        }
    }
}

struct PluginRegistry {
    plugins: Vec<Arc<Loaded>>,
    hosters: KindIndex,
    decrypters: KindIndex,
    multihosts: KindIndex,
}

impl PluginRegistry {
    fn empty() -> Self {
        Self::new(Vec::new())
    }

    fn new(plugins: Vec<Arc<Loaded>>) -> Self {
        let manifests: Vec<&PluginManifest> = plugins.iter().map(|p| &p.manifest).collect();
        let hosters = KindIndex::build(&manifests, PluginKind::Hoster);
        let decrypters = KindIndex::build(&manifests, PluginKind::Decrypter);
        let multihosts = KindIndex::build(&manifests, PluginKind::Multihost);
        Self {
            plugins,
            hosters,
            decrypters,
            multihosts,
        }
    }

    fn candidates(&self, url: &str, kind: PluginKind) -> Vec<Arc<Loaded>> {
        let index = match kind {
            PluginKind::Hoster => &self.hosters,
            PluginKind::Decrypter => &self.decrypters,
            PluginKind::Multihost => &self.multihosts,
        };
        index
            .candidate_indices(url, |idx| {
                self.plugins
                    .get(idx)
                    .is_some_and(|p| p.patterns.iter().any(|re| re.is_match(url)))
            })
            .into_iter()
            .filter_map(|idx| self.plugins.get(idx).cloned())
            .collect()
    }
}

/// Loads every `*.js` bundle in a directory, lazily pooling `QuickJS` runtimes per plugin.
pub struct QuickJsHost {
    dir: PathBuf,
    config: HostConfig,
    registry: RwLock<PluginRegistry>,
    /// Per-account HTTP clients (and cookie jars), kept in memory only (ADR-021).
    account_clients: RwLock<HashMap<String, Client>>,
    /// Host-supplied async CAPTCHA solver, looked up at call time (ADR-022).
    captcha: CaptchaSlot,
    /// Host-supplied proxy selector, read by every request of every client (ADR-032).
    proxy: ProxySlot,
    /// Optional recorded HTTP responses for hermetic plugin tests (ADR-026).
    #[cfg(feature = "replay")]
    replay: ReplaySlot,
}

struct Loaded {
    file: PathBuf,
    modified: SystemTime,
    size: u64,
    /// Read from disk lazily on first call so cached startup skips reading all bundles.
    source: OnceCell<String>,
    manifest: PluginManifest,
    patterns: Vec<Regex>,
    /// Created lazily on first call; shared across all pooled instances of this plugin.
    client: OnceCell<Client>,
    /// Bounds concurrent calls executing against this plugin.
    permits: Arc<Semaphore>,
    /// Idle `QuickJS` instances ready for reuse (bounded by `HostConfig::max_idle_instances`).
    idle: StdMutex<Vec<Instance>>,
}

struct LoadMiss {
    idx: usize,
    file: PathBuf,
    modified: SystemTime,
    size: u64,
    previous: Option<Arc<Loaded>>,
}

struct Instance {
    _runtime: AsyncRuntime,
    context: AsyncContext,
    deadline: DeadlineSlot,
}

enum CallArgs<'a> {
    UrlOnly(&'a str),
    HostUrl(&'a str),
    ProbeUrl {
        client: Client,
        url: &'a str,
    },
    AccountLogin {
        client: Client,
        creds: &'a Credentials,
    },
    AccountUrl {
        client: Client,
        url: &'a str,
        creds: &'a Credentials,
    },
}

fn parse_account_error(message: &str) -> Option<(AccountErrorKind, String)> {
    for (tag, kind) in [
        (ACCOUNT_ERR_INVALID, AccountErrorKind::Invalid),
        (ACCOUNT_ERR_QUOTA, AccountErrorKind::Quota),
        (
            ACCOUNT_ERR_HOST_UNAVAILABLE,
            AccountErrorKind::HostUnavailable,
        ),
    ] {
        if let Some((_, rest)) = message.split_once(tag) {
            let line = rest.lines().next().unwrap_or("").trim().to_owned();
            return Some((kind, line));
        }
    }
    None
}

fn parse_captcha_error(message: &str) -> Option<String> {
    let (_, rest) = message.split_once(CAPTCHA_ERR)?;
    Some(rest.lines().next().unwrap_or("").trim().to_owned())
}

fn caught<T>(ctx: &Ctx<'_>, result: rquickjs::Result<T>) -> Result<T, PluginError> {
    result.catch(ctx).map_err(|err| {
        let message = err.to_string();
        if message.contains("out of memory") {
            PluginError::OutOfMemory
        } else if message.contains("interrupted") {
            PluginError::Timeout
        } else if let Some((kind, detail)) = parse_account_error(&message) {
            PluginError::Account {
                kind,
                message: detail,
            }
        } else if let Some(detail) = parse_captcha_error(&message) {
            PluginError::Captcha(detail)
        } else {
            PluginError::Execution(message)
        }
    })
}

fn stringify<'js>(ctx: &Ctx<'js>, value: Value<'js>) -> Result<String, PluginError> {
    let json = caught(ctx, ctx.json_stringify(value))?;
    json.map_or_else(|| Ok("null".to_owned()), |s| s.to_string())
        .map_err(|e| PluginError::Execution(e.to_string()))
}

fn deadline_expired(deadline: &StdMutex<Option<Instant>>) -> bool {
    deadline
        .lock()
        .ok()
        .and_then(|d| *d)
        .is_some_and(|d| Instant::now() >= d)
}

async fn watchdog(deadline: &StdMutex<Option<Instant>>) {
    loop {
        let next = deadline.lock().ok().and_then(|d| *d);
        match next {
            Some(d) if Instant::now() >= d => return,
            Some(d) => tokio::time::sleep_until(tokio::time::Instant::from_std(d)).await,
            None => tokio::time::sleep(WATCHDOG_POLL).await,
        }
    }
}

/// Flattens the call deadline and rquickjs' scheduler error into one result.
async fn bounded<T>(
    deadline: &StdMutex<Option<Instant>>,
    run: impl Future<Output = Result<Result<T, PluginError>, rquickjs::runtime::JobError>>,
) -> Result<T, PluginError> {
    tokio::select! {
        biased;
        res = run => match res {
            Err(_) if deadline_expired(deadline) => Err(PluginError::Timeout),
            Err(job) => Err(PluginError::Execution(job.to_string())),
            Ok(result) => result,
        },
        () = watchdog(deadline) => Err(PluginError::Timeout),
    }
}

fn validate_challenge(challenge: &CaptchaChallenge) -> Result<(), &'static str> {
    match challenge {
        CaptchaChallenge::Image {
            mime, data_base64, ..
        } => {
            if !mime.starts_with("image/") {
                return Err("image mime must start with image/");
            }
            if data_base64.is_empty() || data_base64.len() > MAX_CAPTCHA_IMAGE_B64 {
                return Err("image dataBase64 must be non-empty and at most 1 MiB");
            }
            Ok(())
        }
        CaptchaChallenge::Token {
            provider,
            site_key,
            page_url,
        } => {
            if provider.trim().is_empty()
                || site_key.trim().is_empty()
                || page_url.trim().is_empty()
            {
                return Err("token challenge fields must be non-empty");
            }
            Ok(())
        }
    }
}

fn captcha_object<'js>(
    ctx: &Ctx<'js>,
    id: &str,
    deadline: DeadlineSlot,
    captcha: CaptchaSlot,
) -> rquickjs::Result<Object<'js>> {
    let plugin_id = id.to_owned();
    let solve = Function::new(
        ctx.clone(),
        Async(move |ctx: Ctx<'js>, challenge: Value<'js>| {
            let plugin_id = plugin_id.clone();
            let deadline = Arc::clone(&deadline);
            let captcha = Arc::clone(&captcha);
            let serialized = ctx
                .json_stringify(challenge)
                .map(|json| json.map(|s| s.to_string()));
            async move {
                let fail = |reason: &str| {
                    Err(Exception::throw_message(
                        &ctx,
                        &format!("{CAPTCHA_ERR} {reason}"),
                    ))
                };
                let parsed = match serialized {
                    Ok(Some(Ok(json))) => {
                        serde_json::from_str::<CaptchaChallenge>(&json).map_err(|e| e.to_string())
                    }
                    Ok(None) => Err("missing captcha challenge".to_owned()),
                    Ok(Some(Err(e))) | Err(e) => Err(e.to_string()),
                };
                let challenge = match parsed {
                    Ok(c) => c,
                    Err(err) => return fail(&format!("invalid captcha challenge: {err}")),
                };
                if let Err(reason) = validate_challenge(&challenge) {
                    return fail(reason);
                }
                let prev = deadline.lock().ok().and_then(|mut slot| slot.take());
                let Some(prev) = prev else {
                    return fail("a captcha is already pending");
                };
                let remaining = prev.saturating_duration_since(Instant::now());
                let solver = captcha.read().ok().and_then(|slot| slot.clone());
                let Some(solver) = solver else {
                    if let Ok(mut slot) = deadline.lock() {
                        *slot = Some(Instant::now() + remaining);
                    }
                    return fail("no captcha solver available");
                };
                let outcome = solver(plugin_id, challenge).await;
                if let Ok(mut slot) = deadline.lock() {
                    *slot = Some(Instant::now() + remaining);
                }
                match outcome {
                    Ok(answer) => Ok(answer),
                    Err(reason) => fail(&reason),
                }
            }
        }),
    )?;
    let obj = Object::new(ctx.clone())?;
    obj.set("solve", solve)?;
    Ok(obj)
}

fn wait_function<'js>(ctx: &Ctx<'js>, deadline: DeadlineSlot) -> rquickjs::Result<Function<'js>> {
    Function::new(
        ctx.clone(),
        Async(move |ctx: Ctx<'js>, seconds: f64| {
            let deadline = Arc::clone(&deadline);
            async move {
                if !seconds.is_finite() || seconds <= 0.0 || seconds > MAX_WAIT_SECS {
                    return Err(Exception::throw_message(
                        &ctx,
                        "wait seconds must be in (0, 600]",
                    ));
                }
                let prev = deadline.lock().ok().and_then(|mut slot| slot.take());
                let Some(prev) = prev else {
                    return Err(Exception::throw_message(
                        &ctx,
                        "a wait or captcha is already pending",
                    ));
                };
                let remaining = prev.saturating_duration_since(Instant::now());
                tokio::time::sleep(Duration::from_secs_f64(seconds)).await;
                if let Ok(mut slot) = deadline.lock() {
                    *slot = Some(Instant::now() + remaining);
                }
                Ok(())
            }
        }),
    )
}

fn disabled_captcha_object<'js>(ctx: &Ctx<'js>) -> rquickjs::Result<Object<'js>> {
    let solve = Function::new(
        ctx.clone(),
        Async(move |ctx: Ctx<'js>, _challenge: Value<'js>| async move {
            Err::<String, _>(Exception::throw_message(
                &ctx,
                "captcha disabled during link probe",
            ))
        }),
    )?;
    let obj = Object::new(ctx.clone())?;
    obj.set("solve", solve)?;
    Ok(obj)
}

fn disabled_wait_function<'js>(ctx: &Ctx<'js>) -> rquickjs::Result<Function<'js>> {
    Function::new(
        ctx.clone(),
        Async(move |ctx: Ctx<'js>, _seconds: f64| async move {
            Err::<(), _>(Exception::throw_message(
                &ctx,
                "wait disabled during link probe",
            ))
        }),
    )
}

fn log_object<'js>(ctx: &Ctx<'js>, id: &str) -> rquickjs::Result<Object<'js>> {
    let log = Object::new(ctx.clone())?;
    let plugin = id.to_owned();
    let p = plugin.clone();
    log.set(
        "debug",
        Func::from(move |m: String| tracing::debug!(plugin = %p, "{m}")),
    )?;
    let p = plugin.clone();
    log.set(
        "info",
        Func::from(move |m: String| tracing::info!(plugin = %p, "{m}")),
    )?;
    let p = plugin.clone();
    log.set(
        "warn",
        Func::from(move |m: String| tracing::warn!(plugin = %p, "{m}")),
    )?;
    log.set(
        "error",
        Func::from(move |m: String| tracing::error!(plugin = %plugin, "{m}")),
    )?;
    Ok(log)
}

fn parse<T: DeserializeOwned>(json: &str) -> Result<T, PluginError> {
    serde_json::from_str(json).map_err(|e| PluginError::InvalidResult(e.to_string()))
}

#[derive(Serialize)]
struct HtmlElement {
    text: String,
    html: String,
    attrs: BTreeMap<String, String>,
}

fn html_select(source: &str, selector: &str) -> Result<Vec<HtmlElement>, String> {
    if source.len() > MAX_HTML_BYTES {
        return Err(format!(
            "html source exceeds maximum length of {MAX_HTML_BYTES} bytes"
        ));
    }
    let parsed =
        scraper::Selector::parse(selector).map_err(|err| format!("invalid CSS selector: {err}"))?;
    let doc = scraper::Html::parse_document(source);
    // Nested matches repeat their subtree in `html`/`text`, so output can grow quadratically.
    let mut total = 0usize;
    let mut out = Vec::new();
    for el in doc.select(&parsed) {
        let element = HtmlElement {
            text: el.text().collect(),
            html: el.inner_html(),
            attrs: el
                .value()
                .attrs()
                .map(|(k, v)| (k.to_owned(), v.to_owned()))
                .collect(),
        };
        total += element.text.len() + element.html.len();
        if total > MAX_HTML_RESULT_BYTES {
            return Err(format!(
                "html.select result exceeds {MAX_HTML_RESULT_BYTES} bytes; use a narrower selector"
            ));
        }
        out.push(element);
    }
    Ok(out)
}

#[derive(Deserialize)]
struct AesDecryptRequest {
    mode: String,
    key: String,
    #[serde(default)]
    iv: Option<String>,
    data: String,
}

fn aes_decrypt(req: &AesDecryptRequest) -> Result<String, String> {
    let key = BASE64_STANDARD
        .decode(&req.key)
        .map_err(|_| "aesDecrypt: invalid base64 key".to_owned())?;
    if !matches!(key.len(), 16 | 24 | 32) {
        return Err("aesDecrypt: key must be 16, 24, or 32 bytes".to_owned());
    }
    let data = BASE64_STANDARD
        .decode(&req.data)
        .map_err(|_| "aesDecrypt: invalid base64 data".to_owned())?;
    if data.is_empty() || !data.len().is_multiple_of(16) || data.len() > MAX_CRYPTO_BYTES {
        return Err(format!(
            "aesDecrypt: data must be non-empty, a multiple of 16 bytes, and at most {MAX_CRYPTO_BYTES} bytes"
        ));
    }
    let plain = match req.mode.as_str() {
        "ecb" => aes_decrypt_ecb(&key, &data)?,
        "cbc" => {
            let iv_b64 = req
                .iv
                .as_deref()
                .ok_or_else(|| "aesDecrypt: cbc mode requires a 16-byte iv".to_owned())?;
            let iv = BASE64_STANDARD
                .decode(iv_b64)
                .map_err(|_| "aesDecrypt: invalid base64 iv".to_owned())?;
            if iv.len() != 16 {
                return Err("aesDecrypt: cbc mode requires a 16-byte iv".to_owned());
            }
            aes_decrypt_cbc(&key, &iv, &data)?
        }
        _ => return Err("aesDecrypt: mode must be \"ecb\" or \"cbc\"".to_owned()),
    };
    Ok(BASE64_STANDARD.encode(plain))
}

fn aes_decrypt_ecb(key: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    match key.len() {
        16 => ecb::Decryptor::<Aes128>::new_from_slice(key)
            .map_err(|_| "aesDecrypt: invalid key length".to_owned())?
            .decrypt_padded_vec_mut::<NoPadding>(data)
            .map_err(|_| "aesDecrypt: decryption failed".to_owned()),
        24 => ecb::Decryptor::<Aes192>::new_from_slice(key)
            .map_err(|_| "aesDecrypt: invalid key length".to_owned())?
            .decrypt_padded_vec_mut::<NoPadding>(data)
            .map_err(|_| "aesDecrypt: decryption failed".to_owned()),
        32 => ecb::Decryptor::<Aes256>::new_from_slice(key)
            .map_err(|_| "aesDecrypt: invalid key length".to_owned())?
            .decrypt_padded_vec_mut::<NoPadding>(data)
            .map_err(|_| "aesDecrypt: decryption failed".to_owned()),
        _ => Err("aesDecrypt: key must be 16, 24, or 32 bytes".to_owned()),
    }
}

fn aes_decrypt_cbc(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, String> {
    match key.len() {
        16 => cbc::Decryptor::<Aes128>::new_from_slices(key, iv)
            .map_err(|_| "aesDecrypt: invalid key or iv length".to_owned())?
            .decrypt_padded_vec_mut::<NoPadding>(data)
            .map_err(|_| "aesDecrypt: decryption failed".to_owned()),
        24 => cbc::Decryptor::<Aes192>::new_from_slices(key, iv)
            .map_err(|_| "aesDecrypt: invalid key or iv length".to_owned())?
            .decrypt_padded_vec_mut::<NoPadding>(data)
            .map_err(|_| "aesDecrypt: decryption failed".to_owned()),
        32 => cbc::Decryptor::<Aes256>::new_from_slices(key, iv)
            .map_err(|_| "aesDecrypt: invalid key or iv length".to_owned())?
            .decrypt_padded_vec_mut::<NoPadding>(data)
            .map_err(|_| "aesDecrypt: decryption failed".to_owned()),
        _ => Err("aesDecrypt: key must be 16, 24, or 32 bytes".to_owned()),
    }
}

fn crypto_object<'js>(ctx: &Ctx<'js>) -> rquickjs::Result<Object<'js>> {
    let decrypt = Function::new(
        ctx.clone(),
        |ctx: Ctx<'js>, opts: Value<'js>| -> rquickjs::Result<String> {
            let json = match ctx.json_stringify(opts)? {
                Some(s) => s.to_string()?,
                None => {
                    return Err(Exception::throw_message(
                        &ctx,
                        "aesDecrypt: missing options object",
                    ));
                }
            };
            let req: AesDecryptRequest = serde_json::from_str(&json).map_err(|e| {
                Exception::throw_message(&ctx, &format!("aesDecrypt: invalid options: {e}"))
            })?;
            aes_decrypt(&req).map_err(|message| Exception::throw_message(&ctx, &message))
        },
    )?;
    let obj = Object::new(ctx.clone())?;
    obj.set("aesDecrypt", decrypt)?;
    Ok(obj)
}

#[cfg(test)]
mod tests {
    use super::{AesDecryptRequest, BASE64_STANDARD, aes_decrypt, html_select};
    use base64::Engine;

    #[test]
    fn html_select_caps_quadratic_output() {
        let depth = 3000;
        let source = format!("{}x{}", "<div>".repeat(depth), "</div>".repeat(depth));
        let err = html_select(&source, "div").err().unwrap_or_default();
        assert!(err.contains("exceeds"), "{err}");
        assert_eq!(html_select("<p>a</p>", "p").map(|v| v.len()), Ok(1));
    }

    #[test]
    fn aes_decrypt_nist_ecb_and_cbc_vectors() {
        // NIST SP 800-38A AES-128 vectors.
        let key = BASE64_STANDARD.encode([
            0x2b, 0x7e, 0x15, 0x16, 0x28, 0xae, 0xd2, 0xa6, 0xab, 0xf7, 0x15, 0x88, 0x09, 0xcf,
            0x4f, 0x3c,
        ]);
        let expected_plain = [
            0x6b, 0xc1, 0xbe, 0xe2, 0x2e, 0x40, 0x9f, 0x96, 0xe9, 0x3d, 0x7e, 0x11, 0x73, 0x93,
            0x17, 0x2a,
        ];
        let ecb_ct = BASE64_STANDARD.encode([
            0x3a, 0xd7, 0x7b, 0xb4, 0x0d, 0x7a, 0x36, 0x60, 0xa8, 0x9e, 0xca, 0xf3, 0x24, 0x66,
            0xef, 0x97,
        ]);
        let ecb_out = aes_decrypt(&AesDecryptRequest {
            mode: "ecb".to_owned(),
            key: key.clone(),
            iv: None,
            data: ecb_ct,
        })
        .expect("ecb decrypt");
        assert_eq!(
            BASE64_STANDARD.decode(ecb_out).expect("b64"),
            expected_plain
        );

        let cbc_iv = BASE64_STANDARD.encode([
            0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d,
            0x0e, 0x0f,
        ]);
        let cbc_ct = BASE64_STANDARD.encode([
            0x76, 0x49, 0xab, 0xac, 0x81, 0x19, 0xb2, 0x46, 0xce, 0xe9, 0x8e, 0x9b, 0x12, 0xe9,
            0x19, 0x7d,
        ]);
        let cbc_out = aes_decrypt(&AesDecryptRequest {
            mode: "cbc".to_owned(),
            key,
            iv: Some(cbc_iv),
            data: cbc_ct,
        })
        .expect("cbc decrypt");
        assert_eq!(
            BASE64_STANDARD.decode(cbc_out).expect("b64"),
            expected_plain
        );
    }

    #[test]
    fn aes_decrypt_rejects_invalid_inputs() {
        let valid_key = BASE64_STANDARD.encode([0u8; 16]);
        let valid_data = BASE64_STANDARD.encode([0u8; 16]);

        // Bad key length (15 bytes).
        let bad_key = aes_decrypt(&AesDecryptRequest {
            mode: "ecb".to_owned(),
            key: BASE64_STANDARD.encode([0u8; 15]),
            iv: None,
            data: valid_data.clone(),
        });
        assert!(bad_key.is_err(), "{bad_key:?}");

        // Non-multiple-of-16 data.
        let bad_data = aes_decrypt(&AesDecryptRequest {
            mode: "ecb".to_owned(),
            key: valid_key.clone(),
            iv: None,
            data: BASE64_STANDARD.encode([0u8; 15]),
        });
        assert!(bad_data.is_err(), "{bad_data:?}");

        // CBC without iv.
        let missing_iv = aes_decrypt(&AesDecryptRequest {
            mode: "cbc".to_owned(),
            key: valid_key,
            iv: None,
            data: valid_data,
        });
        assert!(missing_iv.is_err(), "{missing_iv:?}");
    }
}

fn html_object<'js>(ctx: &Ctx<'js>) -> rquickjs::Result<Object<'js>> {
    let select = Function::new(
        ctx.clone(),
        |ctx: Ctx<'js>, source: String, selector: String| -> rquickjs::Result<Value<'js>> {
            let json = html_select(&source, &selector)
                .and_then(|els| serde_json::to_string(&els).map_err(|e| e.to_string()));
            match json {
                Ok(json) => ctx.json_parse(json),
                Err(message) => Err(Exception::throw_message(&ctx, &message)),
            }
        },
    )?;
    let obj = Object::new(ctx.clone())?;
    obj.set("select", select)?;
    Ok(obj)
}

/// Builds the `HostContext` object handed to plugin methods: `http.fetch`, `html.select`, `log.*`, and `captcha.solve`.
fn host_object<'js>(
    ctx: &Ctx<'js>,
    id: &str,
    client: Client,
    deps: HostDeps,
) -> rquickjs::Result<Object<'js>> {
    let allow_private = deps.allow_private;
    #[cfg(feature = "replay")]
    let replay = Arc::clone(&deps.replay);
    let fetch = Function::new(
        ctx.clone(),
        Async(
            move |ctx: Ctx<'js>, url: String, options: Opt<Value<'js>>| {
                let client = client.clone();
                #[cfg(feature = "replay")]
                let replay = Arc::clone(&replay);
                let options = options
                    .0
                    .filter(|v| !v.is_undefined() && !v.is_null())
                    .map(|v| ctx.json_stringify(v))
                    .transpose()
                    .map(|json| json.flatten().map(|s| s.to_string()));
                async move {
                    let options = match options {
                        Ok(Some(Ok(json))) => {
                            serde_json::from_str(&json).map_err(|e| e.to_string())
                        }
                        Ok(None) => Ok(net::FetchOptions::default()),
                        Ok(Some(Err(e))) | Err(e) => Err(e.to_string()),
                    };
                    let response = match options {
                        Ok(options) => {
                            #[cfg(feature = "replay")]
                            let replayed = replay.read().ok().and_then(|slot| {
                                slot.as_deref().map(|entries| {
                                    net::replay_fetch(
                                        entries,
                                        options.method(),
                                        &url,
                                        options.body(),
                                    )
                                })
                            });
                            #[cfg(feature = "replay")]
                            if let Some(res) = replayed {
                                res
                            } else {
                                net::fetch(&client, &url, options, allow_private).await
                            }
                            #[cfg(not(feature = "replay"))]
                            net::fetch(&client, &url, options, allow_private).await
                        }
                        Err(e) => Err(format!("invalid fetch options: {e}")),
                    };
                    let json =
                        response.and_then(|r| serde_json::to_string(&r).map_err(|e| e.to_string()));
                    match json {
                        Ok(json) => ctx.json_parse(json),
                        Err(message) => Err(Exception::throw_message(&ctx, &message)),
                    }
                }
            },
        ),
    )?;
    let http = Object::new(ctx.clone())?;
    http.set("fetch", fetch)?;
    let log = log_object(ctx, id)?;
    let captcha_obj = if deps.probe {
        disabled_captcha_object(ctx)?
    } else {
        captcha_object(ctx, id, Arc::clone(&deps.deadline), deps.captcha)?
    };
    let wait_fn = if deps.probe {
        disabled_wait_function(ctx)?
    } else {
        wait_function(ctx, deps.deadline)?
    };
    let html_obj = html_object(ctx)?;
    let crypto_obj = crypto_object(ctx)?;
    let host = Object::new(ctx.clone())?;
    host.set("http", http)?;
    host.set("html", html_obj)?;
    host.set("crypto", crypto_obj)?;
    host.set("log", log)?;
    host.set("captcha", captcha_obj)?;
    host.set("wait", wait_fn)?;
    Ok(host)
}

impl Instance {
    /// Evaluates the bundle in a disposable runtime only to read its manifest and `has_login`.
    async fn extract_manifest(
        name: &str,
        source: &str,
        config: &HostConfig,
    ) -> Result<(String, bool), PluginError> {
        let exec = |e: rquickjs::Error| PluginError::Execution(e.to_string());
        let runtime = AsyncRuntime::new().map_err(exec)?;
        runtime.set_memory_limit(config.memory_limit).await;
        let deadline = Arc::new(StdMutex::new(Some(Instant::now() + config.call_timeout)));
        let check = Arc::clone(&deadline);
        runtime
            .set_interrupt_handler(Some(Box::new(move || {
                check
                    .lock()
                    .ok()
                    .and_then(|d| *d)
                    .is_some_and(|d| Instant::now() >= d)
            })))
            .await;
        let context = AsyncContext::full(&runtime).await.map_err(exec)?;
        let load = context.async_with(async |ctx| -> Result<(String, bool), PluginError> {
            let declared = caught(&ctx, Module::declare(ctx.clone(), name, source))?;
            let (module, promise) = caught(&ctx, declared.eval())?;
            caught(&ctx, promise.into_future::<()>().await)?;
            let plugin: Object = caught(&ctx, module.get("default"))?;
            let has_login = plugin
                .get::<_, Value>("login")
                .is_ok_and(|v| v.is_function());
            let manifest_json = stringify(&ctx, caught(&ctx, plugin.get("manifest"))?)?;
            Ok((manifest_json, has_login))
        });
        bounded(&deadline, load).await
    }

    /// Evaluates the bundle, installs the host object and returns the manifest JSON + `has_login`.
    async fn new(
        name: &str,
        source: &str,
        client: &Client,
        config: &HostConfig,
        captcha: &CaptchaSlot,
        #[cfg(feature = "replay")] replay: &ReplaySlot,
    ) -> Result<(Self, String, bool), PluginError> {
        let exec = |e: rquickjs::Error| PluginError::Execution(e.to_string());
        let runtime = AsyncRuntime::new().map_err(exec)?;
        runtime.set_memory_limit(config.memory_limit).await;
        let deadline = Arc::new(StdMutex::new(Some(Instant::now() + config.call_timeout)));
        let check = Arc::clone(&deadline);
        runtime
            .set_interrupt_handler(Some(Box::new(move || {
                check
                    .lock()
                    .ok()
                    .and_then(|d| *d)
                    .is_some_and(|d| Instant::now() >= d)
            })))
            .await;
        let context = AsyncContext::full(&runtime).await.map_err(exec)?;
        let deps = HostDeps {
            allow_private: config.allow_private_network,
            probe: false,
            deadline: Arc::clone(&deadline),
            captcha: Arc::clone(captcha),
            #[cfg(feature = "replay")]
            replay: Arc::clone(replay),
        };
        let load = context.async_with(async |ctx| -> Result<(String, bool), PluginError> {
            let declared = caught(&ctx, Module::declare(ctx.clone(), name, source))?;
            let (module, promise) = caught(&ctx, declared.eval())?;
            caught(&ctx, promise.into_future::<()>().await)?;
            let plugin: Object = caught(&ctx, module.get("default"))?;
            let has_login = plugin
                .get::<_, Value>("login")
                .is_ok_and(|v| v.is_function());
            let manifest_json = stringify(&ctx, caught(&ctx, plugin.get("manifest"))?)?;
            let id = parse::<PluginManifest>(&manifest_json)?.id;
            let host = caught(&ctx, host_object(&ctx, &id, client.clone(), deps))?;
            caught(&ctx, ctx.globals().set(PLUGIN_GLOBAL, plugin))?;
            caught(&ctx, ctx.globals().set(HOST_GLOBAL, host))?;
            Ok((manifest_json, has_login))
        });
        let (manifest, has_login) = bounded(&deadline, load).await?;
        let instance = Self {
            _runtime: runtime,
            context,
            deadline,
        };
        instance.arm(None);
        Ok((instance, manifest, has_login))
    }

    fn arm(&self, deadline: Option<Instant>) {
        if let Ok(mut slot) = self.deadline.lock() {
            *slot = deadline;
        }
    }

    /// Calls `plugin[method](...)`, awaits a returned promise and returns its JSON.
    async fn call(
        &self,
        plugin_id: &str,
        method: &str,
        args: CallArgs<'_>,
        timeout: Duration,
        deps: HostDeps,
    ) -> Result<String, PluginError> {
        let creds_json = match &args {
            CallArgs::AccountLogin { creds, .. } | CallArgs::AccountUrl { creds, .. } => {
                Some(serde_json::to_string(creds).map_err(|_| {
                    PluginError::Execution("failed to serialize credentials".to_owned())
                })?)
            }
            CallArgs::UrlOnly(_) | CallArgs::HostUrl(_) | CallArgs::ProbeUrl { .. } => None,
        };
        self.arm(Some(Instant::now() + timeout));
        let run = self
            .context
            .async_with(async |ctx| -> Result<String, PluginError> {
                let plugin: Object = caught(&ctx, ctx.globals().get(PLUGIN_GLOBAL))?;
                let function: Function = caught(&ctx, plugin.get(method))?;
                let returned: MaybePromise = match args {
                    CallArgs::UrlOnly(url) => caught(&ctx, function.call((This(plugin), url)))?,
                    CallArgs::HostUrl(url) => {
                        let host: Value = caught(&ctx, ctx.globals().get(HOST_GLOBAL))?;
                        caught(&ctx, function.call((This(plugin), host, url)))?
                    }
                    CallArgs::ProbeUrl { client, url } => {
                        let mut probe_deps = deps;
                        probe_deps.probe = true;
                        let host = caught(&ctx, host_object(&ctx, plugin_id, client, probe_deps))?;
                        caught(&ctx, function.call((This(plugin), host, url)))?
                    }
                    CallArgs::AccountLogin { client, .. } => {
                        let host = caught(&ctx, host_object(&ctx, plugin_id, client, deps))?;
                        let json = creds_json.unwrap_or_default();
                        let account: Value = ctx.json_parse(json).map_err(|_| {
                            PluginError::Execution("failed to pass credentials".to_owned())
                        })?;
                        caught(&ctx, function.call((This(plugin), host, account)))?
                    }
                    CallArgs::AccountUrl { client, url, .. } => {
                        let host = caught(&ctx, host_object(&ctx, plugin_id, client, deps))?;
                        let json = creds_json.unwrap_or_default();
                        let account: Value = ctx.json_parse(json).map_err(|_| {
                            PluginError::Execution("failed to pass credentials".to_owned())
                        })?;
                        caught(&ctx, function.call((This(plugin), host, url, account)))?
                    }
                };
                let value: Value = caught(&ctx, returned.into_future().await)?;
                stringify(&ctx, value)
            });
        let result = bounded(&self.deadline, run).await;
        self.arm(None);
        result
    }
}

impl QuickJsHost {
    /// Loads all bundles in `dir` (failures are logged and skipped).
    pub async fn new(dir: impl Into<PathBuf>, config: HostConfig) -> Self {
        let host = Self {
            dir: dir.into(),
            config,
            registry: RwLock::new(PluginRegistry::empty()),
            account_clients: RwLock::new(HashMap::new()),
            captcha: Arc::new(StdRwLock::new(None)),
            proxy: Arc::new(StdRwLock::new(None)),
            #[cfg(feature = "replay")]
            replay: Arc::new(StdRwLock::new(None)),
        };
        host.reload().await;
        host
    }

    /// Directory the host loads bundles from.
    #[must_use]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Installs or replaces the async CAPTCHA solver used by `ctx.captcha.solve`.
    pub fn set_captcha_solver(&self, solver: CaptchaSolver) {
        if let Ok(mut slot) = self.captcha.write() {
            *slot = Some(solver);
        }
    }

    /// Installs or replaces the proxy selector; existing clients pick the change up on their next request.
    pub fn set_proxy_selector(&self, selector: Option<ProxySelector>) {
        if let Ok(mut slot) = self.proxy.write() {
            *slot = selector;
        }
    }

    /// Replaces `http.fetch` with recorded responses; unrecorded requests error without hitting the network.
    #[cfg(feature = "replay")]
    pub fn set_fetch_replay(&self, responses: Vec<RecordedResponse>) {
        if let Ok(mut slot) = self.replay.write() {
            *slot = Some(responses);
        }
    }

    /// Polls the bundle directory every 2 s until the host is dropped.
    pub fn watch(self: &Arc<Self>) -> tokio::task::JoinHandle<()> {
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(WATCH_INTERVAL).await;
                let Some(host) = weak.upgrade() else { break };
                host.reload().await;
            }
        })
    }

    /// Re-scans the directory: loads new / changed bundles, drops removed ones. A bundle that
    /// fails to (re)load keeps its previous version; duplicate ids keep the first file by name.
    pub async fn reload(&self) {
        let current = self.registry.read().await.plugins.clone();
        let files = bundle_files(&self.dir);
        let cache = self
            .config
            .manifest_cache_path
            .as_deref()
            .map(ManifestCache::load);
        let max_concurrent = self.config.max_concurrent_per_plugin.max(1);
        let mut slots: Vec<Option<Arc<Loaded>>> = vec![None; files.len()];
        let mut misses: Vec<LoadMiss> = Vec::new();
        let mut cache_dirty = false;

        for (idx, (file, modified, size)) in files.iter().enumerate() {
            let old = current.iter().find(|p| p.file == *file);
            if let Some(p) = old
                && p.modified == *modified
                && p.size == *size
            {
                slots[idx] = Some(Arc::clone(p));
                continue;
            }
            let key = file_key(file);
            if let Some(manifest) = cache.as_ref().and_then(|c| c.get(&key, *modified, *size)) {
                match build_loaded(
                    file.clone(),
                    *modified,
                    *size,
                    None,
                    manifest,
                    max_concurrent,
                ) {
                    Ok(loaded) => {
                        slots[idx] = Some(Arc::new(loaded));
                        continue;
                    }
                    Err(err) => {
                        tracing::warn!(file = %file.display(), %err, "cached plugin manifest invalid");
                    }
                }
            }
            cache_dirty = true;
            misses.push(LoadMiss {
                idx,
                file: file.clone(),
                modified: *modified,
                size: *size,
                previous: old.cloned(),
            });
        }

        if !misses.is_empty() {
            self.load_misses(misses, max_concurrent, &mut slots).await;
        }

        let mut next: Vec<Arc<Loaded>> = Vec::with_capacity(files.len());
        for plugin in slots.into_iter().flatten() {
            if next.iter().any(|p| p.manifest.id == plugin.manifest.id) {
                tracing::warn!(
                    file = %plugin.file.display(),
                    id = %plugin.manifest.id,
                    "duplicate plugin id ignored"
                );
                continue;
            }
            next.push(plugin);
        }

        if let Some(cache_path) = &self.config.manifest_cache_path
            && (cache_dirty || next.len() != current.len())
        {
            let mut updated = ManifestCache::empty();
            for plugin in &next {
                updated.insert(
                    file_key(&plugin.file),
                    plugin.modified,
                    plugin.size,
                    plugin.manifest.clone(),
                );
            }
            updated.save(cache_path);
        }

        *self.registry.write().await = PluginRegistry::new(next);
    }

    async fn load_misses(
        &self,
        misses: Vec<LoadMiss>,
        max_concurrent: usize,
        slots: &mut [Option<Arc<Loaded>>],
    ) {
        let workers = std::thread::available_parallelism()
            .map_or(4, NonZeroUsize::get)
            .clamp(2, 16);
        let sem = Arc::new(Semaphore::new(workers));
        let mut join_set = JoinSet::new();
        for miss in misses {
            let sem = Arc::clone(&sem);
            let config = self.config.clone();
            join_set.spawn(async move {
                let Ok(_permit) = sem.acquire_owned().await else {
                    return (miss.idx, miss.previous);
                };
                match extract_loaded(&miss.file, miss.modified, miss.size, &config, max_concurrent)
                    .await
                {
                    Ok(p) => (miss.idx, Some(Arc::new(p))),
                    // shortcut: a broken bundle is retried (and logged) on every poll, remember failed mtimes if logs get noisy.
                    Err(err) => {
                        tracing::warn!(file = %miss.file.display(), %err, "plugin bundle failed to load");
                        (miss.idx, miss.previous)
                    }
                }
            });
        }
        while let Some(res) = join_set.join_next().await {
            if let Ok((idx, plugin)) = res
                && let Some(slot) = slots.get_mut(idx)
            {
                *slot = plugin;
            }
        }
    }

    #[must_use]
    pub async fn list(&self) -> Vec<PluginManifest> {
        self.registry
            .read()
            .await
            .plugins
            .iter()
            .map(|p| p.manifest.clone())
            .collect()
    }

    /// First plugin of `kind` whose `urlPatterns` match and whose `canHandle` agrees.
    pub async fn find(&self, url: &str, kind: PluginKind) -> Option<PluginManifest> {
        self.find_loaded(url, kind)
            .await
            .map(|p| p.manifest.clone())
    }

    async fn find_loaded(&self, url: &str, kind: PluginKind) -> Option<Arc<Loaded>> {
        let candidates = self.registry.read().await.candidates(url, kind);
        for plugin in candidates {
            let handles = self
                .call(&plugin, "canHandle", CallArgs::UrlOnly(url))
                .await;
            if handles.is_ok_and(|json| json == "true") {
                return Some(plugin);
            }
        }
        None
    }

    async fn plugin_client(&self, plugin: &Loaded) -> Result<Client, PluginError> {
        plugin
            .client
            .get_or_try_init(|| async {
                net::client(self.config.allow_private_network, &self.proxy)
                    .map_err(|e| PluginError::Http(e.to_string()))
            })
            .await
            .cloned()
    }

    async fn plugin_source<'a>(&self, plugin: &'a Loaded) -> Result<&'a str, PluginError> {
        let source = plugin
            .source
            .get_or_try_init(|| async {
                let path = plugin.file.clone();
                tokio::task::spawn_blocking(move || std::fs::read_to_string(&path))
                    .await
                    .map_err(|e| PluginError::Execution(e.to_string()))?
                    .map_err(|e| PluginError::Execution(e.to_string()))
            })
            .await?;
        Ok(source.as_str())
    }

    async fn account_client(&self, account_id: &str) -> Result<Client, PluginError> {
        if let Some(client) = self.account_clients.read().await.get(account_id) {
            return Ok(client.clone());
        }
        let client = net::client(self.config.allow_private_network, &self.proxy)
            .map_err(|e| PluginError::Http(e.to_string()))?;
        let mut map = self.account_clients.write().await;
        Ok(map.entry(account_id.to_owned()).or_insert(client).clone())
    }

    /// Drops the in-memory HTTP client and cookie jar associated with `account_id`.
    pub async fn forget_account(&self, account_id: &str) {
        self.account_clients.write().await.remove(account_id);
    }

    async fn call(
        &self,
        plugin: &Loaded,
        method: &str,
        args: CallArgs<'_>,
    ) -> Result<String, PluginError> {
        let _permit = plugin
            .permits
            .acquire()
            .await
            .map_err(|_| PluginError::Execution("plugin semaphore closed".to_owned()))?;
        let popped = plugin.idle.lock().ok().and_then(|mut pool| pool.pop());
        let instance = if let Some(instance) = popped {
            instance
        } else {
            let source = self.plugin_source(plugin).await?;
            let client = self.plugin_client(plugin).await?;
            let name = plugin.file.display().to_string();
            Instance::new(
                &name,
                source,
                &client,
                &self.config,
                &self.captcha,
                #[cfg(feature = "replay")]
                &self.replay,
            )
            .await?
            .0
        };
        let deps = HostDeps {
            allow_private: self.config.allow_private_network,
            probe: false,
            deadline: Arc::clone(&instance.deadline),
            captcha: Arc::clone(&self.captcha),
            #[cfg(feature = "replay")]
            replay: Arc::clone(&self.replay),
        };
        let result = instance
            .call(
                &plugin.manifest.id,
                method,
                args,
                self.config.call_timeout,
                deps,
            )
            .await;
        // `QuickJS` state is unreliable after an interrupt or allocation failure.
        if !matches!(result, Err(PluginError::Timeout | PluginError::OutOfMemory))
            && self.config.max_idle_instances > 0
            && let Ok(mut pool) = plugin.idle.lock()
            && pool.len() < self.config.max_idle_instances
        {
            pool.push(instance);
        }
        result
    }

    pub async fn check_online(&self, url: &str) -> Result<OnlineCheckResult, PluginError> {
        match self.find_loaded(url, PluginKind::Hoster).await {
            Some(plugin) => parse(
                &self
                    .call(&plugin, "checkOnline", CallArgs::HostUrl(url))
                    .await?,
            ),
            None => Err(PluginError::NoPlugin(url.to_owned())),
        }
    }

    /// Runs `checkOnline` directly on a previously matched hoster `plugin_id` without repeating `canHandle`.
    pub async fn check_online_by_id(
        &self,
        plugin_id: &str,
        url: &str,
    ) -> Result<OnlineCheckResult, PluginError> {
        let plugin = self
            .registry
            .read()
            .await
            .plugins
            .iter()
            .find(|p| p.manifest.kind == PluginKind::Hoster && p.manifest.id == plugin_id)
            .cloned()
            .ok_or_else(|| PluginError::NoPlugin(url.to_owned()))?;
        parse(
            &self
                .call(&plugin, "checkOnline", CallArgs::HostUrl(url))
                .await?,
        )
    }

    pub async fn resolve_download(&self, url: &str) -> Result<ResolvedDownload, PluginError> {
        self.resolve_download_as(url, None).await
    }

    /// Resolves `url` in non-interactive probe mode (`captcha.solve` and `wait` fail fast)
    /// so callers can `HEAD`-probe a direct media URL for its file size during link checks.
    pub async fn resolve_download_probe(&self, url: &str) -> Result<ResolvedDownload, PluginError> {
        let Some(plugin) = self.find_loaded(url, PluginKind::Hoster).await else {
            return Err(PluginError::NoPlugin(url.to_owned()));
        };
        let args = CallArgs::ProbeUrl {
            client: self.plugin_client(&plugin).await?,
            url,
        };
        parse(&self.call(&plugin, "resolveDownload", args).await?)
    }

    /// Resolves `url` using the matching hoster plugin, optionally passing account credentials
    /// only when the account's `hoster` matches that plugin's `manifest.id` (ADR-021).
    pub async fn resolve_download_as(
        &self,
        url: &str,
        account: Option<(&str, &str, &Credentials)>,
    ) -> Result<ResolvedDownload, PluginError> {
        let Some(plugin) = self.find_loaded(url, PluginKind::Hoster).await else {
            return Err(PluginError::NoPlugin(url.to_owned()));
        };
        let args = match account.filter(|(hoster, _, _)| *hoster == plugin.manifest.id) {
            Some((_, account_id, creds)) => CallArgs::AccountUrl {
                client: self.account_client(account_id).await?,
                url,
                creds,
            },
            None => CallArgs::HostUrl(url),
        };
        parse(&self.call(&plugin, "resolveDownload", args).await?)
    }

    /// Resolves `url` through the account plugin `plugin_id` (hoster or multihost) with that
    /// account's own cookie jar; the core only passes an account to the plugin it belongs to.
    pub async fn resolve_download_with(
        &self,
        plugin_id: &str,
        url: &str,
        account_id: &str,
        creds: &Credentials,
    ) -> Result<ResolvedDownload, PluginError> {
        let plugin = self.account_plugin(plugin_id).await?;
        let client = self.account_client(account_id).await?;
        let args = CallArgs::AccountUrl { client, url, creds };
        parse(&self.call(&plugin, "resolveDownload", args).await?)
    }

    /// Calls a hoster or multihost plugin's `login` method with a per-account cookie jar.
    pub async fn login(
        &self,
        hoster: &str,
        account_id: &str,
        creds: &Credentials,
    ) -> Result<AccountInfo, PluginError> {
        let plugin = self.account_plugin(hoster).await?;
        let client = self.account_client(account_id).await?;
        let mut info: AccountInfo = parse(
            &self
                .call(&plugin, "login", CallArgs::AccountLogin { client, creds })
                .await?,
        )?;
        if plugin.manifest.kind != PluginKind::Multihost {
            info.hosts.clear();
        }
        Ok(info)
    }

    /// Loaded hoster or multihost plugin `id` that implements `login`.
    async fn account_plugin(&self, id: &str) -> Result<Arc<Loaded>, PluginError> {
        let plugin = self
            .registry
            .read()
            .await
            .plugins
            .iter()
            .find(|p| p.manifest.kind != PluginKind::Decrypter && p.manifest.id == id)
            .cloned()
            .ok_or_else(|| PluginError::NoPlugin(id.to_owned()))?;
        if !plugin.manifest.supports_accounts {
            return Err(PluginError::Execution(format!(
                "plugin {id} does not support accounts"
            )));
        }
        Ok(plugin)
    }

    pub async fn decrypt_links(&self, url: &str) -> Result<DecryptedLinks, PluginError> {
        match self.find_loaded(url, PluginKind::Decrypter).await {
            Some(plugin) => {
                let json = self
                    .call(&plugin, "decryptLinks", CallArgs::HostUrl(url))
                    .await?;
                parse::<RawDecryptResult>(&json).map(DecryptedLinks::from)
            }
            None => Err(PluginError::NoPlugin(url.to_owned())),
        }
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum RawDecryptedLink {
    Url(String),
    Rich(DecryptedLink),
}

#[derive(Deserialize)]
#[serde(untagged)]
enum RawDecryptResult {
    Urls(Vec<String>),
    Rich {
        #[serde(default, alias = "packageName")]
        package_name: Option<String>,
        links: Vec<RawDecryptedLink>,
    },
}

impl From<RawDecryptResult> for DecryptedLinks {
    fn from(raw: RawDecryptResult) -> Self {
        match raw {
            RawDecryptResult::Urls(urls) => Self {
                package_name: None,
                links: urls
                    .into_iter()
                    .map(|url| DecryptedLink {
                        url,
                        filename: None,
                        size_bytes: None,
                    })
                    .collect(),
            },
            RawDecryptResult::Rich {
                package_name,
                links,
            } => Self {
                package_name,
                links: links
                    .into_iter()
                    .map(|entry| match entry {
                        RawDecryptedLink::Url(url) => DecryptedLink {
                            url,
                            filename: None,
                            size_bytes: None,
                        },
                        RawDecryptedLink::Rich(link) => link,
                    })
                    .collect(),
            },
        }
    }
}

fn file_key(path: &Path) -> String {
    path.file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
}

fn build_loaded(
    file: PathBuf,
    modified: SystemTime,
    size: u64,
    preloaded_source: Option<String>,
    manifest: PluginManifest,
    max_concurrent: usize,
) -> Result<Loaded, PluginError> {
    if manifest.min_host_api > crate::HOST_API {
        return Err(PluginError::Execution(format!(
            "requires host API {}, this host has {}",
            manifest.min_host_api,
            crate::HOST_API
        )));
    }
    let patterns = manifest
        .url_patterns
        .iter()
        .map(|p| Regex::new(p).map_err(|e| PluginError::InvalidResult(format!("urlPatterns: {e}"))))
        .collect::<Result<_, _>>()?;
    let source = preloaded_source.map_or_else(OnceCell::new, OnceCell::from);
    Ok(Loaded {
        file,
        modified,
        size,
        source,
        manifest,
        patterns,
        client: OnceCell::new(),
        permits: Arc::new(Semaphore::new(max_concurrent.max(1))),
        idle: StdMutex::new(Vec::new()),
    })
}

async fn extract_loaded(
    file: &Path,
    modified: SystemTime,
    size: u64,
    config: &HostConfig,
    max_concurrent: usize,
) -> Result<Loaded, PluginError> {
    let path = file.to_path_buf();
    let source = tokio::task::spawn_blocking(move || std::fs::read_to_string(&path))
        .await
        .map_err(|e| PluginError::Execution(e.to_string()))?
        .map_err(|e| PluginError::Execution(e.to_string()))?;
    let name = file_key(file);
    let (manifest_json, has_login) = Instance::extract_manifest(&name, &source, config).await?;
    let mut manifest: PluginManifest = parse(&manifest_json)?;
    manifest.supports_accounts = has_login;
    build_loaded(
        file.to_path_buf(),
        modified,
        size,
        Some(source),
        manifest,
        max_concurrent,
    )
}

/// `*.js` files in `dir` sorted by path, with their modification times and byte sizes.
fn bundle_files(dir: &Path) -> Vec<(PathBuf, SystemTime, u64)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<(PathBuf, SystemTime, u64)> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|ext| ext == "js"))
        .filter_map(|p| {
            let meta = std::fs::metadata(&p).ok()?;
            let modified = meta.modified().ok()?;
            Some((p, modified, meta.len()))
        })
        .collect();
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}
