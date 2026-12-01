//! Replay tests for the wave-14 media-site plugins (yt-dlp fallbacks).

#[path = "support/replay.rs"]
mod support;
use support::{catalog_host, plugin_replay};

use fetchdeck_plugin_rt::{OnlineState, PluginError};

#[tokio::test]
async fn vimeo_prefers_progressive_and_falls_back_to_hls() {
    let host = catalog_host(&["vimeo"], &plugin_replay("hosters/vimeo/replay.json")).await;

    let online = host
        .check_online("https://vimeo.com/76979871")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.mp4"));

    let hls = host
        .resolve_download("https://vimeo.com/76979871")
        .await
        .expect("resolve hls");
    assert!(hls.url.contains("playlist.m3u8"), "{}", hls.url);
    assert_eq!(hls.filename.as_deref(), Some("Sample Clip.mp4"));

    let progressive = host
        .resolve_download("https://vimeo.com/222222222")
        .await
        .expect("resolve progressive");
    assert!(progressive.url.ends_with("720.mp4"), "{}", progressive.url);

    let gone = host
        .check_online("https://vimeo.com/333333333")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn vimeo_lists_decrypts_a_channel_page() {
    let host = catalog_host(&["vimeo-lists"], &plugin_replay("decrypters/vimeo-lists/replay.json"))
        .await;

    let decrypted = host
        .decrypt_links("https://vimeo.com/samplestaff/videos")
        .await
        .expect("decrypt channel");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Videos of samplestaff on Vimeo")
    );
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(urls, ["https://vimeo.com/11111111", "https://vimeo.com/222222222"]);

    let empty = host.decrypt_links("https://vimeo.com/emptychannel/videos").await;
    assert!(
        matches!(empty, Err(PluginError::Execution(ref m)) if m.contains("no videos")),
        "{empty:?}"
    );
}

#[tokio::test]
async fn dzen_returns_the_hls_master() {
    let host = catalog_host(&["dzen"], &plugin_replay("hosters/dzen/replay.json")).await;

    let online = host
        .check_online("https://dzen.ru/video/watch/0123456789abcdef01234567")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample clip.mp4"));
    assert_eq!(online.size_bytes, Some(10_485_760));

    let resolved = host
        .resolve_download("https://dzen.ru/video/watch/0123456789abcdef01234567")
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/v/stream_720.m3u8");
    assert_eq!(resolved.filename.as_deref(), Some("Sample clip.mp4"));

    let gone = host
        .check_online("https://dzen.ru/video/watch/fedcba9876543210fedcba98")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn zoom_resolves_the_recording_mp4() {
    let host = catalog_host(&["zoom"], &plugin_replay("hosters/zoom/replay.json")).await;

    let online = host
        .check_online("https://acme.zoom.us/rec/play/AbCd123")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Weekly Sync - GMT20240101-120000_Recording.mp4")
    );

    let resolved = host
        .resolve_download("https://acme.zoom.us/rec/play/AbCd123")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://ssr.example.invalid/rec/AbCd123/download.mp4"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("Weekly Sync - GMT20240101-120000_Recording.mp4")
    );

    let gone = host
        .check_online("https://acme.zoom.us/rec/play/ZzZz999")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn dropbox_probes_the_direct_link() {
    let host = catalog_host(&["dropbox"], &plugin_replay("hosters/dropbox/replay.json")).await;

    let online = host
        .check_online("https://www.dropbox.com/s/abc123/sample-video.mp4")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-video.mp4"));
    assert_eq!(online.size_bytes, Some(4096));

    let resolved = host
        .resolve_download("https://www.dropbox.com/s/abc123/sample-video.mp4")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://www.dropbox.com/s/abc123/sample-video.mp4?dl=1"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample-video.mp4"));

    let gone = host
        .check_online("https://www.dropbox.com/s/missing456/gone.mp4")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);

    let locked = host
        .check_online("https://www.dropbox.com/s/locked789/secret.pdf")
        .await;
    assert!(
        matches!(locked, Err(PluginError::Execution(ref m)) if m.contains("password")),
        "{locked:?}"
    );
}

