use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::get;
use fetchdeck_core::client::{CoreClient, CoreError, CoreEvent};
use fetchdeck_core::storage::{DownloadStatus, QueueStore};
use fetchdeck_server::router;
use reqwest::Url;
use serde::Deserialize;
use tokio::sync::oneshot;

const TEST_TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

async fn make_core() -> CoreClient {
    let store = QueueStore::open_in_memory().await.expect("in-memory store");
    CoreClient::new(store, None).await.expect("core client")
}

async fn spawn_server(core: CoreClient, token: &str) -> (Url, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind api listener");
    let addr = listener.local_addr().expect("local addr");
    let app = router(core, token.to_owned());
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    let url = Url::parse(&format!("http://{addr}")).expect("server url");
    (url, handle)
}

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!(
        "fetchdeck_remote_test_{tag}_{}_{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

/// Mock HTTP file server supporting `Range` requests for deterministic pause/resume.
async fn spawn_payload_server(payload: Vec<u8>) -> (String, tokio::task::JoinHandle<()>) {
    let data = Arc::new(payload);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind file server");
    let addr = listener.local_addr().expect("file addr");
    let app = Router::new().route(
        "/payload.bin",
        get({
            let data = Arc::clone(&data);
            move |headers: HeaderMap| {
                let data = Arc::clone(&data);
                async move { serve_range(&data, &headers) }
            }
        }),
    );
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}/payload.bin"), handle)
}

fn serve_range(data: &[u8], headers: &HeaderMap) -> impl IntoResponse + use<> {
    let total = data.len();
    if let Some(range) = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("bytes="))
    {
        let mut parts = range.splitn(2, '-');
        let start = parts
            .next()
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(0);
        let end = parts
            .next()
            .filter(|s| !s.is_empty())
            .and_then(|s| s.parse::<usize>().ok())
            .map_or(total.saturating_sub(1), |e| e.min(total.saturating_sub(1)));
        if start <= end && start < total {
            let slice = data[start..=end].to_vec();
            return (
                StatusCode::PARTIAL_CONTENT,
                [
                    (header::ACCEPT_RANGES, "bytes".to_owned()),
                    (
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{end}/{total}"),
                    ),
                    (header::CONTENT_LENGTH, slice.len().to_string()),
                ],
                slice,
            );
        }
    }
    (
        StatusCode::OK,
        [
            (header::ACCEPT_RANGES, "bytes".to_owned()),
            (
                header::CONTENT_RANGE,
                format!("bytes 0-{}/{total}", total.saturating_sub(1)),
            ),
            (header::CONTENT_LENGTH, total.to_string()),
        ],
        data.to_vec(),
    )
}

/// Shared scenario exercising add -> confirm -> start -> progress -> pause -> resume -> complete.
async fn run_parity_scenario(client: &CoreClient, file_url: &str, dl_dir: &Path, expected: &[u8]) {
    let mut cfg = client.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    cfg.max_chunks_per_download = 1;
    cfg.speed_limit_bytes_per_sec = Some(16 * 1024);
    client.update_config(cfg).await.expect("update config");

    let mut rx = client.subscribe();

    let report = client.add_links(file_url).await.expect("add_links");
    assert_ne!(report.packages.len(), 0);

    let ids = client.confirm_all().await.expect("confirm_all");
    assert_eq!(ids.len(), 1);
    let pkg_id = &ids[0];

    client.start_all().await.expect("start_all");

    // Wait for mid-transfer progress, then pause.
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if let Ok(CoreEvent::ItemProgress { done, .. }) = rx.recv().await
                && done > 0
            {
                break;
            }
        }
    })
    .await
    .expect("timed out waiting for download progress");

    client.pause(pkg_id).await.expect("pause package");

    // Wait until the item reports Paused.
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if let Ok(CoreEvent::ItemState {
                status: DownloadStatus::Paused,
                ..
            }) = rx.recv().await
            {
                break;
            }
        }
    })
    .await
    .expect("timed out waiting for Paused state");

    let snaps = client.downloads().await.expect("downloads snapshot");
    assert_eq!(snaps.len(), 1);
    assert_eq!(snaps[0].items[0].status, DownloadStatus::Paused);

    // Lift speed limit and resume to completion.
    client.set_speed_limit(None).await.expect("clear limit");
    client.start_all().await.expect("resume via start_all");

    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            if let Ok(CoreEvent::ItemState {
                status: DownloadStatus::Completed,
                ..
            }) = rx.recv().await
            {
                break;
            }
        }
    })
    .await
    .expect("timed out waiting for Completed state");

    let landed = std::fs::read(dl_dir.join("payload.bin")).expect("read downloaded file");
    assert_eq!(landed, expected);
}

