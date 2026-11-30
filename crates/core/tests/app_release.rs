use std::sync::{Arc, Mutex};

use fetchdeck_core::updater::latest_release;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

/// Answers every request with `status` and `body`, recording the raw request text.
async fn server(status: &'static str, body: String, seen: Arc<Mutex<Vec<String>>>) -> Url {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!(
        "http://{}/releases/latest",
        listener.local_addr().expect("addr")
    );
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let mut buf = vec![0u8; 4096];
            let n = socket.read(&mut buf).await.unwrap_or(0);
            seen.lock()
                .expect("lock")
                .push(String::from_utf8_lossy(&buf[..n]).to_lowercase());
            let head = format!(
                "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            let _ = socket.write_all(head.as_bytes()).await;
            let _ = socket.write_all(body.as_bytes()).await;
        }
    });
    Url::parse(&base).expect("url")
}

fn release(tag: &str) -> String {
    format!(
        r#"{{"tag_name":"{tag}","html_url":"https://example.test/releases/{tag}","assets":[]}}"#
    )
}

#[tokio::test]
async fn latest_release_reports_only_newer_versions() {
    let http = reqwest::Client::new();
    let seen = Arc::new(Mutex::new(Vec::new()));

    let url = server("200 OK", release("v99.0.0"), Arc::clone(&seen)).await;
    let found = latest_release(&http, &url).await.expect("newer");
    let found = found.expect("some");
    assert_eq!(found.version, "99.0.0");
    assert_eq!(found.url, "https://example.test/releases/v99.0.0");

    let same = format!("v{}", env!("CARGO_PKG_VERSION"));
    let url = server("200 OK", release(&same), Arc::clone(&seen)).await;
    assert_eq!(latest_release(&http, &url).await.expect("same"), None);

    let url = server("404 Not Found", String::new(), Arc::clone(&seen)).await;
    assert_eq!(latest_release(&http, &url).await.expect("404"), None);

    let seen = seen.lock().expect("lock");
    assert_eq!(seen.len(), 3);
    for req in seen.iter() {
        assert!(req.contains("user-agent: fetchdeck/"), "{req}");
        assert!(req.contains("accept: application/vnd.github+json"), "{req}");
    }
}
