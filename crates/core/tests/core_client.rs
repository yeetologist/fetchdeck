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
                let kind = if path.starts_with("/page/") {
                    "text/html"
                } else {
                    "application/octet-stream"
                };
                let header = format!(
                    "HTTP/1.1 {status}\r\naccept-ranges: bytes\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n{content_range}\r\n",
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
async fn unhandled_web_page_fails_instead_of_saving_the_page() {
    let base = file_server(HashMap::from([(
        "/page/watch".to_owned(),
        b"<html>video page</html>".to_vec(),
    )]))
    .await;
    let dir = temp_dir("webpage");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    let mut events = core.subscribe();
    core.add_links(&format!("{base}/page/watch"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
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
    let saved = std::fs::read_dir(dir.join("out")).map_or(0, Iterator::count);
    assert_eq!(saved, 0, "the page itself must not be saved");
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
        core.remove(&p.package.id, false).await.expect("remove");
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
async fn remove_with_files_deletes_only_when_asked() {
    let base = file_server(HashMap::from([
        ("/f/keep.bin".to_owned(), body(500, 2)),
        ("/f/drop.bin".to_owned(), body(500, 3)),
    ]))
    .await;
    let dir = temp_dir("rmfiles");
    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut events = core.subscribe();
    core.add_links(&format!("{base}/f/keep.bin\n{base}/f/drop.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    for _ in 0..2 {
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
    }
    let items: Vec<_> = core
        .downloads()
        .await
        .expect("downloads")
        .into_iter()
        .flat_map(|p| p.items)
        .collect();
    let id_of = |name: &str| {
        items
            .iter()
            .find(|i| i.filename == name)
            .map(|i| i.id.clone())
            .expect("item")
    };
    std::fs::write(out.join("drop.bin.part"), b"stale").expect("stale part");

    core.remove_items(&[id_of("keep.bin")], false)
        .await
        .expect("remove from list");
    assert!(out.join("keep.bin").exists(), "list-only keeps the file");

    core.remove_items(&[id_of("drop.bin")], true)
        .await
        .expect("remove with files");
    assert!(!out.join("drop.bin").exists());
    assert!(!out.join("drop.bin.part").exists());
    assert!(out.exists(), "the default download folder is never removed");
    assert!(core.downloads().await.expect("downloads").is_empty());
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

    core.remove_items(std::slice::from_ref(&first.id), false)
        .await
        .expect("remove one");
    let snapshot = core.downloads().await.expect("downloads");
    assert_eq!(snapshot.len(), 1, "package kept while it has items");
    assert_eq!(snapshot[0].items.len(), 1);
    assert_eq!(snapshot[0].items[0].id, second.id);

    core.remove_items(&[second.id, "missing".to_owned()], false)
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

#[tokio::test]
async fn update_staged_and_download_properties_and_confirm_links() {
    use fetchdeck_core::client::PropertiesUpdate;
    use fetchdeck_core::linkgrabber::naming::FileType;

    let base = file_server(HashMap::from([
        ("/f/clip.part1.rar".to_owned(), body(100, 1)),
        ("/f/clip.part2.rar".to_owned(), body(100, 2)),
    ]))
    .await;
    let dir = temp_dir("props");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    core.add_links(&format!("{base}/f/clip.part1.rar\n{base}/f/clip.part2.rar"))
        .await
        .expect("add");
    let staged = core.link_grabber().await.expect("staged");
    assert_eq!(staged.len(), 2);
    let pkg_name = staged[0].package_name.clone();
    let first_id = staged[0].id.clone();
    let second_id = staged[1].id.clone();

    let bad = core
        .update_staged_properties(
            &pkg_name,
            Some(&first_id),
            PropertiesUpdate {
                package_name: "Renamed".into(),
                download_folder: dir.join("custom").display().to_string(),
                filename: Some("../evil.mp4".into()),
                passwords: vec![],
                auto_extract: None,
            },
        )
        .await;
    assert!(bad.is_err());

    let custom_folder = dir.join("custom").display().to_string();
    core.update_staged_properties(
        &pkg_name,
        Some(&first_id),
        PropertiesUpdate {
            package_name: "Renamed".into(),
            download_folder: custom_folder.clone(),
            filename: Some("video.mp4".into()),
            passwords: vec!["s3cr3t".into()],
            auto_extract: Some(false),
        },
    )
    .await
    .expect("update staged");

    let updated = core.link_grabber().await.expect("staged after update");
    assert!(updated.iter().all(|r| r.package_name == "Renamed"));
    assert!(updated.iter().all(|r| r.link.passwords == ["s3cr3t"]));
    let first = updated.iter().find(|r| r.id == first_id).expect("first");
    assert_eq!(first.download_folder, custom_folder);
    assert_eq!(first.link.filename, "video.mp4");
    assert_eq!(first.link.file_type, FileType::Video);
    assert_eq!(first.link.auto_extract, Some(false));
    let second = updated.iter().find(|r| r.id == second_id).expect("second");
    assert_eq!(second.link.auto_extract, None);
    assert_ne!(
        second.download_folder, custom_folder,
        "folder edit stays on that link"
    );

    let pkg_ids = core
        .confirm_links(std::slice::from_ref(&first_id))
        .await
        .expect("confirm_links");
    assert_eq!(pkg_ids.len(), 1);
    let remaining = core.link_grabber().await.expect("remaining");
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, second_id);

    let dl = core.downloads().await.expect("downloads");
    assert_eq!(dl.len(), 1);
    let dl_pkg_id = dl[0].package.id.clone();
    let dl_item_id = dl[0].items[0].id.clone();
    let new_folder = dir.join("final").display().to_string();
    core.update_download_properties(
        &dl_pkg_id,
        Some(&dl_item_id),
        PropertiesUpdate {
            package_name: "FinalPkg".into(),
            download_folder: new_folder.clone(),
            filename: Some("final.mp4".into()),
            passwords: vec!["pw2".into()],
            auto_extract: Some(true),
        },
    )
    .await
    .expect("update download props");

    let dl = core.downloads().await.expect("downloads after update");
    assert_eq!(dl[0].package.name, "FinalPkg");
    assert_eq!(
        dl[0].items[0].download_folder.as_deref(),
        Some(new_folder.as_str())
    );
    assert_eq!(dl[0].items[0].effective_folder(&dl[0].package), new_folder);
    assert_eq!(dl[0].package.passwords, ["pw2"]);
    assert_eq!(dl[0].items[0].filename, "final.mp4");
    assert_eq!(dl[0].items[0].auto_extract, Some(true));
}

#[tokio::test]
async fn item_auto_extract_override_suppresses_or_forces_extraction() {
    use fetchdeck_core::client::PropertiesUpdate;
    use std::io::Write;

    let mut buf = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        zip.start_file::<_, ()>("hello.txt", zip::write::SimpleFileOptions::default())
            .expect("zip entry");
        zip.write_all(b"hi").expect("write");
        zip.finish().expect("finish zip");
    }
    let base = file_server(HashMap::from([
        ("/f/a.zip".to_owned(), buf.clone()),
        ("/f/b.zip".to_owned(), buf),
    ]))
    .await;
    let dir = temp_dir("autoextract");
    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut events = core.subscribe();

    core.add_links(&format!("{base}/f/a.zip"))
        .await
        .expect("add a");
    core.confirm_all().await.expect("confirm a");
    let dl = core.downloads().await.expect("dl a");
    core.update_download_properties(
        &dl[0].package.id,
        None,
        PropertiesUpdate {
            package_name: dl[0].package.name.clone(),
            download_folder: dl[0].package.download_folder.clone(),
            filename: None,
            passwords: vec![],
            auto_extract: Some(false),
        },
    )
    .await
    .expect("disable extract");
    core.start_all().await.expect("start a");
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
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert!(!out.join("hello.txt").exists());
    assert!(!out.join("a/hello.txt").exists());

    let mut cfg = core.config().await;
    cfg.extraction.auto_extract_enabled = false;
    core.update_config(cfg).await.expect("disable global");
    core.add_links(&format!("{base}/f/b.zip"))
        .await
        .expect("add b");
    core.confirm_all().await.expect("confirm b");
    let dl = core.downloads().await.expect("dl b");
    let pkg_b = dl
        .iter()
        .find(|p| p.items.iter().any(|i| i.filename == "b.zip"))
        .expect("pkg b");
    core.update_download_properties(
        &pkg_b.package.id,
        None,
        PropertiesUpdate {
            package_name: pkg_b.package.name.clone(),
            download_folder: pkg_b.package.download_folder.clone(),
            filename: None,
            passwords: vec![],
            auto_extract: Some(true),
        },
    )
    .await
    .expect("force extract");
    core.start_all().await.expect("start b");
    wait_for(&mut events, |e| {
        matches!(e, CoreEvent::PackageExtracted { result: Ok(_), .. })
    })
    .await;
    assert!(out.join("hello.txt").exists() || out.join("b/hello.txt").exists());
}

#[tokio::test]
async fn reorder_packages_persists_sort_order() {
    let base = file_server(HashMap::from([
        ("/f/one.bin".to_owned(), body(32, 1)),
        ("/f/two.bin".to_owned(), body(32, 2)),
        ("/f/three.bin".to_owned(), body(32, 3)),
    ]))
    .await;
    let dir = temp_dir("reorder");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), None).await;
    let mut cfg = core.config().await;
    cfg.various_package_enabled = false;
    core.update_config(cfg).await.expect("disable various");
    core.add_links(&format!(
        "{base}/f/one.bin\n{base}/f/two.bin\n{base}/f/three.bin"
    ))
    .await
    .expect("add");
    core.confirm_all().await.expect("confirm");
    let before: Vec<String> = core
        .downloads()
        .await
        .expect("downloads")
        .into_iter()
        .map(|p| p.package.id)
        .collect();
    assert_eq!(before.len(), 3);

    let desired = vec![before[2].clone(), before[0].clone(), before[1].clone()];
    core.reorder_packages(&desired).await.expect("reorder");
    let after: Vec<String> = core
        .downloads()
        .await
        .expect("downloads after")
        .into_iter()
        .map(|p| p.package.id)
        .collect();
    assert_eq!(after, desired);
}

#[tokio::test]
async fn subfolder_by_package_keeps_template_in_grabber_and_expands_on_confirm() {
    use fetchdeck_core::client::PropertiesUpdate;
    use fetchdeck_core::linkgrabber::rules::{PACKAGE_NAME_VAR, resolve_download_folder};

    assert_eq!(
        resolve_download_folder("/dl/<fd:packagename>", "My:Bad/Pkg"),
        "/dl/My_Bad_Pkg"
    );
    assert_eq!(
        resolve_download_folder("/dl/<packagename>", "Clean"),
        "/dl/Clean"
    );
    assert_eq!(resolve_download_folder("/dl/fixed", "Clean"), "/dl/fixed");

    let base = file_server(HashMap::from([("/f/clip.mp4".to_owned(), body(32, 1))])).await;
    let dir = temp_dir("subfolder");
    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut cfg = core.config().await;
    cfg.subfolder_by_package = true;
    cfg.various_package_enabled = false;
    core.update_config(cfg).await.expect("enable subfolder");

    core.add_links(&format!("{base}/f/clip.mp4"))
        .await
        .expect("add");
    let staged = core.link_grabber().await.expect("staged");
    assert_eq!(staged.len(), 1);
    assert!(staged[0].download_folder.contains(PACKAGE_NAME_VAR));

    core.update_staged_properties(
        &staged[0].package_name,
        None,
        PropertiesUpdate {
            package_name: "RenamedAlbum".into(),
            download_folder: staged[0].download_folder.clone(),
            filename: None,
            passwords: vec![],
            auto_extract: None,
        },
    )
    .await
    .expect("rename staged");
    core.confirm_all().await.expect("confirm");

    let dl = core.downloads().await.expect("downloads");
    assert_eq!(
        dl[0].package.download_folder,
        out.join("RenamedAlbum").display().to_string()
    );

    core.update_download_properties(
        &dl[0].package.id,
        None,
        PropertiesUpdate {
            package_name: "FinalAlbum".into(),
            download_folder: out.join(PACKAGE_NAME_VAR).display().to_string(),
            filename: None,
            passwords: vec![],
            auto_extract: None,
        },
    )
    .await
    .expect("update dl");
    let dl = core.downloads().await.expect("downloads after");
    assert_eq!(
        dl[0].package.download_folder,
        out.join("FinalAlbum").display().to_string()
    );
}

#[tokio::test]
async fn subfolder_toggle_retargets_staged_default_folders() {
    use fetchdeck_core::client::PropertiesUpdate;
    use fetchdeck_core::linkgrabber::rules::PACKAGE_NAME_VAR;

    let base = file_server(HashMap::from([
        ("/f/clip.part1.rar".to_owned(), body(32, 1)),
        ("/f/clip.part2.rar".to_owned(), body(32, 2)),
        ("/f/other.mp4".to_owned(), body(32, 3)),
    ]))
    .await;
    let dir = temp_dir("subfolder-retarget");
    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    core.add_links(&format!(
        "{base}/f/clip.part1.rar\n{base}/f/clip.part2.rar\n{base}/f/other.mp4"
    ))
    .await
    .expect("add");
    let update = |name: &str, folder: &str, filename: Option<&str>| PropertiesUpdate {
        package_name: name.to_owned(),
        download_folder: folder.to_owned(),
        filename: filename.map(str::to_owned),
        passwords: vec![],
        auto_extract: None,
    };
    let staged = core.link_grabber().await.expect("staged");
    let other = staged
        .iter()
        .find(|r| r.link.filename == "other.mp4")
        .expect("other");
    core.update_staged_properties(
        &other.package_name,
        None,
        update(&other.package_name, "/custom", None),
    )
    .await
    .expect("custom folder");
    let folder_of = |records: &[fetchdeck_core::storage::StagedLinkRecord], file: &str| {
        records
            .iter()
            .find(|r| r.link.filename == file)
            .map(|r| r.download_folder.clone())
            .expect("record")
    };

    let mut cfg = core.config().await;
    cfg.subfolder_by_package = true;
    core.update_config(cfg.clone()).await.expect("enable");
    let staged = core.link_grabber().await.expect("staged on");
    let templated = out.join(PACKAGE_NAME_VAR).display().to_string();
    assert_eq!(folder_of(&staged, "clip.part1.rar"), templated);
    assert_eq!(folder_of(&staged, "clip.part2.rar"), templated);
    assert_eq!(folder_of(&staged, "other.mp4"), "/custom");

    cfg.subfolder_by_package = false;
    core.update_config(cfg).await.expect("disable");
    let staged = core.link_grabber().await.expect("staged off");
    let plain = out.display().to_string();
    assert_eq!(folder_of(&staged, "clip.part1.rar"), plain);
    assert_eq!(folder_of(&staged, "other.mp4"), "/custom");
}

#[tokio::test]
async fn various_and_offline_packages_promote_across_ingests_and_restarts() {
    use fetchdeck_core::linkgrabber::rules::PACKAGE_NAME_VAR;
    use fetchdeck_core::linkgrabber::{OFFLINE_PACKAGE_NAME, VARIOUS_PACKAGE_NAME};

    let base = file_server(HashMap::from([
        ("/f/movie.part1.rar".to_owned(), body(32, 1)),
        ("/f/movie.part2.rar".to_owned(), body(32, 2)),
        ("/f/solo.mp4".to_owned(), body(32, 3)),
    ]))
    .await;
    let dir = temp_dir("various-promote");
    let db = dir.join("q.db");
    let out = dir.join("out");
    let out_str = out.display().to_string();

    {
        let core = open_core(&db, &out, None).await;
        let mut cfg = core.config().await;
        cfg.subfolder_by_package = true;
        core.update_config(cfg).await.expect("enable subfolder");

        for file in ["movie.part1.rar", "movie.part3.rar", "solo.mp4"] {
            core.add_links(&format!("{base}/f/{file}"))
                .await
                .expect("add");
        }
        let staged = core.link_grabber().await.expect("staged before restart");
        assert_eq!(staged.len(), 3);
        assert!(staged.iter().all(|r| r.download_folder == out_str));
        let count = |pkg: &str| staged.iter().filter(|r| r.package_name == pkg).count();
        assert_eq!(count(VARIOUS_PACKAGE_NAME), 2);
        assert_eq!(count(OFFLINE_PACKAGE_NAME), 1);
    }

    let core = open_core(&db, &out, None).await;
    let report = core
        .add_links(&format!("{base}/f/movie.part2.rar"))
        .await
        .expect("add part2");
    assert_eq!(report.packages.len(), 1);
    assert_eq!(report.packages[0].name, "movie");

    core.add_links(&format!("{base}/f/movie.part4.rar"))
        .await
        .expect("add offline part4");

    let staged = core.link_grabber().await.expect("staged after promote");
    let by_pkg = |pkg: &str| {
        staged
            .iter()
            .filter(|r| r.package_name == pkg)
            .collect::<Vec<_>>()
    };
    let movie = by_pkg("movie");
    assert_eq!(movie.len(), 4);
    assert!(
        movie
            .iter()
            .all(|r| r.download_folder.contains(PACKAGE_NAME_VAR))
    );
    let various = by_pkg(VARIOUS_PACKAGE_NAME);
    assert_eq!(various.len(), 1);
    assert_eq!(various[0].link.filename, "solo.mp4");
    assert_eq!(various[0].download_folder, out_str);
    assert!(
        staged
            .iter()
            .all(|r| r.package_name != OFFLINE_PACKAGE_NAME)
    );

    let new_out = dir.join("out2");
    let new_out_str = new_out.display().to_string();
    let mut cfg = core.config().await;
    cfg.default_download_dir.clone_from(&new_out_str);
    core.update_config(cfg).await.expect("retarget dir");
    let staged = core.link_grabber().await.expect("staged after retarget");
    assert_eq!(
        staged
            .iter()
            .find(|r| r.package_name == VARIOUS_PACKAGE_NAME)
            .expect("various")
            .download_folder,
        new_out_str
    );
    assert_eq!(
        staged
            .iter()
            .find(|r| r.package_name == "movie")
            .expect("movie")
            .download_folder,
        new_out.join(PACKAGE_NAME_VAR).display().to_string()
    );

    core.confirm(&[VARIOUS_PACKAGE_NAME.to_owned()])
        .await
        .expect("confirm various");
    let dl = core.downloads().await.expect("downloads");
    assert_eq!(dl.len(), 1);
    assert_eq!(dl[0].package.name, VARIOUS_PACKAGE_NAME);
    assert_eq!(dl[0].package.download_folder, new_out_str);
}

#[tokio::test]
async fn crawler_status_emits_progress_and_cancel_preserves_partial_links() {
    use fetchdeck_core::linkgrabber::Availability;
    use fetchdeck_core::linkgrabber::service::CrawlPhase;

    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let (stall_seen_tx, mut stall_seen_rx) = tokio::sync::mpsc::channel::<()>(4);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let stall_seen_tx = stall_seen_tx.clone();
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("/");
                if path == "/fast.bin" {
                    let _ = socket
                        .write_all(
                            b"HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-length: 4\r\nconnection: close\r\n\r\nDATA",
                        )
                        .await;
                } else {
                    let _ = stall_seen_tx.send(()).await;
                    tokio::time::sleep(Duration::from_secs(30)).await;
                }
            });
        }
    });

    let dir = temp_dir("crawler_status");
    let store = QueueStore::open_local(&dir.join("q.db"))
        .await
        .expect("open");
    let core = CoreClient::new(store, None).await.expect("core");
    let mut events = core.subscribe();

    core.add_links(&format!("{base}/fast.bin"))
        .await
        .expect("add fast");
    let mut phases = Vec::new();
    let mut saw_idle = false;
    while let Ok(ev) = events.try_recv() {
        if let CoreEvent::CrawlerStatus(status) = ev {
            if let Some(phase) = status.phase {
                phases.push(phase);
            } else if !status.active && status.queued == 0 {
                saw_idle = true;
            }
        }
    }
    assert!(phases.contains(&CrawlPhase::Expanding), "{phases:?}");
    assert!(phases.contains(&CrawlPhase::Checking), "{phases:?}");
    assert!(saw_idle);
    assert!(!core.crawler_status().await.expect("status").is_busy());

    let c1 = core.clone();
    let url_stall = format!("{base}/stall.bin");
    let h1 = tokio::spawn(async move { c1.add_links(&url_stall).await });
    tokio::time::timeout(Duration::from_secs(5), stall_seen_rx.recv())
        .await
        .expect("stall request reached server");

    let c2 = core.clone();
    let url_queued = format!("{base}/queued.bin");
    let h2 = tokio::spawn(async move { c2.add_links(&url_queued).await });
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let st = core.crawler_status().await.expect("status");
            if st.active && st.queued == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("second crawl queued");

    core.cancel_crawl().await.expect("cancel");
    let r1 = h1.await.expect("join1").expect("res1");
    let r2 = h2.await.expect("join2").expect("res2");

    assert_eq!(r1.packages.len(), 1);
    assert_eq!(r1.packages[0].links[0].availability, Availability::Unknown);
    assert_eq!(r2.packages.len(), 0);
    assert!(!core.crawler_status().await.expect("idle status").is_busy());
}

