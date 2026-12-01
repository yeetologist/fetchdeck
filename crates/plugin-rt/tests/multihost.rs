//! Replay tests for multihost (debrid) plugins (ADR-030); fixtures are anonymised per ADR-026.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use fetchdeck_plugin_rt::{
    AccountErrorKind, Credentials, HostConfig, PluginError, QuickJsHost, RecordedResponse,
};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn replay(rel: &str) -> Vec<RecordedResponse> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../plugins/multihosters")
        .join(rel);
    let raw = std::fs::read_to_string(path).expect("read replay fixture");
    serde_json::from_str(&raw).expect("parse replay json")
}

async fn multihost_host(bundle: &str, responses: Vec<RecordedResponse>) -> QuickJsHost {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let dir: PathBuf = std::env::temp_dir().join(format!("fetchdeck_multihost_{nanos}_{seq}"));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let src = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../plugins/dist")
        .join(format!("{bundle}.js"));
    assert!(
        src.exists(),
        "missing plugin bundle {}: run `bun run build` in plugins/ first",
        src.display()
    );
    std::fs::copy(&src, dir.join(format!("{bundle}.js"))).expect("copy bundle");
    let host = QuickJsHost::new(&dir, HostConfig::default()).await;
    host.set_fetch_replay(responses);
    let _ = std::fs::remove_dir_all(&dir);
    host
}

fn token(value: &str) -> Credentials {
    Credentials {
        username: "sample-user".to_owned(),
        password: value.to_owned(),
        session: None,
    }
}

/// Host whose replay keeps only the 401 answers (bad key) or only the rest: bearer keys are headers, not matchable.
async fn by_status(name: &str, bad_token: bool) -> QuickJsHost {
    let responses = replay(&format!("{name}/replay.json"))
        .into_iter()
        .filter(|r| (r.status == 401) == bad_token)
        .collect();
    multihost_host(name, responses).await
}

#[tokio::test]
async fn realdebrid_login_reports_premium_and_hosts() {
    let host = by_status("realdebrid", false).await;
    let info = host
        .login("realdebrid", "acc-1", &token("FAKETOKEN0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert!(info.hosts.contains(&"example.com".to_owned()));
    assert!(info.hosts.contains(&"example.net".to_owned()));
    assert_eq!(info.session, None);
}

#[tokio::test]
async fn realdebrid_resolves_unrestricted_link() {
    let host = by_status("realdebrid", false).await;
    let resolved = host
        .resolve_download_with(
            "realdebrid",
            "https://example.com/file/AAAAAAAA",
            "acc-1",
            &token("FAKETOKEN0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/d/ABCDEF123456/sample-file.bin"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn realdebrid_bad_token_is_invalid() {
    let host = by_status("realdebrid", true).await;
    let info = host
        .login("realdebrid", "acc-1", &token("EXPIREDTOKEN0"))
        .await
        .expect("login");
    assert!(!info.valid);

    let err = host
        .resolve_download_with(
            "realdebrid",
            "https://example.com/file/AAAAAAAA",
            "acc-1",
            &token("EXPIREDTOKEN0"),
        )
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ..
            })
        ),
        "{err:?}"
    );
}

#[tokio::test]
async fn realdebrid_host_down_or_unsupported_is_host_unavailable() {
    let host = by_status("realdebrid", false).await;
    for url in [
        "https://example.net/file/DOWN0001",
        "https://unknown.example/file/UNSUP001",
    ] {
        let err = host
            .resolve_download_with("realdebrid", url, "acc-1", &token("FAKETOKEN0000"))
            .await;
        assert!(
            matches!(
                err,
                Err(PluginError::Account {
                    kind: AccountErrorKind::HostUnavailable,
                    ..
                })
            ),
            "{url}: {err:?}"
        );
    }

    // A non-JSON error page is a plain error, not an account error.
    let err = host
        .resolve_download_with(
            "realdebrid",
            "https://example.com/file/GONE0001",
            "acc-1",
            &token("FAKETOKEN0000"),
        )
        .await;
    assert!(
        matches!(err, Err(PluginError::Execution(ref m)) if m.contains("HTTP 503")),
        "{err:?}"
    );
}

// Shared checks for the API-key services below; each fixture uses the same anonymised links.
const OK_URL: &str = "https://example.com/file/AAAAAAAA";
const DOWN_URL: &str = "https://example.net/file/DOWN0001";
/// Accepted but not downloadable yet (delayed / still caching): parked, not polled.
const SLOW_URL: &str = "https://example.org/file/SLOW0001";
const DL_URL: &str = "https://download.example.invalid/dl/ABC123/sample-file.bin";

async fn check_login(host: &QuickJsHost, id: &str, key: &str, expires_at: Option<i64>) {
    let info = host.login(id, "acc-1", &token(key)).await.expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    match expires_at {
        Some(at) => assert_eq!(info.expires_at, Some(at)),
        None => assert!(info.expires_at.is_some_and(|at| at > 1_700_000_000_000)),
    }
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    assert_eq!(info.session, None);
}

async fn check_resolve(host: &QuickJsHost, id: &str, key: &str, url: &str) {
    let resolved = host
        .resolve_download_with(id, OK_URL, "acc-1", &token(key))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, url);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

async fn resolve_kind(host: &QuickJsHost, id: &str, key: &str, url: &str) -> AccountErrorKind {
    match host
        .resolve_download_with(id, url, "acc-1", &token(key))
        .await
    {
        Err(PluginError::Account { kind, .. }) => kind,
        other => panic!("{id} {url}: expected an account error, got {other:?}"),
    }
}

async fn check_bad_key(host: &QuickJsHost, id: &str, key: &str) {
    let info = host.login(id, "acc-1", &token(key)).await.expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(host, id, key, OK_URL).await,
        AccountErrorKind::Invalid
    );
}

