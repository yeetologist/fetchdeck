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

    // Inline jsCDN + signUrl path (also verifies dead-domain rewrite from bunkrr.su -> bunkr.cr).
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

    // Download-page (`dl.*` -> `/api/_001_v2` -> sign) path.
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

    // Also verifies alias normalization (katfile.co -> katfile.com).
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