#[tokio::test]
async fn parity_local_and_remote_download_lifecycle() {
    let payload: Vec<u8> = (0..96 * 1024)
        .map(|i| u8::try_from(i % 251).unwrap_or(0))
        .collect();
    let (file_url, file_server) = spawn_payload_server(payload.clone()).await;

    // 1. Local CoreClient
    let local_dir = temp_dir("parity_local");
    let local_core = make_core().await;
    run_parity_scenario(&local_core, &file_url, &local_dir, &payload).await;
    local_core.shutdown().await;
    let _ = std::fs::remove_dir_all(&local_dir);

    // 2. Remote CoreClient against fetchdeck-server
    let remote_dir = temp_dir("parity_remote");
    let server_core = make_core().await;
    let (base, api_server) = spawn_server(server_core.clone(), TEST_TOKEN).await;
    let remote = CoreClient::connect(base, TEST_TOKEN.to_owned())
        .await
        .expect("connect remote");
    run_parity_scenario(&remote, &file_url, &remote_dir, &payload).await;
    remote.shutdown().await;
    api_server.abort();
    server_core.shutdown().await;
    let _ = std::fs::remove_dir_all(&remote_dir);

    file_server.abort();
}

/// Runs `fetchdeck-server` on its own Tokio runtime on a dedicated OS thread so shutting it
/// down tears down open SSE connections cleanly.
struct ThreadedServer {
    addr: SocketAddr,
    stop: Option<oneshot::Sender<()>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl ThreadedServer {
    fn start(core: CoreClient, addr: SocketAddr, token: &str) -> Self {
        let (addr_tx, addr_rx) = std::sync::mpsc::channel();
        let (stop_tx, stop_rx) = oneshot::channel::<()>();
        let token = token.to_owned();

        let thread = std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .expect("build server runtime");
            rt.block_on(async move {
                let deadline = Instant::now() + Duration::from_secs(3);
                let listener = loop {
                    match tokio::net::TcpListener::bind(addr).await {
                        Ok(l) => break l,
                        Err(err) if Instant::now() < deadline => {
                            let _ = err;
                            tokio::time::sleep(Duration::from_millis(50)).await;
                        }
                        Err(err) => panic!("failed to bind {addr}: {err}"),
                    }
                };
                let bound = listener.local_addr().expect("local addr");
                let _ = addr_tx.send(bound);
                let app = router(core, token);
                let server = tokio::spawn(async move {
                    let _ = axum::serve(listener, app).await;
                });
                let _ = stop_rx.await;
                server.abort();
            });
            // Tears down all open HTTP/SSE connections immediately.
            rt.shutdown_timeout(Duration::from_millis(200));
        });

        let bound = addr_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("server bound addr");
        Self {
            addr: bound,
            stop: Some(stop_tx),
            thread: Some(thread),
        }
    }

    fn stop(mut self) {
        if let Some(tx) = self.stop.take() {
            let _ = tx.send(());
        }
        if let Some(handle) = self.thread.take() {
            let _ = handle.join();
        }
    }
}

