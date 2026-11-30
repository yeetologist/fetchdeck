//! A `parallel=1` hoster rule keeps two downloads of the same host from running together.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::client::{CoreClient, CoreEvent};
use fetchdeck_core::hosterrules::{HosterRule, parse_hoster_rules};
use fetchdeck_core::storage::{DownloadStatus, QueueStore};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::broadcast;

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_hoster_rules_{tag}_{nanos}"));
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

async fn open_core(db: &Path, dir: &Path, rules: &[HosterRule], max_chunks: usize) -> CoreClient {
    let store = QueueStore::open_local(db).await.expect("open store");
    let mut config = store.load_config().await.expect("config");
    config.default_download_dir = dir.display().to_string();
    config.hoster_rules = rules.to_vec();
    config.max_chunks_per_download = max_chunks;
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

async fn statuses(core: &CoreClient) -> Vec<DownloadStatus> {
    core.downloads()
        .await
        .expect("downloads")
        .into_iter()
        .flat_map(|p| p.items)
        .map(|i| i.status)
        .collect()
}

#[tokio::test]
async fn parallel_rule_serialises_downloads_of_one_host() {
    let files: HashMap<String, Vec<u8>> = (1..=2)
        .map(|i| (format!("/slow/file{i}.bin"), body(20_000, i)))
        .collect();
    let base = file_server(files.clone()).await;
    let dir = temp_dir("parallel");
    // The global limit allows three downloads; the rule is what serialises them.
    let rules = parse_hoster_rules("127.0.0.1 parallel=1").expect("rules");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), &rules, 1).await;
    assert!(
        core.config().await.max_concurrent_downloads > 1,
        "the global limit must not be what serialises the downloads"
    );
    let mut events = core.subscribe();

    core.add_links(&format!("{base}/slow/file1.bin\n{base}/slow/file2.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    let (mut running, mut peak, mut completed) = (0usize, 0usize, 0usize);
    while completed < 2 {
        if let CoreEvent::ItemState { status, .. } =
            wait_for(&mut events, |e| matches!(e, CoreEvent::ItemState { .. })).await
        {
            match status {
                DownloadStatus::Running => running += 1,
                DownloadStatus::Completed => {
                    running -= 1;
                    completed += 1;
                }
                other => panic!("unexpected status {other:?}"),
            }
            peak = peak.max(running);
        }
    }
    assert_eq!(peak, 1, "parallel=1 for 127.0.0.1");
    assert_eq!(statuses(&core).await, [DownloadStatus::Completed; 2]);
    for i in 1..=2u8 {
        let path = dir.join(format!("out/file{i}.bin"));
        assert_eq!(std::fs::read(&path).expect("downloaded"), body(20_000, i));
    }
    core.shutdown().await;
}
