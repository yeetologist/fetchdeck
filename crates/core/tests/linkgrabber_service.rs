use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use fetchdeck_core::container::dlc::PlainKeyResolver;
use fetchdeck_core::engine::http::HttpDownloadEngine;
use fetchdeck_core::engine::throttle::BandwidthLimiter;
use fetchdeck_core::linkgrabber::Availability;
use fetchdeck_core::linkgrabber::filter::{
    FilterRule, LinkFilterEngine, RegexFilter, RegexMatchType,
};
use fetchdeck_core::linkgrabber::rules::{PackageRule, PackageRuleEngine};
use fetchdeck_core::linkgrabber::service::{
    LinkGrabberError, LinkGrabberService, spawn_clipboard_watcher_with,
};
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, watch};

async fn start_probe_server() -> (String, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");

    let task = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let Ok(n) = socket.read(&mut buf).await else {
                    return;
                };
                if n == 0 {
                    return;
                }
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("/");

                let resp = match path {
                    "/ok-video" => {
                        "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: 4194304\r\nContent-Disposition: attachment; filename=\"Show.S01E01.mkv\"\r\nConnection: close\r\n\r\n"
                    }
                    "/tiny-ad.jpg" => {
                        "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: 512\r\nConnection: close\r\n\r\n"
                    }
                    "/gone.zip" => {
                        "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    }
                    _ => {
                        "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: 1024\r\nConnection: close\r\n\r\n"
                    }
                };
                let _ = socket.write_all(resp.as_bytes()).await;
            });
        }
    });

    (format!("http://{addr}"), task)
}

