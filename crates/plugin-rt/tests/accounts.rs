//! Replay tests for catalog hoster accounts (ADR-033); fixtures are anonymised per ADR-026.
//!
//! Every premium path must resolve without a wait or a captcha, a free account must keep the
//! plugin's free path, and only a definite credential rejection may report `invalid`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use fetchdeck_plugin_rt::{
    AccountErrorKind, Credentials, HostConfig, PluginError, QuickJsHost, RecordedResponse,
};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn read_replay(path: &Path) -> Vec<RecordedResponse> {
    let raw = std::fs::read_to_string(path).expect("read replay fixture");
    serde_json::from_str(&raw).expect("parse replay json")
}

fn account_replay(id: &str) -> Vec<RecordedResponse> {
    read_replay(
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/hosters")
            .join(id)
            .join("replay-account.json"),
    )
}

fn free_replay(id: &str) -> Vec<RecordedResponse> {
    read_replay(
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/hosters")
            .join(id)
            .join("replay.json"),
    )
}

async fn hoster_host(id: &str, responses: Vec<RecordedResponse>) -> QuickJsHost {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let dir: PathBuf = std::env::temp_dir().join(format!("fetchdeck_accounts_{nanos}_{seq}"));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let src = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../plugins/dist")
        .join(format!("{id}.js"));
    assert!(
        src.exists(),
        "missing plugin bundle {}: run `bun run build` in plugins/ first",
        src.display()
    );
    std::fs::copy(&src, dir.join(format!("{id}.js"))).expect("copy bundle");
    let host = QuickJsHost::new(&dir, HostConfig::default()).await;
    host.set_fetch_replay(responses);
    let _ = std::fs::remove_dir_all(&dir);
    host
}

/// Keeps the replay entries whose text holds `marker` (a good / bad / free answer of one endpoint).
fn only(entries: Vec<RecordedResponse>, marker: &str) -> Vec<RecordedResponse> {
    entries
        .into_iter()
        .filter(|e| e.text.contains(marker))
        .collect()
}

/// Keeps the replay entries whose URL holds `marker`.
fn only_url(entries: Vec<RecordedResponse>, marker: &str) -> Vec<RecordedResponse> {
    entries
        .into_iter()
        .filter(|e| e.url.contains(marker))
        .collect()
}

/// Keeps the replay entries whose recorded POST body holds `marker`.
fn only_body(entries: Vec<RecordedResponse>, marker: &str) -> Vec<RecordedResponse> {
    entries
        .into_iter()
        .filter(|e| e.body_contains.iter().any(|b| b.contains(marker)))
        .collect()
}

fn creds(password: &str) -> Credentials {
    Credentials {
        username: "sample-user".to_owned(),
        password: password.to_owned(),
        session: None,
    }
}

fn creds_with(password: &str, session: &str) -> Credentials {
    Credentials {
        username: "sample-user".to_owned(),
        password: password.to_owned(),
        session: Some(session.to_owned()),
    }
}

async fn resolve_kind(
    host: &QuickJsHost,
    id: &str,
    url: &str,
    c: &Credentials,
) -> AccountErrorKind {
    match host.resolve_download_with(id, url, "acc-1", c).await {
        Err(PluginError::Account { kind, .. }) => kind,
        other => panic!("{id} {url}: expected an account error, got {other:?}"),
    }
}

// ── pixeldrain: API key in the password field, HTTP basic auth on every call ──────────────

const PIXELDRAIN_URL: &str = "https://pixeldrain.com/u/AAAAAAAA";

