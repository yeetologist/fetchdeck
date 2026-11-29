use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use fetchdeck_plugin_rt::{HostConfig, OnlineState, PluginError, QuickJsHost, RecordedResponse};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn dist_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/dist")
}

fn replay_fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/replay")
        .join(name)
}

fn plugin_replay(rel: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../plugins")
        .join(rel)
}

async fn catalog_host(bundles: &[&str], replay: &Path) -> QuickJsHost {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("fetchdeck_catalog_{nanos}_{seq}"));
    std::fs::create_dir_all(&dir).expect("create catalog temp dir");

    let dist = dist_dir();
    for name in bundles {
        let src = dist.join(format!("{name}.js"));
        assert!(
            src.exists(),
            "missing plugin bundle {}: run `bun run build` in plugins/ first",
            src.display()
        );
        let file = src.file_name().expect("bundle file name");
        std::fs::copy(&src, dir.join(file)).expect("copy bundle");
    }

    let raw = std::fs::read_to_string(replay).expect("read replay fixture");
    let responses: Vec<RecordedResponse> = serde_json::from_str(&raw).expect("parse replay json");

    let host = QuickJsHost::new(&dir, HostConfig::default()).await;
    host.set_fetch_replay(responses);
    let _ = std::fs::remove_dir_all(&dir);
    host
}

#[tokio::test]
async fn replay_serves_recorded_response_and_rejects_unrecorded_request() {
    let host = catalog_host(
        &["examples/direct-http"],
        &replay_fixture("direct-http.json"),
    )
    .await;

    let online = host
        .check_online("https://example.invalid/sample.bin")
        .await
        .expect("replayed check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.size_bytes, Some(1234));

    let miss = host
        .check_online("https://example.invalid/unrecorded.bin")
        .await;
    assert!(
        matches!(miss, Err(PluginError::Execution(ref m)) if m.contains("no recorded response")),
        "{miss:?}"
    );
}

#[tokio::test]
async fn pixeldrain_online_and_resolve() {
    let host = catalog_host(
        &["pixeldrain", "pixeldrain-list"],
        &plugin_replay("hosters/pixeldrain/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://pixeldrain.com/u/AAAAAAAA")
        .await
        .expect("check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.bin"));
    assert_eq!(online.size_bytes, Some(4096));

    let resolved = host
        .resolve_download("https://pixeldra.in/u/AAAAAAAA")
        .await
        .expect("resolve_download");
    assert_eq!(
        resolved.url,
        "https://pixeldrain.com/api/file/AAAAAAAA?download"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
}

#[tokio::test]
async fn pixeldrain_offline_file() {
    let host = catalog_host(
        &["pixeldrain", "pixeldrain-list"],
        &plugin_replay("hosters/pixeldrain/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://pixeldrain.com/u/MISSING1")
        .await
        .expect("offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pixeldrain_list_decrypt() {
    let host = catalog_host(
        &["pixeldrain", "pixeldrain-list"],
        &plugin_replay("decrypters/pixeldrain-list/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://pixeldrain.com/l/LIST0001")
        .await
        .expect("decrypt_links");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample List"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://pixeldrain.com/u/AAAAAAAA");
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.bin")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(4096));
    assert_eq!(decrypted.links[1].url, "https://pixeldrain.com/u/BBBBBBBB");
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("second-file.txt")
    );
    assert_eq!(decrypted.links[1].size_bytes, Some(128));
}

#[tokio::test]
async fn pixeldrain_challenge_is_blocked() {
    let host = catalog_host(
        &["pixeldrain", "pixeldrain-list"],
        &plugin_replay("hosters/pixeldrain/replay.json"),
    )
    .await;

    let err = host
        .check_online("https://pixeldrain.com/u/BLOCKED1")
        .await
        .expect_err("challenge should fail");
    assert!(
        matches!(err, PluginError::Execution(ref m) if m.contains("blocked by bot protection")),
        "{err:?}"
    );
}