#[tokio::test]
async fn dropbox_folder_lists_files_and_subfolders() {
    let host = catalog_host(
        &["dropbox-folder"],
        &plugin_replay("decrypters/dropbox-folder/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.dropbox.com/sh/abc123/def456")
        .await
        .expect("decrypt folder");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Folder"));
    assert_eq!(decrypted.links.len(), 3);
    assert_eq!(
        decrypted.links[0].url,
        "https://www.dropbox.com/sh/abc123/def456/first.jpg?dl=0"
    );
    assert_eq!(decrypted.links[0].filename.as_deref(), Some("first.jpg"));
    assert_eq!(decrypted.links[0].size_bytes, Some(2048));
    assert_eq!(
        decrypted.links[2].url,
        "https://www.dropbox.com/sh/abc123/def456/subfolder"
    );

    let gone = host.decrypt_links("https://www.dropbox.com/sh/gone000/zzz999").await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn tumblr_downloads_media_with_referer() {
    let host = catalog_host(&["tumblr"], &plugin_replay("hosters/tumblr/replay.json")).await;

    let online = host
        .check_online("https://sampleblog.media.tumblr.com/abc123/photo.jpg")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("photo.jpg"));
    assert_eq!(online.size_bytes, Some(204_800));

    let resolved = host
        .resolve_download("https://vt.tumblr.com/tumblr_abcdef123.mp4")
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://vt.tumblr.com/tumblr_abcdef123.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("tumblr_abcdef123.mp4"));
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://vt.tumblr.com/tumblr_abcdef123.mp4")
    );

    let gone = host
        .check_online("https://sampleblog.media.tumblr.com/deleted/photo.jpg")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn tumblr_posts_decrypt_media_and_upgrade_videos() {
    let host = catalog_host(
        &["tumblr-posts"],
        &plugin_replay("decrypters/tumblr-posts/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.tumblr.com/sampleblog/123456789")
        .await
        .expect("decrypt post");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("sampleblog - a sample post")
    );
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://sampleblog.media.tumblr.com/abc123/photo.jpg",
            "https://vt.tumblr.com/tumblr_abcdef123.mp4",
            "https://sampleblog.media.tumblr.com/repost/photo.gifv",
        ]
    );

    let gone = host.decrypt_links("https://www.tumblr.com/goneblog/999999999").await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn flickr_picks_the_best_photo_size_and_the_video_stream() {
    let host = catalog_host(&["flickr"], &plugin_replay("hosters/flickr/replay.json")).await;

    let online = host
        .check_online("https://www.flickr.com/photos/sampleuser/123456789012")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("sampleuser_123456789012_Sunset over the harbor.jpg")
    );

    let photo = host
        .resolve_download("https://www.flickr.com/photos/sampleuser/123456789012")
        .await
        .expect("resolve photo");
    assert_eq!(
        photo.url,
        "https://live.staticflickr.com/65535/123456789012_abc123_o.jpg"
    );

    let video = host
        .resolve_download(
            "https://www.flickr.com/photos/sampleuser/223344556677/in/album-72157600000000000",
        )
        .await
        .expect("resolve video");
    assert_eq!(
        video.url,
        "https://live.staticflickr.com/video/223344556677/vid123/700.mp4"
    );
    assert_eq!(
        video.filename.as_deref(),
        Some("sampleuser_223344556677_Harbor timelapse.mp4")
    );

    let gone = host
        .check_online("https://www.flickr.com/photos/sampleuser/999999999999")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn flickr_albums_decrypts_sets_galleries_groups_and_users() {
    let host = catalog_host(
        &["flickr-albums"],
        &plugin_replay("decrypters/flickr-albums/replay.json"),
    )
    .await;

    let set = host
        .decrypt_links("https://www.flickr.com/photos/sampleuser/albums/72157600000000000")
        .await
        .expect("decrypt set");
    assert_eq!(set.package_name.as_deref(), Some("Set - Harbor album"));
    let urls: Vec<&str> = set.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.flickr.com/photos/sampleuser/11111111111",
            "https://www.flickr.com/photos/sampleuser/22222222222",
        ]
    );

    let gallery = host
        .decrypt_links("https://www.flickr.com/photos/sampleuser/galleries/72157699999999999")
        .await
        .expect("decrypt gallery");
    assert_eq!(
        gallery.package_name.as_deref(),
        Some("Gallery - Curated shots")
    );
    assert_eq!(
        gallery.links[0].url,
        "https://www.flickr.com/photos/sampleuser/33333333333"
    );

    let group = host
        .decrypt_links("https://www.flickr.com/groups/samplegroup/")
        .await
        .expect("decrypt group");
    assert_eq!(group.package_name.as_deref(), Some("Groups - Sample Group"));
    assert_eq!(
        group.links[0].url,
        "https://www.flickr.com/photos/otheruser/44444444444"
    );

    let user = host
        .decrypt_links("https://www.flickr.com/photos/sampleuser")
        .await
        .expect("decrypt user");
    assert_eq!(user.package_name.as_deref(), Some("User - sampleuser"));
    let urls: Vec<&str> = user.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.flickr.com/photos/sampleuser/66666666666",
            "https://www.flickr.com/photos/sampleuser/77777777777",
        ]
    );

    let empty = host
        .decrypt_links("https://www.flickr.com/photos/emptyuser")
        .await;
    assert!(
        matches!(empty, Err(PluginError::Execution(ref m)) if m.contains("empty")),
        "{empty:?}"
    );
}