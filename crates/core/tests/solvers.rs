//! Solver accounts answer CAPTCHAs through the broker (ADR-032), offline.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::client::{CaptchaChallenge, CoreClient, CoreEvent};
use fetchdeck_core::storage::{AccountStatus, DownloadStatus, QueueStore};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures")
}

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!(
        "fetchdeck_core_solvers_{tag}_{}_{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// 2captcha-shaped mock: `in.php`/`res.php`, `/files/...`, and a record of each request.
/// The key `TESTKEY` succeeds, anything else fails like a revoked key.
async fn solver_server() -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let recorded = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let recorded = Arc::clone(&recorded);
            tokio::spawn(async move {
                let Some((head, body)) = read_request(&mut socket).await else {
                    return;
                };
                let mut request = head.lines().next().unwrap_or_default().to_owned();
                if !body.is_empty() {
                    request.push(' ');
                    request.push_str(&String::from_utf8_lossy(&body));
                }
                recorded.lock().expect("seen").push(request.clone());
                let target = request.split_whitespace().nth(1).unwrap_or("/");
                let good = request.contains("TESTKEY");
                let (status, reply): (&str, &[u8]) = if target.starts_with("/files/") {
                    ("200 OK", b"CAPTCHA-PAYLOAD")
                } else if target.starts_with("/res.php") && target.contains("action=getbalance") {
                    if good {
                        ("200 OK", br#"{"status":1,"request":"10.0"}"#)
                    } else {
                        (
                            "200 OK",
                            br#"{"status":0,"request":"ERROR_KEY_DOES_NOT_EXIST"}"#,
                        )
                    }
                } else if target.starts_with("/in.php") {
                    if good {
                        ("200 OK", br#"{"status":1,"request":"77"}"#)
                    } else {
                        (
                            "200 OK",
                            br#"{"status":0,"request":"ERROR_KEY_DOES_NOT_EXIST"}"#,
                        )
                    }
                } else if target.starts_with("/res.php") {
                    ("200 OK", br#"{"status":1,"request":"SOLVED"}"#)
                } else {
                    ("404 Not Found", b"")
                };
                let header = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    reply.len()
                );
                let _ = socket.write_all(header.as_bytes()).await;
                let _ = socket.write_all(reply).await;
            });
        }
    });
    (base, seen)
}

async fn read_request(socket: &mut TcpStream) -> Option<(String, Vec<u8>)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = socket.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        let text = String::from_utf8_lossy(&buf);
        let Some(end) = text.find("\r\n\r\n") else {
            continue;
        };
        let head = text[..end].to_owned();
        let length = head
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                if name.eq_ignore_ascii_case("content-length") {
                    value.trim().parse::<usize>().ok()
                } else {
                    None
                }
            })
            .unwrap_or(0);
        if buf.len() >= end + 4 + length {
            return Some((head, buf[end + 4..end + 4 + length].to_vec()));
        }
    }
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

async fn open_core(dl_dir: &Path) -> CoreClient {
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(make_host().await))
        .await
        .expect("core");
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("config");
    core
}

async fn download_captcha_item(core: &CoreClient, base: &str) -> broadcast::Receiver<CoreEvent> {
    let events = core.subscribe();
    core.add_links(&format!("{base}/captcha/a.bin"))
        .await
        .expect("add links");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    events
}

#[tokio::test]
async fn solver_account_solves_without_manual_prompt() {
    let (base, seen) = solver_server().await;
    let dl_dir = temp_dir("solved");
    let core = open_core(&dl_dir).await;

    let account = core
        .add_account("2captcha", &base, "TESTKEY")
        .await
        .expect("add solver account");
    assert_eq!(account.status, AccountStatus::Valid);
    assert_eq!(account.premium, Some(true));
    assert!(account.expires_at.is_none());
    assert!(account.last_error.is_none());

    let mut events = download_captcha_item(&core, &base).await;
    wait_for_status(&mut events, DownloadStatus::Completed).await;
    assert_eq!(core.captchas().await.expect("captchas"), Vec::new());

    let seen = seen.lock().expect("seen").clone();
    assert!(
        seen.iter().any(|r| r.contains("method=base64")),
        "expected the image task to be submitted, got {seen:?}"
    );
    assert!(
        seen.iter().any(|r| r.contains("answer=SOLVED")),
        "expected the solver answer in the download URL, got {seen:?}"
    );
    let landed = std::fs::read(dl_dir.join("captcha.bin")).expect("read downloaded file");
    assert_eq!(landed, b"CAPTCHA-PAYLOAD");

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn invalid_key_falls_back_to_manual_prompt() {
    let (base, seen) = solver_server().await;
    let dl_dir = temp_dir("fallback");
    let core = open_core(&dl_dir).await;

    let account = core
        .add_account("2captcha", &base, "WRONG")
        .await
        .expect("add solver account");
    assert_eq!(account.status, AccountStatus::Invalid);

    let mut events = download_captcha_item(&core, &base).await;
    wait_for_captcha_event(&mut events).await;
    let pending = core.captchas().await.expect("captchas");
    assert_eq!(pending.len(), 1);
    assert!(matches!(
        pending[0].challenge,
        CaptchaChallenge::Image { ref mime, .. } if mime == "image/png"
    ));
    assert!(
        !seen
            .lock()
            .expect("seen")
            .iter()
            .any(|r| r.contains("method=base64")),
        "an invalid key must not be used to submit tasks"
    );

    core.solve_captcha(&pending[0].id, Some("abc".to_owned()))
        .await
        .expect("solve captcha");
    wait_for_status(&mut events, DownloadStatus::Completed).await;
    let seen = seen.lock().expect("seen").clone();
    assert!(
        seen.iter().any(|r| r.contains("answer=abc")),
        "expected the manual answer in the download URL, got {seen:?}"
    );

    core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn solver_services_are_account_hosters_without_plugins() {
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, None).await.expect("core");
    let hosters = core.account_hosters().await.expect("hosters");
    for id in ["2captcha", "anti-captcha", "capmonster", "capsolver"] {
        assert!(
            hosters.contains(&id.to_owned()),
            "missing {id} in {hosters:?}"
        );
    }
    core.shutdown().await;
}