#[tokio::test]
async fn streaming_crawl_stages_mid_crawl_and_first_stop_finishes_online_checks() {
    use fetchdeck_core::linkgrabber::Availability;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let addr = listener.local_addr().expect("addr");
    let base = format!("http://{addr}");
    let (slow_seen_tx, mut slow_seen_rx) = tokio::sync::mpsc::channel::<()>(2);

    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let slow_seen_tx = slow_seen_tx.clone();
            tokio::spawn(async move {
                let mut buf = [0u8; 1024];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("/");
                if path == "/fast.bin" || path == "/dropme.bin" {
                    let _ = socket
                        .write_all(
                            b"HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-length: 12\r\nconnection: close\r\n\r\n0123456789ab",
                        )
                        .await;
                } else {
                    let _ = slow_seen_tx.send(()).await;
                    tokio::time::sleep(Duration::from_secs(30)).await;
                }
            });
        }
    });

    let dir = temp_dir("streaming_crawl");
    let store = QueueStore::open_local(&dir.join("q.db"))
        .await
        .expect("open");
    let core = CoreClient::new(store, None).await.expect("core");

    let c1 = core.clone();
    let text = format!("{base}/fast.bin\n{base}/dropme.bin\n{base}/slow-page");
    let handle = tokio::spawn(async move { c1.add_links(&text).await });

    tokio::time::timeout(Duration::from_secs(5), slow_seen_rx.recv())
        .await
        .expect("slow page reached server");
    let staged_mid = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let items = core.link_grabber().await.expect("staged");
            if items.len() == 2 {
                break items;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .expect("fast links streamed while crawl still active");

    assert!(core.crawler_status().await.expect("status").is_busy());
    assert!(
        staged_mid
            .iter()
            .all(|r| r.link.availability == Availability::Unknown)
    );

    let drop_id = staged_mid
        .iter()
        .find(|r| r.link.url.ends_with("/dropme.bin"))
        .expect("dropme staged")
        .id
        .clone();
    tokio::time::timeout(Duration::from_secs(2), core.remove_staged(&[drop_id]))
        .await
        .expect("remove_staged did not block on active crawl")
        .expect("remove ok");

    core.cancel_crawl().await.expect("stage-1 cancel");
    let _report = tokio::time::timeout(Duration::from_secs(5), handle)
        .await
        .expect("crawl finished after stage-1 stop")
        .expect("join")
        .expect("res");

    let final_staged = core.link_grabber().await.expect("final staged");
    assert_eq!(final_staged.len(), 1);
    assert!(final_staged[0].link.url.ends_with("/fast.bin"));
    assert_eq!(final_staged[0].link.availability, Availability::Online);
    assert_eq!(final_staged[0].link.file_size, Some(12));
    assert!(!core.crawler_status().await.expect("idle").is_busy());
}

