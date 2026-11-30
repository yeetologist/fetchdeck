//! Keep-awake while downloading and "shut down when done" (ADR-032), with no OS side effects.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::client::{CoreClient, CoreEvent};
use fetchdeck_core::storage::{DownloadStatus, QueueStore};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::broadcast;

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_power_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn body(len: usize, seed: u8) -> Vec<u8> {
    (0..len)
        .map(|i| seed.wrapping_add(u8::try_from(i % 251).unwrap_or(0)))
        .collect()
}

/// Serves `files` with Range support; `/slow/...` trickles 1 KiB per 10 ms.
async fn file_server(files: HashMap<String, Vec<u8>>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let files = Arc::new(files);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let files = Arc::clone(&files);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let mut filled = 0;
                while !buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") && filled < buf.len() {
                    match socket.read(&mut buf[filled..]).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => filled += n,
                    }
                }
                let request = String::from_utf8_lossy(&buf[..filled]).into_owned();
                let head = request.starts_with("HEAD ");
                let path = request.split_whitespace().nth(1).unwrap_or("/").to_owned();
                let Some(data) = files.get(&path) else {
                    let _ = socket
                        .write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
                        .await;
                    return;
                };
                let range = request.lines().find_map(|l| {
                    let (k, v) = l.split_once(':')?;
                    if !k.eq_ignore_ascii_case("range") {
                        return None;
                    }
                    let (a, b) = v.trim().strip_prefix("bytes=")?.split_once('-')?;
                    let start: usize = a.parse().ok()?;
                    let end: usize = b.parse().unwrap_or(data.len() - 1).min(data.len() - 1);
                    Some((start, end))
                });
                let (status, start, end) = match range {
                    Some((s, e)) => ("206 Partial Content", s, e),
                    None => ("200 OK", 0, data.len() - 1),
                };
                let content_range = if range.is_some() {
                    format!("content-range: bytes {start}-{end}/{}\r\n", data.len())
                } else {
                    String::new()
                };
                let header = format!(
                    "HTTP/1.1 {status}\r\naccept-ranges: bytes\r\ncontent-type: application/octet-stream\r\ncontent-length: {}\r\nconnection: close\r\n{content_range}\r\n",
                    end + 1 - start
                );
                if socket.write_all(header.as_bytes()).await.is_err() || head {
                    return;
                }
                let slice = &data[start..=end];
                if path.starts_with("/slow/") {
                    for piece in slice.chunks(1024) {
                        if socket.write_all(piece).await.is_err() {
                            return;
                        }
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                } else {
                    let _ = socket.write_all(slice).await;
                }
            });
        }
    });
    base
}

/// Opens a core with one chunk and its own output folder so range timing stays predictable.
async fn open_core(db: &Path, dir: &Path, keep_awake: bool) -> CoreClient {
    let store = QueueStore::open_local(db).await.expect("open store");
    let mut config = store.load_config().await.expect("config");
    config.default_download_dir = dir.display().to_string();
    config.max_chunks_per_download = 1;
    config.keep_awake_while_downloading = keep_awake;
    store.save_config(&config, 0).await.expect("save config");
    CoreClient::new(store, None).await.expect("core")
}

async fn wait_for(
    rx: &mut broadcast::Receiver<CoreEvent>,
    mut pred: impl FnMut(&CoreEvent) -> bool,
) -> CoreEvent {
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            match rx.recv().await {
                Ok(event) if pred(&event) => return event,
                Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(broadcast::error::RecvError::Closed) => panic!("event stream closed"),
            }
        }
    })
    .await
    .expect("timed out waiting for event")
}

async fn wait_for_status(
    rx: &mut broadcast::Receiver<CoreEvent>,
    want: DownloadStatus,
    times: usize,
) {
    for _ in 0..times {
        wait_for(
            rx,
            |e| matches!(e, CoreEvent::ItemState { status, .. } if *status == want),
        )
        .await;
    }
}

/// The injected shutdown action, counting how often it ran instead of touching the machine.
fn recorder() -> (Arc<AtomicUsize>, Arc<dyn Fn() + Send + Sync>) {
    let runs = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&runs);
    let action: Arc<dyn Fn() + Send + Sync> = Arc::new(move || {
        counter.fetch_add(1, Ordering::SeqCst);
    });
    (runs, action)
}

