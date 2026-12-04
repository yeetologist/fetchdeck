use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use fetchdeck_plugin_rt::{
    CaptchaChallenge, HostConfig, OnlineState, PluginError, QuickJsHost, RecordedResponse,
};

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
    assert_eq!(resolved.url, "https://cdn.pixeldrain.eu.cc/AAAAAAAA");
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));

    host.set_flags(vec!["pixeldrain.official".to_owned()]);
    let official = host
        .resolve_download("https://pixeldrain.com/u/AAAAAAAA")
        .await
        .expect("official resolve_download");
    assert_eq!(
        official.url,
        "https://pixeldrain.com/api/file/AAAAAAAA?download"
    );
}

#[tokio::test]
async fn pixeldrain_eucc_proxy_links() {
    let host = catalog_host(
        &["pixeldrain", "pixeldrain-list"],
        &plugin_replay("hosters/pixeldrain/replay.json"),
    )
    .await;
    host.set_flags(vec!["pixeldrain.official".to_owned()]);

    let online = host
        .check_online("https://cdn.pixeldrain.eu.cc/AAAAAAAA")
        .await
        .expect("eu.cc check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.bin"));

    let resolved = host
        .resolve_download("https://cdn15.pixeldrain.eu.cc/api/file/AAAAAAAA")
        .await
        .expect("eu.cc resolve_download");
    assert_eq!(resolved.url, "https://cdn.pixeldrain.eu.cc/AAAAAAAA");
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

