//! Folder-watch tests (ADR-032); all files are local temp paths and all URLs are `.invalid`.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use fetchdeck_core::client::CoreClient;
use fetchdeck_core::storage::QueueStore;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct ContainerFixture {
    rsdf_hex: String,
    rsdf_expected_urls: Vec<String>,
}

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "fetchdeck_folderwatch_{tag}_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create temp folder");
    dir
}

async fn make_core(folder: &Path, enabled: bool) -> CoreClient {
    let store = QueueStore::open_in_memory()
        .await
        .expect("open in-memory store");
    let core = CoreClient::new(store, None).await.expect("core client");
    let mut config = core.config().await;
    config.folder_watch_enabled = enabled;
    config.folder_watch_dir = Some(folder.display().to_string());
    core.update_config(config).await.expect("save config");
    core
}

async fn staged_urls(core: &CoreClient) -> Vec<String> {
    core.link_grabber()
        .await
        .expect("link grabber")
        .into_iter()
        .map(|row| row.link.url)
        .collect()
}

async fn wait_for<F, Fut>(what: &str, mut check: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        if check().await {
            return;
        }
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[tokio::test]
async fn txt_links_are_staged_and_moved_to_added() {
    let dir = temp_dir("txt");
    let root = dir.join("watch");
    std::fs::create_dir_all(&root).expect("watch folder");
    let input = root.join("links.TXT");
    std::fs::write(
        &input,
        "http://example.invalid/one\nhttp://example.invalid/two\n",
    )
    .expect("write text links");

    let core = make_core(&root, true).await;
    let watcher = core.spawn_folder_watch(dir.join("default"));
    wait_for("txt links", || async {
        let urls = staged_urls(&core).await;
        ["http://example.invalid/one", "http://example.invalid/two"]
            .iter()
            .all(|url| urls.iter().any(|seen| seen.as_str() == *url))
    })
    .await;
    wait_for("txt move", || async {
        !input.exists() && root.join("added").join("links.TXT").exists()
    })
    .await;

    watcher.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn container_links_are_staged_and_moved_to_added() {
    let fixture: ContainerFixture =
        serde_json::from_str(include_str!("fixtures/container_vectors.json"))
            .expect("valid container fixture");
    let dir = temp_dir("container");
    let root = dir.join("watch");
    std::fs::create_dir_all(&root).expect("watch folder");
    let input = root.join("sample.rsdf");
    std::fs::write(&input, &fixture.rsdf_hex).expect("write container");

    let core = make_core(&root, true).await;
    let watcher = core.spawn_folder_watch(dir.join("default"));
    wait_for("container links", || async {
        let urls = staged_urls(&core).await;
        fixture
            .rsdf_expected_urls
            .iter()
            .all(|url| urls.iter().any(|seen| seen.as_str() == url.as_str()))
    })
    .await;
    wait_for("container move", || async {
        !input.exists() && root.join("added").join("sample.rsdf").exists()
    })
    .await;

    watcher.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn bad_container_moves_to_failed() {
    let dir = temp_dir("bad");
    let root = dir.join("watch");
    std::fs::create_dir_all(&root).expect("watch folder");
    let input = root.join("bad.rsdf");
    std::fs::write(&input, "not a container").expect("write bad container");

    let core = make_core(&root, true).await;
    let watcher = core.spawn_folder_watch(dir.join("default"));
    wait_for("failed move", || async {
        !input.exists() && root.join("failed").join("bad.rsdf").exists()
    })
    .await;
    assert_eq!(staged_urls(&core).await, Vec::<String>::new());

    watcher.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn other_extensions_are_left_alone() {
    let dir = temp_dir("other");
    let root = dir.join("watch");
    std::fs::create_dir_all(&root).expect("watch folder");
    let image = root.join("photo.jpg");
    std::fs::write(&image, b"not really a jpeg").expect("write image");
    let input = root.join("links.txt");
    std::fs::write(&input, "http://example.invalid/only\n").expect("write text links");

    let core = make_core(&root, true).await;
    let watcher = core.spawn_folder_watch(dir.join("default"));
    wait_for("txt move", || async {
        !input.exists() && root.join("added").join("links.txt").exists()
    })
    .await;
    assert!(image.exists(), "an ignored file must stay in place");

    watcher.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn enabling_at_runtime_starts_processing() {
    let dir = temp_dir("toggle");
    let root = dir.join("watch");
    std::fs::create_dir_all(&root).expect("watch folder");
    let input = root.join("links.txt");
    std::fs::write(&input, "http://example.invalid/later\n").expect("write text links");

    let core = make_core(&root, false).await;
    let watcher = core.spawn_folder_watch(dir.join("default"));
    tokio::time::sleep(Duration::from_millis(2500)).await;
    assert_eq!(staged_urls(&core).await, Vec::<String>::new());
    assert!(
        input.exists(),
        "a disabled watcher must leave the file alone"
    );

    let mut config = core.config().await;
    config.folder_watch_enabled = true;
    core.update_config(config).await.expect("enable watch");
    wait_for("runtime enable", || async {
        !input.exists() && root.join("added").join("links.txt").exists()
    })
    .await;

    watcher.abort();
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn added_name_clash_gets_a_numeric_suffix() {
    let dir = temp_dir("clash");
    let root = dir.join("watch");
    let added = root.join("added");
    std::fs::create_dir_all(&added).expect("added folder");
    std::fs::write(added.join("clash.txt"), "already here").expect("write existing");
    let input = root.join("clash.txt");
    std::fs::write(&input, "http://example.invalid/clash\n").expect("write text links");

    let core = make_core(&root, true).await;
    let watcher = core.spawn_folder_watch(dir.join("default"));
    wait_for("suffixed move", || async {
        !input.exists() && added.join("clash (1).txt").exists()
    })
    .await;
    assert_eq!(
        std::fs::read_to_string(added.join("clash.txt")).expect("original"),
        "already here"
    );

    watcher.abort();
    let _ = std::fs::remove_dir_all(&dir);
}
