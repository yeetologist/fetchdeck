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