#[tokio::test]
async fn pixeldrain_login_reports_premium() {
    let host = hoster_host(
        "pixeldrain",
        only(account_replay("pixeldrain"), "\"type\":\"pro\""),
    )
    .await;
    let info = host
        .login("pixeldrain", "acc-1", &creds("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.session, None);
}

#[tokio::test]
async fn pixeldrain_premium_resolves_direct() {
    let host = hoster_host("pixeldrain", account_replay("pixeldrain")).await;
    // The replayed file info demands a captcha; the account key must skip it without a solver.
    let resolved = host
        .resolve_download_with("pixeldrain", PIXELDRAIN_URL, "acc-1", &creds("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://pixeldrain.com/api/file/AAAAAAAA?download"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
    assert!(
        resolved
            .headers
            .get("Authorization")
            .is_some_and(|v| v.starts_with("Basic ")),
        "{:?}",
        resolved.headers
    );
}

#[tokio::test]
async fn pixeldrain_bad_credentials_are_invalid() {
    let host = hoster_host(
        "pixeldrain",
        account_replay("pixeldrain")
            .into_iter()
            .filter(|e| e.status == 401)
            .collect(),
    )
    .await;
    let info = host
        .login("pixeldrain", "acc-1", &creds("BADKEY00000"))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn pixeldrain_free_account_uses_free_path() {
    let mut entries = only(account_replay("pixeldrain"), "\"type\":\"free\"");
    entries.extend(only_url(account_replay("pixeldrain"), "/info"));
    let host = hoster_host("pixeldrain", entries).await;
    let info = host
        .login("pixeldrain", "acc-1", &creds("FREEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));

    let resolved = host
        .resolve_download_with("pixeldrain", PIXELDRAIN_URL, "acc-1", &creds("FREEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://pixeldrain.com/api/file/AAAAAAAA?download"
    );
}

// ── pcloud: username + password trade for an auth token, premium only ─────────────────────

const PCLOUD_URL: &str = "https://pcloud.com/publink/show?code=SAMPLE01&fileid=1001";
const PCLOUD_DL: &str = "https://cdn1.example.invalid/dl/abc/doc.pdf";

#[tokio::test]
async fn pcloud_login_reports_premium() {
    let host = hoster_host(
        "pcloud",
        only_url(account_replay("pcloud"), "password=sample-pass&"),
    )
    .await;
    let info = host
        .login("pcloud", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
}

#[tokio::test]
async fn pcloud_premium_resolves_direct() {
    let host = hoster_host(
        "pcloud",
        account_replay("pcloud")
            .into_iter()
            .filter(|e| e.url.contains("auth=FAKETOKEN0000"))
            .collect(),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "pcloud",
            PCLOUD_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, PCLOUD_DL);
    assert_eq!(resolved.filename.as_deref(), Some("doc.pdf"));
}

#[tokio::test]
async fn pcloud_bad_credentials_are_invalid() {
    let host = hoster_host(
        "pcloud",
        account_replay("pcloud")
            .into_iter()
            .filter(|e| e.url.contains("BADPASS0000") || e.url.contains("auth=STALE000000"))
            .collect(),
    )
    .await;
    let info = host
        .login("pcloud", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    // A stored auth token the API no longer knows is `invalid`, so the core logs in once more.
    assert_eq!(
        resolve_kind(
            &host,
            "pcloud",
            PCLOUD_URL,
            &creds_with("sample-pass", "STALE000000")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn pcloud_free_account_uses_free_path() {
    let host = hoster_host(
        "pcloud",
        account_replay("pcloud")
            .into_iter()
            .filter(|e| e.text.contains("\"premium\":false") || e.url.ends_with("fileid=1001"))
            .collect(),
    )
    .await;
    let info = host
        .login("pcloud", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free public-link download runs without the auth parameter.
    let resolved = host
        .resolve_download_with("pcloud", PCLOUD_URL, "acc-1", &creds("freepass000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, PCLOUD_DL);
}

// ── rapidgator: API v2 login, token in the session ────────────────────────────────────────

const RAPIDGATOR_URL: &str =
    "https://rapidgator.net/file/0123456789abcdef0123456789abcdef/sample-archive.zip.html";
const RAPIDGATOR_DL: &str = "https://download.example.invalid/dl/AAAAAAAA/sample-archive.zip";

#[tokio::test]
async fn rapidgator_login_reports_premium() {
    let host = hoster_host(
        "rapidgator",
        account_replay("rapidgator")
            .into_iter()
            .filter(|e| !e.text.contains("Wrong e-mail") && !e.url.contains("STALE000000"))
            .collect(),
    )
    .await;
    let info = host
        .login("rapidgator", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    // The API date is seconds at the end of the paid day.
    assert_eq!(info.expires_at, Some(1_798_848_000_000));
    assert_eq!(info.traffic_left_bytes, Some(1_610_612_736));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
}

#[tokio::test]
async fn rapidgator_premium_resolves_direct() {
    let host = hoster_host(
        "rapidgator",
        account_replay("rapidgator")
            .into_iter()
            .filter(|e| e.url.contains("file/download?token=FAKETOKEN0000"))
            .collect(),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "rapidgator",
            RAPIDGATOR_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, RAPIDGATOR_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
}

#[tokio::test]
async fn rapidgator_bad_credentials_are_invalid() {
    let host = hoster_host(
        "rapidgator",
        account_replay("rapidgator")
            .into_iter()
            .filter(|e| e.text.contains("Wrong e-mail") || e.url.contains("STALE000000"))
            .collect(),
    )
    .await;
    let info = host
        .login("rapidgator", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "rapidgator",
            RAPIDGATOR_URL,
            &creds_with("sample-pass", "STALE000000")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn rapidgator_free_account_uses_free_path() {
    let mut entries = only(account_replay("rapidgator"), "premium\":false");
    entries.extend(only_url(
        account_replay("rapidgator"),
        "password=freepass000",
    ));
    entries.extend(free_replay("rapidgator"));
    let host = hoster_host("rapidgator", entries).await;

    let info = host
        .login("rapidgator", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // The free web path still runs its timer and captcha; the API path would instead have no
    // recorded `file/download` answer.
    let err = host
        .resolve_download_with("rapidgator", RAPIDGATOR_URL, "acc-1", &creds("freepass000"))
        .await;
    assert!(matches!(err, Err(PluginError::Captcha(_))), "{err:?}");
}

// ── wetransfer: exported token JSON in the password field ─────────────────────────────────

const WETRANSFER_URL: &str = "https://wetransfer.com/downloads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/12345678?file=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const WETRANSFER_DL: &str = "https://download.example.invalid/files/sample-file.bin?sig=xyz";
const WETRANSFER_TOKEN: &str =
    "{\"data\":{\"access_token\":\"FAKETOKEN0000\",\"expiresAt\":1798761600000}}";

fn wetransfer_creds(password: &str) -> Credentials {
    Credentials {
        username: "sample-user".to_owned(),
        password: password.to_owned(),
        session: None,
    }
}

#[tokio::test]
async fn wetransfer_login_reports_premium() {
    let host = hoster_host(
        "wetransfer",
        only(account_replay("wetransfer"), "\"tier\":\"pro\""),
    )
    .await;
    let info = host
        .login("wetransfer", "acc-1", &wetransfer_creds(WETRANSFER_TOKEN))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
}

#[tokio::test]
async fn wetransfer_premium_resolves_direct() {
    let host = hoster_host("wetransfer", account_replay("wetransfer")).await;
    let resolved = host
        .resolve_download_with(
            "wetransfer",
            WETRANSFER_URL,
            "acc-1",
            &creds_with(WETRANSFER_TOKEN, "FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, WETRANSFER_DL);
}

#[tokio::test]
async fn wetransfer_bad_credentials_are_invalid() {
    let host = hoster_host(
        "wetransfer",
        account_replay("wetransfer")
            .into_iter()
            .filter(|e| e.status == 401)
            .collect(),
    )
    .await;
    let info = host
        .login("wetransfer", "acc-1", &wetransfer_creds(WETRANSFER_TOKEN))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn wetransfer_free_account_uses_free_path() {
    let host = hoster_host(
        "wetransfer",
        only(account_replay("wetransfer"), "\"tier\":\"free\"")
            .into_iter()
            .chain(
                account_replay("wetransfer")
                    .into_iter()
                    .filter(|e| e.method == "POST" || e.url.contains("/downloads/")),
            )
            .collect(),
    )
    .await;
    let info = host
        .login("wetransfer", "acc-1", &wetransfer_creds(WETRANSFER_TOKEN))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));

    // A free account still signs the anonymous transfer download; nothing waits, no captcha.
    let resolved = host
        .resolve_download_with(
            "wetransfer",
            WETRANSFER_URL,
            "acc-1",
            &creds_with(WETRANSFER_TOKEN, "FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, WETRANSFER_DL);
}

// ── onefichier: API key in the password field, paid keys download through the API ─────────

const ONEFICHIER_URL: &str = "https://1fichier.com/?samplefile01";
const ONEFICHIER_DL: &str = "https://download.example.invalid/dl/AAAAAAAA/sample-archive.zip";

#[tokio::test]
async fn onefichier_login_reports_premium() {
    let host = hoster_host(
        "onefichier",
        only(account_replay("onefichier"), "\"offer\":1"),
    )
    .await;
    let info = host
        .login("onefichier", "acc-1", &creds("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("FAKEKEY0000"));
}

#[tokio::test]
async fn onefichier_premium_resolves_direct() {
    let host = hoster_host(
        "onefichier",
        only_url(account_replay("onefichier"), "download/get_token.cgi"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "onefichier",
            ONEFICHIER_URL,
            "acc-1",
            &creds_with("FAKEKEY0000", "FAKEKEY0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, ONEFICHIER_DL);
}

#[tokio::test]
async fn onefichier_bad_credentials_are_invalid() {
    let host = hoster_host(
        "onefichier",
        only(account_replay("onefichier"), "No such user"),
    )
    .await;
    let info = host
        .login("onefichier", "acc-1", &creds("BADKEY00000"))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn onefichier_free_account_uses_free_path() {
    let mut entries = only(account_replay("onefichier"), "\"offer\":0");
    entries.extend(free_replay("onefichier"));
    let host = hoster_host("onefichier", entries).await;

    let info = host
        .login("onefichier", "acc-1", &creds("FREEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the website path still trades the page form for the host link.
    let resolved = host
        .resolve_download_with("onefichier", ONEFICHIER_URL, "acc-1", &creds("FREEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://a-1.example.invalid/c1234567890");
}

// ── sankakucomplex: OIDC login traded for an API token, premium posts need it ─────────────

const SANSAKU_PREMIUM_URL: &str = "https://chan.sankakucomplex.com/post/show/900001";

#[tokio::test]
async fn sankakucomplex_login_reports_premium() {
    let host = hoster_host(
        "sankakucomplex",
        account_replay("sankakucomplex")
            .into_iter()
            .filter(|e| {
                !e.text.contains("\"success\":false")
                    && !e.text.contains(">Free<")
                    && !e.text.contains("id_range:900001")
            })
            .collect(),
    )
    .await;
    let info = host
        .login("sankakucomplex", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.session.as_deref(), Some("FAKEAPITOKEN0000"));
}

#[tokio::test]
async fn sankakucomplex_premium_resolves_direct() {
    let host = hoster_host(
        "sankakucomplex",
        only_url(account_replay("sankakucomplex"), "id_range:900001"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "sankakucomplex",
            SANSAKU_PREMIUM_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKEAPITOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/posts/900001.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("900001.jpg"));
}

#[tokio::test]
async fn sankakucomplex_bad_credentials_are_invalid() {
    let host = hoster_host(
        "sankakucomplex",
        account_replay("sankakucomplex")
            .into_iter()
            .filter(|e| e.method == "GET" || e.text.contains("\"success\":false"))
            .collect(),
    )
    .await;
    let info = host
        .login("sankakucomplex", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn sankakucomplex_free_account_uses_free_path() {
    let mut entries = account_replay("sankakucomplex")
        .into_iter()
        .filter(|e| {
            !e.text.contains("\"success\":false")
                && !e.text.contains(">Plus<")
                && !e.text.contains("id_range:900001")
        })
        .collect::<Vec<_>>();
    entries.extend(free_replay("sankakucomplex"));
    let host = hoster_host("sankakucomplex", entries).await;

    let info = host
        .login("sankakucomplex", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the post API is called anonymously and free posts still resolve.
    let resolved = host
        .resolve_download_with(
            "sankakucomplex",
            "https://chan.sankakucomplex.com/post/show/samplePost1",
            "acc-1",
            &creds("freepass000"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://s.example.invalid/data/samplePost1.png"
    );
}

// ── depositfiles: website API login, Gold tokens resolve through the API ──────────────────

const DEPOSITFILES_URL: &str = "https://depositfiles.com/en/files/sample01";

#[tokio::test]
async fn depositfiles_login_reports_premium() {
    let host = hoster_host(
        "depositfiles",
        only_url(account_replay("depositfiles"), "password=sample-pass"),
    )
    .await;
    let info = host
        .login("depositfiles", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
}

#[tokio::test]
async fn depositfiles_premium_resolves_direct() {
    let host = hoster_host(
        "depositfiles",
        only_url(account_replay("depositfiles"), "file_id=sample01"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "depositfiles",
            DEPOSITFILES_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/dl/AAAAAAAA/sample-archive.zip"
    );
}

#[tokio::test]
async fn depositfiles_bad_credentials_are_invalid() {
    let host = hoster_host(
        "depositfiles",
        account_replay("depositfiles")
            .into_iter()
            .filter(|e| e.url.contains("BADPASS0000") || e.url.contains("CAPTCHAPASS"))
            .collect(),
    )
    .await;
    let info = host
        .login("depositfiles", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    // A login captcha is not a credential problem: it must surface as a plain error.
    let captcha = host
        .login("depositfiles", "acc-1", &creds("CAPTCHAPASS"))
        .await;
    assert!(captcha.is_err(), "{captcha:?}");
}

#[tokio::test]
async fn depositfiles_free_account_uses_free_path() {
    let mut entries = only_url(account_replay("depositfiles"), "password=freepass000");
    entries.extend(free_replay("depositfiles"));
    let host = hoster_host("depositfiles", entries).await;

    let info = host
        .login("depositfiles", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // The free path still runs its timer and captcha; no solver is configured here.
    let err = host
        .resolve_download_with(
            "depositfiles",
            DEPOSITFILES_URL,
            "acc-1",
            &creds("freepass000"),
        )
        .await;
    assert!(matches!(err, Err(PluginError::Captcha(_))), "{err:?}");
}

// ── model-kartei: website form login, VIP session cookies unlock the media ────────────────

const MODELKARTEI_PREMIUM_URL: &str = "https://www.model-kartei.de/photos/photo/54321/";

#[tokio::test]
async fn model_kartei_login_reports_premium() {
    let host = hoster_host(
        "model-kartei",
        only_url(account_replay("model-kartei"), "login.model-kartei.de/"),
    )
    .await;
    let info = host
        .login("model-kartei", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.session.as_deref(), Some("PHPSESSID=FAKESESSION01"));
}

#[tokio::test]
async fn model_kartei_premium_resolves_direct() {
    let host = hoster_host(
        "model-kartei",
        only_url(account_replay("model-kartei"), "photo/54321"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "model-kartei",
            MODELKARTEI_PREMIUM_URL,
            "acc-1",
            &creds_with("sample-pass", "PHPSESSID=FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/photos/54321.jpg"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("2025_02_03_54321_VIP Set.jpg")
    );
}

#[tokio::test]
async fn model_kartei_bad_credentials_are_invalid() {
    let host = hoster_host(
        "model-kartei",
        account_replay("model-kartei")
            .into_iter()
            .filter(|e| !e.text.contains("VIP-Account") && !e.text.contains("class=\"logout\""))
            .collect(),
    )
    .await;
    let info = host
        .login("model-kartei", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn model_kartei_free_account_uses_free_path() {
    let mut entries = account_replay("model-kartei")
        .into_iter()
        .filter(|e| !e.text.contains("VIP-Account") && !e.text.contains("Login fehlgeschlagen"))
        .collect::<Vec<_>>();
    entries.extend(free_replay("model-kartei"));
    let host = hoster_host("model-kartei", entries).await;

    let info = host
        .login("model-kartei", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    let resolved = host
        .resolve_download_with(
            "model-kartei",
            "https://www.model-kartei.de/photos/photo/12345/",
            "acc-1",
            &creds("freepass000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/photos/12345.jpg");
}

// ── nitroflare: API key login, premium API downloads without timer or captcha ─────────────

const NITROFLARE_URL: &str = "https://nitroflare.com/view/SAMPLEFILE123";

#[tokio::test]
async fn nitroflare_login_reports_premium() {
    let host = hoster_host(
        "nitroflare",
        only_url(account_replay("nitroflare"), "premiumKey=FAKEKEY0000"),
    )
    .await;
    let info = host
        .login("nitroflare", "acc-1", &creds("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(1_073_741_824));
    assert_eq!(info.session.as_deref(), Some("FAKEKEY0000"));
}

#[tokio::test]
async fn nitroflare_premium_resolves_direct() {
    let host = hoster_host(
        "nitroflare",
        only_url(
            account_replay("nitroflare"),
            "getDownloadLink?user=sample-user",
        ),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "nitroflare",
            NITROFLARE_URL,
            "acc-1",
            &creds_with("FAKEKEY0000", "FAKEKEY0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/dl/AAAAAAAA/sample-archive.zip"
    );

    // The daily volume cap clears by itself, so it is a plain error, not an account state.
    let capped = host
        .resolve_download_with(
            "nitroflare",
            "https://nitroflare.com/view/QUOTAFILE001",
            "acc-1",
            &creds_with("FAKEKEY0000", "FAKEKEY0000"),
        )
        .await;
    assert!(
        matches!(capped, Err(PluginError::Execution(_))),
        "{capped:?}"
    );
}

#[tokio::test]
async fn nitroflare_bad_credentials_are_invalid() {
    let host = hoster_host(
        "nitroflare",
        account_replay("nitroflare")
            .into_iter()
            .filter(|e| e.url.contains("BADKEY00000") || e.url.contains("STALE000000"))
            .collect(),
    )
    .await;
    let info = host
        .login("nitroflare", "acc-1", &creds("BADKEY00000"))
        .await
        .expect("login");
    assert!(!info.valid);
    // A stale premium key is `invalid` during a download, so the core logs in once more.
    assert_eq!(
        resolve_kind(
            &host,
            "nitroflare",
            NITROFLARE_URL,
            &creds_with("FAKEKEY0000", "STALE000000"),
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn nitroflare_free_account_uses_free_path() {
    let mut entries = only_url(account_replay("nitroflare"), "premiumKey=FREEKEY0000");
    entries.extend(free_replay("nitroflare"));
    let host = hoster_host("nitroflare", entries).await;

    let info = host
        .login("nitroflare", "acc-1", &creds("FREEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // The free path still runs its timer and captcha; no solver is configured here.
    let err = host
        .resolve_download_with("nitroflare", NITROFLARE_URL, "acc-1", &creds("FREEKEY0000"))
        .await;
    assert!(matches!(err, Err(PluginError::Captcha(_))), "{err:?}");
}

// ── uploadhaven: website form login, a Premium account skips the countdown ───────────────

const UPLOADHAVEN_URL: &str = "https://uploadhaven.com/download/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

#[tokio::test]
async fn uploadhaven_login_reports_premium() {
    let mut entries = only_url(account_replay("uploadhaven"), "/account/login")
        .into_iter()
        .filter(|e| e.method == "GET")
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("uploadhaven"),
        "password=sample-pass",
    ));
    let host = hoster_host("uploadhaven", entries).await;
    let info = host
        .login("uploadhaven", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("uh_session=FAKESESSION01"));
}

#[tokio::test]
async fn uploadhaven_premium_resolves_direct() {
    // The replayed page carries a 900 s countdown: only the Premium path can skip it.
    let mut entries = only(account_replay("uploadhaven"), "value=\"premium\"");
    entries.extend(only_body(account_replay("uploadhaven"), "type=premium"));
    let host = hoster_host("uploadhaven", entries).await;
    let resolved = host
        .resolve_download_with(
            "uploadhaven",
            UPLOADHAVEN_URL,
            "acc-1",
            &creds_with("sample-pass", "uh_session=FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/get/sample-release.zip?key=premium123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-release.zip"));
}

#[tokio::test]
async fn uploadhaven_bad_credentials_are_invalid() {
    let mut entries = only_url(account_replay("uploadhaven"), "/account/login")
        .into_iter()
        .filter(|e| e.method == "GET")
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("uploadhaven"),
        "password=BADPASS0000",
    ));
    entries.extend(account_replay("uploadhaven").into_iter().filter(|e| {
        e.method == "GET"
            && e.final_url
                .as_deref()
                .is_some_and(|u| u.ends_with("/account/login"))
            && e.url.contains("/download/")
    }));
    let host = hoster_host("uploadhaven", entries).await;
    let info = host
        .login("uploadhaven", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    // A stored session the site no longer honours is `invalid`, so the core logs in once more.
    assert_eq!(
        resolve_kind(
            &host,
            "uploadhaven",
            UPLOADHAVEN_URL,
            &creds_with("sample-pass", "STALESESSION01")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn uploadhaven_free_account_uses_free_path() {
    let mut entries = only_url(account_replay("uploadhaven"), "/account/login")
        .into_iter()
        .filter(|e| e.method == "GET")
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("uploadhaven"),
        "password=freepass000",
    ));
    entries.extend(only(account_replay("uploadhaven"), "value=\"free\""));
    entries.extend(only_body(account_replay("uploadhaven"), "type=free"));
    let host = hoster_host("uploadhaven", entries).await;

    let info = host
        .login("uploadhaven", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free path still runs its countdown, then submits the free form.
    let resolved = host
        .resolve_download_with(
            "uploadhaven",
            UPLOADHAVEN_URL,
            "acc-1",
            &creds("freepass000"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/get/sample-release.zip?key=free123"
    );
}

// ── filestore.to: website form login, a Premium account skips the countdown ──────────────

const FILESTORE_URL: &str = "https://filestore.to/?d=AAAAAAAA";

#[tokio::test]
async fn filestore_login_reports_premium() {
    let mut entries = only_url(account_replay("filestore"), "/login")
        .into_iter()
        .filter(|e| e.method == "GET")
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("filestore"),
        "Password=sample-pass",
    ));
    entries.extend(only(account_replay("filestore"), "text-success"));
    let host = hoster_host("filestore", entries).await;
    let info = host
        .login("filestore", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("PHPSESSID=FAKESESSION01"));
}

#[tokio::test]
async fn filestore_premium_resolves_direct() {
    // The replayed second page demands a 900 s wait: only the Premium path can skip it.
    let host = hoster_host(
        "filestore",
        only_url(account_replay("filestore"), "d=AAAAAAAA"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "filestore",
            FILESTORE_URL,
            "acc-1",
            &creds_with("sample-pass", "PHPSESSID=FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/premium/AAAAAAAA/sample-pack.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));
}

#[tokio::test]
async fn filestore_bad_credentials_are_invalid() {
    let mut entries = only_url(account_replay("filestore"), "/login")
        .into_iter()
        .filter(|e| e.method == "GET")
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("filestore"),
        "Password=BADPASS0000",
    ));
    entries.extend(account_replay("filestore").into_iter().filter(|e| {
        e.url.ends_with("/konto")
            && e.final_url
                .as_deref()
                .is_some_and(|u| u.ends_with("/login"))
    }));
    let host = hoster_host("filestore", entries).await;
    let info = host
        .login("filestore", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn filestore_free_account_uses_free_path() {
    let mut entries = only_url(account_replay("filestore"), "/login")
        .into_iter()
        .filter(|e| e.method == "GET")
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("filestore"),
        "Password=freepass000",
    ));
    entries.extend(only(account_replay("filestore"), "Kein Premium"));
    entries.extend(free_replay("filestore"));
    let host = hoster_host("filestore", entries).await;

    let info = host
        .login("filestore", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free path still runs its countdown.
    let resolved = host
        .resolve_download_with(
            "filestore",
            "https://filestore.to/?d=SAMPLE1234",
            "acc-1",
            &creds("freepass000"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/free/SAMPLE1234/sample-pack.zip"
    );
}

// ── cyberfile: website form login, a Premium account gets the tokenised link ─────────────

const CYBERFILE_URL: &str = "https://cyberfile.me/AAAAAAAA";
const CYBERFILE_DL: &str =
    "https://cdn.example.invalid/AAAAAAAA/sample-file.bin?download_token=tok123456";

#[tokio::test]
async fn cyberfile_login_reports_premium() {
    let mut entries = only_url(account_replay("cyberfile"), "/login")
        .into_iter()
        .filter(|e| e.method == "GET" && !e.text.contains("g-recaptcha"))
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("cyberfile"),
        "loginPassword=sample-pass",
    ));
    entries.extend(only(account_replay("cyberfile"), ">Premium<"));
    let host = hoster_host("cyberfile", entries).await;
    let info = host
        .login("cyberfile", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("PHPSESSID=FAKESESSION01"));
}

#[tokio::test]
async fn cyberfile_premium_resolves_direct() {
    let host = hoster_host(
        "cyberfile",
        only(account_replay("cyberfile"), "download_token"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "cyberfile",
            CYBERFILE_URL,
            "acc-1",
            &creds_with("sample-pass", "PHPSESSID=FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, CYBERFILE_DL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn cyberfile_bad_credentials_are_invalid() {
    let mut entries = only_url(account_replay("cyberfile"), "/login")
        .into_iter()
        .filter(|e| e.method == "GET" && !e.text.contains("g-recaptcha"))
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("cyberfile"),
        "loginPassword=BADPASS0000",
    ));
    entries.extend(account_replay("cyberfile").into_iter().filter(|e| {
        e.method == "GET"
            && e.url.ends_with("/AAAAAAAA")
            && e.final_url
                .as_deref()
                .is_some_and(|u| u.ends_with("/login"))
    }));
    let host = hoster_host("cyberfile", entries).await;
    let info = host
        .login("cyberfile", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    // A stored session the site no longer honours is `invalid`, so the core logs in once more.
    assert_eq!(
        resolve_kind(
            &host,
            "cyberfile",
            CYBERFILE_URL,
            &creds_with("sample-pass", "STALESESSION01")
        )
        .await,
        AccountErrorKind::Invalid
    );

    // A login captcha is not a credential problem: it must surface as a plain error.
    let captcha_host = hoster_host(
        "cyberfile",
        only(account_replay("cyberfile"), "g-recaptcha")
            .into_iter()
            .collect(),
    )
    .await;
    let captcha = captcha_host
        .login("cyberfile", "acc-1", &creds("sample-pass"))
        .await;
    assert!(captcha.is_err(), "{captcha:?}");
}

#[tokio::test]
async fn cyberfile_free_account_uses_free_path() {
    let mut entries = only_url(account_replay("cyberfile"), "/login")
        .into_iter()
        .filter(|e| e.method == "GET" && !e.text.contains("g-recaptcha"))
        .collect::<Vec<_>>();
    entries.extend(only_body(
        account_replay("cyberfile"),
        "loginPassword=freepass000",
    ));
    entries.extend(only(account_replay("cyberfile"), ">Free<"));
    entries.extend(free_replay("cyberfile"));
    let host = hoster_host("cyberfile", entries).await;

    let info = host
        .login("cyberfile", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free page plus its file_details call still resolve.
    let resolved = host
        .resolve_download_with("cyberfile", CYBERFILE_URL, "acc-1", &creds("freepass000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, CYBERFILE_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

// ── emload: website form login, the `doz` value becomes the `userdata` cookie ───────────

const EMLOAD_URL: &str = "https://www.emload.com/file/SAMPLE123";
const EMLOAD_PREMIUM_URL: &str = "https://www.emload.com/file/ACCOUNT123";
const EMLOAD_DL: &str = "https://dl.example.invalid/v2/dl/AAAAAAAA/sample-report.pdf";

#[tokio::test]
async fn emload_login_reports_premium() {
    let mut entries = only_url(account_replay("emload"), "/v2/user/login");
    entries.extend(only_url(account_replay("emload"), "mycloud.js"));
    entries.extend(only_body(account_replay("emload"), "password=sample-pass"));
    entries.extend(only(account_replay("emload"), "/user/logout"));
    entries.extend(only(account_replay("emload"), "PREMIUMACCOUNT"));
    let host = hoster_host("emload", entries).await;
    let info = host
        .login("emload", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(34_000_000_000));
    assert_eq!(info.session.as_deref(), Some("FAKESESSION0000"));
}

#[tokio::test]
async fn emload_premium_resolves_direct() {
    let mut entries = only(account_replay("emload"), "/user/logout");
    entries.extend(only_url(account_replay("emload"), "ACCOUNT123"));
    let host = hoster_host("emload", entries).await;
    let resolved = host
        .resolve_download_with(
            "emload",
            EMLOAD_PREMIUM_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKESESSION0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, EMLOAD_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-report.pdf"));
}

#[tokio::test]
async fn emload_bad_credentials_are_invalid() {
    let mut entries = only_url(account_replay("emload"), "/v2/user/login");
    entries.extend(only_url(account_replay("emload"), "mycloud.js"));
    entries.extend(only_body(account_replay("emload"), "password=BADPASS0000"));
    entries.extend(only(account_replay("emload"), "STALEPROBE"));
    let host = hoster_host("emload", entries).await;
    let info = host
        .login("emload", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    // A stored session the site no longer honours is `invalid`, so the core logs in once more.
    assert_eq!(
        resolve_kind(
            &host,
            "emload",
            EMLOAD_URL,
            &creds_with("sample-pass", "STALESESSION00")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn emload_free_account_uses_free_path() {
    let mut entries = only_url(account_replay("emload"), "/v2/user/login");
    entries.extend(only_url(account_replay("emload"), "mycloud.js"));
    entries.extend(only_body(account_replay("emload"), "password=freepass000"));
    entries.extend(only(account_replay("emload"), "/user/logout"));
    entries.extend(only(account_replay("emload"), "FREEACCOUNT"));
    entries.extend(free_replay("emload"));
    let host = hoster_host("emload", entries).await;

    let info = host
        .login("emload", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free page still yields its own token link.
    let resolved = host
        .resolve_download_with("emload", EMLOAD_URL, "acc-1", &creds("freepass000"))
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/download.php?accesstoken=SAMPLEFREE123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-report.pdf"));
}

// ── alfafile: API v1 login token, `/file/download` for Premium ───────────────────────────

const ALFAFILE_URL: &str = "https://alfafile.net/file/SAMPLEID";
const ALFAFILE_DL: &str = "https://dl.example.invalid/alfafile/SAMPLEID/sample-image.iso";

#[tokio::test]
async fn alfafile_login_reports_premium() {
    let mut entries = only_url(
        account_replay("alfafile"),
        "user/login?login=sample-user&password=sample-pass",
    );
    entries.extend(only_body(account_replay("alfafile"), "token=FAKETOKEN0000"));
    let host = hoster_host("alfafile", entries).await;
    let info = host
        .login("alfafile", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(1_610_612_736));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
}

#[tokio::test]
async fn alfafile_premium_resolves_direct() {
    let host = hoster_host(
        "alfafile",
        only_url(
            account_replay("alfafile"),
            "file/download?file_id=SAMPLEID&token=FAKETOKEN0000",
        ),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "alfafile",
            ALFAFILE_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, ALFAFILE_DL);
}

#[tokio::test]
async fn alfafile_bad_credentials_are_invalid() {
    let mut entries = only_url(
        account_replay("alfafile"),
        "user/login?login=sample-user&password=BADPASS0000",
    );
    entries.extend(only_url(
        account_replay("alfafile"),
        "file/download?file_id=SAMPLEID&token=STALE000000",
    ));
    let host = hoster_host("alfafile", entries).await;
    let info = host
        .login("alfafile", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "alfafile",
            ALFAFILE_URL,
            &creds_with("sample-pass", "STALE000000")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn alfafile_free_account_uses_free_path() {
    let mut entries = only_url(
        account_replay("alfafile"),
        "user/login?login=sample-user&password=freepass000",
    );
    entries.extend(only_body(account_replay("alfafile"), "token=FAKETOKEN0001"));
    entries.extend(free_replay("alfafile"));
    let host = hoster_host("alfafile", entries).await;

    let info = host
        .login("alfafile", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free path still waits, then demands its captcha.
    let err = host
        .resolve_download_with("alfafile", ALFAFILE_URL, "acc-1", &creds("freepass000"))
        .await;
    assert!(matches!(err, Err(PluginError::Captcha(_))), "{err:?}");
}

// ── oldgames: premium access code as the `acc` cookie, no expiry ────────────────────────

const OLDGAMES_URL: &str = "https://www.old-games.com/getfile/4242";
const OLDGAMES_STALE_URL: &str = "https://www.old-games.com/getfile/4243";
const OLDGAMES_DL: &str = "https://www.old-games.com/download/4242/sample-game.zip";

#[tokio::test]
async fn oldgames_login_reports_premium() {
    let host = hoster_host("oldgames", only(account_replay("oldgames"), "GOODLOGIN")).await;
    let info = host
        .login("oldgames", "acc-1", &creds("FAKECODE0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, None);
    assert_eq!(info.session.as_deref(), Some("FAKECODE0000"));
}

#[tokio::test]
async fn oldgames_premium_resolves_direct() {
    let host = hoster_host("oldgames", only(account_replay("oldgames"), "PREMIUMFILE")).await;
    let resolved = host
        .resolve_download_with(
            "oldgames",
            OLDGAMES_URL,
            "acc-1",
            &creds_with("FAKECODE0000", "FAKECODE0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, OLDGAMES_DL);
    assert_eq!(resolved.filename.as_deref(), Some("4242_Sample Game"));
}

#[tokio::test]
async fn oldgames_bad_credentials_are_invalid() {
    let host = hoster_host("oldgames", only(account_replay("oldgames"), "name=\"acc\"")).await;
    let info = host
        .login("oldgames", "acc-1", &creds("BADCODE0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "oldgames",
            OLDGAMES_STALE_URL,
            &creds_with("FAKECODE0000", "FAKECODE0000")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn oldgames_free_account_uses_free_path() {
    // There are no free accounts here: without a stored code the free flow must still run.
    let host = hoster_host("oldgames", free_replay("oldgames")).await;
    let resolved = host
        .resolve_download_with("oldgames", OLDGAMES_URL, "acc-1", &creds("FAKECODE0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, OLDGAMES_DL);
    assert_eq!(resolved.filename.as_deref(), Some("4242_Sample Game"));
}

// ── filer: HTTP Basic login, `/api/dl` redirect for Premium ─────────────────────────────

const FILER_URL: &str = "https://filer.net/get/abcdefabcdef1234";
const FILER_AUTH: &str = "Basic c2FtcGxlLXVzZXI6c2FtcGxlLXBhc3M=";
const FILER_DL: &str = "https://dl.example.invalid/abcdefabcdef1234/sample-file.zip";

#[tokio::test]
async fn filer_login_reports_premium() {
    let host = hoster_host("filer", only(account_replay("filer"), "PREMIUMPROFILE")).await;
    let info = host
        .login("filer", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(5_368_709_120));
    assert_eq!(info.session.as_deref(), Some(FILER_AUTH));
}

#[tokio::test]
async fn filer_premium_resolves_direct() {
    let host = hoster_host("filer", only(account_replay("filer"), "PREMIUMDL")).await;
    let resolved = host
        .resolve_download_with(
            "filer",
            FILER_URL,
            "acc-1",
            &creds_with("sample-pass", FILER_AUTH),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, FILER_DL);
}

#[tokio::test]
async fn filer_bad_credentials_are_invalid() {
    let mut entries = only(account_replay("filer"), "BADPROFILE");
    entries.extend(only(account_replay("filer"), "STALEDL"));
    let host = hoster_host("filer", entries).await;
    let info = host
        .login("filer", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "filer",
            FILER_URL,
            &creds_with("sample-pass", "Basic U1RBTEUwMDAwMDAwOnN0YWxl")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn filer_free_account_uses_free_path() {
    let mut entries = only(account_replay("filer"), "FREEPROFILE");
    entries.extend(free_replay("filer"));
    let host = hoster_host("filer", entries).await;

    let info = host
        .login("filer", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free path still asks for its hCaptcha token.
    let err = host
        .resolve_download_with("filer", FILER_URL, "acc-1", &creds("freepass000"))
        .await;
    assert!(matches!(err, Err(PluginError::Captcha(_))), "{err:?}");
}

// ── jumploads: JSON sign-in, `__*` cookie session ──────────────────────────────────────

const JUMPLOADS_URL: &str = "https://www.jumploads.com/file/SAMPLEID";
const JUMPLOADS_PREMIUM_URL: &str = "https://www.jumploads.com/file/ACCOUNT123";
const JUMPLOADS_SESSION: &str = "__uid=uid0001; __ut=ut0001; __ud=ud0001; __si=si0001";
const JUMPLOADS_DL: &str = "https://dl.example.invalid/dl/AAAAAAAA/sample-file.zip";

#[tokio::test]
async fn jumploads_login_reports_premium() {
    let mut entries = only_url(account_replay("jumploads"), "/user/login");
    entries.extend(only_body(account_replay("jumploads"), "sample-pass"));
    entries.extend(only(account_replay("jumploads"), "PREMIUMDRIVE"));
    let host = hoster_host("jumploads", entries).await;
    let info = host
        .login("jumploads", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(34_000_000_000));
    assert_eq!(info.session.as_deref(), Some(JUMPLOADS_SESSION));
}

#[tokio::test]
async fn jumploads_premium_resolves_direct() {
    let mut entries = only(account_replay("jumploads"), "PREMIUMDRIVE");
    entries.extend(only_url(account_replay("jumploads"), "ACCOUNT123"));
    let host = hoster_host("jumploads", entries).await;
    let resolved = host
        .resolve_download_with(
            "jumploads",
            JUMPLOADS_PREMIUM_URL,
            "acc-1",
            &creds_with("sample-pass", JUMPLOADS_SESSION),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, JUMPLOADS_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.zip"));
}

#[tokio::test]
async fn jumploads_bad_credentials_are_invalid() {
    let mut entries = only_url(account_replay("jumploads"), "/user/login");
    entries.extend(only_body(account_replay("jumploads"), "BADPASS0000"));
    entries.extend(only(account_replay("jumploads"), "STALEDRIVE"));
    let host = hoster_host("jumploads", entries).await;
    let info = host
        .login("jumploads", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "jumploads",
            JUMPLOADS_URL,
            &creds_with("sample-pass", "STALESESSION01")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn jumploads_free_account_uses_free_path() {
    let mut entries = only_url(account_replay("jumploads"), "/user/login");
    entries.extend(only_body(account_replay("jumploads"), "freepass000"));
    entries.extend(only(account_replay("jumploads"), "FREEDRIVE"));
    entries.extend(free_replay("jumploads"));
    let host = hoster_host("jumploads", entries).await;

    let info = host
        .login("jumploads", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    // No session: the free page still yields its own token link.
    let resolved = host
        .resolve_download_with("jumploads", JUMPLOADS_URL, "acc-1", &creds("freepass000"))
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://fs1.example.invalid/downloads/download.php?accesstoken=tok_abc"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.zip"));
}

// ── extmatrix: JSON API login with session cookie; premium account required to download ──

const EXTMATRIX_URL: &str = "https://www.extmatrix.com/v2/files/SAMPLE01/sample-archive.zip.html";
const EXTMATRIX_DL: &str = "https://cdn.example.invalid/dl/SAMPLE01/sample-archive.zip";

#[tokio::test]
async fn extmatrix_login_reports_premium() {
    let host = hoster_host(
        "extmatrix",
        only(account_replay("extmatrix"), "\"isPremium\":true"),
    )
    .await;
    let info = host
        .login("extmatrix", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("em_session=FAKESESSION01"));
}

#[tokio::test]
async fn extmatrix_premium_resolves_direct() {
    let entries = account_replay("extmatrix")
        .into_iter()
        .filter(|e| e.text.contains("\"loggedIn\":true") || e.url.ends_with("/link"))
        .collect();
    let host = hoster_host("extmatrix", entries).await;
    let resolved = host
        .resolve_download_with(
            "extmatrix",
            EXTMATRIX_URL,
            "acc-1",
            &creds_with("sample-pass", "em_session=FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, EXTMATRIX_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
}

#[tokio::test]
async fn extmatrix_bad_credentials_are_invalid() {
    let entries = account_replay("extmatrix")
        .into_iter()
        .filter(|e| e.text.contains("invalid_credentials") || e.text.contains("\"loggedIn\":false"))
        .collect();
    let host = hoster_host("extmatrix", entries).await;
    let info = host
        .login("extmatrix", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "extmatrix",
            EXTMATRIX_URL,
            &creds_with("sample-pass", "em_session=STALESESSION01")
        )
        .await,
        AccountErrorKind::Invalid
    );

    let captcha_host = hoster_host(
        "extmatrix",
        only(account_replay("extmatrix"), "captcha_required"),
    )
    .await;
    let captcha = captcha_host
        .login("extmatrix", "acc-1", &creds("CAPTCHAPASS"))
        .await;
    assert!(captcha.is_err(), "{captcha:?}");
}

#[tokio::test]
async fn extmatrix_free_account_cannot_resolve() {
    let host = hoster_host(
        "extmatrix",
        only(account_replay("extmatrix"), "\"isPremium\":false"),
    )
    .await;
    let info = host
        .login("extmatrix", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    let err = host
        .resolve_download_with("extmatrix", EXTMATRIX_URL, "acc-1", &creds("freepass000"))
        .await
        .expect_err("free account cannot resolve extmatrix");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

// ── livemixtapes: REST v3 auth/login + bearer token for member-only mixtapes ────────────

const LIVEMIXTAPES_MEMBER_URL: &str = "https://livemixtapes.com/mixtape/members-only-tape";
const LIVEMIXTAPES_STALE_URL: &str = "https://livemixtapes.com/mixtape/stale-session-tape";

#[tokio::test]
async fn livemixtapes_login_reports_premium() {
    let host = hoster_host(
        "livemixtapes",
        only_body(account_replay("livemixtapes"), "sample-pass"),
    )
    .await;
    let info = host
        .login("livemixtapes", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(
        info.session.as_deref(),
        Some("{\"token\":\"FAKETOKEN01\",\"userId\":1001}")
    );
}

#[tokio::test]
async fn livemixtapes_member_resolves_with_account() {
    let mut entries = only_url(account_replay("livemixtapes"), "members-only-tape");
    entries.extend(only_url(
        account_replay("livemixtapes"),
        "/v3/mixtapes/70700/download",
    ));
    let host = hoster_host("livemixtapes", entries).await;
    let resolved = host
        .resolve_download_with(
            "livemixtapes",
            LIVEMIXTAPES_MEMBER_URL,
            "acc-1",
            &creds_with("sample-pass", "{\"token\":\"FAKETOKEN01\",\"userId\":1001}"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn-files.example.invalid/zip/70700/VIP_Artist-Members_Tape.zip?sig=vip"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("VIP Artist - Members Tape.zip")
    );
}

#[tokio::test]
async fn livemixtapes_bad_credentials_and_stale_session_are_invalid() {
    let mut entries = only_body(account_replay("livemixtapes"), "BADPASS0000");
    entries.extend(only_url(
        account_replay("livemixtapes"),
        "stale-session-tape",
    ));
    entries.extend(only_url(
        account_replay("livemixtapes"),
        "/v3/mixtapes/70701/download",
    ));
    let host = hoster_host("livemixtapes", entries).await;
    let info = host
        .login("livemixtapes", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "livemixtapes",
            LIVEMIXTAPES_STALE_URL,
            &creds_with("sample-pass", "{\"token\":\"STALETOKEN\",\"userId\":1001}")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn livemixtapes_free_account_keeps_session() {
    let host = hoster_host(
        "livemixtapes",
        only_body(account_replay("livemixtapes"), "freepass000"),
    )
    .await;
    let info = host
        .login("livemixtapes", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(
        info.session.as_deref(),
        Some("{\"token\":\"FREETOKEN02\",\"userId\":1002}")
    );
}

// ── savetv: OAuth2 password grant + API v3 records download ─────────────────────────────

const SAVETV_URL: &str =
    "https://www.save.tv/STV/M/obj/archive/VideoArchiveDetails.cfm?TelecastID=12345678";
const SAVETV_STALE_URL: &str =
    "https://www.save.tv/STV/M/obj/archive/VideoArchiveDetails.cfm?TelecastID=99999999";

#[tokio::test]
async fn savetv_login_reports_premium() {
    let mut entries = only_body(account_replay("savetv"), "sample-pass");
    entries.extend(only(account_replay("savetv"), "\"isRunning\":true"));
    let host = hoster_host("savetv", entries).await;
    let info = host
        .login("savetv", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(
        info.session.as_deref(),
        Some("{\"accessToken\":\"FAKETOKEN01\",\"refreshToken\":\"FAKEREFRESH01\"}")
    );
}

#[tokio::test]
async fn savetv_premium_resolves_direct() {
    let host = hoster_host(
        "savetv",
        only_url(account_replay("savetv"), "/records/12345678"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "savetv",
            SAVETV_URL,
            "acc-1",
            &creds_with(
                "sample-pass",
                "{\"accessToken\":\"FAKETOKEN01\",\"refreshToken\":\"FAKEREFRESH01\"}",
            ),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dl/12345678/Sample_Show.mp4?sig=ok"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample_Show_HD.mp4"));
}

#[tokio::test]
async fn savetv_bad_credentials_are_invalid() {
    let mut entries = only_body(account_replay("savetv"), "BADPASS0000");
    entries.extend(only_url(account_replay("savetv"), "/records/99999999"));
    let host = hoster_host("savetv", entries).await;
    let info = host
        .login("savetv", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "savetv",
            SAVETV_STALE_URL,
            &creds_with("sample-pass", "{\"accessToken\":\"STALETOKEN\"}")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn savetv_free_account_cannot_resolve() {
    let mut entries = only_body(account_replay("savetv"), "freepass000");
    entries.extend(only(account_replay("savetv"), "\"isRunning\":false"));
    let host = hoster_host("savetv", entries).await;
    let info = host
        .login("savetv", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    let err = host
        .resolve_download_with("savetv", SAVETV_URL, "acc-1", &creds("freepass000"))
        .await
        .expect_err("free account cannot resolve savetv");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

// ── makinamania: SMF forum login2, session cookie unlocks member downloads ───────────────

const MAKINAMANIA_URL: &str = "https://www.makinamania.net/descargar-Member_Track";

#[tokio::test]
async fn makinamania_login_reports_free() {
    let host = hoster_host(
        "makinamania",
        only_body(account_replay("makinamania"), "sample-pass"),
    )
    .await;
    let info = host
        .login("makinamania", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session.as_deref(), Some("SMFCookie10=FAKESESSION01"));
}

#[tokio::test]
async fn makinamania_bad_credentials_are_invalid() {
    let host = hoster_host(
        "makinamania",
        only_body(account_replay("makinamania"), "BADPASS0000"),
    )
    .await;
    let info = host
        .login("makinamania", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn makinamania_account_resolves_download() {
    let entries = account_replay("makinamania")
        .into_iter()
        .filter(|e| e.url.contains("Member_Track") || e.url.contains("MEM01"))
        .collect();
    let host = hoster_host("makinamania", entries).await;
    let resolved = host
        .resolve_download_with(
            "makinamania",
            MAKINAMANIA_URL,
            "acc-1",
            &creds_with("sample-pass", "SMFCookie10=FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/file/makina-downloads/Member_Track_(MAKINAMANIA.COM).mp3"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Member_Track.mp3"));
}

// ── fast2share: API v1 bearer token login, premium downloads via /v1/files/{uuid}/download ─

const FAST2SHARE_URL: &str = "https://fast2share.com/f/3f1c0000-0000-4000-8000-000000000001";
const FAST2SHARE_DL: &str = "https://cdn.example.invalid/dl/3f1c0000/sample-report.pdf?sig=abc";

#[tokio::test]
async fn fast2share_login_reports_premium() {
    let entries = account_replay("fast2share")
        .into_iter()
        .filter(|e| {
            !e.text.contains("f2s_FREETOKEN0000")
                && !e.text.contains("free@example.invalid")
                && !e.text.contains("Invalid email or password")
                && !e.text.contains("Invalid bearer token")
        })
        .collect();
    let host = hoster_host("fast2share", entries).await;
    let info = host
        .login("fast2share", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(85_899_345_920));
    assert_eq!(info.session.as_deref(), Some("f2s_FAKETOKEN0000"));
}

#[tokio::test]
async fn fast2share_premium_resolves_direct() {
    let entries = only_url(
        account_replay("fast2share"),
        "3f1c0000-0000-4000-8000-000000000001",
    )
    .into_iter()
    .filter(|e| !e.text.contains("Invalid bearer token"))
    .collect();
    let host = hoster_host("fast2share", entries).await;
    let resolved = host
        .resolve_download_with(
            "fast2share",
            FAST2SHARE_URL,
            "acc-1",
            &creds_with("sample-pass", "f2s_FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, FAST2SHARE_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-report.pdf"));
}

#[tokio::test]
async fn fast2share_bad_credentials_are_invalid() {
    let entries = account_replay("fast2share")
        .into_iter()
        .filter(|e| {
            e.text.contains("Invalid email or password") || e.text.contains("Invalid bearer token")
        })
        .collect();
    let host = hoster_host("fast2share", entries).await;
    let info = host
        .login("fast2share", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "fast2share",
            FAST2SHARE_URL,
            &creds_with("sample-pass", "f2s_STALETOKEN0000")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn fast2share_free_account_cannot_resolve() {
    let mut entries: Vec<RecordedResponse> = account_replay("fast2share")
        .into_iter()
        .filter(|e| e.text.contains("f2s_FREETOKEN0000") || e.text.contains("free@example.invalid"))
        .collect();
    entries.extend(free_replay("fast2share"));
    let host = hoster_host("fast2share", entries).await;

    let info = host
        .login("fast2share", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    let err = host
        .resolve_download_with("fast2share", FAST2SHARE_URL, "acc-1", &creds("freepass000"))
        .await
        .expect_err("free account cannot resolve fast2share via API");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

// ── datahu: API check_login_data + get_direct_link ───────────────────────────────────────

const DATAHU_URL: &str = "https://data.hu/get/123456/sample-archive.zip";
const DATAHU_DL: &str = "https://ddl2.data.hu/get/123456/888/sample-archive.zip";

#[tokio::test]
async fn datahu_login_reports_premium() {
    let host = hoster_host(
        "datahu",
        only(account_replay("datahu"), "\"type\":\"premium\""),
    )
    .await;
    let info = host
        .login("datahu", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session, None);
}

#[tokio::test]
async fn datahu_premium_resolves_direct() {
    let entries = account_replay("datahu")
        .into_iter()
        .filter(|e| e.text.contains("link_info") || e.text.contains("direct_link"))
        .collect();
    let host = hoster_host("datahu", entries).await;
    let resolved = host
        .resolve_download_with("datahu", DATAHU_URL, "acc-1", &creds("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DATAHU_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
}

#[tokio::test]
async fn datahu_bad_or_non_premium_rejected() {
    let host = hoster_host(
        "datahu",
        only(account_replay("datahu"), "wrong username or password"),
    )
    .await;
    let info = host
        .login("datahu", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);

    let free_host = hoster_host("datahu", only(account_replay("datahu"), "no premium")).await;
    let free_info = free_host
        .login("datahu", "acc-1", &creds("freepass000"))
        .await
        .expect("free login");
    assert!(!free_info.valid);

    let mut stale_entries = only(account_replay("datahu"), "link_info");
    stale_entries.extend(only_url(
        only(account_replay("datahu"), "wrong username or password"),
        "get_direct_link",
    ));
    let stale_host = hoster_host("datahu", stale_entries).await;
    assert_eq!(
        resolve_kind(&stale_host, "datahu", DATAHU_URL, &creds("STALEPASS01")).await,
        AccountErrorKind::Invalid
    );
}

// ── twojplik: JSON session API + premium directlink ─────────────────────────────────────

const TWOJPLIK_URL: &str = "https://twojplik.to/download/SAMPLEFILECODE123456/sample-archive.zip";

#[tokio::test]
async fn twojplik_login_reports_premium() {
    let host = hoster_host("twojplik", account_replay("twojplik")).await;
    let info = host
        .login("twojplik", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(1_073_741_824));
    assert_eq!(info.session.as_deref(), Some("FAKESESSION01"));
}

#[tokio::test]
async fn twojplik_premium_resolves_direct() {
    let host = hoster_host("twojplik", account_replay("twojplik")).await;
    let resolved = host
        .resolve_download_with(
            "twojplik",
            TWOJPLIK_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dl/SAMPLEFILECODE123456/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
}

#[tokio::test]
async fn twojplik_bad_credentials_are_invalid() {
    let host = hoster_host("twojplik", account_replay("twojplik")).await;
    let info = host
        .login("twojplik", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "twojplik",
            TWOJPLIK_URL,
            &creds_with("sample-pass", "STALESESSION01")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn twojplik_free_account_cannot_resolve() {
    let host = hoster_host("twojplik", account_replay("twojplik")).await;
    let info = host
        .login("twojplik", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    let err = host
        .resolve_download_with("twojplik", TWOJPLIK_URL, "acc-1", &creds("freepass000"))
        .await
        .expect_err("free account cannot resolve twojplik");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

// ── icerbox: Bearer token API login, premium downloads via /api/v1/dl/ticket ────────────

const ICERBOX_URL: &str = "https://icerbox.com/SAMPLE01";
const ICERBOX_DL: &str = "https://cdn.example.invalid/dl/SAMPLE01/sample-archive.zip";

#[tokio::test]
async fn icerbox_login_reports_premium() {
    let entries = account_replay("icerbox")
        .into_iter()
        .filter(|e| {
            !e.text.contains("FREETOKEN0000")
                && !e.text.contains("\"has_premium\":false")
                && !e.text.contains("\"status_code\":401")
        })
        .collect();
    let host = hoster_host("icerbox", entries).await;
    let info = host
        .login("icerbox", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(19_500_000));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
}

#[tokio::test]
async fn icerbox_premium_resolves_direct() {
    let entries = account_replay("icerbox")
        .into_iter()
        .filter(|e| e.status == 200 && (e.url.contains("files?") || e.url.contains("dl/ticket")))
        .collect();
    let host = hoster_host("icerbox", entries).await;
    let resolved = host
        .resolve_download_with(
            "icerbox",
            ICERBOX_URL,
            "acc-1",
            &creds_with("sample-pass", "FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, ICERBOX_DL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
}

#[tokio::test]
async fn icerbox_bad_credentials_are_invalid() {
    let entries = account_replay("icerbox")
        .into_iter()
        .filter(|e| e.status == 401 || e.url.contains("files?ids=SAMPLE01"))
        .collect();
    let host = hoster_host("icerbox", entries).await;
    let info = host
        .login("icerbox", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(
            &host,
            "icerbox",
            ICERBOX_URL,
            &creds_with("sample-pass", "STALETOKEN000")
        )
        .await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn icerbox_free_account_cannot_resolve() {
    let mut entries: Vec<RecordedResponse> = account_replay("icerbox")
        .into_iter()
        .filter(|e| e.text.contains("FREETOKEN0000") || e.text.contains("\"has_premium\":false"))
        .collect();
    entries.extend(free_replay("icerbox"));
    let host = hoster_host("icerbox", entries).await;

    let info = host
        .login("icerbox", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    let err = host
        .resolve_download_with("icerbox", ICERBOX_URL, "acc-1", &creds("freepass000"))
        .await
        .expect_err("free account cannot resolve icerbox");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

// ── ironfiles: /api/auth PHPSESSID login, premium cookie unlocks /download/file/id/ ─────

const IRONFILES_URL: &str = "https://ironfiles.net/file/download/id/10001/key/abc123";

#[tokio::test]
async fn ironfiles_login_reports_premium() {
    let host = hoster_host(
        "ironfiles",
        only_body(account_replay("ironfiles"), "sample-pass"),
    )
    .await;
    let info = host
        .login("ironfiles", "acc-1", &creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.session.as_deref(), Some("PHPSESSID=FAKESESSION01"));
}

#[tokio::test]
async fn ironfiles_premium_resolves_direct() {
    let host = hoster_host(
        "ironfiles",
        only_url(account_replay("ironfiles"), "fileInfo"),
    )
    .await;
    let resolved = host
        .resolve_download_with(
            "ironfiles",
            IRONFILES_URL,
            "acc-1",
            &creds_with("sample-pass", "PHPSESSID=FAKESESSION01"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://ironfiles.net/download/file/id/10001/key/abc123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(
        resolved.headers.get("Cookie").map(String::as_str),
        Some("PHPSESSID=FAKESESSION01")
    );
}

#[tokio::test]
async fn ironfiles_bad_credentials_are_invalid() {
    let host = hoster_host(
        "ironfiles",
        only_body(account_replay("ironfiles"), "BADPASS0000"),
    )
    .await;
    let info = host
        .login("ironfiles", "acc-1", &creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
}

#[tokio::test]
async fn ironfiles_free_account_cannot_resolve() {
    let mut entries = only_body(account_replay("ironfiles"), "freepass000");
    entries.extend(free_replay("ironfiles"));
    let host = hoster_host("ironfiles", entries).await;

    let info = host
        .login("ironfiles", "acc-1", &creds("freepass000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(false));
    assert_eq!(info.session, None);

    let err = host
        .resolve_download_with("ironfiles", IRONFILES_URL, "acc-1", &creds("freepass000"))
        .await
        .expect_err("free account cannot resolve ironfiles");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}
