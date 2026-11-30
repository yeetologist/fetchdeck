//! Click'n'Load listener tests (ADR-032); all traffic stays on loopback.

use std::net::SocketAddr;

use aes::Aes128;
use aes::cipher::{BlockEncryptMut, KeyIvInit, block_padding::NoPadding};
use base64::Engine;
use fetchdeck_core::client::CoreClient;
use fetchdeck_core::storage::QueueStore;
use fetchdeck_server::clicknload::{serve_clicknload, serve_clicknload_on};
use reqwest::{Client, StatusCode};

async fn make_core() -> CoreClient {
    let store = QueueStore::open_in_memory().await.expect("in-memory store");
    CoreClient::new(store, None).await.expect("core client")
}

async fn spawn_clicknload(core: CoreClient) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind listener");
    let addr = listener.local_addr().expect("local addr");
    let handle = tokio::spawn(async move {
        let _ = serve_clicknload(core, listener).await;
    });
    (format!("http://{addr}"), handle)
}

fn encrypt(key: [u8; 16], text: &str) -> String {
    let mut padded = text.as_bytes().to_vec();
    while !padded.len().is_multiple_of(16) {
        padded.push(0);
    }
    let encryptor = cbc::Encryptor::<Aes128>::new_from_slices(&key, &key).expect("cipher");
    let ciphertext = encryptor.encrypt_padded_vec_mut::<NoPadding>(&padded);
    base64::engine::general_purpose::STANDARD.encode(ciphertext)
}

fn key_function(key: [u8; 16]) -> String {
    format!("function f(){{ return '{}'; }}", hex::encode(key))
}

#[tokio::test]
async fn serves_jdcheck_and_crossdomain() {
    let core = make_core().await;
    let (base, server) = spawn_clicknload(core).await;
    let client = Client::new();

    let body = client
        .get(format!("{base}/jdcheck.js"))
        .send()
        .await
        .expect("get jdcheck")
        .text()
        .await
        .expect("body");
    assert_eq!(body, "jdownloader=true;\n");

    let policy = client
        .get(format!("{base}/crossdomain.xml"))
        .send()
        .await
        .expect("get crossdomain")
        .text()
        .await
        .expect("body");
    assert!(
        policy.contains("<allow-access-from domain=\"*\""),
        "{policy}"
    );

    server.abort();
}

#[tokio::test]
async fn plain_add_stages_every_url() {
    let core = make_core().await;
    let (base, server) = spawn_clicknload(core.clone()).await;
    let client = Client::new();

    let urls = "http://example.invalid/one\nhttp://example.invalid/two";
    let resp = client
        .post(format!("{base}/flash/add"))
        .form(&[("urls", urls), ("package", "ignored")])
        .send()
        .await
        .expect("post add");
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.text().await.expect("body"), "success\r\n");

    let staged = core.link_grabber().await.expect("linkgrabber");
    let staged_urls: Vec<_> = staged.iter().map(|row| row.link.url.as_str()).collect();
    assert!(
        staged_urls.contains(&"http://example.invalid/one"),
        "{staged_urls:?}"
    );
    assert!(
        staged_urls.contains(&"http://example.invalid/two"),
        "{staged_urls:?}"
    );

    server.abort();
}

#[tokio::test]
async fn crypted_add_decrypts_with_the_evaluated_key() {
    let core = make_core().await;
    let (base, server) = spawn_clicknload(core.clone()).await;
    let client = Client::new();

    let key = [0x42u8; 16];
    let plain = "http://example.invalid/crypted-a\nhttp://example.invalid/crypted-b";
    let resp = client
        .post(format!("{base}/flash/addcrypted2"))
        .form(&[
            ("crypted", encrypt(key, plain).as_str()),
            ("jk", key_function(key).as_str()),
        ])
        .send()
        .await
        .expect("post crypted");
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.text().await.expect("body"), "success\r\n");

    let staged = core.link_grabber().await.expect("linkgrabber");
    let staged_urls: Vec<_> = staged.iter().map(|row| row.link.url.as_str()).collect();
    assert!(
        staged_urls.contains(&"http://example.invalid/crypted-a"),
        "{staged_urls:?}"
    );
    assert!(
        staged_urls.contains(&"http://example.invalid/crypted-b"),
        "{staged_urls:?}"
    );

    server.abort();
}

#[tokio::test]
async fn failing_key_function_is_rejected_without_adding() {
    let core = make_core().await;
    let (base, server) = spawn_clicknload(core.clone()).await;
    let client = Client::new();

    let key = [0x42u8; 16];
    let resp = client
        .post(format!("{base}/flash/addcrypted2"))
        .form(&[
            (
                "crypted",
                encrypt(key, "http://example.invalid/never").as_str(),
            ),
            ("jk", "function f(){ throw new Error('no key'); }"),
        ])
        .send()
        .await
        .expect("post crypted");
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_eq!(resp.text().await.expect("body"), "failed\r\n");
    let staged = core.link_grabber().await.expect("linkgrabber");
    assert!(staged.is_empty(), "{staged:?}");

    server.abort();
}

#[tokio::test]
async fn bad_base64_is_rejected() {
    let core = make_core().await;
    let (base, server) = spawn_clicknload(core.clone()).await;
    let client = Client::new();

    let resp = client
        .post(format!("{base}/flash/addcrypted2"))
        .form(&[
            ("crypted", "not-base64!!"),
            ("jk", "function f(){ return '00'; }"),
        ])
        .send()
        .await
        .expect("post crypted");
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_eq!(resp.text().await.expect("body"), "failed\r\n");

    server.abort();
}

#[tokio::test]
async fn busy_port_returns_an_error_without_panicking() {
    let core = make_core().await;
    let taken = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind first");
    let addr: SocketAddr = taken.local_addr().expect("addr");

    let result = serve_clicknload_on(core, addr).await;
    assert!(result.is_err(), "{result:?}");
    assert_eq!(
        result.expect_err("bind error").kind(),
        std::io::ErrorKind::AddrInUse
    );

    drop(taken);
}