#[tokio::test]
async fn bunkr_online_and_resolve() {
    let host = catalog_host(
        &["bunkr", "bunkr-album"],
        &plugin_replay("hosters/bunkr/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://bunkr.cr/f/AAAAAAAA")
        .await
        .expect("bunkr check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.mp4"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://bunkrr.su/f/AAAAAAAA")
        .await
        .expect("bunkr resolve_download jsCDN");
    assert_eq!(
        resolved.url,
        "https://cdn1.example.invalid/storage/media/sample.mp4?token=tok123&n=sample-file.mp4&ex=1893456000"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.mp4"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://bunkr.cr/f/AAAAAAAA")
    );

    let dl_resolved = host
        .resolve_download("https://bunkr.cr/f/BBBBBBBB")
        .await
        .expect("bunkr resolve_download dl page");
    assert_eq!(
        dl_resolved.url,
        "https://cdn2.example.invalid/storage/media/archive.zip?token=tok456&n=archive.zip&ex=1893456000"
    );
    assert_eq!(dl_resolved.filename.as_deref(), Some("archive.zip"));
    assert_eq!(
        dl_resolved.headers.get("Referer").map(String::as_str),
        Some("https://dl.bunkr.cr/file/12345")
    );
}

#[tokio::test]
async fn bunkr_offline_and_challenge() {
    let host = catalog_host(
        &["bunkr", "bunkr-album"],
        &plugin_replay("hosters/bunkr/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://bunkr.cr/f/MISSING1")
        .await
        .expect("bunkr offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);

    let err = host
        .check_online("https://bunkr.cr/f/BLOCKED1")
        .await
        .expect_err("bunkr challenge should fail");
    assert!(
        matches!(err, PluginError::Execution(ref m) if m.contains("blocked by bot protection")),
        "{err:?}"
    );
}

#[tokio::test]
async fn bunkr_album_decrypt() {
    let host = catalog_host(
        &["bunkr", "bunkr-album"],
        &plugin_replay("decrypters/bunkr-album/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://bunkr.cr/a/ALBUM001")
        .await
        .expect("bunkr album decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Album"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://bunkr.cr/f/AAAAAAAA");
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.mp4")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(1_048_576));
    assert_eq!(decrypted.links[1].url, "https://bunkr.cr/f/BBBBBBBB");
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("second's-file.zip")
    );
    assert_eq!(decrypted.links[1].size_bytes, Some(2048));
}

#[tokio::test]
async fn saint_online_resolve_and_offline() {
    let host = catalog_host(&["saint"], &plugin_replay("hosters/saint/replay.json")).await;

    let online = host
        .check_online("https://turbo.cr/v/AAAAAAAA")
        .await
        .expect("saint check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.mp4"));
    assert_eq!(online.size_bytes, Some(10 * 1024 * 1024));

    let resolved = host
        .resolve_download("https://turbo.cr/v/AAAAAAAA")
        .await
        .expect("saint resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/turbo/data/AAAAAAAA.mp4?exp=1893456000&token=tok789"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.mp4"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://turbo.cr/v/AAAAAAAA")
    );

    let offline = host
        .check_online("https://turbo.cr/v/MISSING1")
        .await
        .expect("saint offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn cyberdrop_online_resolve_and_offline() {
    let host = catalog_host(
        &["cyberdrop", "cyberdrop-album"],
        &plugin_replay("hosters/cyberdrop/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://cyberdrop.me/e/AAAAAAAA")
        .await
        .expect("cyberdrop check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.mp4"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://cyberdrop.cr/f/AAAAAAAA")
        .await
        .expect("cyberdrop resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/api/file/d/AAAAAAAA?token=jwt123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.mp4"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://cyberdrop.cr/")
    );

    let offline = host
        .check_online("https://cyberdrop.cr/f/MISSING1")
        .await
        .expect("cyberdrop offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn cyberdrop_album_decrypt() {
    let host = catalog_host(
        &["cyberdrop", "cyberdrop-album"],
        &plugin_replay("decrypters/cyberdrop-album/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://cyberdrop.me/a/ALBUM001")
        .await
        .expect("cyberdrop album decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Album"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://cyberdrop.cr/f/AAAAAAAA");
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.mp4")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(2 * 1024 * 1024));
    assert_eq!(decrypted.links[1].url, "https://cyberdrop.cr/e/BBBBBBBB");
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("second-file.mp4")
    );
    assert_eq!(decrypted.links[1].size_bytes, Some(512));
}

#[tokio::test]
async fn cyberfile_online_and_resolve() {
    let host = catalog_host(
        &["cyberfile", "cyberfile-folder"],
        &plugin_replay("hosters/cyberfile/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://cyberfile.me/AAAAAAAA")
        .await
        .expect("cyberfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.bin"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://cyberfile.su/AAAAAAAA/sample-file.bin")
        .await
        .expect("cyberfile resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/AAAAAAAA/sample-file.bin?download_token=tok123456"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://cyberfile.me/")
    );
}

#[tokio::test]
async fn cyberfile_offline_and_challenge() {
    let host = catalog_host(
        &["cyberfile", "cyberfile-folder"],
        &plugin_replay("hosters/cyberfile/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://cyberfile.me/MISSING1")
        .await
        .expect("cyberfile offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);

    let err = host
        .check_online("https://cyberfile.me/BLOCKED1")
        .await
        .expect_err("cyberfile challenge should fail");
    assert!(
        matches!(err, PluginError::Execution(ref m) if m.contains("blocked by bot protection")),
        "{err:?}"
    );
}

#[tokio::test]
async fn cyberfile_folder_decrypt() {
    let host = catalog_host(
        &["cyberfile", "cyberfile-folder"],
        &plugin_replay("decrypters/cyberfile-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://cyberfile.me/folder/0123456789abcdef0123456789abcdef")
        .await
        .expect("cyberfile folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://cyberfile.me/AAAAAAAA");
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.bin")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(2_097_152));
    assert_eq!(decrypted.links[1].url, "https://cyberfile.me/BBBBBBBB");
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("second-file.txt")
    );
    assert_eq!(decrypted.links[1].size_bytes, Some(512));
}

#[tokio::test]
async fn fileditch_direct_and_share_resolve() {
    let host = catalog_host(
        &["fileditch", "fileditch-album"],
        &plugin_replay("hosters/fileditch/replay.json"),
    )
    .await;

    let direct_url = "https://fileditchvids.st/sample-user/0123456789abcdef0123/sample%20file.mp4";
    let online = host
        .check_online(direct_url)
        .await
        .expect("fileditch direct check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample file.mp4"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download(direct_url)
        .await
        .expect("fileditch direct resolve_download");
    assert_eq!(resolved.url, direct_url);
    assert_eq!(resolved.filename.as_deref(), Some("sample file.mp4"));
    assert!(resolved.headers.is_empty());

    let share_url = "https://fileditchfiles.me/file.php?f=/AAAAAAAA/sample-share.zip";
    let share_online = host
        .check_online(share_url)
        .await
        .expect("fileditch share check_online");
    assert_eq!(share_online.state, OnlineState::Online);
    assert_eq!(share_online.filename.as_deref(), Some("sample-share.zip"));
    assert_eq!(share_online.size_bytes, Some(4 * 1024 * 1024));

    let share_resolved = host
        .resolve_download(share_url)
        .await
        .expect("fileditch share resolve_download");
    assert_eq!(
        share_resolved.url,
        "https://cdn.example.invalid/sample-user/AAAAAAAA/sample-share.zip"
    );
    assert_eq!(share_resolved.filename.as_deref(), Some("sample-share.zip"));
    assert_eq!(
        share_resolved.headers.get("Referer").map(String::as_str),
        Some(share_url)
    );
}

#[tokio::test]
async fn fileditch_offline_and_challenge() {
    let host = catalog_host(
        &["fileditch", "fileditch-album"],
        &plugin_replay("hosters/fileditch/replay.json"),
    )
    .await;

    let direct_offline = host
        .check_online("https://fileditchvids.st/sample-user/deadbeef000000000000/missing.mp4")
        .await
        .expect("fileditch direct offline");
    assert_eq!(direct_offline.state, OnlineState::Offline);

    let html_offline = host
        .check_online("https://fileditchfiles.me/file.php?f=/MISSING1/removed.zip")
        .await
        .expect("fileditch html offline");
    assert_eq!(html_offline.state, OnlineState::Offline);

    let err = host
        .check_online("https://fileditchvids.st/sample-user/bbbbbbbbbbbbbbbbbbbb/blocked.mp4")
        .await
        .expect_err("fileditch challenge should fail");
    assert!(
        matches!(err, PluginError::Execution(ref m) if m.contains("blocked by bot protection")),
        "{err:?}"
    );
}

#[tokio::test]
async fn fileditch_album_decrypt() {
    let host = catalog_host(
        &["fileditch", "fileditch-album"],
        &plugin_replay("decrypters/fileditch-album/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://fileditchalbums.st/ALBUM00001")
        .await
        .expect("fileditch album decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Album"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://fileditchvids.st/sample-user/0123456789abcdef0123/sample-file.mp4"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.mp4")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(2_097_152));
    assert_eq!(
        decrypted.links[1].url,
        "https://fileditchfiles.st/sample-user/fedcba9876543210fedc/second-file.zip"
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("second-file.zip")
    );
    assert_eq!(decrypted.links[1].size_bytes, Some(512 * 1024));
}

#[tokio::test]
async fn filester_online_and_resolve() {
    let host = catalog_host(
        &["filester", "filester-folder"],
        &plugin_replay("hosters/filester/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://filester.me/d/AAAAAAAA")
        .await
        .expect("filester check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.bin"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://filester.gg/d/AAAAAAAA")
        .await
        .expect("filester resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/v2/00000000-0000-0000-0000-000000000001.bin?token=tok123456&download=true&n=sample-file.bin"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://filester.me/d/AAAAAAAA")
    );
}

#[tokio::test]
async fn filester_offline_and_challenge() {
    let host = catalog_host(
        &["filester", "filester-folder"],
        &plugin_replay("hosters/filester/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://filester.me/d/MISSING1")
        .await
        .expect("filester offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);

    let err = host
        .check_online("https://filester.me/d/BLOCKED1")
        .await
        .expect_err("filester challenge should fail");
    assert!(
        matches!(err, PluginError::Execution(ref m) if m.contains("blocked by bot protection")),
        "{err:?}"
    );
}

#[tokio::test]
async fn filester_folder_decrypt() {
    let host = catalog_host(
        &["filester", "filester-folder"],
        &plugin_replay("decrypters/filester-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://filester.gg/f/0123456789abcdef")
        .await
        .expect("filester folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://filester.me/d/AAAAAAAA");
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.bin")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(2_097_152));
    assert_eq!(decrypted.links[1].url, "https://filester.me/d/BBBBBBBB");
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("second-file.txt")
    );
    assert_eq!(decrypted.links[1].size_bytes, Some(512));
}

#[tokio::test]
async fn mega_file_online_resolve_and_offline() {
    let host = catalog_host(
        &["mega", "mega-folder"],
        &plugin_replay("hosters/mega/replay.json"),
    )
    .await;

    let file_url = "https://mega.nz/file/AAAAAAAA#AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    let online = host
        .check_online(file_url)
        .await
        .expect("mega check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.bin"));
    assert_eq!(online.size_bytes, Some(12_345));

    let resolved = host
        .resolve_download(file_url)
        .await
        .expect("mega resolve_download");
    assert_eq!(resolved.url, "https://cdn.example.invalid/dl/AAAAAAAA");
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.bin"));
    let cipher = resolved.cipher.expect("mega cipher");
    assert_eq!(cipher.alg, "aes-128-ctr");
    assert_eq!(cipher.key, "EBAQEBAQEBAQEBAQEBAQEA==");
    assert_eq!(cipher.iv, "EBESExQVFhcAAAAAAAAAAA==");

    let offline = host
        .check_online("https://mega.nz/file/MISSING1#AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8")
        .await
        .expect("mega offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn mega_folder_file_resolve() {
    let host = catalog_host(
        &["mega", "mega-folder"],
        &plugin_replay("hosters/mega/replay.json"),
    )
    .await;

    let folder_file_url = "https://mega.nz/folder/FOLDER01#oKGio6SlpqeoqaqrrK2urw/file/FILE0002";
    let online = host
        .check_online(folder_file_url)
        .await
        .expect("mega folder-file check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("nested-file.txt"));
    assert_eq!(online.size_bytes, Some(4096));

    let resolved = host
        .resolve_download(folder_file_url)
        .await
        .expect("mega folder-file resolve_download");
    assert_eq!(resolved.url, "https://cdn.example.invalid/dl/FILE0002");
    assert_eq!(resolved.filename.as_deref(), Some("nested-file.txt"));
    let cipher = resolved.cipher.expect("mega folder-file cipher");
    assert_eq!(cipher.alg, "aes-128-ctr");
    assert_eq!(cipher.key, "MDAwMDAwMDAwMDAwMDAwEA==");
    assert_eq!(cipher.iv, "ISIjJCUmJygAAAAAAAAAAA==");
}

#[tokio::test]
async fn mega_folder_decrypt_and_subfolder_filter() {
    let host = catalog_host(
        &["mega", "mega-folder"],
        &plugin_replay("decrypters/mega-folder/replay.json"),
    )
    .await;

    let full = host
        .decrypt_links("https://mega.nz/folder/FOLDER01#oKGio6SlpqeoqaqrrK2urw")
        .await
        .expect("mega full folder decrypt");
    assert_eq!(full.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(full.links.len(), 2);
    assert_eq!(
        full.links[0].url,
        "https://mega.nz/folder/FOLDER01#oKGio6SlpqeoqaqrrK2urw/file/FILE0001"
    );
    assert_eq!(full.links[0].filename.as_deref(), Some("root-file.bin"));
    assert_eq!(full.links[0].size_bytes, Some(2048));
    assert_eq!(
        full.links[1].url,
        "https://mega.nz/folder/FOLDER01#oKGio6SlpqeoqaqrrK2urw/file/FILE0002"
    );
    assert_eq!(full.links[1].filename.as_deref(), Some("nested-file.txt"));
    assert_eq!(full.links[1].size_bytes, Some(4096));

    let sub = host
        .decrypt_links("https://mega.nz/folder/FOLDER01#oKGio6SlpqeoqaqrrK2urw/folder/SUB00001")
        .await
        .expect("mega subfolder decrypt");
    assert_eq!(sub.package_name.as_deref(), Some("Sub Folder"));
    assert_eq!(sub.links.len(), 1);
    assert_eq!(
        sub.links[0].url,
        "https://mega.nz/folder/FOLDER01#oKGio6SlpqeoqaqrrK2urw/file/FILE0002"
    );
    assert_eq!(sub.links[0].filename.as_deref(), Some("nested-file.txt"));
    assert_eq!(sub.links[0].size_bytes, Some(4096));
}

#[tokio::test]
async fn yetishare_ajax_online_and_resolve() {
    let host = catalog_host(
        &["yetishare", "yetishare-folder"],
        &plugin_replay("hosters/yetishare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://1cloudfile.com/AAAAAAAA")
        .await
        .expect("yetishare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(4 * 1024 * 1024));

    let resolved = host
        .resolve_download("https://1cloudfile.com/AAAAAAAA")
        .await
        .expect("yetishare ajax resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/AAAAAAAA/sample-archive.zip?download_token=tokajax123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://1cloudfile.com/")
    );
}

#[tokio::test]
async fn yetishare_classic_countdown_resolve() {
    let host = catalog_host(
        &["yetishare", "yetishare-folder"],
        &plugin_replay("hosters/yetishare/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://rapidshare.io/CLASSIC1")
        .await
        .expect("yetishare classic resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/CLASSIC1/classic-file.bin?download_token=tokclassic99"
    );
    assert_eq!(resolved.filename.as_deref(), Some("classic-file.bin"));
}

#[tokio::test]
async fn yetishare_offline_and_premium_only() {
    let host = catalog_host(
        &["yetishare", "yetishare-folder"],
        &plugin_replay("hosters/yetishare/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://1cloudfile.com/MISSING1")
        .await
        .expect("yetishare offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);

    let err = host
        .resolve_download("https://1cloudfile.com/PREM0001")
        .await
        .expect_err("yetishare premium-only should fail");
    assert!(
        matches!(err, PluginError::Execution(ref m) if m.contains("premium only")),
        "{err:?}"
    );
}

#[tokio::test]
async fn yetishare_folder_decrypt() {
    let host = catalog_host(
        &["yetishare", "yetishare-folder"],
        &plugin_replay("decrypters/yetishare-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://1cloudfile.com/folder/0123456789abcdef0123456789abcdef")
        .await
        .expect("yetishare folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample YetiShare"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://1cloudfile.com/AAAAAAAA");
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-archive.zip")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(4 * 1024 * 1024));
    assert_eq!(decrypted.links[1].url, "https://1cloudfile.com/BBBBBBBB");
    assert_eq!(decrypted.links[1].filename.as_deref(), Some("readme.txt"));
    assert_eq!(decrypted.links[1].size_bytes, Some(256));
}

#[tokio::test]
async fn xfilesharing_two_step_countdown_and_code_captcha() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://katfile.com/aaaaaaaaaaaa")
        .await
        .expect("xfs check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(10 * 1024 * 1024));

    let resolved = host
        .resolve_download("https://katfile.co/aaaaaaaaaaaa/sample-archive.zip.html")
        .await
        .expect("xfs two-step resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn1.example.invalid/d/aaaaaaaaaaaa/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
}

#[tokio::test]
async fn xfilesharing_recaptcha_posts_token() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let seen: Arc<Mutex<Option<(String, CaptchaChallenge)>>> = Arc::new(Mutex::new(None));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("tok-xfs-recaptcha".to_owned())
        })
    }));

    let resolved = host
        .resolve_download("https://file.al/bbbbbbbbbbbb")
        .await
        .expect("xfs recaptcha resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn2.example.invalid/d/bbbbbbbbbbbb/recaptcha-sample.bin"
    );
    assert_eq!(resolved.filename.as_deref(), Some("recaptcha-sample.bin"));

    let (plugin_id, challenge) = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("recaptcha solver was called");
    assert_eq!(plugin_id, "xfilesharing");
    assert!(
        matches!(
            challenge,
            CaptchaChallenge::Token {
                ref provider,
                ref site_key,
                ref page_url,
            } if provider == "recaptcha"
                && site_key == "6LcSampleSiteKey0001"
                && page_url == "https://file.al/bbbbbbbbbbbb"
        ),
        "{challenge:?}"
    );
}

#[tokio::test]
async fn xfilesharing_offline() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://katfile.com/missing00001")
        .await
        .expect("xfs offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn xfilesharing_premium_only() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let err = host
        .resolve_download("https://katfile.com/prem00000001")
        .await
        .expect_err("xfs premium-only should fail");
    assert!(
        matches!(err, PluginError::Execution(ref m) if m.contains("premium only")),
        "{err:?}"
    );
}

#[tokio::test]
async fn xfilesharing_folder_decrypt_paginated() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("decrypters/xfilesharing-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://katfile.com/users/sample/101/Sample_Folder")
        .await
        .expect("xfs folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample XFS Folder"));
    assert_eq!(decrypted.links.len(), 3);
    assert_eq!(decrypted.links[0].url, "https://katfile.com/aaaaaaaaaaaa");
    assert_eq!(decrypted.links[1].url, "https://katfile.com/bbbbbbbbbbbb");
    assert_eq!(decrypted.links[2].url, "https://katfile.com/cccccccccccc");
}

#[tokio::test]
async fn redirector_decrypt_and_offline() {
    let host = catalog_host(
        &["redirector"],
        &plugin_replay("decrypters/redirector/replay.json"),
    )
    .await;

    let bitly = host
        .decrypt_links("https://bit.ly/SAMPLE01")
        .await
        .expect("bit.ly decrypt");
    assert_eq!(bitly.links.len(), 1);
    assert_eq!(
        bitly.links[0].url,
        "https://files.example.invalid/archive.zip"
    );

    let gshare = host
        .decrypt_links("https://share.google/ABC123")
        .await
        .expect("share.google decrypt");
    assert_eq!(gshare.links[0].url, "https://target.example.invalid/doc/1");

    let baidu = host
        .decrypt_links("https://www.baidu.com/link?url=SAMPLE_TOKEN")
        .await
        .expect("baidu decrypt");
    assert_eq!(baidu.links[0].url, "https://dest.example.invalid/page");

    let pinit = host
        .decrypt_links("https://pin.it/SAMPLE1")
        .await
        .expect("pin.it decrypt");
    assert_eq!(
        pinit.links[0].url,
        "https://www.pinterest.com/pin/123456789/"
    );

    let tinycc = host
        .decrypt_links("https://tiny.cc/SAMPLE1")
        .await
        .expect("tiny.cc decrypt");
    assert_eq!(
        tinycc.links[0].url,
        "https://target.example.invalid/tiny-dest"
    );

    let vkcc = host
        .decrypt_links("https://vk.cc/SAMPLE1")
        .await
        .expect("vk.cc decrypt");
    assert_eq!(vkcc.links[0].url, "https://target.example.invalid/vk-dest");

    let err = host
        .decrypt_links("https://bit.ly/MISSING1")
        .await
        .expect_err("offline redirector should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn icloud_album_decrypt_and_offline() {
    let host = catalog_host(
        &["icloud-album"],
        &plugin_replay("decrypters/icloud-album/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.icloud.com/sharedalbum/#ALBUM001")
        .await
        .expect("icloud album decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample User - Trip")
    );
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://cvws.example.invalid/assets/photo_01.jpg?tok=abc"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("photo_01.jpg"));
    assert_eq!(decrypted.links[0].size_bytes, Some(4096));

    let err = host
        .decrypt_links("https://www.icloud.com/sharedalbum/#MISSING1")
        .await
        .expect_err("missing icloud album");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn issuu_doc_decrypt_and_offline() {
    let host = catalog_host(
        &["issuu-doc"],
        &plugin_replay("decrypters/issuu-doc/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://issuu.com/sampleuser/docs/sample-doc")
        .await
        .expect("issuu-doc decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample Brochure by sampleuser (2 pages)")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://cdn.example.invalid/doc1/page_1.jpg"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Sample Brochure_page_0001.jpg")
    );

    let err = host
        .decrypt_links("https://issuu.com/sampleuser/docs/missing-doc")
        .await
        .expect_err("missing issuu doc");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn issuu_hoster_resolve_and_offline() {
    let host = catalog_host(&["issuu"], &plugin_replay("hosters/issuu/replay.json")).await;

    let online = host
        .check_online("https://issuu.com/sampleuser/docs/sample-doc")
        .await
        .expect("issuu check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Brochure.pdf"));

    let resolved = host
        .resolve_download("https://issuu.com/sampleuser/docs/sample-doc")
        .await
        .expect("issuu resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/docs/sample-brochure.pdf"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Brochure.pdf"));

    let offline = host
        .check_online("https://issuu.com/sampleuser/docs/missing-doc")
        .await
        .expect("issuu offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn erome_decrypt_and_offline() {
    let host = catalog_host(&["erome"], &plugin_replay("decrypters/erome/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://www.erome.com/a/ALBUM01")
        .await
        .expect("erome decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("sampleuser - ALBUM01 - Sample Album")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://cdn.example.invalid/img1.jpg"
    );
    assert_eq!(
        decrypted.links[1].url,
        "https://cdn.example.invalid/vid1.mp4"
    );

    let err = host
        .decrypt_links("https://www.erome.com/a/MISSING1")
        .await
        .expect_err("missing erome album");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn pornpics_decrypt_and_offline() {
    let host = catalog_host(
        &["pornpics"],
        &plugin_replay("decrypters/pornpics/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.pornpics.com/galleries/sample-gallery-10001/")
        .await
        .expect("pornpics decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Gallery"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://cdn.example.invalid/pic1.jpg"
    );

    let err = host
        .decrypt_links("https://www.pornpics.com/galleries/missing-gallery-99999/")
        .await
        .expect_err("missing pornpics gallery");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn giphy_resolve_and_offline() {
    let host = catalog_host(&["giphy"], &plugin_replay("hosters/giphy/replay.json")).await;

    let resolved = host
        .resolve_download("https://giphy.com/gifs/sample-gif-ABC123")
        .await
        .expect("giphy resolve");
    assert_eq!(
        resolved.url,
        "https://media.example.invalid/media/ABC123/giphy.gif"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Animation.gif"));

    let offline = host
        .check_online("https://media.giphy.com/media/MISSING1")
        .await
        .expect("giphy offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn welt_resolve_and_offline() {
    let host = catalog_host(&["welt"], &plugin_replay("hosters/welt/replay.json")).await;

    let resolved = host
        .resolve_download("https://www.welt.de/mediathek/video123456/Sample-Clip.html")
        .await
        .expect("welt resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/clip_2400.mp4");
    assert_eq!(
        resolved.filename.as_deref(),
        Some("2026-01-15_DIE WELT_Sample Clip.mp4")
    );

    let offline = host
        .check_online("https://www.welt.de/mediathek/video999999/Missing-Clip.html")
        .await
        .expect("welt offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn focus_resolve_and_offline() {
    let host = catalog_host(&["focus"], &plugin_replay("hosters/focus/replay.json")).await;

    let online = host
        .check_online("https://www.focus.de/video/sample-clip_id_10001.html")
        .await
        .expect("focus check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Report.mp4"));
    assert_eq!(online.size_bytes, Some(4096));

    let resolved = host
        .resolve_download("https://www.focus.de/video/sample-clip_id_10001.html")
        .await
        .expect("focus resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/hd.mp4");

    let offline = host
        .check_online("https://www.focus.de/video/missing_id_99999.html")
        .await
        .expect("focus offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pornone_resolve_and_offline() {
    let host = catalog_host(&["pornone"], &plugin_replay("hosters/pornone/replay.json")).await;

    let resolved = host
        .resolve_download("https://pornone.com/cat/sample-video/12345/")
        .await
        .expect("pornone resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/vid_720.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video.mp4"));

    let offline = host
        .check_online("https://pornone.com/cat/missing/99999/")
        .await
        .expect("pornone offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn superporn_resolve_and_offline() {
    let host = catalog_host(
        &["superporn"],
        &plugin_replay("hosters/superporn/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.superporn.com/video/sample-clip-1")
        .await
        .expect("superporn resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/sample.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("sample clip 1.mp4"));

    let offline = host
        .check_online("https://www.superporn.com/video/missing-clip")
        .await
        .expect("superporn offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn serviporno_resolve_and_offline() {
    let host = catalog_host(
        &["serviporno"],
        &plugin_replay("hosters/serviporno/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.serviporno.com/video/sample-clip/")
        .await
        .expect("serviporno resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/videos/sample.mp4?key=abc123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://www.serviporno.com/video/missing-clip/")
        .await
        .expect("serviporno offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ehentai_gallery_decrypt_and_offline() {
    let host = catalog_host(
        &["ehentai-gallery"],
        &plugin_replay("decrypters/ehentai-gallery/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://e-hentai.org/g/123456/abcdef0123/")
        .await
        .expect("ehentai-gallery decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Gallery"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://e-hentai.org/s/1111111111/123456-1"
    );

    let err = host
        .decrypt_links("https://e-hentai.org/g/999999/deadbeef00/")
        .await
        .expect_err("missing ehentai gallery");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn ehentai_hoster_resolve_and_offline() {
    let host = catalog_host(&["ehentai"], &plugin_replay("hosters/ehentai/replay.json")).await;

    let online = host
        .check_online("https://e-hentai.org/s/1111111111/123456-1")
        .await
        .expect("ehentai check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("page_001.jpg"));
    assert_eq!(online.size_bytes, Some(262_144));

    let resolved = host
        .resolve_download("https://e-hentai.org/s/1111111111/123456-1")
        .await
        .expect("ehentai resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/h/page_001.jpg");

    let offline = host
        .check_online("https://e-hentai.org/s/0000000000/999999-1")
        .await
        .expect("ehentai offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imagefap_gallery_decrypt_and_offline() {
    let host = catalog_host(
        &["imagefap-gallery"],
        &plugin_replay("decrypters/imagefap-gallery/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.imagefap.com/pictures/10001/sample-set")
        .await
        .expect("imagefap-gallery decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Set"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.imagefap.com/photo/501/"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("pic_01.jpg"));

    let err = host
        .decrypt_links("https://www.imagefap.com/pictures/99999/missing")
        .await
        .expect_err("missing imagefap gallery");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn imagefap_hoster_resolve_and_offline() {
    let host = catalog_host(
        &["imagefap"],
        &plugin_replay("hosters/imagefap/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.imagefap.com/photo/501/")
        .await
        .expect("imagefap resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/images/full/10/501/501.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("pic_01.jpg"));

    let offline = host
        .check_online("https://www.imagefap.com/photo/99999/")
        .await
        .expect("imagefap offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imgsrc_album_decrypt_and_offline() {
    let host = catalog_host(
        &["imgsrc-album"],
        &plugin_replay("decrypters/imgsrc-album/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://imgsrc.ru/sampleuser/a10001.html")
        .await
        .expect("imgsrc-album decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Album"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://imgsrc.ru/sampleuser/20001.html"
    );

    let err = host
        .decrypt_links("https://imgsrc.ru/sampleuser/a99999.html")
        .await
        .expect_err("missing imgsrc album");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn imgsrc_hoster_resolve_and_offline() {
    let host = catalog_host(&["imgsrc"], &plugin_replay("hosters/imgsrc/replay.json")).await;

    let resolved = host
        .resolve_download("https://imgsrc.ru/sampleuser/20001.html")
        .await
        .expect("imgsrc resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/p/20001.jpg");
    assert_eq!(resolved.filename.as_deref(), Some("20001_Sample Photo.jpg"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://imgsrc.ru/sampleuser/20001.html")
    );

    let offline = host
        .check_online("https://imgsrc.ru/sampleuser/99999.html")
        .await
        .expect("imgsrc offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn webde_resolve_and_offline() {
    let host = catalog_host(&["webde"], &plugin_replay("hosters/webde/replay.json")).await;

    let resolved = host
        .resolve_download("https://web.de/magazine/wissen/sample-clip-12345")
        .await
        .expect("webde resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/videos/sample.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample News Clip.mp4"));

    let offline = host
        .check_online("https://web.de/magazine/wissen/missing-99999")
        .await
        .expect("webde offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imgbb_resolve_and_offline() {
    let host = catalog_host(&["imgbb"], &plugin_replay("hosters/imgbb/replay.json")).await;

    let online = host
        .check_online("https://ibb.co/ABC123")
        .await
        .expect("imgbb check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-photo.png"));
    assert_eq!(online.size_bytes, Some(262_144));

    let resolved = host
        .resolve_download("https://ibb.co/ABC123")
        .await
        .expect("imgbb resolve");
    assert_eq!(
        resolved.url,
        "https://i.ibb.co.example.invalid/ABC123/sample.png"
    );

    let offline = host
        .check_online("https://ibb.co/MISSING1")
        .await
        .expect("imgbb offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn postimages_resolve_and_offline() {
    let host = catalog_host(
        &["postimages"],
        &plugin_replay("hosters/postimages/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://postimg.cc/ABC123")
        .await
        .expect("postimages check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-image.jpg"));
    assert_eq!(online.size_bytes, Some(145_920));

    let resolved = host
        .resolve_download("https://postimg.cc/ABC123")
        .await
        .expect("postimages resolve");
    assert_eq!(
        resolved.url,
        "https://i.postimg.example.invalid/ABC123/sample-image.jpg?dl=1"
    );

    let offline = host
        .check_online("https://postimg.cc/MISSING1")
        .await
        .expect("postimages offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn xkcd_resolve_and_offline() {
    let host = catalog_host(&["xkcd"], &plugin_replay("hosters/xkcd/replay.json")).await;

    let resolved = host
        .resolve_download("https://xkcd.com/42/")
        .await
        .expect("xkcd resolve");
    assert_eq!(
        resolved.url,
        "https://imgs.example.invalid/comics/sample_comic.png"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Comic.png"));

    let offline = host
        .check_online("https://xkcd.com/999999/")
        .await
        .expect("xkcd offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn mat6tube_resolve_and_offline() {
    let host = catalog_host(
        &["mat6tube"],
        &plugin_replay("hosters/mat6tube/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://mat6tube.com/watch/-10001_20002")
        .await
        .expect("mat6tube resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/v/sample_720p.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video_720p.mp4"));

    let offline = host
        .check_online("https://mat6tube.com/watch/-10001_99999")
        .await
        .expect("mat6tube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn chip_resolve_and_offline() {
    let host = catalog_host(&["chip"], &plugin_replay("hosters/chip/replay.json")).await;

    let online = host
        .check_online("https://www.chip.de/downloads/Sample-Tool_12345678.html")
        .await
        .expect("chip check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-tool-1.0.exe"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://www.chip.de/downloads/Sample-Tool_12345678.html")
        .await
        .expect("chip resolve");
    assert_eq!(
        resolved.url,
        "https://securedl.example.invalid/files/sample-tool-1.0.exe"
    );

    let offline = host
        .check_online("https://www.chip.de/downloads/Missing-Tool_99999999.html")
        .await
        .expect("chip offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn yumpu_decrypt_and_offline() {
    let host = catalog_host(&["yumpu"], &plugin_replay("decrypters/yumpu/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://www.yumpu.com/en/document/read/10001/sample-magazine")
        .await
        .expect("yumpu decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample Mag - Issue 01")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://img.example.invalid/doc/1600x2000/page1.jpg?sig=aaa"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("1_Sample Mag - Issue 01.jpg")
    );

    let err = host
        .decrypt_links("https://www.yumpu.com/en/document/read/99999/missing-magazine")
        .await
        .expect_err("missing yumpu doc");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn sketchfab_decrypt_and_offline() {
    let host = catalog_host(
        &["sketchfab"],
        &plugin_replay("decrypters/sketchfab/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://sketchfab.com/3d-models/sample-0123456789abcdef0123456789abcdef")
        .await
        .expect("sketchfab decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Model"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://media.example.invalid/models/albedo.png"
    );

    let err = host
        .decrypt_links("https://sketchfab.com/3d-models/missing-ffffffffffffffffffffffffffffffff")
        .await
        .expect_err("missing sketchfab model");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn wetransfer_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["wetransfer-folder"],
        &plugin_replay("decrypters/wetransfer-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://we.tl/t-SAMPLE01")
        .await
        .expect("wetransfer-folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Transfer"));
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://wetransfer.com/downloads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/12345678?file=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("report.pdf"));
    assert_eq!(decrypted.links[0].size_bytes, Some(20_480));

    let err = host
        .decrypt_links("https://we.tl/t-MISSING1")
        .await
        .expect_err("expired wetransfer");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn wetransfer_hoster_resolve_and_offline() {
    let host = catalog_host(
        &["wetransfer"],
        &plugin_replay("hosters/wetransfer/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://wetransfer.com/downloads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/12345678?file=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
        .await
        .expect("wetransfer resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/files/report.pdf?sig=xyz"
    );

    let offline = host
        .check_online("https://wetransfer.com/downloads/ffffffffffffffffffffffffffffffffffffffffffffff/00000000?file=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
        .await
        .expect("wetransfer offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imageshack_album_decrypt_and_offline() {
    let host = catalog_host(
        &["imageshack-album"],
        &plugin_replay("decrypters/imageshack-album/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://imageshack.com/a/ALBUM01")
        .await
        .expect("imageshack-album decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("sampleuser - Sample Album")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://imageshack.com/i/IMG001");
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("pic1.jpg"));
    assert_eq!(decrypted.links[0].size_bytes, Some(12_345));

    let err = host
        .decrypt_links("https://imageshack.com/a/MISSING1")
        .await
        .expect_err("missing imageshack album");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn imageshack_hoster_resolve_and_offline() {
    let host = catalog_host(
        &["imageshack"],
        &plugin_replay("hosters/imageshack/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://imageshack.com/i/IMG001")
        .await
        .expect("imageshack resolve");
    assert_eq!(
        resolved.url,
        "https://imagizer.example.invalid/img1/pic1.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("pic1.jpg"));

    let offline = host
        .check_online("https://imageshack.com/i/MISSING1")
        .await
        .expect("imageshack offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pcloud_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["pcloud-folder"],
        &plugin_replay("decrypters/pcloud-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://u.pcloud.link/publink/show?code=SAMPLE01")
        .await
        .expect("pcloud-folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://u.pcloud.link/publink/show?code=SAMPLE01&fileid=1001"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("doc.pdf"));
    assert_eq!(decrypted.links[0].size_bytes, Some(8192));

    let err = host
        .decrypt_links("https://u.pcloud.link/publink/show?code=MISSING1")
        .await
        .expect_err("missing pcloud folder");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn pcloud_hoster_resolve_and_offline() {
    let host = catalog_host(&["pcloud"], &plugin_replay("hosters/pcloud/replay.json")).await;

    let resolved = host
        .resolve_download("https://u.pcloud.link/publink/show?code=SAMPLE01&fileid=1001")
        .await
        .expect("pcloud resolve");
    assert_eq!(resolved.url, "https://cdn1.example.invalid/dl/abc/doc.pdf");
    assert_eq!(resolved.filename.as_deref(), Some("doc.pdf"));

    let offline = host
        .check_online("https://u.pcloud.link/publink/show?code=MISSING1&fileid=9999")
        .await
        .expect("pcloud offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn nhentai_gallery_decrypt_and_offline() {
    let host = catalog_host(
        &["nhentai-gallery"],
        &plugin_replay("decrypters/nhentai-gallery/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://nhentai.to/g/12345/")
        .await
        .expect("nhentai-gallery decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("12345_Sample Gallery")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].url, "https://nhentai.to/g/12345/1/");
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("01.jpg"));
    assert_eq!(decrypted.links[1].filename.as_deref(), Some("02.png"));

    let err = host
        .decrypt_links("https://nhentai.to/g/99999/")
        .await
        .expect_err("missing nhentai gallery");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn nhentai_hoster_resolve_and_offline() {
    let host = catalog_host(&["nhentai"], &plugin_replay("hosters/nhentai/replay.json")).await;

    let resolved = host
        .resolve_download("https://nhentai.to/g/12345/1/")
        .await
        .expect("nhentai resolve");
    assert_eq!(
        resolved.url,
        "https://i.example.invalid/galleries/999/1.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("12345_1.jpg"));

    let offline = host
        .check_online("https://nhentai.to/g/99999/1/")
        .await
        .expect("nhentai offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn tistory_decrypt_and_offline() {
    let host = catalog_host(
        &["tistory"],
        &plugin_replay("decrypters/tistory/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://sampleblog.tistory.com/101")
        .await
        .expect("tistory decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Photo Post"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://cdn.example.invalid/img/01.jpg"
    );

    let err = host
        .decrypt_links("https://sampleblog.tistory.com/999")
        .await
        .expect_err("missing tistory post");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn webtoons_episode_list_and_offline() {
    let host = catalog_host(
        &["webtoons"],
        &plugin_replay("decrypters/webtoons/replay.json"),
    )
    .await;

    let ep = host
        .decrypt_links(
            "https://www.webtoons.com/en/fantasy/sample-comic/ep-1/viewer?title_no=100&episode_no=1",
        )
        .await
        .expect("webtoons episode decrypt");
    assert_eq!(ep.package_name.as_deref(), Some("Sample Comic - Ep. 1"));
    assert_eq!(ep.links.len(), 2);
    assert_eq!(ep.links[0].filename.as_deref(), Some("0001_p1.jpg"));

    let list = host
        .decrypt_links("https://www.webtoons.com/en/fantasy/sample-comic/list?title_no=100")
        .await
        .expect("webtoons list decrypt");
    assert_eq!(list.package_name.as_deref(), Some("Sample Comic"));
    assert_eq!(list.links.len(), 1);

    let err = host
        .decrypt_links(
            "https://www.webtoons.com/en/fantasy/missing/ep-9/viewer?title_no=999&episode_no=9",
        )
        .await
        .expect_err("missing webtoons episode");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn pixhost_resolve_and_offline() {
    let host = catalog_host(&["pixhost"], &plugin_replay("hosters/pixhost/replay.json")).await;

    let resolved = host
        .resolve_download("https://pixhost.to/show/101/20001_sample.jpg")
        .await
        .expect("pixhost resolve");
    assert_eq!(
        resolved.url,
        "https://img1.example.invalid/images/101/20001_sample.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("20001_sample.jpg"));

    let offline = host
        .check_online("https://pixhost.cc/show/101/99999_missing.jpg")
        .await
        .expect("pixhost offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn idrive_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["idrive-folder"],
        &plugin_replay("decrypters/idrive-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.idrive.com/idrive/sh/sh/abc123")
        .await
        .expect("idrive-folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("SampleFolder"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("doc.pdf"));
    assert_eq!(decrypted.links[0].size_bytes, Some(4096));

    let err = host
        .decrypt_links("https://www.idrive.com/idrive/sh/sh/missing1")
        .await
        .expect_err("missing idrive folder");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn idrive_hoster_resolve_and_offline() {
    let host = catalog_host(&["idrive"], &plugin_replay("hosters/idrive/replay.json")).await;

    let resolved = host
        .resolve_download(
            "https://www.idrive.com/idrive/sh/sh/abc123?server=evs1.example.invalid&path=%2FSampleFolder%2Fdoc.pdf&name=doc.pdf",
        )
        .await
        .expect("idrive resolve");
    assert_eq!(
        resolved.url,
        "https://evs1.example.invalid/evs/downloadFile?version=0&p=%2FSampleFolder%2Fdoc.pdf"
    );
    assert_eq!(resolved.filename.as_deref(), Some("doc.pdf"));

    let offline = host
        .check_online(
            "https://www.idrive.com/idrive/sh/sh/missing1?server=evs1.example.invalid&path=%2Fx&name=x.bin",
        )
        .await
        .expect("idrive offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn rtlcms_resolve_and_offline() {
    let host = catalog_host(&["rtlcms"], &plugin_replay("hosters/rtlcms/replay.json")).await;

    let resolved = host
        .resolve_download("https://www.rtl.de/videos/sample-news-clip-12345.html")
        .await
        .expect("rtlcms resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/rtl/sample.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("News - Sample Clip.mp4"));

    let offline = host
        .check_online("https://www.rtl.de/videos/missing-clip-99999.html")
        .await
        .expect("rtlcms offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn kemono_decrypt_and_offline() {
    let host = catalog_host(&["kemono"], &plugin_replay("decrypters/kemono/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://pawchive.pw/fanbox/user/12345/post/9001")
        .await
        .expect("kemono decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Post"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://pawchive.pw/data/aa/bb/cover.png?f=cover.png"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("cover.png"));

    let err = host
        .decrypt_links("https://pawchive.pw/fanbox/user/12345/post/99999")
        .await
        .expect_err("missing kemono post");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn gelbooru_list_decrypt_and_offline() {
    let host = catalog_host(
        &["gelbooru-list"],
        &plugin_replay("decrypters/gelbooru-list/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://gelbooru.com/index.php?page=post&s=list&tags=sample_tag")
        .await
        .expect("gelbooru-list decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("sample_tag"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://gelbooru.com/index.php?page=post&s=view&id=10001"
    );

    let err = host
        .decrypt_links("https://gelbooru.com/index.php?page=post&s=list&tags=missing_tag")
        .await
        .expect_err("missing gelbooru list");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn gelbooru_hoster_resolve_and_offline() {
    let host = catalog_host(
        &["gelbooru"],
        &plugin_replay("hosters/gelbooru/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://gelbooru.com/index.php?page=post&s=view&id=10001")
        .await
        .expect("gelbooru resolve");
    assert_eq!(
        resolved.url,
        "https://img1.example.invalid/images/aa/bb/sample.png"
    );
    assert_eq!(resolved.filename.as_deref(), Some("10001.png"));

    let offline = host
        .check_online("https://gelbooru.com/index.php?page=post&s=view&id=99999")
        .await
        .expect("gelbooru offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn rapidgator_countdown_captcha_and_offline() {
    let host = catalog_host(
        &["rapidgator"],
        &plugin_replay("hosters/rapidgator/replay.json"),
    )
    .await;

    let seen: Arc<Mutex<Option<(String, CaptchaChallenge)>>> = Arc::new(Mutex::new(None));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("tok-rg-captcha".to_owned())
        })
    }));

    let online = host
        .check_online("https://rg.to/file/0123456789abcdef0123456789abcdef/sample-archive.zip.html")
        .await
        .expect("rapidgator check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://rapidgator.net/file/0123456789abcdef0123456789abcdef")
        .await
        .expect("rapidgator resolve");
    assert_eq!(
        resolved.url,
        "https://pr1.example.invalid//?r=download/index&session_id=sessSample001"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let (plugin_id, challenge) = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("rapidgator captcha solver called");
    assert_eq!(plugin_id, "rapidgator");
    assert!(
        matches!(
            challenge,
            CaptchaChallenge::Token {
                ref provider,
                ref site_key,
                ref page_url,
            } if provider == "recaptcha"
                && site_key == "6LcRapidSampleKey01"
                && page_url == "https://rapidgator.net/download/captcha"
        ),
        "{challenge:?}"
    );

    let offline = host
        .check_online("https://rapidgator.net/file/ffffffffffffffffffffffffffffffff")
        .await
        .expect("rapidgator offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn fastpic_resolve_and_offline() {
    let host = catalog_host(&["fastpic"], &plugin_replay("hosters/fastpic/replay.json")).await;

    let resolved = host
        .resolve_download(
            "https://fastpic.org/view/123/2026/0101/_0123456789abcdef0123456789abcdef.jpg.html",
        )
        .await
        .expect("fastpic resolve");
    assert_eq!(
        resolved.url,
        "https://i123.example.invalid/big/2026/0101/ab/0123456789abcdef0123456789abcdef.jpg"
    );

    let offline = host
        .check_online(
            "https://fastpic.org/view/123/2026/0101/_ffffffffffffffffffffffffffffffff.jpg.html",
        )
        .await
        .expect("fastpic offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn javhd_today_decrypt_and_offline() {
    let host = catalog_host(
        &["javhd-today"],
        &plugin_replay("decrypters/javhd-today/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://javhd.today/12345/sample-title/")
        .await
        .expect("javhd-today decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("sample title"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://host1.example.invalid/e/abc"
    );
    assert_eq!(
        decrypted.links[1].url,
        "https://host2.example.invalid/e/def"
    );

    let err = host
        .decrypt_links("https://javhd.today/99999/missing-title/")
        .await
        .expect_err("missing javhd-today");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn mangatown_chapter_decrypt_and_offline() {
    let host = catalog_host(
        &["mangatown-chapter"],
        &plugin_replay("decrypters/mangatown-chapter/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.mangatown.com/manga/sample_series/c001/")
        .await
        .expect("mangatown-chapter decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("sample_series_chapter_001")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.mangatown.com/manga/sample_series/c001/1.html"
    );

    let err = host
        .decrypt_links("https://www.mangatown.com/manga/missing_series/c001/")
        .await
        .expect_err("missing mangatown chapter");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn mangatown_hoster_resolve_and_offline() {
    let host = catalog_host(
        &["mangatown"],
        &plugin_replay("hosters/mangatown/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.mangatown.com/manga/sample_series/c001/1.html")
        .await
        .expect("mangatown resolve");
    assert_eq!(
        resolved.url,
        "https://zjcdn.example.invalid/store/manga/100/001/page001.jpg"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("sample_series_0001_001.jpg")
    );

    let offline = host
        .check_online("https://www.mangatown.com/manga/missing_series/c001/1.html")
        .await
        .expect("mangatown offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn romsgames_resolve_and_offline() {
    let host = catalog_host(
        &["romsgames"],
        &plugin_replay("hosters/romsgames/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.romsgames.net/sample-game-rom/")
        .await
        .expect("romsgames check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Game.zip"));
    assert_eq!(online.size_bytes, Some(4_718_592));

    let resolved = host
        .resolve_download("https://www.romsgames.net/sample-game-rom/")
        .await
        .expect("romsgames resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/roms/sample-game.zip"
    );

    let offline = host
        .check_online("https://www.romsgames.net/missing-game-rom/")
        .await
        .expect("romsgames offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn mangakakalot_chapter_manga_and_offline() {
    let host = catalog_host(
        &["mangakakalot"],
        &plugin_replay("decrypters/mangakakalot/replay.json"),
    )
    .await;

    let ch = host
        .decrypt_links("https://www.mangakakalot.gg/manga/sample-manga/chapter-1")
        .await
        .expect("mangakakalot chapter decrypt");
    assert_eq!(ch.package_name.as_deref(), Some("Sample Manga Chapter 1"));
    assert_eq!(ch.links.len(), 2);
    assert_eq!(ch.links[0].url, "https://img.example.invalid/ch1/01.jpg");

    let manga = host
        .decrypt_links("https://www.mangakakalot.gg/manga/sample-manga")
        .await
        .expect("mangakakalot manga decrypt");
    assert_eq!(manga.links.len(), 2);
    assert_eq!(
        manga.links[0].url,
        "https://www.mangakakalot.gg/manga/sample-manga/chapter-1"
    );

    let err = host
        .decrypt_links("https://www.mangakakalot.gg/manga/missing-manga/chapter-99")
        .await
        .expect_err("missing mangakakalot chapter");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn sexcake_resolve_and_offline() {
    let host = catalog_host(&["sexcake"], &plugin_replay("hosters/sexcake/replay.json")).await;

    let resolved = host
        .resolve_download("https://filmexnxx.net/sample-video-clip.html")
        .await
        .expect("sexcake resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/videos/sample.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample video clip.mp4"));

    let offline = host
        .check_online("https://filmexnxx.net/missing-video-clip.html")
        .await
        .expect("sexcake offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hotpic_resolve_and_offline() {
    let host = catalog_host(&["hotpic"], &plugin_replay("hosters/hotpic/replay.json")).await;

    let resolved = host
        .resolve_download("https://hotpic.cc/i/ABC123")
        .await
        .expect("hotpic resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/i/ABC123.png");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Photo.png"));

    let offline = host
        .check_online("https://hotpic.cc/i/MISSING1")
        .await
        .expect("hotpic offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn onefichier_resolve_countdown_limit_and_offline() {
    let host = catalog_host(
        &["onefichier"],
        &plugin_replay("hosters/onefichier/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://1fichier.com/?samplefile01")
        .await
        .expect("onefichier check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://1fichier.com/?samplefile01")
        .await
        .expect("onefichier resolve");
    assert_eq!(resolved.url, "https://a-1.example.invalid/c1234567890");
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let countdown = host
        .resolve_download("https://1fichier.com/?waitfile0001")
        .await
        .expect("onefichier countdown resolve");
    assert_eq!(countdown.url, "https://a-2.example.invalid/c9876543210");
    assert_eq!(countdown.filename.as_deref(), Some("countdown-file.bin"));

    let limit = host
        .resolve_download("https://1fichier.com/?limitfile001")
        .await
        .expect_err("onefichier long wait limit");
    assert!(
        matches!(limit, PluginError::Execution(ref m) if m.contains("download limit: retry later")),
        "{limit:?}"
    );

    let offline = host
        .check_online("https://1fichier.com/?missing00001")
        .await
        .expect("onefichier offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sendspace_resolve_countdown_offline_and_folder() {
    let host = catalog_host(
        &["sendspace"],
        &plugin_replay("hosters/sendspace/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.sendspace.com/file/abc123")
        .await
        .expect("sendspace check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-doc.pdf"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://www.sendspace.com/file/abc123")
        .await
        .expect("sendspace resolve");
    assert_eq!(
        resolved.url,
        "https://fs01n1.example.invalid/dl/aaa/bbb/ccc/sample-doc.pdf"
    );

    let countdown = host
        .resolve_download("https://www.sendspace.com/file/wait01")
        .await
        .expect("sendspace countdown resolve");
    assert_eq!(
        countdown.url,
        "https://fs02n1.example.invalid/dl/ddd/eee/fff/timed-pack.zip"
    );
    assert_eq!(countdown.filename.as_deref(), Some("timed-pack.zip"));

    let offline = host
        .check_online("https://www.sendspace.com/file/missing1")
        .await
        .expect("sendspace offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let folder_host = catalog_host(
        &["sendspace-folder"],
        &plugin_replay("decrypters/sendspace-folder/replay.json"),
    )
    .await;
    let folder = folder_host
        .decrypt_links("https://www.sendspace.com/folder/fld001")
        .await
        .expect("sendspace folder decrypt");
    assert_eq!(folder.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(folder.links.len(), 2);
    assert_eq!(folder.links[0].url, "https://www.sendspace.com/file/aaa111");
    assert_eq!(folder.links[0].filename.as_deref(), Some("first-file.zip"));
}

#[tokio::test]
async fn docdroid_resolve_and_offline() {
    let host = catalog_host(
        &["docdroid"],
        &plugin_replay("hosters/docdroid/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.docdroid.net/AbC1234/sample-report-pdf")
        .await
        .expect("docdroid resolve");
    assert_eq!(
        resolved.url,
        "https://www.docdroid.net/file/download/AbC1234/sample-report.pdf"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-report.pdf"));

    let offline = host
        .check_online("https://docdro.id/Missing01")
        .await
        .expect("docdroid offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ipfs_resolve_and_offline() {
    let host = catalog_host(&["ipfs"], &plugin_replay("hosters/ipfs/replay.json")).await;

    let online = host
        .check_online("ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/sample.bin")
        .await
        .expect("ipfs check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample.bin"));
    assert_eq!(online.size_bytes, Some(8192));

    let resolved = host
        .resolve_download(
            "https://ipfs.io/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/sample.bin",
        )
        .await
        .expect("ipfs resolve");
    assert_eq!(
        resolved.url,
        "https://ipfs.io/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/sample.bin"
    );

    let offline = host
        .check_online("https://ipfs.io/ipfs/QmMissingC1D1111111111111111111111111111111111")
        .await
        .expect("ipfs offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn prntsc_resolve_and_offline() {
    let host = catalog_host(&["prntsc"], &plugin_replay("hosters/prntsc/replay.json")).await;

    let resolved = host
        .resolve_download("https://prnt.sc/abc123")
        .await
        .expect("prntsc resolve");
    assert_eq!(
        resolved.url,
        "https://img.example.invalid/image/sample-shot.png"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-shot.png"));

    let offline = host
        .check_online("https://prnt.sc/gone001")
        .await
        .expect("prntsc offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn huaban_pin_board_and_offline() {
    let host = catalog_host(&["huaban"], &plugin_replay("hosters/huaban/replay.json")).await;

    let resolved = host
        .resolve_download("https://huaban.com/pins/123456")
        .await
        .expect("huaban resolve");
    assert_eq!(resolved.url, "https://hbimg.huaban.com/samplekey001");
    assert_eq!(resolved.filename.as_deref(), Some("123456.png"));

    let offline = host
        .check_online("https://huaban.com/pins/999999")
        .await
        .expect("huaban offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let board_host = catalog_host(
        &["huaban-board"],
        &plugin_replay("decrypters/huaban-board/replay.json"),
    )
    .await;
    let board = board_host
        .decrypt_links("https://huaban.com/boards/777001")
        .await
        .expect("huaban board decrypt");
    assert_eq!(board.package_name.as_deref(), Some("Sample Board"));
    assert_eq!(board.links.len(), 2);
    assert_eq!(board.links[0].url, "https://huaban.com/pins/10001");
}

#[tokio::test]
async fn imagevenue_image_gallery_and_offline() {
    let host = catalog_host(
        &["imagevenue"],
        &plugin_replay("hosters/imagevenue/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.imagevenue.com/ME123456")
        .await
        .expect("imagevenue resolve");
    assert_eq!(
        resolved.url,
        "https://cdn-images.example.invalid/a/b/c/ME123456.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-photo.jpg"));

    let offline = host
        .check_online("https://www.imagevenue.com/ME000000")
        .await
        .expect("imagevenue offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let gal_host = catalog_host(
        &["imagevenue-gallery"],
        &plugin_replay("decrypters/imagevenue-gallery/replay.json"),
    )
    .await;
    let gal = gal_host
        .decrypt_links("https://www.imagevenue.com/GA100001")
        .await
        .expect("imagevenue gallery decrypt");
    assert_eq!(gal.package_name.as_deref(), Some("Sample Gallery"));
    assert_eq!(gal.links.len(), 2);
    assert_eq!(gal.links[0].url, "https://www.imagevenue.com/ME111111");
    assert_eq!(gal.links[0].filename.as_deref(), Some("one.jpg"));
}

#[tokio::test]
async fn imgbox_image_gallery_and_offline() {
    let host = catalog_host(&["imgbox"], &plugin_replay("hosters/imgbox/replay.json")).await;

    let resolved = host
        .resolve_download("https://imgbox.com/AbCd1234")
        .await
        .expect("imgbox resolve");
    assert_eq!(
        resolved.url,
        "https://images2.example.invalid/11/22/AbCd1234_o.png"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-art.png"));

    let offline = host
        .check_online("https://imgbox.com/Missing01")
        .await
        .expect("imgbox offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let gal_host = catalog_host(
        &["imgbox-gallery"],
        &plugin_replay("decrypters/imgbox-gallery/replay.json"),
    )
    .await;
    let gal = gal_host
        .decrypt_links("https://imgbox.com/g/Gal001")
        .await
        .expect("imgbox gallery decrypt");
    assert_eq!(gal.package_name.as_deref(), Some("Sample Set"));
    assert_eq!(gal.links.len(), 2);
    assert_eq!(gal.links[0].url, "https://imgbox.com/ImgOne01");
}

#[tokio::test]
async fn eyny_resolve_and_offline() {
    let host = catalog_host(&["eyny"], &plugin_replay("hosters/eyny/replay.json")).await;

    let resolved = host
        .resolve_download("https://video.eyny.com/watch?v=SampleVid01")
        .await
        .expect("eyny resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/v/sample.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://video.eyny.com/watch?v=Missing01")
        .await
        .expect("eyny offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hypnotube_resolve_and_offline() {
    let host = catalog_host(
        &["hypnotube"],
        &plugin_replay("hosters/hypnotube/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://hypnotube.com/video/sample-clip-12345.html")
        .await
        .expect("hypnotube resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/v/720.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://hypnotube.com/video/missing-99999.html")
        .await
        .expect("hypnotube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn vimm_resolve_and_offline() {
    let host = catalog_host(&["vimm"], &plugin_replay("hosters/vimm/replay.json")).await;

    let online = host
        .check_online("https://vimm.net/vault/1234")
        .await
        .expect("vimm check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Game (USA).7z"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://vimm.net/vault/1234")
        .await
        .expect("vimm resolve");
    assert_eq!(resolved.url, "https://dl2.vimm.net/download/?mediaId=5678");

    let offline = host
        .check_online("https://vimm.net/vault/9999")
        .await
        .expect("vimm offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn coolrom_resolve_and_offline() {
    let host = catalog_host(&["coolrom"], &plugin_replay("hosters/coolrom/replay.json")).await;

    let online = host
        .check_online("https://coolrom.com/roms/gba/12345/Sample_Rom.php")
        .await
        .expect("coolrom check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Rom (USA).7z"));
    assert_eq!(online.size_bytes, Some(3_670_016));

    let resolved = host
        .resolve_download("https://coolrom.com/roms/gba/12345/Sample_Rom.php")
        .await
        .expect("coolrom resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/dl/12345/Sample_Rom.7z"
    );

    let offline = host
        .check_online("https://coolrom.com/roms/gba/99999/Missing.php")
        .await
        .expect("coolrom offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn gloriatv_resolve_and_offline() {
    let host = catalog_host(
        &["gloriatv"],
        &plugin_replay("hosters/gloriatv/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://gloria.tv/post/AbC12345")
        .await
        .expect("gloriatv resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/media/sample.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Broadcast.mp4"));

    let offline = host
        .check_online("https://gloria.tv/post/Missing01")
        .await
        .expect("gloriatv offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn porncom_resolve_and_offline() {
    let host = catalog_host(&["porncom"], &plugin_replay("hosters/porncom/replay.json")).await;

    let resolved = host
        .resolve_download("https://www.porn.com/videos/sample-clip-123456")
        .await
        .expect("porncom resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/720.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video.mp4"));

    let offline = host
        .check_online("https://www.porn.com/videos/missing-999999")
        .await
        .expect("porncom offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn tokyvideo_resolve_and_offline() {
    let host = catalog_host(
        &["tokyvideo"],
        &plugin_replay("hosters/tokyvideo/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.tokyvideo.com/video/sample-clip")
        .await
        .expect("tokyvideo resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/v/sample.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Tokyvideo.mp4"));

    let offline = host
        .check_online("https://www.tokyvideo.com/video/missing-clip")
        .await
        .expect("tokyvideo offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imagebam_single_gallery_and_offline() {
    let host = catalog_host(
        &["imagebam"],
        &plugin_replay("decrypters/imagebam/replay.json"),
    )
    .await;

    let single = host
        .decrypt_links("https://www.imagebam.com/view/SAMPLE01")
        .await
        .expect("imagebam single decrypt");
    assert_eq!(single.links.len(), 1);
    assert_eq!(
        single.links[0].url,
        "https://images4.example.invalid/aa/bb/cc/SAMPLE01.jpg"
    );
    assert_eq!(
        single.links[0].filename.as_deref(),
        Some("sample-photo.jpg")
    );
    assert_eq!(single.links[0].size_bytes, Some(1_572_864));

    let gallery = host
        .decrypt_links("https://www.imagebam.com/view/GAL0001")
        .await
        .expect("imagebam gallery decrypt");
    assert_eq!(
        gallery.package_name.as_deref(),
        Some("GAL0001 - Sample Gallery")
    );
    assert_eq!(gallery.links.len(), 2);
    assert_eq!(
        gallery.links[0].url,
        "https://www.imagebam.com/view/ITEM001"
    );
    assert_eq!(
        gallery.links[1].url,
        "https://www.imagebam.com/view/ITEM002"
    );

    let thumb = host
        .decrypt_links("https://thumbs4.imagebam.com/12/ab/cd/SAMPLE01_t.jpg")
        .await
        .expect("imagebam thumb rewrite");
    assert_eq!(thumb.links[0].url, "https://www.imagebam.com/view/SAMPLE01");

    let err = host
        .decrypt_links("https://www.imagebam.com/view/MISSING1")
        .await
        .expect_err("offline imagebam should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn filemail_single_multi_and_offline() {
    let host = catalog_host(
        &["filemail"],
        &plugin_replay("hosters/filemail/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.filemail.com/d/sample01")
        .await
        .expect("filemail check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-report.pdf"));
    assert_eq!(online.size_bytes, Some(2048));

    let resolved = host
        .resolve_download("https://www.filemail.com/d/sample01")
        .await
        .expect("filemail single resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/sample01/sample-report.pdf"
    );

    let multi = host
        .resolve_download("https://www.filemail.com/d/multi001")
        .await
        .expect("filemail multi resolve");
    assert_eq!(multi.url, "https://dl.example.invalid/multi001/bundle.zip");
    assert_eq!(multi.filename.as_deref(), Some("multi001_Bundle.zip"));

    let offline = host
        .check_online("https://www.filemail.com/d/expired1")
        .await
        .expect("filemail expired");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn trannyone_resolve_and_offline() {
    let host = catalog_host(
        &["trannyone"],
        &plugin_replay("hosters/trannyone/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.tranny.one/view/123456")
        .await
        .expect("trannyone check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.mp4"));

    let resolved = host
        .resolve_download("https://www.tranny.one/view/123456")
        .await
        .expect("trannyone resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/videos/123456.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://www.tranny.one/view/999999")
        .await
        .expect("trannyone offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sankakucomplex_resolve_and_offline() {
    let host = catalog_host(
        &["sankakucomplex"],
        &plugin_replay("hosters/sankakucomplex/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://chan.sankakucomplex.com/posts/samplePost1")
        .await
        .expect("sankakucomplex check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("samplePost1.png"));
    assert_eq!(online.size_bytes, Some(524_288));

    let resolved = host
        .resolve_download("https://chan.sankakucomplex.com/posts/samplePost1")
        .await
        .expect("sankakucomplex resolve");
    assert_eq!(
        resolved.url,
        "https://s.example.invalid/data/samplePost1.png"
    );
    assert_eq!(resolved.filename.as_deref(), Some("samplePost1.png"));

    let offline = host
        .check_online("https://chan.sankakucomplex.com/posts/missingPost1")
        .await
        .expect("sankakucomplex offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sankakucomplex_list_book_and_tags() {
    let host = catalog_host(
        &["sankakucomplex-list"],
        &plugin_replay("decrypters/sankakucomplex-list/replay.json"),
    )
    .await;

    let book = host
        .decrypt_links("https://beta.sankakucomplex.com/en/books/book001")
        .await
        .expect("sankakucomplex book decrypt");
    assert_eq!(book.package_name.as_deref(), Some("Sample Book"));
    assert_eq!(book.links.len(), 2);
    assert_eq!(
        book.links[0].url,
        "https://chan.sankakucomplex.com/posts/p001"
    );
    assert_eq!(book.links[0].filename.as_deref(), Some("p001.jpg"));

    let tags = host
        .decrypt_links("https://chan.sankakucomplex.com/en/posts?tags=sample_tag")
        .await
        .expect("sankakucomplex tags decrypt");
    assert_eq!(tags.package_name.as_deref(), Some("sample_tag"));
    assert_eq!(tags.links.len(), 1);
    assert_eq!(
        tags.links[0].url,
        "https://chan.sankakucomplex.com/posts/t001"
    );
}

#[tokio::test]
async fn depositfiles_countdown_captcha_and_offline() {
    let host = catalog_host(
        &["depositfiles"],
        &plugin_replay("hosters/depositfiles/replay.json"),
    )
    .await;

    let seen: Arc<Mutex<Option<(String, CaptchaChallenge)>>> = Arc::new(Mutex::new(None));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("solved-df-token".to_owned())
        })
    }));

    let online = host
        .check_online("https://dfiles.eu/files/sample01")
        .await
        .expect("depositfiles check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(4_718_592));

    let resolved = host
        .resolve_download("https://depositfiles.com/files/sample01")
        .await
        .expect("depositfiles resolve");
    assert_eq!(
        resolved.url,
        "https://fileshare01.example.invalid/auth-token/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let (plugin_id, challenge) = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("depositfiles captcha solver called");
    assert_eq!(plugin_id, "depositfiles");
    assert!(
        matches!(
            challenge,
            CaptchaChallenge::Token {
                ref provider,
                ref site_key,
                ref page_url,
            } if provider == "turnstile"
                && site_key == "0x4AAAAAABpm3gTLyzhq7c8b"
                && page_url == "https://depositfiles.com/en/files/sample01"
        ),
        "{challenge:?}"
    );

    let offline = host
        .check_online("https://depositfiles.com/files/missing1")
        .await
        .expect("depositfiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn majorgeeks_resolve_and_offline() {
    let host = catalog_host(
        &["majorgeeks"],
        &plugin_replay("hosters/majorgeeks/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.majorgeeks.com/mg/getmirror/sample_tool,1.html")
        .await
        .expect("majorgeeks check_online");
    assert_eq!(online.state, OnlineState::Online);

    let resolved = host
        .resolve_download("https://www.majorgeeks.com/mg/getmirror/sample_tool,1.html")
        .await
        .expect("majorgeeks resolve");
    assert_eq!(
        resolved.url,
        "https://files.example.invalid/downloads/sample-tool-1.0.exe"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-tool-1.0.exe"));

    let offline = host
        .check_online("https://www.majorgeeks.com/mg/getmirror/missing_tool,1.html")
        .await
        .expect("majorgeeks offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn majorgeeks_details_decrypt_and_offline() {
    let host = catalog_host(
        &["majorgeeks-details"],
        &plugin_replay("decrypters/majorgeeks-details/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://www.majorgeeks.com/files/details/sample_tool.html")
        .await
        .expect("majorgeeks details decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Tool 1.0"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://www.majorgeeks.com/mg/getmirror/sample_tool,1.html"
    );
    assert_eq!(res.links[0].size_bytes, Some(13_107_200));

    let err = host
        .decrypt_links("https://www.majorgeeks.com/files/details/missing_tool.html")
        .await
        .expect_err("offline majorgeeks details should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn streamtape_token_assembly_and_offline() {
    let host = catalog_host(
        &["streamtape"],
        &plugin_replay("hosters/streamtape/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://streamtape.com/v/SampleId01/sample_video.mp4")
        .await
        .expect("streamtape check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Video.mp4"));
    assert_eq!(online.size_bytes, Some(16_252_928));

    let resolved = host
        .resolve_download("https://streamtape.com/v/SampleId01/sample_video.mp4")
        .await
        .expect("streamtape resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/get_video?id=SampleId01&expires=1700000000&ip=0.0.0.0&token=ABC123DEF456&stream=1"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video.mp4"));

    let offline = host
        .check_online("https://streamtape.com/v/MissingId1")
        .await
        .expect("streamtape offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn swisstransfer_resolve_and_offline() {
    let host = catalog_host(
        &["swisstransfer"],
        &plugin_replay("hosters/swisstransfer/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.swisstransfer.com/dl/uuid-0001/file/file-0001")
        .await
        .expect("swisstransfer resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/signed/file-0001?sig=abc"
    );

    let offline = host
        .check_online("https://www.swisstransfer.com/dl/uuid-0001/file/missing-1")
        .await
        .expect("swisstransfer offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn swisstransfer_folder_legacy_inertia_and_offline() {
    let host = catalog_host(
        &["swisstransfer-folder"],
        &plugin_replay("decrypters/swisstransfer-folder/replay.json"),
    )
    .await;

    let legacy = host
        .decrypt_links("https://www.swisstransfer.com/d/legacy-uuid-01")
        .await
        .expect("swisstransfer legacy decrypt");
    assert_eq!(legacy.package_name.as_deref(), Some("Sample Transfer"));
    assert_eq!(legacy.links.len(), 2);
    assert_eq!(
        legacy.links[0].url,
        "https://dl.example.invalid/api/download/legacy-uuid-01/f-01"
    );
    assert_eq!(legacy.links[0].filename.as_deref(), Some("doc1.pdf"));
    assert_eq!(legacy.links[0].size_bytes, Some(1024));

    let inertia = host
        .decrypt_links("https://www.swisstransfer.com/dl/inertia-uuid-01")
        .await
        .expect("swisstransfer inertia decrypt");
    assert_eq!(inertia.package_name.as_deref(), Some("New Transfer"));
    assert_eq!(inertia.links.len(), 1);
    assert_eq!(
        inertia.links[0].url,
        "https://www.swisstransfer.com/dl/inertia-uuid-01/file/file-0001"
    );
    assert_eq!(inertia.links[0].filename.as_deref(), Some("archive.zip"));
    assert_eq!(inertia.links[0].size_bytes, Some(4096));

    let err = host
        .decrypt_links("https://www.swisstransfer.com/d/expired-uuid-01")
        .await
        .expect_err("expired swisstransfer should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn redirector_xh_video() {
    let host = catalog_host(
        &["redirector"],
        &plugin_replay("decrypters/redirector/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://xh.video/e/SAMPLE01")
        .await
        .expect("xh.video redirect");
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://target.example.invalid/videos/sample-video-123"
    );
}

#[tokio::test]
async fn directupload_online_resolve_and_offline() {
    let host = catalog_host(
        &["directupload"],
        &plugin_replay("hosters/directupload/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.directupload.eu/file/d/1234/sample_jpg.htm")
        .await
        .expect("directupload check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-photo.jpg"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://www.directupload.eu/file/d/1234/sample_jpg.htm")
        .await
        .expect("directupload resolve");
    assert_eq!(
        resolved.url,
        "https://www.directupload.eu/down/d/1234/sample_jpg.htm"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-photo.jpg"));

    let offline = host
        .check_online("https://www.directupload.eu/file/d/9999/missing_jpg.htm")
        .await
        .expect("directupload offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn studfiles_online_resolve_and_offline() {
    let host = catalog_host(
        &["studfiles"],
        &plugin_replay("hosters/studfiles/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://studfiles.net/preview/123456/")
        .await
        .expect("studfiles check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-notes.pdf"));
    assert_eq!(online.size_bytes, Some(1_572_864));

    let resolved = host
        .resolve_download("https://studfiles.net/preview/123456/")
        .await
        .expect("studfiles resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/files/123456/sample-notes.pdf"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-notes.pdf"));

    let offline = host
        .check_online("https://studfiles.net/preview/999999/")
        .await
        .expect("studfiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imx_online_resolve_and_offline() {
    let host = catalog_host(&["imx"], &plugin_replay("hosters/imx/replay.json")).await;

    let online = host
        .check_online("https://imx.to/i/abc123")
        .await
        .expect("imx check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-image.jpg"));
    assert_eq!(online.size_bytes, Some(524_288));

    let resolved = host
        .resolve_download("https://imx.to/i/abc123")
        .await
        .expect("imx resolve");
    assert_eq!(
        resolved.url,
        "https://i.example.invalid/u/i/2026/01/01/abc123.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-image.jpg"));

    let offline = host
        .check_online("https://imx.to/i/missing1")
        .await
        .expect("imx offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let redesigned = host
        .check_online("https://imx.to/i/new123")
        .await
        .expect("imx redesigned check_online");
    assert_eq!(redesigned.filename.as_deref(), Some("new-layout.png"));
    assert_eq!(redesigned.size_bytes, Some(1_048_576));
}

#[tokio::test]
async fn imx_gallery_decrypt_and_offline() {
    let host = catalog_host(
        &["imx-gallery"],
        &plugin_replay("decrypters/imx-gallery/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://imx.to/g/gal001")
        .await
        .expect("imx-gallery decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Gallery"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://imx.to/i/img001");
    assert_eq!(res.links[1].url, "https://imx.to/i/img002");

    let redesigned = host
        .decrypt_links("https://imx.to/g/gal002")
        .await
        .expect("imx-gallery redesigned decrypt");
    assert_eq!(redesigned.package_name.as_deref(), Some("New Gallery"));
    assert_eq!(redesigned.links.len(), 2);
    assert_eq!(redesigned.links[0].filename.as_deref(), Some("first.png"));
    assert_eq!(redesigned.links[1].filename.as_deref(), Some("img102.jpg"));

    let err = host
        .decrypt_links("https://imx.to/g/missing0")
        .await
        .expect_err("offline imx gallery should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn porndig_online_resolve_and_offline() {
    let host = catalog_host(&["porndig"], &plugin_replay("hosters/porndig/replay.json")).await;

    let online = host
        .check_online("https://www.porndig.com/videos/12345/sample-clip.html")
        .await
        .expect("porndig check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample clip.mp4"));

    let resolved = host
        .resolve_download("https://www.porndig.com/videos/12345/sample-clip.html")
        .await
        .expect("porndig resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/v/12345_1080.mp4");

    let offline = host
        .check_online("https://www.porndig.com/videos/99999/missing-clip.html")
        .await
        .expect("porndig offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn proporn_online_resolve_and_offline() {
    let host = catalog_host(&["proporn"], &plugin_replay("hosters/proporn/replay.json")).await;

    let online = host
        .check_online("https://www.proporn.com/video/12345/sample-clip")
        .await
        .expect("proporn check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample clip.mp4"));

    let resolved = host
        .resolve_download("https://www.proporn.com/video/12345/sample-clip")
        .await
        .expect("proporn resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/media/12345_hq.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip HQ.mp4"));

    let offline = host
        .check_online("https://www.proporn.com/video/99999/missing-clip")
        .await
        .expect("proporn offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn workupload_online_resolve_blocked_and_offline() {
    let host = catalog_host(
        &["workupload"],
        &plugin_replay("hosters/workupload/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://workupload.com/file/SAMPLE01")
        .await
        .expect("workupload check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(4_718_592));

    let resolved = host
        .resolve_download("https://workupload.com/file/SAMPLE01")
        .await
        .expect("workupload resolve");
    assert_eq!(resolved.url, "https://dl.example.invalid/download/SAMPLE01");
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let blocked = host
        .check_online("https://workupload.com/file/BLOCKED1")
        .await
        .expect_err("workupload bot gate should block");
    assert!(
        matches!(blocked, PluginError::Execution(ref m) if m.contains("blocked by bot protection")),
        "{blocked:?}"
    );

    let offline = host
        .check_online("https://workupload.com/file/MISSING1")
        .await
        .expect("workupload offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn workupload_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["workupload-folder"],
        &plugin_replay("decrypters/workupload-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://workupload.com/archive/ARCH001")
        .await
        .expect("workupload-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Bundle"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://workupload.com/file/FILE0001");
    assert_eq!(res.links[0].filename.as_deref(), Some("part1.bin"));
    assert_eq!(res.links[0].size_bytes, Some(1_572_864));

    let err = host
        .decrypt_links("https://workupload.com/archive/MISSING1")
        .await
        .expect_err("offline workupload archive should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn fromsmash_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["fromsmash-folder"],
        &plugin_replay("decrypters/fromsmash-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://fromsmash.com/SAMPLE01")
        .await
        .expect("fromsmash-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Transfer"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://cdn.example.invalid/smash/f1");
    assert_eq!(res.links[0].filename.as_deref(), Some("doc.pdf"));
    assert_eq!(res.links[0].size_bytes, Some(2048));
    assert_eq!(res.links[1].url, "https://cdn.example.invalid/smash/f2");

    let err = host
        .decrypt_links("https://fromsmash.com/MISSING1")
        .await
        .expect_err("offline fromsmash should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn hightail_online_resolve_and_offline() {
    let host = catalog_host(
        &["hightail"],
        &plugin_replay("hosters/hightail/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://download.spaces.hightail.com/api/v1/download/sp001/file001/ver001")
        .await
        .expect("hightail check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.size_bytes, Some(4096));

    let resolved = host
        .resolve_download(
            "https://download.spaces.hightail.com/api/v1/download/sp001/file001/ver001",
        )
        .await
        .expect("hightail resolve");
    assert_eq!(
        resolved.headers.get("Cookie").map(String::as_str),
        Some("sessionId=sess-sample-123")
    );

    let offline = host
        .check_online("https://download.spaces.hightail.com/api/v1/download/sp001/missing/ver001")
        .await
        .expect("hightail offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hightail_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["hightail-folder"],
        &plugin_replay("decrypters/hightail-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://spaces.hightail.com/receive/SPACE01")
        .await
        .expect("hightail-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Space"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://download.spaces.hightail.com/api/v1/download/long-space-01/f01/v01"
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("report.pdf"));
    assert_eq!(res.links[0].size_bytes, Some(8192));

    let err = host
        .decrypt_links("https://spaces.hightail.com/receive/EXPIRED1")
        .await
        .expect_err("expired hightail space should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn libgen_online_resolve_and_offline() {
    let host = catalog_host(&["libgen"], &plugin_replay("hosters/libgen/replay.json")).await;

    let online = host
        .check_online("https://libgen.li/ads.php?md5=0123456789abcdef0123456789abcdef")
        .await
        .expect("libgen check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-book.pdf"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://libgen.li/ads.php?md5=0123456789abcdef0123456789abcdef")
        .await
        .expect("libgen resolve");
    assert_eq!(
        resolved.url,
        "https://download.example.invalid/get.php?md5=0123456789abcdef0123456789abcdef&key=SAMPLEKEY"
    );

    let offline = host
        .check_online("https://libgen.li/ads.php?md5=ffffffffffffffffffffffffffffffff")
        .await
        .expect("libgen offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn libgen_crawler_decrypt_and_offline() {
    let host = catalog_host(
        &["libgen-crawler"],
        &plugin_replay("decrypters/libgen-crawler/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://libgen.li/edition.php?id=42")
        .await
        .expect("libgen-crawler decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Edition"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://libgen.li/ads.php?md5=0123456789abcdef0123456789abcdef"
    );

    let err = host
        .decrypt_links("https://libgen.li/edition.php?id=999")
        .await
        .expect_err("offline libgen edition should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn viet69_decrypt_and_offline() {
    let host = catalog_host(&["viet69"], &plugin_replay("decrypters/viet69/replay.json")).await;

    let res = host
        .decrypt_links("https://viet69.be/sample-clip/")
        .await
        .expect("viet69 decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Clip & Co"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://cdn.example.invalid/media/sample.mp4"
    );
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("Sample Clip & Co.mp4")
    );

    let err = host
        .decrypt_links("https://viet69.be/missing-clip/")
        .await
        .expect_err("offline viet69 should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn promodj_decrypt_and_offline() {
    let host = catalog_host(
        &["promodj"],
        &plugin_replay("decrypters/promodj/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://promodj.com/artist/tracks/123456/sample-track")
        .await
        .expect("promodj decrypt");
    assert_eq!(
        res.package_name.as_deref(),
        Some("Sample Artist - Sample Track")
    );
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://cdn.example.invalid/download/123456/sample-track.mp3"
    );

    let err = host
        .decrypt_links("https://promodj.com/artist/tracks/999999/missing-track")
        .await
        .expect_err("offline promodj should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn gigafile_online_resolve_and_offline() {
    let host = catalog_host(
        &["gigafile"],
        &plugin_replay("hosters/gigafile/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://10.gigafile.nu/0101-abcdef123456#file=0101-abcdef123456")
        .await
        .expect("gigafile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));

    let resolved = host
        .resolve_download("https://10.gigafile.nu/0101-abcdef123456#file=0101-abcdef123456")
        .await
        .expect("gigafile resolve");
    assert_eq!(
        resolved.url,
        "https://10.gigafile.nu/download.php?file=0101-abcdef123456"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let offline = host
        .check_online("https://10.gigafile.nu/0101-missing00000#file=0101-missing00000")
        .await
        .expect("gigafile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn gigafile_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["gigafile-folder"],
        &plugin_replay("decrypters/gigafile-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://xgf.nu/SHORT01")
        .await
        .expect("gigafile-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("0101-folder000001"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://10.gigafile.nu/0101-folder000001#file=0101-file0001"
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("first.bin"));
    assert_eq!(res.links[0].size_bytes, Some(4096));
    assert_eq!(res.links[1].filename.as_deref(), Some("second.txt"));
    assert_eq!(res.links[1].size_bytes, Some(8192));

    let err = host
        .decrypt_links("https://10.gigafile.nu/0101-missing00000")
        .await
        .expect_err("offline gigafile folder should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn jumpshare_online_resolve_and_offline() {
    let host = catalog_host(
        &["jumpshare"],
        &plugin_replay("hosters/jumpshare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://jumpshare.com/v/SAMPLE01")
        .await
        .expect("jumpshare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-doc.pdf"));
    assert_eq!(online.size_bytes, Some(65_536));

    let resolved = host
        .resolve_download("https://jumpshare.com/v/SAMPLE01")
        .await
        .expect("jumpshare resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.jumpshare.com/download/SAMPLE01/sample-doc.pdf"
    );

    let offline = host
        .check_online("https://jumpshare.com/v/MISSING1")
        .await
        .expect("jumpshare offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn jumpshare_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["jumpshare-folder"],
        &plugin_replay("decrypters/jumpshare-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://jumpshare.com/b/BUCKET01")
        .await
        .expect("jumpshare-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://jumpshare.com/share/FILE0001?b=BUCKET01"
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("notes.txt"));
    assert_eq!(res.links[0].size_bytes, Some(1024));
    assert_eq!(
        res.links[1].url,
        "https://jumpshare.com/share/FILE0002?b=BUCKET01/SUB00001"
    );
    assert_eq!(res.links[1].filename.as_deref(), Some("nested.bin"));

    let err = host
        .decrypt_links("https://jumpshare.com/b/MISSING1")
        .await
        .expect_err("offline jumpshare folder should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn sugarsync_online_resolve_and_offline() {
    let host = catalog_host(
        &["sugarsync"],
        &plugin_replay("hosters/sugarsync/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.sugarsync.com/pf/D12345_67890")
        .await
        .expect("sugarsync check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-share.zip"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://www.sugarsync.com/pf/D12345_67890")
        .await
        .expect("sugarsync resolve");
    assert_eq!(
        resolved.url,
        "https://www.sugarsync.com/pf/D12345_67890?token=TOKABC123&customData=TOKABC123"
    );

    let offline = host
        .check_online("https://www.sugarsync.com/pf/D99999_00000")
        .await
        .expect("sugarsync offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filefactory_online_resolve_and_offline() {
    let host = catalog_host(
        &["filefactory"],
        &plugin_replay("hosters/filefactory/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.filefactory.com/file/sample01/sample-file.zip")
        .await
        .expect("filefactory check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://www.filefactory.com/file/sample01")
        .await
        .expect("filefactory resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dl/sample01/sample-file.zip"
    );

    let offline = host
        .check_online("https://www.filefactory.com/file/missing1")
        .await
        .expect("filefactory offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filefactory_countdown_resolve() {
    let host = catalog_host(
        &["filefactory"],
        &plugin_replay("hosters/filefactory/replay.json"),
    )
    .await;

    let started = std::time::Instant::now();
    let resolved = host
        .resolve_download("https://www.filefactory.com/file/slow0001")
        .await
        .expect("filefactory countdown resolve");
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "expected countdown wait to run"
    );
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dl/slow0001/slow-file.bin"
    );
    assert_eq!(resolved.filename.as_deref(), Some("slow-file.bin"));
}

#[tokio::test]
async fn rufox_online_resolve_and_offline() {
    let host = catalog_host(&["rufox"], &plugin_replay("hosters/rufox/replay.json")).await;

    let file_online = host
        .check_online("http://files.rufox.ru/?k=abc12345")
        .await
        .expect("rufox file check_online");
    assert_eq!(file_online.state, OnlineState::Online);
    assert_eq!(file_online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(file_online.size_bytes, Some(2_097_152));

    let file_res = host
        .resolve_download("http://files.rufox.ru/?k=abc12345")
        .await
        .expect("rufox file resolve");
    assert_eq!(
        file_res.url,
        "http://files.rufox.ru/download/0123456789abcdef0123456789abcdef"
    );

    let video_res = host
        .resolve_download("https://video.rufox.ru/play/42")
        .await
        .expect("rufox video resolve");
    assert_eq!(
        video_res.url,
        "https://videos.rufox.ru/video/video_VID0042.mp4"
    );
    assert_eq!(video_res.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://video.rufox.ru/play/9999")
        .await
        .expect("rufox offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn yandere_online_resolve_and_offline() {
    let host = catalog_host(&["yandere"], &plugin_replay("hosters/yandere/replay.json")).await;

    let online = host
        .check_online("https://yande.re/post/show/10001")
        .await
        .expect("yandere check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("10001_landscape sky.png"));
    assert_eq!(online.size_bytes, Some(524_288));

    let resolved = host
        .resolve_download("https://yande.re/post/show/10001")
        .await
        .expect("yandere resolve");
    assert_eq!(
        resolved.url,
        "https://files.example.invalid/image/10001.png"
    );

    let offline = host
        .check_online("https://yande.re/post/show/99999")
        .await
        .expect("yandere offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn yandere_list_decrypt_and_offline() {
    let host = catalog_host(
        &["yandere-list"],
        &plugin_replay("decrypters/yandere-list/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://yande.re/post?tags=landscape")
        .await
        .expect("yandere-list decrypt");
    assert_eq!(res.package_name.as_deref(), Some("landscape"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://yande.re/post/show/10001");
    assert_eq!(res.links[1].url, "https://yande.re/post/show/10002");

    let err = host
        .decrypt_links("https://yande.re/post?tags=nonexistent")
        .await
        .expect_err("offline yandere-list should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn model_kartei_online_resolve_and_offline() {
    let host = catalog_host(
        &["model-kartei"],
        &plugin_replay("hosters/model-kartei/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.model-kartei.de/photos/photo/12345/")
        .await
        .expect("model-kartei check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2025_01_02_12345_Studio Portrait.jpg")
    );

    let resolved = host
        .resolve_download("https://www.model-kartei.de/photos/photo/12345/")
        .await
        .expect("model-kartei resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/photos/12345.jpg");

    let offline = host
        .check_online("https://www.model-kartei.de/videos/video/99999/")
        .await
        .expect("model-kartei offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn porndoe_online_resolve_and_offline() {
    let host = catalog_host(&["porndoe"], &plugin_replay("hosters/porndoe/replay.json")).await;

    let online = host
        .check_online("https://porndoe.com/video/12345/sample-clip")
        .await
        .expect("porndoe check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.mp4"));

    let resolved = host
        .resolve_download("https://porndoe.com/video/12345/sample-clip")
        .await
        .expect("porndoe resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/720.mp4");

    let offline = host
        .check_online("https://porndoe.com/video/99999/missing-clip")
        .await
        .expect("porndoe offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn koofr_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["koofr-folder"],
        &plugin_replay("decrypters/koofr-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://k00.fr/short01")
        .await
        .expect("koofr-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Share"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://app.koofr.net/content/links/00000000-0000-0000-0000-000000000001/files/get/readme.txt?path=%2Freadme.txt"
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("readme.txt"));
    assert_eq!(res.links[0].size_bytes, Some(512));
    assert_eq!(
        res.links[1].url,
        "https://app.koofr.net/content/links/00000000-0000-0000-0000-000000000001/files/get/archive.zip?path=%2Fsub%2Farchive.zip"
    );
    assert_eq!(res.links[1].filename.as_deref(), Some("archive.zip"));
    assert_eq!(res.links[1].size_bytes, Some(4096));

    let err = host
        .decrypt_links("https://app.koofr.net/links/00000000-0000-0000-0000-000000000002")
        .await
        .expect_err("offline koofr share should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn wikifeet_decrypt_and_offline() {
    let host = catalog_host(
        &["wikifeet"],
        &plugin_replay("decrypters/wikifeet/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://www.wikifeet.com/Sample_Person")
        .await
        .expect("wikifeet decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Person"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://pics.wikifeet.com/1001.jpg");
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("Sample Person_1001.jpg")
    );
    assert_eq!(res.links[1].url, "https://pics.wikifeet.com/1003.jpg");

    let err = host
        .decrypt_links("https://www.wikifeet.com/Missing_Person")
        .await
        .expect_err("offline wikifeet gallery should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn redirector_tmblr_co() {
    let host = catalog_host(
        &["redirector"],
        &plugin_replay("decrypters/redirector/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://tmblr.co/SAMPLE01")
        .await
        .expect("tmblr.co decrypt");
    assert_eq!(res.links.len(), 1);
    assert_eq!(res.links[0].url, "https://sample.tumblr.com/post/123456789");
}

#[tokio::test]
async fn redirector_snd_sc() {
    let host = catalog_host(
        &["redirector"],
        &plugin_replay("decrypters/redirector/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://snd.sc/SAMPLE01")
        .await
        .expect("snd.sc decrypt");
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://soundcloud.com/sample-artist/sample-track"
    );
}

#[tokio::test]
async fn gelbooru_safebooru_and_xbooru() {
    let hoster = catalog_host(
        &["gelbooru"],
        &plugin_replay("hosters/gelbooru/replay.json"),
    )
    .await;

    let safe = hoster
        .resolve_download("https://safebooru.org/index.php?page=post&s=view&id=20001")
        .await
        .expect("safebooru resolve");
    assert_eq!(
        safe.url,
        "https://safebooru.example.invalid/images/20/sample.jpg"
    );
    assert_eq!(safe.filename.as_deref(), Some("20001.jpg"));

    let xbooru = hoster
        .resolve_download("https://xbooru.com/index.php?page=post&s=view&id=30001")
        .await
        .expect("xbooru resolve");
    assert_eq!(
        xbooru.url,
        "https://img.example.invalid/images/30/sample.png"
    );
    assert_eq!(xbooru.filename.as_deref(), Some("30001.png"));

    let list = catalog_host(
        &["gelbooru-list"],
        &plugin_replay("decrypters/gelbooru-list/replay.json"),
    )
    .await;
    let res = list
        .decrypt_links("https://safebooru.org/index.php?page=post&s=list&tags=nature")
        .await
        .expect("safebooru list decrypt");
    assert_eq!(res.package_name.as_deref(), Some("nature"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://safebooru.org/index.php?page=post&s=view&id=20001"
    );
}

#[tokio::test]
async fn nitroflare_countdown_captcha_and_offline() {
    let host = catalog_host(
        &["nitroflare"],
        &plugin_replay("hosters/nitroflare/replay.json"),
    )
    .await;

    let seen: Arc<Mutex<Option<(String, CaptchaChallenge)>>> = Arc::new(Mutex::new(None));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_TOKEN".to_owned())
        })
    }));

    let online = host
        .check_online("https://nitroflare.com/view/SAMPLEFILE123")
        .await
        .expect("nitroflare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let started = std::time::Instant::now();
    let resolved = host
        .resolve_download("https://nitro.download/view/SAMPLEFILE123")
        .await
        .expect("nitroflare resolve");
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "expected nitroflare countdown wait to run"
    );
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/d/SAMPLEFILE123/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let (plugin_id, challenge) = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("nitroflare captcha solver called");
    assert_eq!(plugin_id, "nitroflare");
    assert!(
        matches!(
            challenge,
            CaptchaChallenge::Token {
                ref provider,
                ref site_key,
                ref page_url,
            } if provider == "hcaptcha"
                && site_key == "sample-hcaptcha-key"
                && page_url == "https://nitroflare.com/view/SAMPLEFILE123/free"
        ),
        "{challenge:?}"
    );

    let offline = host
        .check_online("https://nitroflare.com/view/MISSINGFILE99")
        .await
        .expect("nitroflare offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn uploadhaven_countdown_and_offline() {
    let host = catalog_host(
        &["uploadhaven"],
        &plugin_replay("hosters/uploadhaven/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://uploadhaven.com/download/0123456789abcdef0123456789abcdef")
        .await
        .expect("uploadhaven check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-release.zip"));
    assert_eq!(online.size_bytes, Some(44_564_480));

    let started = std::time::Instant::now();
    let resolved = host
        .resolve_download("https://uploadhaven.com/download/0123456789abcdef0123456789abcdef")
        .await
        .expect("uploadhaven resolve");
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "expected uploadhaven countdown wait to run"
    );
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/get/sample-release.zip?key=abc123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-release.zip"));

    let offline = host
        .check_online("https://uploadhaven.com/download/ffffffffffffffffffffffffffffffff")
        .await
        .expect("uploadhaven offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pornlib_online_resolve_and_offline() {
    let host = catalog_host(&["pornlib"], &plugin_replay("hosters/pornlib/replay.json")).await;

    let online = host
        .check_online("https://www.pornlib.com/video/sample-clip-12345")
        .await
        .expect("pornlib check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.mp4"));

    let resolved = host
        .resolve_download("https://www.pornlib.com/video/sample-clip-12345")
        .await
        .expect("pornlib resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/videos/12345_hq.mp4"
    );

    let offline = host
        .check_online("https://www.pornlib.com/video/missing-99999")
        .await
        .expect("pornlib offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn efukt_online_resolve_and_offline() {
    let host = catalog_host(&["efukt"], &plugin_replay("hosters/efukt/replay.json")).await;

    let vid = host
        .resolve_download("https://efukt.com/12345_Sample_Video.html")
        .await
        .expect("efukt video resolve");
    assert_eq!(vid.url, "https://cdn.example.invalid/videos/12345.mp4");
    assert_eq!(vid.filename.as_deref(), Some("Sample Video.mp4"));

    let gif = host
        .resolve_download("https://efukt.com/view.gif.php?id=67890")
        .await
        .expect("efukt gif resolve");
    assert_eq!(gif.url, "https://cdn.example.invalid/gifs/67890.gif");
    assert_eq!(gif.filename.as_deref(), Some("Sample Animation.gif"));

    let offline = host
        .check_online("https://efukt.com/99999_Missing.html")
        .await
        .expect("efukt offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn trendyporn_online_resolve_and_offline() {
    let host = catalog_host(
        &["trendyporn"],
        &plugin_replay("hosters/trendyporn/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.trendyporn.com/video/sample-video-12345.html")
        .await
        .expect("trendyporn resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/720.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("sample video.mp4"));

    let offline = host
        .check_online("https://www.trendyporn.com/video/missing-99999.html")
        .await
        .expect("trendyporn offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn homemoviestube_online_resolve_and_offline() {
    let host = catalog_host(
        &["homemoviestube"],
        &plugin_replay("hosters/homemoviestube/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.homemoviestube.com/videos/12345/sample-home-clip.html")
        .await
        .expect("homemoviestube resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/videos/12345.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Home Clip.mp4"));

    let offline = host
        .check_online("https://www.homemoviestube.com/videos/99999/missing.html")
        .await
        .expect("homemoviestube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn zaycev_online_resolve_and_offline() {
    let host = catalog_host(&["zaycev"], &plugin_replay("hosters/zaycev/replay.json")).await;

    let online = host
        .check_online("https://zaycev.net/pages/100/10001.shtml")
        .await
        .expect("zaycev check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Artist - Sample Track.mp3")
    );
    assert_eq!(online.size_bytes, Some(5_242_880));

    let resolved = host
        .resolve_download("https://zaycev.net/pages/100/10001.shtml")
        .await
        .expect("zaycev resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/audio/10001.mp3");

    let offline = host
        .check_online("https://zaycev.net/pages/100/99999.shtml")
        .await
        .expect("zaycev offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn zaycev_artist_decrypt_and_offline() {
    let host = catalog_host(
        &["zaycev-artist"],
        &plugin_replay("decrypters/zaycev-artist/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://zaycev.net/artist/5001")
        .await
        .expect("zaycev-artist decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Artist"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://zaycev.net/pages/100/10001.shtml");

    let err = host
        .decrypt_links("https://zaycev.net/artist/99999")
        .await
        .expect_err("offline zaycev artist should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn novelcool_online_resolve_and_offline() {
    let host = catalog_host(
        &["novelcool"],
        &plugin_replay("hosters/novelcool/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.novelcool.com/chapter/Sample-Chapter-1/10001-1.html")
        .await
        .expect("novelcool resolve");
    assert_eq!(
        resolved.url,
        "https://img.example.invalid/pages/10001_1.webp"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample Series - 1 - 1.webp")
    );

    let offline = host
        .check_online("https://www.novelcool.com/chapter/Missing-Chapter-9/99999-1.html")
        .await
        .expect("novelcool offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn novelcool_crawler_decrypt_and_offline() {
    let host = catalog_host(
        &["novelcool-crawler"],
        &plugin_replay("decrypters/novelcool-crawler/replay.json"),
    )
    .await;

    let chap = host
        .decrypt_links("https://www.novelcool.com/chapter/Sample-Chapter-1/10001/")
        .await
        .expect("novelcool chapter decrypt");
    assert_eq!(chap.package_name.as_deref(), Some("Sample Series - 1"));
    assert_eq!(chap.links.len(), 2);
    assert_eq!(
        chap.links[0].url,
        "https://www.novelcool.com/chapter/Sample-Chapter-1/10001-1.html"
    );

    let novel = host
        .decrypt_links("https://www.novelcool.com/novel/Sample-Series.html")
        .await
        .expect("novelcool novel decrypt");
    assert_eq!(novel.package_name.as_deref(), Some("Sample Series"));
    assert_eq!(novel.links.len(), 2);
    assert_eq!(novel.links[0].url, "https://img.example.invalid/cover.jpg");
    assert_eq!(
        novel.links[1].url,
        "https://www.novelcool.com/chapter/Sample-Chapter-1/10001/"
    );

    let err = host
        .decrypt_links("https://www.novelcool.com/novel/Missing-Series.html")
        .await
        .expect_err("offline novelcool novel should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn eightmuses_online_resolve_and_offline() {
    let host = catalog_host(
        &["eightmuses"],
        &plugin_replay("hosters/eightmuses/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://comics.8muses.com/comics/picture/Sample-Comic/Issue-1/1")
        .await
        .expect("eightmuses resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/image/fl/sample01.jpg"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample-Comic_Issue-1_1.jpg")
    );

    let offline = host
        .check_online("https://comics.8muses.com/comics/picture/Missing-Comic/Issue-9/1")
        .await
        .expect("eightmuses offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn eightmuses_album_decrypt_and_offline() {
    let host = catalog_host(
        &["eightmuses-album"],
        &plugin_replay("decrypters/eightmuses-album/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://comics.8muses.com/comics/album/Sample-Comic/Issue-1")
        .await
        .expect("eightmuses-album decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample-Comic-Issue-1"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://comics.8muses.com/comics/picture/Sample-Comic/Issue-1/1"
    );

    let err = host
        .decrypt_links("https://comics.8muses.com/comics/album/Missing-Comic/Issue-9")
        .await
        .expect_err("offline 8muses album should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn bdsmlr_decrypt_and_offline() {
    let host = catalog_host(&["bdsmlr"], &plugin_replay("decrypters/bdsmlr/replay.json")).await;

    let res = host
        .decrypt_links("https://sampleblog.bdsmlr.com/post/10001")
        .await
        .expect("bdsmlr post decrypt");
    assert_eq!(res.package_name.as_deref(), Some("sampleblog_10001"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://cdn.example.invalid/uploads/photos/2026/01/img1.jpg"
    );
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("sampleblog_10001.jpg")
    );

    let err = host
        .decrypt_links("https://sampleblog.bdsmlr.com/post/99999")
        .await
        .expect_err("offline bdsmlr post should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn wallpaperscraft_decrypt_and_offline() {
    let host = catalog_host(
        &["wallpaperscraft"],
        &plugin_replay("decrypters/wallpaperscraft/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://wallpaperscraft.com/wallpaper/mountain_lake_12345")
        .await
        .expect("wallpaperscraft decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Mountain Lake"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://images.example.invalid/image/single/mountain_lake_12345_3840x2160.jpg"
    );
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("mountain_lake_12345_3840x2160.jpg")
    );

    let err = host
        .decrypt_links("https://wallpaperscraft.com/wallpaper/missing_99999")
        .await
        .expect_err("offline wallpaperscraft should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn transfiles_online_resolve_and_offline() {
    let host = catalog_host(
        &["transfiles"],
        &plugin_replay("hosters/transfiles/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://transfiles.ru/sample01")
        .await
        .expect("transfiles check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample01.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://transfiles.ru/sample01")
        .await
        .expect("transfiles resolve");
    assert_eq!(resolved.url, "https://dl1.example.invalid/getFiles/987654");
    assert_eq!(resolved.filename.as_deref(), Some("sample01.zip"));

    let offline = host
        .check_online("https://transfiles.ru/missing99")
        .await
        .expect("transfiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn trannytube_online_resolve_and_offline() {
    let host = catalog_host(
        &["trannytube"],
        &plugin_replay("hosters/trannytube/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.trannytube.tv/movies/12345/sample-clip")
        .await
        .expect("trannytube resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/video1/f/sample.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://www.trannytube.tv/movies/99999/missing-clip")
        .await
        .expect("trannytube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn simfileshare_online_resolve_and_offline() {
    let host = catalog_host(
        &["simfileshare"],
        &plugin_replay("hosters/simfileshare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://simfileshare.net/download/123456/")
        .await
        .expect("simfileshare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-mod.package"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://simfileshare.net/download/123456/")
        .await
        .expect("simfileshare resolve");
    assert_eq!(resolved.url, "https://simfileshare.net/download/123456/");

    let offline = host
        .check_online("https://simfil.es/999999/")
        .await
        .expect("simfileshare offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn bdsmstreak_online_resolve_and_offline() {
    let host = catalog_host(
        &["bdsmstreak"],
        &plugin_replay("hosters/bdsmstreak/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://bdsmstreak.com/video/10001/sample-video")
        .await
        .expect("bdsmstreak resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/media/sample.mp4?tok=abc"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video.mp4"));

    let offline = host
        .check_online("https://bdsmstreak.com/video/99999/missing")
        .await
        .expect("bdsmstreak offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imagepond_online_resolve_and_offline() {
    let host = catalog_host(
        &["imagepond"],
        &plugin_replay("hosters/imagepond/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.imagepond.net/i/abc123")
        .await
        .expect("imagepond check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-photo.jpg"));
    assert_eq!(online.size_bytes, Some(460_800));

    let resolved = host
        .resolve_download("https://www.imagepond.net/i/abc123")
        .await
        .expect("imagepond resolve");
    assert_eq!(
        resolved.url,
        "https://www.imagepond.net/i/abc123/download/file"
    );

    let offline = host
        .check_online("https://www.imagepond.net/i/missing99")
        .await
        .expect("imagepond offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn whatboyswant_online_resolve_and_offline() {
    let host = catalog_host(
        &["whatboyswant"],
        &plugin_replay("hosters/whatboyswant/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://whatboyswant.com/babes/sample-set/12345")
        .await
        .expect("whatboyswant resolve");
    assert_eq!(
        resolved.url,
        "https://whatboyswant.com/media/photos/12345.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Photo.jpg"));

    let offline = host
        .check_online("https://whatboyswant.com/babes/missing/99999")
        .await
        .expect("whatboyswant offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn onex_online_resolve_and_offline() {
    let host = catalog_host(&["onex"], &plugin_replay("hosters/onex/replay.json")).await;

    let resolved = host
        .resolve_download("https://1x.com/photo/123456")
        .await
        .expect("1x resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/images/user/sample-123456.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Mountain Sunrise.jpg"));

    let offline = host
        .check_online("https://1x.com/photo/999999")
        .await
        .expect("1x offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pdfdrive_online_resolve_and_offline() {
    let host = catalog_host(
        &["pdfdrive"],
        &plugin_replay("hosters/pdfdrive/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.pdfdrive.com/sample-handbook-e123456.html")
        .await
        .expect("pdfdrive check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample handbook.pdf"));
    assert_eq!(online.size_bytes, Some(5_767_168));

    let resolved = host
        .resolve_download("https://www.pdfdrive.com/sample-handbook-e123456.html")
        .await
        .expect("pdfdrive resolve");
    assert_eq!(
        resolved.url,
        "https://www.pdfdrive.com/download.pdf?id=123456&h=abc123&u=cache&ext=pdf"
    );

    let offline = host
        .check_online("https://www.pdfdrive.com/missing-book-e999999.html")
        .await
        .expect("pdfdrive offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filehorse_online_resolve_and_offline() {
    let host = catalog_host(
        &["filehorse"],
        &plugin_replay("hosters/filehorse/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.filehorse.com/download-sample-app/")
        .await
        .expect("filehorse check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample App 1.0.exe"));
    assert_eq!(online.size_bytes, Some(19_398_656));

    let resolved = host
        .resolve_download("https://www.filehorse.com/download-sample-app/")
        .await
        .expect("filehorse resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/files/sample-app-1.0.exe"
    );

    let offline = host
        .check_online("https://www.filehorse.com/download-missing-app/")
        .await
        .expect("filehorse offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn vikingfile_online_resolve_and_offline() {
    let host = catalog_host(
        &["vikingfile"],
        &plugin_replay("hosters/vikingfile/replay.json"),
    )
    .await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_TS_TOKEN".to_owned())
        })
    }));

    let online = host
        .check_online("https://vikingfile.com/f/AbCdEf1234")
        .await
        .expect("vikingfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.7z"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://vikingf1le.us.to/f/AbCdEf1234")
        .await
        .expect("vikingfile resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dl/AbCdEf1234/sample-archive.7z"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.7z"));
    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "vikingfile");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAABsamplekey"
    ));

    let offline = host
        .check_online("https://vikingfile.com/f/Missing000")
        .await
        .expect("vikingfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn emuparadise_online_resolve_and_offline() {
    let host = catalog_host(
        &["emuparadise"],
        &plugin_replay("hosters/emuparadise/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.emuparadise.me/Sample_System/Sample_Game/12345-download")
        .await
        .expect("emuparadise check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Game.zip"));

    let resolved = host
        .resolve_download("https://www.emuparadise.me/Sample_System/Sample_Game/12345-download")
        .await
        .expect("emuparadise resolve");
    assert_eq!(
        resolved.url,
        "https://www.emuparadise.me/roms/get-download.php?gid=12345&token=abc"
    );

    let offline = host
        .check_online("https://www.emuparadise.me/Sample_System/Missing_Game/99999-download")
        .await
        .expect("emuparadise offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn emuparadise_rom_decrypt_and_offline() {
    let host = catalog_host(
        &["emuparadise-rom"],
        &plugin_replay("decrypters/emuparadise-rom/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://www.emuparadise.me/Sample_System/Sample_Game/12345")
        .await
        .expect("emuparadise-rom decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Game"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://www.emuparadise.me/Sample_System/Sample_Game/12345-download-1"
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("Sample Game Disc 1"));

    let err = host
        .decrypt_links("https://www.emuparadise.me/Sample_System/Missing_Game/99999")
        .await
        .expect_err("offline emuparadise rom should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn ctfile_online_resolve_and_offline() {
    let host = catalog_host(&["ctfile"], &plugin_replay("hosters/ctfile/replay.json")).await;

    let online = host
        .check_online("https://ctfile.com/f/1001-2002-abcdef")
        .await
        .expect("ctfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(10_485_760));

    let resolved = host
        .resolve_download("https://ctfile.com/f/1001-2002-abcdef")
        .await
        .expect("ctfile resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/down/sample-pack.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));

    let offline = host
        .check_online("https://ctfile.com/fs/1001-9999")
        .await
        .expect("ctfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ctfile_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["ctfile-folder"],
        &plugin_replay("decrypters/ctfile-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://ctfile.com/dir/1001-3003")
        .await
        .expect("ctfile-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://ctfile.com/fs/1001-2002");
    assert_eq!(res.links[0].filename.as_deref(), Some("sample-one.zip"));
    assert_eq!(res.links[0].size_bytes, Some(4_194_304));

    let err = host
        .decrypt_links("https://ctfile.com/dir/1001-9999")
        .await
        .expect_err("offline ctfile folder should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn fex_online_resolve_and_offline() {
    let host = catalog_host(&["fex"], &plugin_replay("hosters/fex/replay.json")).await;

    let online = host
        .check_online("https://fex.net/folder/abc1234/file/5001")
        .await
        .expect("fex check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-doc.pdf"));
    assert_eq!(online.size_bytes, Some(262_144));

    let resolved = host
        .resolve_download("https://fex.net/folder/abc1234/file/5001")
        .await
        .expect("fex resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/fex/5001/sample-doc.pdf"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-doc.pdf"));
    assert_eq!(
        resolved.headers.get("Cookie").map(String::as_str),
        Some("token=anon-tok-123")
    );

    let offline = host
        .check_online("https://fex.net/folder/missing9/file/9999")
        .await
        .expect("fex offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn fex_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["fex-folder"],
        &plugin_replay("decrypters/fex-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://fex.net/s/abc1234")
        .await
        .expect("fex-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("abc1234"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://fex.net/folder/abc1234/file/5001");
    assert_eq!(res.links[0].filename.as_deref(), Some("sample-doc.pdf"));
    assert_eq!(res.links[1].url, "https://fex.net/folder/abc1234/file/5003");
    assert_eq!(res.links[1].filename.as_deref(), Some("nested-file.bin"));

    let err = host
        .decrypt_links("https://fex.net/s/missing9")
        .await
        .expect_err("offline fex folder should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn transferit_online_resolve_and_offline() {
    let host = catalog_host(
        &["transferit"],
        &plugin_replay("hosters/transferit/replay.json"),
    )
    .await;

    let url = "https://transfer.it/t/AbCdEf123456/node/NODE0001#EREREREREREREREREREREQ";
    let online = host
        .check_online(url)
        .await
        .expect("transferit check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(4096));

    let resolved = host
        .resolve_download(url)
        .await
        .expect("transferit resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/dl/NODE0001");
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.zip"));

    let offline = host
        .check_online("https://transfer.it/t/Missing12345/node/NODE9999#EREREREREREREREREREREQ")
        .await
        .expect("transferit offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn transferit_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["transferit-folder"],
        &plugin_replay("decrypters/transferit-folder/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://transfer.it/t/AbCdEf123456")
        .await
        .expect("transferit-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Transfer"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://transfer.it/t/AbCdEf123456/node/NODE0001#EREREREREREREREREREREQ"
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(res.links[0].size_bytes, Some(4096));
    assert_eq!(res.links[1].filename.as_deref(), Some("second-doc.pdf"));

    let err = host
        .decrypt_links("https://transfer.it/t/Missing12345")
        .await
        .expect_err("offline transferit folder should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn uupload_online_resolve_and_offline() {
    let host = catalog_host(&["uupload"], &plugin_replay("hosters/uupload/replay.json")).await;

    let online = host
        .check_online("https://uupload.ir/view/sample_pack_abc1.zip/")
        .await
        .expect("uupload check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample_pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://uupload.ir/view/sample_pack_abc1.zip/")
        .await
        .expect("uupload resolve");
    assert_eq!(
        resolved.url,
        "https://s1.example.invalid/filelink/tok123/sample_pack.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample_pack.zip"));

    let offline = host
        .check_online("https://uupload.ir/view/missing_file.zip/")
        .await
        .expect("uupload offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pimpandhost_image_album_and_offline() {
    let host = catalog_host(
        &["pimpandhost"],
        &plugin_replay("hosters/pimpandhost/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://pimpandhost.com/image/12345678")
        .await
        .expect("pimpandhost check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-photo.jpg"));
    assert_eq!(online.size_bytes, Some(1_572_864));

    let resolved = host
        .resolve_download("https://pimpandhost.com/image/12345678")
        .await
        .expect("pimpandhost resolve");
    assert_eq!(resolved.url, "https://ist.example.invalid/img/12345678.jpg");

    let offline = host
        .check_online("https://pimpandhost.com/image/99999999")
        .await
        .expect("pimpandhost offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let album_host = catalog_host(
        &["pimpandhost-album"],
        &plugin_replay("decrypters/pimpandhost-album/replay.json"),
    )
    .await;
    let album = album_host
        .decrypt_links("https://pimpandhost.com/album/555001")
        .await
        .expect("pimpandhost-album decrypt");
    assert_eq!(album.package_name.as_deref(), Some("Sample Album"));
    assert_eq!(album.links.len(), 2);
    assert_eq!(album.links[0].url, "https://pimpandhost.com/image/10001");
    assert_eq!(album.links[0].filename.as_deref(), Some("first.jpg"));
    assert_eq!(album.links[0].size_bytes, Some(524_288));

    let err = album_host
        .decrypt_links("https://pimpandhost.com/album/999999")
        .await
        .expect_err("offline pimpandhost album should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn mydaddy_resolve_and_offline() {
    let host = catalog_host(&["mydaddy"], &plugin_replay("hosters/mydaddy/replay.json")).await;

    let resolved = host
        .resolve_download("https://mydaddy.cc/video/sample123/")
        .await
        .expect("mydaddy resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/pubs/vid999/720.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample123.mp4"));

    let offline = host
        .check_online("https://mydaddy.cc/video/missing99/")
        .await
        .expect("mydaddy offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pornxp_resolve_and_offline() {
    let host = catalog_host(&["pornxp"], &plugin_replay("hosters/pornxp/replay.json")).await;

    let resolved = host
        .resolve_download("https://pxp.news/videos/123456")
        .await
        .expect("pornxp resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/v/123456_1080.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video Title.mp4"));

    let offline = host
        .check_online("https://pxp.news/videos/999999")
        .await
        .expect("pornxp offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sendvid_resolve_and_offline() {
    let host = catalog_host(&["sendvid"], &plugin_replay("hosters/sendvid/replay.json")).await;

    let resolved = host
        .resolve_download("https://sendvid.com/abc12345")
        .await
        .expect("sendvid resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/v/abc12345.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://sendvid.com/missing01")
        .await
        .expect("sendvid offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn vporno_resolve_and_offline() {
    let host = catalog_host(&["vporno"], &plugin_replay("hosters/vporno/replay.json")).await;

    let resolved = host
        .resolve_download("https://www.vporno.tv/123456/sample-video")
        .await
        .expect("vporno resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/videos/123456.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video.mp4"));

    let offline = host
        .check_online("https://www.vporno.tv/999999/missing-video")
        .await
        .expect("vporno offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sendgb_online_resolve_folder_and_offline() {
    let host = catalog_host(&["sendgb"], &plugin_replay("hosters/sendgb/replay.json")).await;

    let file_url = "https://www.sendgb.com/download/AbCdEf12345/file/sel001";
    let online = host
        .check_online(file_url)
        .await
        .expect("sendgb check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download(file_url)
        .await
        .expect("sendgb resolve");
    assert_eq!(
        resolved.url,
        "https://r2.example.invalid/AbCdEf12345/sample-archive.zip?sig=tok1"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let offline = host
        .check_online("https://www.sendgb.com/download/Missing9999/file/sel001")
        .await
        .expect("sendgb offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let folder_host = catalog_host(
        &["sendgb-folder"],
        &plugin_replay("decrypters/sendgb-folder/replay.json"),
    )
    .await;
    let folder = folder_host
        .decrypt_links("https://www.sendgb.com/en/download/AbCdEf12345")
        .await
        .expect("sendgb-folder decrypt");
    assert_eq!(folder.package_name.as_deref(), Some("Sample Transfer"));
    assert_eq!(folder.links.len(), 2);
    assert_eq!(
        folder.links[0].url,
        "https://www.sendgb.com/download/AbCdEf12345/file/sel001"
    );
    assert_eq!(folder.links[0].filename.as_deref(), Some("first.pdf"));
    assert_eq!(folder.links[0].size_bytes, Some(102_400));

    let err = folder_host
        .decrypt_links("https://www.sendgb.com/download/Missing9999")
        .await
        .expect_err("offline sendgb folder should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn youpic_resolve_and_offline() {
    let host = catalog_host(&["youpic"], &plugin_replay("hosters/youpic/replay.json")).await;

    let resolved = host
        .resolve_download("https://youpic.com/sampleuser/100000000000001/100000000000002")
        .await
        .expect("youpic resolve");
    assert_eq!(
        resolved.url,
        "https://youpic.com/i/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb00000000bbbbbb00001271"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Mountain Dawn.jpg"));

    let offline = host
        .check_online("https://youpic.com/sampleuser/100000000000001/999999999999999")
        .await
        .expect("youpic offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn zophar_hoster_page_and_offline() {
    let host = catalog_host(&["zophar"], &plugin_replay("hosters/zophar/replay.json")).await;

    let online = host
        .check_online("https://www.zophar.net/download_file/12345")
        .await
        .expect("zophar check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-emu-1.0.zip"));
    assert_eq!(online.size_bytes, Some(524_288));

    let resolved = host
        .resolve_download("https://www.zophar.net/download_file/12345")
        .await
        .expect("zophar resolve");
    assert_eq!(
        resolved.url,
        "https://files.example.invalid/emu/sample-emu-1.0.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-emu-1.0.zip"));

    let offline = host
        .check_online("https://www.zophar.net/download_file/99999")
        .await
        .expect("zophar offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let page = catalog_host(
        &["zophar-page"],
        &plugin_replay("decrypters/zophar-page/replay.json"),
    )
    .await;
    let res = page
        .decrypt_links("https://www.zophar.net/snes/sample-emu.html")
        .await
        .expect("zophar-page decrypt");
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://www.zophar.net/download_file/12345"
    );
    assert_eq!(res.links[0].size_bytes, Some(524_288));

    let err = page
        .decrypt_links("https://www.zophar.net/snes/missing-emu.html")
        .await
        .expect_err("offline zophar page should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn uploadee_resolve_and_offline() {
    let host = catalog_host(
        &["uploadee"],
        &plugin_replay("hosters/uploadee/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.upload.ee/files/12345678/sample-archive.zip.html")
        .await
        .expect("uploadee check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://upload.ee/files/12345678/sample-archive.zip.html")
        .await
        .expect("uploadee resolve");
    assert_eq!(
        resolved.url,
        "https://cdn1.example.invalid/download/12345678/tok001/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let offline = host
        .check_online("https://www.upload.ee/files/99999999/missing.zip.html")
        .await
        .expect("uploadee offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filestore_countdown_resolve_and_offline() {
    let host = catalog_host(
        &["filestore"],
        &plugin_replay("hosters/filestore/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://filestore.to/?d=SAMPLE1234")
        .await
        .expect("filestore check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let started = std::time::Instant::now();
    let resolved = host
        .resolve_download("https://filestore.to/?d=SAMPLE1234")
        .await
        .expect("filestore resolve");
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "expected filestore countdown wait to run"
    );
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/free/SAMPLE1234/sample-pack.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));

    let offline = host
        .check_online("https://filestore.to/?d=MISSING999")
        .await
        .expect("filestore offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hidrive_hoster_share_and_offline() {
    let host = catalog_host(&["hidrive"], &plugin_replay("hosters/hidrive/replay.json")).await;

    let online = host
        .check_online("https://my.hidrive.com/lnk/AbCd1234")
        .await
        .expect("hidrive check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample doc.pdf"));
    assert_eq!(online.size_bytes, Some(204_800));

    let resolved = host
        .resolve_download("https://my.hidrive.com/lnk/AbCd1234")
        .await
        .expect("hidrive resolve");
    assert_eq!(
        resolved.url,
        "https://my.hidrive.com/api/sharelink/download?id=AbCd1234&download_code=dlcode99"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample doc.pdf"));

    let folder_file = host
        .check_online("https://my.hidrive.com/share/ShareKey01#file_id=f100.1")
        .await
        .expect("hidrive folder file check_online");
    assert_eq!(folder_file.state, OnlineState::Online);
    assert_eq!(folder_file.filename.as_deref(), Some("photo.jpg"));
    assert_eq!(folder_file.size_bytes, Some(65_536));

    let offline = host
        .check_online("https://my.hidrive.com/lnk/Missing00")
        .await
        .expect("hidrive offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let share = catalog_host(
        &["hidrive-share"],
        &plugin_replay("decrypters/hidrive-share/replay.json"),
    )
    .await;
    let res = share
        .decrypt_links("https://my.hidrive.com/share/ShareKey01")
        .await
        .expect("hidrive-share decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Public Folder"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://my.hidrive.com/share/ShareKey01#file_id=f100.1"
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("photo.jpg"));
    assert_eq!(res.links[1].filename.as_deref(), Some("notes 1.txt"));
    assert_eq!(res.links[1].size_bytes, Some(1024));

    let err = share
        .decrypt_links("https://my.hidrive.com/share/MissingKey")
        .await
        .expect_err("offline hidrive share should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn webshare_hoster_folder_and_offline() {
    let host = catalog_host(
        &["webshare"],
        &plugin_replay("hosters/webshare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://webshare.cz/#/file/Ab12Cd34Ef/sample-video-mkv")
        .await
        .expect("webshare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-video.mkv"));
    assert_eq!(online.size_bytes, Some(10_485_760));

    let resolved = host
        .resolve_download("https://webshare.cz/Ab12Cd34Ef")
        .await
        .expect("webshare resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/Ab12Cd34Ef/sample-video.mkv?sig=abc"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-video.mkv"));

    let offline = host
        .check_online("https://webshare.cz/file/Missing123/")
        .await
        .expect("webshare offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let folder = catalog_host(
        &["webshare-folder"],
        &plugin_replay("decrypters/webshare-folder/replay.json"),
    )
    .await;
    let res = folder
        .decrypt_links("https://webshare.cz/#/folder/FolderKey01")
        .await
        .expect("webshare-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Collection"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://webshare.cz/#/file/Ab12Cd34Ef");
    assert_eq!(res.links[0].filename.as_deref(), Some("part1.zip"));
    assert_eq!(res.links[0].size_bytes, Some(102_400));

    let err = folder
        .decrypt_links("https://webshare.cz/#/folder/MissingFold")
        .await
        .expect_err("offline webshare folder should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn stackstorage_hoster_share_and_offline() {
    let host = catalog_host(
        &["stackstorage"],
        &plugin_replay("hosters/stackstorage/replay.json"),
    )
    .await;

    let file_url = "https://demo.stackstorage.com/s/ShareToken01/file/101/report.pdf";
    let online = host
        .check_online(file_url)
        .await
        .expect("stackstorage check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("report.pdf"));

    let resolved = host
        .resolve_download(file_url)
        .await
        .expect("stackstorage resolve");
    assert_eq!(
        resolved.url,
        "https://demo.stackstorage.com/api/v2/share/ShareToken01/files/101/download/report.pdf?contentDisposition=1&CSRF-Token=csrf_tok_01"
    );
    assert_eq!(resolved.filename.as_deref(), Some("report.pdf"));
    assert_eq!(
        resolved.headers.get("Cookie").map(String::as_str),
        Some("ShareSession=sess_tok_01")
    );

    let offline = host
        .check_online("https://demo.stackstorage.com/s/MissingShare/file/101/report.pdf")
        .await
        .expect("stackstorage offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let share = catalog_host(
        &["stackstorage-share"],
        &plugin_replay("decrypters/stackstorage-share/replay.json"),
    )
    .await;
    let res = share
        .decrypt_links("https://demo.stackstorage.com/s/ShareToken01")
        .await
        .expect("stackstorage-share decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Project Files"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, file_url);
    assert_eq!(res.links[0].filename.as_deref(), Some("report.pdf"));
    assert_eq!(res.links[0].size_bytes, Some(40_960));
    assert_eq!(res.links[1].filename.as_deref(), Some("data.csv"));

    let err = share
        .decrypt_links("https://demo.stackstorage.com/s/MissingShare")
        .await
        .expect_err("offline stackstorage share should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn megagames_cdn_link_direct_link_and_offline() {
    let host = catalog_host(
        &["megagames"],
        &plugin_replay("hosters/megagames/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://megagames.com/trainers/sample-trainer-v1-0")
        .await
        .expect("megagames check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample.Trainer.v1.0.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://megagames.com/trainers/sample-trainer-v1-0")
        .await
        .expect("megagames resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/files/Sample.Trainer.v1.0.zip"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample.Trainer.v1.0.zip")
    );
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://megagames.com/trainers/sample-trainer-v1-0")
    );

    let direct = host
        .resolve_download("https://megagames.com/mods/sample-mod")
        .await
        .expect("megagames direct resolve");
    assert_eq!(direct.url, "https://megagames.com/get/123456/0");
    assert_eq!(direct.filename.as_deref(), Some("Sample.Mod.v2.rar"));

    let offline = host
        .check_online("https://megagames.com/trainers/missing-trainer")
        .await
        .expect("megagames offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filetransfer_package_resolve_and_offline() {
    let host = catalog_host(
        &["filetransfer"],
        &plugin_replay("hosters/filetransfer/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://filetransfer.io/data-package/SAMPLE1234")
        .await
        .expect("filetransfer check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://filetransfer.io/data-package/SAMPLE1234")
        .await
        .expect("filetransfer resolve");
    assert_eq!(
        resolved.url,
        "https://filetransfer.io/data-package/SAMPLE1234/download"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));

    let offline = host
        .check_online("https://filetransfer.io/data-package/MISSING999")
        .await
        .expect("filetransfer offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn mixupload_track_resolve_and_offline() {
    let host = catalog_host(
        &["mixupload"],
        &plugin_replay("hosters/mixupload/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://mixupload.org/track/sample-track-987654")
        .await
        .expect("mixupload check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Artist - Sample Track.mp3")
    );
    assert_eq!(online.size_bytes, Some(4_194_304));

    let resolved = host
        .resolve_download("https://mixupload.org/track/sample-track-987654")
        .await
        .expect("mixupload resolve");
    assert_eq!(
        resolved.url,
        "https://mixupload.org/player/play/987654/0/track.mp3"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample Artist - Sample Track.mp3")
    );

    let offline = host
        .check_online("https://mixupload.org/track/missing-111111")
        .await
        .expect("mixupload offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn cloudup_file_resolve_and_offline() {
    let host = catalog_host(&["cloudup"], &plugin_replay("hosters/cloudup/replay.json")).await;

    let online = host
        .check_online("https://cloudup.com/iAbCdEf1234")
        .await
        .expect("cloudup check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample.bin"));
    assert_eq!(online.size_bytes, Some(2048));

    let resolved = host
        .resolve_download("https://cloudup.com/iAbCdEf1234")
        .await
        .expect("cloudup resolve");
    assert_eq!(
        resolved.url,
        "https://cloudup.com/files/iAbCdEf1234/download"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample.bin"));

    let offline = host
        .check_online("https://cloudup.com/iMissing123")
        .await
        .expect("cloudup offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn four_sync_file_resolve_and_offline() {
    let host = catalog_host(&["4sync"], &plugin_replay("hosters/4sync/replay.json")).await;

    let online = host
        .check_online("https://www.4sync.com/file/AbCd_123")
        .await
        .expect("4sync check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample file.bin"));
    assert_eq!(online.size_bytes, Some(1_572_864));

    let resolved = host
        .resolve_download("https://www.4sync.com/file/AbCd_123")
        .await
        .expect("4sync resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.4sync.com/download/AbCd_123/sample_file.bin"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample file.bin"));

    let offline = host
        .check_online("https://www.4sync.com/file/Missing_9")
        .await
        .expect("4sync offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn cloudfam_package_resolve_and_offline() {
    let host = catalog_host(
        &["cloudfam"],
        &plugin_replay("hosters/cloudfam/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://cloudfam.io/abcd1234efgh")
        .await
        .expect("cloudfam check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample.bin"));
    assert_eq!(online.size_bytes, Some(3_670_016));

    let resolved = host
        .resolve_download("https://cloudfam.io/abcd1234efgh")
        .await
        .expect("cloudfam resolve");
    assert_eq!(
        resolved.url,
        "https://cloudfam.io/download_handler.php?slug=abcd1234efgh"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample.bin"));

    let offline = host
        .check_online("https://cloudfam.io/missing1234")
        .await
        .expect("cloudfam offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ebiblioteca_collection_single_and_offline() {
    let host = catalog_host(
        &["ebiblioteca"],
        &plugin_replay("decrypters/ebiblioteca/replay.json"),
    )
    .await;

    let collection = host
        .decrypt_links("https://ebiblioteca.org/lecturas/?/v/123")
        .await
        .expect("ebiblioteca collection");
    assert_eq!(collection.package_name.as_deref(), Some("Sample Book"));
    let urls: Vec<&str> = collection
        .links
        .iter()
        .map(|link| link.url.as_str())
        .collect();
    assert_eq!(
        urls,
        vec![
            "https://dl.example.invalid/one.pdf",
            "https://dl.example.invalid/two.pdf",
        ]
    );

    let single = host
        .decrypt_links("https://ebiblioteca.org/descargar.php?x=99&cual=zzz")
        .await
        .expect("ebiblioteca single");
    assert_eq!(single.links.len(), 1);
    assert_eq!(single.links[0].url, "https://dl.example.invalid/single.pdf");

    let offline = host
        .decrypt_links("https://ebiblioteca.org/lecturas/?/v/999")
        .await;
    assert!(
        offline.is_err(),
        "deleted ebiblioteca collection must error"
    );
}

fn accept_captchas(host: &QuickJsHost) {
    host.set_captcha_solver(Arc::new(|_, _| {
        Box::pin(async { Ok("SOLVED_TOKEN".to_owned()) })
    }));
}

#[tokio::test]
async fn stayonline_decrypt_and_offline() {
    let host = catalog_host(
        &["stayonline"],
        &plugin_replay("decrypters/stayonline/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://stayonline.pro/l/sample123")
        .await
        .expect("stayonline decrypt");
    assert_eq!(
        decrypted.links.first().map(|link| link.url.as_str()),
        Some("https://mirror.example.invalid/f/sample123/sample.pdf")
    );

    assert!(
        host.decrypt_links("https://stayonline.pro/l/missing123")
            .await
            .is_err(),
        "expected offline link to fail"
    );
}

#[tokio::test]
async fn emload_resolve_premium_and_offline() {
    let host = catalog_host(&["emload"], &plugin_replay("hosters/emload/replay.json")).await;

    let online = host
        .check_online("https://www.emload.com/file/SAMPLE123")
        .await
        .expect("emload check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-report.pdf"));
    assert_eq!(online.size_bytes, Some(373_248));

    let resolved = host
        .resolve_download("https://www.emload.com/file/SAMPLE123")
        .await
        .expect("emload resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/download.php?accesstoken=SAMPLEFREE123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-report.pdf"));

    assert!(
        host.resolve_download("https://www.emload.com/file/PREMIUM123")
            .await
            .is_err(),
        "expected premium-only file to fail"
    );
    assert!(
        host.resolve_download("https://www.emload.com/file/MISSING123")
            .await
            .is_err(),
        "expected removed file to fail"
    );
}

#[tokio::test]
async fn tookapic_resolve_and_offline() {
    let host = catalog_host(
        &["tookapic"],
        &plugin_replay("hosters/tookapic/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://tookapic.com/photos/1234567")
        .await
        .expect("tookapic resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/full/1234567.jpg");
    assert_eq!(resolved.filename.as_deref(), Some("Sample photo.jpg"));

    assert!(
        host.resolve_download("https://tookapic.com/photos/7654321")
            .await
            .is_err(),
        "expected missing photo to fail"
    );
}

#[tokio::test]
async fn oldgames_wait_resolve_and_offline() {
    let host = catalog_host(
        &["oldgames"],
        &plugin_replay("hosters/oldgames/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.old-games.com/getfile/4242")
        .await
        .expect("old-games check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("4242_Sample Game"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let started = std::time::Instant::now();
    let resolved = host
        .resolve_download("https://www.old-games.com/getfile/4242")
        .await
        .expect("old-games resolve");
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "expected old-games countdown wait to run"
    );
    assert_eq!(
        resolved.url,
        "https://www.old-games.com/download/4242/sample-game.zip"
    );

    assert!(
        host.resolve_download("https://www.old-games.com/getfile/9999")
            .await
            .is_err(),
        "expected missing file to fail"
    );
}

#[tokio::test]
async fn getshared_form_resolve_and_offline() {
    let host = catalog_host(
        &["getshared"],
        &plugin_replay("hosters/getshared/replay.json"),
    )
    .await;

    let resolved = host
        .resolve_download("https://www.getshared.com/SAMPLE12")
        .await
        .expect("getshared resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/getshared/sample-bundle.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-bundle.zip"));

    assert!(
        host.resolve_download("https://www.getshared.com/MISSING9")
            .await
            .is_err(),
        "expected missing upload to fail"
    );
}

#[tokio::test]
async fn akirabox_captcha_resolve_and_offline() {
    let host = catalog_host(
        &["akirabox"],
        &plugin_replay("hosters/akirabox/replay.json"),
    )
    .await;
    accept_captchas(&host);

    let online = host
        .check_online("https://akirabox.to/SAMPLEID/file")
        .await
        .expect("akirabox check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-setup.exe"));
    assert_eq!(online.size_bytes, Some(51_065_651));

    let resolved = host
        .resolve_download("https://akirabox.to/SAMPLEID/file")
        .await
        .expect("akirabox resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/akirabox/SAMPLEID/sample-setup.exe"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-setup.exe"));

    let offline = host
        .check_online("https://akirabox.to/MISSINGID/file")
        .await
        .expect("akirabox offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn alfafile_timer_captcha_resolve_and_offline() {
    let host = catalog_host(
        &["alfafile"],
        &plugin_replay("hosters/alfafile/replay.json"),
    )
    .await;
    accept_captchas(&host);

    let started = std::time::Instant::now();
    let resolved = host
        .resolve_download("https://alfafile.net/file/SAMPLEID")
        .await
        .expect("alfafile resolve");
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "expected alfafile timer wait to run"
    );
    assert_eq!(
        resolved.url,
        "https://dl2.example.invalid/alfafile/SAMPLEID/sample-image.iso"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-image.iso"));

    assert!(
        host.resolve_download("https://alfafile.net/file/PREMIUMID")
            .await
            .is_err(),
        "expected premium-only file to fail"
    );
    assert!(
        host.resolve_download("https://alfafile.net/file/MISSINGID")
            .await
            .is_err(),
        "expected missing file to fail"
    );
}

#[tokio::test]
async fn wesendit_transfer_resolve_and_offline() {
    let host = catalog_host(
        &["wesendit"],
        &plugin_replay("hosters/wesendit/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.wesendit.com/AbCdEf123456/1234")
        .await
        .expect("wesendit check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("contract.pdf"));
    assert_eq!(online.size_bytes, Some(524_288));

    let resolved = host
        .resolve_download("https://www.wesendit.com/AbCdEf123456/1234")
        .await
        .expect("wesendit resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/wesendit/AbCdEf123456/1234/contract.pdf"
    );
    assert_eq!(resolved.filename.as_deref(), Some("contract.pdf"));

    let missing = host
        .check_online("https://www.wesendit.com/ZzZzZz999999/1")
        .await
        .expect("wesendit missing transfer");
    assert_eq!(missing.state, OnlineState::Offline);
}

#[tokio::test]
async fn wesendit_transfer_decrypts_file_links() {
    let host = catalog_host(
        &["wesendit-transfer"],
        &plugin_replay("decrypters/wesendit-transfer/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.wesendit.com/AbCdEf123456")
        .await
        .expect("wesendit decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Project Documents"));
    let urls: Vec<&str> = decrypted
        .links
        .iter()
        .map(|link| link.url.as_str())
        .collect();
    assert_eq!(
        urls,
        vec![
            "https://www.wesendit.com/AbCdEf123456/1234",
            "https://www.wesendit.com/AbCdEf123456/5678"
        ]
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("contract.pdf"));
}

#[tokio::test]
async fn mirrorace_decrypt_and_offline() {
    let host = catalog_host(
        &["mirrorace"],
        &plugin_replay("decrypters/mirrorace/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://mirrorace.com/m/SAMPLEF1")
        .await
        .expect("mirrorace decrypt");
    assert_eq!(
        decrypted.links.first().map(|link| link.url.as_str()),
        Some("https://hoster.example.invalid/f/SAMPLEFILE?k=SAMPLEKEY&e=1")
    );

    assert!(
        host.decrypt_links("https://mirrorace.com/m/MISSINGF")
            .await
            .is_err(),
        "expected missing mirror list to fail"
    );
}

#[tokio::test]
async fn grosfichiers_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["grosfichiers"],
        &plugin_replay("decrypters/grosfichiers/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.grosfichiers.com/AbCdEf123")
        .await
        .expect("grosfichiers decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("AbCdEf123"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.grosfichiers.com/AbCdEf123_ZzYyXx"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("holiday-video.mp4")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(134_742_016));

    assert!(
        host.decrypt_links("https://www.grosfichiers.com/QqWwEe999")
            .await
            .is_err(),
        "expected removed folder to fail"
    );
}

#[tokio::test]
async fn multiup_mirror_and_project_decrypt() {
    let host = catalog_host(
        &["multiup"],
        &plugin_replay("decrypters/multiup/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links(
            "https://multiup.io/en/download/0123456789abcdef0123456789abcdef/sample-file.bin",
        )
        .await
        .expect("multiup mirror decrypt");
    let urls: Vec<&str> = decrypted
        .links
        .iter()
        .map(|link| link.url.as_str())
        .collect();
    assert_eq!(
        urls,
        vec![
            "https://mirror1.example.invalid/f/0123456789abcdef0123456789abcdef",
            "https://mirror2.example.invalid/f/0123456789abcdef0123456789abcdef"
        ]
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.bin")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(44_040_192));

    assert!(
        host.decrypt_links(
            "https://multiup.io/en/download/ffffffffffffffffffffffffffffffff/dead.bin"
        )
        .await
        .is_err(),
        "expected removed multiup file to fail"
    );

    let project = host
        .decrypt_links("https://multiup.io/en/project/abcdefabcdefabcdefabcdefabcdefab")
        .await
        .expect("multiup project decrypt");
    assert_eq!(project.package_name.as_deref(), Some("Sample Project"));
    assert_eq!(project.links.len(), 2);
}

#[tokio::test]
async fn rootz_online_and_offline() {
    let host = catalog_host(&["rootz"], &plugin_replay("hosters/rootz/replay.json")).await;

    let online = host
        .check_online("https://www.rootz.so/d/AbCd1234")
        .await
        .expect("rootz check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://www.rootz.so/d/AbCd1234")
        .await
        .expect("rootz resolve");
    assert_eq!(
        resolved.url,
        "https://www.rootz.so/api/files/proxy-download/FILEID123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.zip"));

    let offline = host
        .check_online("https://www.rootz.so/d/Missing99")
        .await
        .expect("rootz offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filer_captcha_resolve_and_offline() {
    let host = catalog_host(&["filer"], &plugin_replay("hosters/filer/replay.json")).await;
    accept_captchas(&host);

    let online = host
        .check_online("https://filer.net/dl/abcdefabcdef1234")
        .await
        .expect("filer check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://filer.net/dl/abcdefabcdef1234")
        .await
        .expect("filer resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/abcdefabcdef1234/sample-file.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.zip"));

    let offline = host
        .check_online("https://filer.net/dl/0000000000000000")
        .await
        .expect("filer offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sigmatv_episode_resolve_and_missing() {
    let host = catalog_host(&["sigmatv"], &plugin_replay("hosters/sigmatv/replay.json")).await;

    let online = host
        .check_online("https://www.sigmatv.com/shows/1821-2021/episodes/18556")
        .await
        .expect("sigmatv check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Episode.mp4"));

    let resolved = host
        .resolve_download("https://www.sigmatv.com/shows/1821-2021/episodes/18556")
        .await
        .expect("sigmatv resolve");
    assert_eq!(
        resolved.url,
        "https://sl3.example.invalid/media2/1821-2021/71616595186375/abcdef.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Episode.mp4"));

    let offline = host
        .check_online("https://www.sigmatv.com/shows/1821-2021/episodes/1")
        .await
        .expect("sigmatv offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn lololyrics_track_resolve_and_missing() {
    let host = catalog_host(
        &["lololyrics"],
        &plugin_replay("hosters/lololyrics/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.lololyrics.com/free-12345")
        .await
        .expect("lololyrics check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Track.mp3"));

    let resolved = host
        .resolve_download("https://www.lololyrics.com/free-12345")
        .await
        .expect("lololyrics resolve");
    assert_eq!(
        resolved.url,
        "https://www.lololyrics.com/ftdownload.php?download&id=12345&x=1"
    );

    let offline = host
        .check_online("https://www.lololyrics.com/free-1")
        .await
        .expect("lololyrics offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn tm_exchange_rewrites_trackshow() {
    let host = catalog_host(
        &["tm-exchange"],
        &plugin_replay("decrypters/tm-exchange/replay.json"),
    )
    .await;

    let links = host
        .decrypt_links("https://tm-exchange.com/?action=trackshow&id=123")
        .await
        .expect("tm-exchange decrypt");
    assert_eq!(links.links.len(), 1);
    assert_eq!(
        links.links[0].url,
        "https://tm-exchange.com/get.aspx?action=trackgbx&id=123"
    );
}

#[tokio::test]
async fn filehost_ro_resolve_and_missing() {
    let host = catalog_host(
        &["filehost-ro"],
        &plugin_replay("hosters/filehost-ro/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://filehost.ro/123456789")
        .await
        .expect("filehost check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let resolved = host
        .resolve_download("https://filehost.ro/123456789")
        .await
        .expect("filehost resolve");
    assert_eq!(resolved.url, "https://s1.filehost.ro/download/abc123");

    let offline = host
        .check_online("https://filehost.ro/999")
        .await
        .expect("filehost offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn f2h_thanks_form_resolve_and_offline() {
    let host = catalog_host(&["f2h"], &plugin_replay("hosters/f2h/replay.json")).await;

    let online = host
        .check_online("https://f2h.io/abc123")
        .await
        .expect("f2h check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_572_864));

    let resolved = host
        .resolve_download("https://f2h.io/abc123")
        .await
        .expect("f2h resolve");
    assert_eq!(resolved.url, "https://f2h.io/files/abc123|sample-file.zip");

    let offline = host
        .check_online("https://f2h.io/en")
        .await
        .expect("f2h offline");
    assert_eq!(offline.state, OnlineState::Offline);
    assert!(host.check_online("https://f2h.io/missing1").await.is_ok());
}

#[tokio::test]
async fn jumploads_token_resolve_and_missing() {
    let host = catalog_host(
        &["jumploads"],
        &plugin_replay("hosters/jumploads/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.jumploads.com/file/SAMPLEID")
        .await
        .expect("jumploads check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));

    let resolved = host
        .resolve_download("https://www.jumploads.com/file/SAMPLEID")
        .await
        .expect("jumploads resolve");
    assert_eq!(
        resolved.url,
        "https://fs1.example.invalid/downloads/download.php?accesstoken=tok_abc"
    );

    let offline = host
        .check_online("https://www.jumploads.com/file/MISSING/file.zip")
        .await
        .expect("jumploads offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hide_cx_container_links_and_missing() {
    let host = catalog_host(
        &["hide-cx"],
        &plugin_replay("decrypters/hide-cx/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://hide.cx/container/0123456789abcdef0123456789abcdef")
        .await
        .expect("hide.cx decrypt");
    assert_eq!(result.package_name.as_deref(), Some("Sample Pack"));
    assert_eq!(result.links.len(), 2);
    assert_eq!(result.links[0].url, "https://example.invalid/file/a.zip");
    assert_eq!(result.links[0].size_bytes, Some(100));
    assert_eq!(result.links[1].url, "https://example.invalid/file/b.zip");
    assert_eq!(result.links[1].filename.as_deref(), Some("b.zip"));

    let missing = host
        .decrypt_links("https://hide.cx/container/ffffffffffffffffffffffffffffffff")
        .await;
    assert!(
        missing.is_err(),
        "expected hide.cx missing container to fail"
    );
}

#[tokio::test]
async fn fileskachat_resolve_and_offline() {
    let host = catalog_host(
        &["fileskachat"],
        &plugin_replay("hosters/fileskachat/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://fileskachat.com/file/90001_0123456789abcdef0123456789abcdef.html")
        .await
        .expect("fileskachat check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download(
            "https://fileskachat.com/file/90001_0123456789abcdef0123456789abcdef.html",
        )
        .await
        .expect("fileskachat resolve");
    assert_eq!(
        resolved.url,
        "https://fileskachat.com/getfile/90001_0123456789abcdef0123456789abcdef"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));

    let offline = host
        .check_online("https://fileskachat.com/file/90002_abcdef0123456789abcdef0123456789.html")
        .await
        .expect("fileskachat offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn twobay_shelter_and_js_redirect() {
    let host = catalog_host(&["twobay"], &plugin_replay("hosters/twobay/replay.json")).await;

    let online = host
        .check_online("https://2bay.org/0123456789abcdef")
        .await
        .expect("2bay check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://2bay.org/0123456789abcdef")
        .await
        .expect("2bay resolve");
    assert_eq!(
        resolved.url,
        "http://cd1.example.invalid/db/0123456789abcdef/sample-pack.zip"
    );

    let resolved_filsu = host
        .resolve_download("https://fil.su/v/AbCdEf12")
        .await
        .expect("fil.su resolve");
    assert_eq!(
        resolved_filsu.url,
        "http://cd2.example.invalid/db/0123456789abcdef/backup-file.7z"
    );
    assert_eq!(resolved_filsu.filename.as_deref(), Some("backup-file.7z"));

    let offline = host
        .check_online("https://2bay.org/feedface")
        .await
        .expect("2bay offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn downloadru_file_and_missing() {
    let host = catalog_host(
        &["downloadru"],
        &plugin_replay("hosters/downloadru/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://download.ru/files/AbCd1234")
        .await
        .expect("download.ru check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://download.ru/files/AbCd1234")
        .await
        .expect("download.ru resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/secure/sample-pack.zip?inline=false"
    );

    let offline = host
        .check_online("https://download.ru/files/Miss0000")
        .await
        .expect("download.ru missing");
    assert_eq!(offline.state, OnlineState::Offline);

    let folder = host
        .check_online("https://download.ru/files/Dir00000")
        .await
        .expect("download.ru folder");
    assert_eq!(folder.state, OnlineState::Offline);
}

#[tokio::test]
async fn sfile_countdown_resolve_and_offline() {
    let host = catalog_host(&["sfile"], &plugin_replay("hosters/sfile/replay.json")).await;

    let online = host
        .check_online("https://sfile.co/9utIOz8PVZw")
        .await
        .expect("sfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(67_277));

    let started = std::time::Instant::now();
    let resolved = host
        .resolve_download("https://sfile.co/9utIOz8PVZw")
        .await
        .expect("sfile resolve");
    assert!(
        started.elapsed() >= std::time::Duration::from_millis(900),
        "expected sfile countdown wait to run"
    );
    assert_eq!(
        resolved.url,
        "https://sfile.co/download/9utIOz8PVZw?fid=SAMPLEFID"
    );

    let offline = host
        .check_online("https://sfile.co/MissingPage")
        .await
        .expect("sfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filecat_captcha_resolve_and_premium() {
    let host = catalog_host(&["filecat"], &plugin_replay("hosters/filecat/replay.json")).await;
    accept_captchas(&host);

    let online = host
        .check_online("https://filecat.net/f/AbCd1234efGH")
        .await
        .expect("filecat check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://filecat.net/f/AbCd1234efGH")
        .await
        .expect("filecat resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/4711/sample-pack.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));

    let premium = host
        .resolve_download("https://filecat.net/f/OnlyPremium")
        .await;
    assert!(premium.is_err(), "premium-only file must not resolve");

    let offline = host
        .check_online("https://filecat.net/f/Missing")
        .await
        .expect("filecat offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn tendrives_continue_and_missing() {
    let host = catalog_host(
        &["tendrives"],
        &plugin_replay("hosters/tendrives/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://10drives.com/b/AbCdEf123456")
        .await
        .expect("10drives check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://10drives.com/b/AbCdEf123456")
        .await
        .expect("10drives resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dl/sample-pack.zip"
    );

    let offline = host
        .check_online("https://10drives.com/b/MissingFile01")
        .await
        .expect("10drives offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn anonservices_api_states() {
    let host = catalog_host(
        &["anonservices"],
        &plugin_replay("hosters/anonservices/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://anon.services/file/abcdef0123456789abcdef0123456789")
        .await
        .expect("anon.services check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://anon.services/download/abcdef0123456789abcdef0123456789")
        .await
        .expect("anon.services resolve");
    assert_eq!(
        resolved.url,
        "https://anon.services/download/abcdef0123456789abcdef0123456789"
    );

    let banned = host
        .check_online("https://anon.services/file/baadbaadbaadbaadbaadbaadbaadbaad")
        .await
        .expect("anon.services banned");
    assert_eq!(banned.state, OnlineState::Offline);

    let password = host
        .check_online("https://anon.services/file/feedfacefeedfacefeedfacefeedface")
        .await
        .expect("anon.services password");
    assert_eq!(password.state, OnlineState::Online);
    assert!(
        host.resolve_download("https://anon.services/file/feedfacefeedfacefeedfacefeedface")
            .await
            .is_err(),
        "password protected files must not resolve"
    );
}

#[tokio::test]
async fn anonymninja_resolve_and_missing() {
    let host = catalog_host(
        &["anonymninja"],
        &plugin_replay("hosters/anonymninja/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://anonym.ninja/download/AbC123xyz")
        .await
        .expect("anonym.ninja check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://anonym.ninja/download/AbC123xyz")
        .await
        .expect("anonym.ninja resolve");
    assert_eq!(
        resolved.url,
        "https://anonym.ninja/download/file/request/AbC123xyz"
    );

    let offline = host
        .check_online("https://anonym.ninja/download/Gone123")
        .await
        .expect("anonym.ninja offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn nfilecc_redirect_and_missing() {
    let host = catalog_host(
        &["nfilecc"],
        &plugin_replay("decrypters/nfilecc/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://nfile.cc/AbCd1234")
        .await
        .expect("nfile.cc decrypt");
    assert_eq!(
        decrypted.links.first().map(|link| link.url.as_str()),
        Some("https://cdn.example.invalid/files/sample-pack.zip")
    );

    let missing = host.decrypt_links("https://nfile.cc/Gone5678").await;
    assert!(missing.is_err(), "missing nfile.cc link must fail");
}

#[tokio::test]
async fn alfalink_article_links() {
    let host = catalog_host(
        &["alfalink"],
        &plugin_replay("decrypters/alfalink/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://alfalink.to/0123456789abcdef")
        .await
        .expect("alfalink decrypt");
    let urls: Vec<&str> = decrypted
        .links
        .iter()
        .map(|link| link.url.as_str())
        .collect();
    assert_eq!(
        urls,
        vec![
            "https://cdn.example.invalid/one/sample-pack.zip",
            "https://mirror.example.invalid/two/sample-pack.zip",
        ]
    );

    let missing = host
        .decrypt_links("https://alfalink.to/deadbeefdeadbeef")
        .await;
    assert!(missing.is_err(), "missing alfalink entry must fail");
}

#[tokio::test]
async fn anonymizerlink_hash_and_captcha_paste() {
    let host = catalog_host(
        &["anonymizerlink"],
        &plugin_replay("decrypters/anonymizerlink/replay.json"),
    )
    .await;
    accept_captchas(&host);

    let redirected = host
        .decrypt_links("https://anonymizer.link/f.php#QUJDREVG")
        .await
        .expect("anonymizer.link hash decrypt");
    assert_eq!(
        redirected.links.first().map(|link| link.url.as_str()),
        Some("https://cdn.example.invalid/decoded/sample-pack.zip")
    );

    let paste = host
        .decrypt_links("https://anonymizer.link/p/ABCD1234")
        .await
        .expect("anonymizer.link paste decrypt");
    let urls: Vec<&str> = paste.links.iter().map(|link| link.url.as_str()).collect();
    assert_eq!(
        urls,
        vec![
            "https://cdn.example.invalid/paste/sample-pack.zip",
            "https://mirror.example.invalid/paste/sample-pack.zip",
        ]
    );

    let missing = host
        .decrypt_links("https://anonymizer.link/p/MISSING1")
        .await;
    assert!(missing.is_err(), "missing paste must fail");
}

#[tokio::test]
async fn compupaste_crawls_paste_and_handles_captcha_and_offline() {
    let host = catalog_host(
        &["compupaste"],
        &plugin_replay("decrypters/compupaste/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://avohdlinks.latinomegahd.net/?v=abc123")
        .await
        .expect("compupaste decrypt");
    assert_eq!(result.package_name.as_deref(), Some("Serie Completa"));
    let urls: Vec<&str> = result.links.iter().map(|link| link.url.as_str()).collect();
    assert_eq!(
        urls,
        vec![
            "https://mega.nz/file/SAMPLEKEY",
            "https://www.mediafire.com/file/abc123/sample.rar/file",
        ]
    );

    let offline = host
        .decrypt_links("https://box.sphinxanime.net/index.php?v=dead")
        .await
        .expect_err("compupaste offline paste");
    assert!(format!("{offline:?}").contains("not found"));

    accept_captchas(&host);
    let captcha = host
        .decrypt_links("https://compupaste.com/?v=cap1")
        .await
        .expect("compupaste captcha decrypt");
    assert_eq!(captcha.links.len(), 1);
    assert_eq!(captcha.links[0].url, "https://pixeldrain.com/u/SAMPLEID");
}

#[tokio::test]
async fn corenews_crawls_post_and_reports_offline() {
    let host = catalog_host(
        &["corenews"],
        &plugin_replay("decrypters/corenews/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://corenews.me/sample-release-2026-11-28/")
        .await
        .expect("corenews decrypt");
    assert_eq!(result.package_name.as_deref(), Some("Sample Release"));
    let urls: Vec<&str> = result.links.iter().map(|link| link.url.as_str()).collect();
    assert_eq!(
        urls,
        vec!["https://rapidgator.net/file/abc123/sample.rar.html"]
    );

    host.decrypt_links("https://corenews.me/gone-post/")
        .await
        .expect_err("corenews offline post");
}

#[tokio::test]
async fn dnbshare_resolves_form_and_reports_offline() {
    let host = catalog_host(
        &["dnbshare"],
        &plugin_replay("hosters/dnbshare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://dnbshare.com/download/sample.mp3")
        .await
        .expect("dnbshare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample.mp3"));
    assert_eq!(online.size_bytes, Some(3_670_016));

    let resolved = host
        .resolve_download("https://dnbshare.com/download/sample.mp3")
        .await
        .expect("dnbshare resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/dnbshare/sample.mp3"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample.mp3"));

    let offline = host
        .check_online("https://dnbshare.com/download/missing.mp3")
        .await
        .expect("dnbshare offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn bbupload_resolves_ajax_api_and_reports_offline() {
    let host = catalog_host(
        &["bbupload"],
        &plugin_replay("hosters/bbupload/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://download.bbupload.to/download?v=ABCD1234")
        .await
        .expect("bbupload check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://download.bbupload.to/download?v=ABCD1234")
        .await
        .expect("bbupload resolve");
    assert_eq!(resolved.url, "https://superduperload.site/get/SAMPLE");
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(
        resolved.headers.get("Accept-Encoding").map(String::as_str),
        Some("identity")
    );

    let offline = host
        .check_online("https://download.bbupload.to/download?v=DEAD9999")
        .await
        .expect("bbupload offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filearn_uses_akirabox_family_flow() {
    let host = catalog_host(
        &["akirabox"],
        &plugin_replay("hosters/akirabox/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://filearn.top/SAMPLEID/file")
        .await
        .expect("filearn check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("filearn-sample.bin"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://filearn.top/SAMPLEID/file")
        .await
        .expect("filearn resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/filearn/SAMPLEID/filearn-sample.bin"
    );
    assert_eq!(resolved.filename.as_deref(), Some("filearn-sample.bin"));
}

#[tokio::test]
async fn dwnld_follows_redirect_and_reports_offline() {
    let host = catalog_host(&["dwnld"], &plugin_replay("decrypters/dwnld/replay.json")).await;

    let result = host
        .decrypt_links("https://d-ld.net/1a2b3c4d")
        .await
        .expect("dwnld decrypt");
    let urls: Vec<&str> = result.links.iter().map(|link| link.url.as_str()).collect();
    assert_eq!(
        urls,
        vec!["https://cdn.example.invalid/files/sample-file.zip"]
    );

    host.decrypt_links("https://d-ld.net/deadbeef00")
        .await
        .expect_err("dwnld offline link");
}

#[tokio::test]
async fn dlcrypt_walks_gets_to_views_and_reports_offline() {
    let host = catalog_host(
        &["dlcrypt"],
        &plugin_replay("decrypters/dlcrypt/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://dlcrypt.net/gets/AbCd1234")
        .await
        .expect("dlcrypt decrypt");
    let urls: Vec<&str> = result.links.iter().map(|link| link.url.as_str()).collect();
    assert_eq!(
        urls,
        vec![
            "https://cdn.example.invalid/a/sample-file.zip",
            "https://mirror.example.invalid/b/sample-file.zip",
        ]
    );

    host.decrypt_links("https://dlcrypt.net/views/deadbeef99")
        .await
        .expect_err("dlcrypt offline link");
}

#[tokio::test]
async fn dropmb_decrypt_share_and_missing() {
    let host = catalog_host(&["dropmb"], &plugin_replay("decrypters/dropmb/replay.json")).await;

    let share = host
        .decrypt_links("https://dropmb.com/share/SAMPLE1234")
        .await
        .expect("dropmb decrypt");
    assert_eq!(share.package_name.as_deref(), Some("Sample Pack"));
    assert_eq!(share.links.len(), 2);
    assert_eq!(
        share.links[0].url,
        "https://dropmb.com/api/shares/SAMPLE1234/files/file-1"
    );
    assert_eq!(share.links[0].filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(share.links[0].size_bytes, Some(1_048_576));

    let missing = host
        .decrypt_links("https://dropmb.com/share/MISSING999")
        .await;
    assert!(missing.is_err(), "expected dropmb missing share to fail");

    let locked = host
        .decrypt_links("https://dropmb.com/share/LOCKED123")
        .await;
    assert!(locked.is_err(), "expected dropmb password share to fail");
}

#[tokio::test]
async fn dropmeafile_decrypt_share_and_missing() {
    let host = catalog_host(
        &["dropmeafile"],
        &plugin_replay("decrypters/dropmeafile/replay.json"),
    )
    .await;

    let share = host
        .decrypt_links("https://dropmeafile.com/#SAMPLE1234")
        .await
        .expect("dropmeafile decrypt");
    assert_eq!(share.links.len(), 2);
    assert_eq!(
        share.links[0].url,
        "https://support2.lsdsoftware.com/dropmeafile/SAMPLE1234/file-1"
    );
    assert_eq!(share.links[0].filename.as_deref(), Some("sample-file.zip"));

    let missing = host
        .decrypt_links("https://dropmeafile.com/#MISSING999")
        .await;
    assert!(
        missing.is_err(),
        "expected dropmeafile missing share to fail"
    );
}

#[tokio::test]
async fn dropmefiles_check_and_resolve() {
    let host = catalog_host(
        &["dropmefiles"],
        &plugin_replay("hosters/dropmefiles/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://dropmefiles.com.ua/SAMPLE123")
        .await
        .expect("dropmefiles check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://dropmefiles.net/SAMPLE123")
        .await
        .expect("dropmefiles resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/free/SAMPLE123/sample-file.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.zip"));

    let offline = host
        .check_online("https://dropmefiles.com.ua/MISSING999")
        .await
        .expect("dropmefiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn dropnshare_check_and_resolve() {
    let host = catalog_host(
        &["dropnshare"],
        &plugin_replay("hosters/dropnshare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://dropnshare.me/?d=SAMPLE123456")
        .await
        .expect("dropnshare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://dropnshare.me/?d=SAMPLE123456")
        .await
        .expect("dropnshare resolve");
    assert_eq!(
        resolved.url,
        "https://dl2.example.invalid/free/SAMPLE123456/sample-file.zip"
    );

    let offline = host
        .check_online("https://dropnshare.me/?d=MISSING99999")
        .await
        .expect("dropnshare offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn easypaste_check_and_resolve() {
    let host = catalog_host(
        &["easypaste"],
        &plugin_replay("hosters/easypaste/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://easypaste.org/file/SAMPLE123")
        .await
        .expect("easypaste check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://easypaste.org/file/SAMPLE123")
        .await
        .expect("easypaste resolve");
    assert_eq!(
        resolved.url,
        "https://easypaste.org/file/download/AbC123?t=1&code=free"
    );

    let offline = host
        .check_online("https://easypaste.org/file/MISSING999")
        .await
        .expect("easypaste offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn festivalohnebands_crawl_galleries() {
    let host = catalog_host(
        &["festivalohnebands"],
        &plugin_replay("decrypters/festivalohnebands/replay.json"),
    )
    .await;

    let index = host
        .decrypt_links("https://festivalohnebands.de/bilder/")
        .await
        .expect("festivalohnebands index");
    assert_eq!(index.links.len(), 2);
    assert_eq!(
        index.links[0].url,
        "https://festivalohnebands.de/bilder/bilder-2025/"
    );

    let gallery = host
        .decrypt_links("https://festivalohnebands.de/bilder/bilder-2025/")
        .await
        .expect("festivalohnebands gallery");
    assert_eq!(gallery.package_name.as_deref(), Some("FoB - 2025"));
    assert_eq!(gallery.links.len(), 2);
    assert_eq!(
        gallery.links[0].url,
        "https://festivalohnebands.de/wp-content/uploads/2025/06/fob-001.jpg"
    );

    let fallback = host
        .decrypt_links("https://festivalohnebands.de/bilder/bilder-2024/")
        .await
        .expect("festivalohnebands fallback gallery");
    assert_eq!(fallback.package_name.as_deref(), Some("FoB - 2024"));
    assert_eq!(fallback.links.len(), 2);

    let missing = host
        .decrypt_links("https://festivalohnebands.de/bilder/bilder-2019/")
        .await;
    assert!(missing.is_err(), "expected missing gallery to fail");
}

#[tokio::test]
async fn file2me_decrypt_share_and_missing() {
    let host = catalog_host(
        &["file2me"],
        &plugin_replay("decrypters/file2me/replay.json"),
    )
    .await;

    let share = host
        .decrypt_links("https://file2.me/d/sample1")
        .await
        .expect("file2.me decrypt");
    assert_eq!(share.package_name.as_deref(), Some("Sample Title"));
    assert_eq!(share.links.len(), 2);
    assert_eq!(
        share.links[0].url,
        "https://file2.me/Act/fileDown/0123456789abcdef0123456789abcdef"
    );
    assert_eq!(share.links[0].filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(share.links[0].size_bytes, Some(1_048_576));

    let missing = host.decrypt_links("https://file2.me/d/missing1").await;
    assert!(missing.is_err(), "expected file2.me missing share to fail");
}

#[tokio::test]
async fn filebig_check_and_resolve() {
    let host = catalog_host(&["filebig"], &plugin_replay("hosters/filebig/replay.json")).await;

    let online = host
        .check_online("https://filebig.net/files/SAMPLE123")
        .await
        .expect("filebig check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://filebig.net/files/SAMPLE123")
        .await
        .expect("filebig resolve");
    assert_eq!(
        resolved.url,
        "https://www.filebig.net/files/SAMPLE123?t=token-abc123"
    );

    let offline = host
        .check_online("https://filebig.net/files/MISSING999")
        .await
        .expect("filebig offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filedon_check_and_resolve() {
    let host = catalog_host(&["filedon"], &plugin_replay("hosters/filedon/replay.json")).await;

    let online = host
        .check_online("https://filedon.co/view/SAMPLE123")
        .await
        .expect("filedon check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://filedon.co/embed/SAMPLE123")
        .await
        .expect("filedon resolve");
    assert_eq!(
        resolved.url,
        "https://r2.example.invalid/signed/sample-file.zip?token=abc"
    );

    let offline = host
        .check_online("https://filedon.co/view/MISSING1")
        .await
        .expect("filedon offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let expired = host.check_online("https://filedon.co/view/EXPIRED1").await;
    assert!(expired.is_err(), "expected expired filedon link to fail");
}

#[tokio::test]
async fn filemirage_check_and_resolve() {
    let host = catalog_host(
        &["filemirage"],
        &plugin_replay("hosters/filemirage/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://filemirage.com/file/AbCd1234")
        .await
        .expect("filemirage check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_468_006));

    let resolved = host
        .resolve_download("https://filemirage.com/file/AbCd1234")
        .await
        .expect("filemirage resolve");
    assert_eq!(
        resolved.url,
        "https://filemirage.com/file/direct/6f1a2b3c-4d5e-6789"
    );

    let offline = host
        .check_online("https://filemirage.com/file/MISSING9")
        .await
        .expect("filemirage offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn genshin_manga_decrypt_chapter_and_missing() {
    let host = catalog_host(
        &["genshin-manga"],
        &plugin_replay("decrypters/genshin-manga/replay.json"),
    )
    .await;

    let chapter = host
        .decrypt_links("https://genshin.hoyoverse.com/en/manga/detail/12345")
        .await
        .expect("genshin manga decrypt");
    assert_eq!(chapter.package_name.as_deref(), Some("Sample Chapter"));
    assert_eq!(chapter.links.len(), 2);
    assert_eq!(
        chapter.links[0].url,
        "https://img.example.invalid/manga/001.jpg"
    );
    assert_eq!(chapter.links[0].filename.as_deref(), Some("001.jpg"));

    let missing = host
        .decrypt_links("https://genshin.hoyoverse.com/en/manga/detail/99999")
        .await;
    assert!(missing.is_err(), "expected missing manga chapter to fail");
}

#[tokio::test]
async fn gfile_check_and_resolve() {
    let host = catalog_host(&["gfile"], &plugin_replay("hosters/gfile/replay.json")).await;

    let online = host
        .check_online("https://gfile.ro/?do=fD&fI=0123456789abcdef0123456789abcdef")
        .await
        .expect("gfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));

    let resolved = host
        .resolve_download("https://gfile.ro/?do=fD&fI=0123456789abcdef0123456789abcdef")
        .await
        .expect("gfile resolve");
    assert_eq!(resolved.url, "https://www.gfile.ro/file.php?key=abc123");

    let offline = host
        .check_online("https://gfile.ro/?do=fD&fI=fedcba9876543210fedcba9876543210")
        .await
        .expect("gfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imgbank_resolve_and_offline() {
    let host = catalog_host(&["imgbank"], &plugin_replay("hosters/imgbank/replay.json")).await;

    let online = host
        .check_online("https://imgbank.cz/image/SAMPLE1")
        .await
        .expect("imgbank check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("SAMPLE1.jpg"));

    let resolved = host
        .resolve_download("https://imgbank.cz/image/SAMPLE1")
        .await
        .expect("imgbank resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/i/SAMPLE1.jpg");
    assert_eq!(resolved.filename.as_deref(), Some("SAMPLE1.jpg"));

    let offline = host
        .check_online("https://imgbank.cz/image/MISSING9")
        .await
        .expect("imgbank offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hostr_resolve_and_offline() {
    let host = catalog_host(&["hostr"], &plugin_replay("hosters/hostr/replay.json")).await;

    let online = host
        .check_online("https://hostr.co/SAMPLEID")
        .await
        .expect("hostr check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));

    let resolved = host
        .resolve_download("https://hostr.co/SAMPLEID")
        .await
        .expect("hostr resolve");
    assert_eq!(resolved.url, "https://hostr.co/file/SAMPLEID?key=sample");

    let offline = host
        .check_online("https://hostr.co/MISSING9")
        .await
        .expect("hostr offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn loadme_resolve_and_offline() {
    let host = catalog_host(&["loadme"], &plugin_replay("hosters/loadme/replay.json")).await;

    let online = host
        .check_online("https://loadme.cc/file/0123456789abcdef0123")
        .await
        .expect("loadme check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));

    let resolved = host
        .resolve_download("https://loadme.cc/file/0123456789abcdef0123")
        .await
        .expect("loadme resolve");
    assert_eq!(
        resolved.url,
        "https://loadme.cc/download/0123456789abcdef0123"
    );

    let offline = host
        .check_online("https://loadme.cc/file/ffffffffffffffffffff")
        .await
        .expect("loadme offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hshop_captcha_resolve_and_offline() {
    let host = catalog_host(&["hshop"], &plugin_replay("hosters/hshop/replay.json")).await;
    accept_captchas(&host);

    let online = host
        .check_online("https://hshop.erista.me/t/0004000000000000")
        .await
        .expect("hshop check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("0004000000000000 Sample Title.cia")
    );

    let resolved = host
        .resolve_download("https://hshop.erista.me/t/0004000000000000")
        .await
        .expect("hshop resolve");
    assert_eq!(
        resolved.url,
        "https://download2.erista.me/content/0004000000000000/sample-title.cia?token=abcdef0123"
    );

    let offline = host
        .check_online("https://hshop.erista.me/t/9999999999999999")
        .await
        .expect("hshop offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn kshared_captcha_resolve_and_offline() {
    let host = catalog_host(&["kshared"], &plugin_replay("hosters/kshared/replay.json")).await;
    accept_captchas(&host);

    let online = host
        .check_online("https://www.kshared.com/file/SAMPLEID")
        .await
        .expect("kshared check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://www.kshared.com/file/SAMPLEID")
        .await
        .expect("kshared resolve");
    assert_eq!(resolved.url, "https://dl.example.invalid/dl/SAMPLEID");

    let offline = host
        .check_online("https://www.kshared.com/file/MISSING9")
        .await
        .expect("kshared offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn moguwp_resolve_and_offline() {
    let host = catalog_host(&["moguwp"], &plugin_replay("hosters/moguwp/replay.json")).await;

    let online = host
        .check_online("https://moguwp.com/file/SAMPLEID")
        .await
        .expect("moguwp check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://moguwp.com/file/SAMPLEID")
        .await
        .expect("moguwp resolve");
    assert_eq!(resolved.url, "https://dl.example.invalid/f/SAMPLEID");

    let offline = host
        .check_online("https://moguwp.com/file/GONE1")
        .await
        .expect("moguwp offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn mountfile_captcha_resolve_and_offline() {
    let host = catalog_host(
        &["mountfile"],
        &plugin_replay("hosters/mountfile/replay.json"),
    )
    .await;
    accept_captchas(&host);

    let online = host
        .check_online("https://mountfile.net/SAMPLEID")
        .await
        .expect("mountfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://mountfile.net/SAMPLEID")
        .await
        .expect("mountfile resolve");
    assert_eq!(
        resolved.url,
        "https://d1.mountfile.net/dl/SAMPLEID/sample-file.zip"
    );

    let offline = host
        .check_online("https://mountfile.net/MISSING9")
        .await
        .expect("mountfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hubcloud_decrypt_and_offline() {
    let host = catalog_host(
        &["hubcloud"],
        &plugin_replay("decrypters/hubcloud/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://hubcloud.foo/drive/abcdef1234")
        .await
        .expect("hubcloud decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(decrypted.links[0].url, "https://fsl.example.invalid/abc");
    assert_eq!(decrypted.package_name.as_deref(), Some("sample-file.mkv"));

    let offline = host
        .decrypt_links("https://hubcloud.foo/drive/GONE123456")
        .await;
    assert!(offline.is_err(), "expected offline hubcloud page to fail");
}

#[tokio::test]
async fn khsm_decrypt_and_offline() {
    let host = catalog_host(&["khsm"], &plugin_replay("decrypters/khsm/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://khsm.io/link/1234")
        .await
        .expect("khsm decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://dl.example.invalid/download/abc"
    );
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Title"));

    let offline = host.decrypt_links("https://khsm.io/link/9999").await;
    assert!(offline.is_err(), "expected offline khsm page to fail");
}

#[tokio::test]
async fn zdf_kurz_decrypt_and_offline() {
    let host = catalog_host(
        &["zdf-kurz"],
        &plugin_replay("decrypters/zdf-kurz/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://kurz.zdf.de/abc/")
        .await
        .expect("zdf kurz decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.zdf.de/dokumentation/terra-x/sample-100.html"
    );

    let offline = host.decrypt_links("https://kurz.zdf.de/missing/").await;
    assert!(offline.is_err(), "expected offline zdf short url to fail");
}

#[tokio::test]
async fn hi10anime_decrypt_and_offline() {
    let host = catalog_host(
        &["hi10anime"],
        &plugin_replay("decrypters/hi10anime/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://hi10anime.com/?page_id=1234")
        .await
        .expect("hi10anime decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(decrypted.links[0].url, "https://pixeldrain.com/u/ABC123");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Release"));

    let offline = host
        .decrypt_links("https://hi10anime.com/?page_id=9999")
        .await;
    assert!(offline.is_err(), "expected offline hi10anime page to fail");
}

#[tokio::test]
async fn imagenetz_resolve_and_offline() {
    let host = catalog_host(
        &["imagenetz"],
        &plugin_replay("hosters/imagenetz/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.imagenetz.de/download/0123456789abcdef0123456789abcdef.html")
        .await
        .expect("imagenetz check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://www.imagenetz.de/download/0123456789abcdef0123456789abcdef.html")
        .await
        .expect("imagenetz resolve");
    assert_eq!(
        resolved.url,
        "https://www.imagenetz.de/files/0123456789abcdef/sample-file.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.zip"));

    let offline = host
        .check_online("https://www.imagenetz.de/MISSING1")
        .await
        .expect("imagenetz offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn imagenetz_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["imagenetz-folder"],
        &plugin_replay("decrypters/imagenetz-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.imagenetz.de/filesgroup/0123456789abcdef0123456789abcdef.html")
        .await
        .expect("imagenetz folder decrypt");
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.imagenetz.de/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-one.zip")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(1_572_864));
    assert_eq!(
        decrypted.links[1].url,
        "https://www.imagenetz.de/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("sample-two.zip")
    );
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Folder"));

    let offline = host
        .decrypt_links("https://www.imagenetz.de/filesgroup/ffffffffffffffffffffffffffffffff.html")
        .await;
    assert!(
        offline.is_err(),
        "expected offline imagenetz folder to fail"
    );
}

#[tokio::test]
async fn nfomation_online_and_offline() {
    let host = catalog_host(
        &["nfomation"],
        &plugin_replay("hosters/nfomation/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://nfomation.net/info/1234.sample-file.nfo")
        .await
        .expect("nfomation check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.nfo"));

    let resolved = host
        .resolve_download("https://nfomation.net/info/1234.sample-file.nfo")
        .await
        .expect("nfomation resolve");
    assert_eq!(
        resolved.url,
        "https://nfomation.net/download/1234/sample-file.nfo"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-file.nfo"));
    assert_eq!(
        resolved.headers.get("Referer"),
        Some(&"https://nfomation.net/info/1234.sample-file.nfo".to_string())
    );

    let offline = host
        .check_online("https://nfomation.net/info/9999.missing.nfo")
        .await
        .expect("nfomation offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn newlunarrepublic_crawls_videos_and_subtitles() {
    let host = catalog_host(
        &["newlunarrepublic"],
        &plugin_replay("decrypters/newlunarrepublic/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://www.newlunarrepublic.fr/films/SAMPLE1")
        .await
        .expect("newlunarrepublic decrypt");
    assert_eq!(result.package_name.as_deref(), Some("Sample Title - Films"));
    let urls: Vec<&str> = result.links.iter().map(|l| l.url.as_str()).collect();
    assert!(
        urls.contains(
            &"https://webm.newlunarrepublic.fr/videos/streaming/sample-1080p-SAMPLE1.webm"
        ),
        "expected 1080p video"
    );
    assert!(
        urls.contains(
            &"https://webm.newlunarrepublic.fr/videos/streaming/sample-720p-SAMPLE1.webm"
        ),
        "expected 720p video"
    );
    assert!(
        urls.iter().any(|u| std::path::Path::new(u)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("srt"))),
        "expected subtitle"
    );

    let missing = host
        .decrypt_links("https://www.newlunarrepublic.fr/films/MISSING1")
        .await;
    assert!(missing.is_err(), "missing page should error");
}

#[tokio::test]
async fn otr_files_online_and_offline() {
    let host = catalog_host(
        &["otr-files"],
        &plugin_replay("hosters/otr-files/replay.json"),
    )
    .await;

    let online = host
        .check_online(
            "https://otr-files.de/?file=sample.show_01.01.26_20-15_sat1_30_TVOON_DE.otrkey",
        )
        .await
        .expect("otr-files check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("sample.show_01.01.26_20-15_sat1_30_TVOON_DE.otrkey")
    );

    let resolved = host
        .resolve_download(
            "https://otr-files.de/?file=sample.show_01.01.26_20-15_sat1_30_TVOON_DE.otrkey",
        )
        .await
        .expect("otr-files resolve");
    assert!(
        resolved.url.contains("/dl-slot/"),
        "expected dl-slot download link"
    );

    let offline = host
        .check_online("https://otr-files.de/index.php?option=com_content&task=view&id=43&Itemid=57&server=1&f=sample.gone_02.01.26_20-15_sat1_30_TVOON_DE.otrkey")
        .await
        .expect("otr-files offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn onedrive_crawls_folder() {
    let host = catalog_host(
        &["onedrive"],
        &plugin_replay("decrypters/onedrive/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://onedrive.live.com/?cid=beef0000beef0000&id=beef0000beef0000%211234&authkey=sampleauthkey")
        .await
        .expect("onedrive decrypt");
    assert_eq!(result.package_name.as_deref(), Some("Sample Share"));
    let urls: Vec<&str> = result.links.iter().map(|l| l.url.as_str()).collect();
    assert!(
        urls.contains(
            &"https://public.dm.files.invalid/download/sample-file.zip?tempauth=sampletoken"
        ),
        "expected file"
    );
    assert!(
        urls.contains(
            &"https://public.dm.files.invalid/download/second-file.bin?tempauth=sampletoken"
        ),
        "expected file from subfolder"
    );

    let missing = host
        .decrypt_links("https://onedrive.live.com/?cid=dead0000dead0000&id=dead0000dead0000%210001")
        .await;
    assert!(missing.is_err(), "missing share should error");
}

#[tokio::test]
async fn my_files_online_and_offline() {
    let host = catalog_host(
        &["my-files"],
        &plugin_replay("hosters/my-files/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://my-files.su/AbCdEf01")
        .await
        .expect("my-files check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://my-files.su/AbCdEf01")
        .await
        .expect("my-files resolve");
    assert!(
        resolved.url.contains("/Save/AbCdEf01/"),
        "expected direct download link"
    );

    let offline = host
        .check_online("https://my-files.su/deleted01")
        .await
        .expect("my-files offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn primemusic_online_and_offline() {
    let host = catalog_host(
        &["primemusic"],
        &plugin_replay("hosters/primemusic/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.primemusic.ru/Media-page-121839.html")
        .await
        .expect("primemusic check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Artist - Sample Track.mp3")
    );

    let resolved = host
        .resolve_download("https://www.primemusic.ru/Media-page-121839.html")
        .await
        .expect("primemusic resolve");
    assert!(
        std::path::Path::new(&resolved.url)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("mp3")),
        "expected mp3 download link"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample Artist - Sample Track.mp3")
    );

    let offline = host
        .check_online("https://www.primemusic.ru/Media-page-999999.html")
        .await
        .expect("primemusic offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn primeplus_captcha_and_online() {
    let host = catalog_host(
        &["primeplus"],
        &plugin_replay("hosters/primeplus/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://primeplus.pro/file/0000000000001")
        .await
        .expect("primeplus check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    accept_captchas(&host);
    let resolved = host
        .resolve_download("https://primeplus.pro/file/0000000000001")
        .await
        .expect("primeplus resolve");
    assert!(
        resolved.url.contains("static.primeplus.invalid/dl/"),
        "expected download link"
    );

    let offline = host
        .check_online("https://primeplus.pro/file/0000000000bad")
        .await
        .expect("primeplus offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pichost_online_and_offline() {
    let host = catalog_host(&["pichost"], &plugin_replay("hosters/pichost/replay.json")).await;

    let online = host
        .check_online("https://pichost.biz/viewer.php?id=sample123")
        .await
        .expect("pichost check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample123"));

    let resolved = host
        .resolve_download("https://pichost.biz/viewer.php?id=sample123")
        .await
        .expect("pichost resolve");
    assert_eq!(resolved.url, "https://pichost.biz/img/sample123");

    let offline = host
        .check_online("https://pichost.biz/viewer.php?id=notfound1")
        .await
        .expect("pichost offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pro_sh_redirect_and_missing() {
    let host = catalog_host(&["pro-sh"], &plugin_replay("decrypters/pro-sh/replay.json")).await;

    let result = host
        .decrypt_links("https://pro.sh/AbCdEf0")
        .await
        .expect("pro-sh decrypt");
    assert_eq!(result.links.len(), 1);
    assert_eq!(
        result.links[0].url,
        "https://example.com/files/sample-file.zip"
    );

    let missing = host.decrypt_links("https://pro.sh/NOTREAL").await;
    assert!(missing.is_err(), "missing shortlink should error");
}

#[tokio::test]
async fn newcomic_scrapes_links() {
    let host = catalog_host(
        &["newcomic"],
        &plugin_replay("decrypters/newcomic/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://newcomic.info/marvel/sample-comic/issue-001")
        .await
        .expect("newcomic decrypt");
    assert!(!result.links.is_empty(), "expected download links");
}

#[tokio::test]
async fn photos_google_album_decrypts_photo_links() {
    let host = catalog_host(
        &["photos-google-album"],
        &plugin_replay("decrypters/photos-google-album/replay.json"),
    )
    .await;

    let result = host
        .decrypt_links("https://photos.google.com/share/abcdEFGH1234567890-01?key=SampleKeyAbCdEfGhIjKlMnOpQrStUv")
        .await
        .expect("google photos album decrypt");
    assert_eq!(
        result.package_name.as_deref(),
        Some("Sample Vacation Album")
    );
    assert_eq!(result.links.len(), 2);
    for link in &result.links {
        assert!(
            link.url.contains("/photo/") && link.url.contains("?key="),
            "expected photo share link"
        );
    }
}

#[tokio::test]
async fn photos_google_file_resolve_and_offline() {
    let host = catalog_host(
        &["photos-google-file"],
        &plugin_replay("hosters/photos-google-file/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://photos.google.com/share/abcdEFGH1234567890-01/photo/abcdefghijklmnopqrstuv?key=SampleKeyAbCdEfGhIjKlMnOpQrStUv")
        .await
        .expect("photos-google check_online");
    assert_eq!(online.state, OnlineState::Online);

    let resolved = host
        .resolve_download("https://photos.google.com/share/abcdEFGH1234567890-01/photo/abcdefghijklmnopqrstuv?key=SampleKeyAbCdEfGhIjKlMnOpQrStUv")
        .await
        .expect("photos-google resolve");
    assert!(
        resolved.url.contains("lh3.googleusercontent.com"),
        "expected google cdn download link"
    );
}

#[tokio::test]
async fn ti1ca_resolve_and_offline() {
    let host = catalog_host(&["ti1ca"], &plugin_replay("hosters/ti1ca/replay.json")).await;

    let online = host
        .check_online("https://ti1ca.com/1234-sample-file.zip.html")
        .await
        .expect("ti1ca check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample file.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://ti1ca.com/1234-sample-file.zip.html")
        .await
        .expect("ti1ca resolve");
    assert_eq!(
        resolved.url,
        "https://ti1ca.com/get/1234/abcd/sample-file.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample file.zip"));
    assert_eq!(
        resolved.headers.get("Referer"),
        Some(&"https://ti1ca.com/1234-sample-file.zip.html".to_owned())
    );

    let offline = host
        .check_online("https://ti1ca.com/9999-missing.zip.html")
        .await
        .expect("ti1ca offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn transfert_free_decrypts_single_file() {
    let host = catalog_host(
        &["transfert-free"],
        &plugin_replay("decrypters/transfert-free/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://transfert.free.fr/AB12CD")
        .await
        .expect("transfert-free decrypt");
    assert_eq!(decrypted.package_name, None);
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://dl1.example.invalid/freetransfert/AB12CD/sample-file.zip"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("sample-file.zip")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(2_621_440));
}

#[tokio::test]
async fn streamflash_resolves_video_source() {
    let host = catalog_host(
        &["streamflash"],
        &plugin_replay("hosters/streamflash/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://streamflash.sx/watch.php?v=A1B2C3D4E5")
        .await
        .expect("streamflash check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Video 42.mp4"));

    let resolved = host
        .resolve_download("https://streamflash.sx/embed.php?v=A1B2C3D4E5")
        .await
        .expect("streamflash resolve");
    assert_eq!(
        resolved.url,
        "https://streamflash.sx/stream.php?v=A1B2C3D4E5&owner_unlock=1"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video 42.mp4"));
    assert_eq!(
        resolved.headers.get("Referer"),
        Some(&"https://streamflash.sx/watch.php?v=A1B2C3D4E5".to_owned())
    );

    let offline = host
        .check_online("https://streamflash.sx/watch.php?v=DEAD000000")
        .await
        .expect("streamflash offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn akirabox_uploadzap_resolve_with_captcha() {
    let host = catalog_host(
        &["akirabox"],
        &plugin_replay("hosters/akirabox/replay.json"),
    )
    .await;
    accept_captchas(&host);

    let online = host
        .check_online("https://uploadzap.com/SAMPLEZP/file")
        .await
        .expect("uploadzap check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-zap.bin"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://uploadzap.com/SAMPLEZP/file")
        .await
        .expect("uploadzap resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/uploadzap/SAMPLEZP/sample-zap.bin"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-zap.bin"));

    let offline = host
        .check_online("https://uploadzap.com/MISSINGZP/file")
        .await
        .expect("uploadzap offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn akirabox_upload_city_preview_resolve() {
    let host = catalog_host(
        &["akirabox"],
        &plugin_replay("hosters/akirabox/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.upload.city/SAMPLECITY/preview")
        .await
        .expect("upload.city check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-city.zip"));
    assert_eq!(online.size_bytes, Some(92_274_688));

    let resolved = host
        .resolve_download("https://www.upload.city/SAMPLECITY/preview")
        .await
        .expect("upload.city resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/uploadcity/SAMPLECITY/sample-city.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-city.zip"));
}

#[tokio::test]
async fn pless_gallery_decrypts_images() {
    let host = catalog_host(
        &["pless-gallery"],
        &plugin_replay("decrypters/pless-gallery/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.pless.pl/galeria/1/1")
        .await
        .expect("pless decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Title"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://gal.pless.pl/2011/2011-02-24/slides/1.JPG"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("1.JPG"));
    assert_eq!(
        decrypted.links[1].url,
        "https://gal.pless.pl/2011/2011-02-24/slides/2.JPG"
    );

    let missing = host.decrypt_links("https://www.pless.pl/galeria/9/9").await;
    assert!(missing.is_err(), "expected a 404 gallery to fail");
}

#[tokio::test]
async fn xfree_online_resolve_and_offline() {
    let host = catalog_host(&["xfree"], &plugin_replay("hosters/xfree/replay.json")).await;

    let vid = host
        .resolve_download("https://www.xfree.com/video?id=1611589")
        .await
        .expect("xfree resolve");
    assert_eq!(
        vid.url,
        "https://cdn.example.invalid/xfree-prod/a/b/c/sample/full.mp4"
    );
    assert_eq!(
        vid.filename.as_deref(),
        Some("Sample clip - @someuser's Sex Reel.mp4")
    );

    let audio = host
        .resolve_download("https://www.xfree.com/video?id=505648")
        .await;
    assert!(audio.is_err(), "audio-only items are unsupported");

    let offline = host
        .check_online("https://www.xfree.com/video?id=999")
        .await
        .expect("xfree offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn liteapks_hoster_and_crawler() {
    let host = catalog_host(
        &["liteapks"],
        &plugin_replay("hosters/liteapks/replay.json"),
    )
    .await;

    let b64 = host
        .resolve_download("https://liteapks.com/download/sample-app-1/1")
        .await
        .expect("liteapks data-link resolve");
    assert!(
        b64.url
            .starts_with("https://download.example.invalid/Sample/Sample v1.0.apk?token="),
        "{}",
        b64.url
    );
    assert_eq!(b64.filename.as_deref(), Some("Sample v1.0.apk"));

    let direct = host
        .resolve_download("https://liteapks.com/download/sample-app-1/2")
        .await
        .expect("liteapks direct resolve");
    assert_eq!(
        direct.url,
        "https://download.example.invalid/Sample/Sample%20v2.apk?token=abc"
    );
    assert_eq!(direct.filename.as_deref(), Some("Sample v2.apk"));

    let offline = host
        .check_online("https://liteapks.com/download/gone-9/1")
        .await
        .expect("liteapks offline");
    assert_eq!(offline.state, OnlineState::Offline);

    let crawler = catalog_host(
        &["liteapks-crawler"],
        &plugin_replay("decrypters/liteapks-crawler/replay.json"),
    )
    .await;
    let decrypted = crawler
        .decrypt_links("https://liteapks.com/sample-app.html")
        .await
        .expect("liteapks crawl");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample App v1.0 MOD APK")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://liteapks.com/download/sample-app-1/1"
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(330_616_013));
    assert!(
        crawler
            .decrypt_links("https://liteapks.com/blog-post.html")
            .await
            .is_err(),
        "a blog post has no downloads"
    );
}

#[tokio::test]
async fn civitai_models_and_posts() {
    let host = catalog_host(
        &["civitai"],
        &plugin_replay("decrypters/civitai/replay.json"),
    )
    .await;

    let model = host
        .decrypt_links("https://civitai.red/models/257749")
        .await
        .expect("civitai model");
    assert_eq!(model.package_name.as_deref(), Some("Sample Model"));
    assert_eq!(model.links.len(), 3);
    assert_eq!(model.links[0].filename.as_deref(), Some("v6.safetensors"));
    assert_eq!(model.links[0].size_bytes, Some(2 * 1024 * 1024));

    let version = host
        .decrypt_links("https://civitai.com/models/257749?modelVersionId=290641")
        .await
        .expect("civitai version");
    assert_eq!(version.package_name.as_deref(), Some("Sample Model - V7"));
    assert_eq!(version.links.len(), 1);

    let post = host
        .decrypt_links("https://civitai.com/posts/555")
        .await
        .expect("civitai post");
    assert_eq!(post.links.len(), 2);
    assert_eq!(
        post.links[1].url,
        "https://image.civitai.com/key/uuid-2/original=true/2.mp4"
    );

    assert!(
        host.decrypt_links("https://civitai.com/models/404")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn aporntv_resolve_embed_and_offline() {
    let host = catalog_host(&["aporntv"], &plugin_replay("hosters/aporntv/replay.json")).await;

    let vid = host
        .resolve_download("https://aporntv.com/video/sample-clip-65340.html")
        .await
        .expect("aporntv resolve");
    assert_eq!(
        vid.url,
        "https://cdn.example.invalid/cdn-video/65340/a.mp4?md5=xyz&expires=1"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));

    let embed = host
        .resolve_download("https://aporntv.com/embed/65340")
        .await
        .expect("aporntv embed resolve");
    assert_eq!(embed.url, vid.url);

    let offline = host
        .check_online("https://aporntv.com/video/missing-1.html")
        .await
        .expect("aporntv offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pornhost_resolve_embed_and_offline() {
    let host = catalog_host(
        &["pornhost"],
        &plugin_replay("hosters/pornhost/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://www.pornhost.com/3084071046/video/sample-clip")
        .await
        .expect("pornhost resolve");
    assert_eq!(
        vid.url,
        "https://cdn2-dl.pornhost.com/3/0/3084071046/001.mp4?nvb=1&hash=abc"
    );
    assert_eq!(vid.filename.as_deref(), Some("sample clip.mp4"));

    let embed = host
        .resolve_download("https://www.pornhost.com/embed/3084071046")
        .await
        .expect("pornhost embed resolve");
    assert_eq!(embed.url, vid.url);

    let offline = host
        .check_online("https://www.pornhost.com/2435978716")
        .await
        .expect("pornhost offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn youramateurporn_resolve_embed_and_offline() {
    let host = catalog_host(
        &["youramateurporn"],
        &plugin_replay("hosters/youramateurporn/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://www.youramateurporn.com/video/sample-clip-135599.html")
        .await
        .expect("youramateurporn resolve");
    assert_eq!(vid.url, "https://stream.example.invalid/videos/6/b/a.mp4");
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));

    let embed = host
        .resolve_download("https://www.youramateurporn.com/embed/135599")
        .await
        .expect("youramateurporn embed resolve");
    assert_eq!(embed.url, vid.url);

    let offline = host
        .check_online("https://www.youramateurporn.com/video/missing-1.html")
        .await
        .expect("youramateurporn offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn porncide_resolve_and_offline() {
    let host = catalog_host(
        &["porncide"],
        &plugin_replay("hosters/porncide/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://porncide.online/video/a5kfa/video/sample+clip")
        .await
        .expect("porncide resolve");
    assert_eq!(
        vid.url,
        "https://porncide.art/video_/a5kfa/video/sample+clip/0123456789abcdef/1796093124/0"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));

    let offline = host
        .check_online("https://porncide.online/video/zzzzz/video/nothing")
        .await
        .expect("porncide offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn linkbox_resolve_offline_and_account_only() {
    let host = catalog_host(&["linkbox"], &plugin_replay("hosters/linkbox/replay.json")).await;

    let info = host
        .check_online("https://www.linkbox.to/file/ajcw0")
        .await
        .expect("linkbox online");
    assert_eq!(info.state, OnlineState::Online);
    assert_eq!(info.filename.as_deref(), Some("Sample Clip.mp4"));
    assert_eq!(info.size_bytes, Some(1_048_576));

    let vid = host
        .resolve_download("https://linkbox.zone/f-detail/ajcw0")
        .await
        .expect("linkbox resolve");
    assert_eq!(
        vid.url,
        "https://cdn.example.invalid/sample/clip.mp4?sign=abc"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample Clip.mp4"));

    let fp = host
        .resolve_download("https://www.linkbox.to/file/fp123")
        .await
        .expect("linkbox fp id");
    assert_eq!(fp.filename.as_deref(), Some("Folder item.bin"));

    let offline = host
        .check_online("https://www.linkbox.to/file/ajcx0")
        .await
        .expect("linkbox offline");
    assert_eq!(offline.state, OnlineState::Offline);

    assert!(
        host.resolve_download("https://www.linkbox.to/file/ajcy0")
            .await
            .is_err(),
        "a file without a public direct url needs an account"
    );
}

#[tokio::test]
async fn dramacool9_crawl_embeds() {
    let host = catalog_host(
        &["dramacool9"],
        &plugin_replay("decrypters/dramacool9/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://dramacool9.com.ro/the-substitute-2026-episode-4.html")
        .await
        .expect("dramacool9 crawl");
    assert_eq!(
        res.package_name.as_deref(),
        Some("The Substitute (2026) Episode 4 English SUB")
    );
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://vidbasic.top/embed/8rqwrxj6ql9",
            "https://other.example.invalid/e/abc&x=1"
        ]
    );
    assert!(
        host.decrypt_links("https://dramacool9.com.ro/gone-episode-1.html")
            .await
            .is_err()
    );
    assert!(
        host.decrypt_links("https://dramacool9.com.ro/empty-page.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn amateurmasturbations_crawl_embeds() {
    let host = catalog_host(
        &["amateurmasturbations"],
        &plugin_replay("decrypters/amateurmasturbations/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.amateurmasturbations.com/video/sample-clip-100024522.html")
        .await
        .expect("amateurmasturbations crawl");
    assert_eq!(res.package_name.as_deref(), Some("sample-clip-100024522"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://www.redgifs.com/ifr/samplegifname"
    );
    for missing in ["missing-1", "noembed-2"] {
        assert!(
            host.decrypt_links(&format!(
                "https://www.amateurmasturbations.com/video/{missing}.html"
            ))
            .await
            .is_err(),
            "{missing}"
        );
    }
}

#[tokio::test]
async fn javcl_decrypt_and_offline() {
    let host = catalog_host(&["javcl"], &plugin_replay("decrypters/javcl/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://javcl.com/sample-001-clip/")
        .await
        .expect("javcl decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("SAMPLE-001 Sample & Clip")
    );
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://streamcl.click/play/4OXVaSe0PDj4UprjTghBaO8LONyhEbiRa4eZBeBVsKdF.html",
            "https://emturbovid.com/t/688fbe3236a5c"
        ]
    );

    let err = host
        .decrypt_links("https://javcl.com/missing-clip/")
        .await
        .expect_err("missing javcl page");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn fkbae_resolve_and_offline() {
    let host = catalog_host(&["fkbae"], &plugin_replay("hosters/fkbae/replay.json")).await;

    let vid = host
        .resolve_download("https://fkbae.to/13312/")
        .await
        .expect("fkbae resolve");
    assert_eq!(
        vid.url,
        "https://stream.example.invalid/u2K9ZVlK.mp4?token=abc&expires=1796100328"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));

    let embed = host
        .resolve_download("https://fkbae.to/snstrhls.php?fileid=u2K9ZVlK")
        .await
        .expect("fkbae embed resolve");
    assert_eq!(embed.url, vid.url);

    let offline = host
        .check_online("https://fkbae.to/99999/")
        .await
        .expect("fkbae offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sxypix_decrypt_and_offline() {
    let host = catalog_host(&["sxypix"], &plugin_replay("decrypters/sxypix/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://sxypix.com/w/d1955f9aea47927292a803400fed9d97")
        .await
        .expect("sxypix decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample Gallery [2 pix] (29.11.2026)")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://x.example.invalid/pixiw/tok/1796259600/o/619b66635ad2d/d1955f9aea47927292a803400fed9d97/8276b3715f0a9dfd49d6ee680b697d67.webp"
    );

    let err = host
        .decrypt_links("https://sxypix.com/w/00000000000000000000000000000000")
        .await
        .expect_err("missing sxypix gallery");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn cum_st_post_profile_and_offline() {
    let host = catalog_host(&["cum-st"], &plugin_replay("decrypters/cum-st/replay.json")).await;

    let post = host
        .decrypt_links("https://cum.st/creators/onlyfans/30340311/post/2795391162")
        .await
        .expect("cum.st post");
    assert_eq!(post.links.len(), 1);
    assert_eq!(
        post.links[0].url,
        "https://cdn.cum.st/media/38c98dd5/original.mp4"
    );
    assert_eq!(post.links[0].filename.as_deref(), Some("clip_source.mp4"));

    let profile = host
        .decrypt_links("https://cum.st/creators/onlyfans/30340311")
        .await
        .expect("cum.st profile");
    assert_eq!(profile.links.len(), 2);
    assert_eq!(profile.links[1].filename.as_deref(), Some("c5257096.jpg"));

    let err = host
        .decrypt_links("https://cum.st/creators/onlyfans/30340311/post/1")
        .await
        .expect_err("missing cum.st post");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn anotepad_crawl_note() {
    let host = catalog_host(
        &["anotepad"],
        &plugin_replay("decrypters/anotepad/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://anotepad.com/notes/abc123de")
        .await
        .expect("anotepad crawl");
    assert_eq!(res.package_name.as_deref(), Some("sample note"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://files.example.invalid/f/one",
            "https://other.example.invalid/d?a=1&b=2"
        ]
    );
    assert!(
        host.decrypt_links("https://anotepad.com/notes/gone0000")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn aparat_crawl_best_quality() {
    let host = catalog_host(&["aparat"], &plugin_replay("decrypters/aparat/replay.json")).await;
    let res = host
        .decrypt_links("https://www.aparat.com/v/u9PyD")
        .await
        .expect("aparat crawl");
    assert_eq!(res.package_name.as_deref(), Some("Sample Video"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(res.links[0].url, "https://cdn.example.invalid/v-720p.mp4");
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("Sample Video_720p.mp4")
    );
    assert!(
        host.decrypt_links("https://www.aparat.com/v/gone1")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn badjojo_crawl_source() {
    let host = catalog_host(
        &["badjojo"],
        &plugin_replay("decrypters/badjojo/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.badjojo.com/72243424/sample-clip/")
        .await
        .expect("badjojo crawl");
    assert_eq!(res.package_name.as_deref(), Some("Sample Clip"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://xhamster.com/videos/sample-clip-xhABC12"
    );
    for url in [
        "https://www.pornmaki.com/1/gone-clip/",
        "https://www.badjojo.com/2/moved-clip/",
    ] {
        assert!(host.decrypt_links(url).await.is_err(), "{url}");
    }
}

#[tokio::test]
async fn flyfiles_captcha_resolve_and_offline() {
    let host = catalog_host(
        &["flyfiles"],
        &plugin_replay("hosters/flyfiles/replay.json"),
    )
    .await;
    accept_captchas(&host);

    let online = host
        .check_online("https://flyfiles.net/abcdefghij")
        .await
        .expect("flyfiles check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://flyfiles.net/abcdefghij")
        .await
        .expect("flyfiles resolve");
    assert_eq!(resolved.url, "https://s1.flyfiles.net/abc/sample-file.zip");

    let offline = host
        .check_online("https://flyfiles.net/missing001")
        .await
        .expect("flyfiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn xfilesharing_portuguese_offline() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://brupload.net/missing00001")
        .await
        .expect("brupload offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn flyflv_resolve_and_offline() {
    let host = catalog_host(&["flyflv"], &plugin_replay("hosters/flyflv/replay.json")).await;

    let vid = host
        .resolve_download("https://www.flyflv.com/movies/71773/sample_clip")
        .await
        .expect("flyflv resolve");
    assert_eq!(
        vid.url,
        "https://video.example.invalid/key=abc,end=1/buffer=1600K/hd/71773.mp4"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));

    let player = host
        .resolve_download("https://www.flyflv.com/movies/player/71773")
        .await
        .expect("flyflv player resolve");
    assert_eq!(player.url, vid.url);

    let offline = host
        .check_online("https://www.flyflv.com/movies/1/gone")
        .await
        .expect("flyflv offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hoodamateurs_resolve_and_offline() {
    let host = catalog_host(
        &["hoodamateurs"],
        &plugin_replay("hosters/hoodamateurs/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://www.hoodamateurs.com/20225/sample-clip/")
        .await
        .expect("hoodamateurs resolve");
    assert_eq!(
        vid.url,
        "https://media.example.invalid/media/videos/mp4/20225.mp4"
    );
    assert_eq!(vid.filename.as_deref(), Some("sample clip.mp4"));

    let offline = host
        .check_online("https://www.hoodamateurs.com/1/gone/")
        .await
        .expect("hoodamateurs offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn camwhores_resolve_embed_and_offline() {
    let host = catalog_host(
        &["camwhores"],
        &plugin_replay("hosters/camwhores/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://www.camwhores.tv/videos/17542451/sample-clip/")
        .await
        .expect("camwhores resolve");
    assert_eq!(
        vid.url,
        "https://www.camwhores.tv/get_file/125/0000/17542000/17542451/17542451.mp4/?v-acctoken=abc&embed=true"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));

    let embed = host
        .resolve_download("https://www.camwhores.lol/embed/17502350")
        .await
        .expect("camwhores embed resolve");
    assert_eq!(embed.filename.as_deref(), Some("Other Clip.mp4"));

    let offline = host
        .check_online("https://camwhores.tv/videos/1/gone/")
        .await
        .expect("camwhores offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn caminspector_crawl_embed_and_offline() {
    let host = catalog_host(
        &["caminspector"],
        &plugin_replay("decrypters/caminspector/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.camvideos.org/videos/1395604/sample-clip/")
        .await
        .expect("camvideos crawl");
    assert_eq!(
        res.package_name.as_deref(),
        Some("Sample Clip Webcam Video")
    );
    assert_eq!(res.links.len(), 1);
    assert_eq!(res.links[0].url, "https://www.camwhores.lol/embed/17502350");
    assert!(
        host.decrypt_links("https://www.caminspector.net/videos/1/gone/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn badoinkvr_resolve_and_offline() {
    let host = catalog_host(
        &["badoinkvr"],
        &plugin_replay("hosters/badoinkvr/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://vrcosplayx.com/cosplaypornvideo/x_men_sample_parody-325098/")
        .await
        .expect("badoinkvr resolve");
    assert_eq!(
        vid.url,
        "https://media.example.invalid/d/scene_files/325098/trailer/Sample_1M_mobile_180_180x180_3dh.mp4"
    );
    assert_eq!(vid.filename.as_deref(), Some("x men sample parody.mp4"));

    let offline = host
        .check_online("https://vrcosplayx.com/cosplaypornvideo/gone-1/")
        .await
        .expect("badoinkvr offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn al4a_resolve_and_offline() {
    let host = catalog_host(&["al4a"], &plugin_replay("hosters/al4a/replay.json")).await;

    let vid = host
        .resolve_download("https://www.al4a.com/video/sample-threesome-25217.html")
        .await
        .expect("al4a resolve");
    assert_eq!(
        vid.url,
        "https://media.example.invalid/4/e/a/e/4/4eae4043a59d1.mp4?ir=-1&int=1s"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & threesome.mp4"));

    let offline = host
        .check_online("https://www.al4a.com/video/gone-1.html")
        .await
        .expect("al4a offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn milfzr_resolve_and_offline() {
    let host = catalog_host(&["milfzr"], &plugin_replay("hosters/milfzr/replay.json")).await;

    let vid = host
        .resolve_download("https://milfzr.com/sample-amateur-action")
        .await
        .expect("milfzr resolve");
    assert_eq!(
        vid.url,
        "https://milfzr.com/media/imported/2026/11/30/sample-amateur-action-abc.mp4"
    );
    assert_eq!(vid.filename.as_deref(), Some("sample amateur action.mp4"));

    let offline = host
        .check_online("https://milfzr.com/gone-video")
        .await
        .expect("milfzr offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn dlfile_xfs_offline() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://dl-file.com/missing00001")
        .await
        .expect("dl-file offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn doodstream_resolve_and_offline() {
    let host = catalog_host(
        &["doodstream"],
        &plugin_replay("hosters/doodstream/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://dood.re/d/abc123def456")
        .await
        .expect("doodstream check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.mp4"));
    assert_eq!(online.size_bytes, Some(26_214_400));

    let resolved = host
        .resolve_download("https://dood.re/d/abc123def456")
        .await
        .expect("doodstream resolve");
    assert!(
        resolved.url.starts_with(
            "https://cdn.example.invalid/u5kj/abc123def456~sample?token=tok0abc9&expiry="
        ),
        "{}",
        resolved.url
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let offline = host
        .check_online("https://dood.re/e/missing00001")
        .await
        .expect("doodstream offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn dramacool9_asianc_crawl() {
    let host = catalog_host(
        &["dramacool9"],
        &plugin_replay("decrypters/dramacool9/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://asianctv.com/sample-drama-2026-episode-3.html")
        .await
        .expect("asianc crawl");
    assert_eq!(
        res.package_name.as_deref(),
        Some("Sample Drama Episode 3 Online With English sub")
    );
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(urls, ["https://vidbasic.top/embed/46epmfvje3n"]);
}

#[tokio::test]
async fn pervcity_resolve_and_offline() {
    let host = catalog_host(
        &["pervcity"],
        &plugin_replay("hosters/pervcity/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://www.pervcity.com/scenes/Sample-Scene.html")
        .await
        .expect("pervcity resolve");
    assert_eq!(
        vid.url,
        "https://media.example.invalid/trailers/ao-0438-us.mp4"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample Scene.mp4"));

    let offline = host
        .check_online("https://pervcity.com/trailers/gone.html")
        .await
        .expect("pervcity offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hornoxe_resolve_and_offline() {
    let host = catalog_host(&["hornoxe"], &plugin_replay("hosters/hornoxe/replay.json")).await;

    let vid = host
        .resolve_download("https://www.hornoxe.com/robben-befreien/")
        .await
        .expect("hornoxe resolve");
    assert_eq!(vid.url, "https://videos.hornoxe.com/robben-befreien.mp4");
    assert_eq!(vid.filename.as_deref(), Some("Robben befreien.mp4"));

    let offline = host
        .check_online("https://www.hornoxe.com/gone-post/")
        .await
        .expect("hornoxe offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn thotporn_resolve_and_offline() {
    let host = catalog_host(
        &["thotporn"],
        &plugin_replay("hosters/thotporn/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://thotporn.tv/samplemodel/photo/3755333")
        .await
        .expect("thotporn resolve");
    assert_eq!(
        vid.url,
        "https://media.example.invalid/storage/images/2dc3/394e92/394e92.webp"
    );
    assert_eq!(vid.filename.as_deref(), Some("samplemodel_3755333.webp"));

    let offline = host
        .check_online("https://thotporn.tv/nobody/photo/1")
        .await
        .expect("thotporn offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn boyztube_resolve_and_offline() {
    let host = catalog_host(
        &["boyztube"],
        &plugin_replay("hosters/boyztube/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://www.boyztube.com/gay-videos/watch/446349-sample_video.html")
        .await
        .expect("boyztube resolve");
    assert_eq!(
        vid.url,
        "https://media.example.invalid/videos/8/84db01fc.mp4?token=abc&timestamp=6b0e3815"
    );
    assert_eq!(vid.filename.as_deref(), Some("sample video.mp4"));

    let offline = host
        .check_online("https://www.boyztube.com/gay-videos/watch/1-gone.html")
        .await
        .expect("boyztube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filespayouts_xfs_offline() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://filespayout.com/missing00001")
        .await
        .expect("filespayouts offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn anyhentai_resolve_and_offline() {
    let host = catalog_host(
        &["anyhentai"],
        &plugin_replay("hosters/anyhentai/replay.json"),
    )
    .await;

    let url = "https://cdn1.anyhentai.com/sample-episode-01.mp4";
    let vid = host.resolve_download(url).await.expect("anyhentai resolve");
    assert_eq!(vid.url, url);
    assert_eq!(vid.filename.as_deref(), Some("sample-episode-01.mp4"));

    let offline = host
        .check_online("https://cdn1.anyhentai.com/gone-episode.mp4")
        .await
        .expect("anyhentai offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ffetish_decrypt_and_offline() {
    let host = catalog_host(
        &["ffetish"],
        &plugin_replay("decrypters/ffetish/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www3.ffetish.photos/78361-sample-feet-set-1.html")
        .await
        .expect("ffetish decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample Feet - Set 1 'A'")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[1].url,
        "https://www3.ffetish.photos/uploads/posts/2022-12/sample-image-2.jpg"
    );

    let err = host
        .decrypt_links("https://ffetish.video/1-gone-post.html")
        .await
        .expect_err("missing ffetish post");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn xporn_decrypt_and_offline() {
    let host = catalog_host(&["xporn"], &plugin_replay("decrypters/xporn/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://xporn.to/video/sample-scene-6/")
        .await
        .expect("xporn decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample Scene \u{2013} 6")
    );
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://xporn.xtremestream.co/player/index.php?data=0123456789abcdef0123456789abcdef"
    );

    let err = host
        .decrypt_links("https://xporn.to/video/gone-video/")
        .await
        .expect_err("missing xporn video");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn datoid_online_resolve_and_offline() {
    let host = catalog_host(&["datoid"], &plugin_replay("hosters/datoid/replay.json")).await;

    let online = host
        .check_online("https://datoid.cz/AbC123x/sample-file-zip")
        .await
        .expect("datoid online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    assert_eq!(online.size_bytes, Some(1_572_864));

    let resolved = host
        .resolve_download("https://datoid.sk/AbC123x/sample-file-zip")
        .await
        .expect("datoid resolve");
    assert_eq!(
        resolved.url,
        "https://files.example.invalid/download/AbC123x/sample-file.zip?token=abc"
    );

    let offline = host
        .check_online("https://datoid.cz/Gone99")
        .await
        .expect("datoid offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn baddiesonly_resolve_and_offline() {
    let host = catalog_host(
        &["baddiesonly"],
        &plugin_replay("hosters/baddiesonly/replay.json"),
    )
    .await;
    let vid = host
        .resolve_download("https://baddiesonly.tv/videos/23821/sample-clip/")
        .await
        .expect("baddiesonly resolve");
    assert_eq!(
        vid.url,
        "https://baddiesonly.tv/get_file/3/1111/23000/23821/23821_720p.mp4/?v-acctoken=def"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));
    let offline = host
        .check_online("https://www.baddiesonly.tv/embed/1")
        .await
        .expect("baddiesonly offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn desihoes_online_resolve_embed_and_offline() {
    let host = catalog_host(
        &["desihoes"],
        &plugin_replay("hosters/desihoes/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.desihoes.com/video/1234/sample-desi-clip")
        .await
        .expect("desihoes online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Desi Clip & More.mp4")
    );

    let resolved = host
        .resolve_download("https://www.desihoes.com/embed/0123456789abcdef0123")
        .await
        .expect("desihoes resolve via embed");
    assert_eq!(
        resolved.url,
        "https://media.example.invalid/media/videos/h264/1234_720p.mp4"
    );

    let offline = host
        .check_online("https://www.desihoes.com/video/9999/gone-video")
        .await
        .expect("desihoes offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn bigholestube_online_resolve_and_offline() {
    let host = catalog_host(
        &["bigholestube"],
        &plugin_replay("hosters/bigholestube/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://bigholestube.com/sample-model-in-blue-dress/")
        .await
        .expect("bigholestube online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample model in blue dress & fun.mp4")
    );

    let resolved = host
        .resolve_download("https://bigholestube.com/sample-model-in-blue-dress/")
        .await
        .expect("bigholestube resolve");
    assert_eq!(
        resolved.url,
        "https://media.example.invalid/wp-content/uploads/2019/04/sample960.mp4"
    );

    let offline = host
        .check_online("https://bigholestube.com/gone-video/")
        .await
        .expect("bigholestube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn fullporner_resolve_and_offline() {
    let host = catalog_host(
        &["fullporner"],
        &plugin_replay("hosters/fullporner/replay.json"),
    )
    .await;

    let vid = host
        .resolve_download("https://fullporner.com/watch/6b0d68cc7e3c9641e8e9b50c")
        .await
        .expect("fullporner resolve");
    assert_eq!(vid.url, "https://xiaoshenke.net/vid/6b0d5671eed60/720");
    assert_eq!(vid.filename.as_deref(), Some("Sample Scene & Friends.mp4"));

    let offline = host
        .check_online("https://fullporner.com/watch/000000000000000000000000")
        .await
        .expect("fullporner offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pisshamster_resolve_and_offline() {
    let host = catalog_host(
        &["pisshamster"],
        &plugin_replay("hosters/pisshamster/replay.json"),
    )
    .await;
    let vid = host
        .resolve_download("https://pisshamster.com/99530-sample-clip/")
        .await
        .expect("pisshamster resolve");
    assert_eq!(
        vid.url,
        "https://media.example.invalid/a/output_abc_high.mp4?verify=1-AAA%3D"
    );
    assert_eq!(vid.filename.as_deref(), Some("She's Sample & Clip.mp4"));
    let offline = host
        .check_online("https://pisshamster.com/1-uncategorized/")
        .await
        .expect("pisshamster offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn hdpussy_online_resolve_and_offline() {
    let host = catalog_host(&["hdpussy"], &plugin_replay("hosters/hdpussy/replay.json")).await;

    let online = host
        .check_online("https://www.hdpussy.xxx/video/65df376cb19d1a208ea312d7f58c7579")
        .await
        .expect("hdpussy online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("A Sexy Surprise & More.mp4")
    );

    let resolved = host
        .resolve_download("https://hdpussy.xxx/video/65df376cb19d1a208ea312d7f58c7579/")
        .await
        .expect("hdpussy resolve");
    assert_eq!(resolved.url, "https://media.example.invalid/SampleClip.mp4");

    let offline = host
        .check_online("https://hdpussy.xxx/video/00000000000000000000000000000000/")
        .await
        .expect("hdpussy offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn animestigma_decrypt_and_offline() {
    let host = catalog_host(
        &["animestigma"],
        &plugin_replay("decrypters/animestigma/replay.json"),
    )
    .await;

    let series = host
        .decrypt_links("https://hentai.animestigma.com/sample-series/")
        .await
        .expect("animestigma series");
    assert_eq!(series.links.len(), 2);
    assert_eq!(
        series.links[1].url,
        "https://hentai.animestigma.com/sample-series-episode-1/"
    );

    let episode = host
        .decrypt_links("https://hentai.animestigma.com/sample-series-episode-1/")
        .await
        .expect("animestigma episode");
    assert_eq!(episode.links.len(), 1);
    assert_eq!(
        episode.links[0].url,
        "https://v.example.invalid/video/hd1/HSC/token/1796102106/Sample-Ep1.mp4"
    );
    assert_eq!(
        episode.links[0].filename.as_deref(),
        Some("Sample Series Episode 1.mp4")
    );

    let offline = host
        .decrypt_links("https://hentai.animestigma.com/gone-page/")
        .await;
    assert!(
        offline.is_err(),
        "expected offline animestigma page to fail"
    );
}

#[tokio::test]
async fn hqporner_decrypt_and_offline() {
    let host = catalog_host(
        &["hqporner"],
        &plugin_replay("decrypters/hqporner/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://hqporner.com/hdporn/12345-sample_scene.html")
        .await
        .expect("hqporner decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://mydaddy.cc/video/abc123def456/"
    );
    assert_eq!(decrypted.package_name.as_deref(), Some("sample scene"));

    let offline = host
        .decrypt_links("https://hqporner.com/hdporn/99999-gone.html")
        .await;
    assert!(offline.is_err(), "expected offline hqporner page to fail");
}

#[tokio::test]
async fn mixotic_crawl_and_missing() {
    let host = catalog_host(
        &["mixotic"],
        &plugin_replay("decrypters/mixotic/replay.json"),
    )
    .await;
    let mix = host
        .decrypt_links("https://www.mixotic.net/dj-sets/tech-house-dub-techno/300?autoplay=true")
        .await
        .expect("mixotic crawl");
    assert_eq!(mix.package_name.as_deref(), Some("Mixotic 300"));
    assert_eq!(mix.links.len(), 3);
    assert_eq!(
        mix.links[0].url,
        "https://www.mixotic.net/files/300/901/Mixotic_300_-_Sample_Artist_-_Sample_Set.mp3"
    );
    let missing = host
        .decrypt_links("https://www.mixotic.net/dj-sets/tech-house-dub-techno/99999")
        .await;
    assert!(missing.is_err(), "expected missing mix to fail");
}

#[tokio::test]
async fn justpaste_crawl_article() {
    let host = catalog_host(
        &["justpaste"],
        &plugin_replay("decrypters/justpaste/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://justpaste.it/3pqiz")
        .await
        .expect("justpaste crawl");
    assert_eq!(res.package_name.as_deref(), Some("Sample Paste"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://mega.nz/folder/AAAA#bbbb",
            "https://files.example.invalid/f/one"
        ]
    );
    assert!(
        host.decrypt_links("https://justpaste.it/gone9")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn porrfilmer_resolve_and_offline() {
    let host = catalog_host(
        &["porrfilmer"],
        &plugin_replay("hosters/porrfilmer/replay.json"),
    )
    .await;
    let vid = host
        .resolve_download("https://porrfilmer.biz/video/3424/sample-clip")
        .await
        .expect("porrfilmer resolve");
    assert_eq!(
        vid.url,
        "https://vs6.example.invalid/s/2/2b/abc.mp4?md5=x&expires=1"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));
    let offline = host
        .check_online("https://porrfilmer.biz/video/99999999/gone")
        .await
        .expect("porrfilmer offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn rule34paheal_crawl_and_missing() {
    let host = catalog_host(
        &["rule34paheal"],
        &plugin_replay("decrypters/rule34paheal/replay.json"),
    )
    .await;
    let list = host
        .decrypt_links("https://rule34.paheal.net/post/list/Sample_Tag/1")
        .await
        .expect("rule34paheal crawl");
    assert_eq!(list.package_name.as_deref(), Some("Sample_Tag"));
    assert_eq!(list.links.len(), 3);
    assert_eq!(
        list.links[2].url,
        "https://r34i.paheal-cdn.net/0a/e0/0ae0c6eca21f4d3ffca4b1972c8dfafb"
    );
    let missing = host
        .decrypt_links("https://rule34.paheal.net/post/list/missing_tag/1")
        .await;
    assert!(missing.is_err(), "expected missing tag to fail");
}

#[tokio::test]
async fn sexalarab_resolve_and_offline() {
    let host = catalog_host(
        &["sexalarab"],
        &plugin_replay("hosters/sexalarab/replay.json"),
    )
    .await;
    let vid = host
        .resolve_download("https://www.sexalarab.com/sample-clip/")
        .await
        .expect("sexalarab resolve");
    assert_eq!(
        vid.url,
        "https://sexalarab.com/get_file/1/1e6caaf6e2161b5fd6834da40153c144a686dbd378/14000/14148/14148_720p.mp4/?br=1247"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample & Clip.mp4"));
    let offline = host
        .check_online("https://sexalarab.com/no-such-video/")
        .await
        .expect("sexalarab offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn uafile_online_resolve_and_offline() {
    let host = catalog_host(&["uafile"], &plugin_replay("hosters/uafile/replay.json")).await;
    let url = "https://uafile.com/file/0123456789abcdef0123456789abcdef";
    let info = host.check_online(url).await.expect("uafile online");
    assert_eq!(info.state, OnlineState::Online);
    assert_eq!(info.filename.as_deref(), Some("Sample & Doc.pdf"));
    assert_eq!(info.size_bytes, Some(1_814_036));
    let res = host.resolve_download(url).await.expect("uafile resolve");
    assert_eq!(
        res.url,
        "https://uafile.com/download/0123456789abcdef0123456789abcdef"
    );
    let offline = host
        .check_online("https://uafile.com/file/ffffffffffffffffffffffffffffffff")
        .await
        .expect("uafile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sweetporn_crawl_and_missing() {
    let host = catalog_host(
        &["sweetporn"],
        &plugin_replay("decrypters/sweetporn/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://sweetporn.org/sample-siterip/")
        .await
        .expect("sweetporn crawl");
    assert_eq!(res.package_name.as_deref(), Some("sample siterip"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        ["https://k2s.example.invalid/file/a1/Sample_01-part01.mp4"]
    );
    assert!(
        host.decrypt_links("https://sweetporn.org/gone-post/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn redirector_microsoft_fwlink() {
    let host = catalog_host(
        &["redirector"],
        &plugin_replay("decrypters/redirector/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://go.microsoft.com/fwlink/?linkid=2088631")
        .await
        .expect("fwlink decrypt");
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://download.microsoft.com/download/0/0/0/sample/SampleSetup.exe"
    );
}

#[tokio::test]
async fn microsoft_download_decrypt_and_offline() {
    let host = catalog_host(
        &["microsoft-download"],
        &plugin_replay("decrypters/microsoft-download/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://www.microsoft.com/en-us/download/details.aspx?id=12345")
        .await
        .expect("microsoft download decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Tool"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://download.microsoft.com/download/0/0/0/00000000-0000-0000-0000-000000000000/SampleTool_x64.exe"
    );
    assert_eq!(res.links[0].size_bytes, Some(720_229_728));

    let err = host
        .decrypt_links("https://www.microsoft.com/en-us/download/details.aspx?id=99999")
        .await
        .expect_err("offline microsoft download should fail");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn pornziz_resolve_and_offline() {
    let host = catalog_host(&["pornziz"], &plugin_replay("hosters/pornziz/replay.json")).await;
    let resolved = host
        .resolve_download("https://www.xnhub.com/video/sample-clip-293613.html")
        .await
        .expect("pornziz resolve");
    assert_eq!(
        resolved.url,
        "https://videos.example.invalid/videos/6/b/0/d/2/sample.mp4?md5=abc&expires=1"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample Clip - Part One.mp4")
    );
    let offline = host
        .check_online("https://www.pornziz.com/video/missing-clip-99999.html")
        .await
        .expect("pornziz offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pastebin_decrypt_and_offline() {
    let host = catalog_host(
        &["pastebin"],
        &plugin_replay("decrypters/pastebin/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://pastebin.com/Ab12Cd34")
        .await
        .expect("pastebin decrypt");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://files.example.invalid/f/one",
            "https://mega.nz/file/AAAA#bbbb"
        ]
    );
    assert!(
        host.decrypt_links("https://pastebin.com/raw/Gone0000")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn paste2_decrypt_and_offline() {
    let host = catalog_host(&["paste2"], &plugin_replay("decrypters/paste2/replay.json")).await;
    let res = host
        .decrypt_links("https://paste2.org/NK9UavK6")
        .await
        .expect("paste2 decrypt");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://files.example.invalid/f/one",
            "https://files.example.invalid/f/two?a=1&b=2"
        ]
    );
    assert!(
        host.decrypt_links("https://paste2.org/gone1234")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn pastehill_decrypt_and_offline() {
    let host = catalog_host(
        &["pastehill"],
        &plugin_replay("decrypters/pastehill/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://pastehill.com/abc123xyz")
        .await
        .expect("pastehill decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Paste"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://files.example.invalid/f/one",
            "https://mega.nz/file/AAAA#bbbb"
        ]
    );
    assert!(
        host.decrypt_links("https://pastehill.com/gone99")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn otaku_attitude_decrypt_and_offline() {
    let host = catalog_host(
        &["otaku-attitude"],
        &plugin_replay("decrypters/otaku-attitude/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://otaku-attitude.net/fiche-anime-483-a-channel.html")
        .await
        .expect("otaku-attitude decrypt");
    assert_eq!(res.package_name.as_deref(), Some("A-Channel"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://otaku-attitude.net/launch-download-1-483-ddl-1.html",
            "https://otaku-attitude.net/launch-download-1-483-ddl-3.html"
        ]
    );
    assert_eq!(res.links[0].size_bytes, Some(257 * 1024 * 1024));
    assert!(
        host.decrypt_links("https://otaku-attitude.net/fiche-anime-1-gone.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn pornve_resolve_and_offline() {
    let host = catalog_host(&["pornve"], &plugin_replay("hosters/pornve/replay.json")).await;
    let vid = host
        .resolve_download("https://www.pornve.com/video/62069/sample-clip/")
        .await
        .expect("pornve resolve");
    assert_eq!(
        vid.url,
        "https://pornve.com/get_file/54/2ce145aae93e59736e95ce3d0ee0de08/62000/62069/62069_1080p.mp4/?v-acctoken=CCCC"
    );
    assert_eq!(vid.filename.as_deref(), Some("Sample \"Clip\" S1:E1.mp4"));
    let offline = host
        .check_online("https://pornve.com/embed/999999999")
        .await
        .expect("pornve offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn redgifs_resolve_and_offline() {
    let host = catalog_host(&["redgifs"], &plugin_replay("hosters/redgifs/replay.json")).await;
    let resolved = host
        .resolve_download("https://www.redgifs.com/watch/samplegifone")
        .await
        .expect("redgifs resolve");
    assert_eq!(
        resolved.url,
        "https://media.example.invalid/SampleGifOne.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("samplegifone.mp4"));
    let offline = host
        .check_online("https://www.gifdeliverynetwork.com/missinggif")
        .await
        .expect("redgifs offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn redgifs_profile_decrypt_and_offline() {
    let host = catalog_host(
        &["redgifs-profile"],
        &plugin_replay("decrypters/redgifs-profile/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.redgifs.com/users/SampleUser")
        .await
        .expect("redgifs-profile decrypt");
    assert_eq!(res.package_name.as_deref(), Some("SampleUser"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.example.invalid/FirstSampleClip.mp4",
            "https://media.example.invalid/SecondSampleClip.mp4"
        ]
    );
    assert!(
        host.decrypt_links("https://www.redgifs.com/users/missinguser")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn simple_gallery_decrypt_and_offline() {
    let host = catalog_host(
        &["simple-gallery"],
        &plugin_replay("decrypters/simple-gallery/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://babesource.com/galleries/sample-model-site-100001.html")
        .await
        .expect("babesource decrypt");
    assert_eq!(
        res.package_name.as_deref(),
        Some("Sample Model - Site | BabeSource.com")
    );
    assert_eq!(res.links.len(), 10);
    assert_eq!(
        res.links[0].url,
        "https://babesource.com/media/galleries/abc123/001.jpg"
    );
    assert_eq!(res.links[9].filename.as_deref(), Some("image_10.jpg"));
    let res = host
        .decrypt_links("https://xxxporn.pics/sex/sample-gallery")
        .await
        .expect("xxxporn.pics decrypt");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://xxxporn.pics/pics/s/one.jpg",
            "https://media.example.invalid/pics/s/two.jpg"
        ]
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("image_1.jpg"));
    assert!(
        host.decrypt_links("https://babesource.com/galleries/gone-100002.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn textup_decrypt_and_offline() {
    let host = catalog_host(&["textup"], &plugin_replay("decrypters/textup/replay.json")).await;
    let res = host
        .decrypt_links("https://textup.fr/24100J3")
        .await
        .expect("textup decrypt");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://files.example.invalid/f/one",
            "https://files.example.invalid/f/two?a=1&b=2"
        ]
    );
    assert!(
        host.decrypt_links("https://textup.fr/gone1234")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn pornziz_vidxporn_resolve() {
    let host = catalog_host(&["pornziz"], &plugin_replay("hosters/pornziz/replay.json")).await;
    let resolved = host
        .resolve_download("https://www.vidxporn.com/video/sample-scene-101305.html")
        .await
        .expect("vidxporn resolve");
    assert_eq!(
        resolved.url,
        "https://videos.example.invalid/videos/6/b/0/d/2/scene.mp4?md5=def&expires=2"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Scene.mp4"));
}

#[tokio::test]
async fn uboachan_decrypt_and_offline() {
    let host = catalog_host(
        &["uboachan"],
        &plugin_replay("decrypters/uboachan/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://uboachan.net/mud/res/31.html")
        .await
        .expect("uboachan decrypt");
    assert_eq!(
        res.package_name.as_deref(),
        Some("/mud/ - Sample help thread")
    );
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://uboachan.net/mud/src/1593840323311.jpg",
            "https://uboachan.net/mud/src/1653292913776.png"
        ]
    );
    assert!(
        host.decrypt_links("https://uboachan.net/mud/res/999999.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn vipergirls_decrypt_and_offline() {
    let host = catalog_host(
        &["vipergirls"],
        &plugin_replay("decrypters/vipergirls/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://vipergirls.to/threads/1000-Sample")
        .await
        .expect("vipergirls decrypt");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://imgbox.example.invalid/AAA",
            "https://files.example.invalid/f/one?a=1&b=2",
            "https://imgbox.example.invalid/BBB"
        ]
    );
    assert!(
        host.decrypt_links("https://vipergirls.to/threads/1001-Gone")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn webarchive_decrypt_and_offline() {
    let host = catalog_host(
        &["webarchive"],
        &plugin_replay("decrypters/webarchive/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links(
            "https://web.archive.org/web/20110101003724/http://example.com/files/manual.pdf",
        )
        .await
        .expect("webarchive direct");
    assert_eq!(
        res.links[0].url,
        "https://web.archive.org/web/20110101003724if_/http://example.com/files/manual.pdf"
    );
    let res = host
        .decrypt_links("https://web.archive.org/web/20110101003724/http://example.com/")
        .await
        .expect("webarchive page");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://web.archive.org/web/20110101003724if_/http://example.com/dl/tool.zip",
            "https://web.archive.org/web/20110101003724if_/http://example.com/doc/a.pdf"
        ]
    );
    assert!(
        host.decrypt_links(
            "https://web.archive.org/web/20110101003724/http://example.com/gone.zip"
        )
        .await
        .is_err()
    );
}

#[tokio::test]
async fn xnxx_resolve_and_offline() {
    let host = catalog_host(&["xnxx"], &plugin_replay("hosters/xnxx/replay.json")).await;
    let resolved = host
        .resolve_download("https://www.xnxx.com/video-1abc2d34/sample_clip")
        .await
        .expect("xnxx resolve");
    assert_eq!(
        resolved.url,
        "https://mp4.example.invalid/1abc2d34/mp4_hd.mp4?secure=x,1"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample & Clip.mp4"));
    let offline = host
        .check_online("https://www.xnxx.com/video-zzzzzzz9/missing")
        .await
        .expect("xnxx offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn xxxbunker_resolve_and_offline() {
    let host = catalog_host(
        &["xxxbunker"],
        &plugin_replay("hosters/xxxbunker/replay.json"),
    )
    .await;
    let resolved = host
        .resolve_download("https://xxxbunker.com/sample_clip")
        .await
        .expect("xxxbunker resolve");
    assert_eq!(
        resolved.url,
        "https://relay1.example.invalid/videos/internal/sample.mp4"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample Clip & Friends.mp4")
    );
    let offline = host
        .check_online("https://xxxbunker.com/missing_clip")
        .await
        .expect("xxxbunker offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn box_resolve_and_offline() {
    let host = catalog_host(&["box"], &plugin_replay("hosters/box/replay.json")).await;
    let online = host
        .check_online("https://app.box.com/s/aaaaaaaaaaaaaaaaaaaa/file/100001")
        .await
        .expect("box check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(2_048_576));

    let resolved = host
        .resolve_download("https://app.box.com/s/aaaaaaaaaaaaaaaaaaaa/file/100001")
        .await
        .expect("box resolve");
    assert_eq!(
        resolved.url,
        "https://dl.example.invalid/box/sample-archive.zip?token=abc"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let offline = host
        .check_online("https://app.box.com/s/missingmissing000000/file/100001")
        .await
        .expect("box offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn box_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["box-folder"],
        &plugin_replay("decrypters/box-folder/replay.json"),
    )
    .await;
    let folder = host
        .decrypt_links("https://app.box.com/s/bbbbbbbbbbbbbbbbbbbb")
        .await
        .expect("box folder decrypt");
    assert_eq!(folder.package_name.as_deref(), Some("Sample Box Folder"));
    assert_eq!(folder.links.len(), 2);
    assert_eq!(
        folder.links[0].url,
        "https://app.box.com/s/bbbbbbbbbbbbbbbbbbbb/file/100001"
    );
    assert_eq!(folder.links[0].filename.as_deref(), Some("notes.pdf"));
    assert_eq!(folder.links[0].size_bytes, Some(512_000));
    assert_eq!(
        folder.links[1].url,
        "https://app.box.com/s/bbbbbbbbbbbbbbbbbbbb/folder/200002"
    );

    let single = host
        .decrypt_links("https://app.box.com/s/cccccccccccccccccccc")
        .await
        .expect("box single share decrypt");
    assert_eq!(single.links.len(), 1);
    assert_eq!(
        single.links[0].url,
        "https://app.box.com/s/cccccccccccccccccccc/file/300001"
    );

    assert!(
        host.decrypt_links("https://app.box.com/s/missingmissing000000")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn mediafire_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["mediafire-folder"],
        &plugin_replay("decrypters/mediafire-folder/replay.json"),
    )
    .await;
    let folder = host
        .decrypt_links("https://www.mediafire.com/folder/abcd123456789")
        .await
        .expect("mediafire folder decrypt");
    assert_eq!(
        folder.package_name.as_deref(),
        Some("Sample MediaFire Folder")
    );
    assert_eq!(folder.links.len(), 3);
    assert_eq!(
        folder.links[0].url,
        "https://www.mediafire.com/file/qqqq11112222333/archive.zip"
    );
    assert_eq!(folder.links[0].filename.as_deref(), Some("archive.zip"));
    assert_eq!(folder.links[0].size_bytes, Some(1_048_576));
    assert_eq!(
        folder.links[1].url,
        "https://www.mediafire.com/file/rrrr44445555666/readme.txt"
    );
    assert_eq!(
        folder.links[2].url,
        "https://www.mediafire.com/folder/subf123456789"
    );

    assert!(
        host.decrypt_links("https://www.mediafire.com/folder/missing000000")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn furaffinity_resolve_and_offline() {
    let host = catalog_host(
        &["furaffinity"],
        &plugin_replay("hosters/furaffinity/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://www.furaffinity.net/view/1001")
        .await
        .expect("furaffinity check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("1700000000.sampleuser_art.jpg")
    );

    let resolved = host
        .resolve_download("https://www.furaffinity.net/view/1001")
        .await
        .expect("furaffinity resolve");
    assert_eq!(
        resolved.url,
        "https://d.furaffinity.net/art/sampleuser/1700000000.sampleuser_art.jpg"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("1700000000.sampleuser_art.jpg")
    );

    let offline = host
        .check_online("https://www.furaffinity.net/view/999999999")
        .await
        .expect("furaffinity offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn furaffinity_crawler_decrypt_and_offline() {
    let host = catalog_host(
        &["furaffinity-crawler"],
        &plugin_replay("decrypters/furaffinity-crawler/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.furaffinity.net/gallery/sampleartist")
        .await
        .expect("furaffinity gallery decrypt");
    assert_eq!(res.package_name.as_deref(), Some("sampleartist - gallery"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://www.furaffinity.net/view/1001");
    assert_eq!(res.links[0].filename.as_deref(), Some("First Sketch.jpg"));
    assert_eq!(res.links[1].url, "https://www.furaffinity.net/view/1002");

    assert!(
        host.decrypt_links("https://www.furaffinity.net/gallery/missingartist")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn gamebanana_decrypt_and_offline() {
    let host = catalog_host(
        &["gamebanana"],
        &plugin_replay("decrypters/gamebanana/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://gamebanana.com/mods/1001")
        .await
        .expect("gamebanana mod decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Mod"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(res.links[0].url, "https://gamebanana.com/dl/90001");
    assert_eq!(res.links[0].filename.as_deref(), Some("sample_mod_v1.zip"));
    assert_eq!(res.links[0].size_bytes, Some(123_456));
    assert_eq!(
        res.links[1].url,
        "https://mirror.example.invalid/sample_mod_v1.zip"
    );

    let redir = host
        .decrypt_links(
            "https://gamebanana.com/linkfilter?url=https%3A%2F%2Fexample.invalid%2Ffile.zip",
        )
        .await
        .expect("gamebanana linkfilter");
    assert_eq!(redir.links.len(), 1);
    assert_eq!(redir.links[0].url, "https://example.invalid/file.zip");

    assert!(
        host.decrypt_links("https://gamebanana.com/mods/999999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn topky_decrypt_and_offline() {
    let host = catalog_host(&["topky"], &plugin_replay("decrypters/topky/replay.json")).await;
    let res = host
        .decrypt_links("https://www.topky.sk/cl/10/100001/Sample-Article-Title")
        .await
        .expect("topky decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Article Title"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.instagram.com/p/SAMPLE1/?utm_source=ig_embed&utm_campaign=loading",
            "https://img.topky.sk/spuntik/big/100001.jpg",
            "https://cdn.example.invalid/video/100001.mp4",
            "https://img.topky.sk/audio/100001.mp3"
        ]
    );
    assert_eq!(
        res.links[3].filename.as_deref(),
        Some("100001_Sample Article Title.mp3")
    );

    assert!(
        host.decrypt_links("https://www.topky.sk/cl/10/999999/Missing-Article")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn elitebabes_decrypt_and_offline() {
    let host = catalog_host(
        &["elitebabes"],
        &plugin_replay("decrypters/elitebabes/replay.json"),
    )
    .await;
    let gal = host
        .decrypt_links("https://www.elitebabes.com/sample-model-gallery-1001/")
        .await
        .expect("elitebabes gallery");
    assert_eq!(
        gal.package_name.as_deref(),
        Some("sample model gallery 1001")
    );
    let urls: Vec<&str> = gal.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://cdn.example.invalid/content/1001/01_1800.jpg",
            "https://cdn.example.invalid/content/1001/02_1800.jpg"
        ]
    );

    let vid = host
        .decrypt_links("https://www.elitebabes.com/sample-video-clip-1002/")
        .await
        .expect("elitebabes video");
    assert_eq!(vid.links.len(), 1);
    assert_eq!(
        vid.links[0].url,
        "https://media.example.invalid/videos/sample.mp4?ri=2000k&rs=400k"
    );
    assert_eq!(
        vid.links[0].filename.as_deref(),
        Some("sample video clip 1002.mp4")
    );

    assert!(
        host.decrypt_links("https://www.elitebabes.com/missing-gallery-9999/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn filesfm_resolve_and_offline() {
    let host = catalog_host(&["filesfm"], &plugin_replay("hosters/filesfm/replay.json")).await;
    let online = host
        .check_online("https://files.fm/f/abc123def")
        .await
        .expect("filesfm check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(5_242_880));

    let resolved = host
        .resolve_download("https://files.fm/f/abc123def")
        .await
        .expect("filesfm resolve");
    assert_eq!(resolved.url, "https://files.fm/down.php?i=abc123def");
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));

    let offline = host
        .check_online("https://files.fm/f/missing001")
        .await
        .expect("filesfm offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn filesfm_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["filesfm-folder"],
        &plugin_replay("decrypters/filesfm-folder/replay.json"),
    )
    .await;
    let folder = host
        .decrypt_links("https://files.fm/u/fld12345")
        .await
        .expect("filesfm folder decrypt");
    assert_eq!(
        folder.package_name.as_deref(),
        Some("Sample Files.fm Folder")
    );
    assert_eq!(folder.links.len(), 2);
    assert_eq!(folder.links[0].url, "https://files.fm/f/abc123def");
    assert_eq!(folder.links[0].filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(folder.links[0].size_bytes, Some(5_242_880));
    assert_eq!(folder.links[1].url, "https://files.fm/f/ghi456jkl");

    assert!(
        host.decrypt_links("https://files.fm/u/missingfld")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn abdl_decrypt_and_offline() {
    let host = catalog_host(&["abdl"], &plugin_replay("decrypters/abdl/replay.json")).await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_ABDL_TS_TOKEN".to_owned())
        })
    }));

    let res = host
        .decrypt_links("https://abdl.st/video/sample-video-slug")
        .await
        .expect("abdl decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Video Title"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        ["https://files.example.invalid/file/abc123def456/sample-video.mp4"]
    );
    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "abdl");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAABgccoPrNI6Z55n_"
    ));

    assert!(
        host.decrypt_links("https://abdl.st/video/missing-video-slug")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn anonfilesnew_online_resolve_and_offline() {
    let host = catalog_host(
        &["anonfilesnew"],
        &plugin_replay("hosters/anonfilesnew/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://anonfilesnew.com/SampleFid01")
        .await
        .expect("anonfilesnew check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let resolved = host
        .resolve_download("https://anonfilesnew.com/SampleFid01")
        .await
        .expect("anonfilesnew resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/f/01234567-89ab-cdef-0123-456789abcdef/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let offline = host
        .check_online("https://anonfilesnew.com/MissingFid01")
        .await
        .expect("anonfilesnew offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn bestfile_online_resolve_and_offline() {
    let host = catalog_host(
        &["bestfile"],
        &plugin_replay("hosters/bestfile/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://bestfile.io/AbCdEf12/file")
        .await
        .expect("bestfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-release.zip"));
    assert_eq!(online.size_bytes, Some(2_621_440));

    let resolved = host
        .resolve_download("https://bestfile.io/en/AbCdEf12/file")
        .await
        .expect("bestfile resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/get/AbCdEf12/sample-release.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-release.zip"));

    let offline = host
        .check_online("https://bestfile.io/Missing01/file")
        .await
        .expect("bestfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn bigwarp_online_resolve_and_offline() {
    let host = catalog_host(&["bigwarp"], &plugin_replay("hosters/bigwarp/replay.json")).await;

    let online = host
        .check_online("https://bigwarp.pro/aaaaaaaaaaaa")
        .await
        .expect("bigwarp check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-clip.mp4"));
    assert_eq!(online.size_bytes, Some(7_759_462));

    let resolved = host
        .resolve_download("https://bigwarp.io/embed-aaaaaaaaaaaa.html")
        .await
        .expect("bigwarp resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/v/01/00000/aaaaaaaaaaaa_n/sample-clip.mp4?t=tok123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-clip.mp4"));

    let offline = host
        .check_online("https://bigwarp.pro/missing00001")
        .await
        .expect("bigwarp offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn datanodes_online_resolve_and_offline() {
    let host = catalog_host(
        &["datanodes"],
        &plugin_replay("hosters/datanodes/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://datanodes.to/aaaaaaaaaaaa")
        .await
        .expect("datanodes check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-bundle.7z"));
    assert_eq!(online.size_bytes, Some(15_728_640));

    let resolved = host
        .resolve_download("https://datanodes.to/aaaaaaaaaaaa")
        .await
        .expect("datanodes resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/d/aaaaaaaaaaaa/sample-bundle.7z"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-bundle.7z"));

    let offline = host
        .check_online("https://datanodes.to/missing00001")
        .await
        .expect("datanodes offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b00_xfs_domains_offline() {
    let host = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    for url in [
        "https://apkadmin.com/missing00001",
        "https://beatexs.com/missing00001",
        "https://cloubix.com/missing00001",
        "https://dailyuploads.cc/missing00001",
        "https://dsht.link/missing00001",
    ] {
        let offline = host.check_online(url).await.expect("xfs offline");
        assert_eq!(offline.state, OnlineState::Offline, "{url}");
    }
}

#[tokio::test]
async fn wallhaven_resolve_and_offline() {
    let host = catalog_host(
        &["wallhaven"],
        &plugin_replay("hosters/wallhaven/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://wallhaven.cc/w/7jmkj3")
        .await
        .expect("wallhaven check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("7jmkj3.png"));
    assert_eq!(online.size_bytes, Some(1_572_864));

    let resolved = host
        .resolve_download("https://wallhaven.cc/w/7jmkj3")
        .await
        .expect("wallhaven resolve");
    assert_eq!(
        resolved.url,
        "https://w.wallhaven.cc/full/7j/wallhaven-7jmkj3.png"
    );
    assert_eq!(resolved.filename.as_deref(), Some("7jmkj3.png"));

    let offline = host
        .check_online("https://wallhaven.cc/w/missing0")
        .await
        .expect("wallhaven offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn modthesims_resolve_and_offline() {
    let host = catalog_host(
        &["modthesims"],
        &plugin_replay("hosters/modthesims/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://modthesims.info/getfile.php?file=2336531&v=1")
        .await
        .expect("modthesims check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("MTS_Sample_2336531_mod.zip")
    );
    assert_eq!(online.size_bytes, Some(409_600));

    let resolved = host
        .resolve_download("https://modthesims.info/getfile.php?file=2336531&v=1")
        .await
        .expect("modthesims resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/files/MTS_Sample_2336531_mod.zip?v=1"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("MTS_Sample_2336531_mod.zip")
    );

    let offline = host
        .check_online("https://modthesims.info/getfile.php?file=9999999")
        .await
        .expect("modthesims offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn pasted_decrypt_and_offline() {
    let host = catalog_host(&["pasted"], &plugin_replay("decrypters/pasted/replay.json")).await;
    let res = host
        .decrypt_links("https://controlc.com/abc12345")
        .await
        .expect("pasted decrypt");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://host1.example.invalid/file/111",
            "https://host2.example.invalid/file/222"
        ]
    );

    assert!(
        host.decrypt_links("https://controlc.com/missing00")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn jpgchurch_resolve_and_offline() {
    let host = catalog_host(
        &["jpgchurch"],
        &plugin_replay("hosters/jpgchurch/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://jpg6.su/img/01.abcXYZ1")
        .await
        .expect("jpgchurch check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample.jpg"));
    assert_eq!(online.size_bytes, Some(345_678));

    let resolved = host
        .resolve_download("https://goonbox.cr/img/abcXYZ1")
        .await
        .expect("jpgchurch resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/images/sample.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample.jpg"));

    let offline = host
        .check_online("https://goonbox.cr/img/missing1")
        .await
        .expect("jpgchurch offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sextvx_resolve_and_offline() {
    let host = catalog_host(&["sextvx"], &plugin_replay("hosters/sextvx/replay.json")).await;
    let online = host
        .check_online("https://www.sextvx.com/en/video/700001/sample-video")
        .await
        .expect("sextvx check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Video Title.mp4"));

    let resolved = host
        .resolve_download("https://www.sextvx.com/en/video/700001/sample-video")
        .await
        .expect("sextvx resolve");
    assert_eq!(
        resolved.url,
        "https://str1.example.invalid/k/abc/700001_720p.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video Title.mp4"));

    let offline = host
        .check_online("https://www.sextvx.com/en/video/999999/missing-video")
        .await
        .expect("sextvx offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn turboimagehost_decrypt_and_offline() {
    let host = catalog_host(
        &["turboimagehost"],
        &plugin_replay("decrypters/turboimagehost/replay.json"),
    )
    .await;
    let single = host
        .decrypt_links("https://www.turboimagehost.com/p/10001/sample.jpg.html")
        .await
        .expect("turboimagehost single");
    assert_eq!(single.links.len(), 1);
    assert_eq!(
        single.links[0].url,
        "https://s1d1.turboimg.net/sp/aaaa1111bbbb2222/sample.jpg"
    );
    assert_eq!(single.links[0].filename.as_deref(), Some("sample.jpg"));
    assert_eq!(single.links[0].size_bytes, Some(2_621_440));

    let album = host
        .decrypt_links("https://www.turboimagehost.com/album/20001/sample-album/")
        .await
        .expect("turboimagehost album");
    assert_eq!(album.package_name.as_deref(), Some("Sample Album"));
    let urls: Vec<&str> = album.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.turboimagehost.com/p/10001/sample.jpg.html",
            "https://www.turboimagehost.com/p/10002/second.png.html"
        ]
    );

    assert!(
        host.decrypt_links("https://www.turboimagehost.com/p/99999/missing.jpg.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn getcomics_decrypt_and_offline() {
    let host = catalog_host(
        &["getcomics"],
        &plugin_replay("decrypters/getcomics/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://getcomics.org/other-comics/sample-issue-1/")
        .await
        .expect("getcomics decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Issue #1"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://cdn.example.invalid/comics/sample_issue_1.cbz",
            "https://mega.example.invalid/file/ABC123"
        ]
    );

    assert!(
        host.decrypt_links("https://getcomics.org/other-comics/missing-issue/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn jizzbunker_resolve_and_offline() {
    let host = catalog_host(
        &["jizzbunker"],
        &plugin_replay("hosters/jizzbunker/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://jizzbunker.com/600001/sample-video-clip.html")
        .await
        .expect("jizzbunker check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample video clip.mp4"));
    assert_eq!(online.size_bytes, Some(8_388_608));

    let resolved = host
        .resolve_download("https://jizzbunker.com/600001/sample-video-clip.html")
        .await
        .expect("jizzbunker resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/v/abc/600001.480.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample video clip.mp4"));

    let offline = host
        .check_online("https://jizzbunker.com/999999/missing-video.html")
        .await
        .expect("jizzbunker offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn dirtyship_resolve_and_offline() {
    let host = catalog_host(
        &["dirtyship"],
        &plugin_replay("hosters/dirtyship/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://dirtyship.com/sample-video-slug/")
        .await
        .expect("dirtyship check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample video slug.mp4"));
    assert_eq!(online.size_bytes, Some(12_582_912));

    let resolved = host
        .resolve_download("https://dirtyship.com/sample-video-slug/")
        .await
        .expect("dirtyship resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dirtyship/sample.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample video slug.mp4"));

    let offline = host
        .check_online("https://dirtyship.com/missing-video-slug/")
        .await
        .expect("dirtyship offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn sexhd_decrypt_and_offline() {
    let host = catalog_host(&["sexhd"], &plugin_replay("decrypters/sexhd/replay.json")).await;
    let res = host
        .decrypt_links("https://sexhd.pics/gallery/studio/model-name/sample-gallery/")
        .await
        .expect("sexhd decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Studio Gallery"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://cdn.example.invalid/pics/studio/model-name/sample-gallery/01.jpg",
            "https://cdn.example.invalid/pics/studio/model-name/sample-gallery/02.jpg"
        ]
    );

    assert!(
        host.decrypt_links("https://sexhd.pics/gallery/studio/model-name/missing-gallery/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn easyupload_us_online_resolve_and_offline() {
    let host = catalog_host(
        &["easyupload-us"],
        &plugin_replay("hosters/easyupload-us/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://easyupload.us/SampleFid001/file")
        .await
        .expect("easyupload-us check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-upload.tar.gz"));
    assert_eq!(online.size_bytes, Some(3_145_728));

    let resolved = host
        .resolve_download("https://easyupload.us/SampleFid001/preview")
        .await
        .expect("easyupload-us resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/dl/SampleFid001/sample-upload.tar.gz"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-upload.tar.gz"));

    let offline = host
        .check_online("https://easyupload.us/MissingFid01/file")
        .await
        .expect("easyupload-us offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn flyfile_online_resolve_and_offline() {
    let host = catalog_host(&["flyfile"], &plugin_replay("hosters/flyfile/replay.json")).await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_FLYFILE_TS".to_owned())
        })
    }));

    let online = host
        .check_online("https://flyfile.app/v/AbCdEf1234")
        .await
        .expect("flyfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-video.mp4"));
    assert_eq!(online.size_bytes, Some(5_242_880));

    let resolved = host
        .resolve_download("https://flyfile.app/v/AbCdEf1234")
        .await
        .expect("flyfile resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/download/dlTok999"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-video.mp4"));
    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "flyfile");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAADQoQ3fUclo7VmxF"
    ));

    let offline = host
        .check_online("https://flyfile.app/v/Missing000")
        .await
        .expect("flyfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn freedl_online_resolve_and_offline() {
    let host = catalog_host(&["freedl"], &plugin_replay("hosters/freedl/replay.json")).await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_FRDL_RC".to_owned())
        })
    }));

    let resolved = host
        .resolve_download("https://freedl.ink/aaaaaaaaaaaa")
        .await
        .expect("freedl resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/d/aaaaaaaaaaaa/sample-pack.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));
    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("recaptcha solved");
    assert_eq!(captured.0, "freedl");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "recaptcha" && site_key == "6LcSampleFrdlKey01"
    ));

    let offline = host
        .check_online("https://frdl.my/missing00001")
        .await
        .expect("freedl offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b01_xfs_and_yetishare_offline() {
    let xfs = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    for url in [
        "https://dupload.net/missing00001",
        "https://fileaxa.com/missing00001",
        "https://hd-vk.com/missing00001",
        "https://hxfile.co/missing00001",
    ] {
        let offline = xfs.check_online(url).await.expect("xfs offline");
        assert_eq!(offline.state, OnlineState::Offline, "{url}");
    }

    let ys = catalog_host(
        &["yetishare", "yetishare-folder"],
        &plugin_replay("hosters/yetishare/replay.json"),
    )
    .await;
    let offline = ys
        .check_online("https://iceyfile.com/MISSING1")
        .await
        .expect("iceyfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn keepshield_decrypt_and_offline() {
    let host = catalog_host(
        &["keepshield"],
        &plugin_replay("decrypters/keepshield/replay.json"),
    )
    .await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_KS_TS".to_owned())
        })
    }));

    let res = host
        .decrypt_links("https://keepshield.org/safe/abcdef12")
        .await
        .expect("keepshield decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Folder"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://files.example.invalid/f/111111111111",
            "https://files.example.invalid/f/222222222222"
        ]
    );
    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "keepshield");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAABkeepshieldKey"
    ));

    assert!(
        host.decrypt_links("https://keepshield.org/katf/deadbeef")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn kenfiles_xfs_offline() {
    let xfs = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;
    let offline = xfs
        .check_online("https://kenfiles.com/missing00001")
        .await
        .expect("kenfiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn kvs_family_resolve_and_offline() {
    let host = catalog_host(&["kvs"], &plugin_replay("hosters/kvs/replay.json")).await;

    let faapy = host
        .resolve_download("https://faapy.com/videos/44877/sample-clip/")
        .await
        .expect("faapy resolve");
    assert_eq!(
        faapy.url,
        "https://faapy.com/get_file/1/1111/44000/44877/44877_720p.mp4/"
    );
    assert_eq!(faapy.filename.as_deref(), Some("Sample Faapy Clip.mp4"));

    let fpv = host
        .resolve_download("https://www.freepornvideos.xxx/videos/93747172/sample-clip/")
        .await
        .expect("freepornvideos resolve");
    assert_eq!(
        fpv.url,
        "https://www.freepornvideos.xxx/get_file/1/bbb/93747172_720m.mp4/"
    );
    assert_eq!(fpv.filename.as_deref(), Some("Sample FPV Clip.mp4"));

    let xg = host
        .resolve_download("https://xgroovy.com/videos/731722/sample-clip/")
        .await
        .expect("xgroovy resolve");
    assert_eq!(
        xg.url,
        "https://xgroovy.com/get_file/1/bbb/731722_1080p.mp4/"
    );
    assert_eq!(xg.filename.as_deref(), Some("Sample XGroovy Clip.mp4"));

    for url in [
        "https://www.katestube.com/videos/999999999/missing/",
        "https://x-video.tube/video/999999999/missing/",
        "https://www.xmegadrive.com/videos/missing-slug-999999/",
    ] {
        let offline = host.check_online(url).await.expect("kvs offline");
        assert_eq!(offline.state, OnlineState::Offline, "{url}");
    }
}

#[tokio::test]
async fn hdporn92_decrypt_and_offline() {
    let host = catalog_host(
        &["hdporn92"],
        &plugin_replay("decrypters/hdporn92/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://hdporn92.com/sample-video-post/")
        .await
        .expect("hdporn92 decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample HDPorn92 Video"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://mirror.example.invalid/f/abc123",
            "https://embed.example.invalid/embed/abc123"
        ]
    );

    assert!(
        host.decrypt_links("https://hdporn92.com/missing-post/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn ilikecomix_decrypt_and_offline() {
    let host = catalog_host(
        &["ilikecomix"],
        &plugin_replay("decrypters/ilikecomix/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://ilikecomix.com/3d-cgi-comics/sample-comic/")
        .await
        .expect("ilikecomix decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Comic"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://ilikecomix.com/comic/2026/01/page01.webp",
            "https://ilikecomix.com/comic/2026/01/page02.webp"
        ]
    );

    assert!(
        host.decrypt_links("https://ilikecomix.com/3d-cgi-comics/missing-comic/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn gedecomix_decrypt_and_offline() {
    let host = catalog_host(
        &["gedecomix"],
        &plugin_replay("decrypters/gedecomix/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://gedecomix.com/porncomic/sample-series/1-chapter-one/")
        .await
        .expect("gedecomix decrypt");
    assert_eq!(
        res.package_name.as_deref(),
        Some("Sample Series - Chapter 1")
    );
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://gedecomix.com/static/WP-manga/data/abc/01.jpg",
            "https://gedecomix.com/static/WP-manga/data/abc/02.jpg"
        ]
    );

    assert!(
        host.decrypt_links("https://gedecomix.com/porncomic/missing-series/1-missing/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn androidfilehost_resolve_and_offline() {
    let host = catalog_host(
        &["androidfilehost"],
        &plugin_replay("hosters/androidfilehost/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://androidfilehost.com/?fid=1100223344")
        .await
        .expect("androidfilehost check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-rom-1.0.zip"));
    assert_eq!(online.size_bytes, Some(104_857_600));

    let resolved = host
        .resolve_download("https://androidfilehost.com/?fid=1100223344")
        .await
        .expect("androidfilehost resolve");
    assert_eq!(
        resolved.url,
        "https://dl1.example.invalid/dl/abc/sample-rom-1.0.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-rom-1.0.zip"));

    let offline = host
        .check_online("https://androidfilehost.com/?fid=9999999999")
        .await
        .expect("androidfilehost offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn vexfile_captcha_resolve_and_offline() {
    let host = catalog_host(&["vexfile"], &plugin_replay("hosters/vexfile/replay.json")).await;
    accept_captchas(&host);

    let online = host
        .check_online("https://vexfile.com/download/SAMPLE01")
        .await
        .expect("vexfile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://vexfile.com/download/SAMPLE01")
        .await
        .expect("vexfile resolve");
    assert_eq!(
        resolved.url,
        "https://vexfile.com/dl/token999/sample-pack.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-pack.zip"));

    let offline = host
        .check_online("https://vexfile.com/download/MISSING1")
        .await
        .expect("vexfile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn mods_to_captcha_resolve_and_offline() {
    let host = catalog_host(&["mods-to"], &plugin_replay("hosters/mods-to/replay.json")).await;
    accept_captchas(&host);

    let online = host
        .check_online("https://mods.to/SAMPLEMOD01")
        .await
        .expect("mods-to check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("cool-mod-v2.zip"));
    assert_eq!(online.size_bytes, Some(8_388_608));

    let resolved = host
        .resolve_download("https://mods.to/SAMPLEMOD01")
        .await
        .expect("mods-to resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/mods/cool-mod-v2.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("cool-mod-v2.zip"));

    let offline = host
        .check_online("https://mods.to/MISSINGMOD0")
        .await
        .expect("mods-to offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ufile_captcha_resolve_and_offline() {
    let host = catalog_host(&["ufile"], &plugin_replay("hosters/ufile/replay.json")).await;
    accept_captchas(&host);

    let online = host
        .check_online("https://ufile.io/sample01")
        .await
        .expect("ufile check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-upload.zip"));
    assert_eq!(online.size_bytes, Some(16_777_216));

    let resolved = host
        .resolve_download("https://ufile.io/sample01")
        .await
        .expect("ufile resolve");
    assert_eq!(
        resolved.url,
        "https://down.example.invalid/dl/sample01/sample-upload.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-upload.zip"));

    let offline = host
        .check_online("https://ufile.io/missing01")
        .await
        .expect("ufile offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn subsource_resolve_and_offline() {
    let host = catalog_host(
        &["subsource"],
        &plugin_replay("hosters/subsource/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://subsource.net/subtitle/sample-movie-2024/english/123456")
        .await
        .expect("subsource check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("sample-movie-2024_english_123456.zip")
    );
    assert_eq!(online.size_bytes, Some(24_576));

    let resolved = host
        .resolve_download("https://subsource.net/subtitle/sample-movie-2024/english/123456")
        .await
        .expect("subsource resolve");
    assert_eq!(
        resolved.url,
        "https://api.subsource.net/v1/subtitle/download/tok_sub_001"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("sample-movie-2024_english_123456.zip")
    );

    let offline = host
        .check_online("https://subsource.net/subtitle/missing-movie/english/999999")
        .await
        .expect("subsource offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn subsource_crawler_decrypt_and_offline() {
    let host = catalog_host(
        &["subsource-crawler"],
        &plugin_replay("decrypters/subsource-crawler/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://subsource.net/subtitles/sample-movie-2024")
        .await
        .expect("subsource crawler decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Movie (2024)"));
    assert_eq!(res.links.len(), 2);
    assert_eq!(
        res.links[0].url,
        "https://subsource.net/subtitle/sample-movie-2024/english/123456"
    );
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("sample-movie-2024_english_123456.zip")
    );
    assert_eq!(
        res.links[1].url,
        "https://subsource.net/subtitle/sample-movie-2024/spanish/123457"
    );

    assert!(
        host.decrypt_links("https://subsource.net/subtitles/missing-movie")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn recordbate_resolve_and_offline() {
    let host = catalog_host(
        &["recordbate"],
        &plugin_replay("hosters/recordbate/replay.json"),
    )
    .await;
    let check = host
        .check_online("https://recordbate.com/videos/sample_model_001")
        .await
        .expect("recordbate check_online");
    assert_eq!(check.state, OnlineState::Unknown);
    assert_eq!(check.filename.as_deref(), Some("sample_model_001.mp4"));

    let resolved = host
        .resolve_download("https://recordbate.com/videos/sample_model_001")
        .await
        .expect("recordbate resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/6/sample_model_001.mp4?md5=abc&expires=1900000000"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample_model_001.mp4"));

    assert!(
        host.resolve_download("https://recordbate.com/videos/missing_model_999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn rmz_decrypt_and_offline() {
    let host = catalog_host(&["rmz"], &plugin_replay("decrypters/rmz/replay.json")).await;
    let res = host
        .decrypt_links("https://rmz.cr/release/sample-movie-2024-1080p")
        .await
        .expect("rmz decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Movie 2024 1080p"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://host1.example.invalid/view/AAA111",
            "https://host2.example.invalid/BBB222",
            "https://rmz.cr/data/images/movies/2024/sample.jpg"
        ]
    );

    assert!(
        host.decrypt_links("https://rmz.cr/release/missing-release")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w13_b03_kvs_resolve_and_offline() {
    let host = catalog_host(&["kvs"], &plugin_replay("hosters/kvs/replay.json")).await;

    let xoz = host
        .resolve_download("https://www.xozilla.com/videos/658432/sample-clip/")
        .await
        .expect("xozilla resolve");
    assert_eq!(
        xoz.url,
        "https://www.xozilla.com/get_file/8/0000/658000/658432/658432.mp4/"
    );
    assert_eq!(xoz.filename.as_deref(), Some("Sample Xozilla Clip.mp4"));

    let xxb = host
        .resolve_download("https://www.xxbrits.com/videos/29184/sample-clip/")
        .await
        .expect("xxbrits resolve");
    assert_eq!(
        xxb.url,
        "https://www.xxbrits.com/get_file/1/0000/29000/29184/29184.mp4/"
    );
    assert_eq!(xxb.filename.as_deref(), Some("Sample XXBrits Clip.mp4"));

    let alot = host
        .resolve_download("https://www.alotporn.com/video/652303/sample-clip/")
        .await
        .expect("alotporn resolve");
    assert_eq!(
        alot.url,
        "https://www.alotporn.com/get_file/6/0000/652303.mp4/"
    );
    assert_eq!(alot.filename.as_deref(), Some("Sample AlotPorn Clip.mp4"));

    let perv = host
        .resolve_download("https://www.pervclips.com/tube/videos/sample-pervclips-clip/")
        .await
        .expect("pervclips resolve");
    assert_eq!(
        perv.url,
        "https://www.pervclips.com/tube/get_file/7/0000/1064410.mp4/"
    );
    assert_eq!(perv.filename.as_deref(), Some("Sample PervClips Clip.mp4"));

    let offline = host
        .check_online("https://www.pervclips.com/tube/videos/missing-pervclips-clip/")
        .await
        .expect("pervclips offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b03_xfs_domains_offline() {
    let xfs = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    for url in [
        "https://mega4upload.com/missing00001",
        "https://megadb.net/missing00001",
        "https://miravid.club/missing00001",
        "https://mwdy.cc/missing00001",
        "https://okprime.site/missing00001",
    ] {
        let offline = xfs.check_online(url).await.expect("xfs offline");
        assert_eq!(offline.state, OnlineState::Offline, "{url}");
    }
}

#[tokio::test]
async fn pixiv_sketch_decrypt_and_offline() {
    let host = catalog_host(
        &["pixiv-sketch"],
        &plugin_replay("decrypters/pixiv-sketch/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://sketch.pixiv.net/@sampleuser")
        .await
        .expect("pixiv-sketch decrypt");
    assert_eq!(res.package_name.as_deref(), Some("@sampleuser"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://img.example.invalid/sketch/101_201.png",
            "https://img.example.invalid/sketch/100_200.jpg"
        ]
    );
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("2026-01-15_@sampleuser_101_201.png")
    );
    assert_eq!(
        res.links[1].filename.as_deref(),
        Some("2026-01-14_@sampleuser_100_200.jpg")
    );

    assert!(
        host.decrypt_links("https://sketch.pixiv.net/@missinguser")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn ponyfm_decrypt_and_offline() {
    let host = catalog_host(&["ponyfm"], &plugin_replay("decrypters/ponyfm/replay.json")).await;

    let track = host
        .decrypt_links("https://pony.fm/tracks/1-sample-pony-song")
        .await
        .expect("ponyfm track");
    assert_eq!(track.package_name.as_deref(), Some("Sample Pony Song"));
    assert_eq!(track.links.len(), 2);
    assert_eq!(
        track.links[0].url,
        "https://cdn.example.invalid/t1/stream.mp3"
    );
    assert_eq!(
        track.links[0].filename.as_deref(),
        Some("Sample Pony Song.mp3")
    );
    assert_eq!(
        track.links[1].url,
        "https://cdn.example.invalid/t1/cover.png"
    );
    assert_eq!(
        track.links[1].filename.as_deref(),
        Some("Sample Pony Song_cover.png")
    );

    let album = host
        .decrypt_links("https://pony.fm/albums/10-sample-pony-album")
        .await
        .expect("ponyfm album");
    assert_eq!(album.package_name.as_deref(), Some("Sample Pony Album"));
    assert_eq!(album.links.len(), 3);

    assert!(
        host.decrypt_links("https://pony.fm/tracks/999999-missing")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn pornktube_online_resolve_and_offline() {
    let host = catalog_host(
        &["pornktube"],
        &plugin_replay("hosters/pornktube/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.pornktube.com/view/21097/")
        .await
        .expect("pornktube check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample KTube Video.mp4"));

    let resolved = host
        .resolve_download("https://pornktube.com/vid/21097/sample-slug/")
        .await
        .expect("pornktube resolve");
    assert_eq!(
        resolved.url,
        "https://d2.vstor.top/whpvid/1796130794/key1080/21000/21097/21097_1080p.mp4"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample KTube Video.mp4"));

    let offline = host
        .check_online("https://www.pornktube.com/view/999999999/")
        .await
        .expect("pornktube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b04_kvs_resolve() {
    let host = catalog_host(&["kvs"], &plugin_replay("hosters/kvs/replay.json")).await;

    let p00 = host
        .resolve_download("https://www.porn00.org/video/sample-porn00-clip/")
        .await
        .expect("porn00 resolve");
    assert_eq!(p00.url, "https://www.porn00.org/get_file/3/0000/12345.mp4/");
    assert_eq!(p00.filename.as_deref(), Some("Sample Porn00 Clip.mp4"));

    let pal = host
        .resolve_download("https://www.pornalin.com/video/sample-pornalin-clip/")
        .await
        .expect("pornalin resolve");
    assert_eq!(
        pal.url,
        "https://www.pornalin.com/get_file/1/0000/54321.mp4/"
    );
    assert_eq!(pal.filename.as_deref(), Some("Sample Pornalin Clip.mp4"));
}

#[tokio::test]
async fn w13_b04_xfs_and_yetishare_offline() {
    let xfs = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;
    for url in [
        "https://rarlink.com/missing00001",
        "https://streamruby.com/missing00001",
    ] {
        let offline = xfs.check_online(url).await.expect("xfs offline");
        assert_eq!(offline.state, OnlineState::Offline, "{url}");
    }

    let ys = catalog_host(
        &["yetishare", "yetishare-folder"],
        &plugin_replay("hosters/yetishare/replay.json"),
    )
    .await;
    for url in [
        "https://shareplace.org/MISSING1",
        "https://sharing.wtf/MISSING1",
    ] {
        let offline = ys.check_online(url).await.expect("yetishare offline");
        assert_eq!(offline.state, OnlineState::Offline, "{url}");
    }
}

#[tokio::test]
async fn icedrive_check_resolve_and_offline() {
    let host = catalog_host(
        &["icedrive"],
        &plugin_replay("hosters/icedrive/replay.json"),
    )
    .await;
    let check = host
        .check_online("https://icedrive.net/file/12345678")
        .await
        .expect("icedrive check_online");
    assert_eq!(check.state, OnlineState::Online);
    assert_eq!(check.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(check.size_bytes, Some(5_242_880));

    let dl = host
        .resolve_download("https://icedrive.net/file/12345678")
        .await
        .expect("icedrive resolve_download");
    assert_eq!(
        dl.url,
        "https://cdn.example.invalid/icedrive/sample-archive.zip"
    );

    let legacy_dl = host
        .resolve_download("https://icedrive.net/0/SAMPLELEGACY01")
        .await
        .expect("icedrive legacy resolve");
    assert_eq!(
        legacy_dl.url,
        "https://cdn.example.invalid/icedrive/sample-archive.zip"
    );

    let offline = host
        .check_online("https://icedrive.net/file/99999999")
        .await
        .expect("icedrive offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn icedrive_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["icedrive-folder"],
        &plugin_replay("decrypters/icedrive-folder/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://icedrive.net/s/SAMPLEFOLDER01")
        .await
        .expect("icedrive-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Share"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://icedrive.net/file/101",
            "https://icedrive.net/file/202"
        ]
    );

    assert!(
        host.decrypt_links("https://icedrive.net/s/MISSINGFOLDER")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn scnlog_decrypt_and_offline() {
    let host = catalog_host(&["scnlog"], &plugin_replay("decrypters/scnlog/replay.json")).await;
    let res = host
        .decrypt_links("https://scnlog.eu/movies/sample-release-2025-1080p/")
        .await
        .expect("scnlog decrypt");
    assert_eq!(
        res.package_name.as_deref(),
        Some("Sample.Release.2025.1080p.WEB-GROUP")
    );
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://host1.example.invalid/file/AAA111",
            "https://host2.example.invalid/file/BBB222"
        ]
    );

    assert!(
        host.decrypt_links("https://scnlog.me/movies/missing-release-404/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn scene_rls_nfo_decrypt_and_offline() {
    let host = catalog_host(
        &["scene-rls-nfo"],
        &plugin_replay("decrypters/scene-rls-nfo/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://nfo.scene-rls.net/view/83028647")
        .await
        .expect("scene-rls-nfo decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample.Movie.2026.1080p"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://host1.example.invalid/view/AAA/sample.mp4",
            "https://host1.example.invalid/view/BBB/sample.srt"
        ]
    );

    assert!(
        host.decrypt_links("https://nfo.scene-rls.net/view/99999999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn krakenfiles_check_resolve_and_offline() {
    let host = catalog_host(
        &["krakenfiles"],
        &plugin_replay("hosters/krakenfiles/replay.json"),
    )
    .await;
    accept_captchas(&host);

    let check = host
        .check_online("https://krakenfiles.com/view/ab12cd34ef/file.html")
        .await
        .expect("krakenfiles check_online");
    assert_eq!(check.state, OnlineState::Online);
    assert_eq!(check.filename.as_deref(), Some("sample-mix.mp3"));
    assert_eq!(check.size_bytes, Some(13_107_200));

    let dl = host
        .resolve_download("https://krakenfiles.com/view/ab12cd34ef/file.html")
        .await
        .expect("krakenfiles resolve_download");
    assert_eq!(
        dl.url,
        "https://s1.example.invalid/download/ab12cd34ef/sample-mix.mp3"
    );

    let offline = host
        .check_online("https://krakenfiles.com/view/missing00/file.html")
        .await
        .expect("krakenfiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn krakenfiles_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["krakenfiles-folder"],
        &plugin_replay("decrypters/krakenfiles-folder/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://krakenfiles.com/profiles/sampleuser")
        .await
        .expect("krakenfiles-folder decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Releases"));
    let mut urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    urls.sort_unstable();
    assert_eq!(
        urls,
        [
            "https://krakenfiles.com/view/file0001/file.html",
            "https://krakenfiles.com/view/file0002/file.html",
            "https://krakenfiles.com/view/file0003/file.html"
        ]
    );

    assert!(
        host.decrypt_links("https://krakenfiles.com/profiles/missinguser")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn generic_base64_decrypt_and_invalid() {
    let host = catalog_host(
        &["generic-base64"],
        &plugin_replay("decrypters/generic-base64/replay.json"),
    )
    .await;
    let single = host
        .decrypt_links(
            "https://hovatek.com/redirectcode.php?link=aHR0cHM6Ly9ob3N0MS5leGFtcGxlLmludmFsaWQvZmlsZS9zYW1wbGUuemlw",
        )
        .await
        .expect("hovatek single decode");
    assert_eq!(
        single
            .links
            .iter()
            .map(|l| l.url.as_str())
            .collect::<Vec<_>>(),
        ["https://host1.example.invalid/file/sample.zip"]
    );

    let nested = host
        .decrypt_links(
            "https://hovatek.com/redirectcode.php?link=YUhSMGNITTZMeTlvYjNOME1TNWxlR0Z0Y0d4bExtbHVkbUZzYVdRdlptbHNaUzl6WVcxd2JHVXVlbWx3",
        )
        .await
        .expect("hovatek double decode");
    assert_eq!(
        nested
            .links
            .iter()
            .map(|l| l.url.as_str())
            .collect::<Vec<_>>(),
        ["https://host1.example.invalid/file/sample.zip"]
    );

    assert!(
        host.decrypt_links("https://hovatek.com/redirectcode.php?link=bm90LWEtdXJs")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn porn3dx_decrypt_and_offline() {
    let host = catalog_host(
        &["porn3dx"],
        &plugin_replay("decrypters/porn3dx/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://porn3dx.com/post/123456/sample-render-post")
        .await
        .expect("porn3dx decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Render Post"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        ["https://media.example.invalid/media/uuid-0001/original.jpg"]
    );

    assert!(
        host.decrypt_links("https://porn3dx.com/post/999999/missing-post")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn upstore_check_resolve_and_offline() {
    let host = catalog_host(&["upstore"], &plugin_replay("hosters/upstore/replay.json")).await;
    accept_captchas(&host);

    let check = host
        .check_online("https://upstore.net/UpSample01")
        .await
        .expect("upstore check_online");
    assert_eq!(check.state, OnlineState::Online);
    assert_eq!(check.filename.as_deref(), Some("sample-pack.zip"));
    assert_eq!(check.size_bytes, Some(25_165_824));

    let dl = host
        .resolve_download("https://upsto.re/UpSample01")
        .await
        .expect("upstore resolve_download");
    assert_eq!(
        dl.url,
        "https://d12.example.invalid/l/UpSample01/sample-pack.zip"
    );

    let offline = host
        .check_online("https://upstore.net/Missing001")
        .await
        .expect("upstore offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn lhtranslation_decrypt_and_offline() {
    let host = catalog_host(
        &["lhtranslation"],
        &plugin_replay("decrypters/lhtranslation/replay.json"),
    )
    .await;
    let chapter = host
        .decrypt_links("https://lhtranslation.net/manga/sample-series/chapter-12/")
        .await
        .expect("lhtranslation chapter decrypt");
    assert_eq!(
        chapter.package_name.as_deref(),
        Some("Sample Series - Chapter 12")
    );
    let img_urls: Vec<&str> = chapter.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        img_urls,
        [
            "https://cdn.example.invalid/manga/sample/ch12/001.jpg",
            "https://cdn.example.invalid/manga/sample/ch12/002.jpg"
        ]
    );

    let manga = host
        .decrypt_links("https://lhtranslation.net/manga/sample-series/")
        .await
        .expect("lhtranslation manga decrypt");
    assert_eq!(manga.package_name.as_deref(), Some("Sample Series"));
    let ch_urls: Vec<&str> = manga.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        ch_urls,
        [
            "https://lhtranslation.net/manga/sample-series/chapter-12/",
            "https://lhtranslation.net/manga/sample-series/chapter-11/"
        ]
    );

    assert!(
        host.decrypt_links("https://lhtranslation.net/manga/missing-series/chapter-1/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w13_b05_xfs_offline() {
    let xfs = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;
    for url in [
        "https://10gb.vn/missing00001",
        "https://thefileslocker.com/missing00001",
        "https://turbovid.me/missing00001",
        "https://ubiqfile.com/missing00001",
        "https://upload-4ever.com/missing00001",
        "https://uploadrar.net/missing00001",
        "https://uploady.to/missing00001",
    ] {
        let offline = xfs.check_online(url).await.expect("xfs offline");
        assert_eq!(offline.state, OnlineState::Offline, "{url}");
    }
}

#[tokio::test]
async fn perverzija_decrypt_and_offline() {
    let host = catalog_host(
        &["perverzija"],
        &plugin_replay("decrypters/perverzija/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links("https://tube.perverzija.com/sample-scene-title/")
        .await
        .expect("perverzija decrypt");
    assert_eq!(
        res.package_name.as_deref(),
        Some("Sample Studio - Sample Performer - Episode 1")
    );
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        ["https://perv.xtremestream.xyz/player/index.php?data=0123456789abcdef0123456789abcdef"]
    );

    let pt = host
        .decrypt_links("https://pervtube.net/sample-pervtube-scene/")
        .await
        .expect("pervtube decrypt");
    assert_eq!(pt.package_name.as_deref(), Some("Sample PervTube Scene"));
    let pt_urls: Vec<&str> = pt.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        pt_urls,
        ["https://pervl2.xtremestream.xyz/player/index.php?data=fedcba9876543210fedcba9876543210"]
    );

    assert!(
        host.decrypt_links("https://tube.perverzija.com/missing-scene/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn uploadcafe_online_resolve_and_offline() {
    let host = catalog_host(
        &["uploadcafe"],
        &plugin_replay("hosters/uploadcafe/replay.json"),
    )
    .await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_UC_TS".to_owned())
        })
    }));

    let online = host
        .check_online("https://uploadcafe.com/samplefile01")
        .await
        .expect("uploadcafe check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(25_690_112));

    let resolved = host
        .resolve_download("https://uploadcafe.com/samplefile01")
        .await
        .expect("uploadcafe resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.uploadcafe.com/dl/sample-archive.zip?token=signed123"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));
    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "uploadcafe");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAABuploadcafeKey"
    ));

    let offline = host
        .check_online("https://uploadcafe.com/missing001")
        .await
        .expect("uploadcafe offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn uploadg_online_resolve_and_offline() {
    let host = catalog_host(&["uploadg"], &plugin_replay("hosters/uploadg/replay.json")).await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_UG_TS".to_owned())
        })
    }));

    let online = host
        .check_online("https://uploadg.com/drive/s/sampleLink01234567890123456789")
        .await
        .expect("uploadg check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-bundle.zip"));
    assert_eq!(online.size_bytes, Some(5_242_880));

    let resolved = host
        .resolve_download("https://uploadg.com/drive/s/sampleLink01234567890123456789")
        .await
        .expect("uploadg resolve");
    assert_eq!(
        resolved.url,
        "https://uploadg.com/api/v1/file-entries/download/hashSample99?shareable_link=42001&password=null"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-bundle.zip"));
    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "uploadg");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAACnsgYB1vR5jbvjN"
    ));

    let offline = host
        .check_online("https://uploadg.com/drive/s/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
        .await
        .expect("uploadg offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_c00_upskirttv_resolve_and_offline() {
    let host = catalog_host(
        &["upskirttv"],
        &plugin_replay("hosters/upskirttv/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://upskirt.tv/play/1086222/sample-upskirt-clip")
        .await
        .expect("upskirttv check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample upskirt clip.mp4"));

    let resolved = host
        .resolve_download("https://upskirt.tv/play/1086222/sample-upskirt-clip")
        .await
        .expect("upskirttv resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/mp4/1086222_720p.mp4?ri=38500000&rs=2502500"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("sample upskirt clip.mp4")
    );

    let offline = host
        .check_online("https://upskirt.tv/play/999999999")
        .await
        .expect("upskirttv offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_c00_mangadex_decrypt() {
    let host = catalog_host(
        &["mangadex"],
        &plugin_replay("decrypters/mangadex/replay.json"),
    )
    .await;

    let ch = host
        .decrypt_links("https://mangadex.org/chapter/202be835-13d1-467c-aaeb-b5421404af83")
        .await
        .expect("mangadex chapter decrypt");
    assert_eq!(
        ch.package_name.as_deref(),
        Some("Sample Manga-Vol_1-Ch_1-en")
    );
    assert_eq!(ch.links.len(), 2);
    assert_eq!(
        ch.links[0].url,
        "https://node.example.invalid/data/abc123/1-hash.jpg"
    );
    assert_eq!(
        ch.links[0].filename.as_deref(),
        Some("Sample Manga-Page_1.jpg")
    );

    let title = host
        .decrypt_links("https://mangadex.cc/title/dc07afaa-643a-4bf4-a9d0-b21ecc101736")
        .await
        .expect("mangadex title decrypt");
    assert_eq!(title.package_name.as_deref(), Some("Sample Manga"));
    assert_eq!(title.links.len(), 2);
    assert_eq!(
        title.links[0].url,
        "https://uploads.mangadex.org/covers/dc07afaa-643a-4bf4-a9d0-b21ecc101736/cover-v1.png"
    );
    assert_eq!(
        title.links[1].url,
        "https://mangadex.org/chapter/202be835-13d1-467c-aaeb-b5421404af83"
    );
}

#[tokio::test]
async fn w13_c00_extmatrix_check_online_and_offline() {
    let host = catalog_host(
        &["extmatrix"],
        &plugin_replay("hosters/extmatrix/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.extmatrix.com/v2/files/SAMPLE01/sample-archive.zip.html")
        .await
        .expect("extmatrix check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let offline = host
        .check_online("https://extmatrix.com/files/MISSING01")
        .await
        .expect("extmatrix offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b06_xfs_offline() {
    let xfs = catalog_host(
        &["xfilesharing", "xfilesharing-folder"],
        &plugin_replay("hosters/xfilesharing/replay.json"),
    )
    .await;

    let offline = xfs
        .check_online("https://vipr.im/missing00001")
        .await
        .expect("vipr.im offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b06_kvs_resolve_and_offline() {
    let host = catalog_host(&["kvs"], &plugin_replay("hosters/kvs/replay.json")).await;

    let xer = host
        .resolve_download("https://www.xerotica.com/video/sample-video-57497.html")
        .await
        .expect("xerotica resolve");
    assert_eq!(
        xer.url,
        "https://cdn.example.invalid/videos/57497_720p.mp4?ri=2000k"
    );
    assert_eq!(xer.filename.as_deref(), Some("Sample Xerotica Clip.mp4"));

    let xer_off = host
        .check_online("https://www.xerotica.com/video/missing-999999999.html")
        .await
        .expect("xerotica offline");
    assert_eq!(xer_off.state, OnlineState::Offline);

    let xxx = host
        .resolve_download("https://x-x-x.tube/videos/2030151/sample-clip/")
        .await
        .expect("x-x-x.tube resolve");
    assert_eq!(
        xxx.url,
        "https://x-x-x.tube/get_file/1/0000/2030000/2030151/2030151_720p.mp4/"
    );
    assert_eq!(xxx.filename.as_deref(), Some("Sample XXXTube Clip.mp4"));

    let xxx_off = host
        .check_online("https://x-x-x.tube/videos/999999999/missing/")
        .await
        .expect("x-x-x.tube offline");
    assert_eq!(xxx_off.state, OnlineState::Offline);

    let sc = host
        .resolve_download("https://sexcams-24.com/videos/540405-sample-clip.html")
        .await
        .expect("sexcams-24 resolve");
    assert_eq!(
        sc.url,
        "https://sexcams-24.com/get_file/7/0000/540000/540405/540405.mp4/"
    );
    assert_eq!(sc.filename.as_deref(), Some("Sample Sexcams24 Clip.mp4"));

    let wb = host
        .resolve_download("https://webcamsbabe.com/videos/540405-sample-clip.html")
        .await
        .expect("webcamsbabe resolve");
    assert_eq!(
        wb.url,
        "https://sexcams-24.com/get_file/7/0000/540000/540405/540405.mp4/"
    );
    assert_eq!(wb.filename.as_deref(), Some("Sample WebcamsBabe Clip.mp4"));

    let pr = host
        .resolve_download("https://privaterecords.life/videos/68609-sample-clip.html")
        .await
        .expect("privaterecords resolve");
    assert_eq!(
        pr.url,
        "https://privaterecords.life/get_file/1/0000/68000/68609/68609.mp4/"
    );
    assert_eq!(
        pr.filename.as_deref(),
        Some("Sample PrivateRecords Clip.mp4")
    );

    let sc_off = host
        .check_online("https://sexcams-24.com/videos/999999999-missing.html")
        .await
        .expect("sexcams-24 offline");
    assert_eq!(sc_off.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b06_videofloppy_decrypt_and_offline() {
    let host = catalog_host(
        &["videofloppy"],
        &plugin_replay("decrypters/videofloppy/replay.json"),
    )
    .await;

    let res = host
        .decrypt_links(
            "https://videofloppy.com/Video/3bb1c706-6c27-4198-acb1-baf522ed2b12/sample-video-title",
        )
        .await
        .expect("videofloppy decrypt");
    assert_eq!(res.package_name.as_deref(), Some("Sample Video Title"));
    assert_eq!(res.links.len(), 1);
    assert_eq!(res.links[0].url, "https://lulustream.com/e/abc123sample");

    assert!(
        host.decrypt_links("https://videofloppy.com/Video/00000000-0000-0000-0000-000000000000")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w13_b06_vinovo_resolve_and_offline() {
    let host = catalog_host(&["vinovo"], &plugin_replay("hosters/vinovo/replay.json")).await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_VN_TS".to_owned())
        })
    }));

    let online = host
        .check_online("https://vinovo.si/e/samplefile0001")
        .await
        .expect("vinovo check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Stream Clip.mp4"));

    let stream = host
        .resolve_download("https://vinovo.si/e/samplefile0001")
        .await
        .expect("vinovo stream resolve");
    assert_eq!(
        stream.url,
        "https://cdn1.example.invalid/stream/streamtok123"
    );
    assert_eq!(stream.filename.as_deref(), Some("Sample Stream Clip.mp4"));

    let dl = host
        .resolve_download("https://vinovo.to/d/samplefile0002")
        .await
        .expect("vinovo download resolve");
    assert_eq!(
        dl.url,
        "https://cdn2.example.invalid/download/dlpath/Sample_Download_Clip.mp4?a=0&r="
    );
    assert_eq!(dl.filename.as_deref(), Some("Sample Download Clip.mp4"));

    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "vinovo");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAABvinovoKey"
    ));

    let offline = host
        .check_online("https://vinovo.si/e/missingfile001")
        .await
        .expect("vinovo offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_b06_zerofs_resolve_and_offline() {
    let host = catalog_host(&["zerofs"], &plugin_replay("hosters/zerofs/replay.json")).await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_ZFS_TS".to_owned())
        })
    }));

    let online = host
        .check_online("https://zerofs.link/f/SAMPLEZEROFS0001")
        .await
        .expect("zerofs check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download("https://zerofs.link/f/SAMPLEZEROFS0001")
        .await
        .expect("zerofs resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/zerofs/SAMPLEZEROFS0001/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "zerofs");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAABzerofsKey"
    ));

    let offline = host
        .check_online("https://zerofs.link/f/MISSING000000000")
        .await
        .expect("zerofs offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_c01_chip_eu_asia_aliases() {
    let host = catalog_host(&["chip"], &plugin_replay("hosters/chip/replay.json")).await;

    let eu_online = host
        .check_online("https://chip.eu/downloads/Sample-Tool_12345678.html")
        .await
        .expect("chip.eu check_online");
    assert_eq!(eu_online.state, OnlineState::Online);
    assert_eq!(eu_online.filename.as_deref(), Some("sample-tool-1.0.exe"));
    assert_eq!(eu_online.size_bytes, Some(1_048_576));

    let asia_resolved = host
        .resolve_download("https://chip.asia/downloads/Sample-Tool_12345678.html")
        .await
        .expect("chip.asia resolve");
    assert_eq!(
        asia_resolved.url,
        "https://securedl.example.invalid/files/sample-tool-1.0.exe"
    );
    assert_eq!(
        asia_resolved.filename.as_deref(),
        Some("sample-tool-1.0.exe")
    );
}

#[tokio::test]
async fn w13_c01_firestream_resolve_and_offline() {
    let host = catalog_host(
        &["firestream"],
        &plugin_replay("hosters/firestream/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://firestream.to/e/abc123")
        .await
        .expect("firestream check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample_clip.mp4"));

    let resolved = host
        .resolve_download("https://firestream.to/e/abc123")
        .await
        .expect("firestream resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/videos/abc123/sample_clip.mp4?sig=ok"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample_clip.mp4"));

    let offline = host
        .check_online("https://firestream.to/e/missing999")
        .await
        .expect("firestream offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_c01_livemixtapes_resolve_and_offline() {
    let host = catalog_host(
        &["livemixtapes"],
        &plugin_replay("hosters/livemixtapes/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://livemixtapes.com/mixtape/sample-artist-sample-tape")
        .await
        .expect("livemixtapes check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Artist - Sample Tape.zip")
    );

    let resolved = host
        .resolve_download("https://livemixtapes.com/mixtape/sample-artist-sample-tape")
        .await
        .expect("livemixtapes resolve");
    assert_eq!(
        resolved.url,
        "https://cdn-files.example.invalid/zip/60600/Sample_Artist-Sample_Tape.zip?sig=ok"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Sample Artist - Sample Tape.zip")
    );

    let play = host
        .resolve_download("https://club.livemixtapes.com/play/936379")
        .await
        .expect("livemixtapes play resolve");
    assert_eq!(
        play.url,
        "https://cdn-stream.example.invalid/content/sample-track.mp3?sig=ok"
    );
    assert_eq!(play.filename.as_deref(), Some("sample-track.mp3"));

    let offline = host
        .check_online("https://livemixtapes.com/mixtape/missing-tape")
        .await
        .expect("livemixtapes offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_c01_savetv_check_online_unknown() {
    let host = catalog_host(&["savetv"], &plugin_replay("hosters/savetv/replay.json")).await;

    let status = host
        .check_online(
            "https://www.save.tv/STV/M/obj/archive/VideoArchiveDetails.cfm?TelecastID=12345678",
        )
        .await
        .expect("savetv check_online");
    assert_eq!(status.state, OnlineState::Unknown);
    assert_eq!(status.filename.as_deref(), Some("12345678.mp4"));
}

#[tokio::test]
async fn w13_a04_makinamania_resolve_and_offline() {
    let host = catalog_host(
        &["makinamania"],
        &plugin_replay("hosters/makinamania/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.makinamania.net/descargar-Sample_Track_Mix")
        .await
        .expect("makinamania check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Track - Mix"));
    assert_eq!(online.size_bytes, Some(116_370_964));

    let resolved = host
        .resolve_download("https://www.makinamania.net/descargar-Sample_Track_Mix")
        .await
        .expect("makinamania resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/file/makina-downloads/Sample_Track_Mix_(MAKINAMANIA.COM).mp3"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Sample_Track_Mix.mp3"));

    let offline = host
        .check_online("https://www.makinamania.net/descargar-Missing_Track")
        .await
        .expect("makinamania offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_a04_fast2share_check_online_and_offline() {
    let host = catalog_host(
        &["fast2share"],
        &plugin_replay("hosters/fast2share/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://fast2share.com/f/3f1c0000-0000-4000-8000-000000000001")
        .await
        .expect("fast2share check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-report.pdf"));
    assert_eq!(online.size_bytes, Some(184_320));

    let offline = host
        .check_online("https://f2s.im/f/missing0001")
        .await
        .expect("fast2share offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_a04_webmshare_resolve_and_offline() {
    let host = catalog_host(
        &["webmshare"],
        &plugin_replay("hosters/webmshare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://webmshare.com/abCd12")
        .await
        .expect("webmshare check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.webm"));
    assert_eq!(online.size_bytes, Some(2_048_576));

    let resolved = host
        .resolve_download("https://webmshare.com/abCd12")
        .await
        .expect("webmshare resolve");
    assert_eq!(resolved.url, "https://webmshare.com/download-webm/abCd12");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.webm"));

    let offline = host
        .check_online("https://webmshare.com/MISSING9")
        .await
        .expect("webmshare offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_a04_rappersin_decrypt_and_offline() {
    let host = catalog_host(
        &["rappersin"],
        &plugin_replay("decrypters/rappersin/replay.json"),
    )
    .await;

    let track = host
        .decrypt_links("https://rappers.in/track/TRACK001")
        .await
        .expect("rappersin track decrypt");
    assert_eq!(track.links.len(), 1);
    assert_eq!(
        track.links[0].url,
        "https://cdn.example.invalid/audio/track001.mp3"
    );
    assert_eq!(track.links[0].filename.as_deref(), Some("First Beat.mp3"));

    let album = host
        .decrypt_links("https://rappers.in/album/ALBUM001")
        .await
        .expect("rappersin album decrypt");
    assert_eq!(
        album.package_name.as_deref(),
        Some("Sample Artist - Sample Tape")
    );
    assert_eq!(album.links.len(), 2);
    assert_eq!(album.links[0].filename.as_deref(), Some("1.First Beat.mp3"));
    assert_eq!(
        album.links[1].filename.as_deref(),
        Some("2.Second Beat.mp3")
    );

    let err = host
        .decrypt_links("https://rappers.in/track/MISSING1")
        .await
        .expect_err("missing rappersin track");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn w13_a04_stream_mdh_decrypt_and_offline() {
    let host = catalog_host(
        &["stream-mdh"],
        &plugin_replay("decrypters/stream-mdh/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://stream-mdh.co/video/10001/sample-clip")
        .await
        .expect("stream-mdh decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://cdn.example.invalid/e/sample123"
    );

    let fallback = host
        .decrypt_links("https://stream-mdh.co/view/clip/sample-embed-1")
        .await
        .expect("stream-mdh view fallback decrypt");
    assert_eq!(fallback.links.len(), 1);
    assert_eq!(
        fallback.links[0].url,
        "https://cdn.example.invalid/embed/fallback1"
    );

    let err = host
        .decrypt_links("https://stream-mdh.co/video/99999/missing")
        .await
        .expect_err("missing stream-mdh video");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn w13_a04_hotpornfile_decrypt_and_offline() {
    let host = catalog_host(
        &["hotpornfile"],
        &plugin_replay("decrypters/hotpornfile/replay.json"),
    )
    .await;

    let seen: Arc<Mutex<Option<(String, CaptchaChallenge)>>> = Arc::new(Mutex::new(None));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_HPF_TS".to_owned())
        })
    }));

    let decrypted = host
        .decrypt_links("https://www.hotpornfile.org/sample-video-release/10001")
        .await
        .expect("hotpornfile decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample Video Release")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://files.example.invalid/sample1.rar"
    );
    assert_eq!(
        decrypted.links[1].url,
        "https://mirror.example.invalid/sample1.rar"
    );

    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("turnstile solved");
    assert_eq!(captured.0, "hotpornfile");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "turnstile" && site_key == "0x4AAAAAACGxJ80GkzeneMgr"
    ));

    let err = host
        .decrypt_links("https://www.hotpornfile.org/missing-release/99999")
        .await
        .expect_err("missing hotpornfile post");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn w13_a04_girlsreleased_decrypt_and_offline() {
    let host = catalog_host(
        &["girlsreleased"],
        &plugin_replay("decrypters/girlsreleased/replay.json"),
    )
    .await;

    let set = host
        .decrypt_links("https://www.girlsreleased.com/set/153272")
        .await
        .expect("girlsreleased set decrypt");
    assert_eq!(
        set.package_name.as_deref(),
        Some("sample-site.example - Sample Model - Set 153272 - Sample Set")
    );
    assert_eq!(set.links.len(), 2);
    assert_eq!(
        set.links[0].url,
        "https://img.example.invalid/show/1001.jpg"
    );
    assert_eq!(set.links[0].filename.as_deref(), Some("Sample_001.jpg"));

    let site = host
        .decrypt_links("https://www.girlsreleased.com/site/sample-site.example")
        .await
        .expect("girlsreleased site decrypt");
    assert_eq!(site.links.len(), 2);
    assert_eq!(site.links[0].url, "https://girlsreleased.com/set/153272");
    assert_eq!(
        site.links[1].url,
        "https://files.example.invalid/archive.zip"
    );

    let err = host
        .decrypt_links("https://www.girlsreleased.com/set/999999")
        .await
        .expect_err("missing girlsreleased set");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn w13_c02_datahu_online_resolve_and_offline() {
    let host = catalog_host(&["datahu"], &plugin_replay("hosters/datahu/replay.json")).await;
    let seen = Arc::new(Mutex::new(None::<(String, CaptchaChallenge)>));
    let seen_cb = Arc::clone(&seen);
    host.set_captcha_solver(Arc::new(move |plugin_id, challenge| {
        let seen_cb = Arc::clone(&seen_cb);
        Box::pin(async move {
            *seen_cb.lock().expect("lock seen") = Some((plugin_id, challenge));
            Ok("SOLVED_DH_RC".to_owned())
        })
    }));

    let online = host
        .check_online("https://www.data.hu/get/123456/sample-archive.zip.html")
        .await
        .expect("datahu check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(10_485_760));

    let resolved = host
        .resolve_download("https://data.hu/get/123456/sample-archive.zip")
        .await
        .expect("datahu resolve");
    assert_eq!(
        resolved.url,
        "https://ddl1.data.hu/get/123456/999/sample-archive.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-archive.zip"));

    let captured = seen
        .lock()
        .expect("lock seen")
        .take()
        .expect("recaptcha solved");
    assert_eq!(captured.0, "datahu");
    assert!(matches!(
        captured.1,
        CaptchaChallenge::Token { ref provider, ref site_key, .. }
            if provider == "recaptcha" && site_key == "6LcSampleDataHuKey"
    ));

    let offline = host
        .check_online("https://data.hu/get/999999/missing.zip")
        .await
        .expect("datahu offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_c06_twojplik_check_online_and_offline() {
    let host = catalog_host(
        &["twojplik"],
        &plugin_replay("hosters/twojplik/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://twojplik.to/download/SAMPLEFILECODE123456/sample-archive.zip")
        .await
        .expect("twojplik check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let offline = host
        .check_online("https://plik.to/MISSINGFILECODE99999")
        .await
        .expect("twojplik offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_c05_sexcom_decrypt_and_offline() {
    let host = catalog_host(&["sexcom"], &plugin_replay("decrypters/sexcom/replay.json")).await;

    let pic = host
        .decrypt_links("https://www.sex.com/en/pics/2067416")
        .await
        .expect("sexcom pic decrypt");
    assert_eq!(pic.package_name.as_deref(), Some("Sample Photo Title"));
    assert_eq!(pic.links.len(), 1);
    assert_eq!(
        pic.links[0].url,
        "https://cdn.example.invalid/images/pinporn/2020/02/22/22653845.jpg?width=620"
    );
    assert_eq!(
        pic.links[0].filename.as_deref(),
        Some("Sample Photo Title.jpg")
    );

    let gif = host
        .decrypt_links("https://www.sex.com/en/gifs/339769")
        .await
        .expect("sexcom gif decrypt");
    assert_eq!(gif.package_name.as_deref(), Some("Sample Gif Title"));
    assert_eq!(gif.links.len(), 1);
    assert_eq!(
        gif.links[0].url,
        "https://cdn.example.invalid/images/pinporn/2019/10/25/22041967.webp?width=620"
    );
    assert_eq!(
        gif.links[0].filename.as_deref(),
        Some("Sample Gif Title.webp")
    );

    let short = host
        .decrypt_links("https://www.sex.com/en/shorts/samplecreator/video/sample-short-clip")
        .await
        .expect("sexcom short decrypt");
    assert_eq!(
        short.package_name.as_deref(),
        Some("samplecreator/video/sample-short-clip")
    );
    assert_eq!(short.links.len(), 1);
    assert_eq!(
        short.links[0].url,
        "https://cdn.example.invalid/videos/short_1080p.mp4"
    );
    assert_eq!(
        short.links[0].filename.as_deref(),
        Some("Sample Short Clip.mp4")
    );

    assert!(
        host.decrypt_links("https://www.sex.com/en/pics/999999999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w13_a05_dancehallarena_decrypt_and_offline() {
    let host = catalog_host(
        &["dancehallarena"],
        &plugin_replay("decrypters/dancehallarena/replay.json"),
    )
    .await;

    let post = host
        .decrypt_links("https://dancehallarena.com/sample-artist-sample-track/")
        .await
        .expect("dancehallarena post decrypt");
    assert_eq!(post.links.len(), 2);
    assert!(
        post.links
            .iter()
            .any(|l| l.url == "https://files.example.invalid/file/SAMPLE01")
    );

    let cat = host
        .decrypt_links("https://dancehallarena.com/category/dancehall/singles/")
        .await
        .expect("dancehallarena category decrypt");
    assert_eq!(cat.links.len(), 2);
    assert_eq!(
        cat.links[0].url,
        "https://dancehallarena.com/sample-artist-sample-track/"
    );
    assert_eq!(cat.links[1].url, "https://dancehallarena.com/second-track/");

    let err = host
        .decrypt_links("https://dancehallarena.com/missing-track/")
        .await
        .expect_err("missing dancehallarena post");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn w13_a05_icerbox_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["icerbox-folder"],
        &plugin_replay("decrypters/icerbox-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://icerbox.com/folder/FOLDER01")
        .await
        .expect("icerbox folder decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample IcerBox Folder")
    );
    assert_eq!(decrypted.links.len(), 3);
    assert_eq!(decrypted.links[0].url, "https://icerbox.com/FILE0001");
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("part1.rar"));
    assert_eq!(decrypted.links[0].size_bytes, Some(1_048_576));
    assert_eq!(
        decrypted.links[2].url,
        "https://icerbox.com/folder/SUBFLD01"
    );

    let err = host
        .decrypt_links("https://icerbox.com/folder/MISSING1")
        .await
        .expect_err("missing icerbox folder");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}

#[tokio::test]
async fn w13_a05_icerbox_hoster_check_online_and_offline() {
    let host = catalog_host(&["icerbox"], &plugin_replay("hosters/icerbox/replay.json")).await;

    let online = host
        .check_online("https://icerbox.com/SAMPLE01")
        .await
        .expect("icerbox check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(2_097_152));

    let offline = host
        .check_online("https://icerbox.com/MISSING1")
        .await
        .expect("icerbox offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_a05_ironfiles_check_online_and_offline() {
    let host = catalog_host(
        &["ironfiles"],
        &plugin_replay("hosters/ironfiles/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://ironfiles.net/file/download/id/10001/key/abc123")
        .await
        .expect("ironfiles check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-archive.zip"));
    assert_eq!(online.size_bytes, Some(1_048_576));

    let offline = host
        .check_online("https://ironfiles.net/file/download/id/99999")
        .await
        .expect("ironfiles offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w13_a05_k2s_folder_decrypt_and_offline() {
    let host = catalog_host(
        &["k2s-folder"],
        &plugin_replay("decrypters/k2s-folder/replay.json"),
    )
    .await;

    let v2 = host
        .decrypt_links("https://k2s.cc/folder/aaaaaaaaaaaaa")
        .await
        .expect("k2s v2 folder decrypt");
    assert_eq!(v2.package_name.as_deref(), Some("Sample K2S Folder"));
    assert_eq!(v2.links.len(), 2);
    assert_eq!(
        v2.links[0].url,
        "https://k2s.cc/file/bbbbbbbbbbbbb/sample-part1.rar"
    );
    assert_eq!(v2.links[0].filename.as_deref(), Some("sample-part1.rar"));
    assert_eq!(v2.links[0].size_bytes, Some(1_048_576));
    assert_eq!(
        v2.links[1].url,
        "https://k2s.cc/folder/ccccccccccccc/Subfolder"
    );

    let v1 = host
        .decrypt_links("https://k2s.cc/folder/ddddddddddddd")
        .await
        .expect("k2s v1 folder decrypt");
    assert_eq!(v1.package_name.as_deref(), Some("V1 Folder"));
    assert_eq!(v1.links.len(), 1);
    assert_eq!(
        v1.links[0].url,
        "https://k2s.cc/file/eeeeeeeeeeeee/v1-file.zip"
    );
    assert_eq!(v1.links[0].size_bytes, Some(2_097_152));

    let err = host
        .decrypt_links("https://k2s.cc/folder/missing000001")
        .await
        .expect_err("missing k2s folder");
    assert!(matches!(err, PluginError::Execution(_)), "{err:?}");
}
