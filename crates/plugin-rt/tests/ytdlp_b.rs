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

#[tokio::test]
async fn yandex_disk_file_online_resolve_and_missing() {
    let host = catalog_host(
        &["yandex-disk"],
        &plugin_replay("hosters/yandex-disk/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://disk.yandex.com/public?hash=FILEKEY%3A%2Fgraphs.zip")
        .await
        .expect("yandex disk check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("graphs.zip"));
    assert_eq!(online.size_bytes, Some(196352));

    let resolved = host
        .resolve_download("https://disk.yandex.com/public?hash=FILEKEY%3A%2Fgraphs.zip")
        .await
        .expect("yandex disk resolve_download");
    assert_eq!(
        resolved.url,
        "https://downloader.example.invalid/disk/graphs.zip"
    );
    assert_eq!(resolved.filename.as_deref(), Some("graphs.zip"));

    // No `file` on the resource: the download endpoint is asked for a fresh href.
    let generated = host
        .resolve_download("https://disk.yandex.com/public?hash=NOLINK%3A%2Fclip.mp4")
        .await
        .expect("yandex disk generated href");
    assert_eq!(
        generated.url,
        "https://downloader.example.invalid/disk/clip.mp4"
    );

    let offline = host
        .check_online("https://disk.yandex.com/public?hash=MISSING")
        .await
        .expect("yandex disk offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn twitter_short_resolves_redirect_and_meta_refresh() {
    let host = catalog_host(
        &["twitter-short"],
        &plugin_replay("decrypters/twitter-short/replay.json"),
    )
    .await;

    let redirected = host
        .decrypt_links("https://t.co/AbCdEf1234")
        .await
        .expect("t.co redirect decrypt");
    assert_eq!(redirected.links.len(), 1);
    assert_eq!(
        redirected.links[0].url,
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    );

    let refreshed = host
        .decrypt_links("https://t.co/Refresh01")
        .await
        .expect("t.co meta refresh decrypt");
    assert_eq!(refreshed.links[0].url, "https://example.invalid/page?x=1");

    let gone = host.decrypt_links("https://t.co/Gone1234").await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn wsj_video_online_resolve_and_missing() {
    let host = catalog_host(&["wsj"], &plugin_replay("hosters/wsj/replay.json")).await;
    let url = "https://www.wsj.com/video/mossberg-reviews-the-roku-3/3B86D721-7315-494C-BB6A-44A0B13DDAEE.html";

    let online = host.check_online(url).await.expect("wsj check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2013-03-05_wsj_Mossberg Reviews the Roku 3.mp4")
    );

    let resolved = host
        .resolve_download(url)
        .await
        .expect("wsj resolve_download");
    assert_eq!(resolved.url, "https://m.example.invalid/video/2564.mp4");

    let offline = host
        .check_online("https://www.wsj.com/video/x/00000000-0000-0000-0000-000000000000.html")
        .await
        .expect("wsj offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn okru_best_quality_hls_fallback_and_offline() {
    let host = catalog_host(&["okru"], &plugin_replay("hosters/okru/replay.json")).await;

    let online = host
        .check_online("https://ok.ru/video/1234567890")
        .await
        .expect("ok.ru check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample clip.mp4"));

    let resolved = host
        .resolve_download("https://ok.ru/video/1234567890")
        .await
        .expect("ok.ru resolve_download");
    assert_eq!(resolved.url, "https://okcdn.example.invalid/v/720.mp4");

    let hls = host
        .resolve_download("https://ok.ru/video/1234567891")
        .await
        .expect("ok.ru hls resolve_download");
    assert_eq!(hls.url, "https://okcdn.example.invalid/hls/master.m3u8");

    let offline = host
        .check_online("https://ok.ru/video/9999999999")
        .await
        .expect("ok.ru offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn okru_album_lists_videos() {
    let host = catalog_host(
        &["okru-list"],
        &plugin_replay("decrypters/okru-list/replay.json"),
    )
    .await;

    let album = host
        .decrypt_links("https://ok.ru/video/c1234567")
        .await
        .expect("ok.ru album decrypt");
    assert_eq!(album.package_name.as_deref(), Some("Sample Channel"));
    assert_eq!(album.links.len(), 2);
    assert_eq!(album.links[0].url, "https://ok.ru/video/1111111111");
    assert_eq!(album.links[0].filename.as_deref(), Some("First clip.mp4"));
    assert_eq!(album.links[1].filename.as_deref(), Some("2222222222.mp4"));

    let empty = host.decrypt_links("https://ok.ru/video/c7654321").await;
    assert!(
        matches!(empty, Err(PluginError::Execution(ref m)) if m.contains("no videos")),
        "{empty:?}"
    );
}

#[tokio::test]
async fn blogger_video_config_streams() {
    let host = catalog_host(
        &["blogger"],
        &plugin_replay("decrypters/blogger/replay.json"),
    )
    .await;

    let streams = host
        .decrypt_links("https://www.blogger.com/video.g?token=AD6v5sampleToken_-123")
        .await
        .expect("blogger decrypt");
    assert_eq!(streams.package_name.as_deref(), Some("Sample video"));
    assert_eq!(streams.links.len(), 2);
    assert_eq!(
        streams.links[1].url,
        "https://video.example.invalid/v/1080.mp4"
    );
    assert_eq!(
        streams.links[1].filename.as_deref(),
        Some("Sample video_22.mp4")
    );

    let expired = host
        .decrypt_links("https://www.blogger.com/video.g?token=AD6v5expiredToken")
        .await;
    assert!(
        matches!(expired, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{expired:?}"
    );
}

#[tokio::test]
async fn bandcamp_track_online_resolve_and_missing() {
    let host = catalog_host(
        &["bandcamp"],
        &plugin_replay("hosters/bandcamp/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://sampleartist.bandcamp.com/track/sample-track")
        .await
        .expect("bandcamp check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Artist - Sample Track.mp3")
    );
    assert_eq!(online.size_bytes, Some(2023424));

    let resolved = host
        .resolve_download("https://sampleartist.bandcamp.com/track/sample-track")
        .await
        .expect("bandcamp resolve_download");
    assert_eq!(resolved.url, "https://audio.example.invalid/mp3/sample.mp3");

    let offline = host
        .check_online("https://sampleartist.bandcamp.com/track/deleted-track")
        .await
        .expect("bandcamp offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ted_talk_playlist_and_missing() {
    let host = catalog_host(&["ted"], &plugin_replay("decrypters/ted/replay.json")).await;

    let talk = host
        .decrypt_links("https://www.ted.com/talks/sample_talk")
        .await
        .expect("ted talk decrypt");
    assert_eq!(talk.package_name.as_deref(), Some("Sample talk"));
    assert_eq!(talk.links.len(), 2);
    assert_eq!(
        talk.links[1].url,
        "https://video.example.invalid/talks/2500.mp4"
    );
    assert_eq!(
        talk.links[1].filename.as_deref(),
        Some("Sample talk_2500k.mp4")
    );

    let playlist = host
        .decrypt_links("https://www.ted.com/playlists/1234/sample_playlist")
        .await
        .expect("ted playlist decrypt");
    assert_eq!(playlist.package_name.as_deref(), Some("Sample playlist"));
    assert_eq!(playlist.links.len(), 2);
    assert_eq!(
        playlist.links[0].url,
        "https://www.ted.com/talks/sample_talk_one"
    );

    let missing = host
        .decrypt_links("https://www.ted.com/talks/gone_talk")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn myspace_photos_full_size_and_missing() {
    let host = catalog_host(
        &["myspace-photos"],
        &plugin_replay("decrypters/myspace-photos/replay.json"),
    )
    .await;

    let photos = host
        .decrypt_links("https://myspace.com/sampleuser/photos")
        .await
        .expect("myspace photos decrypt");
    assert_eq!(photos.package_name.as_deref(), Some("sampleuser"));
    assert_eq!(photos.links.len(), 2);
    assert_eq!(
        photos.links[0].url,
        "https://img.example.invalid/p/111111/full.jpg"
    );
    assert_eq!(
        photos.links[0].filename.as_deref(),
        Some("sampleuser_0001_First shot.jpg")
    );
    assert_eq!(
        photos.links[1].filename.as_deref(),
        Some("sampleuser_0002.jpg")
    );

    let missing = host
        .decrypt_links("https://myspace.com/nobody/photos")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn douyin_item_info_online_and_missing() {
    let host = catalog_host(&["douyin"], &plugin_replay("hosters/douyin/replay.json")).await;
    let url = "https://www.douyin.com/video/6718335390845095173";

    let online = host.check_online(url).await.expect("douyin check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2019-08-28_Sample Creator_6718335390845095173.mp4")
    );

    let resolved = host
        .resolve_download(url)
        .await
        .expect("douyin resolve_download");
    assert_eq!(resolved.url, "https://cdn.example.invalid/douyin/720.mp4");

    let offline = host
        .check_online("https://www.douyin.com/video/1111111111111111111")
        .await
        .expect("douyin offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn rutube_hls_master_and_offline() {
    let host = catalog_host(&["rutube"], &plugin_replay("hosters/rutube/replay.json")).await;
    let url = "https://rutube.ru/video/2d5e1e2f0e87880be9eb224c127d0cdf/";

    let online = host.check_online(url).await.expect("rutube check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample RUTUBE clip.mp4"));

    let resolved = host
        .resolve_download(url)
        .await
        .expect("rutube resolve_download");
    assert_eq!(
        resolved.url,
        "https://bl.example.invalid/videos/2d5e1e2f0e87880be9eb224c127d0cdf.m3u8?expire=1893456000"
    );

    let offline = host
        .check_online("https://rutube.ru/video/00000000000000000000000000000000/")
        .await
        .expect("rutube offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn rutube_video_normalizes_player_urls() {
    let host = catalog_host(
        &["rutube-video"],
        &plugin_replay("decrypters/rutube-video/replay.json"),
    )
    .await;

    let embed = host
        .decrypt_links("https://rutube.ru/play/embed/abc123/?p=private-value")
        .await
        .expect("rutube embed decrypt");
    assert_eq!(embed.links.len(), 1);
    assert_eq!(
        embed.links[0].url,
        "https://rutube.ru/video/abc123/?p=private-value"
    );

    let mobile = host
        .decrypt_links("https://video.rutube.ru/2d5e1e2f0e87880be9eb224c127d0cdf")
        .await
        .expect("rutube mobile decrypt");
    assert_eq!(
        mobile.links[0].url,
        "https://rutube.ru/video/2d5e1e2f0e87880be9eb224c127d0cdf/"
    );

    let tracks = host
        .decrypt_links("https://rutube.ru/tracks/12345.html")
        .await
        .expect("rutube tracks decrypt");
    assert_eq!(tracks.links[0].url, "https://rutube.ru/video/12345/");
}

#[tokio::test]
async fn dw_hls_legacy_mp4_and_missing() {
    let host = catalog_host(&["dw"], &plugin_replay("decrypters/dw/replay.json")).await;

    let hls = host
        .decrypt_links("https://www.dw.com/en/sample-topic/av-12345678")
        .await
        .expect("dw hls decrypt");
    assert_eq!(hls.package_name.as_deref(), Some("Sample documentary"));
    assert_eq!(hls.links.len(), 1);
    assert_eq!(
        hls.links[0].url,
        "https://hls.example.invalid/dw/sample/master.m3u8"
    );
    assert_eq!(
        hls.links[0].filename.as_deref(),
        Some("Sample documentary.mp4")
    );

    let legacy = host
        .decrypt_links("https://www.dw.com/en/legacy-topic/video-87654321")
        .await
        .expect("dw legacy decrypt");
    assert_eq!(legacy.links.len(), 2);
    assert_eq!(
        legacy.links[0].url,
        "https://vod.example.invalid/dw/legacy_avc_1500.mp4"
    );

    let missing = host
        .decrypt_links("https://www.dw.com/en/old-topic/av-11111111")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn yandex_album_original_size_and_model_fallback() {
    let host = catalog_host(
        &["yandex-album"],
        &plugin_replay("hosters/yandex-album/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://yadi.sk/a/SAMPLEALBUM/5fffffce1939c0c46ffffffe")
        .await
        .expect("yandex album check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sunset.jpg"));
    assert_eq!(online.size_bytes, Some(482133));

    let resolved = host
        .resolve_download("https://yadi.sk/a/SAMPLEALBUM/5fffffce1939c0c46ffffffe")
        .await
        .expect("yandex album resolve_download");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/album/sunset_original.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sunset.jpg"));

    // No `sizes` in the page model: the album API hands out the file URL.
    let fallback = host
        .resolve_download("https://yadi.sk/a/SAMPLEALBUM/aaaaaaaaaaaaaaaaaaaaaaaa")
        .await
        .expect("yandex album model fallback");
    assert_eq!(fallback.url, "https://cdn.example.invalid/album/clip.mp4");

    let offline = host
        .check_online("https://yadi.sk/a/MISSING/bbbbbbbbbbbbbbbbbbbbbbbb")
        .await
        .expect("yandex album offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn ted_talk_hoster_best_progressive_and_missing() {
    let host = catalog_host(
        &["ted-talks"],
        &plugin_replay("hosters/ted-talks/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.ted.com/talks/sample_talk")
        .await
        .expect("ted hoster check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample talk.mp4"));

    let resolved = host
        .resolve_download("https://www.ted.com/talks/sample_talk")
        .await
        .expect("ted hoster resolve_download");
    assert_eq!(resolved.url, "https://video.example.invalid/talks/2500.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample talk.mp4"));

    let offline = host
        .check_online("https://www.ted.com/talks/gone_talk")
        .await
        .expect("ted hoster offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}