#[tokio::test]
async fn sse_reconnect_emits_resync_and_resumes_live_events() {
    let core = make_core().await;
    let first_server = ThreadedServer::start(
        core.clone(),
        "127.0.0.1:0".parse().expect("addr"),
        TEST_TOKEN,
    );
    let addr = first_server.addr;
    let base = Url::parse(&format!("http://{addr}")).expect("base url");

    let remote = CoreClient::connect(base, TEST_TOKEN.to_owned())
        .await
        .expect("connect");
    let mut rx = remote.subscribe();

    // Initial connect emits Resync.
    let first = tokio::time::timeout(Duration::from_secs(5), rx.recv())
        .await
        .expect("initial resync timeout")
        .expect("initial resync recv");
    assert!(matches!(first, CoreEvent::Resync));

    // Tear down server runtime (closes SSE socket), then restart on the same port.
    first_server.stop();
    let second_server = ThreadedServer::start(core.clone(), addr, TEST_TOKEN);

    // Reconnect emits Resync again (backoff starts at 1 s).
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if matches!(rx.recv().await, Ok(CoreEvent::Resync)) {
                break;
            }
        }
    })
    .await
    .expect("timed out waiting for reconnect Resync");

    // Live events resume after reconnect.
    remote
        .add_links("http://example.invalid/after-reconnect.bin")
        .await
        .expect("add_links after reconnect");

    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if matches!(rx.recv().await, Ok(CoreEvent::LinkGrabberChanged)) {
                break;
            }
        }
    })
    .await
    .expect("timed out waiting for live LinkGrabberChanged after reconnect");

    remote.shutdown().await;
    second_server.stop();
    core.shutdown().await;
}

#[derive(Deserialize)]
struct ContainerFixture {
    rsdf_hex: String,
}

