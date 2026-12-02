use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_plugin_rt::{
    AccountErrorKind, Credentials, HostConfig, OnlineState, PluginError, PluginKind, QuickJsHost,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn test_config() -> HostConfig {
    HostConfig {
        call_timeout: Duration::from_secs(2),
        memory_limit: 16 * 1024 * 1024,
        allow_private_network: true,
        ..HostConfig::default()
    }
}

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_plugins_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Tiny HTTP/1.1 server: `/file` (needs the cookie set by `/redirect` for GET), `/gone`, `/folder`.
async fn mock_server() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let mut filled = 0;
                while !buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") && filled < buf.len() {
                    match socket.read(&mut buf[filled..]).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => filled += n,
                    }
                }
                let request = String::from_utf8_lossy(&buf[..filled]).to_ascii_lowercase();
                let head = request.starts_with("head ");
                let path = request.split_whitespace().nth(1).unwrap_or("/").to_owned();
                let (status, extra, body) = match path.as_str() {
                    "/file" if head => ("200 OK", "x-name: movie.mkv\r\n", "x".repeat(42)),
                    "/file" if request.contains("cookie: sid=abc") => {
                        ("200 OK", "", "movie.mkv\n".to_owned())
                    }
                    "/file" => ("403 Forbidden", "", "no-cookie".to_owned()),
                    "/redirect" => (
                        "302 Found",
                        "location: /file\r\nset-cookie: sid=abc; Path=/\r\n",
                        String::new(),
                    ),
                    "/folder" => (
                        "200 OK",
                        "",
                        r#"<a href="https://a.example/1">1</a><a href="https://b.example/2">2</a>"#
                            .to_owned(),
                    ),
                    _ => ("404 Not Found", "", String::new()),
                };
                let response = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n{}",
                    body.len(),
                    if head { "" } else { body.as_str() }
                );
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    base
}

#[tokio::test]
async fn loads_fixtures_and_routes_urls_by_kind_and_can_handle() {
    let base = mock_server().await;
    let host = QuickJsHost::new(fixtures(), test_config()).await;
    let manifests = host.list().await;
    let ids: Vec<&str> = manifests.iter().map(|m| m.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "test.account-hoster",
            "test.captcha-hoster",
            "test.html-hoster",
            "test.multihost",
            "test.rich-decrypter",
            "test.decrypter",
            "test.hoster",
            "test.wait-hoster",
        ]
    );
    for manifest in &manifests {
        let account_plugin = ["test.account-hoster", "test.multihost"].contains(&&*manifest.id);
        assert_eq!(
            manifest.supports_accounts, account_plugin,
            "{}",
            manifest.id
        );
    }

    let hoster = host.find(&format!("{base}/file"), PluginKind::Hoster).await;
    assert_eq!(hoster.map(|m| m.id).as_deref(), Some("test.hoster"));
    assert!(
        host.find(&format!("{base}/unhandled"), PluginKind::Hoster)
            .await
            .is_none()
    );
    assert!(
        host.find("https://elsewhere.example/file", PluginKind::Hoster)
            .await
            .is_none()
    );
    let decrypter = host
        .find(&format!("{base}/folder"), PluginKind::Decrypter)
        .await;
    assert_eq!(decrypter.map(|m| m.id).as_deref(), Some("test.decrypter"));
}

#[tokio::test]
async fn hoster_calls_use_fetch_redirects_and_cookie_jar() {
    let base = mock_server().await;
    let host = QuickJsHost::new(fixtures(), test_config()).await;

    let online = host
        .check_online(&format!("{base}/file"))
        .await
        .expect("check");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("movie.mkv"));
    assert_eq!(online.size_bytes, Some(42));
    let gone = host
        .check_online(&format!("{base}/gone"))
        .await
        .expect("check gone");
    assert_eq!(gone.state, OnlineState::Offline);

    let resolved = host
        .resolve_download(&format!("{base}/redirect"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, format!("{base}/file"));
    assert_eq!(
        resolved.filename.as_deref(),
        Some("movie.mkv"),
        "cookie set on redirect is sent"
    );
    assert_eq!(
        resolved.headers.get("Referer"),
        Some(&format!("{base}/redirect"))
    );

    let decrypted = host
        .decrypt_links(&format!("{base}/folder"))
        .await
        .expect("decrypt");
    assert_eq!(decrypted.package_name, None);
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(urls, ["https://a.example/1", "https://b.example/2"]);
    assert!(
        decrypted
            .links
            .iter()
            .all(|l| l.filename.is_none() && l.size_bytes.is_none())
    );
    let missing = host.decrypt_links("https://nowhere.example/x").await;
    assert!(matches!(missing, Err(PluginError::NoPlugin(_))));
}

