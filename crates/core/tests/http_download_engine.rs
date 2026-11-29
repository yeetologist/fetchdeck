use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use aes::Aes128;
use ctr::cipher::{KeyIvInit, StreamCipher};
use fetchdeck_core::checksum::{ChecksumHasher, ChecksumKind, ChecksumResult, ChecksumSpec};
use fetchdeck_core::engine::byte_map::ByteRangeSnapshot;
use fetchdeck_core::engine::http::{
    CtrCipher, DownloadControl, DownloadError, DownloadOutcome, DownloadProgress, DownloadRequest,
    HttpDownloadEngine, RetryPolicy,
};
use fetchdeck_core::engine::throttle::{BandwidthLimiter, SpeedMeter};
use fetchdeck_core::storage::{
    CollisionPolicy, DownloadItemRecord, DownloadPackageRecord, DownloadStatus, QueueStore,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::watch;

struct MockServerConfig {
    payload: Arc<Vec<u8>>,
    range_enabled: bool,
    fail_first_n: AtomicUsize,
    chunk_delay: Duration,
    range_requests: AtomicUsize,
    total_requests: AtomicUsize,
    filename_header: Option<String>,
}

struct MockServerHandle {
    base_url: String,
    cfg: Arc<MockServerConfig>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for MockServerHandle {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn start_mock_server(cfg: MockServerConfig) -> MockServerHandle {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let cfg = Arc::new(cfg);
    let server_cfg = Arc::clone(&cfg);

    let task = tokio::spawn(async move {
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                break;
            };
            let req_cfg = Arc::clone(&server_cfg);
            tokio::spawn(async move {
                handle_mock_connection(socket, req_cfg).await;
            });
        }
    });

    MockServerHandle {
        base_url: format!("http://{addr}"),
        cfg,
        task,
    }
}

async fn handle_mock_connection(mut socket: tokio::net::TcpStream, req_cfg: Arc<MockServerConfig>) {
    let mut buf = vec![0u8; 8192];
    let mut filled = 0usize;
    loop {
        let Ok(n) = socket.read(&mut buf[filled..]).await else {
            return;
        };
        if n == 0 {
            return;
        }
        filled += n;
        if buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") || filled == buf.len() {
            break;
        }
    }

    let req_str = String::from_utf8_lossy(&buf[..filled]);
    let mut lines = req_str.lines();
    let method = lines
        .next()
        .unwrap_or("")
        .split_whitespace()
        .next()
        .unwrap_or("GET");
    let range_hdr = lines.find_map(|line| {
        let (k, v) = line.split_once(':')?;
        k.trim()
            .eq_ignore_ascii_case("range")
            .then(|| v.trim().to_owned())
    });

    req_cfg.total_requests.fetch_add(1, Ordering::SeqCst);

    let remaining_fails = req_cfg.fail_first_n.load(Ordering::SeqCst);
    if remaining_fails > 0
        && req_cfg
            .fail_first_n
            .compare_exchange(
                remaining_fails,
                remaining_fails - 1,
                Ordering::SeqCst,
                Ordering::SeqCst,
            )
            .is_ok()
    {
        let resp =
            "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = socket.write_all(resp.as_bytes()).await;
        return;
    }

    let total_len = req_cfg.payload.len();
    let disp = req_cfg
        .filename_header
        .as_deref()
        .map_or_else(String::new, |name| {
            format!("Content-Disposition: attachment; filename=\"{name}\"\r\n")
        });

    if method.eq_ignore_ascii_case("HEAD") {
        let accept = if req_cfg.range_enabled {
            "bytes"
        } else {
            "none"
        };
        let resp = format!(
            "HTTP/1.1 200 OK\r\nAccept-Ranges: {accept}\r\nContent-Length: {total_len}\r\n{disp}Connection: close\r\n\r\n"
        );
        let _ = socket.write_all(resp.as_bytes()).await;
        return;
    }

    if req_cfg.range_enabled
        && let Some(range_val) = range_hdr.as_deref()
        && let Some((start, end)) = parse_byte_range(range_val, total_len)
    {
        req_cfg.range_requests.fetch_add(1, Ordering::SeqCst);
        let slice = &req_cfg.payload[start..=end];
        let header = format!(
            "HTTP/1.1 206 Partial Content\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{total_len}\r\nContent-Length: {}\r\n{disp}Connection: close\r\n\r\n",
            slice.len()
        );
        if socket.write_all(header.as_bytes()).await.is_ok() {
            write_sliced(&mut socket, slice, req_cfg.chunk_delay).await;
        }
        return;
    }

    let header = format!(
        "HTTP/1.1 200 OK\r\nAccept-Ranges: none\r\nContent-Length: {total_len}\r\n{disp}Connection: close\r\n\r\n"
    );
    if socket.write_all(header.as_bytes()).await.is_ok() {
        write_sliced(&mut socket, &req_cfg.payload, req_cfg.chunk_delay).await;
    }
}

