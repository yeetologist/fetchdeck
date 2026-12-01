//! End-to-end HLS download against a loopback HTTP server (master playlist, AES-128 segments).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use fetchdeck_core::crypto::aes128_cbc_encrypt_nopad;
use fetchdeck_core::engine::http::{
    DownloadControl, DownloadOutcome, DownloadRequest, HttpDownloadEngine,
};
use fetchdeck_core::engine::throttle::BandwidthLimiter;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::watch;

type Routes = HashMap<String, (String, Vec<u8>)>;

struct Server {
    base_url: String,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn start_server(routes: Routes) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind loopback");
    let addr = listener.local_addr().expect("local addr");
    let routes = Arc::new(routes);
    let task = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let routes = Arc::clone(&routes);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let mut filled = 0usize;
                while filled < buf.len() {
                    let Ok(n) = socket.read(&mut buf[filled..]).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    filled += n;
                    if buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") {
                        break;
                    }
                }
                let head = String::from_utf8_lossy(&buf[..filled]).into_owned();
                let path = head.split_whitespace().nth(1).unwrap_or("/").to_owned();
                let response = match routes.get(&path) {
                    Some((content_type, body)) => format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    )
                    .into_bytes()
                    .into_iter()
                    .chain(body.iter().copied())
                    .collect::<Vec<u8>>(),
                    None => b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        .to_vec(),
                };
                let _ = socket.write_all(&response).await;
            });
        }
    });
    Server {
        base_url: format!("http://{addr}"),
        task,
    }
}

fn unique_dir(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!(
        "fetchdeck-hls-{label}-{}-{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn segment_iv(sequence: u64) -> [u8; 16] {
    let mut iv = [0u8; 16];
    iv[8..].copy_from_slice(&sequence.to_be_bytes());
    iv
}

fn routes(base_key: [u8; 16], seg0: &[u8], seg1: &[u8]) -> Routes {
    let master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=320x180\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nv/index.m3u8\n"
        .to_owned();
    let low = "#EXTM3U\n#EXTINF:4.0,\nlow.ts\n#EXT-X-ENDLIST\n".to_owned();
    let media = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:5\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:4.0,\ns0.ts\n#EXTINF:4.0,\ns1.ts\n#EXT-X-ENDLIST\n"
        .to_owned();
    let encrypted = |plain: &[u8], sequence: u64| {
        aes128_cbc_encrypt_nopad(plain, &base_key, &segment_iv(sequence)).expect("encrypt")
    };
    let mut map = HashMap::new();
    let text = |body: String| {
        (
            "application/vnd.apple.mpegurl".to_owned(),
            body.into_bytes(),
        )
    };
    map.insert("/master.m3u8".to_owned(), text(master));
    map.insert("/low.m3u8".to_owned(), text(low));
    map.insert("/v/index.m3u8".to_owned(), text(media));
    map.insert(
        "/v/key.bin".to_owned(),
        ("application/octet-stream".to_owned(), base_key.to_vec()),
    );
    map.insert(
        "/v/s0.ts".to_owned(),
        ("video/mp2t".to_owned(), encrypted(seg0, 5)),
    );
    map.insert(
        "/v/s1.ts".to_owned(),
        ("video/mp2t".to_owned(), encrypted(seg1, 6)),
    );
    map
}

#[tokio::test]
async fn downloads_encrypted_hls_stream_into_a_ts_file() {
    let seg0: Vec<u8> = (0..32u8).map(|b| b.wrapping_mul(5)).collect();
    let seg1: Vec<u8> = (0..48u8).map(|b| b.wrapping_add(11)).collect();
    let key = [0x42u8; 16];
    let server = start_server(routes(key, &seg0, &seg1)).await;
    let dir = unique_dir("basic");

    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let mut request = DownloadRequest::new(format!("{}/master.m3u8", server.base_url), &dir);
    request.filename = Some("clip.mp4".to_owned());
    let (_stop, control) = watch::channel(DownloadControl::Run);
    let outcome = engine
        .download_hls(request, control, None)
        .await
        .expect("hls download");

    let DownloadOutcome::Completed {
        final_path,
        total_bytes,
        ..
    } = outcome
    else {
        panic!("expected a completed download, got {outcome:?}");
    };
    assert_eq!(
        final_path.extension().and_then(|ext| ext.to_str()),
        Some("ts"),
        "{}",
        final_path.display()
    );
    let mut expected = seg0.clone();
    expected.extend_from_slice(&seg1);
    let written = tokio::fs::read(&final_path).await.expect("read output");
    assert_eq!(written, expected);
    assert_eq!(total_bytes, u64::try_from(expected.len()).expect("len"));

    let sidecar = PathBuf::from(format!("{}.part.hls", final_path.display()));
    assert!(!sidecar.exists(), "sidecar must be deleted on success");

    let _ = std::fs::remove_dir_all(&dir);
    drop(server);
}

#[tokio::test]
async fn a_paused_control_never_writes_a_final_file() {
    let seg0 = vec![1u8; 32];
    let seg1 = vec![2u8; 32];
    let server = start_server(routes([0x24; 16], &seg0, &seg1)).await;
    let dir = unique_dir("paused");

    let engine = HttpDownloadEngine::new(BandwidthLimiter::new(None)).expect("engine");
    let request = DownloadRequest::new(format!("{}/master.m3u8", server.base_url), &dir);
    let (_stop, control) = watch::channel(DownloadControl::Pause);
    let outcome = engine
        .download_hls(request, control, None)
        .await
        .expect("paused");

    assert!(
        matches!(outcome, DownloadOutcome::Paused { .. }),
        "expected a pause, got {outcome:?}"
    );
    let mut entries = std::fs::read_dir(&dir).expect("read dir");
    assert!(
        entries.next().is_none(),
        "a pause before the first segment must not create files"
    );

    let _ = std::fs::remove_dir_all(&dir);
    drop(server);
}