async fn check_host_errors(host: &QuickJsHost, id: &str, key: &str, urls: &[&str]) {
    for url in urls {
        assert_eq!(
            resolve_kind(host, id, key, url).await,
            AccountErrorKind::HostUnavailable,
            "{url}"
        );
    }
}

/// Host whose replay keeps only the entries matching `keep` (e.g. the bad-account answers).
async fn only(name: &str, keep: impl Fn(&RecordedResponse) -> bool) -> QuickJsHost {
    let responses = replay(&format!("{name}/replay.json"))
        .into_iter()
        .filter(keep)
        .collect();
    multihost_host(name, responses).await
}

#[tokio::test]
async fn alldebrid_login_reports_premium_and_hosts() {
    let host = by_status("alldebrid", false).await;
    check_login(&host, "alldebrid", "FAKEKEY0000", Some(1_798_761_600_000)).await;
}

#[tokio::test]
async fn alldebrid_resolves_unlocked_link() {
    let host = by_status("alldebrid", false).await;
    check_resolve(&host, "alldebrid", "FAKEKEY0000", DL_URL).await;
}

#[tokio::test]
async fn alldebrid_bad_key_is_invalid() {
    let host = by_status("alldebrid", true).await;
    check_bad_key(&host, "alldebrid", "BADKEY00000").await;
}

#[tokio::test]
async fn alldebrid_host_down_or_delayed_is_host_unavailable() {
    let host = by_status("alldebrid", false).await;
    check_host_errors(&host, "alldebrid", "FAKEKEY0000", &[DOWN_URL, SLOW_URL]).await;
}