#[tokio::test]
async fn exceptions_timeouts_and_oom_are_contained() {
    let base = mock_server().await;
    let host = QuickJsHost::new(fixtures(), test_config()).await;

    let thrown = host.check_online(&format!("{base}/throw")).await;
    assert!(
        matches!(thrown, Err(PluginError::Execution(ref m)) if m.contains("boom")),
        "{thrown:?}"
    );

    let spun = host.check_online(&format!("{base}/spin")).await;
    assert!(matches!(spun, Err(PluginError::Timeout)), "{spun:?}");
    let after = host
        .check_online(&format!("{base}/file"))
        .await
        .expect("rebuilt after timeout");
    assert_eq!(after.state, OnlineState::Online);

    let hog = host.check_online(&format!("{base}/oom")).await;
    assert!(matches!(hog, Err(PluginError::OutOfMemory)), "{hog:?}");
    let after = host
        .check_online(&format!("{base}/file"))
        .await
        .expect("rebuilt after oom");
    assert_eq!(after.state, OnlineState::Online);
}

#[tokio::test]
async fn private_network_is_blocked_by_default() {
    let base = mock_server().await;
    let host = QuickJsHost::new(fixtures(), HostConfig::default()).await;
    let blocked = host.check_online(&format!("{base}/file")).await;
    assert!(
        matches!(blocked, Err(PluginError::Execution(ref m)) if m.contains("not public")),
        "{blocked:?}"
    );
}

#[tokio::test]
async fn reload_tracks_added_removed_and_duplicate_bundles() {
    let dir = temp_dir("reload");
    let copy =
        |name: &str, to: &str| std::fs::copy(fixtures().join(name), dir.join(to)).expect("copy");
    copy("test-hoster.js", "a-hoster.js");
    copy("test-hoster.js", "b-hoster.js");
    let host = Arc::new(QuickJsHost::new(&dir, test_config()).await);
    let ids = |host: Arc<QuickJsHost>| async move {
        host.list()
            .await
            .into_iter()
            .map(|m| m.id)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        ids(Arc::clone(&host)).await,
        ["test.hoster"],
        "duplicate id ignored"
    );

    std::fs::remove_file(dir.join("a-hoster.js")).expect("remove");
    host.reload().await;
    assert_eq!(
        ids(Arc::clone(&host)).await,
        ["test.hoster"],
        "b-hoster takes over"
    );

    let watcher = host.watch();
    copy("test-decrypter.js", "c-decrypter.js");
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(
        ids(Arc::clone(&host)).await,
        ["test.hoster", "test.decrypter"],
        "watcher picked up new bundle"
    );
    watcher.abort();

    std::fs::remove_file(dir.join("b-hoster.js")).expect("remove");
    host.reload().await;
    assert_eq!(ids(host).await, ["test.decrypter"]);
}

#[tokio::test]
async fn example_bundle_loads_when_built() {
    let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/dist");
    if !dist.join("direct-http.js").exists() {
        eprintln!("plugins/dist not built (run `bun run build` in plugins/); skipping");
        return;
    }
    let host = QuickJsHost::new(dist, HostConfig::default()).await;
    let ids: Vec<String> = host.list().await.into_iter().map(|m| m.id).collect();
    assert!(ids.contains(&"example.direct-http".to_owned()), "{ids:?}");
}

