use std::path::Path;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::routing::get;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use ed25519_dalek::{Signer, SigningKey};
use fetchdeck_core::client::CoreClient;
use fetchdeck_core::storage::QueueStore;
use fetchdeck_core::updater::{PluginChannel, UpdateReport};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use fetchdeck_server::router;
use reqwest::Url;
use serde_json::json;
use sha2::{Digest, Sha256};

const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

async fn serve(app: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    base
}

/// Serves a one-bundle signed channel and returns it.
async fn mock_channel(file: &'static str, bundle: String) -> PluginChannel {
    let key = SigningKey::from_bytes(&[7; 32]);
    let index = serde_json::to_vec(&json!({ "schema": 1, "sequence": 1, "plugins": [{
        "file": file, "id": file, "version": "0.1.0", "size": bundle.len(),
        "sha256": hex::encode(Sha256::digest(&bundle)) }] }))
    .expect("json");
    let sig = STANDARD.encode(key.sign(&index).to_bytes());
    let app = Router::new()
        .route("/plugins/index.json", get(move || async move { index }))
        .route("/plugins/index.json.sig", get(move || async move { sig }))
        .route(
            &format!("/plugins/{file}"),
            get(move || async move { bundle }),
        );
    let base = serve(app).await;
    PluginChannel {
        index_url: Url::parse(&format!("{base}/plugins/index.json")).expect("url"),
        public_key: key.verifying_key().to_bytes(),
    }
}

#[tokio::test]
async fn remote_update_plugins_runs_on_the_server_core() {
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures/test-hoster.js");
    let bundle = std::fs::read_to_string(fixture).expect("fixture");
    let channel = mock_channel("test-hoster.js", bundle).await;

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_server_plugins_{nanos}"));
    std::fs::create_dir_all(&dir).expect("dir");
    let host = Arc::new(QuickJsHost::new(dir.clone(), HostConfig::default()).await);
    let store = QueueStore::open_in_memory().await.expect("store");
    let core = CoreClient::new(store, Some(Arc::clone(&host)))
        .await
        .expect("core");
    core.set_plugin_channel(channel);
    let base = serve(router(core, TOKEN.to_owned())).await;

    let remote = CoreClient::connect(Url::parse(&base).expect("url"), TOKEN.to_owned())
        .await
        .expect("connect");
    let report = remote.update_plugins().await.expect("first update");
    assert_eq!(report.installed, ["test-hoster.js"]);
    assert_eq!(host.list().await.len(), 1);
    let again = remote.update_plugins().await.expect("second update");
    assert_eq!(again, UpdateReport::default());

    let unauthorized = reqwest::Client::new()
        .post(format!("{base}/v1/plugins/update"))
        .send()
        .await
        .expect("send");
    assert_eq!(unauthorized.status(), reqwest::StatusCode::UNAUTHORIZED);
    let _ = std::fs::remove_dir_all(dir);
}
