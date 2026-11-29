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