#[tokio::test]
async fn account_errors_are_parsed_and_credentials_debug_redacts_password() {
    let secret = "super-secret-password-98765";
    let bad = Credentials {
        username: "bad".to_owned(),
        password: secret.to_owned(),
        session: Some("super-secret-session-24680".to_owned()),
    };
    let debug = format!("{bad:?}");
    assert!(!debug.contains(secret), "password leaked in Debug: {debug}");
    assert!(
        !debug.contains("super-secret-session"),
        "session leaked: {debug}"
    );
    assert!(debug.contains("bad"));

    let host = QuickJsHost::new(fixtures(), test_config()).await;
    let url = "http://127.0.0.1:9999/acct/item.bin";

    let err_invalid = host
        .resolve_download_as(url, Some(("test.account-hoster", "acc-1", &bad)))
        .await;
    assert!(
        matches!(
            err_invalid,
            Err(PluginError::Account {
                kind: AccountErrorKind::Invalid,
                ref message,
            }) if message.contains("session rejected") && !message.contains(secret)
        ),
        "{err_invalid:?}"
    );

    let quota = Credentials {
        username: "quota".to_owned(),
        password: secret.to_owned(),
        session: None,
    };
    let err_quota = host
        .resolve_download_as(url, Some(("test.account-hoster", "acc-2", &quota)))
        .await;
    assert!(
        matches!(
            err_quota,
            Err(PluginError::Account {
                kind: AccountErrorKind::Quota,
                ref message,
            }) if message.contains("daily quota exceeded") && !message.contains(secret)
        ),
        "{err_quota:?}"
    );

    // Account for another hoster is not passed to test.account-hoster (falls back to free).
    let free = host
        .resolve_download_as(url, Some(("other.hoster", "acc-3", &bad)))
        .await
        .expect("wrong hoster falls back to free");
    assert!(free.url.contains("/free/"), "{free:?}");
}

#[tokio::test]
async fn html_select_extracts_text_attrs_inner_html_and_rejects_invalid_selector() {
    let host = QuickJsHost::new(fixtures(), test_config()).await;

    let resolved = host
        .resolve_download("https://html-fixture.invalid/page")
        .await
        .expect("resolve html fixture");
    assert_eq!(resolved.url, "https://cdn.invalid/item.zip");
    assert_eq!(resolved.filename.as_deref(), Some("Alpha Beta"));
    assert_eq!(
        resolved.headers.get("x-inner-html").map(String::as_str),
        Some("Alpha <b>Beta</b>")
    );
    assert_eq!(
        resolved.headers.get("x-data-dl").map(String::as_str),
        Some("yes")
    );

    let err = host
        .resolve_download("https://html-fixture.invalid/invalid-selector")
        .await;
    assert!(
        matches!(err, Err(PluginError::Execution(ref m)) if m.contains("selector")),
        "{err:?}"
    );
}

#[tokio::test]
async fn wait_pauses_call_deadline_and_resolves() {
    let config = HostConfig {
        call_timeout: Duration::from_millis(500),
        ..test_config()
    };
    let host = QuickJsHost::new(fixtures(), config).await;

    let resolved = host
        .resolve_download("https://wait-fixture.invalid/file?s=1")
        .await
        .expect("wait longer than call_timeout should succeed");
    assert_eq!(resolved.url, "https://cdn.invalid/waited.bin");
    assert_eq!(resolved.filename.as_deref(), Some("waited.bin"));
}

#[tokio::test]
async fn wait_rejects_out_of_range_durations() {
    let host = QuickJsHost::new(fixtures(), test_config()).await;
    for s in ["0", "-1", "601"] {
        let err = host
            .resolve_download(&format!("https://wait-fixture.invalid/file?s={s}"))
            .await;
        assert!(
            matches!(err, Err(PluginError::Execution(ref m)) if m.contains("(0, 600]")),
            "expected range error for s={s}, got {err:?}"
        );
    }
}

#[tokio::test]
async fn wait_cancellation_returns_promptly_and_host_recovers() {
    let host = QuickJsHost::new(fixtures(), test_config()).await;

    let elapsed = tokio::time::timeout(
        Duration::from_millis(200),
        host.resolve_download("https://wait-fixture.invalid/file?s=30"),
    )
    .await;
    assert!(
        elapsed.is_err(),
        "expected timeout Elapsed, got {elapsed:?}"
    );

    let after = host
        .resolve_download("https://wait-fixture.invalid/file?s=0.05")
        .await
        .expect("subsequent call after cancelled wait should succeed");
    assert_eq!(after.url, "https://cdn.invalid/waited.bin");
}