#[tokio::test]
async fn recursive_decrypter_expands_nested_folders_without_cycling() {
    use fetchdeck_core::linkgrabber::Availability;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let addr = listener.local_addr().expect("addr");
    let base = format!("http://{addr}");
    let base_srv = base.clone();

    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let base = base_srv.clone();
            tokio::spawn(async move {
                let mut buf = [0u8; 1024];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("/");
                let resp = match path {
                    "/folder/root" => {
                        let html = format!(
                            r#"<a href="{base}/f/a.bin">a</a><a href="{base}/folder/page2">next</a>"#
                        );
                        format!(
                            "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{html}",
                            html.len()
                        )
                    }
                    "/folder/page2" => {
                        let html = format!(
                            r#"<a href="{base}/f/b.bin">b</a><a href="{base}/folder/root">back</a>"#
                        );
                        format!(
                            "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{html}",
                            html.len()
                        )
                    }
                    "/f/a.bin" | "/f/b.bin" => {
                        "HTTP/1.1 200 OK\r\ncontent-type: application/octet-stream\r\ncontent-length: 5\r\nconnection: close\r\n\r\nHELLO".to_owned()
                    }
                    _ => "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_owned(),
                };
                let _ = socket.write_all(resp.as_bytes()).await;
            });
        }
    });

    let plugin_dir = temp_dir("rec_plugins");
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
    let dir = temp_dir("rec_decrypt");
    let core = open_core(&dir.join("q.db"), &dir.join("out"), Some(Arc::new(host))).await;

    core.add_links(&format!("{base}/folder/root"))
        .await
        .expect("add recursive folder");

    let staged = core.link_grabber().await.expect("staged");
    let mut urls: Vec<String> = staged.iter().map(|r| r.link.url.clone()).collect();
    urls.sort();
    assert_eq!(urls, [format!("{base}/f/a.bin"), format!("{base}/f/b.bin")]);
    assert!(
        staged
            .iter()
            .all(|r| r.link.availability == Availability::Online && r.link.file_size == Some(5))
    );
}