#[tokio::test]
async fn torbox_login_reports_premium_and_hosts() {
    let host = by_status("torbox", false).await;
    check_login(&host, "torbox", "FAKEKEY0000", Some(1_798_761_600_000)).await;
    let info = host
        .login("torbox", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn torbox_resolves_cached_web_download() {
    let host = by_status("torbox", false).await;
    check_resolve(&host, "torbox", "FAKEKEY0000", DL_URL).await;
}

#[tokio::test]
async fn torbox_bad_key_is_invalid() {
    let host = by_status("torbox", true).await;
    check_bad_key(&host, "torbox", "BADKEY00000").await;
}

#[tokio::test]
async fn torbox_unsupported_or_preparing_is_host_unavailable() {
    let host = by_status("torbox", false).await;
    check_host_errors(&host, "torbox", "FAKEKEY0000", &[DOWN_URL, SLOW_URL]).await;
}

#[tokio::test]
async fn debridlink_login_reports_premium_and_hosts() {
    let host = by_status("debridlink", false).await;
    // `premiumLeft` is relative, so only its presence is checked.
    check_login(&host, "debridlink", "FAKEKEY0000", None).await;
    let info = host
        .login("debridlink", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn debridlink_resolves_added_link() {
    let host = by_status("debridlink", false).await;
    check_resolve(&host, "debridlink", "FAKEKEY0000", DL_URL).await;
}

#[tokio::test]
async fn debridlink_bad_key_is_invalid() {
    let host = by_status("debridlink", true).await;
    check_bad_key(&host, "debridlink", "BADKEY00000").await;
}

#[tokio::test]
async fn debridlink_host_maintenance_is_host_unavailable() {
    let host = by_status("debridlink", false).await;
    check_host_errors(&host, "debridlink", "FAKEKEY0000", &[DOWN_URL]).await;
}

/// The Premiumize key is a query parameter, so one replay serves good and bad keys.
async fn premiumize() -> QuickJsHost {
    multihost_host("premiumize", replay("premiumize/replay.json")).await
}

#[tokio::test]
async fn premiumize_login_reports_premium_and_hosts() {
    let host = premiumize().await;
    check_login(&host, "premiumize", "FAKEKEY0000", Some(1_798_761_600_000)).await;
    let info = host
        .login("premiumize", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"queue.example".to_owned()));
}

#[tokio::test]
async fn premiumize_resolves_directdl() {
    let host = premiumize().await;
    check_resolve(&host, "premiumize", "FAKEKEY0000", DL_URL).await;
}

#[tokio::test]
async fn premiumize_bad_key_is_invalid() {
    let host = premiumize().await;
    check_bad_key(&host, "premiumize", "BADKEY00000").await;
}

#[tokio::test]
async fn premiumize_service_down_is_host_unavailable() {
    let host = premiumize().await;
    check_host_errors(&host, "premiumize", "FAKEKEY0000", &[DOWN_URL]).await;
}

#[tokio::test]
async fn deepbrid_login_reports_premium_and_hosts() {
    let host = by_status("deepbrid", false).await;
    check_login(&host, "deepbrid", "FAKEKEY0000", Some(1_798_761_600_000)).await;
    let info = host
        .login("deepbrid", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn deepbrid_resolves_generated_link() {
    let host = by_status("deepbrid", false).await;
    check_resolve(&host, "deepbrid", "FAKEKEY0000", DL_URL).await;
}

#[tokio::test]
async fn deepbrid_bad_key_is_invalid() {
    let host = by_status("deepbrid", true).await;
    check_bad_key(&host, "deepbrid", "BADKEY00000").await;
}

#[tokio::test]
async fn deepbrid_host_down_or_unsupported_is_host_unavailable() {
    let host = by_status("deepbrid", false).await;
    check_host_errors(&host, "deepbrid", "FAKEKEY0000", &[DOWN_URL, SLOW_URL]).await;
}

/// The Cocoleech key is part of the URL, so one replay serves good and bad keys.
async fn cocoleech() -> QuickJsHost {
    multihost_host("cocoleech", replay("cocoleech/replay.json")).await
}

#[tokio::test]
async fn cocoleech_login_reports_premium_and_hosts() {
    let host = cocoleech().await;
    check_login(&host, "cocoleech", "FAKEKEY0000", Some(1_798_761_600_000)).await;
    let info = host
        .login("cocoleech", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn cocoleech_resolves_download_link() {
    let host = cocoleech().await;
    let resolved = host
        .resolve_download_with("cocoleech", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn cocoleech_bad_key_is_invalid() {
    let host = cocoleech().await;
    check_bad_key(&host, "cocoleech", "BADKEY00000").await;
}

// eSoubory logs in with e-mail + password and keeps the cloud token as its session.
#[tokio::test]
async fn esoubory_login_reports_premium_and_hosts() {
    let host = multihost_host("esoubory", replay("esoubory/replay.json")).await;
    let info = host
        .login("esoubory", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.traffic_left_bytes, Some(250 * 1024 * 1024));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
    for domain in ["example.com", "ex.example.com", "down.example"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
}

#[tokio::test]
async fn esoubory_resolves_link() {
    let host = multihost_host("esoubory", replay("esoubory/replay.json")).await;
    let resolved = host
        .resolve_download_with("esoubory", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn esoubory_bad_password_is_invalid() {
    let host = multihost_host("esoubory", replay("esoubory/replay.json")).await;
    let info = host
        .login("esoubory", "acc-1", &token("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "esoubory", "BADPASS0000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

/// A stored session must resolve without any login request (the replay has only the filelink entry).
#[tokio::test]
async fn esoubory_stored_session_skips_login() {
    let host = only("esoubory", |r| r.url.contains("/api/filelink")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("FAKETOKEN0000".to_owned()),
    };
    let resolved = host
        .resolve_download_with("esoubory", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
}

#[tokio::test]
async fn bestdebrid_login_reports_premium_and_hosts() {
    let host = multihost_host("bestdebrid", replay("bestdebrid/replay.json")).await;
    check_login(&host, "bestdebrid", "FAKEKEY0000", Some(1_798_761_600_000)).await;
    let info = host
        .login("bestdebrid", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn bestdebrid_resolves_generated_link() {
    let host = multihost_host("bestdebrid", replay("bestdebrid/replay.json")).await;
    let resolved = host
        .resolve_download_with("bestdebrid", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn bestdebrid_bad_key_is_invalid() {
    let host = multihost_host("bestdebrid", replay("bestdebrid/replay.json")).await;
    check_bad_key(&host, "bestdebrid", "BADKEY00000").await;
}

#[tokio::test]
async fn bestdebrid_host_maintenance_is_host_unavailable() {
    let host = multihost_host("bestdebrid", replay("bestdebrid/replay.json")).await;
    check_host_errors(&host, "bestdebrid", "FAKEKEY0000", &[DOWN_URL]).await;
}

// Boxbit logs in with e-mail + password; the session holds its access token and user uuid.
#[tokio::test]
async fn boxbit_login_reports_premium_and_hosts() {
    let host = multihost_host("boxbit", replay("boxbit/replay.json")).await;
    let info = host
        .login("boxbit", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert!(info.session.is_some());
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn boxbit_resolves_requested_file() {
    let host = multihost_host("boxbit", replay("boxbit/replay.json")).await;
    let resolved = host
        .resolve_download_with("boxbit", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn boxbit_bad_password_is_invalid() {
    let host = multihost_host("boxbit", replay("boxbit/replay.json")).await;
    let info = host
        .login("boxbit", "acc-1", &token("BADKEY00000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "boxbit", "BADKEY00000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn boxbit_unsupported_filehost_is_host_unavailable() {
    let host = multihost_host("boxbit", replay("boxbit/replay.json")).await;
    check_host_errors(&host, "boxbit", "sample-pass", &[DOWN_URL]).await;
}

/// A stored session must resolve without any login request (the replay has only request-file).
#[tokio::test]
async fn boxbit_stored_session_skips_login() {
    let full = multihost_host("boxbit", replay("boxbit/replay.json")).await;
    let info = full
        .login("boxbit", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    let session = info.session.expect("session");
    let host = only("boxbit", |r| r.url.contains("downloader/request-file")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some(session),
    };
    let resolved = host
        .resolve_download_with("boxbit", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
}

#[tokio::test]
async fn cooldebrid_login_reports_premium_and_hosts() {
    let host = multihost_host("cooldebrid", replay("cooldebrid/replay.json")).await;
    check_login(&host, "cooldebrid", "FAKEKEY0000", Some(1_798_761_600_000)).await;
    let info = host
        .login("cooldebrid", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn cooldebrid_resolves_unlocked_link() {
    let host = multihost_host("cooldebrid", replay("cooldebrid/replay.json")).await;
    let resolved = host
        .resolve_download_with("cooldebrid", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn cooldebrid_bad_key_is_invalid() {
    let host = only("cooldebrid", |r| r.text.contains("AUTH_BAD_TOKEN")).await;
    check_bad_key(&host, "cooldebrid", "BADKEY00000").await;
}

#[tokio::test]
async fn cooldebrid_host_not_supported_is_host_unavailable() {
    let host = multihost_host("cooldebrid", replay("cooldebrid/replay.json")).await;
    check_host_errors(&host, "cooldebrid", "FAKEKEY0000", &[DOWN_URL]).await;
}

// Debrid Italia sends the username and password with every call, so it keeps no session.
#[tokio::test]
async fn debriditalia_login_reports_premium_and_hosts() {
    let host = multihost_host("debriditalia", replay("debriditalia/replay.json")).await;
    let info = host
        .login("debriditalia", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session, None);
    for domain in ["example.com", "ex.example.com", "down.example"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
}

#[tokio::test]
async fn debriditalia_resolves_generated_link() {
    let host = multihost_host("debriditalia", replay("debriditalia/replay.json")).await;
    let resolved = host
        .resolve_download_with("debriditalia", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn debriditalia_bad_password_is_invalid() {
    let host = multihost_host("debriditalia", replay("debriditalia/replay.json")).await;
    let info = host
        .login("debriditalia", "acc-1", &token("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "debriditalia", "BADPASS0000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn debriditalia_unsupported_host_is_host_unavailable() {
    let host = multihost_host("debriditalia", replay("debriditalia/replay.json")).await;
    check_host_errors(&host, "debriditalia", "sample-pass", &[DOWN_URL]).await;
}

// DropX answers a rejected key with `status: 1` and HTTP 200, so the bad-key fixture is picked by status.
#[tokio::test]
async fn dropx_login_reports_premium_and_hosts() {
    let host = multihost_host("dropx", replay("dropx/replay.json")).await;
    check_login(&host, "dropx", "FAKEKEY0000", None).await;
    let info = host
        .login("dropx", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn dropx_resolves_download_with_filename() {
    let host = multihost_host("dropx", replay("dropx/replay.json")).await;
    let resolved = host
        .resolve_download_with("dropx", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn dropx_bad_key_is_invalid() {
    let host = only("dropx", |r| r.text.contains("\"status\":1")).await;
    check_bad_key(&host, "dropx", "BADKEY00000").await;
}

#[tokio::test]
async fn dropx_host_not_supported_is_host_unavailable() {
    let host = multihost_host("dropx", replay("dropx/replay.json")).await;
    check_host_errors(&host, "dropx", "FAKEKEY0000", &[DOWN_URL]).await;
}

#[tokio::test]
async fn fakirdebrid_login_reports_premium_and_hosts() {
    let host = multihost_host("fakirdebrid", replay("fakirdebrid/replay.json")).await;
    check_login(&host, "fakirdebrid", "FAKEKEY0000", None).await;
    let info = host
        .login("fakirdebrid", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert_eq!(info.traffic_left_bytes, Some(53_687_091_200));
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn fakirdebrid_resolves_completed_api_link() {
    let host = multihost_host("fakirdebrid", replay("fakirdebrid/replay.json")).await;
    let resolved = host
        .resolve_download_with("fakirdebrid", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn fakirdebrid_bad_key_is_invalid() {
    let host = multihost_host("fakirdebrid", replay("fakirdebrid/replay.json")).await;
    check_bad_key(&host, "fakirdebrid", "BADKEY00000").await;
}

#[tokio::test]
async fn fakirdebrid_unsupported_host_is_host_unavailable() {
    let host = multihost_host("fakirdebrid", replay("fakirdebrid/replay.json")).await;
    check_host_errors(&host, "fakirdebrid", "FAKEKEY0000", &[DOWN_URL]).await;
}

// GeT24 takes the e-mail plus a client-side SHA-256 of the password on every call, so it keeps no session.
fn get24(password: &str) -> Credentials {
    Credentials {
        username: "sample@example.invalid".to_owned(),
        password: password.to_owned(),
        session: None,
    }
}

#[tokio::test]
async fn get24_login_reports_premium_and_hosts() {
    let host = multihost_host("get24", replay("get24/replay.json")).await;
    let info = host
        .login("get24", "acc-1", &get24("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(50 * 1024 * 1024 * 1024));
    for domain in ["example.com", "example.net"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    assert_eq!(info.session, None);
}

#[tokio::test]
async fn get24_resolves_generated_link() {
    let host = multihost_host("get24", replay("get24/replay.json")).await;
    let resolved = host
        .resolve_download_with("get24", OK_URL, "acc-1", &get24("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn get24_bad_password_is_invalid() {
    let host = only("get24", |r| r.text.contains("invalid credentials")).await;
    let info = host
        .login("get24", "acc-1", &get24("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    let err = host
        .resolve_download_with("get24", OK_URL, "acc-1", &get24("BADPASS0000"))
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ..
            })
        ),
        "{err:?}"
    );
}

#[tokio::test]
async fn get24_host_disabled_is_host_unavailable() {
    let host = multihost_host("get24", replay("get24/replay.json")).await;
    let err = host
        .resolve_download_with("get24", DOWN_URL, "acc-1", &get24("sample-pass"))
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::HostUnavailable,
                ..
            })
        ),
        "{err:?}"
    );
}

// Links VIP logs in with an e-mail form POST and keeps the login cookies as its session.
fn linksvip(password: &str) -> Credentials {
    Credentials {
        username: "sample-user".to_owned(),
        password: password.to_owned(),
        session: None,
    }
}

#[tokio::test]
async fn linksvip_login_reports_premium_and_hosts() {
    let host = multihost_host("linksvip", replay("linksvip/replay.json")).await;
    let info = host
        .login("linksvip", "acc-1", &linksvip("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("PHPSESSID=FAKETOKEN0000"));
    for domain in ["example.com", "example.net"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn linksvip_resolves_generated_link() {
    let host = multihost_host("linksvip", replay("linksvip/replay.json")).await;
    let resolved = host
        .resolve_download_with("linksvip", OK_URL, "acc-1", &linksvip("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn linksvip_bad_password_is_invalid() {
    let host = multihost_host("linksvip", replay("linksvip/replay.json")).await;
    let info = host
        .login("linksvip", "acc-1", &linksvip("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    let err = host
        .resolve_download_with("linksvip", OK_URL, "acc-1", &linksvip("BADPASS0000"))
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ..
            })
        ),
        "{err:?}"
    );
}

/// A stored session must resolve without any login request (the replay has only `GetLinkFs`).
#[tokio::test]
async fn linksvip_stored_session_skips_login() {
    let host = only("linksvip", |r| r.url.contains("/GetLinkFs")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("PHPSESSID=FAKETOKEN0000".to_owned()),
    };
    let resolved = host
        .resolve_download_with("linksvip", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
}

// MyDebrid takes username + password, trades them for a token and keeps that token as the session.
#[tokio::test]
async fn mydebrid_login_reports_premium_and_hosts() {
    let host = multihost_host("mydebrid", replay("mydebrid/replay.json")).await;
    let info = host
        .login("mydebrid", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(1_234_567_890));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
    for domain in ["example.com", "example.net"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
}

#[tokio::test]
async fn mydebrid_resolves_download_url() {
    let host = multihost_host("mydebrid", replay("mydebrid/replay.json")).await;
    let resolved = host
        .resolve_download_with("mydebrid", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn mydebrid_bad_password_is_invalid() {
    // The bad-credential answers: the rejected login and the rejected session.
    let host = only("mydebrid", |r| {
        r.text.contains("INVALID_CREDENTIALS") || r.text.contains("INVALID_TOKEN")
    })
    .await;
    let info = host
        .login("mydebrid", "acc-1", &token("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "mydebrid", "BADPASS0000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn mydebrid_host_limit_or_down_is_host_unavailable() {
    let host = multihost_host("mydebrid", replay("mydebrid/replay.json")).await;
    check_host_errors(&host, "mydebrid", "sample-pass", &[DOWN_URL, SLOW_URL]).await;
}

/// A stored session must resolve without any login request (the replay has only the download URL call).
#[tokio::test]
async fn mydebrid_stored_session_skips_login() {
    let host = only("mydebrid", |r| r.url.ends_with("/get-download-url")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("FAKETOKEN0000".to_owned()),
    };
    let resolved = host
        .resolve_download_with("mydebrid", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
}

// NeoDebrid takes e-mail + password, returns an API token and keeps it as the session.
#[tokio::test]
async fn neodebrid_login_reports_premium_and_hosts() {
    let host = multihost_host("neodebrid", replay("neodebrid/replay.json")).await;
    let info = host
        .login("neodebrid", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // Offline hosts are dropped from the account's host list.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn neodebrid_resolves_download_link() {
    let host = multihost_host("neodebrid", replay("neodebrid/replay.json")).await;
    let resolved = host
        .resolve_download_with("neodebrid", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn neodebrid_bad_password_is_invalid() {
    let host = only("neodebrid", |r| r.text.contains("Wrong credentials")).await;
    let info = host
        .login("neodebrid", "acc-1", &token("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "neodebrid", "BADPASS0000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn neodebrid_unsupported_host_is_host_unavailable() {
    let host = multihost_host("neodebrid", replay("neodebrid/replay.json")).await;
    check_host_errors(&host, "neodebrid", "sample-pass", &[DOWN_URL]).await;
}

/// A stored session must resolve without any login request (the replay has only the download call).
#[tokio::test]
async fn neodebrid_stored_session_skips_login() {
    let host = only("neodebrid", |r| r.url.contains("/api/v2/download")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("FAKETOKEN0000".to_owned()),
    };
    let resolved = host
        .resolve_download_with("neodebrid", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
}

// Opdeb takes the API key in the password field and puts it in every URL, so it keeps no session.
#[tokio::test]
async fn opdeb_login_reports_premium_and_hosts() {
    let host = only("opdeb", |r| !r.url.contains("BADKEY00000")).await;
    let info = host
        .login("opdeb", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.session, None);
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // A host the API reports as down is not offered.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn opdeb_resolves_generated_link() {
    let host = only("opdeb", |r| !r.url.contains("BADKEY00000")).await;
    let resolved = host
        .resolve_download_with("opdeb", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn opdeb_bad_key_is_invalid() {
    let host = only("opdeb", |r| r.url.contains("BADKEY00000")).await;
    check_bad_key(&host, "opdeb", "BADKEY00000").await;
}

#[tokio::test]
async fn opdeb_host_limit_is_host_unavailable() {
    let host = only("opdeb", |r| !r.url.contains("BADKEY00000")).await;
    check_host_errors(&host, "opdeb", "FAKEKEY0000", &[DOWN_URL]).await;
}

// Pliko.pl takes username + password and keeps the short-lived API key it returns as the session.
#[tokio::test]
async fn pliko_login_reports_premium_and_hosts() {
    let host = multihost_host("pliko", replay("pliko/replay.json")).await;
    let info = host
        .login("pliko", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert!(info.expires_at.is_some_and(|at| at > 1_700_000_000_000));
    assert_eq!(info.traffic_left_bytes, Some(123_456_789));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
    for domain in ["example.com", "ex.example.com", "example.net"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // A host flagged as not currently working is not offered.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn pliko_resolves_storage_link() {
    let host = multihost_host("pliko", replay("pliko/replay.json")).await;
    let resolved = host
        .resolve_download_with("pliko", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn pliko_bad_password_is_invalid() {
    let host = only("pliko", |r| r.text.contains("Invalid login or password")).await;
    let info = host
        .login("pliko", "acc-1", &token("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "pliko", "BADPASS0000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn pliko_unsupported_host_is_host_unavailable() {
    let host = multihost_host("pliko", replay("pliko/replay.json")).await;
    check_host_errors(&host, "pliko", "sample-pass", &[DOWN_URL]).await;
}

// Prembox takes the username and password on every call (POST form), so it keeps no session.
#[tokio::test]
async fn prembox_login_reports_premium_and_hosts() {
    let host = multihost_host("prembox", replay("prembox/replay.json")).await;
    let info = host
        .login("prembox", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(1_073_741_824 + 536_870_912));
    assert_eq!(info.session, None);
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // A switched-off host and a cloud-transfer-only host are not offered.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
    assert!(!info.hosts.contains(&"queue.example".to_owned()));
}

#[tokio::test]
async fn prembox_resolves_direct_download_link() {
    let host = multihost_host("prembox", replay("prembox/replay.json")).await;
    let resolved = host
        .resolve_download_with("prembox", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn prembox_bad_password_is_invalid() {
    let host = multihost_host("prembox", replay("prembox/replay.json")).await;
    let info = host
        .login("prembox", "acc-1", &token("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "prembox", "BADPASS0000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn prembox_host_cannot_download_is_host_unavailable() {
    let host = multihost_host("prembox", replay("prembox/replay.json")).await;
    check_host_errors(&host, "prembox", "sample-pass", &[DOWN_URL]).await;
}

// RPNet wants the customer ID as username and the API key as password, both on every call.
#[tokio::test]
async fn rpnet_login_reports_premium_and_hosts() {
    let host = multihost_host("rpnet", replay("rpnet/replay.json")).await;
    check_login(&host, "rpnet", "FAKEKEY0000", Some(1_798_761_600_000)).await;
    let info = host
        .login("rpnet", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    // Entries without a dot are their own extra services, not file hosters.
    assert!(!info.hosts.contains(&"directlink".to_owned()));
    assert!(!info.hosts.contains(&"torrent".to_owned()));
}

#[tokio::test]
async fn rpnet_resolves_generated_link() {
    let host = multihost_host("rpnet", replay("rpnet/replay.json")).await;
    let resolved = host
        .resolve_download_with("rpnet", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn rpnet_bad_key_is_invalid() {
    let host = multihost_host("rpnet", replay("rpnet/replay.json")).await;
    check_bad_key(&host, "rpnet", "BADKEY00000").await;
}

#[tokio::test]
async fn rpnet_queue_only_download_is_host_unavailable() {
    let host = multihost_host("rpnet", replay("rpnet/replay.json")).await;
    check_host_errors(&host, "rpnet", "FAKEKEY0000", &[SLOW_URL]).await;
}

// Proleech wants the API username and the API key, both on every call.
#[tokio::test]
async fn proleech_login_reports_premium_and_hosts() {
    let host = multihost_host("proleech", replay("proleech/replay.json")).await;
    check_login(&host, "proleech", "FAKEKEY0000", None).await;
    let info = host
        .login("proleech", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    // An entry can list several domains of one hoster, separated by " / ".
    assert!(
        info.hosts.contains(&"example.net".to_owned()),
        "{:?}",
        info.hosts
    );
}

#[tokio::test]
async fn proleech_resolves_generated_link() {
    let host = multihost_host("proleech", replay("proleech/replay.json")).await;
    let resolved = host
        .resolve_download_with("proleech", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn proleech_bad_key_is_invalid() {
    let host = multihost_host("proleech", replay("proleech/replay.json")).await;
    check_bad_key(&host, "proleech", "BADKEY00000").await;
}

#[tokio::test]
async fn proleech_host_temporarily_down_is_host_unavailable() {
    let host = multihost_host("proleech", replay("proleech/replay.json")).await;
    check_host_errors(&host, "proleech", "FAKEKEY0000", &[DOWN_URL]).await;
}

// The Storage Portal key is a bearer header, so the 401 answers are the bad-key fixture.
#[tokio::test]
async fn storageportal_login_reports_premium_and_hosts() {
    let host = by_status("storageportal", false).await;
    let info = host
        .login("storageportal", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.traffic_left_bytes, Some(466_894_644_646));
    assert_eq!(info.session, None);
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // A host flagged as not currently working is not offered.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn storageportal_resolves_ready_link() {
    let host = by_status("storageportal", false).await;
    let resolved = host
        .resolve_download_with("storageportal", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn storageportal_bad_key_is_invalid() {
    let host = by_status("storageportal", true).await;
    check_bad_key(&host, "storageportal", "BADKEY00000").await;
}

#[tokio::test]
async fn storageportal_pending_transfer_is_host_unavailable() {
    let host = by_status("storageportal", false).await;
    check_host_errors(&host, "storageportal", "FAKEKEY0000", &[SLOW_URL]).await;
}

// Rapidb.it logs in with e-mail + password, returns an access token and keeps it as the session.
#[tokio::test]
async fn rapidb_login_reports_premium_and_hosts() {
    let host = multihost_host("rapidb", replay("rapidb/replay.json")).await;
    let info = host
        .login("rapidb", "acc-1", &token("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(
        info.traffic_left_bytes,
        Some(549_755_813_888 + 5_120_000_000)
    );
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // A host the service reports as switched off is not offered.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn rapidb_resolves_finished_transfer() {
    let host = multihost_host("rapidb", replay("rapidb/replay.json")).await;
    let resolved = host
        .resolve_download_with("rapidb", OK_URL, "acc-1", &token("sample-pass"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn rapidb_bad_password_is_invalid() {
    let host = multihost_host("rapidb", replay("rapidb/replay.json")).await;
    let info = host
        .login("rapidb", "acc-1", &token("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);
    assert_eq!(
        resolve_kind(&host, "rapidb", "BADPASS0000", OK_URL).await,
        AccountErrorKind::Invalid
    );
}

#[tokio::test]
async fn rapidb_unfinished_transfer_is_host_unavailable() {
    let host = multihost_host("rapidb", replay("rapidb/replay.json")).await;
    check_host_errors(&host, "rapidb", "sample-pass", &[SLOW_URL]).await;
}

/// A stored session must resolve without any login request (only the two download calls are kept).
#[tokio::test]
async fn rapidb_stored_session_skips_login() {
    let host = only("rapidb", |r| {
        r.url.contains("/services/downloadfile") || r.url.contains("/files?id=AAAAAAAA")
    })
    .await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("FAKETOKEN0000".to_owned()),
    };
    let resolved = host
        .resolve_download_with("rapidb", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
}

/// A stored session must resolve without any login request (the replay has only `download.php`).
#[tokio::test]
async fn pliko_stored_session_skips_login() {
    let host = only("pliko", |r| r.url.contains("/jd2/download.php")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("FAKETOKEN0000".to_owned()),
    };
    let resolved = host
        .resolve_download_with("pliko", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
}

// UploadedPremiumLink takes the API key in the password field on every POST, so it keeps no session.
#[tokio::test]
async fn uploadedpremiumlink_login_reports_premium_and_hosts() {
    let host = only("uploadedpremiumlink", |r| {
        !r.text.contains("AUTH_BAD_APIKEY")
    })
    .await;
    let info = host
        .login("uploadedpremiumlink", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(214_748_363_800));
    assert_eq!(info.session, None);
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // A host the API reports offline is not offered.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn uploadedpremiumlink_resolves_generated_link() {
    let host = only("uploadedpremiumlink", |r| {
        !r.text.contains("AUTH_BAD_APIKEY")
    })
    .await;
    let resolved = host
        .resolve_download_with(
            "uploadedpremiumlink",
            OK_URL,
            "acc-1",
            &token("FAKEKEY0000"),
        )
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn uploadedpremiumlink_bad_key_is_invalid() {
    let host = only("uploadedpremiumlink", |r| {
        r.text.contains("AUTH_BAD_APIKEY")
    })
    .await;
    check_bad_key(&host, "uploadedpremiumlink", "BADKEY00000").await;
}

#[tokio::test]
async fn uploadedpremiumlink_unsupported_host_is_host_unavailable() {
    let host = only("uploadedpremiumlink", |r| {
        !r.text.contains("AUTH_BAD_APIKEY")
    })
    .await;
    check_host_errors(&host, "uploadedpremiumlink", "FAKEKEY0000", &[DOWN_URL]).await;
}

// Zapisz.se takes the `za_…` API key as a bearer header on every call, so it keeps no session.
#[tokio::test]
async fn zapiszse_login_reports_premium_and_hosts() {
    let host = only("zapiszse", |r| !r.text.contains("INVALID_API_KEY")).await;
    let info = host
        .login("zapiszse", "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.traffic_left_bytes, Some(107_374_182_400));
    assert_eq!(info.session, None);
    for domain in ["example.com", "ex.example.com"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
    // A host the API reports inactive is not offered.
    assert!(!info.hosts.contains(&"down.example".to_owned()));
}

#[tokio::test]
async fn zapiszse_resolves_prepared_file() {
    let host = only("zapiszse", |r| !r.text.contains("INVALID_API_KEY")).await;
    let resolved = host
        .resolve_download_with("zapiszse", OK_URL, "acc-1", &token("FAKEKEY0000"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, DL_URL);
    assert_eq!(resolved.filename, None);
}

#[tokio::test]
async fn zapiszse_bad_key_is_invalid() {
    let host = only("zapiszse", |r| r.text.contains("INVALID_API_KEY")).await;
    check_bad_key(&host, "zapiszse", "BADKEY00000").await;
}

#[tokio::test]
async fn zapiszse_unsupported_host_is_host_unavailable() {
    let host = only("zapiszse", |r| !r.text.contains("INVALID_API_KEY")).await;
    check_host_errors(&host, "zapiszse", "FAKEKEY0000", &[DOWN_URL]).await;
}

fn comprarpremium_creds(password: &str) -> Credentials {
    Credentials {
        username: "sample-user".to_owned(),
        password: password.to_owned(),
        session: None,
    }
}

#[tokio::test]
async fn comprarpremium_login_reports_premium_and_hosts() {
    let host = multihost_host("comprarpremium", replay("comprarpremium/replay.json")).await;
    let info = host
        .login(
            "comprarpremium",
            "acc-1",
            &comprarpremium_creds("sample-pass"),
        )
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.session.as_deref(), Some("FAKETOKEN0000"));
    for domain in [
        "example.com",
        "1fichier.com",
        "keep2share.cc",
        "example.net",
    ] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
}

#[tokio::test]
async fn comprarpremium_resolves_unlocked_link() {
    let host = multihost_host("comprarpremium", replay("comprarpremium/replay.json")).await;
    let resolved = host
        .resolve_download_with(
            "comprarpremium",
            OK_URL,
            "acc-1",
            &comprarpremium_creds("sample-pass"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/d/ABCDEF123456/sample-file.bin"
    );
}

#[tokio::test]
async fn comprarpremium_stored_session_skips_login() {
    let host = only("comprarpremium", |r| r.url.contains("/api/index.php")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("FAKETOKEN0000".to_owned()),
    };
    let resolved = host
        .resolve_download_with("comprarpremium", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/d/ABCDEF123456/sample-file.bin"
    );
}

#[tokio::test]
async fn comprarpremium_bad_password_is_invalid() {
    let host = multihost_host("comprarpremium", replay("comprarpremium/replay.json")).await;
    let info = host
        .login(
            "comprarpremium",
            "acc-1",
            &comprarpremium_creds("BADPASS0000"),
        )
        .await
        .expect("login");
    assert!(!info.valid);
    let err = host
        .resolve_download_with(
            "comprarpremium",
            OK_URL,
            "acc-1",
            &comprarpremium_creds("BADPASS0000"),
        )
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ..
            })
        ),
        "{err:?}"
    );
}

#[tokio::test]
async fn contasturbo_login_reports_premium_and_hosts() {
    let host = multihost_host("contasturbo", replay("contasturbo/replay.json")).await;
    let info = host
        .login("contasturbo", "acc-1", &comprarpremium_creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert!(info.expires_at.is_some());
    assert_eq!(
        info.session.as_deref(),
        Some("ct_auth=FAKEAUTH01; ct_user=FAKEUSER01")
    );
    for domain in ["example.com", "example.net"] {
        assert!(info.hosts.contains(&domain.to_owned()), "{:?}", info.hosts);
    }
}

#[tokio::test]
async fn contasturbo_resolves_unlocked_link() {
    let host = multihost_host("contasturbo", replay("contasturbo/replay.json")).await;
    let resolved = host
        .resolve_download_with(
            "contasturbo",
            OK_URL,
            "acc-1",
            &comprarpremium_creds("sample-pass"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.contasturbo.com/dl/ABCDEF123456/sample-file.bin"
    );
}

#[tokio::test]
async fn contasturbo_stored_session_skips_login() {
    let host = only("contasturbo", |r| r.url.contains("/api/ext/linkRequest/")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("ct_auth=FAKEAUTH01; ct_user=FAKEUSER01".to_owned()),
    };
    let resolved = host
        .resolve_download_with("contasturbo", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.contasturbo.com/dl/ABCDEF123456/sample-file.bin"
    );
}

#[tokio::test]
async fn contasturbo_bad_password_is_invalid() {
    let host = multihost_host("contasturbo", replay("contasturbo/replay.json")).await;
    let info = host
        .login("contasturbo", "acc-1", &comprarpremium_creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);

    let err = host
        .resolve_download_with(
            "contasturbo",
            OK_URL,
            "acc-1",
            &comprarpremium_creds("BADPASS0000"),
        )
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ..
            })
        ),
        "{err:?}"
    );
}

#[tokio::test]
async fn highway_login_reports_premium_and_hosts() {
    let host = multihost_host("highway", replay("highway/replay.json")).await;
    let info = host
        .login("highway", "acc-1", &comprarpremium_creds("sample-pass"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.premium, Some(true));
    assert_eq!(info.expires_at, Some(1_798_761_600_000));
    assert_eq!(info.traffic_left_bytes, Some(107_374_182_400));
    assert_eq!(info.session.as_deref(), Some("hw_session=FAKESESSION01"));
    assert!(info.hosts.contains(&"example.com".to_owned()));
    assert!(info.hosts.contains(&"example.net".to_owned()));
    assert!(!info.hosts.contains(&"down.example".to_owned()));
    assert!(!info.hosts.contains(&"webdav".to_owned()));
}

#[tokio::test]
async fn highway_resolves_unlocked_link() {
    let host = multihost_host("highway", replay("highway/replay.json")).await;
    let resolved = host
        .resolve_download_with(
            "highway",
            OK_URL,
            "acc-1",
            &comprarpremium_creds("sample-pass"),
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/dl/ABCDEF123456/sample-file.bin"
    );
}

#[tokio::test]
async fn highway_stored_session_skips_login() {
    let host = only("highway", |r| r.url.contains("load.php")).await;
    let creds = Credentials {
        username: "sample-user".to_owned(),
        password: "sample-pass".to_owned(),
        session: Some("hw_session=FAKESESSION01".to_owned()),
    };
    let resolved = host
        .resolve_download_with("highway", OK_URL, "acc-1", &creds)
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/dl/ABCDEF123456/sample-file.bin"
    );
}

#[tokio::test]
async fn highway_bad_credentials_are_invalid() {
    let host = multihost_host("highway", replay("highway/replay.json")).await;
    let info = host
        .login("highway", "acc-1", &comprarpremium_creds("BADPASS0000"))
        .await
        .expect("login");
    assert!(!info.valid);

    let err = host
        .resolve_download_with(
            "highway",
            OK_URL,
            "acc-1",
            &comprarpremium_creds("BADPASS0000"),
        )
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ..
            })
        ),
        "{err:?}"
    );
}

#[tokio::test]
async fn highway_host_down_is_host_unavailable() {
    let host = multihost_host("highway", replay("highway/replay.json")).await;
    let err = host
        .resolve_download_with(
            "highway",
            DOWN_URL,
            "acc-1",
            &comprarpremium_creds("sample-pass"),
        )
        .await;
    assert!(
        matches!(
            err,
            Err(PluginError::Account {
                kind: AccountErrorKind::HostUnavailable,
                ..
            })
        ),
        "{err:?}"
    );
}