fn parse_byte_range(range_val: &str, total_len: usize) -> Option<(usize, usize)> {
    let spec = range_val.strip_prefix("bytes=")?;
    let (s, e) = spec.split_once('-')?;
    let start = s.parse::<usize>().ok()?;
    let end = if e.is_empty() {
        total_len.saturating_sub(1)
    } else {
        e.parse::<usize>().ok()?.min(total_len.saturating_sub(1))
    };
    (start <= end && start < total_len).then_some((start, end))
}

async fn write_sliced(socket: &mut tokio::net::TcpStream, data: &[u8], delay: Duration) {
    for chunk in data.chunks(16 * 1024) {
        if socket.write_all(chunk).await.is_err() {
            return;
        }
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
    }
}

fn deterministic_payload(len: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(len);
    let mut state: u32 = 0x1234_5678;
    for _ in 0..len {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        out.push((state >> 24) as u8);
    }
    out
}

fn sha256_spec(data: &[u8]) -> ChecksumSpec {
    let mut hasher = ChecksumHasher::new(ChecksumKind::Sha256);
    hasher.update(data);
    ChecksumSpec::new(&hasher.finalize(), ChecksumKind::Sha256, true, false).expect("valid sha256")
}

fn temp_test_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("fetchdeck_http_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

#[tokio::test]
async fn multi_chunk_range_download_with_sha256_verification() {
    let payload = Arc::new(deterministic_payload(256 * 1024));
    let expected_spec = sha256_spec(&payload);
    let server = start_mock_server(MockServerConfig {
        payload: Arc::clone(&payload),
        range_enabled: true,
        fail_first_n: AtomicUsize::new(0),
        chunk_delay: Duration::ZERO,
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: Some("bundle.bin".to_owned()),
    })
    .await;

    let dir = temp_test_dir("multi");
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut req = DownloadRequest::new(format!("{}/files/raw", server.base_url), &dir);
    req.max_chunks = 4;
    req.checksum = Some(expected_spec);

    let (_ctrl_tx, ctrl_rx) = watch::channel(DownloadControl::Run);
    let (prog_tx, prog_rx) = watch::channel(DownloadProgress {
        downloaded_bytes: 0,
        total_bytes: None,
        speed_bytes_per_sec: 0,
        active_chunks: 0,
        checkpoint: None,
    });

    let outcome = engine
        .download(req, ctrl_rx, Some(prog_tx))
        .await
        .expect("download ok");

    match outcome {
        DownloadOutcome::Completed {
            final_path,
            total_bytes,
            checksum,
        } => {
            assert_eq!(total_bytes, payload.len() as u64);
            assert_eq!(
                final_path.file_name().and_then(|n| n.to_str()),
                Some("bundle.bin")
            );
            assert!(checksum.as_ref().is_some_and(ChecksumResult::matches));
            let disk = std::fs::read(&final_path).expect("read final");
            assert_eq!(disk, *payload);
            assert!(!dir.join("bundle.bin.part").exists());
        }
        other => panic!("expected Completed, got {other:?}"),
    }

    assert!(
        server.cfg.range_requests.load(Ordering::SeqCst) >= 4,
        "expected at least 4 range requests"
    );
    assert_eq!(prog_rx.borrow().downloaded_bytes, payload.len() as u64);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn pause_persist_in_turso_and_resume_completes_cleanly() {
    let payload = Arc::new(deterministic_payload(256 * 1024));
    let expected_spec = sha256_spec(&payload);
    let server = start_mock_server(MockServerConfig {
        payload: Arc::clone(&payload),
        range_enabled: true,
        fail_first_n: AtomicUsize::new(0),
        chunk_delay: Duration::from_millis(25),
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: None,
    })
    .await;

    let dir = temp_test_dir("pause_resume");
    let db_path = dir.join("queue.db");
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let url = format!("{}/archive.iso", server.base_url);

    let (ctrl_tx, ctrl_rx) = watch::channel(DownloadControl::Run);
    let (prog_tx, mut prog_rx) = watch::channel(DownloadProgress {
        downloaded_bytes: 0,
        total_bytes: None,
        speed_bytes_per_sec: 0,
        active_chunks: 0,
        checkpoint: None,
    });

    let mut req = DownloadRequest::new(&url, &dir);
    req.max_chunks = 4;
    req.checksum = Some(expected_spec.clone());

    let engine_clone = engine.clone();
    let dl_task =
        tokio::spawn(async move { engine_clone.download(req, ctrl_rx, Some(prog_tx)).await });

    // Wait until at least one chunk has written bytes, then pause.
    while prog_rx.borrow().downloaded_bytes == 0 {
        prog_rx.changed().await.expect("progress update");
    }
    ctrl_tx.send(DownloadControl::Pause).expect("send pause");

    let first_outcome = dl_task.await.expect("join").expect("paused ok");
    let snapshot = match first_outcome {
        DownloadOutcome::Paused {
            part_path,
            snapshot,
        } => {
            assert!(part_path.exists());
            assert_ne!(snapshot.marked_areas.len(), 0);
            snapshot
        }
        other => panic!("expected Paused, got {other:?}"),
    };

    let loaded_snapshot = persist_and_reload_snapshot(
        &db_path,
        &dir,
        &url,
        payload.len() as u64,
        &expected_spec,
        snapshot,
    )
    .await;

    let mut resume_req = DownloadRequest::new(&url, &dir);
    resume_req.max_chunks = 4;
    resume_req.checksum = Some(expected_spec);
    resume_req.resume_snapshot = Some(loaded_snapshot);

    let (_ctrl_tx2, ctrl_rx2) = watch::channel(DownloadControl::Run);
    let resumed_outcome = engine
        .download(resume_req, ctrl_rx2, None)
        .await
        .expect("resume ok");

    match resumed_outcome {
        DownloadOutcome::Completed {
            final_path,
            total_bytes,
            checksum,
        } => {
            assert_eq!(total_bytes, payload.len() as u64);
            assert!(checksum.as_ref().is_some_and(ChecksumResult::matches));
            assert_eq!(std::fs::read(&final_path).expect("read"), *payload);
        }
        other => panic!("expected Completed on resume, got {other:?}"),
    }

    let _ = std::fs::remove_dir_all(&dir);
}

async fn persist_and_reload_snapshot(
    db_path: &std::path::Path,
    dir: &std::path::Path,
    url: &str,
    total_len: u64,
    expected_spec: &ChecksumSpec,
    snapshot: fetchdeck_core::engine::byte_map::ByteRangeSnapshot,
) -> fetchdeck_core::engine::byte_map::ByteRangeSnapshot {
    {
        let store = QueueStore::open_local(db_path).await.expect("open db");
        store
            .upsert_package(&DownloadPackageRecord {
                id: "pkg-1".to_owned(),
                name: "Test".to_owned(),
                download_folder: dir.to_string_lossy().into_owned(),
                comment: None,
                created_at: 1,
                sort_order: 0,
                passwords: Vec::new(),
            })
            .await
            .expect("upsert pkg");
        store
            .upsert_item(&DownloadItemRecord {
                id: "item-1".to_owned(),
                package_id: "pkg-1".to_owned(),
                url: url.to_owned(),
                host: "127.0.0.1".to_owned(),
                filename: "archive.iso".to_owned(),
                final_size: Some(total_len),
                status: DownloadStatus::Paused,
                priority: 0,
                enabled: true,
                auto_extract: None,
                checksum_spec: Some(expected_spec.clone()),
                byte_map: Some(snapshot),
                retries: 0,
                last_error: None,
                created_at: 1,
                updated_at: 2,
            })
            .await
            .expect("upsert item");
    }
    let reopened = QueueStore::open_local(db_path).await.expect("reopen db");
    reopened
        .load_byte_map("item-1")
        .await
        .expect("load map")
        .expect("snapshot present")
}

#[tokio::test]
async fn non_range_server_falls_back_to_single_stream() {
    let payload = Arc::new(deterministic_payload(128 * 1024));
    let server = start_mock_server(MockServerConfig {
        payload: Arc::clone(&payload),
        range_enabled: false,
        fail_first_n: AtomicUsize::new(0),
        chunk_delay: Duration::ZERO,
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: None,
    })
    .await;

    let dir = temp_test_dir("non_range");
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut req = DownloadRequest::new(format!("{}/single.dat", server.base_url), &dir);
    req.max_chunks = 4;

    let (_tx, rx) = watch::channel(DownloadControl::Run);
    let outcome = engine.download(req, rx, None).await.expect("download ok");

    match outcome {
        DownloadOutcome::Completed {
            final_path,
            total_bytes,
            ..
        } => {
            assert_eq!(total_bytes, payload.len() as u64);
            assert_eq!(std::fs::read(&final_path).expect("read"), *payload);
        }
        other => panic!("expected Completed, got {other:?}"),
    }
    assert_eq!(server.cfg.range_requests.load(Ordering::SeqCst), 0);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn transient_503_retries_and_succeeds() {
    let payload = Arc::new(deterministic_payload(96 * 1024));
    let server = start_mock_server(MockServerConfig {
        payload: Arc::clone(&payload),
        range_enabled: true,
        fail_first_n: AtomicUsize::new(2),
        chunk_delay: Duration::ZERO,
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: None,
    })
    .await;

    let dir = temp_test_dir("retry_503");
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut req = DownloadRequest::new(format!("{}/flaky.bin", server.base_url), &dir);
    req.max_chunks = 2;
    req.retry_policy = RetryPolicy {
        max_retries: 4,
        initial_backoff: Duration::from_millis(10),
        max_backoff: Duration::from_millis(50),
    };

    let (_tx, rx) = watch::channel(DownloadControl::Run);
    let outcome = engine
        .download(req, rx, None)
        .await
        .expect("retries should succeed");

    match outcome {
        DownloadOutcome::Completed {
            final_path,
            total_bytes,
            ..
        } => {
            assert_eq!(total_bytes, payload.len() as u64);
            assert_eq!(std::fs::read(&final_path).expect("read"), *payload);
        }
        other => panic!("expected Completed, got {other:?}"),
    }
    assert!(server.cfg.total_requests.load(Ordering::SeqCst) >= 3);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn checksum_mismatch_rejects_and_preserves_part_file() {
    let payload = Arc::new(deterministic_payload(64 * 1024));
    let wrong_spec =
        ChecksumSpec::new(&"0".repeat(64), ChecksumKind::Sha256, true, false).expect("valid hex");
    let server = start_mock_server(MockServerConfig {
        payload: Arc::clone(&payload),
        range_enabled: true,
        fail_first_n: AtomicUsize::new(0),
        chunk_delay: Duration::ZERO,
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: None,
    })
    .await;

    let dir = temp_test_dir("bad_hash");
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut req = DownloadRequest::new(format!("{}/corrupt.bin", server.base_url), &dir);
    req.checksum = Some(wrong_spec);

    let (_tx, rx) = watch::channel(DownloadControl::Run);
    let err = engine
        .download(req, rx, None)
        .await
        .expect_err("expected checksum error");

    assert!(matches!(err, DownloadError::ChecksumMismatch { .. }));
    assert!(dir.join("corrupt.bin.part").exists());
    assert!(!dir.join("corrupt.bin").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn collision_policy_auto_rename_skip_and_overwrite() {
    let payload = Arc::new(deterministic_payload(32 * 1024));
    let server = start_mock_server(MockServerConfig {
        payload: Arc::clone(&payload),
        range_enabled: true,
        fail_first_n: AtomicUsize::new(0),
        chunk_delay: Duration::ZERO,
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: None,
    })
    .await;

    let dir = temp_test_dir("collision");
    std::fs::write(dir.join("doc.txt"), b"existing").expect("seed file");
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let url = format!("{}/doc.txt", server.base_url);

    // AutoRename -> doc (1).txt
    let mut req_auto = DownloadRequest::new(&url, &dir);
    req_auto.collision_policy = CollisionPolicy::AutoRename;
    let (_t1, r1) = watch::channel(DownloadControl::Run);
    match engine.download(req_auto, r1, None).await.expect("auto ok") {
        DownloadOutcome::Completed { final_path, .. } => {
            assert_eq!(
                final_path.file_name().and_then(|n| n.to_str()),
                Some("doc (1).txt")
            );
            assert_eq!(std::fs::read(&final_path).expect("read"), *payload);
        }
        other => panic!("expected Completed, got {other:?}"),
    }

    // Skip -> Skipped(doc.txt)
    let mut req_skip = DownloadRequest::new(&url, &dir);
    req_skip.collision_policy = CollisionPolicy::Skip;
    let (_t2, r2) = watch::channel(DownloadControl::Run);
    match engine.download(req_skip, r2, None).await.expect("skip ok") {
        DownloadOutcome::Skipped { existing_path } => {
            assert_eq!(existing_path, dir.join("doc.txt"));
            assert_eq!(std::fs::read(&existing_path).expect("read"), b"existing");
        }
        other => panic!("expected Skipped, got {other:?}"),
    }

    // Overwrite -> replaces doc.txt
    let mut req_over = DownloadRequest::new(&url, &dir);
    req_over.collision_policy = CollisionPolicy::Overwrite;
    let (_t3, r3) = watch::channel(DownloadControl::Run);
    match engine.download(req_over, r3, None).await.expect("over ok") {
        DownloadOutcome::Completed { final_path, .. } => {
            assert_eq!(final_path, dir.join("doc.txt"));
            assert_eq!(std::fs::read(&final_path).expect("read"), *payload);
        }
        other => panic!("expected Completed, got {other:?}"),
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn bandwidth_limiter_throttles_and_speed_meter_reports() {
    let limiter = BandwidthLimiter::new(Some(64 * 1024));
    let meter = SpeedMeter::new();

    let start = Instant::now();
    for _ in 0..8 {
        limiter.acquire(8 * 1024).await;
        meter.record(8 * 1024);
    }
    let elapsed = start.elapsed();

    // 64 KiB total with 16 KiB initial burst => ~48 KiB throttled at 64 KiB/s (~750ms).
    assert!(
        elapsed >= Duration::from_millis(450),
        "expected throttling delay >= 450ms, got {elapsed:?}"
    );
    assert_eq!(meter.total_bytes(), 64 * 1024);
    assert!(meter.bytes_per_sec() > 0);
}

fn encrypt_aes128_ctr(plain: &[u8], key: &[u8; 16], iv: &[u8; 16]) -> Vec<u8> {
    let mut out = plain.to_vec();
    let mut cipher = ctr::Ctr128BE::<Aes128>::new(key.into(), iv.into());
    cipher.apply_keystream(&mut out);
    out
}

#[tokio::test]
async fn multi_chunk_aes_ctr_download_matches_plaintext() {
    let plaintext = deterministic_payload(100_003);
    let key = [0x42u8; 16];
    let iv = [
        0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0, 0, 0, 0, 0, 0, 0, 0,
    ];
    let ciphertext = Arc::new(encrypt_aes128_ctr(&plaintext, &key, &iv));
    let expected_spec = sha256_spec(&plaintext);

    let server = start_mock_server(MockServerConfig {
        payload: ciphertext,
        range_enabled: true,
        fail_first_n: AtomicUsize::new(0),
        chunk_delay: Duration::ZERO,
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: Some("secret.bin".to_owned()),
    })
    .await;

    let dir = temp_test_dir("ctr_multi");
    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut req = DownloadRequest::new(format!("{}/files/enc", server.base_url), &dir);
    req.max_chunks = 4;
    req.checksum = Some(expected_spec);
    req.cipher = Some(CtrCipher::new(key, iv));

    let (_ctrl_tx, ctrl_rx) = watch::channel(DownloadControl::Run);
    let outcome = engine
        .download(req, ctrl_rx, None)
        .await
        .expect("ctr download ok");

    match outcome {
        DownloadOutcome::Completed {
            final_path,
            total_bytes,
            checksum,
        } => {
            assert_eq!(total_bytes, plaintext.len() as u64);
            assert!(checksum.as_ref().is_some_and(ChecksumResult::matches));
            assert_eq!(std::fs::read(&final_path).expect("read final"), plaintext);
        }
        other => panic!("expected Completed, got {other:?}"),
    }
    assert!(server.cfg.range_requests.load(Ordering::SeqCst) >= 4);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn aes_ctr_resume_from_unaligned_offset_matches_plaintext() {
    let plaintext = deterministic_payload(100_003);
    let key = [0x99u8; 16];
    let iv = [
        0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x01, 0x02, 0, 0, 0, 0, 0, 0, 0, 0,
    ];
    let ciphertext = Arc::new(encrypt_aes128_ctr(&plaintext, &key, &iv));

    let server = start_mock_server(MockServerConfig {
        payload: ciphertext,
        range_enabled: true,
        fail_first_n: AtomicUsize::new(0),
        chunk_delay: Duration::ZERO,
        range_requests: AtomicUsize::new(0),
        total_requests: AtomicUsize::new(0),
        filename_header: None,
    })
    .await;

    let dir = temp_test_dir("ctr_resume");
    let cut: usize = 50_001; // Intentionally not 16-byte aligned.
    let part_path = dir.join("resumed.bin.part");
    std::fs::write(&part_path, &plaintext[..cut]).expect("seed partial plaintext");

    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut req = DownloadRequest::new(format!("{}/resumed.bin", server.base_url), &dir);
    req.max_chunks = 4;
    req.cipher = Some(CtrCipher::new(key, iv));
    req.resume_snapshot = Some(ByteRangeSnapshot {
        final_size: Some(plaintext.len() as u64),
        marked_areas: vec![(0, (cut - 1) as u64)],
    });

    let (_ctrl_tx, ctrl_rx) = watch::channel(DownloadControl::Run);
    let outcome = engine
        .download(req, ctrl_rx, None)
        .await
        .expect("ctr resume ok");

    match outcome {
        DownloadOutcome::Completed {
            final_path,
            total_bytes,
            ..
        } => {
            assert_eq!(total_bytes, plaintext.len() as u64);
            assert_eq!(std::fs::read(&final_path).expect("read final"), plaintext);
        }
        other => panic!("expected Completed, got {other:?}"),
    }
    let _ = std::fs::remove_dir_all(&dir);
}