fn temp_test_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("fetchdeck_lg_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

#[tokio::test]
async fn ingest_text_probes_online_offline_filters_groups_and_deduplicates() {
    let (base_url, server_task) = start_probe_server().await;
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");

    let filter = LinkFilterEngine::compile(&[FilterRule {
        id: "drop-ads".to_owned(),
        name: "Drop Ads".to_owned(),
        enabled: true,
        accept_exception: false,
        filename_filter: Some(RegexFilter {
            enabled: true,
            pattern: "tiny-ad".to_owned(),
            use_regex: false,
            match_type: RegexMatchType::Contains,
        }),
        hoster_filter: None,
        url_filter: None,
        filesize_filter: None,
        filetype_filter: None,
    }])
    .expect("compile filter");

    let rules = PackageRuleEngine::compile(&[PackageRule {
        name: "Video folder".to_owned(),
        enabled: true,
        filename_filter: Some(RegexFilter {
            enabled: true,
            pattern: "*.mkv".to_owned(),
            use_regex: false,
            match_type: RegexMatchType::Equals,
        }),
        download_folder: Some("<jd:default_download_path>/Videos".to_owned()),
        ..PackageRule::default()
    }])
    .expect("compile rules");

    let mut svc = LinkGrabberService::new(engine, "/downloads")
        .with_filter(filter)
        .with_rules(rules)
        .with_max_concurrent_checks(4);

    let already_queued = format!("{base_url}/queued.bin");
    svc.seed_known_urls([already_queued.clone()]);

    let input = format!(
        "Links:\n{base_url}/ok-video\n{base_url}/tiny-ad.jpg\n{base_url}/gone.zip\n{already_queued}\n{base_url}/ok-video"
    );
    let report = svc.ingest_text(&input, true).await;

    assert_eq!(report.duplicates_skipped, 1);
    assert_eq!(report.filtered_out, 1);
    let all_links: Vec<_> = report.packages.iter().flat_map(|p| &p.links).collect();
    assert_eq!(all_links.len(), 2);

    let video = all_links
        .iter()
        .find(|l| l.url.ends_with("/ok-video"))
        .expect("video link");
    assert_eq!(video.availability, Availability::Online);
    assert_eq!(video.filename, "Show.S01E01.mkv");
    assert_eq!(video.file_size, Some(4_194_304));
    assert_eq!(video.download_folder.as_deref(), Some("/downloads/Videos"));

    let offline = all_links
        .iter()
        .find(|l| l.url.ends_with("/gone.zip"))
        .expect("offline link");
    assert_eq!(
        offline.availability,
        Availability::Offline { status: Some(404) }
    );

    let second = svc
        .ingest_text(&format!("{base_url}/ok-video"), false)
        .await;
    assert_eq!(second.duplicates_skipped, 1);
    assert_eq!(second.packages.len(), 0);

    server_task.abort();
}

#[derive(Debug, Deserialize)]
struct ContainerFixture {
    rsdf_hex: String,
    ccf30_hex: String,
    dlc_plain_key: String,
    dlc_cbc_payload_b64: String,
}

#[tokio::test]
async fn ingest_container_file_decodes_rsdf_ccf_and_dlc_into_packages() {
    let fixture: ContainerFixture =
        serde_json::from_str(include_str!("fixtures/container_vectors.json"))
            .expect("valid fixture");
    let dir = temp_test_dir("containers");

    let rsdf_path = dir.join("sample.rsdf");
    std::fs::write(&rsdf_path, &fixture.rsdf_hex).expect("write rsdf");

    let ccf_path = dir.join("sample.ccf");
    std::fs::write(
        &ccf_path,
        hex::decode(&fixture.ccf30_hex).expect("valid ccf hex"),
    )
    .expect("write ccf");

    let dlc_path = dir.join("sample.dlc");
    let key_block_88 = "A".repeat(88);
    std::fs::write(
        &dlc_path,
        format!("{}{key_block_88}", fixture.dlc_cbc_payload_b64),
    )
    .expect("write dlc");

    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut svc_no_dlc = LinkGrabberService::new(engine.clone(), "/downloads");

    let rsdf_report = svc_no_dlc
        .ingest_container_file(&rsdf_path, false)
        .await
        .expect("rsdf ingest");
    assert_ne!(rsdf_report.packages.len(), 0);

    let ccf_report = svc_no_dlc
        .ingest_container_file(&ccf_path, false)
        .await
        .expect("ccf ingest");
    assert_ne!(ccf_report.packages.len(), 0);

    let dlc_err = svc_no_dlc
        .ingest_container_file(&dlc_path, false)
        .await
        .expect_err("dlc without resolver");
    assert!(matches!(dlc_err, LinkGrabberError::MissingDlcResolver));

    let key: [u8; 16] = fixture
        .dlc_plain_key
        .as_bytes()
        .try_into()
        .expect("16-byte key");
    let mut svc_with_dlc = LinkGrabberService::new(engine, "/downloads")
        .with_dlc_resolver(Arc::new(PlainKeyResolver(key)));
    let dlc_report = svc_with_dlc
        .ingest_container_file(&dlc_path, false)
        .await
        .expect("dlc ingest");
    assert_ne!(dlc_report.packages.len(), 0);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn clipboard_watcher_emits_changes_deduplicates_and_respects_toggle() {
    let state = Arc::new(Mutex::new(String::from("https://example.com/a.zip")));
    let reader_state = Arc::clone(&state);

    let (enabled_tx, enabled_rx) = watch::channel(true);
    let (clip_tx, mut clip_rx) = mpsc::channel(8);

    let handle =
        spawn_clipboard_watcher_with(Duration::from_millis(15), enabled_rx, clip_tx, move || {
            let text = reader_state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .clone();
            async move { Some(text) }
        });

    let first = tokio::time::timeout(Duration::from_secs(1), clip_rx.recv())
        .await
        .expect("timeout")
        .expect("first item");
    assert_eq!(first, "https://example.com/a.zip");

    assert!(
        tokio::time::timeout(Duration::from_millis(60), clip_rx.recv())
            .await
            .is_err()
    );

    enabled_tx.send(false).expect("disable");
    tokio::time::sleep(Duration::from_millis(25)).await;
    *state
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) =
        "https://example.com/b.zip".to_owned();
    assert!(
        tokio::time::timeout(Duration::from_millis(60), clip_rx.recv())
            .await
            .is_err()
    );

    enabled_tx.send(true).expect("enable");
    let second = tokio::time::timeout(Duration::from_secs(1), clip_rx.recv())
        .await
        .expect("timeout")
        .expect("second item");
    assert_eq!(second, "https://example.com/b.zip");

    drop(clip_rx);
    tokio::time::timeout(Duration::from_secs(1), handle)
        .await
        .expect("watcher exit")
        .expect("join ok");
}

#[tokio::test]
async fn rich_decrypter_sets_package_name_prefills_metadata_and_skips_probe() {
    let seen_paths: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let seen_clone = Arc::clone(&seen_paths);

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let server = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let seen = Arc::clone(&seen_clone);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let Ok(n) = socket.read(&mut buf).await else {
                    return;
                };
                if n == 0 {
                    return;
                }
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("/")
                    .to_owned();
                seen.lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .push(path);
                let resp = "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: 99\r\nConnection: close\r\n\r\n";
                let _ = socket.write_all(resp.as_bytes()).await;
            });
        }
    });

    let plugin_dir = temp_test_dir("rich_decrypter");
    let fixture_src = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../plugin-rt/tests/fixtures/rich-decrypter.js");
    std::fs::copy(&fixture_src, plugin_dir.join("rich-decrypter.js")).expect("copy fixture");

    let host = Arc::new(
        fetchdeck_plugin_rt::QuickJsHost::new(
            &plugin_dir,
            fetchdeck_plugin_rt::HostConfig {
                allow_private_network: true,
                ..fetchdeck_plugin_rt::HostConfig::default()
            },
        )
        .await,
    );
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut svc = LinkGrabberService::new(engine, "/downloads").with_plugins(host);

    let report = svc
        .ingest_text(&format!("http://{addr}/album/123"), true)
        .await;
    server.abort();
    let _ = std::fs::remove_dir_all(&plugin_dir);

    assert_eq!(report.packages.len(), 1);
    let pkg = &report.packages[0];
    assert_eq!(pkg.name, "Sample Album");
    assert_eq!(pkg.links.len(), 2);

    let link_a = pkg
        .links
        .iter()
        .find(|l| l.url.ends_with("/files/a.bin"))
        .expect("a.bin");
    assert_eq!(link_a.filename, "a.bin");
    assert_eq!(link_a.file_size, Some(3));
    assert_eq!(link_a.availability, Availability::Online);

    let link_b = pkg
        .links
        .iter()
        .find(|l| l.url.ends_with("/files/b.bin"))
        .expect("b.bin");
    assert_eq!(link_b.filename, "b.bin");
    assert_eq!(link_b.file_size, Some(99));
    assert_eq!(link_b.availability, Availability::Online);

    let paths = seen_paths
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    assert!(
        !paths.iter().any(|p| p == "/files/a.bin"),
        "a.bin should not be probed: {paths:?}"
    );
    assert!(
        paths.iter().any(|p| p == "/files/b.bin"),
        "b.bin should be probed: {paths:?}"
    );
}