#[tokio::test]
async fn refuses_bundle_needing_newer_host_api() {
    let dir = temp_dir("host_api");
    for name in ["test-hoster.js", "future-hoster.js"] {
        std::fs::copy(fixtures().join(name), dir.join(name)).expect("copy");
    }
    let host = QuickJsHost::new(&dir, test_config()).await;
    let ids: Vec<String> = host.list().await.into_iter().map(|m| m.id).collect();
    assert_eq!(ids, ["test.hoster"]);
    const { assert!(fetchdeck_plugin_rt::HOST_API < 3, "bump fixture") };
}

#[tokio::test]
async fn multihost_bundle_logs_in_with_hosts_and_maps_host_unavailable() {
    let host = QuickJsHost::new(fixtures(), test_config()).await;
    let manifest = host
        .list()
        .await
        .into_iter()
        .find(|m| m.id == "test.multihost")
        .expect("multihost loaded");
    assert_eq!(manifest.kind, PluginKind::Multihost);
    assert!(manifest.supports_accounts);

    let creds = |username: &str| Credentials {
        username: username.to_owned(),
        password: "http://127.0.0.1:9".to_owned(),
        session: None,
    };
    let info = host
        .login("test.multihost", "mh-1", &creds("busy"))
        .await
        .expect("login");
    assert!(info.valid);
    assert_eq!(info.hosts, ["covered.test", "127.0.0.1"]);

    let url = "http://www.covered.test/file.bin";
    // A multihost never answers as the hoster for a URL.
    assert!(host.find(url, PluginKind::Hoster).await.is_none());
    let busy = host
        .resolve_download_with("test.multihost", url, "mh-1", &creds("busy"))
        .await;
    assert!(
        matches!(
            busy,
            Err(PluginError::Account {
                kind: AccountErrorKind::HostUnavailable,
                ref message,
            }) if message.contains("temporarily unsupported")
        ),
        "{busy:?}"
    );
    let resolved = host
        .resolve_download_with("test.multihost", url, "mh-2", &creds("alice"))
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "http://127.0.0.1:9/premium/item.bin");
}

#[tokio::test]
async fn same_plugin_calls_execute_concurrently_without_wait_blocking() {
    let host = Arc::new(QuickJsHost::new(fixtures(), test_config()).await);
    let started = std::time::Instant::now();
    let (a, b, c) = tokio::join!(
        host.resolve_download("https://wait-fixture.invalid/file?s=0.4"),
        host.resolve_download("https://wait-fixture.invalid/file?s=0.4"),
        host.resolve_download("https://wait-fixture.invalid/file?s=0.4"),
    );
    let elapsed = started.elapsed();
    assert!(a.is_ok(), "{a:?}");
    assert!(b.is_ok(), "{b:?}");
    assert!(c.is_ok(), "{c:?}");
    // Sequential execution would take >= 1.2s; concurrent pool finishes well under 1.0s.
    assert!(
        elapsed < Duration::from_millis(1000),
        "expected concurrent execution under 1s, took {elapsed:?}"
    );
}

#[tokio::test]
async fn manifest_cache_persists_and_lazy_loads_on_restart() {
    let dir = temp_dir("manifest_cache");
    let cache_path = dir.join("manifests.json");
    let config = HostConfig {
        manifest_cache_path: Some(cache_path.clone()),
        ..test_config()
    };

    let first = QuickJsHost::new(fixtures(), config.clone()).await;
    let first_ids: Vec<String> = first.list().await.into_iter().map(|m| m.id).collect();
    assert!(cache_path.exists(), "manifest cache file should be written");

    // Second host reads manifests from cache and lazily instantiates QuickJS on first call.
    let second = QuickJsHost::new(fixtures(), config).await;
    let second_ids: Vec<String> = second.list().await.into_iter().map(|m| m.id).collect();
    assert_eq!(first_ids, second_ids);

    let resolved = second
        .resolve_download("https://wait-fixture.invalid/file?s=0.05")
        .await
        .expect("lazy call after cache load should succeed");
    assert_eq!(resolved.url, "https://cdn.invalid/waited.bin");

    let _ = std::fs::remove_dir_all(&dir);
}
