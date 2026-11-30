use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use ed25519_dalek::{Signer, SigningKey};
use fetchdeck_core::client::CoreClient;
use fetchdeck_core::storage::QueueStore;
use fetchdeck_core::updater::{PluginChannel, UpdateReport, update_plugins};
use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

type Files = Arc<Mutex<HashMap<String, Vec<u8>>>>;

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    std::env::temp_dir().join(format!("fetchdeck_updater_{tag}_{nanos}"))
}

/// Serves whatever is currently in `files` by request path; 404 otherwise.
async fn server(files: Files) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let files = Arc::clone(&files);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = req.split_whitespace().nth(1).unwrap_or("/");
                let body = files.lock().expect("lock").get(path).cloned();
                let head = match &body {
                    Some(b) => format!(
                        "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                        b.len()
                    ),
                    None => {
                        "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
                            .to_owned()
                    }
                };
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(&body.unwrap_or_default()).await;
            });
        }
    });
    base
}

struct MockChannel {
    files: Files,
    channel: PluginChannel,
    key: SigningKey,
}

impl MockChannel {
    async fn new() -> Self {
        let files = Files::default();
        let base = server(Arc::clone(&files)).await;
        let key = SigningKey::from_bytes(&[7; 32]);
        let channel = PluginChannel {
            index_url: Url::parse(&format!("{base}/plugins/index.json")).expect("url"),
            public_key: key.verifying_key().to_bytes(),
        };
        Self {
            files,
            channel,
            key,
        }
    }

    /// Publishes `bundles` (file, body, minHostApi) plus a signed index with `sequence`.
    fn publish(&self, sequence: u64, bundles: &[(&str, &str, u32)]) {
        let mut files = self.files.lock().expect("lock");
        files.clear();
        let plugins: Vec<_> = bundles
            .iter()
            .map(|(file, body, min)| {
                files.insert(format!("/plugins/{file}"), body.as_bytes().to_vec());
                json!({ "file": file, "id": file, "version": "0.1.0", "size": body.len(),
                    "sha256": hex::encode(Sha256::digest(body)), "minHostApi": min })
            })
            .collect();
        let index =
            serde_json::to_vec(&json!({ "schema": 1, "sequence": sequence, "plugins": plugins }))
                .expect("json");
        let sig = STANDARD.encode(self.key.sign(&index).to_bytes());
        files.insert("/plugins/index.json".into(), index);
        files.insert("/plugins/index.json.sig".into(), sig.into_bytes());
    }

    fn set(&self, path: &str, body: &[u8]) {
        self.files
            .lock()
            .expect("lock")
            .insert(path.into(), body.to_vec());
    }

    async fn run(&self, dir: &Path) -> Result<UpdateReport, fetchdeck_core::updater::UpdateError> {
        update_plugins(&reqwest::Client::new(), &self.channel, dir).await
    }
}

fn read(dir: &Path, file: &str) -> Option<String> {
    std::fs::read_to_string(dir.join(file)).ok()
}

