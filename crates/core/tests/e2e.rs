use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aes::cipher::{
    BlockEncrypt, BlockEncryptMut, KeyInit, KeyIvInit, block_padding::NoPadding,
    generic_array::GenericArray,
};
use aes::{Aes128, Aes192, Aes256};
use fetchdeck_core::client::{CoreClient, CoreError, CoreEvent};
use fetchdeck_core::container::{ccf, dlc, rsdf};
use fetchdeck_core::crypto::base64_encode;
use fetchdeck_core::linkgrabber::Availability;
use fetchdeck_core::linkgrabber::service::LinkGrabberError;
use fetchdeck_core::storage::{DownloadStatus, QueueStore};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::broadcast;

#[derive(Debug, Clone)]
struct RecordedGet {
    generation: usize,
    path: String,
    range_start: Option<usize>,
    requested_len: usize,
}

#[derive(Default)]
struct ServerState {
    files: HashMap<String, Vec<u8>>,
    dlc_rc: Option<String>,
    dlc_expected_key_block: Option<String>,
    dlc_requests: Mutex<usize>,
    generation: AtomicUsize,
    gets: Mutex<Vec<RecordedGet>>,
    redirect_hop: Option<(String, String, String)>, // (hop_path, target_path, filename)
}

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_e2e_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Deterministic incompressible bytes (xorshift64) so archive splits stay substantial.
fn pseudo_random(len: usize, mut seed: u64) -> Vec<u8> {
    let mut out = Vec::with_capacity(len);
    for _ in 0..len {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        out.push(u8::try_from(seed & 0xFF).unwrap_or(0));
    }
    out
}

fn header_value<'a>(request: &'a str, name: &str) -> Option<&'a str> {
    request.lines().find_map(|line| {
        let (k, v) = line.split_once(':')?;
        k.eq_ignore_ascii_case(name).then(|| v.trim())
    })
}

fn parse_range(request: &str, total: usize) -> Option<(usize, usize)> {
    let raw = header_value(request, "range")?.strip_prefix("bytes=")?;
    let (a, b) = raw.split_once('-')?;
    let start: usize = a.parse().ok()?;
    let end: usize = b.parse().unwrap_or(total - 1).min(total - 1);
    (start <= end && start < total).then_some((start, end))
}

async fn read_http_request(socket: &mut tokio::net::TcpStream) -> Option<(String, String)> {
    let mut buf = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        let n = socket.read(&mut tmp).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > 64 * 1024 {
            return None;
        }
    };
    let head = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let content_len: usize = header_value(&head, "content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    while buf.len() < header_end + content_len {
        let n = socket.read(&mut tmp).await.ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
    }
    let body = String::from_utf8_lossy(&buf[header_end..buf.len().min(header_end + content_len)])
        .into_owned();
    Some((head, body))
}

