use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::client::{CoreClient, CoreEvent};
use fetchdeck_core::storage::{AppConfig, DownloadStatus, QueueStore};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::broadcast;

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_core_client_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn body(len: usize, seed: u8) -> Vec<u8> {
    (0..len)
        .map(|i| seed.wrapping_add(u8::try_from(i % 251).unwrap_or(0)))
        .collect()
}

/// Serves `files` with Range support; paths starting with `/slow/` trickle 1 KiB per 10 ms.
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

async fn open_core(db: &Path, dir: &Path, plugins: Option<Arc<QuickJsHost>>) -> CoreClient {
    let store = QueueStore::open_local(db).await.expect("open store");
    let mut config = store.load_config().await.expect("config");
    config.default_download_dir = dir.display().to_string();
    store.save_config(&config, 0).await.expect("save config");
    CoreClient::new(store, plugins).await.expect("core")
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
async fn confirmed_links_download_with_concurrency_limit() {
    let files: HashMap<String, Vec<u8>> = (1..=3)
        .map(|i| (format!("/f/file{i}.bin"), body(200_000, i)))
        .collect();
    let base = file_server(files.clone()).await;
    let dir = temp_dir("queue");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    core.set_max_concurrent(1).await.expect("max");
    let mut events = core.subscribe();

    let text = (1..=3)
        .map(|i| format!("{base}/f/file{i}.bin"))
        .collect::<Vec<_>>()
        .join("\n");
    let report = core.add_links(&text).await.expect("add");
    assert_eq!(
        report.packages.iter().map(|p| p.links.len()).sum::<usize>(),
        3
    );
    assert_eq!(core.link_grabber().await.expect("staged").len(), 3);
    core.confirm_all().await.expect("confirm");
    assert_eq!(core.link_grabber().await.expect("staged").len(), 0);
    assert_eq!(
        statuses(&core).await,
        [DownloadStatus::Queued; 3],
        "nothing starts before start_all"
    );

    core.start_all().await.expect("start");
    let (mut running, mut peak, mut completed) = (0usize, 0usize, 0usize);
    while completed < 3 {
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
    assert_eq!(peak, 1, "max_concurrent_downloads = 1");
    for i in 1..=3u8 {
        let path = dir.join(format!("out/file{i}.bin"));
        assert_eq!(std::fs::read(&path).expect("downloaded"), body(200_000, i));
    }
}

#[tokio::test]
async fn pause_survives_restart_and_crash_states_recover() {
    let data = body(300_000, 7);
    let base = file_server(HashMap::from([("/slow/big.bin".to_owned(), data.clone())])).await;
    let dir = temp_dir("resume");
    let db = dir.join("q.db");
    let core = open_core(&db, &dir.join("out"), None).await;
    let mut events = core.subscribe();
    core.add_links(&format!("{base}/slow/big.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    wait_for(
        &mut events,
        |e| matches!(e, CoreEvent::ItemProgress { done, .. } if *done > 0),
    )
    .await;
    core.pause_all().await;
    wait_for(&mut events, |e| {
        matches!(
            e,
            CoreEvent::ItemState {
                status: DownloadStatus::Paused,
                ..
            }
        )
    })
    .await;
    let item = core.downloads().await.expect("downloads")[0].items[0].clone();
    assert!(item.byte_map.is_some(), "resume state saved on pause");
    core.shutdown().await;
    drop(core);

    // Interrupted extraction comes back as Completed.
    let store = QueueStore::open_local(&db).await.expect("reopen");
    store
        .update_item_status(&item.id, DownloadStatus::Extracting, None, 0)
        .await
        .expect("set extracting");
    drop(store);
    let core = open_core(&db, &dir.join("out"), None).await;
    assert_eq!(
        statuses(&core).await,
        [DownloadStatus::Completed],
        "Extracting resets to Completed"
    );
    core.shutdown().await;
    drop(core);

    // Simulate a crash mid-transfer: the item was left Running.
    let store = QueueStore::open_local(&db).await.expect("reopen");
    store
        .update_item_status(&item.id, DownloadStatus::Running, None, 0)
        .await
        .expect("set running");
    drop(store);

    let core = open_core(&db, &dir.join("out"), None).await;
    assert_eq!(
        statuses(&core).await,
        [DownloadStatus::Queued],
        "Running resets to Queued"
    );
    let mut events = core.subscribe();
    core.start_all().await.expect("restart");
    wait_for(&mut events, |e| {
        matches!(
            e,
            CoreEvent::ItemState {
                status: DownloadStatus::Completed,
                ..
            }
        )
    })
    .await;
    assert_eq!(std::fs::read(dir.join("out/big.bin")).expect("file"), data);
}

#[tokio::test]
async fn failures_are_recorded_and_remove_keeps_files() {
    let base = file_server(HashMap::from([("/f/ok.bin".to_owned(), body(1000, 1))])).await;
    let dir = temp_dir("fail");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    let mut events = core.subscribe();
    core.add_links(&format!("{base}/f/ok.bin\n{base}/f/gone.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    let (mut failed, mut completed) = (None, false);
    while failed.is_none() || !completed {
        match wait_for(&mut events, |e| matches!(e, CoreEvent::ItemState { .. })).await {
            CoreEvent::ItemState {
                status: DownloadStatus::Failed,
                error,
                ..
            } => failed = error,
            CoreEvent::ItemState {
                status: DownloadStatus::Completed,
                ..
            } => completed = true,
            _ => {}
        }
    }
    assert!(
        failed.as_deref().is_some_and(|e| e.contains("404")),
        "{failed:?}"
    );

    let snapshot = core.downloads().await.expect("downloads");
    let failed_pkg = snapshot
        .iter()
        .find(|p| p.items.iter().any(|i| i.status == DownloadStatus::Failed))
        .expect("package with the failed item");
    let package = failed_pkg.package.id.clone();
    core.start(&package).await.expect("retry");
    wait_for(&mut events, |e| {
        matches!(
            e,
            CoreEvent::ItemState {
                status: DownloadStatus::Queued,
                ..
            }
        )
    })
    .await;
    wait_for(&mut events, |e| {
        matches!(
            e,
            CoreEvent::ItemState {
                status: DownloadStatus::Failed,
                ..
            }
        )
    })
    .await;

    for p in core.downloads().await.expect("downloads") {
        core.remove(&p.package.id).await.expect("remove");
    }
    wait_for(&mut events, |e| matches!(e, CoreEvent::DownloadsChanged)).await;
    assert!(core.downloads().await.expect("downloads").is_empty());
    assert!(dir.join("out/ok.bin").exists(), "files stay on disk");
    let readded = core
        .add_links(&format!("{base}/f/ok.bin"))
        .await
        .expect("re-add");
    assert_eq!(readded.duplicates_skipped, 0);
    assert_eq!(core.link_grabber().await.expect("staged").len(), 1);
}

#[tokio::test]
async fn finished_package_auto_extracts_with_configured_password() {
    let mut zip_bytes = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut zip_bytes));
        let opts = zip::write::SimpleFileOptions::default()
            .with_aes_encryption(zip::AesMode::Aes256, "hunter2");
        for (name, data) in [("a.txt", "alpha"), ("b.txt", "bravo")] {
            zip.start_file(name, opts).expect("start");
            zip.write_all(data.as_bytes()).expect("write");
        }
        zip.finish().expect("finish");
    }
    let base = file_server(HashMap::from([("/f/pack.zip".to_owned(), zip_bytes)])).await;
    let dir = temp_dir("extract");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    let mut config: AppConfig = core.config().await;
    config.extraction.passwords = vec!["wrong".into(), "hunter2".into()];
    core.update_config(config).await.expect("config");
    let mut events = core.subscribe();
    core.add_links(&format!("{base}/f/pack.zip"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    let done = wait_for(&mut events, |e| {
        matches!(e, CoreEvent::PackageExtracted { .. })
    })
    .await;
    let CoreEvent::PackageExtracted {
        archive, result, ..
    } = done
    else {
        unreachable!()
    };
    let report = result.expect("extracted");
    assert_eq!(archive, "pack");
    assert_eq!(report.password.as_deref(), Some("hunter2"));
    assert_eq!(
        std::fs::read_to_string(dir.join("out/pack/a.txt")).expect("a"),
        "alpha"
    );
    wait_for(&mut events, |e| {
        matches!(
            e,
            CoreEvent::ItemState {
                status: DownloadStatus::Completed,
                ..
            }
        )
    })
    .await;
    assert_eq!(statuses(&core).await, [DownloadStatus::Completed]);
}

#[tokio::test]
async fn decrypter_plugin_expands_links_before_staging() {
    let page = r#"<a href="LINK1">1</a><a href="LINK2">2</a>"#;
    let mut files = HashMap::from([
        ("/f/x.bin".to_owned(), body(10, 1)),
        ("/f/y.bin".to_owned(), body(10, 2)),
    ]);
    let base = file_server(files.clone()).await;
    let html = page
        .replace("LINK1", &format!("{base}/f/x.bin"))
        .replace("LINK2", &format!("{base}/f/y.bin"));
    files.insert("/folder".to_owned(), html.into_bytes());
    // Second server for the folder page (the first one's file map is fixed at start).
    let folder_base = file_server(files).await;

    let plugin_dir = temp_dir("plugins");
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures/test-decrypter.js");
    std::fs::copy(fixture, plugin_dir.join("test-decrypter.js")).expect("copy fixture");
    let host = QuickJsHost::new(
        &plugin_dir,
        HostConfig {
            allow_private_network: true,
            ..HostConfig::default()
        },
    )
    .await;
    let dir = temp_dir("decrypt");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), Some(Arc::new(host))).await;

    core.add_links(&format!("{folder_base}/folder"))
        .await
        .expect("add");
    let mut urls: Vec<String> = core
        .link_grabber()
        .await
        .expect("staged")
        .into_iter()
        .map(|r| r.link.url)
        .collect();
    urls.sort();
    assert_eq!(urls, [format!("{base}/f/x.bin"), format!("{base}/f/y.bin")]);
}

#[tokio::test]
async fn remove_staged_drops_links_and_allows_readding() {
    let base = file_server(HashMap::from([
        ("/f/one.bin".to_owned(), body(100, 1)),
        ("/f/two.bin".to_owned(), body(100, 2)),
    ]))
    .await;
    let dir = temp_dir("unstage");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    core.add_links(&format!("{base}/f/one.bin\n{base}/f/two.bin"))
        .await
        .expect("add");
    let staged = core.link_grabber().await.expect("staged");
    let one = staged
        .iter()
        .find(|r| r.link.url.ends_with("one.bin"))
        .expect("one staged");
    core.remove_staged(&[]).await.expect("empty is a no-op");
    core.remove_staged(std::slice::from_ref(&one.id))
        .await
        .expect("remove staged");
    let left = core.link_grabber().await.expect("staged");
    assert_eq!(left.len(), 1);
    assert!(left[0].link.url.ends_with("two.bin"));

    let readded = core
        .add_links(&format!("{base}/f/one.bin"))
        .await
        .expect("re-add");
    assert_eq!(readded.duplicates_skipped, 0);
    assert_eq!(core.link_grabber().await.expect("staged").len(), 2);
}

#[tokio::test]
async fn remove_items_drops_items_then_empty_package() {
    let base = file_server(HashMap::new()).await;
    let dir = temp_dir("rmitems");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    core.add_links(&format!(
        "{base}/f/movie.part1.rar\n{base}/f/movie.part2.rar"
    ))
    .await
    .expect("add");
    core.confirm_all().await.expect("confirm");
    let snapshot = core.downloads().await.expect("downloads");
    let package = snapshot
        .iter()
        .find(|p| p.items.len() == 2)
        .expect("one package with both parts");
    let (first, second) = (package.items[0].clone(), package.items[1].clone());

    core.remove_items(std::slice::from_ref(&first.id))
        .await
        .expect("remove one");
    let snapshot = core.downloads().await.expect("downloads");
    assert_eq!(snapshot.len(), 1, "package kept while it has items");
    assert_eq!(snapshot[0].items.len(), 1);
    assert_eq!(snapshot[0].items[0].id, second.id);

    core.remove_items(&[second.id, "missing".to_owned()])
        .await
        .expect("remove last");
    assert!(core.downloads().await.expect("downloads").is_empty());
    let readded = core.add_links(&first.url).await.expect("re-add");
    assert_eq!(readded.duplicates_skipped, 0);
}

#[tokio::test]
async fn remove_finished_only_drops_completed_items() {
    let base = file_server(HashMap::from([("/f/ok.bin".to_owned(), body(1000, 1))])).await;
    let dir = temp_dir("rmfinished");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    let mut events = core.subscribe();
    core.add_links(&format!("{base}/f/ok.bin\n{base}/f/gone.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    let (mut failed, mut completed) = (false, false);
    while !failed || !completed {
        match wait_for(&mut events, |e| matches!(e, CoreEvent::ItemState { .. })).await {
            CoreEvent::ItemState {
                status: DownloadStatus::Failed,
                ..
            } => failed = true,
            CoreEvent::ItemState {
                status: DownloadStatus::Completed,
                ..
            } => completed = true,
            _ => {}
        }
    }
    core.remove_finished().await.expect("remove finished");
    assert_eq!(statuses(&core).await, [DownloadStatus::Failed]);
    assert!(dir.join("out/ok.bin").exists(), "files stay on disk");
}
