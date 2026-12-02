//! Plugin `http.fetch` goes through the host's proxy selector, live (ADR-032).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use fetchdeck_plugin_rt::{HostConfig, OnlineState, ProxySelector, QuickJsHost};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// Mock HTTP proxy that answers every request itself and records the absolute-form target.
async fn proxy_server() -> (Url, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let proxy =
        Url::parse(&format!("http://{}", listener.local_addr().expect("addr"))).expect("proxy url");
    let seen = Arc::new(Mutex::new(Vec::new()));
    let targets = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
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
                    seen.push(target);
                }
                let response = format!(
                    "HTTP/1.1 200 OK\r\ncontent-length: 42\r\nx-name: movie.mkv\r\nconnection: close\r\n\r\n{}",
                    if head { "" } else { "movie.mkv\n" }
                );
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    (proxy, seen)
}

#[tokio::test]
async fn selector_routes_plugin_fetches_and_can_be_changed_live() {
    let (proxy, seen) = proxy_server().await;
    let config = HostConfig {
        call_timeout: Duration::from_secs(5),
        memory_limit: 16 * 1024 * 1024,
        allow_private_network: true,
        ..HostConfig::default()
    };
    let host = QuickJsHost::new(fixtures(), config).await;
    // Port 9 is closed: only the proxy can answer.
    let url = "http://127.0.0.1:9/file";

    let direct = host.check_online(url).await;
    assert!(
        direct.is_err(),
        "without a selector the fetch must fail: {direct:?}"
    );

    let target = proxy.clone();
    let selector: ProxySelector = Arc::new(move |_| Some(target.clone()));
    host.set_proxy_selector(Some(selector));
    let online = host.check_online(url).await.expect("through proxy");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("movie.mkv"));
    assert_eq!(online.size_bytes, Some(42));
    assert_eq!(
        seen.lock().expect("seen").as_slice(),
        ["http://127.0.0.1:9/file".to_owned()]
    );

    host.set_proxy_selector(None);
    let again = host.check_online(url).await;
    assert!(again.is_err(), "cleared selector still proxied");
}