fn missing_size_probe_response(method: &str, path: &str, addr: std::net::SocketAddr) -> String {
    match (method, path) {
        ("HEAD", "/video/1") => {
            "HTTP/1.1 200 OK\r\nx-name: clip.mp4\r\nConnection: close\r\n\r\n".to_owned()
        }
        ("GET", "/video/1") => format!(
            "HTTP/1.1 302 Found\r\nLocation: http://{addr}/cdn/clip.mp4\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ),
        ("HEAD", "/cdn/clip.mp4") => {
            "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Type: video/mp4\r\nContent-Length: 4242\r\nConnection: close\r\n\r\n"
                .to_owned()
        }
        ("GET", "/cdn/clip.mp4") => {
            "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: 8\r\nConnection: close\r\n\r\nclip.mp4"
                .to_owned()
        }
        ("HEAD", "/video/hls") => {
            "HTTP/1.1 200 OK\r\nx-name: stream.m3u8\r\nConnection: close\r\n\r\n".to_owned()
        }
        ("GET", "/video/hls") => format!(
            "HTTP/1.1 302 Found\r\nLocation: http://{addr}/cdn/master.m3u8\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ),
        ("GET", "/cdn/master.m3u8") => {
            "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: 11\r\nConnection: close\r\n\r\nstream.m3u8"
                .to_owned()
        }
        ("HEAD", "/video/html") => {
            "HTTP/1.1 200 OK\r\nx-name: err.mp4\r\nConnection: close\r\n\r\n".to_owned()
        }
        ("GET", "/video/html") => format!(
            "HTTP/1.1 302 Found\r\nLocation: http://{addr}/cdn/error-page\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        ),
        ("HEAD", "/cdn/error-page") => {
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: 9999\r\nConnection: close\r\n\r\n"
                .to_owned()
        }
        ("GET", "/cdn/error-page") => {
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 7\r\nConnection: close\r\n\r\nerr.mp4"
                .to_owned()
        }
        _ => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_owned(),
    }
}

#[tokio::test]
async fn hoster_missing_size_probes_resolved_media_url_and_skips_hls_and_html() {
    let seen_heads: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let seen_clone = Arc::clone(&seen_heads);

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let server = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let seen = Arc::clone(&seen_clone);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let Ok(n) = socket.read(&mut buf).await else {
                    return;
                };
                if n == 0 {
                    return;
                }
                let req = String::from_utf8_lossy(&buf[..n]);
                let mut parts = req.lines().next().unwrap_or("").split_whitespace();
                let method = parts.next().unwrap_or("GET");
                let path = parts.next().unwrap_or("/");
                if method == "HEAD" {
                    seen.lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .push(path.to_owned());
                }
                let resp = missing_size_probe_response(method, path, addr);
                let _ = socket.write_all(resp.as_bytes()).await;
            });
        }
    });

    let plugin_dir = temp_test_dir("hoster_missing_size_probe");
    let fixture_src = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../plugin-rt/tests/fixtures/test-hoster.js");
    std::fs::copy(&fixture_src, plugin_dir.join("test-hoster.js")).expect("copy fixture");

    let host = Arc::new(
        fetchdeck_plugin_rt::QuickJsHost::new(
            &plugin_dir,
            fetchdeck_plugin_rt::HostConfig {
                allow_private_network: true,
                ..fetchdeck_plugin_rt::HostConfig::default()
            },
        )
        .await,
    );
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut svc = LinkGrabberService::new(engine, "/downloads").with_plugins(host);

    let input = format!("http://{addr}/video/1\nhttp://{addr}/video/hls\nhttp://{addr}/video/html");
    let report = svc.ingest_text(&input, true).await;
    server.abort();
    let _ = std::fs::remove_dir_all(&plugin_dir);

    let links: Vec<_> = report
        .packages
        .iter()
        .flat_map(|p| p.links.iter())
        .collect();
    let mp4 = links
        .iter()
        .find(|l| l.url.ends_with("/video/1"))
        .expect("mp4 link");
    assert_eq!(mp4.availability, Availability::Online);
    assert_eq!(mp4.filename, "clip.mp4");
    assert_eq!(mp4.file_size, Some(4242));

    let hls = links
        .iter()
        .find(|l| l.url.ends_with("/video/hls"))
        .expect("hls link");
    assert_eq!(hls.availability, Availability::Online);
    assert_eq!(hls.file_size, None);

    let html = links
        .iter()
        .find(|l| l.url.ends_with("/video/html"))
        .expect("html link");
    assert_eq!(html.availability, Availability::Online);
    assert_eq!(html.file_size, None);

    let heads = seen_heads
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    assert!(
        heads.iter().any(|p| p == "/cdn/clip.mp4"),
        "expected HEAD on /cdn/clip.mp4: {heads:?}"
    );
    assert!(
        !heads.iter().any(|p| p == "/cdn/master.m3u8"),
        "HLS playlist should not be HEAD-probed: {heads:?}"
    );
}

