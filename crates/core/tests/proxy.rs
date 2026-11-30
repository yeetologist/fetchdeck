//! Downloads go through the configured proxy, and rule edits apply to the next download.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::client::{CoreClient, CoreEvent};
use fetchdeck_core::proxy::{ProxyRule, parse_proxy_rules};
use fetchdeck_core::storage::{DownloadStatus, QueueStore};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::broadcast;
use url::Url;

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_proxy_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn body(len: usize, seed: u8) -> Vec<u8> {
    (0..len)
        .map(|i| seed.wrapping_add(u8::try_from(i % 251).unwrap_or(0)))
        .collect()
}

/// Mock HTTP proxy: answers `HEAD` / `GET` with `data`, records every absolute-form target.
async fn proxy_server(data: Vec<u8>) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let targets = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let data = data.clone();
            let targets = Arc::clone(&targets);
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
                let target = request.split_whitespace().nth(1).unwrap_or("/").to_owned();
                if let Ok(mut seen) = targets.lock() {
                    seen.push(target.clone());
                }
                let Ok(url) = Url::parse(&target) else {
                    let _ = socket
                        .write_all(b"HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
                        .await;
                    return;
                };
                if url.path() != "/file.bin" {
                    let _ = socket
                        .write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
                        .await;
                    return;
                }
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
                let _ = socket.write_all(&data[start..=end]).await;
            });
        }
    });
    (base, seen)
}

fn rule_line(proxy: &str) -> String {
    format!("{proxy} example.invalid")
}

async fn open_core(db: &Path, dir: &Path, rules: &[ProxyRule]) -> CoreClient {
    let store = QueueStore::open_local(db).await.expect("open store");
    let mut config = store.load_config().await.expect("config");
    config.default_download_dir = dir.display().to_string();
    config.max_chunks_per_download = 1;
    config.proxies = rules.to_vec();
    store.save_config(&config, 0).await.expect("save config");
    CoreClient::new(store, None).await.expect("core")
}

async fn wait_for_status(rx: &mut broadcast::Receiver<CoreEvent>, wanted: DownloadStatus) {
    tokio::time::timeout(Duration::from_secs(30), async {
        loop {
            match rx.recv().await {
                Ok(CoreEvent::ItemState { status, .. }) if status == wanted => return,
                Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(broadcast::error::RecvError::Closed) => panic!("event stream closed"),
            }
        }
    })
    .await
    .expect("timed out waiting for status");
}

#[tokio::test]
async fn domain_rule_downloads_through_the_proxy() {
    let dir = temp_dir("routed");
    let data = body(5_000, 7);
    let (proxy, seen) = proxy_server(data.clone()).await;
    let rules = parse_proxy_rules(&rule_line(&proxy)).expect("rules");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), &rules).await;
    let mut events = core.subscribe();

    core.add_links("http://example.invalid/file.bin")
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Completed).await;

    assert_eq!(
        std::fs::read(dir.join("out/file.bin")).expect("downloaded"),
        data
    );
    let seen = seen.lock().expect("seen").clone();
    assert!(
        seen.iter()
            .all(|target| target == "http://example.invalid/file.bin"),
        "{seen:?}"
    );
    assert!(!seen.is_empty(), "the proxy saw no request");
    core.shutdown().await;
}

#[tokio::test]
async fn without_rules_the_same_download_goes_direct_and_fails() {
    let dir = temp_dir("direct");
    let (_proxy, seen) = proxy_server(body(5_000, 8)).await;
    let core = open_core(&dir.join("q.db"), &dir.join("out"), &[]).await;
    let mut events = core.subscribe();

    core.add_links("http://example.invalid/file.bin")
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Failed).await;

    assert!(seen.lock().expect("seen").is_empty(), "proxy was used");
    assert!(!dir.join("out/file.bin").exists());
    core.shutdown().await;
}

#[tokio::test]
async fn updating_the_rules_applies_to_the_next_download() {
    let dir = temp_dir("update");
    let data = body(3_000, 9);
    let (proxy, seen) = proxy_server(data.clone()).await;
    let core = open_core(&dir.join("q.db"), &dir.join("out"), &[]).await;
    let mut events = core.subscribe();

    core.add_links("http://example.invalid/file.bin")
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    let mut config = core.config().await;
    config.proxies = parse_proxy_rules(&rule_line(&proxy)).expect("rules");
    core.update_config(config).await.expect("update config");
    core.start_all().await.expect("start");
    wait_for_status(&mut events, DownloadStatus::Completed).await;

    assert_eq!(
        std::fs::read(dir.join("out/file.bin")).expect("downloaded"),
        data
    );
    assert!(!seen.lock().expect("seen").is_empty(), "proxy was skipped");
    core.shutdown().await;
}
