use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::client::{CoreClient, CoreEvent};
use fetchdeck_core::linkgrabber::Availability;
use fetchdeck_core::storage::{AccountStatus, AccountView, DownloadStatus, QueueStore};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::broadcast;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures")
}

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!(
        "fetchdeck_core_accounts_{tag}_{}_{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Every request target any mock server saw (tests use unique paths).
static SEEN: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Tiny HTTP/1.1 mock server for account failover and isolation tests.
async fn mock_server() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let mut filled = 0;
                while !buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") && filled < buf.len() {
                    match socket.read(&mut buf[filled..]).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => filled += n,
                    }
                }
                let req = String::from_utf8_lossy(&buf[..filled]);
                let head = req.starts_with("HEAD ");
                let target = req.split_whitespace().nth(1).unwrap_or("/");
                SEEN.lock().expect("seen").push(target.to_owned());
                let path = target.split('?').next().unwrap_or(target);
                let (status, extra, body): (&str, &str, &[u8]) = match path {
                    "/free/item.bin" => ("200 OK", "", b"FREE-PAYLOAD"),
                    "/premium/item.bin" => ("200 OK", "", b"PREMIUM-PAYLOAD"),
                    "/file" if head => ("200 OK", "x-name: legacy.bin\r\n", b"LEGACY-PAYLOAD"),
                    "/file" => ("200 OK", "", b"LEGACY-PAYLOAD"),
                    _ => ("404 Not Found", "", b""),
                };
                let header = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n",
                    body.len()
                );
                let _ = socket.write_all(header.as_bytes()).await;
                if !head {
                    let _ = socket.write_all(body).await;
                }
            });
        }
    });
    base
}

async fn wait_completed(events: &mut broadcast::Receiver<CoreEvent>) {
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            match events.recv().await {
                Ok(CoreEvent::ItemState {
                    status: DownloadStatus::Completed,
                    ..
                }) => return,
                Ok(CoreEvent::ItemState {
                    status: DownloadStatus::Failed,
                    error,
                    ..
                }) => panic!("download failed unexpectedly: {error:?}"),
                Ok(_) => {}
                Err(err) => panic!("event stream ended: {err}"),
            }
        }
    })
    .await
    .expect("timed out waiting for Completed");
}

async fn make_host() -> Arc<QuickJsHost> {
    Arc::new(
        QuickJsHost::new(
            fixtures(),
            HostConfig {
                call_timeout: Duration::from_secs(5),
                allow_private_network: true,
                ..HostConfig::default()
            },
        )
        .await,
    )
}