#[tokio::test]
async fn remote_add_container_matches_local_urls() {
    let fixture: ContainerFixture = serde_json::from_str(include_str!(
        "../../core/tests/fixtures/container_vectors.json"
    ))
    .expect("valid fixture");

    let dir = temp_dir("container");
    let rsdf_path = dir.join("sample.rsdf");
    std::fs::write(&rsdf_path, &fixture.rsdf_hex).expect("write rsdf fixture");

    let local_core = make_core().await;
    local_core
        .add_container(&rsdf_path)
        .await
        .expect("local add_container");
    let mut local_urls: Vec<String> = local_core
        .link_grabber()
        .await
        .expect("local grabber")
        .into_iter()
        .map(|r| r.link.url)
        .collect();
    local_urls.sort();
    assert_ne!(local_urls.len(), 0);

    let server_core = make_core().await;
    let (base, server) = spawn_server(server_core.clone(), TEST_TOKEN).await;
    let remote = CoreClient::connect(base, TEST_TOKEN.to_owned())
        .await
        .expect("connect remote");
    remote
        .add_container(&rsdf_path)
        .await
        .expect("remote add_container");
    let mut remote_urls: Vec<String> = remote
        .link_grabber()
        .await
        .expect("remote grabber")
        .into_iter()
        .map(|r| r.link.url)
        .collect();
    remote_urls.sort();

    assert_eq!(remote_urls, local_urls);

    remote.shutdown().await;
    server.abort();
    local_core.shutdown().await;
    server_core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn connect_with_wrong_token_returns_remote_error() {
    let core = make_core().await;
    let (base, server) = spawn_server(core.clone(), TEST_TOKEN).await;

    let result = CoreClient::connect(base, "wrong-token".to_owned()).await;
    assert!(matches!(result, Err(CoreError::Remote(_))));

    server.abort();
    core.shutdown().await;
}

async fn spawn_captcha_file_server() -> (
    SocketAddr,
    Arc<std::sync::Mutex<Option<String>>>,
    tokio::task::JoinHandle<()>,
) {
    use axum::extract::Query;

    let seen_answer: Arc<std::sync::Mutex<Option<String>>> = Arc::new(std::sync::Mutex::new(None));
    let seen_route = Arc::clone(&seen_answer);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind file server");
    let addr = listener.local_addr().expect("file addr");
    let app = Router::new().route(
        "/files/{name}",
        get(
            move |Query(params): Query<std::collections::HashMap<String, String>>| {
                let seen_route = Arc::clone(&seen_route);
                async move {
                    *seen_route.lock().expect("lock seen") = params.get("answer").cloned();
                    b"REMOTE-CAPTCHA-OK".to_vec()
                }
            },
        ),
    );
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (addr, seen_answer, handle)
}

#[tokio::test]
async fn remote_captcha_lists_after_reconnect_and_completes_download() {
    use fetchdeck_core::client::CaptchaChallenge;
    use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};

    let (file_addr, seen_answer, file_server) = spawn_captcha_file_server().await;

    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures");
    let host = Arc::new(
        QuickJsHost::new(
            fixtures,
            HostConfig {
                call_timeout: Duration::from_millis(300),
                allow_private_network: true,
                ..HostConfig::default()
            },
        )
        .await,
    );
    let dl_dir = temp_dir("remote_captcha");
    let store = QueueStore::open_in_memory().await.expect("store");
    let local_core = CoreClient::new(store, Some(host)).await.expect("core");
    let mut cfg = local_core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    local_core.update_config(cfg).await.expect("config");

    let (base, api_server) = spawn_server(local_core.clone(), TEST_TOKEN).await;

    // Client A starts the flow and observes CaptchaChanged over SSE.
    let client_a = CoreClient::connect(base.clone(), TEST_TOKEN.to_owned())
        .await
        .expect("connect A");
    let mut rx_a = client_a.subscribe();
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if matches!(rx_a.recv().await, Ok(CoreEvent::Resync)) {
                break;
            }
        }
    })
    .await
    .expect("initial resync for A");

    client_a
        .add_links(&format!("http://{file_addr}/captcha/a.bin"))
        .await
        .expect("add_links");
    client_a.confirm_all().await.expect("confirm_all");
    client_a.start_all().await.expect("start_all");

    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            if matches!(rx_a.recv().await, Ok(CoreEvent::CaptchaChanged)) {
                break;
            }
        }
    })
    .await
    .expect("timed out waiting for CaptchaChanged on client A");

    // Fresh client B (simulating a reconnect) lists and solves the pending CAPTCHA.
    let client_b = CoreClient::connect(base, TEST_TOKEN.to_owned())
        .await
        .expect("connect B");
    let pending = client_b.captchas().await.expect("captchas from B");
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].plugin, "test.captcha-hoster");
    assert!(matches!(
        pending[0].challenge,
        CaptchaChallenge::Image { ref mime, .. } if mime == "image/png"
    ));

    client_b
        .solve_captcha(&pending[0].id, Some("abc".to_owned()))
        .await
        .expect("solve from B");

    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if matches!(
                rx_a.recv().await,
                Ok(CoreEvent::ItemState {
                    status: DownloadStatus::Completed,
                    ..
                })
            ) {
                break;
            }
        }
    })
    .await
    .expect("timed out waiting for Completed on client A");

    assert_eq!(
        seen_answer.lock().expect("lock seen").as_deref(),
        Some("abc")
    );
    assert_eq!(
        client_b.captchas().await.expect("captchas empty"),
        Vec::new()
    );
    let landed = std::fs::read(dl_dir.join("captcha.bin")).expect("read downloaded file");
    assert_eq!(landed, b"REMOTE-CAPTCHA-OK");

    client_a.shutdown().await;
    client_b.shutdown().await;
    api_server.abort();
    file_server.abort();
    local_core.shutdown().await;
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[tokio::test]
async fn remote_remove_staged_items_and_finished() {
    let core = make_core().await;
    let (base, server) = spawn_server(core.clone(), TEST_TOKEN).await;
    let (file_url, file_server) = spawn_payload_server(vec![7u8; 64]).await;
    let remote = CoreClient::connect(base, TEST_TOKEN.to_owned())
        .await
        .expect("connect");

    remote
        .add_links(&format!("{file_url}?a\n{file_url}?b\n{file_url}?c"))
        .await
        .expect("add");
    let staged = remote.link_grabber().await.expect("staged");
    assert_eq!(staged.len(), 3);
    remote
        .remove_staged(std::slice::from_ref(&staged[0].id))
        .await
        .expect("remove staged");
    assert_eq!(remote.link_grabber().await.expect("staged").len(), 2);

    remote.confirm_all().await.expect("confirm");
    let items: Vec<String> = remote
        .downloads()
        .await
        .expect("downloads")
        .into_iter()
        .flat_map(|p| p.items)
        .map(|i| i.id)
        .collect();
    assert_eq!(items.len(), 2);
    remote
        .remove_items(std::slice::from_ref(&items[0]))
        .await
        .expect("remove item");
    // Nothing completed yet, so the queued item stays.
    remote.remove_finished().await.expect("remove finished");
    let left: Vec<String> = core
        .downloads()
        .await
        .expect("downloads")
        .into_iter()
        .flat_map(|p| p.items)
        .map(|i| i.id)
        .collect();
    assert_eq!(left, [items[1].clone()]);

    remote.shutdown().await;
    server.abort();
    file_server.abort();
    core.shutdown().await;
}