#[tokio::test]
async fn installs_updates_and_removes_only_its_own_files() {
    let ch = MockChannel::new().await;
    let dir = temp_dir("flow");
    ch.publish(
        10,
        &[("a.js", "A1", 1), ("b.js", "B1", 1), ("new.js", "N", 3)],
    );
    let report = ch.run(&dir).await.expect("fresh install");
    assert_eq!(report.installed, ["a.js", "b.js"]);
    assert_eq!(report.skipped, ["new.js"]);
    assert!(read(&dir, "new.js").is_none());
    let state: serde_json::Value =
        serde_json::from_str(&read(&dir, ".installed.json").expect("state")).expect("json");
    assert_eq!(state, json!({ "sequence": 10, "files": ["a.js", "b.js"] }));

    ch.publish(10, &[("a.js", "A2", 1), ("b.js", "B1", 1)]);
    let report = ch.run(&dir).await.expect("update");
    assert_eq!(report.updated, ["a.js"]);
    assert!(report.installed.is_empty() && report.removed.is_empty());
    assert_eq!(read(&dir, "a.js").as_deref(), Some("A2"));

    std::fs::write(dir.join("mine.js"), "user").expect("write");
    ch.publish(11, &[("a.js", "A2", 1)]);
    let report = ch.run(&dir).await.expect("removal");
    assert_eq!(report.removed, ["b.js"]);
    assert!(read(&dir, "b.js").is_none());
    assert_eq!(read(&dir, "mine.js").as_deref(), Some("user"));

    ch.publish(5, &[("a.js", "A3", 1)]);
    assert!(ch.run(&dir).await.is_err(), "older sequence");
    assert_eq!(read(&dir, "a.js").as_deref(), Some("A2"));

    ch.publish(12, &[("a.js", "A4", 1)]);
    ch.set("/plugins/a.js", b"tampered");
    assert!(ch.run(&dir).await.is_err(), "bad bundle hash");
    assert_eq!(read(&dir, "a.js").as_deref(), Some("A2"));
}

#[tokio::test]
async fn rejected_index_writes_nothing() {
    let ch = MockChannel::new().await;
    let dir = temp_dir("bad_sig");
    ch.publish(1, &[("a.js", "A", 1)]);
    ch.set(
        "/plugins/index.json.sig",
        STANDARD.encode([0u8; 64]).as_bytes(),
    );
    assert!(ch.run(&dir).await.is_err());
    assert!(!dir.exists());

    let dir = temp_dir("bad_name");
    ch.publish(1, &[("a.js", "A", 1), ("../x.js", "X", 1)]);
    assert!(ch.run(&dir).await.is_err());
    assert!(!dir.exists());
}

#[tokio::test]
async fn core_client_updates_and_reloads_its_host() {
    let ch = MockChannel::new().await;
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures/test-hoster.js");
    let bundle = std::fs::read_to_string(fixture).expect("fixture");
    ch.publish(1, &[("test-hoster.js", &bundle, 1)]);
    let dir = temp_dir("core");
    std::fs::create_dir_all(dir.join("plugins")).expect("dir");
    let host = Arc::new(QuickJsHost::new(dir.join("plugins"), HostConfig::default()).await);
    let store = QueueStore::open_local(&dir.join("q.db"))
        .await
        .expect("store");
    let core = CoreClient::new(store, Some(Arc::clone(&host)))
        .await
        .expect("core");
    core.set_plugin_channel(ch.channel.clone());
    let report = core.update_plugins().await.expect("update");
    assert_eq!(report.installed, ["test-hoster.js"]);
    assert_eq!(host.list().await.len(), 1);
}

#[tokio::test]
async fn switching_auto_update_on_runs_the_updater_now() {
    let ch = MockChannel::new().await;
    ch.publish(1, &[("a.js", "A", 1)]);
    let dir = temp_dir("toggle");
    std::fs::create_dir_all(dir.join("plugins")).expect("dir");
    let host = Arc::new(QuickJsHost::new(dir.join("plugins"), HostConfig::default()).await);
    let store = QueueStore::open_local(&dir.join("q.db"))
        .await
        .expect("store");
    let core = CoreClient::new(store, Some(host)).await.expect("core");
    core.set_plugin_channel(ch.channel.clone());
    let mut config = core.config().await;
    config.plugin_auto_update = false;
    core.update_config(config.clone()).await.expect("off");
    let updater = core.spawn_plugin_updater();
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(
        read(&dir.join("plugins"), "a.js").is_none(),
        "off skips startup run"
    );

    config.plugin_auto_update = true;
    core.update_config(config).await.expect("on");
    let mut installed = false;
    for _ in 0..100 {
        if read(&dir.join("plugins"), "a.js").is_some() {
            installed = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    updater.abort();
    assert!(
        installed,
        "toggle-on must update without waiting for the 6 h tick"
    );
}
