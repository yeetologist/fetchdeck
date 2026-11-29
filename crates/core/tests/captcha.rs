use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::client::{CaptchaChallenge, CoreClient, CoreError, CoreEvent};
use fetchdeck_core::storage::{DownloadStatus, QueueStore};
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
        "fetchdeck_core_captcha_{tag}_{}_{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Tiny HTTP/1.1 mock server serving `/files/...` and recording requested paths+queries.
async fn mock_server() -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let seen_srv = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let seen_srv = Arc::clone(&seen_srv);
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
                let target = req.split_whitespace().nth(1).unwrap_or("/").to_owned();
                seen_srv.lock().expect("lock seen").push(target.clone());
                let (status, body): (&str, &[u8]) = if target.starts_with("/files/") {
                    ("200 OK", b"CAPTCHA-PAYLOAD")
                } else {
                    ("404 Not Found", b"")
                };
                let header = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(header.as_bytes()).await;
                if !head {
                    let _ = socket.write_all(body).await;
                }
            });
        }
    });
    (base, seen)
}

async fn make_host() -> Arc<QuickJsHost> {
    Arc::new(
        QuickJsHost::new(
            fixtures(),
            HostConfig {
                call_timeout: Duration::from_millis(300),
                allow_private_network: true,
                ..HostConfig::default()
            },
        )
        .await,
    )
}

async fn wait_for_captcha_event(events: &mut broadcast::Receiver<CoreEvent>) {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match events.recv().await {
                Ok(CoreEvent::CaptchaChanged) => return,
                Ok(_) => {}
                Err(err) => panic!("event stream ended: {err}"),
            }
        }
    })
    .await
    .expect("timed out waiting for CaptchaChanged");
}

async fn wait_for_status(
    events: &mut broadcast::Receiver<CoreEvent>,
    target: DownloadStatus,
) -> Option<String> {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            match events.recv().await {
                Ok(CoreEvent::ItemState { status, error, .. }) if status == target => return error,
                Ok(_) => {}
                Err(err) => panic!("event stream ended: {err}"),
            }
        }
    })
    .await
    .expect("timed out waiting for item status")
}

#[tokio::test]
async fn captcha_solve_after_call_timeout_completes_download() {
    let (base, seen) = mock_server().await;
    let dl_dir = temp_dir("solve");
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("config");

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/captcha/a.bin"))
        .await
        .expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    wait_for_captcha_event(&mut events).await;
    let pending = core.captchas().await.expect("captchas");
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].plugin, "test.captcha-hoster");
    assert!(matches!(
        pending[0].challenge,
        CaptchaChallenge::Image { ref mime, .. } if mime == "image/png"
    ));

    // Sleep longer than QuickJsHost call_timeout (300 ms) to prove deadline is disarmed.
    tokio::time::sleep(Duration::from_secs(1)).await;
    core.solve_captcha(&pending[0].id, Some("abc".to_owned()))
        .await
        .expect("solve captcha");

    wait_for_status(&mut events, DownloadStatus::Completed).await;
    assert_eq!(core.captchas().await.expect("captchas"), Vec::new());
    let paths = seen.lock().expect("lock seen").clone();
    assert!(
        paths.iter().any(|p| p.contains("answer=abc")),
        "expected mock server to see answer=abc, got {paths:?}"
    );
    let landed = std::fs::read(dl_dir.join("captcha.bin")).expect("read downloaded file");
    assert_eq!(landed, b"CAPTCHA-PAYLOAD");

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn captcha_skip_fails_item_and_clears_queue() {
    let (base, _) = mock_server().await;
    let dl_dir = temp_dir("skip");
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("config");

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/captcha/a.bin"))
        .await
        .expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    wait_for_captcha_event(&mut events).await;
    let pending = core.captchas().await.expect("captchas");
    assert_eq!(pending.len(), 1);

    core.solve_captcha(&pending[0].id, None)
        .await
        .expect("skip captcha");
    let err = wait_for_status(&mut events, DownloadStatus::Failed)
        .await
        .unwrap_or_default();
    assert!(
        err.contains("captcha") && err.contains("skipped"),
        "unexpected error: {err}"
    );
    assert_eq!(core.captchas().await.expect("captchas"), Vec::new());

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn captcha_expiry_fails_item_and_emits_removal() {
    let (base, _) = mock_server().await;
    let dl_dir = temp_dir("expire");
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    cfg.captcha_timeout_secs = 1;
    core.update_config(cfg).await.expect("config");

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/captcha/a.bin"))
        .await
        .expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    wait_for_captcha_event(&mut events).await;
    assert_eq!(core.captchas().await.expect("captchas").len(), 1);

    let mut saw_removal_event = false;
    let mut failed_error = None;
    tokio::time::timeout(Duration::from_secs(6), async {
        while !(saw_removal_event && failed_error.is_some()) {
            match events.recv().await {
                Ok(CoreEvent::CaptchaChanged) => saw_removal_event = true,
                Ok(CoreEvent::ItemState {
                    status: DownloadStatus::Failed,
                    error,
                    ..
                }) => failed_error = Some(error.unwrap_or_default()),
                Ok(_) => {}
                Err(err) => panic!("event stream ended: {err}"),
            }
        }
    })
    .await
    .expect("timed out waiting for captcha expiry");

    let err = failed_error.unwrap_or_default();
    assert!(err.contains("expired"), "unexpected error: {err}");
    assert_eq!(core.captchas().await.expect("captchas"), Vec::new());

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn pausing_package_cancels_pending_captcha_and_pauses_item() {
    let (base, _) = mock_server().await;
    let dl_dir = temp_dir("pause");
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("config");

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/captcha/a.bin"))
        .await
        .expect("add links");
    let pkg_ids = core.confirm_all().await.expect("confirm");
    assert_eq!(pkg_ids.len(), 1);
    core.start_all().await.expect("start");

    wait_for_captcha_event(&mut events).await;
    assert_eq!(core.captchas().await.expect("captchas").len(), 1);

    core.pause(&pkg_ids[0]).await.expect("pause package");

    wait_for_status(&mut events, DownloadStatus::Paused).await;
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if core.captchas().await.expect("captchas").is_empty() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("timed out waiting for pending captcha to clear");

    let snaps = core.downloads().await.expect("downloads");
    assert_eq!(snaps[0].items[0].status, DownloadStatus::Paused);

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn solve_unknown_captcha_returns_not_found() {
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, None).await.expect("core");
    let err = core.solve_captcha("nope", None).await;
    assert!(matches!(err, Err(CoreError::NotFound(_))), "{err:?}");
    core.shutdown().await;
}