#[tokio::test]
async fn deep_analyze_explicit_scans_html_groups_by_title_and_keeps_binary_fallback() {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let server = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let Ok(n) = socket.read(&mut buf).await else {
                    return;
                };
                let req = String::from_utf8_lossy(&buf[..n]);
                let first = req.lines().next().unwrap_or("");
                let mut parts = first.split_whitespace();
                let _method = parts.next().unwrap_or("");
                let path = parts.next().unwrap_or("");
                let resp = match path {
                    "/gallery" => {
                        let html = "<html><head><title>Holiday Photos</title>\
                            <link rel=\"stylesheet\" href=\"/site.css\"></head>\
                            <body>\
                            <a href=\"/tag/other/\">Other Tag</a>\
                            <a href=\"/login\">Login</a>\
                            <a href=\"/dl/photo1.jpg\">One</a>\
                            <a href=\"/dl/photo2.jpg\">Two</a>\
                            <script src=\"/app.js\"></script>\
                            </body></html>";
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
                            html.len()
                        )
                    }
                    "/dl/direct.bin" => {
                        "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: 4\r\nConnection: close\r\n\r\nDATA"
                            .to_owned()
                    }
                    "/blocked" => {
                        "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                            .to_owned()
                    }
                    _ => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        .to_owned(),
                };
                let _ = socket.write_all(resp.as_bytes()).await;
            });
        }
    });

    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut svc = LinkGrabberService::new(engine, "/downloads");
    let input =
        format!("http://{addr}/gallery\nhttp://{addr}/dl/direct.bin\nhttp://{addr}/blocked");
    let report = svc.ingest_text_with_options(&input, false, true).await;
    server.abort();

    let all_urls: Vec<&str> = report
        .packages
        .iter()
        .flat_map(|p| p.links.iter())
        .map(|l| l.url.as_str())
        .collect();
    assert!(all_urls.contains(&format!("http://{addr}/dl/photo1.jpg").as_str()));
    assert!(all_urls.contains(&format!("http://{addr}/dl/photo2.jpg").as_str()));
    assert!(
        !all_urls
            .iter()
            .any(|u| u.contains("/tag/other") || u.contains("/login")),
        "plain HTML nav links should be dropped: {all_urls:?}"
    );
    assert!(
        !report.packages.iter().any(|p| p.name == "Holiday Photos"),
        "deep-analyzed links should use normal LinkGrabber packaging, not <title>"
    );
    assert!(
        all_urls.contains(&format!("http://{addr}/dl/direct.bin").as_str()),
        "binary URL should be kept as-is: {all_urls:?}"
    );
    assert!(
        all_urls.contains(&format!("http://{addr}/blocked").as_str()),
        "failed deep-analyze URL should fall back to original link: {all_urls:?}"
    );
    assert!(
        report.warnings.iter().any(|w| w.contains("HTTP 403")),
        "failed deep-analyze fetch should surface warning: {:?}",
        report.warnings
    );
}