#[tokio::test]
async fn failover_bad_then_quota_then_free_fallback() {
    let base = mock_server().await;
    let dl_dir = temp_dir("failover");
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("config");

    let bad = core
        .add_account("test.account-hoster", "bad", "pw-bad")
        .await
        .expect("add bad");
    assert_eq!(bad.status, AccountStatus::Valid);
    let quota = core
        .add_account("test.account-hoster", "quota", "pw-quota")
        .await
        .expect("add quota");
    assert_eq!(quota.status, AccountStatus::Valid);

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/acct/item.bin"))
        .await
        .expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_completed(&mut events).await;

    let downloaded = std::fs::read(dl_dir.join("free.bin")).expect("read free.bin");
    assert_eq!(downloaded, b"FREE-PAYLOAD");

    let accounts = core.accounts().await.expect("list accounts");
    let bad_after = accounts.iter().find(|a| a.id == bad.id).expect("bad");
    let quota_after = accounts.iter().find(|a| a.id == quota.id).expect("quota");
    assert_eq!(bad_after.status, AccountStatus::Invalid);
    assert_eq!(quota_after.status, AccountStatus::QuotaExhausted);

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn good_account_resolves_premium_and_stays_valid() {
    let base = mock_server().await;
    let dl_dir = temp_dir("good");
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("config");

    let good = core
        .add_account("test.account-hoster", "good", "pw-good")
        .await
        .expect("add good");
    assert_eq!(good.status, AccountStatus::Valid);
    assert_eq!(good.premium, Some(true));

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/acct/item.bin"))
        .await
        .expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_completed(&mut events).await;

    let downloaded = std::fs::read(dl_dir.join("premium.bin")).expect("read premium.bin");
    assert_eq!(downloaded, b"PREMIUM-PAYLOAD");

    let accounts = core.accounts().await.expect("list accounts");
    let good_after = accounts.iter().find(|a| a.id == good.id).expect("good");
    assert_eq!(good_after.status, AccountStatus::Valid);

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn account_for_one_hoster_is_never_passed_to_another_plugin() {
    let base = mock_server().await;
    let dl_dir = temp_dir("isolation");
    let store = QueueStore::open_in_memory().await.expect("store");
    // Seed an Unchecked account for test.account-hoster directly so we can assert no login occurs.
    let seeded = store
        .insert_account("acc-iso", "test.account-hoster", "good", "pw-iso", 1)
        .await
        .expect("seed account");
    assert_eq!(seeded.status, AccountStatus::Unchecked);

    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("config");

    // Download a URL handled by test.hoster (not test.account-hoster).
    let mut events = core.subscribe();
    core.add_links(&format!("{base}/file"))
        .await
        .expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_completed(&mut events).await;

    let accounts = core.accounts().await.expect("list accounts");
    let after = accounts.iter().find(|a| a.id == "acc-iso").expect("acc");
    assert_eq!(
        after.status,
        AccountStatus::Unchecked,
        "account for test.account-hoster must not be logged in for test.hoster"
    );

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn transient_login_error_leaves_account_unchecked_and_invalid_login_marks_invalid() {
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");

    let flaky = core
        .add_account("test.account-hoster", "flaky", "pw-flaky")
        .await
        .expect("add flaky");
    assert_eq!(flaky.status, AccountStatus::Unchecked);
    assert!(flaky.last_error.is_some());

    let invalid = core
        .add_account("test.account-hoster", "invalid", "pw-invalid")
        .await
        .expect("add invalid");
    assert_eq!(invalid.status, AccountStatus::Invalid);

    core.shutdown().await;
}

/// Core over a persistent store in `dir` (a fresh plugin host, as after a restart).
async fn open_core(dir: &Path) -> CoreClient {
    let store = QueueStore::open_local(&dir.join("queue.db"))
        .await
        .expect("open store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dir.join("dl").display().to_string();
    core.update_config(cfg).await.expect("config");
    core
}

async fn download(core: &CoreClient, url: &str) {
    let mut events = core.subscribe();
    core.add_links(url).await.expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_completed(&mut events).await;
}

async fn stored_session(dir: &Path, id: &str) -> Option<Option<String>> {
    let store = QueueStore::open_local(&dir.join("queue.db"))
        .await
        .expect("reopen store");
    store
        .account_credentials(id)
        .await
        .expect("credentials")
        .map(|c| c.session)
}

#[tokio::test]
async fn session_survives_restart_and_skips_login() {
    let base = mock_server().await;
    let dir = temp_dir("session_restart");
    let core = open_core(&dir).await;
    let acc = core
        .add_account("test.account-hoster", "session", "pw")
        .await
        .expect("add");
    assert_eq!(acc.status, AccountStatus::Valid);
    download(&core, &format!("{base}/acct/item.bin?1")).await;
    assert!(dir.join("dl/session-s1-l1.bin").is_file());
    core.shutdown().await;
    drop(core);

    // Restart: the fresh host has run no login, yet the plugin gets the stored session.
    let core = open_core(&dir).await;
    download(&core, &format!("{base}/acct/item.bin?2")).await;
    assert!(dir.join("dl/session-s1-l0.bin").is_file());
    core.shutdown().await;
    drop(core);

    assert_eq!(
        stored_session(&dir, &acc.id).await,
        Some(Some("tok-session-1".to_owned()))
    );
    let needle = b"tok-session-1";
    for entry in std::fs::read_dir(&dir).expect("read dir") {
        let path = entry.expect("entry").path();
        if path.is_file() {
            let bytes = std::fs::read(&path).expect("read");
            assert!(
                !bytes.windows(needle.len()).any(|w| w == needle),
                "plaintext session in {}",
                path.display()
            );
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn invalid_session_relogs_in_and_stores_the_new_session() {
    let base = mock_server().await;
    let dir = temp_dir("session_stale");
    let core = open_core(&dir).await;
    let acc = core
        .add_account("test.account-hoster", "stale", "pw")
        .await
        .expect("add");
    download(&core, &format!("{base}/acct/item.bin")).await;
    assert!(dir.join("dl/stale-s2-l2.bin").is_file());
    core.shutdown().await;
    drop(core);
    assert_eq!(
        stored_session(&dir, &acc.id).await,
        Some(Some("tok-stale-2".to_owned()))
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn invalid_status_and_remove_clear_the_session() {
    let base = mock_server().await;
    let dir = temp_dir("session_clear");
    let core = open_core(&dir).await;
    let bad = core
        .add_account("test.account-hoster", "bad", "pw")
        .await
        .expect("add bad");
    let session = core
        .add_account("test.account-hoster", "session", "pw")
        .await
        .expect("add session");
    core.shutdown().await;
    drop(core);
    assert_eq!(
        stored_session(&dir, &bad.id).await,
        Some(Some("tok-bad-1".to_owned()))
    );

    // After restart `bad` uses its stored session, is rejected twice and turns Invalid.
    let core = open_core(&dir).await;
    download(&core, &format!("{base}/acct/item.bin")).await;
    let accounts = core.accounts().await.expect("accounts");
    let bad_after = accounts.iter().find(|a| a.id == bad.id).expect("bad");
    assert_eq!(bad_after.status, AccountStatus::Invalid);
    core.remove_account(&session.id).await.expect("remove");
    core.shutdown().await;
    drop(core);

    assert_eq!(stored_session(&dir, &bad.id).await, Some(None));
    assert_eq!(stored_session(&dir, &session.id).await, None);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Adds a `test.multihost` account whose direct links point at the mock server `base`.
async fn add_multihost(core: &CoreClient, user: &str, base: &str) -> AccountView {
    let view = core
        .add_account("test.multihost", user, base)
        .await
        .expect("add multihost");
    assert_eq!(view.status, AccountStatus::Valid);
    assert_eq!(view.hosts, ["covered.test", "127.0.0.1"]);
    view
}

#[tokio::test]
async fn multihost_routing_own_account_then_multihost_then_free() {
    let base = mock_server().await;
    let dir = temp_dir("mh_routing");
    let core = open_core(&dir).await;
    assert!(
        core.account_hosters()
            .await
            .expect("hosters")
            .contains(&"test.multihost".to_owned())
    );
    let mh = add_multihost(&core, "alice", &base).await;
    let own = core
        .add_account("test.account-hoster", "good", "pw")
        .await
        .expect("add own");
    assert_eq!(own.hosts, Vec::<String>::new());

    download(&core, &format!("{base}/acct/item.bin?r1")).await;
    assert!(dir.join("dl/premium.bin").is_file());
    core.set_account_enabled(&own.id, false)
        .await
        .expect("disable own");
    download(&core, &format!("{base}/acct/item.bin?r2")).await;
    assert!(dir.join("dl/mh-alice.bin").is_file());
    core.set_account_enabled(&mh.id, false)
        .await
        .expect("disable mh");
    download(&core, &format!("{base}/acct/item.bin?r3")).await;
    assert!(dir.join("dl/free.bin").is_file());

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn multihost_host_unavailable_parks_and_moves_on() {
    let base = mock_server().await;
    let dir = temp_dir("mh_park");
    let core = open_core(&dir).await;
    let busy = add_multihost(&core, "busy", &base).await;
    let bob = add_multihost(&core, "bob", &base).await;

    // `busy` is unavailable for its first resolve, so `bob` serves the download.
    download(&core, &format!("{base}/acct/item.bin?p1")).await;
    assert!(dir.join("dl/mh-bob.bin").is_file());
    core.set_account_enabled(&bob.id, false)
        .await
        .expect("disable bob");
    // `busy` would now succeed, but its parked domain skips it: free fallback.
    download(&core, &format!("{base}/acct/item.bin?p2")).await;
    assert!(dir.join("dl/free.bin").is_file());
    assert!(!dir.join("dl/mh-busy.bin").exists());
    let accounts = core.accounts().await.expect("accounts");
    let busy_after = accounts.iter().find(|a| a.id == busy.id).expect("busy");
    assert_eq!(busy_after.status, AccountStatus::Valid);

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn multihost_generic_failure_falls_through_to_free() {
    let base = mock_server().await;
    let dir = temp_dir("mh_broken");
    let core = open_core(&dir).await;
    add_multihost(&core, "broken", &base).await;
    // A plain error from the service must not fail the item when the free path works.
    download(&core, &format!("{base}/acct/item.bin?b1")).await;
    assert!(dir.join("dl/free.bin").is_file());
    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn multihost_resolves_plugin_less_subdomain_url() {
    let base = mock_server().await;
    let dir = temp_dir("mh_subdomain");
    let core = open_core(&dir).await;
    add_multihost(&core, "carol", &base).await;
    // No hoster plugin handles covered.test; `www.` is a subdomain of a covered host.
    download(&core, "http://www.covered.test/movie.bin").await;
    assert_eq!(
        std::fs::read(dir.join("dl/mh-carol.bin")).expect("read"),
        b"PREMIUM-PAYLOAD"
    );
    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn link_grabber_accepts_covered_plugin_less_url_without_probe() {
    let base = mock_server().await;
    let dir = temp_dir("mh_grabber");
    let core = open_core(&dir).await;
    add_multihost(&core, "dave", &base).await;
    // test.hoster refuses URLs ending in `/unhandled`, so this one has no hoster plugin.
    let url = format!("{base}/mh-only/unhandled");
    let report = core.add_links(&url).await.expect("add links");
    let link = &report.packages[0].links[0];
    assert_eq!(link.availability, Availability::Unknown);
    assert_eq!(link.filename, "unhandled");
    core.confirm_all().await.expect("confirm");
    let mut events = core.subscribe();
    core.start_all().await.expect("start");
    wait_completed(&mut events).await;
    assert!(dir.join("dl/mh-dave.bin").is_file());
    let seen = SEEN.lock().expect("seen").clone();
    assert!(!seen.iter().any(|t| t.contains("/mh-only/")), "{seen:?}");
    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}