#[tokio::test]
async fn remote_properties_and_confirm_links_round_trip() {
    use fetchdeck_core::client::PropertiesUpdate;

    let (file_url, file_server) = spawn_payload_server(vec![1u8; 64]).await;
    let core = make_core().await;
    let (base, server) = spawn_server(core.clone(), TEST_TOKEN).await;
    let remote = CoreClient::connect(base, TEST_TOKEN.to_owned())
        .await
        .expect("connect");

    remote
        .add_links(&format!("{file_url}?part1\n{file_url}?part2"))
        .await
        .expect("add links");
    let staged = remote.link_grabber().await.expect("staged");
    assert_eq!(staged.len(), 2);

    remote
        .update_staged_properties(
            &staged[0].package_name,
            Some(&staged[0].id),
            PropertiesUpdate {
                package_name: "RemotePkg".into(),
                download_folder: staged[0].download_folder.clone(),
                filename: Some("renamed.mp4".into()),
                passwords: vec!["pass".into()],
                auto_extract: Some(false),
            },
        )
        .await
        .expect("update staged remote");

    let ids = remote
        .confirm_links(std::slice::from_ref(&staged[0].id))
        .await
        .expect("confirm_links remote");
    assert_eq!(ids.len(), 1);
    assert_eq!(remote.link_grabber().await.expect("left").len(), 1);

    let downloads = remote.downloads().await.expect("downloads");
    assert_eq!(downloads.len(), 1);
    assert_eq!(downloads[0].package.name, "RemotePkg");
    assert_eq!(downloads[0].items[0].filename, "renamed.mp4");

    remote
        .update_download_properties(
            &downloads[0].package.id,
            Some(&downloads[0].items[0].id),
            PropertiesUpdate {
                package_name: "RemotePkg2".into(),
                download_folder: downloads[0].package.download_folder.clone(),
                filename: Some("renamed2.mp4".into()),
                passwords: vec!["pass2".into()],
                auto_extract: Some(true),
            },
        )
        .await
        .expect("update download remote");

    let downloads = remote.downloads().await.expect("downloads after");
    assert_eq!(downloads[0].package.name, "RemotePkg2");
    assert_eq!(downloads[0].package.passwords, ["pass2"]);
    assert_eq!(downloads[0].items[0].filename, "renamed2.mp4");
    assert_eq!(downloads[0].items[0].auto_extract, Some(true));

    // Confirm remaining link as a second package, then reorder over HTTP.
    let second_ids = remote.confirm_all().await.expect("confirm second");
    assert_eq!(second_ids.len(), 1);
    let pkgs: Vec<String> = remote
        .downloads()
        .await
        .expect("two pkgs")
        .into_iter()
        .map(|p| p.package.id)
        .collect();
    assert_eq!(pkgs.len(), 2);
    let reversed = vec![pkgs[1].clone(), pkgs[0].clone()];
    remote.reorder_packages(&reversed).await.expect("reorder");
    let after: Vec<String> = remote
        .downloads()
        .await
        .expect("reordered")
        .into_iter()
        .map(|p| p.package.id)
        .collect();
    assert_eq!(after, reversed);

    remote.shutdown().await;
    server.abort();
    file_server.abort();
    core.shutdown().await;
}