#[tokio::test]
async fn deep_analyze_auto_fallback_scans_unknown_html_only_when_enabled() {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let server = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let Ok(n) = socket.read(&mut buf).await else {
                    return;
                };
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("");
                let resp = if path == "/post" {
                    let html = "<html><head><title>Release Pack</title></head>\
                        <body><a href=\"/about\">About</a><a href=\"/files/pack.zip\">Pack</a></body></html>";
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
                        html.len()
                    )
                } else {
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        .to_owned()
                };
                let _ = socket.write_all(resp.as_bytes()).await;
            });
        }
    });

    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let page_url = format!("http://{addr}/post");

    let mut svc_on = LinkGrabberService::new(engine.clone(), "/downloads");
    let report_on = svc_on.ingest_text(&page_url, false).await;

    let mut svc_off = LinkGrabberService::new(engine, "/downloads");
    svc_off.set_deep_analyze_unknown_html(false);
    let report_off = svc_off.ingest_text(&page_url, false).await;
    server.abort();

    let urls_off: Vec<&str> = report_off
        .packages
        .iter()
        .flat_map(|p| p.links.iter())
        .map(|l| l.url.as_str())
        .collect();
    assert_eq!(urls_off, vec![page_url.as_str()]);

    assert_eq!(report_on.packages.len(), 1);
    assert_eq!(report_on.packages[0].name, "Various Files");
    assert_eq!(report_on.packages[0].links.len(), 1);
    assert_eq!(
        report_on.packages[0].links[0].url,
        format!("http://{addr}/files/pack.zip")
    );
}

#[tokio::test]
async fn failed_decrypter_reports_warning_instead_of_deep_scanning() {
    let plugin_dir = temp_test_dir("failed_decrypter");
    let fixture_src = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../plugin-rt/tests/fixtures/rich-decrypter.js");
    std::fs::copy(&fixture_src, plugin_dir.join("rich-decrypter.js")).expect("copy fixture");
    let host = Arc::new(
        fetchdeck_plugin_rt::QuickJsHost::new(
            &plugin_dir,
            fetchdeck_plugin_rt::HostConfig {
                allow_private_network: true,
                ..fetchdeck_plugin_rt::HostConfig::default()
            },
        )
        .await,
    );
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut svc = LinkGrabberService::new(engine, "/downloads").with_plugins(host);

    let report = svc
        .ingest_text_with_options("http://127.0.0.1:9/album/broken", false, false)
        .await;

    assert!(
        report.packages.iter().all(|p| p.links.is_empty()),
        "failed decrypter should not yield links: {:?}",
        report.packages
    );
    assert!(
        report
            .warnings
            .iter()
            .any(|w| w.contains("album is rate limited")),
        "decrypter error should surface as a warning: {:?}",
        report.warnings
    );
}