#[tokio::test]
async fn confirm_carries_over_expanded_grabber_packages() {
    let base = file_server(HashMap::from([
        ("/f/open.part1.rar".to_owned(), body(32, 1)),
        ("/f/open.part2.rar".to_owned(), body(32, 2)),
        ("/f/folded.part1.rar".to_owned(), body(32, 3)),
        ("/f/folded.part2.rar".to_owned(), body(32, 4)),
    ]))
    .await;
    let dir = temp_dir("confirm-expanded-carry");
    let db = dir.join("q.db");
    let out = dir.join("out");
    let core = open_core(&db, &out, None).await;
    core.add_links(&format!(
        "{base}/f/open.part1.rar\n{base}/f/open.part2.rar\n{base}/f/folded.part1.rar\n{base}/f/folded.part2.rar"
    ))
    .await
    .expect("add");
    let staged = core.link_grabber().await.expect("staged");
    let open_pkg = staged
        .iter()
        .find(|r| r.link.filename == "open.part1.rar")
        .expect("open pkg")
        .package_name
        .clone();
    let mut cfg = core.config().await;
    cfg.expanded_grabber_packages = vec![open_pkg.clone()];
    core.update_config(cfg).await.expect("save expanded");

    let all_ids: Vec<String> = staged.iter().map(|r| r.id.clone()).collect();
    let created = core.confirm_links(&all_ids).await.expect("confirm");
    assert_eq!(created.len(), 2);

    let downloads = core.downloads().await.expect("downloads");
    let open_dl_id = downloads
        .iter()
        .find(|p| p.package.name == open_pkg)
        .expect("open download")
        .package
        .id
        .clone();
    let folded_dl_id = downloads
        .iter()
        .find(|p| p.package.name != open_pkg)
        .expect("folded download")
        .package
        .id
        .clone();

    let cfg = core.config().await;
    assert_eq!(cfg.expanded_download_packages, vec![open_dl_id.clone()]);
    assert!(!cfg.expanded_download_packages.contains(&folded_dl_id));

    drop(core);
    let reopened = open_core(&db, &out, None).await;
    assert_eq!(
        reopened.config().await.expanded_download_packages,
        vec![open_dl_id]
    );
}