async fn write_bytes(socket: &mut tokio::net::TcpStream, data: &[u8], slow: bool) -> usize {
    if !slow {
        return if socket.write_all(data).await.is_ok() {
            data.len()
        } else {
            0
        };
    }
    let mut sent = 0usize;
    for chunk in data.chunks(2048) {
        if socket.write_all(chunk).await.is_err() {
            break;
        }
        sent += chunk.len();
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    sent
}

async fn handle_conn(mut socket: tokio::net::TcpStream, state: Arc<ServerState>, base: String) {
    let Some((head, body)) = read_http_request(&mut socket).await else {
        return;
    };
    let mut parts = head.lines().next().unwrap_or("").split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let path = parts.next().unwrap_or("/");

    if method == "POST" && path == "/dlc-key" {
        let valid = state.dlc_expected_key_block.as_deref().is_some_and(|kb| {
            body.contains("srcType=dlc") && body.contains("destType=jdtc6") && body.contains(kb)
        });
        let (status, resp_body) = match (valid, state.dlc_rc.as_deref()) {
            (true, Some(rc)) => {
                *state.dlc_requests.lock().expect("lock") += 1;
                ("200 OK", format!("<rc>{rc}</rc>"))
            }
            _ => ("400 Bad Request", "invalid".to_owned()),
        };
        let resp = format!(
            "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{resp_body}",
            resp_body.len()
        );
        let _ = socket.write_all(resp.as_bytes()).await;
        return;
    }

    if let Some((hop_path, target_path, resolved_name)) = &state.redirect_hop {
        if path == hop_path {
            if method == "HEAD" {
                let len = state.files.get(target_path).map_or(0, Vec::len);
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nx-name: hinted.bin\r\ncontent-length: {len}\r\nconnection: close\r\n\r\n"
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                return;
            }
            let resp = format!(
                "HTTP/1.1 302 Found\r\nlocation: {base}{target_path}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            );
            let _ = socket.write_all(resp.as_bytes()).await;
            return;
        }
        if path == target_path {
            let from_engine =
                header_value(&head, "user-agent").is_some_and(|ua| ua.starts_with("FetchDeck/"));
            if !from_engine {
                let resp = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{resolved_name}",
                    resolved_name.len()
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                return;
            }
            let expected_ref = format!("{base}{hop_path}");
            if header_value(&head, "referer") != Some(expected_ref.as_str()) {
                let _ = socket
                    .write_all(
                        b"HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
                    )
                    .await;
                return;
            }
        }
    }

    let Some(data) = state.files.get(path) else {
        let _ = socket
            .write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
            .await;
        return;
    };
    let range = parse_range(&head, data.len());
    let (status, start, end) = match range {
        Some((s, e)) => ("206 Partial Content", s, e),
        None => ("200 OK", 0, data.len() - 1),
    };
    let content_range = if range.is_some() {
        format!("content-range: bytes {start}-{end}/{}\r\n", data.len())
    } else {
        String::new()
    };
    let resp_head = format!(
        "HTTP/1.1 {status}\r\naccept-ranges: bytes\r\ncontent-type: application/octet-stream\r\ncontent-length: {}\r\nconnection: close\r\n{content_range}\r\n",
        end + 1 - start
    );
    if socket.write_all(resp_head.as_bytes()).await.is_err() || method == "HEAD" {
        return;
    }
    state.gets.lock().expect("lock").push(RecordedGet {
        generation: state.generation.load(Ordering::SeqCst),
        path: path.to_owned(),
        range_start: range.map(|(s, _)| s),
        requested_len: end + 1 - start,
    });
    let _ = write_bytes(&mut socket, &data[start..=end], path.starts_with("/slow/")).await;
}

async fn start_server(state: Arc<ServerState>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let base_loop = base.clone();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let state = Arc::clone(&state);
            let base = base_loop.clone();
            tokio::spawn(handle_conn(socket, state, base));
        }
    });
    base
}