async fn wait_for_runs(runs: &AtomicUsize, want: usize, timeout: Duration) -> usize {
    let _ = tokio::time::timeout(timeout, async {
        while runs.load(Ordering::SeqCst) < want {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await;
    runs.load(Ordering::SeqCst)
}

/// Polls `pred` for up to `timeout`; returns whether it became true.
async fn eventually(mut pred: impl FnMut() -> bool, timeout: Duration) -> bool {
    tokio::time::timeout(timeout, async {
        while !pred() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .is_ok()
}

#[tokio::test]
async fn armed_shutdown_fires_once_when_the_last_download_finishes() {
    let files: HashMap<String, Vec<u8>> = (1..=2)
        .map(|i| (format!("/file{i}.bin"), body(20_000, i)))
        .collect();
    let base = file_server(files).await;
    let dir = temp_dir("armed");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), true).await;
    let (runs, action) = recorder();
    core.set_shutdown_action(action);
    let mut events = core.subscribe();

    core.set_shutdown_when_done(true);
    assert!(core.shutdown_when_done());

    core.add_links(&format!("{base}/file1.bin\n{base}/file2.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Running, 2).await;
    wait_for_status(&mut events, DownloadStatus::Completed, 2).await;

    assert_eq!(
        wait_for_runs(&runs, 1, Duration::from_secs(20)).await,
        1,
        "the shutdown action runs exactly once"
    );
    assert!(
        !core.shutdown_when_done(),
        "an armed shutdown disarms itself"
    );
    core.shutdown().await;
}

#[tokio::test]
async fn unarmed_shutdown_never_runs() {
    let files: HashMap<String, Vec<u8>> = (1..=2)
        .map(|i| (format!("/file{i}.bin"), body(20_000, i)))
        .collect();
    let base = file_server(files).await;
    let dir = temp_dir("unarmed");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), true).await;
    let (runs, action) = recorder();
    core.set_shutdown_action(action);
    let mut events = core.subscribe();

    core.add_links(&format!("{base}/file1.bin\n{base}/file2.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Completed, 2).await;

    assert_eq!(
        wait_for_runs(&runs, 1, Duration::from_millis(500)).await,
        0,
        "nothing was armed, so nothing shuts down"
    );
    core.shutdown().await;
}

/// The deterministic idle case is a second *active* transfer: an item paused mid-transfer only
/// leaves `active` when its own task ends, so a pause and a finish would race. The same
/// `active > 0` guard covers both.
#[tokio::test]
async fn armed_shutdown_waits_for_the_last_active_transfer() {
    let files: HashMap<String, Vec<u8>> = HashMap::from([
        ("/file1.bin".to_owned(), body(1_000, 1)),
        ("/slow/file2.bin".to_owned(), body(200_000, 2)),
    ]);
    let base = file_server(files).await;
    let dir = temp_dir("active");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), true).await;
    let (runs, action) = recorder();
    core.set_shutdown_action(action);
    let mut events = core.subscribe();

    core.set_shutdown_when_done(true);
    core.add_links(&format!("{base}/file1.bin\n{base}/slow/file2.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Running, 2).await;
    wait_for_status(&mut events, DownloadStatus::Completed, 1).await;

    assert_eq!(
        wait_for_runs(&runs, 1, Duration::from_millis(500)).await,
        0,
        "the second transfer is still running"
    );
    assert!(
        core.shutdown_when_done(),
        "the arm survives a partial queue"
    );
    core.shutdown().await;
}

#[tokio::test]
async fn pausing_everything_never_triggers_an_armed_shutdown() {
    let files = HashMap::from([("/slow/file1.bin".to_owned(), body(200_000, 1))]);
    let base = file_server(files).await;
    let dir = temp_dir("paused");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), true).await;
    let (runs, action) = recorder();
    core.set_shutdown_action(action);
    let mut events = core.subscribe();

    core.set_shutdown_when_done(true);
    core.add_links(&format!("{base}/slow/file1.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Running, 1).await;
    core.pause_all().await;
    wait_for_status(&mut events, DownloadStatus::Paused, 1).await;

    assert_eq!(
        wait_for_runs(&runs, 1, Duration::from_millis(500)).await,
        0,
        "a paused queue is not a finished queue"
    );
    assert!(core.shutdown_when_done(), "the arm survives a pause");
    core.shutdown().await;
}

#[tokio::test]
async fn keep_awake_follows_the_transfers_and_the_setting() {
    let files: HashMap<String, Vec<u8>> = HashMap::from([
        ("/slow/file1.bin".to_owned(), body(40_000, 3)),
        ("/slow/file2.bin".to_owned(), body(40_000, 5)),
    ]);
    let base = file_server(files).await;
    let dir = temp_dir("keepawake");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), true).await;
    // One concurrent download makes the second item leave `schedule` through its early return.
    core.set_max_concurrent(1).await.expect("max concurrent");
    let mut events = core.subscribe();
    assert!(!core.keeping_awake(), "an idle core keeps nothing awake");

    core.add_links(&format!("{base}/slow/file1.bin\n{base}/slow/file2.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Running, 1).await;
    assert!(
        core.keeping_awake(),
        "a running transfer keeps the machine awake"
    );

    wait_for_status(&mut events, DownloadStatus::Completed, 2).await;
    assert!(
        eventually(|| !core.keeping_awake(), Duration::from_secs(10)).await,
        "a finished queue stops keeping the machine awake"
    );
    core.shutdown().await;
}

#[tokio::test]
async fn keep_awake_never_lifts_when_the_setting_is_off() {
    let files: HashMap<String, Vec<u8>> =
        HashMap::from([("/slow/file.bin".to_owned(), body(40_000, 4))]);
    let base = file_server(files).await;
    let dir = temp_dir("keepawake_off");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), false).await;
    let mut events = core.subscribe();

    core.add_links(&format!("{base}/slow/file.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Running, 1).await;
    assert!(
        !core.keeping_awake(),
        "the setting switches keep-awake off even mid-transfer"
    );
    wait_for_status(&mut events, DownloadStatus::Completed, 1).await;
    core.shutdown().await;
}