#[tokio::test]
async fn file_save_to_relocates_completed_file_and_skips_if_missing_externally() {
    use fetchdeck_core::client::PropertiesUpdate;
    use fetchdeck_core::storage::CollisionPolicy;

    let base = file_server(HashMap::from([
        ("/f/pack.part1.bin".to_owned(), body(64, 1)),
        ("/f/pack.part2.bin".to_owned(), body(64, 2)),
    ]))
    .await;
    let dir = temp_dir("relocate-completed");
    let out = dir.join("out");
    let solo = dir.join("solo");
    let external = dir.join("external");
    let pkg_dir = dir.join("pkg-moved");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut cfg = core.config().await;
    cfg.collision_policy = CollisionPolicy::AutoRename;
    core.update_config(cfg).await.expect("cfg");
    let mut events = core.subscribe();

    core.add_links(&format!("{base}/f/pack.part1.bin\n{base}/f/pack.part2.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
    for _ in 0..2 {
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
    }

    let dl = core.downloads().await.expect("downloads");
    let pkg_id = dl[0].package.id.clone();
    let pkg_name = dl[0].package.name.clone();
    let item1 = dl[0]
        .items
        .iter()
        .find(|i| i.filename == "pack.part1.bin")
        .expect("item1")
        .id
        .clone();

    let props = |folder: &Path, filename: Option<&str>| PropertiesUpdate {
        package_name: pkg_name.clone(),
        download_folder: folder.display().to_string(),
        filename: filename.map(str::to_owned),
        passwords: vec![],
        auto_extract: None,
    };

    std::fs::create_dir_all(&solo).expect("solo dir");
    std::fs::write(solo.join("pack.part1.bin"), b"existing").expect("collision file");

    core.update_download_properties(&pkg_id, Some(&item1), props(&solo, Some("pack.part1.bin")))
        .await
        .expect("relocate item1");

    assert!(!out.join("pack.part1.bin").exists());
    assert!(solo.join("pack.part1 (1).bin").exists());
    assert!(out.join("pack.part2.bin").exists());
    let dl = core.downloads().await.expect("downloads after solo");
    let updated1 = dl[0].items.iter().find(|i| i.id == item1).expect("item1");
    assert_eq!(updated1.filename, "pack.part1 (1).bin");
    assert_eq!(
        updated1.download_folder.as_deref(),
        Some(solo.display().to_string().as_str())
    );

    std::fs::remove_file(solo.join("pack.part1 (1).bin")).expect("simulate external move");
    core.update_download_properties(
        &pkg_id,
        Some(&item1),
        props(&external, Some("pack.part1 (1).bin")),
    )
    .await
    .expect("skip missing file");

    let dl = core.downloads().await.expect("downloads after external");
    let updated1 = dl[0].items.iter().find(|i| i.id == item1).expect("item1");
    assert_eq!(
        updated1.download_folder.as_deref(),
        Some(external.display().to_string().as_str())
    );

    core.update_download_properties(&pkg_id, None, props(&pkg_dir, None))
        .await
        .expect("relocate package");

    assert!(!out.join("pack.part2.bin").exists());
    assert!(pkg_dir.join("pack.part2.bin").exists());
    let dl = core.downloads().await.expect("downloads after pkg move");
    assert_eq!(dl[0].package.download_folder, pkg_dir.display().to_string());
    assert!(dl[0].items.iter().all(|i| i.download_folder.is_none()));
}

#[tokio::test]
async fn file_save_to_during_active_download_relocates_on_finish() {
    use fetchdeck_core::client::PropertiesUpdate;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tokio::sync::Notify;

    let payload = body(1024, 7);
    let armed = Arc::new(AtomicBool::new(false));
    let started = Arc::new(Notify::new());
    let release = Arc::new(Notify::new());
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    {
        let payload = payload.clone();
        let armed = Arc::clone(&armed);
        let started = Arc::clone(&started);
        let release = Arc::clone(&release);
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let payload = payload.clone();
                let armed = Arc::clone(&armed);
                let started = Arc::clone(&started);
                let release = Arc::clone(&release);
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let head = req.starts_with("HEAD ");
                    let header = format!(
                        "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                        payload.len()
                    );
                    let _ = socket.write_all(header.as_bytes()).await;
                    if head {
                        return;
                    }
                    if armed.swap(false, Ordering::SeqCst) {
                        let mid = payload.len() / 2;
                        let _ = socket.write_all(&payload[..mid]).await;
                        let _ = socket.flush().await;
                        started.notify_one();
                        release.notified().await;
                        let _ = socket.write_all(&payload[mid..]).await;
                    } else {
                        let _ = socket.write_all(&payload).await;
                    }
                    let _ = socket.flush().await;
                });
            }
        });
    }

    let dir = temp_dir("relocate-active");
    let out = dir.join("out");
    let moved = dir.join("moved");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut events = core.subscribe();

    core.add_links(&format!("{base}/f/live.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    let dl = core.downloads().await.expect("downloads");
    let pkg_id = dl[0].package.id.clone();
    let pkg_name = dl[0].package.name.clone();
    let item_id = dl[0].items[0].id.clone();

    armed.store(true, Ordering::SeqCst);
    core.start_all().await.expect("start");
    tokio::time::timeout(Duration::from_secs(5), started.notified())
        .await
        .expect("download started");

    core.update_download_properties(
        &pkg_id,
        Some(&item_id),
        PropertiesUpdate {
            package_name: pkg_name,
            download_folder: moved.display().to_string(),
            filename: Some("live.bin".into()),
            passwords: vec![],
            auto_extract: None,
        },
    )
    .await
    .expect("update folder while running");

    release.notify_one();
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

    assert!(!out.join("live.bin").exists());
    assert_eq!(
        std::fs::read(moved.join("live.bin")).expect("moved file"),
        payload
    );
    let dl = core.downloads().await.expect("downloads after finish");
    assert_eq!(
        dl[0].items[0].effective_folder(&dl[0].package),
        moved.display().to_string()
    );
}

#[tokio::test]
async fn file_save_to_relocates_paused_part_and_sidecar() {
    use fetchdeck_core::client::PropertiesUpdate;
    use fetchdeck_core::engine::fs_util::{hls_sidecar_path_for, part_path_for};

    let base = file_server(HashMap::from([("/f/stream.ts".to_owned(), body(64, 3))])).await;
    let dir = temp_dir("relocate-paused");
    let out = dir.join("out");
    let moved = dir.join("moved");
    let core = open_core(&dir.join("q.db"), &out, None).await;

    core.add_links(&format!("{base}/f/stream.ts"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    let dl = core.downloads().await.expect("downloads");
    let pkg_id = dl[0].package.id.clone();
    let pkg_name = dl[0].package.name.clone();
    let item_id = dl[0].items[0].id.clone();

    std::fs::create_dir_all(&out).expect("out dir");
    let old_part = part_path_for(&out.join("stream.ts"));
    let old_sidecar = hls_sidecar_path_for(&old_part);
    std::fs::write(&old_part, b"partial-bytes").expect("write part");
    std::fs::write(&old_sidecar, b"3 13\n").expect("write sidecar");

    core.update_download_properties(
        &pkg_id,
        Some(&item_id),
        PropertiesUpdate {
            package_name: pkg_name,
            download_folder: moved.display().to_string(),
            filename: Some("stream.ts".into()),
            passwords: vec![],
            auto_extract: None,
        },
    )
    .await
    .expect("relocate paused");

    let new_part = part_path_for(&moved.join("stream.ts"));
    let new_sidecar = hls_sidecar_path_for(&new_part);
    assert!(!old_part.exists());
    assert!(!old_sidecar.exists());
    assert_eq!(
        std::fs::read(&new_part).expect("new part"),
        b"partial-bytes"
    );
    assert_eq!(std::fs::read(&new_sidecar).expect("new sidecar"), b"3 13\n");
}