async fn open_core(db: &Path, out: &Path, plugins: Option<Arc<QuickJsHost>>) -> CoreClient {
    let store = QueueStore::open_local(db).await.expect("open store");
    let mut config = store.load_config().await.expect("config");
    config.default_download_dir = out.display().to_string();
    config.clipboard_monitor_enabled = false;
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

fn wrap_dlc_rc(plain_key: &[u8; 16]) -> String {
    let mut inner = base64_encode(plain_key);
    while !inner.len().is_multiple_of(16) {
        inner.push(' ');
    }
    let encrypted = ecb::Encryptor::<Aes128>::new((&dlc::DLC_SERVICE_KEY).into())
        .encrypt_padded_vec_mut::<NoPadding>(inner.as_bytes());
    base64_encode(&encrypted)
}

fn build_dlc_v3(
    package_name: &str,
    password: &str,
    urls: &[String],
    key: &[u8; 16],
    key_block_88: &str,
) -> String {
    let mut files_xml = String::new();
    for url in urls {
        let _ = write!(
            files_xml,
            "<file><url>{}</url></file>",
            base64_encode(url.as_bytes())
        );
    }
    let pw_attr = format!("{{\"{password}\"}}");
    let xml = format!(
        "<dlc><header><dlcxmlversion>{}</dlcxmlversion></header><content><package name=\"{}\" passwords=\"{}\">{files_xml}</package></content></dlc>",
        base64_encode(b"20_02_2008"),
        base64_encode(package_name.as_bytes()),
        base64_encode(pw_attr.as_bytes()),
    );
    let payload_b64 = dlc::encrypt_dlc_payload(&xml, key).expect("encrypt dlc");
    format!("{payload_b64}{key_block_88}")
}

fn encode_ccf07(urls: &[String]) -> Vec<u8> {
    let (key, iv) = &ccf::ccf0710_keys()[0];
    let mut xml = String::from("<CryptLoad><Package>");
    for url in urls {
        xml.push_str("<Download><url>");
        xml.push_str(url);
        xml.push_str("</url></Download>");
    }
    xml.push_str("</Package></CryptLoad>");
    while !xml.len().is_multiple_of(16) {
        xml.push(' ');
    }
    cbc::Encryptor::<Aes256>::new(key.into(), iv.into())
        .encrypt_padded_vec_mut::<NoPadding>(xml.as_bytes())
}

fn encode_rsdf(urls: &[String]) -> String {
    let cipher = Aes192::new((&rsdf::RSDF_KEY).into());
    let mut iv = rsdf::RSDF_IV;
    let mut lines = Vec::new();
    for url in urls {
        let mut ct = Vec::with_capacity(url.len());
        for &b in url.as_bytes() {
            let mut block = GenericArray::clone_from_slice(&iv);
            cipher.encrypt_block(&mut block);
            let c = b ^ block[0];
            ct.push(c);
            iv.copy_within(1..16, 0);
            iv[15] = c;
        }
        lines.push(base64_encode(&ct));
    }
    hex::encode_upper(lines.join("\r\n"))
}

#[tokio::test]
async fn dlc_http_key_service_downloads_and_auto_extracts_multipart_7z_with_container_password() {
    let dir = temp_dir("dlc_7z");
    let src = dir.join("src");
    std::fs::create_dir_all(src.join("sub")).expect("src dir");
    let blob = pseudo_random(180_000, 0xCAFE_BABE_1234_5678);
    std::fs::write(src.join("hello.txt"), "from dlc multipart 7z").expect("hello");
    std::fs::write(src.join("sub/blob.bin"), &blob).expect("blob");

    let archive = dir.join("bundle.7z");
    sevenz_rust2::compress_to_path_encrypted(&src, &archive, "dlc-secret".into()).expect("7z");
    let full_7z = std::fs::read(&archive).expect("read 7z");
    let mid = full_7z.len() / 2;
    let part1 = full_7z[..mid].to_vec();
    let part2 = full_7z[mid..].to_vec();

    let plain_key = *b"0123456789ABCDEF";
    let key_block_88 = "K".repeat(88);
    let state = Arc::new(ServerState {
        files: HashMap::from([
            ("/files/bundle.7z.001".to_owned(), part1),
            ("/files/bundle.7z.002".to_owned(), part2),
        ]),
        dlc_rc: Some(wrap_dlc_rc(&plain_key)),
        dlc_expected_key_block: Some(key_block_88.clone()),
        ..ServerState::default()
    });
    let base = start_server(Arc::clone(&state)).await;

    let dlc_path = dir.join("bundle.dlc");
    let dlc_text = build_dlc_v3(
        "DlcBundle",
        "dlc-secret",
        &[
            format!("{base}/files/bundle.7z.001"),
            format!("{base}/files/bundle.7z.002"),
        ],
        &plain_key,
        &key_block_88,
    );
    std::fs::write(&dlc_path, dlc_text).expect("write dlc");

    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let err = core
        .add_container(&dlc_path)
        .await
        .expect_err("fails without configured DLC service URL");
    assert!(matches!(
        err,
        CoreError::LinkGrabber(LinkGrabberError::MissingDlcResolver)
    ));

    let mut config = core.config().await;
    config.dlc_key_service_url = Some(format!("{base}/dlc-key"));
    core.update_config(config).await.expect("update config");

    let mut events = core.subscribe();
    let report = core.add_container(&dlc_path).await.expect("add dlc");
    assert_eq!(report.packages.len(), 1);
    assert_eq!(report.packages[0].links.len(), 2);
    assert_eq!(*state.dlc_requests.lock().expect("lock"), 1);

    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    let CoreEvent::PackageExtracted {
        archive: extracted_name,
        result,
        ..
    } = wait_for(&mut events, |e| {
        matches!(e, CoreEvent::PackageExtracted { .. })
    })
    .await
    else {
        unreachable!()
    };
    let extract_report = result.expect("multipart 7z extracted");
    assert_eq!(extracted_name, "bundle");
    assert_eq!(extract_report.password.as_deref(), Some("dlc-secret"));
    assert_eq!(
        std::fs::read_to_string(out.join("bundle/hello.txt")).expect("hello"),
        "from dlc multipart 7z"
    );
    assert_eq!(
        std::fs::read(out.join("bundle/sub/blob.bin")).expect("blob"),
        blob
    );
    assert!(
        out.join("bundle.7z.001").exists(),
        "source parts kept by default"
    );
    assert!(
        out.join("bundle.7z.002").exists(),
        "source parts kept by default"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn ccf_and_rsdf_containers_download_through_core_client() {
    let dir = temp_dir("ccf_rsdf");
    let ccf_data = pseudo_random(150_000, 11);
    let rsdf_data = pseudo_random(150_000, 22);
    let state = Arc::new(ServerState {
        files: HashMap::from([
            ("/c/from_ccf.bin".to_owned(), ccf_data.clone()),
            ("/r/from_rsdf.bin".to_owned(), rsdf_data.clone()),
        ]),
        ..ServerState::default()
    });
    let base = start_server(state).await;

    let ccf_path = dir.join("sample.ccf");
    std::fs::write(&ccf_path, encode_ccf07(&[format!("{base}/c/from_ccf.bin")])).expect("ccf");
    let rsdf_path = dir.join("sample.rsdf");
    std::fs::write(
        &rsdf_path,
        encode_rsdf(&[format!("{base}/r/from_rsdf.bin")]),
    )
    .expect("rsdf");

    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut events = core.subscribe();
    core.add_container(&ccf_path).await.expect("add ccf");
    core.add_container(&rsdf_path).await.expect("add rsdf");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    let mut completed = 0usize;
    while completed < 2 {
        if let CoreEvent::ItemState {
            status: DownloadStatus::Completed,
            ..
        } = wait_for(&mut events, |e| matches!(e, CoreEvent::ItemState { .. })).await
        {
            completed += 1;
        }
    }
    assert_eq!(
        std::fs::read(out.join("from_ccf.bin")).expect("ccf file"),
        ccf_data
    );
    assert_eq!(
        std::fs::read(out.join("from_rsdf.bin")).expect("rsdf file"),
        rsdf_data
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn pause_restart_resumes_via_http_range_without_refetching_from_zero() {
    let dir = temp_dir("true_resume");
    let payload = pseudo_random(400_000, 99);
    let state = Arc::new(ServerState {
        files: HashMap::from([("/slow/resume.bin".to_owned(), payload.clone())]),
        ..ServerState::default()
    });
    let base = start_server(Arc::clone(&state)).await;
    let db = dir.join("q.db");
    let out = dir.join("out");

    let core = open_core(&db, &out, None).await;
    let mut config = core.config().await;
    config.max_chunks_per_download = 1;
    core.update_config(config).await.expect("config");

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/slow/resume.bin"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    wait_for(
        &mut events,
        |e| matches!(e, CoreEvent::ItemProgress { done, .. } if *done >= 16_384),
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
    assert!(
        out.join("resume.bin.part").exists(),
        ".part exists while paused"
    );
    assert!(
        !out.join("resume.bin").exists(),
        "final file absent while paused"
    );
    core.shutdown().await;
    drop(core);

    state.generation.store(1, Ordering::SeqCst);

    let core = open_core(&db, &out, None).await;
    let downloads = core.downloads().await.expect("downloads");
    assert_eq!(downloads[0].items[0].status, DownloadStatus::Paused);
    assert!(downloads[0].items[0].byte_map.is_some());

    let mut events = core.subscribe();
    core.start_all().await.expect("resume");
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

    let resumed_gets: Vec<RecordedGet> = state
        .gets
        .lock()
        .expect("lock")
        .iter()
        .filter(|g| g.generation == 1)
        .cloned()
        .collect();
    assert!(!resumed_gets.is_empty(), "expected resumed GET request");
    assert!(
        resumed_gets
            .iter()
            .all(|g| g.path == "/slow/resume.bin" && g.range_start.is_some_and(|s| s > 0)),
        "resumed requests must start past byte 0: {resumed_gets:?}"
    );
    let resumed_bytes: usize = resumed_gets.iter().map(|g| g.requested_len).sum();
    assert!(
        resumed_bytes < payload.len(),
        "resume should transfer fewer bytes than full file ({resumed_bytes} vs {})",
        payload.len()
    );
    assert!(!out.join("resume.bin.part").exists(), ".part renamed away");
    assert_eq!(
        std::fs::read(out.join("resume.bin")).expect("final"),
        payload
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn decrypter_to_hoster_pipeline_downloads_with_redirect_headers_and_filename() {
    let dir = temp_dir("plugin_pipeline");
    let payload = pseudo_random(128_000, 77);
    let state = Arc::new(ServerState {
        files: HashMap::from([("/asset".to_owned(), payload.clone())]),
        redirect_hop: Some((
            "/hop".to_owned(),
            "/asset".to_owned(),
            "resolved-from-hoster.bin".to_owned(),
        )),
        ..ServerState::default()
    });
    let base = start_server(Arc::clone(&state)).await;

    // Folder server links to the hoster URL on `base`.
    let folder_state = Arc::new(ServerState {
        files: HashMap::from([(
            "/folder".to_owned(),
            format!(r#"<a href="{base}/hop">download</a>"#).into_bytes(),
        )]),
        ..ServerState::default()
    });
    let folder_base = start_server(folder_state).await;

    let plugin_dir = dir.join("plugins");
    std::fs::create_dir_all(&plugin_dir).expect("plugin dir");
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures");
    for name in ["test-decrypter.js", "test-hoster.js"] {
        std::fs::copy(fixtures.join(name), plugin_dir.join(name)).expect("copy fixture");
    }
    let host = QuickJsHost::new(
        &plugin_dir,
        HostConfig {
            allow_private_network: true,
            ..HostConfig::default()
        },
    )
    .await;

    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, Some(Arc::new(host))).await;
    let mut events = core.subscribe();

    core.add_links(&format!("{folder_base}/folder"))
        .await
        .expect("add folder");
    let staged = core.link_grabber().await.expect("staged");
    assert_eq!(staged.len(), 1);
    assert_eq!(staged[0].link.url, format!("{base}/hop"));
    assert_eq!(staged[0].link.availability, Availability::Online);
    assert_eq!(staged[0].link.filename, "hinted.bin");
    assert_eq!(staged[0].link.file_size, Some(payload.len() as u64));

    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");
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

    assert_eq!(
        std::fs::read(out.join("resolved-from-hoster.bin")).expect("downloaded"),
        payload
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn crash_mid_transfer_resumes_from_periodic_checkpoint_without_refetching_from_zero() {
    let dir = temp_dir("crash_checkpoint");
    let payload = pseudo_random(200_000, 123);
    let state = Arc::new(ServerState {
        files: HashMap::from([("/crash.bin".to_owned(), payload.clone())]),
        ..ServerState::default()
    });
    let base = start_server(Arc::clone(&state)).await;
    let db = dir.join("q.db");
    let out = dir.join("out");

    let (db_c, out_c, url) = (db.clone(), out.clone(), format!("{base}/crash.bin"));
    let checkpointed_bytes = tokio::task::spawn_blocking(move || {
        let rt = tokio::runtime::Runtime::new().expect("rt");
        let saved = rt.block_on(async move {
            let core = open_core(&db_c, &out_c, None).await;
            let mut config = core.config().await;
            config.max_chunks_per_download = 1;
            config.speed_limit_bytes_per_sec = Some(16_384);
            core.update_config(config).await.expect("config");

            core.add_links(&url).await.expect("add");
            core.confirm_all().await.expect("confirm");
            core.start_all().await.expect("start");

            let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
            loop {
                let downloads = core.downloads().await.expect("downloads");
                let item = &downloads[0].items[0];
                if let Some(snap) = item.byte_map.as_ref() {
                    let marked: u64 = snap.marked_areas.iter().map(|(_, len)| len).sum();
                    if marked > 0 {
                        assert_eq!(item.status, DownloadStatus::Running);
                        break marked;
                    }
                }
                assert!(
                    tokio::time::Instant::now() < deadline,
                    "timed out waiting for periodic checkpoint"
                );
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            // Drop `core` WITHOUT calling `shutdown()` or `pause_all()`.
        });
        rt.shutdown_timeout(Duration::from_secs(2));
        saved
    })
    .await
    .expect("crash simulation");

    state.generation.store(1, Ordering::SeqCst);

    let core = open_core(&db, &out, None).await;
    let mut config = core.config().await;
    config.speed_limit_bytes_per_sec = None;
    core.update_config(config).await.expect("unlimit");

    let downloads = core.downloads().await.expect("downloads");
    assert_eq!(downloads[0].items[0].status, DownloadStatus::Queued);
    assert!(downloads[0].items[0].byte_map.is_some());

    let mut events = core.subscribe();
    core.start_all().await.expect("resume");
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

    let resumed_gets: Vec<RecordedGet> = state
        .gets
        .lock()
        .expect("lock")
        .iter()
        .filter(|g| g.generation == 1)
        .cloned()
        .collect();
    assert!(!resumed_gets.is_empty(), "expected resumed GET request");
    let min_start = usize::try_from(checkpointed_bytes).expect("usize");
    assert!(
        resumed_gets
            .iter()
            .all(|g| g.path == "/crash.bin" && g.range_start.is_some_and(|s| s >= min_start)),
        "resumed requests must start at/after checkpoint ({min_start}): {resumed_gets:?}"
    );
    assert_eq!(
        std::fs::read(out.join("crash.bin")).expect("final"),
        payload
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn extract_smart_subfolder_false_writes_directly_into_package_folder() {
    let dir = temp_dir("flat_extract");
    let src = dir.join("src");
    std::fs::create_dir_all(&src).expect("src");
    std::fs::write(src.join("one.txt"), "first").expect("one");
    std::fs::write(src.join("two.txt"), "second").expect("two");
    let archive = dir.join("flat.7z");
    sevenz_rust2::compress_to_path(&src, &archive).expect("7z");

    let state = Arc::new(ServerState {
        files: HashMap::from([(
            "/flat.7z".to_owned(),
            std::fs::read(&archive).expect("read"),
        )]),
        ..ServerState::default()
    });
    let base = start_server(state).await;

    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut config = core.config().await;
    config.extraction.smart_subfolder = false;
    core.update_config(config).await.expect("config");

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/flat.7z"))
        .await
        .expect("add");
    core.confirm_all().await.expect("confirm");
    core.start_all().await.expect("start");

    let CoreEvent::PackageExtracted { result, .. } = wait_for(&mut events, |e| {
        matches!(e, CoreEvent::PackageExtracted { .. })
    })
    .await
    else {
        unreachable!()
    };
    let report = result.expect("flat extract");
    assert_eq!(report.dest, out);
    assert_eq!(
        std::fs::read_to_string(out.join("one.txt")).expect("one"),
        "first"
    );
    assert_eq!(
        std::fs::read_to_string(out.join("two.txt")).expect("two"),
        "second"
    );
    assert!(
        !out.join("flat").exists(),
        "smart subfolder must not be created when disabled"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn extract_delete_archives_removes_volumes_on_success_and_keeps_on_failure() {
    let dir = temp_dir("delete_archives");
    let src = dir.join("src");
    std::fs::create_dir_all(&src).expect("src");
    std::fs::write(src.join("ok.txt"), "extracted").expect("ok");
    let ok_archive = dir.join("multi.7z");
    sevenz_rust2::compress_to_path(&src, &ok_archive).expect("7z");
    let ok_raw = std::fs::read(&ok_archive).expect("read ok");
    let mid = ok_raw.len() / 2;

    let enc_archive = dir.join("locked.7z");
    sevenz_rust2::compress_to_path_encrypted(&src, &enc_archive, "secret".into()).expect("enc 7z");
    let enc_raw = std::fs::read(&enc_archive).expect("read enc");

    let state = Arc::new(ServerState {
        files: HashMap::from([
            ("/multi.7z.001".to_owned(), ok_raw[..mid].to_vec()),
            ("/multi.7z.002".to_owned(), ok_raw[mid..].to_vec()),
            ("/locked.7z".to_owned(), enc_raw),
        ]),
        ..ServerState::default()
    });
    let base = start_server(state).await;

    let out = dir.join("out");
    let core = open_core(&dir.join("q.db"), &out, None).await;
    let mut config = core.config().await;
    config.extraction.delete_archives_after_extract = true;
    core.update_config(config).await.expect("config");

    let mut events = core.subscribe();
    core.add_links(&format!("{base}/multi.7z.001\n{base}/multi.7z.002"))
        .await
        .expect("add multi");
    core.confirm_all().await.expect("confirm multi");
    core.start_all().await.expect("start multi");

    let CoreEvent::PackageExtracted { result, .. } = wait_for(&mut events, |e| {
        matches!(e, CoreEvent::PackageExtracted { .. })
    })
    .await
    else {
        unreachable!()
    };
    let report = result.expect("multi extract succeeded");
    assert_eq!(
        std::fs::read_to_string(report.dest.join("ok.txt")).expect("ok.txt"),
        "extracted"
    );
    assert!(!out.join("multi.7z.001").exists(), "part 1 deleted");
    assert!(!out.join("multi.7z.002").exists(), "part 2 deleted");

    core.add_links(&format!("{base}/locked.7z"))
        .await
        .expect("add locked");
    core.confirm_all().await.expect("confirm locked");
    core.start_all().await.expect("start locked");

    let CoreEvent::PackageExtracted { result, .. } = wait_for(&mut events, |e| {
        matches!(e, CoreEvent::PackageExtracted { .. })
    })
    .await
    else {
        unreachable!()
    };
    assert!(result.is_err(), "encrypted archive without password fails");
    assert!(
        out.join("locked.7z").exists(),
        "failed archive must be kept on disk"
    );
    let _ = std::fs::remove_dir_all(&dir);
}
