//! Replay tests for the wave-14 batch B media plugins (youtu.be redirect, TikTok, Yandex Disk,
//! Archive.org, VK, SoundCloud, BBC); fixtures are anonymised per ADR-026.

#[path = "support/replay.rs"]
mod support;

use fetchdeck_plugin_rt::{OnlineState, PluginError};
use support::{catalog_host, plugin_replay};

#[tokio::test]
async fn youtube_short_redirect_resolves() {
    let host = catalog_host(
        &["youtube-short"],
        &plugin_replay("decrypters/youtube-short/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://youtu.be/dQw4w9WgXcQ")
        .await
        .expect("youtu.be decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=youtu.be"
    );

    // No redirect happened: the id is recovered from the path and the timestamp kept.
    let fallback = host
        .decrypt_links("https://youtu.be/aaaaaaaaaaa?t=42")
        .await
        .expect("youtu.be fallback decrypt");
    assert_eq!(
        fallback.links[0].url,
        "https://www.youtube.com/watch?v=aaaaaaaaaaa&t=42"
    );
}

#[tokio::test]
async fn tiktok_online_and_resolve() {
    let host = catalog_host(&["tiktok"], &plugin_replay("hosters/tiktok/replay.json")).await;

    let online = host
        .check_online("https://www.tiktok.com/@scout2015/video/6718335390845095173")
        .await
        .expect("tiktok check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("scout2015_Sample clip #test.mp4")
    );
    assert_eq!(online.size_bytes, Some(1234567));

    let resolved = host
        .resolve_download("https://www.tiktok.com/@scout2015/video/6718335390845095173")
        .await
        .expect("tiktok resolve_download");
    assert_eq!(resolved.url, "https://cdn.example.invalid/video/720.mp4");
    assert_eq!(
        resolved.filename.as_deref(),
        Some("scout2015_Sample clip #test.mp4")
    );
}

#[tokio::test]
async fn tiktok_missing_item_is_offline() {
    let host = catalog_host(&["tiktok"], &plugin_replay("hosters/tiktok/replay.json")).await;

    let offline = host
        .check_online("https://www.tiktok.com/@scout2015/video/1111111111111111111")
        .await
        .expect("tiktok offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn yandex_disk_folder_crawls_files_and_subfolders() {
    let host = catalog_host(
        &["yandex-disk-folder"],
        &plugin_replay("decrypters/yandex-disk-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://disk.yandex.com/d/FOLDERKEY")
        .await
        .expect("yandex disk folder decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://disk.yandex.com/public?hash=SAMPLEKEY%3D%3D%3A%2Fclips"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("clips"));
    assert_eq!(
        decrypted.links[1].url,
        "https://downloader.example.invalid/disk/clip.mp4"
    );
    assert_eq!(decrypted.links[1].filename.as_deref(), Some("clip.mp4"));
    assert_eq!(decrypted.links[1].size_bytes, Some(2048));
}

#[tokio::test]
async fn yandex_disk_single_file_and_missing() {
    let host = catalog_host(
        &["yandex-disk-folder"],
        &plugin_replay("decrypters/yandex-disk-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://disk.yandex.com/d/FILEKEY")
        .await
        .expect("yandex disk file decrypt");
    assert_eq!(decrypted.package_name, None);
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://downloader.example.invalid/disk/graphs.zip"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("graphs.zip"));
    assert_eq!(decrypted.links[0].size_bytes, Some(196352));

    let missing = host
        .decrypt_links("https://disk.yandex.com/d/MISSING")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn archive_org_online_and_offline() {
    let host = catalog_host(
        &["archive-org"],
        &plugin_replay("hosters/archive-org/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4")
        .await
        .expect("archive.org check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("big_buck_bunny_720p_surround.mp4")
    );
    assert_eq!(online.size_bytes, Some(61878609));

    let offline = host
        .check_online("https://archive.org/download/BigBuckBunny_124/Content/missing.mp4")
        .await
        .expect("archive.org offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);

    let resolved = host
        .resolve_download("https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4")
        .await
        .expect("archive.org resolve_download");
    assert_eq!(
        resolved.url,
        "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"
    );
}

#[tokio::test]
async fn archive_org_crawler_lists_item_files() {
    let host = catalog_host(
        &["archive-org-crawler"],
        &plugin_replay("decrypters/archive-org-crawler/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://archive.org/details/BigBuckBunny_124")
        .await
        .expect("archive.org item decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("BigBuckBunny_124"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("big_buck_bunny_720p_surround.mp4")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(61878609));
    assert_eq!(
        decrypted.links[1].url,
        "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.ogv"
    );

    let empty = host
        .decrypt_links("https://archive.org/details/thisitemdoesnotexist")
        .await;
    assert!(
        matches!(empty, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{empty:?}"
    );
}

#[tokio::test]
async fn vkontakte_video_stream_and_missing() {
    let host = catalog_host(
        &["vkontakte"],
        &plugin_replay("decrypters/vkontakte/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://vk.com/video-123_456789")
        .await
        .expect("vk video decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("-123_456789"));
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://cdn.example.invalid/vk/720.mp4"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Sample Channel_Sample clip_-123_456789.mp4")
    );

    let missing = host.decrypt_links("https://vk.com/video-123_999999").await;
    assert!(missing.is_err(), "{missing:?}");
}

#[tokio::test]
async fn soundcloud_track_online_and_resolve() {
    let host = catalog_host(
        &["soundcloud"],
        &plugin_replay("hosters/soundcloud/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://soundcloud.com/forss/flickermood")
        .await
        .expect("soundcloud check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Forss - Flickermood.mp3"));

    let resolved = host
        .resolve_download("https://soundcloud.com/forss/flickermood")
        .await
        .expect("soundcloud resolve_download");
    assert_eq!(
        resolved.url,
        "https://playback.example.invalid/media/CLIENTID/flickermood.mp3"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Forss - Flickermood.mp3")
    );
}

#[tokio::test]
async fn soundcloud_missing_track_is_offline() {
    let host = catalog_host(
        &["soundcloud"],
        &plugin_replay("hosters/soundcloud/replay.json"),
    )
    .await;

    let offline = host
        .check_online("https://soundcloud.com/nobody/deleted-track")
        .await
        .expect("soundcloud offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn soundcloud_sets_decrypt_tracks() {
    let host = catalog_host(
        &["soundcloud-sets"],
        &plugin_replay("decrypters/soundcloud-sets/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://soundcloud.com/forss/sets/soulhack")
        .await
        .expect("soundcloud set decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Soulhack"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://soundcloud.com/forss/city-ports"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Forss - City Ports.mp3")
    );
    assert_eq!(
        decrypted.links[1].url,
        "https://soundcloud.com/forss/flickermood"
    );

    let deleted = host
        .decrypt_links("https://soundcloud.com/nobody/sets/deleted-set")
        .await;
    assert!(deleted.is_err(), "{deleted:?}");
}

#[tokio::test]
async fn bbc_page_lists_embedded_videos() {
    let host = catalog_host(&["bbc"], &plugin_replay("decrypters/bbc/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://www.bbc.com/news/av-embeds/60608706")
        .await
        .expect("bbc page decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Drone footage shows damaged buildings")
    );
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.bbc.co.uk/video/p0bsdgcp"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Drone footage shows damaged buildings.mp4")
    );

    let none = host
        .decrypt_links("https://www.bbc.com/news/articles/c0r1l9v7wq4o")
        .await;
    assert!(
        matches!(none, Err(PluginError::Execution(ref m)) if m.contains("no bbc video")),
        "{none:?}"
    );
}

#[tokio::test]
async fn bbc_iplayer_returns_hls_and_captions() {
    let host = catalog_host(
        &["bbc-iplayer"],
        &plugin_replay("decrypters/bbc-iplayer/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.bbc.co.uk/video/p0bsdgcp")
        .await
        .expect("bbc iplayer decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("p0bsdgcp"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://vod-hls.example.invalid/vod/420821-p0bsdgcp/master.m3u8"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("p0bsdgcp.mp4"));
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("p0bsdgcp.ttml")
    );

    let unavailable = host
        .decrypt_links("https://www.bbc.co.uk/video/p0000000")
        .await;
    assert!(
        matches!(unavailable, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{unavailable:?}"
    );
}
