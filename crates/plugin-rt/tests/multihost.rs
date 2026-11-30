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

/// Real-Debrid host whose replay only answers 401 `bad_token` (the token is a header, not matchable).
async fn realdebrid(bad_token: bool) -> QuickJsHost {
    let responses = replay("realdebrid/replay.json")
        .into_iter()
        .filter(|r| (r.status == 401) == bad_token)
        .collect();
    multihost_host("realdebrid", responses).await
}

#[tokio::test]
async fn realdebrid_login_reports_premium_and_hosts() {
    let host = realdebrid(false).await;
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
    let host = realdebrid(false).await;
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
    let host = realdebrid(true).await;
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
    let host = realdebrid(false).await;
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
