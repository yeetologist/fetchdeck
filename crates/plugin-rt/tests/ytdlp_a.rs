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
    assert!(
        progressive.url.contains("/222222222/720.mp4?token="),
        "{}",
        progressive.url
    );

    let gone = host
        .check_online("https://vimeo.com/333333333")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn vimeo_lists_decrypts_a_channel_page() {
    let host = catalog_host(
        &["vimeo-lists"],
        &plugin_replay("decrypters/vimeo-lists/replay.json"),
    )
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
    assert_eq!(
        urls,
        ["https://vimeo.com/11111111", "https://vimeo.com/222222222"]
    );

    let empty = host
        .decrypt_links("https://vimeo.com/emptychannel/videos")
        .await;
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
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/v/stream_720.m3u8"
    );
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

    let gone = host
        .decrypt_links("https://www.dropbox.com/sh/gone000/zzz999")
        .await;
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

    let gone = host
        .decrypt_links("https://www.tumblr.com/goneblog/999999999")
        .await;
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

#[tokio::test]
async fn ebay_keeps_only_the_largest_image_renditions() {
    let host = catalog_host(&["ebay"], &plugin_replay("decrypters/ebay/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://www.ebay.com/itm/123456789012")
        .await
        .expect("decrypt listing");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample Camera Body - Black")
    );
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.example.invalid/images/g/bbb/s-l1600.jpg",
            "https://media.example.invalid/images/g/ccc/s-l1600.jpg",
        ]
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("123456789012_1.jpg")
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("123456789012_2.jpg")
    );

    let gone = host
        .decrypt_links("https://www.ebay.com/itm/999999999999")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn imdb_resolves_photos_and_videos() {
    let host = catalog_host(&["imdb"], &plugin_replay("hosters/imdb/replay.json")).await;

    let photo = host
        .check_online("https://www.imdb.com/title/tt0111161/mediaviewer/rm4104952064")
        .await
        .expect("check photo");
    assert_eq!(photo.state, OnlineState::Online);
    assert_eq!(
        photo.filename.as_deref(),
        Some("The Shawshank Redemption_4104952064_Andy and Red in the yard.jpg")
    );

    let resolved_photo = host
        .resolve_download("https://www.imdb.com/title/tt0111161/mediaviewer/rm4104952064")
        .await
        .expect("resolve photo");
    assert_eq!(
        resolved_photo.url,
        "https://media.example.invalid/images/rm4104952064.jpg"
    );

    let resolved_video = host
        .resolve_download("https://www.imdb.com/video/imdb/vi123456789")
        .await
        .expect("resolve video");
    assert_eq!(
        resolved_video.url,
        "https://media.example.invalid/vi123456789/master.m3u8"
    );
    assert_eq!(
        resolved_video.filename.as_deref(),
        Some("123456789_Official Trailer.mp4")
    );

    let gone = host
        .check_online("https://www.imdb.com/video/imdb/vi999999999")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn imdb_media_index_decrypts_every_page() {
    let host = catalog_host(
        &["imdb-media"],
        &plugin_replay("decrypters/imdb-media/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.imdb.com/title/tt0111161/mediaindex")
        .await
        .expect("decrypt media index");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("The Shawshank Redemption")
    );
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.imdb.com/title/tt0111161/mediaviewer/rm4104952064",
            "https://www.imdb.com/title/tt0111161/mediaviewer/rm4104952065",
            "https://www.imdb.com/title/tt0111161/mediaviewer/rm4104952067",
            "https://www.imdb.com/title/tt0111161/mediaviewer/rm4104952066",
        ]
    );
    assert_eq!(
        decrypted.links[2].filename.as_deref(),
        Some("The Shawshank Redemption_4104952067_Brooks.jpg")
    );

    let empty = host
        .decrypt_links("https://www.imdb.com/title/tt9999999/mediaindex")
        .await;
    assert!(
        matches!(empty, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{empty:?}"
    );

    let videos = host
        .decrypt_links("https://www.imdb.com/title/tt0111161/videogallery")
        .await
        .expect("decrypt video gallery");
    assert_eq!(
        videos.links[0].url,
        "https://www.imdb.com/video/imdb/vi123456789"
    );
    assert_eq!(videos.links.len(), 1);
}

#[tokio::test]
async fn slideshare_falls_back_to_the_sd_video() {
    let host = catalog_host(
        &["slideshare"],
        &plugin_replay("hosters/slideshare/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.slideshare.net/sampleuser/sample-deck-video")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample video deck.mp4"));

    let video = host
        .resolve_download("https://www.slideshare.net/sampleuser/sample-deck-video")
        .await
        .expect("resolve video");
    assert_eq!(
        video.url,
        "https://media.example.invalid/160818dataanalytics-video-SD.mp4"
    );
    assert_eq!(video.filename.as_deref(), Some("Sample video deck.mp4"));

    let document = host
        .resolve_download("https://www.slideshare.net/sampleuser/sample-document")
        .await;
    assert!(
        matches!(document, Err(PluginError::Execution(ref m)) if m.contains("account")),
        "{document:?}"
    );

    let gone = host
        .check_online("https://www.slideshare.net/goneuser/gone-deck")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn slideshare_slides_decrypts_the_best_renditions() {
    let host = catalog_host(
        &["slideshare-slides"],
        &plugin_replay("decrypters/slideshare-slides/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://de.slideshare.net/sampleuser/sample-document")
        .await
        .expect("decrypt slides");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample document"));
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.example.invalid/slide-1-2048.jpg",
            "https://media.example.invalid/slide-2-638.jpg",
        ]
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Sample document-1.jpg")
    );

    let gone = host
        .decrypt_links("https://www.slideshare.net/goneuser/gone-deck")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn spiegel_decrypts_videos_galleries_and_short_urls() {
    let host = catalog_host(
        &["spiegel"],
        &plugin_replay("decrypters/spiegel/replay.json"),
    )
    .await;

    let video = host
        .decrypt_links("https://www.spiegel.de/kultur/sample-article-a-1234567.html")
        .await
        .expect("decrypt video");
    let urls: Vec<&str> = video.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://cdn.example.invalid/v1.mp4",
            "https://cdn.example.invalid/v2.mp4",
        ]
    );
    assert_eq!(
        video.links[0].filename.as_deref(),
        Some("2023-11-14_Sample clip_hoch.mp4")
    );

    let gallery = host
        .decrypt_links("https://www.spiegel.de/fotostrecke/sample-gallery-123456.html")
        .await
        .expect("decrypt gallery");
    assert_eq!(gallery.package_name.as_deref(), Some("sample gallery"));
    let urls: Vec<&str> = gallery.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.example.invalid/g1.jpg",
            "https://media.example.invalid/g2.jpg",
        ]
    );
    assert_eq!(
        gallery.links[1].filename.as_deref(),
        Some("sample gallery-2.jpg")
    );

    let short = host
        .decrypt_links("https://spon.de/abC12")
        .await
        .expect("decrypt short url");
    assert_eq!(
        short.links[0].url,
        "https://www.spiegel.de/kultur/sample-article-a-1234567.html"
    );

    let gone = host
        .decrypt_links("https://www.spiegel.de/kultur/gone-a-9999999.html")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn bilibili_video_decrypts_progressive_parts() {
    let host = catalog_host(
        &["bilibili-video"],
        &plugin_replay("decrypters/bilibili-video/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.bilibili.com/video/BV1xx411c7mD")
        .await
        .expect("decrypt video");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample video"));
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://upos-sz-mirrorcoso1.bilivideo.com/upgcxcode/sample-1.mp4",
            "https://upos-sz-mirrorcoso1.bilivideo.com/upgcxcode/sample-2.mp4",
        ]
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Sample video P1 Part A.mp4")
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("Sample video P2 Part B.mp4")
    );
    assert_eq!(decrypted.links[0].size_bytes, Some(2048));

    let dash = host
        .decrypt_links("https://www.bilibili.com/video/BV1dashonly1")
        .await;
    assert!(
        matches!(dash, Err(PluginError::Execution(ref m)) if m.contains("needs DASH")),
        "{dash:?}"
    );

    let gone = host
        .decrypt_links("https://www.bilibili.com/video/BV1missing99")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn bilibili_cdn_downloads_need_the_referer() {
    let host = catalog_host(
        &["bilibili-cdn"],
        &plugin_replay("hosters/bilibili-cdn/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://upos-sz-mirrorcoso1.bilivideo.com/upgcxcode/sample-1.mp4")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-1.mp4"));
    assert_eq!(online.size_bytes, Some(2048));

    let resolved = host
        .resolve_download("https://upos-sz-mirrorcoso1.bilivideo.com/upgcxcode/sample-1.mp4")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.headers.get("Referer").map(String::as_str),
        Some("https://www.bilibili.com/")
    );

    let gone = host
        .check_online("https://upos-sz-mirrorcoso1.bilivideo.com/upgcxcode/gone-1.mp4")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn dailymotion_decrypts_videos_short_urls_and_playlists() {
    let host = catalog_host(
        &["dailymotion"],
        &plugin_replay("decrypters/dailymotion/replay.json"),
    )
    .await;

    let single = host
        .decrypt_links("https://www.dailymotion.com/video/x8abc12")
        .await
        .expect("decrypt video");
    assert_eq!(single.package_name.as_deref(), Some("Sample clip"));
    assert_eq!(
        single.links[0].url,
        "https://cdn.example.invalid/hls/master.m3u8"
    );
    assert_eq!(single.links[0].filename.as_deref(), Some("Sample clip.mp4"));

    let short = host
        .decrypt_links("https://dai.ly/x8abc12")
        .await
        .expect("decrypt short url");
    assert_eq!(
        short.links[0].url,
        "https://cdn.example.invalid/hls/master.m3u8"
    );

    let playlist = host
        .decrypt_links("https://www.dailymotion.com/playlist/x7sample")
        .await
        .expect("decrypt playlist");
    assert_eq!(playlist.package_name.as_deref(), Some("Sample playlist"));
    let urls: Vec<&str> = playlist.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://cdn.example.invalid/hls/master.m3u8",
            "https://cdn.example.invalid/hls/second.m3u8",
        ]
    );

    let gone = host
        .decrypt_links("https://www.dailymotion.com/video/x8gone99")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn imgur_decrypts_albums_galleries_and_single_images() {
    let host = catalog_host(&["imgur"], &plugin_replay("decrypters/imgur/replay.json")).await;

    let album = host
        .decrypt_links("https://imgur.com/a/a1B2c3D")
        .await
        .expect("decrypt album");
    let urls: Vec<&str> = album.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://i.imgur.com/aa11bb2.jpg",
            "https://i.imgur.com/cc33dd4.gif",
            "https://i.imgur.com/ee55ff6.png",
        ]
    );
    assert_eq!(
        album.links[0].filename.as_deref(),
        Some("aa11bb2_First.jpg")
    );
    assert_eq!(album.links[0].size_bytes, Some(12345));

    let gallery = host
        .decrypt_links("https://imgur.com/gallery/g1H2i3J")
        .await
        .expect("decrypt gallery");
    assert_eq!(gallery.links[0].url, "https://i.imgur.com/gg77hh8.mp4");

    let single_gallery = host
        .decrypt_links("https://imgur.com/gallery/s9T8u7V")
        .await
        .expect("decrypt single-image gallery");
    assert_eq!(
        single_gallery.links[0].url,
        "https://i.imgur.com/kk99ll0.jpg"
    );

    let image = host
        .decrypt_links("https://imgur.com/zz00yy1")
        .await
        .expect("decrypt gifv page");
    assert_eq!(image.links[0].url, "https://i.imgur.com/mm22nn3.mp4");

    let gone = host.decrypt_links("https://imgur.com/gone456").await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn imgur_cdn_checks_sizes() {
    let host = catalog_host(
        &["imgur-cdn"],
        &plugin_replay("hosters/imgur-cdn/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://i.imgur.com/aa11bb2.jpg")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("aa11bb2.jpg"));
    assert_eq!(online.size_bytes, Some(12345));

    let gone = host
        .check_online("https://i.imgur.com/removed1.jpg")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn twitch_resolves_vods_and_clips() {
    let host = catalog_host(&["twitch"], &plugin_replay("hosters/twitch/replay.json")).await;

    let vod = host
        .resolve_download("https://www.twitch.tv/videos/1234567890")
        .await
        .expect("resolve vod");
    assert!(
        vod.url
            .starts_with("https://usher.ttvnw.net/vod/1234567890.m3u8?allow_source=true"),
        "{}",
        vod.url
    );
    assert!(vod.url.contains("nauthsig=sig123"), "{}", vod.url);
    assert_eq!(vod.filename.as_deref(), Some("Sample stream rerun.mp4"));

    let clip = host
        .resolve_download("https://clips.twitch.tv/AwesomeClipSlug")
        .await
        .expect("resolve clip");
    assert_eq!(
        clip.url,
        "https://clips.example.invalid/AwesomeClipSlug.mp4"
    );
    assert_eq!(clip.filename.as_deref(), Some("A very nice play.mp4"));

    let gone = host
        .resolve_download("https://www.twitch.tv/videos/9999999999")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );

    let missing_clip = host
        .resolve_download("https://clips.twitch.tv/MissingClipSlug")
        .await;
    assert!(
        matches!(missing_clip, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing_clip:?}"
    );
}

#[tokio::test]
async fn ntv_prefers_progressive_and_reports_drm_as_offline() {
    let host = catalog_host(&["ntv"], &plugin_replay("hosters/ntv/replay.json")).await;

    let online = host
        .check_online(
            "https://www.n-tv.de/mediathek/videos/politik/Sample-clip-article23584866.html",
        )
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2025-10-31__n-tv_Sample clip.mp4")
    );

    let progressive = host
        .resolve_download(
            "https://www.n-tv.de/mediathek/videos/politik/Sample-clip-article23584866.html",
        )
        .await
        .expect("resolve progressive");
    assert_eq!(
        progressive.url,
        "https://video.example.invalid/ContentPoolSample_1506251137.mp4"
    );
    assert!(!progressive.hls);

    let hls = host
        .resolve_download(
            "https://www.n-tv.de/mediathek/magazine/politik/Hls-clip-article23584867.html",
        )
        .await
        .expect("resolve hls");
    assert_eq!(
        hls.url,
        "http://video.n-tv.de/apple/ContentPoolHls_1506251137.m3u8"
    );
    assert_eq!(
        hls.filename.as_deref(),
        Some("2025-10-31__n-tv_HLS clip.mp4")
    );

    let drm = host
        .check_online(
            "https://www.n-tv.de/mediathek/sendungen/RTLplus/Drm-clip-article20787496.html",
        )
        .await
        .expect("check drm");
    assert_eq!(drm.state, OnlineState::Offline);

    let gone = host
        .check_online("https://www.n-tv.de/mediathek/videos/politik/Gone-article1.html")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn redditmedia_embed_returns_the_embedded_media() {
    let host = catalog_host(
        &["redditmedia-embed"],
        &plugin_replay("decrypters/redditmedia-embed/replay.json"),
    )
    .await;

    let iframe = host
        .decrypt_links("https://www.redditmedia.com/mediaembed/iframe1")
        .await
        .expect("decrypt iframe");
    let urls: Vec<&str> = iframe.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(urls, ["https://player.example.invalid/embed/abc123"]);

    let video = host
        .decrypt_links("https://www.redditmedia.com/mediaembed/video1")
        .await
        .expect("decrypt video");
    let urls: Vec<&str> = video.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(urls, ["https://media.example.invalid/clip/preview.mp4"]);

    let gone = host
        .decrypt_links("https://www.redditmedia.com/mediaembed/gone1")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn suno_resolves_the_audio_file() {
    let host = catalog_host(&["suno"], &plugin_replay("hosters/suno/replay.json")).await;

    let online = host
        .check_online("https://suno.com/song/11111111-2222-4333-8444-555555555555")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Song.mp3"));

    let resolved = host
        .resolve_download("https://suno.com/song/11111111-2222-4333-8444-555555555555")
        .await
        .expect("resolve song");
    assert_eq!(
        resolved.url,
        "https://cdn1.example.invalid/audio/sample-song.mp3"
    );

    let fallback = host
        .resolve_download("https://suno.com/song/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")
        .await
        .expect("resolve fallback");
    assert_eq!(
        fallback.url,
        "https://cdn1.suno.ai/aaaaaaaabbbb4ccc8dddeeeeeeeeeeee.mp3"
    );

    let gone = host
        .check_online("https://suno.com/song/99999999-8888-4777-8666-555555555555")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn nicovideo_resolves_the_domand_stream() {
    let host = catalog_host(
        &["nicovideo"],
        &plugin_replay("hosters/nicovideo/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.nicovideo.jp/watch/sm9")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample video.mp4"));

    let stream = host
        .resolve_download("https://www.nicovideo.jp/watch/sm9")
        .await
        .expect("resolve stream");
    assert_eq!(
        stream.url,
        "https://delivery.example.invalid/sm9/sample.m3u8?session=abc"
    );

    let gone = host
        .check_online("https://www.nicovideo.jp/watch/sm404000")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);

    let geo = host
        .resolve_download("https://www.nicovideo.jp/watch/so39439590")
        .await;
    assert!(
        matches!(geo, Err(PluginError::Execution(ref m)) if m.contains("geo-blocked")),
        "{geo:?}"
    );
}

#[tokio::test]
async fn nicovideo_playlist_lists_the_videos() {
    let host = catalog_host(
        &["nicovideo-playlist"],
        &plugin_replay("decrypters/nicovideo-playlist/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.nicovideo.jp/mylist/12345678")
        .await
        .expect("decrypt mylist");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample list"));
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.nicovideo.jp/watch/sm9",
            "https://www.nicovideo.jp/watch/sm10"
        ]
    );

    let private = host
        .decrypt_links("https://www.nicovideo.jp/mylist/99999999")
        .await;
    assert!(
        matches!(private, Err(PluginError::Execution(ref m)) if m.contains("private")),
        "{private:?}"
    );
}

#[tokio::test]
async fn abc_net_au_collects_audio_and_video() {
    let host = catalog_host(
        &["abc-net-au"],
        &plugin_replay("decrypters/abc-net-au/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.abc.net.au/news/2024-01-01/sample-story/12345678")
        .await
        .expect("decrypt story");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Story"));
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.example.invalid/audio/sample-64k.mp3",
            "https://media.example.invalid/audio/sample-128k.mp3",
            "https://media.example.invalid/video/sample-1000k.mp4",
            "https://media.example.invalid/external-clip"
        ]
    );
    assert_eq!(
        decrypted.links[2].filename.as_deref(),
        Some("Sample video720p.mp4")
    );

    let single = host
        .decrypt_links("https://www.abc.net.au/listen/programs/sample-program/only-audio")
        .await
        .expect("decrypt single audio");
    assert_eq!(single.package_name.as_deref(), Some("Only audio"));

    let gone = host
        .decrypt_links("https://www.abc.net.au/news/2024-01-01/gone/00000000")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn br_de_podcast_lists_episodes_and_single_episode_audio() {
    let host = catalog_host(
        &["br-de-podcast"],
        &plugin_replay("decrypters/br-de-podcast/replay.json"),
    )
    .await;

    let overview = host
        .decrypt_links("https://www.br.de/mediathek/podcast/pumuckl/alle/830")
        .await
        .expect("decrypt podcast");
    assert_eq!(overview.package_name.as_deref(), Some("Pumuckl"));
    let urls: Vec<&str> = overview.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://audio.example.invalid/pumuckl/katze.mp3",
            "https://audio.example.invalid/pumuckl/hund.mp3"
        ]
    );
    assert_eq!(overview.links[0].size_bytes, Some(1_234_567));

    let episode = host
        .decrypt_links("https://www.br.de/mediathek/podcast/pumuckl/pumuckl-und-die-katze/2019744")
        .await
        .expect("decrypt episode");
    let urls: Vec<&str> = episode.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(urls, ["https://audio.example.invalid/pumuckl/katze.mp3"]);

    let gone = host
        .decrypt_links("https://www.br.de/mediathek/podcast/pumuckl/pumuckl-gone/2019999")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn redbull_lists_hls_qualities() {
    let host = catalog_host(
        &["redbull"],
        &plugin_replay("decrypters/redbull/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.redbull.com/de-de/episodes/sample-episode")
        .await
        .expect("decrypt episode");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("Sample episode - S01E03 - A sample show")
    );
    let urls: Vec<&str> = decrypted.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.example.invalid/hls/sample-episode/sample-720.m3u8",
            "https://media.example.invalid/hls/sample-episode/sample-360.m3u8"
        ]
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Sample episode - S01E03 - A sample show_720p.mp4")
    );

    let gone = host
        .decrypt_links("https://www.redbull.com/de-de/films/gone-film")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn audiomack_reports_missing_songs_as_offline() {
    let host = catalog_host(
        &["audiomack"],
        &plugin_replay("hosters/audiomack/replay.json"),
    )
    .await;

    let gone = host
        .check_online("https://audiomack.com/missing/song/gone")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);

    let removed = host
        .check_online("https://audiomack.com/removed/song/track")
        .await
        .expect("check removed");
    assert_eq!(removed.state, OnlineState::Offline);

    let album = catalog_host(
        &["audiomack-list"],
        &plugin_replay("decrypters/audiomack-list/replay.json"),
    )
    .await;
    let missing = album
        .decrypt_links("https://audiomack.com/missing/album/gone")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn photobucket_lists_album_images_and_nested_albums() {
    let host = catalog_host(
        &["photobucket-album"],
        &plugin_replay("decrypters/photobucket-album/replay.json"),
    )
    .await;

    let album = host
        .decrypt_links("https://photobucket.com/u/sampleuser/a/aaaa-1111")
        .await
        .expect("decrypt album");
    assert_eq!(
        album.package_name.as_deref(),
        Some("sampleuser/Sample album")
    );
    let urls: Vec<&str> = album.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.example.invalid/album/first.jpg",
            "https://media.example.invalid/album/second.jpg",
            "https://photobucket.com/u/sampleuser/a/cccc-2222"
        ]
    );
    assert_eq!(album.links[0].filename.as_deref(), Some("first.jpg"));
    assert_eq!(album.links[1].size_bytes, Some(4321));

    let user = host
        .decrypt_links("https://photobucket.com/u/sampleuser")
        .await
        .expect("decrypt user");
    let urls: Vec<&str> = user.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://photobucket.com/u/sampleuser/a/aaaa-1111",
            "https://photobucket.com/u/sampleuser/a/dddd-3333"
        ]
    );

    let gone = host
        .decrypt_links("https://photobucket.com/u/sampleuser/a/bbbb-1111")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn tf1_resolves_the_webhtml_hls_master() {
    let host = catalog_host(&["tf1"], &plugin_replay("hosters/tf1/replay.json")).await;

    let online = host
        .check_online("https://www.tf1.fr/sample-show/videos/sample-episode.html")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Episode.mp4"));

    let resolved = host
        .resolve_download("https://www.tf1.fr/sample-show/videos/sample-episode.html")
        .await
        .expect("resolve");
    assert!(resolved.url.contains("master.m3u8"), "{}", resolved.url);
    assert_eq!(resolved.filename.as_deref(), Some("Sample Episode.mp4"));

    let gone = host
        .check_online("https://www.tf1.fr/gone-show/videos/gone-episode.html")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn raiplay_decrypts_videos_and_episode_lists() {
    let host = catalog_host(
        &["raiplay"],
        &plugin_replay("decrypters/raiplay/replay.json"),
    )
    .await;

    let video = host
        .decrypt_links("https://www.raiplay.it/video/2026/11/sample-video.html")
        .await
        .expect("decrypt video");
    assert_eq!(
        video.package_name.as_deref(),
        Some("Sample Show - 30/11/2026")
    );
    assert_eq!(video.links.len(), 1);
    assert_eq!(
        video.links[0].url,
        "https://media.example.invalid/rai/sample.mp4"
    );
    assert!(
        video.links[0]
            .filename
            .as_deref()
            .is_some_and(|n| n.starts_with("2026-11-30_raitv_Sample Show"))
    );

    let show = host
        .decrypt_links("https://www.raiplay.it/programmi/sample-show")
        .await
        .expect("decrypt show");
    assert_eq!(show.package_name.as_deref(), Some("sample-show"));
    assert_eq!(show.links.len(), 1);
    assert_eq!(
        show.links[0].url,
        "https://www.raiplay.it/video/2026/11/sample-video.html"
    );

    let gone = host
        .decrypt_links("https://www.raiplay.it/video/2026/11/gone-video.html")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn reverbnation_lists_artist_songs() {
    let host = catalog_host(
        &["reverbnation-list"],
        &plugin_replay("decrypters/reverbnation-list/replay.json"),
    )
    .await;

    let songs = host
        .decrypt_links("https://www.reverbnation.com/sampleartist/songs")
        .await
        .expect("decrypt songs");
    assert_eq!(songs.package_name.as_deref(), Some("sampleartist"));
    let urls: Vec<&str> = songs.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.reverbnation.com/sampleartist/song/111-first-song",
            "https://www.reverbnation.com/sampleartist/song/222-second-song"
        ]
    );
    assert_eq!(
        songs.links[0].filename.as_deref(),
        Some("Sample Artist - First Song.mp3")
    );

    let gone = host
        .decrypt_links("https://www.reverbnation.com/goneartist/songs")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn reverbnation_hoster_resolves_the_primary_song() {
    let host = catalog_host(
        &["reverbnation"],
        &plugin_replay("hosters/reverbnation/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.reverbnation.com/sampleartist/song/111-first-song")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Artist - First Song.mp3")
    );
    assert_eq!(online.size_bytes, Some(2_949_120));

    let resolved = host
        .resolve_download("https://www.reverbnation.com/sampleartist/song/111-first-song")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://audio.example.invalid/songs/first.mp3"
    );

    let gone = host
        .check_online("https://www.reverbnation.com/sampleartist/song/999-gone-song")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn svt_returns_the_hls_master_and_rejects_live() {
    let host = catalog_host(&["svt"], &plugin_replay("hosters/svt/replay.json")).await;

    let online = host
        .check_online("https://www.svtplay.se/sample-program")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2026-12-01_svtplay_Sample ProgramEpisode One.mp4")
    );

    let resolved = host
        .resolve_download("https://www.svtplay.se/sample-program")
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://svt.example.invalid/vod/master.m3u8");

    let live = host
        .resolve_download("https://www.svtplay.se/live-program")
        .await;
    assert!(
        matches!(live, Err(PluginError::Execution(ref m)) if m.contains("livestreams")),
        "{live:?}"
    );

    let gone = host
        .check_online("https://www.svtplay.se/gone-program")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn rtbf_uses_the_embed_player_data() {
    let host = catalog_host(&["rtbf"], &plugin_replay("decrypters/rtbf/replay.json")).await;

    let decrypted = host
        .decrypt_links("https://www.rtbf.be/auvio/detail_sample-video?id=123456")
        .await
        .expect("decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://rtbf.example.invalid/master.m3u8"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("2024-11-01_Sample Video-Episode.mp4")
    );

    let gone = host
        .decrypt_links("https://www.rtbf.be/auvio/detail_gone-video?id=999999")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn ivoox_resolves_the_listen_url_and_estimates_size() {
    let host = catalog_host(&["ivoox"], &plugin_replay("hosters/ivoox/replay.json")).await;

    let online = host
        .check_online("https://www.ivoox.com/sample-audios-mp3_rf_12345678_1.html")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Podcast.mp3"));
    assert_eq!(online.size_bytes, Some(9_265_152));

    let resolved = host
        .resolve_download("https://www.ivoox.com/sample-audios-mp3_rf_12345678_1.html")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://www.ivoox.com/listen/12345678_sample.mp3"
    );

    let gone = host
        .check_online("https://www.ivoox.com/gone-audios-mp3_rf_99999999_1.html")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn bitchute_resolves_through_the_two_apis() {
    let host = catalog_host(
        &["bitchute"],
        &plugin_replay("hosters/bitchute/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.bitchute.com/video/AbCdEf123456")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Video.mp4"));

    let resolved = host
        .resolve_download("https://www.bitchute.com/video/AbCdEf123456")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://bitchute.example.invalid/media/sample.mp4"
    );

    let gone = host
        .check_online("https://www.bitchute.com/video/GoneGone1234")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn bitchute_channel_paginates_the_video_api() {
    let host = catalog_host(
        &["bitchute-channel"],
        &plugin_replay("decrypters/bitchute-channel/replay.json"),
    )
    .await;

    let channel = host
        .decrypt_links("https://www.bitchute.com/channel/samplechannel")
        .await
        .expect("decrypt channel");
    assert_eq!(channel.package_name.as_deref(), Some("Sample Channel"));
    let urls: Vec<&str> = channel.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.bitchute.com/video/AbCdEf123456",
            "https://www.bitchute.com/video/GhIjKl789012"
        ]
    );
    assert_eq!(
        channel.links[0].filename.as_deref(),
        Some("First Video.mp4")
    );

    let gone = host
        .decrypt_links("https://www.bitchute.com/channel/gonechannel")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn cspan_prefers_the_embedded_content_url() {
    let host = catalog_host(&["cspan"], &plugin_replay("hosters/cspan/replay.json")).await;

    let online = host
        .check_online("https://www.c-span.org/video/?123456-1/sample-program")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2026-05-01_Sample Program.mp4")
    );

    let resolved = host
        .resolve_download("https://www.c-span.org/video/?123456-1/sample-program")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://m3u8-1.c-spanvideo.org/program/program.123456.m3u8"
    );

    let gone = host
        .check_online("https://www.c-span.org/video/?999999-1/gone-program")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn arte_uses_the_player_config_stream() {
    let host = catalog_host(&["arte"], &plugin_replay("hosters/arte/replay.json")).await;

    let online = host
        .check_online("https://www.arte.tv/de/videos/122709-001-A/sample-video/")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2026-05-18_arte_Money (1_12) - Die Erfindung des Geldes.mp4")
    );

    let resolved = host
        .resolve_download("https://www.arte.tv/de/videos/122709-001-A/sample-video/")
        .await
        .expect("resolve");
    assert!(resolved.url.contains("XQ+KS+CHEV1"), "{}", resolved.url);

    let gone = host
        .check_online("https://www.arte.tv/de/videos/122709-999-A/gone-video/")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);

    let geo = host
        .check_online("https://www.arte.tv/de/videos/122709-002-A/geo-video/")
        .await
        .expect_err("geo-blocked arte video should fail");
    assert!(
        matches!(geo, PluginError::Execution(ref m) if m.contains("blocked")),
        "{geo:?}"
    );
}

#[tokio::test]
async fn arte_collection_walks_season_playlists() {
    let host = catalog_host(
        &["arte-collection"],
        &plugin_replay("decrypters/arte-collection/replay.json"),
    )
    .await;

    let collection = host
        .decrypt_links("https://www.arte.tv/de/videos/RC-028047/sample-collection/")
        .await
        .expect("decrypt collection");
    assert_eq!(
        collection.package_name.as_deref(),
        Some("Sample Collection")
    );
    let urls: Vec<&str> = collection.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.arte.tv/de/videos/120933-001-A/sample-one/",
            "https://www.arte.tv/de/videos/120933-002-A/sample-two/"
        ]
    );

    let gone = host
        .decrypt_links("https://www.arte.tv/de/videos/RC-000000/gone/")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn coub_resolves_the_share_mp4() {
    let host = catalog_host(&["coub"], &plugin_replay("hosters/coub/replay.json")).await;

    let online = host
        .check_online("https://coub.com/view/6pwo6")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2015-06-03_Arctic Glacier collapses.mp4")
    );

    let resolved = host
        .resolve_download("https://coub.com/view/6pwo6")
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://coub.example.invalid/coub/sample.mp4");

    let gone = host
        .check_online("https://coub.com/view/gone123")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn coub_channel_skips_recoubs() {
    let host = catalog_host(
        &["coub-channel"],
        &plugin_replay("decrypters/coub-channel/replay.json"),
    )
    .await;

    let channel = host
        .decrypt_links("https://coub.com/amigo.crn")
        .await
        .expect("decrypt channel");
    assert_eq!(channel.package_name.as_deref(), Some("amigo.crn"));
    assert_eq!(channel.links.len(), 1);
    assert_eq!(channel.links[0].url, "https://coub.com/view/abc123");
    assert_eq!(
        channel.links[0].filename.as_deref(),
        Some("2020-01-02_First Coub.mp4")
    );

    let gone = host.decrypt_links("https://coub.com/gone-channel").await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn vimeopro_decrypts_portfolios_and_single_videos() {
    let host = catalog_host(
        &["vimeopro-list"],
        &plugin_replay("decrypters/vimeopro-list/replay.json"),
    )
    .await;

    let portfolio = host
        .decrypt_links("https://vimeopro.com/acme/demo")
        .await
        .expect("decrypt portfolio");
    let urls: Vec<&str> = portfolio.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://player.vimeo.com/video/11111111?portfolio_id=999",
            "https://player.vimeo.com/video/22222222?portfolio_id=999",
        ]
    );

    let single = host
        .decrypt_links("https://vimeopro.com/acme/demo/video/69901718")
        .await
        .expect("decrypt single video");
    assert_eq!(
        single.links[0].url,
        "https://player.vimeo.com/video/69901718?h=abc&portfolio_id=999"
    );

    let gone = host.decrypt_links("https://vimeopro.com/acme/gone").await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn cracked_hoster_resolves_the_direct_mp4() {
    let host = catalog_host(&["cracked"], &plugin_replay("hosters/cracked/replay.json")).await;

    let online = host
        .check_online("https://www.cracked.com/video_23456_own-host.html")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.mp4"));

    let resolved = host
        .resolve_download("https://www.cracked.com/video_23456_own-host.html")
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/cracked/clip.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Clip.mp4"));

    let gone = host
        .check_online("https://www.cracked.com/video_99999_gone.html")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn cracked_decrypter_handles_youtube_and_own_host_videos() {
    let host = catalog_host(
        &["cracked-video"],
        &plugin_replay("decrypters/cracked-video/replay.json"),
    )
    .await;

    let youtube = host
        .decrypt_links("https://www.cracked.com/video_12345_funny-clip.html")
        .await
        .expect("decrypt youtube");
    assert_eq!(
        youtube.links[0].url,
        "http://www.youtube.com/embed/abc123XYZ"
    );

    let own = host
        .decrypt_links("https://www.cracked.com/video_23456_own-host.html")
        .await
        .expect("decrypt own host");
    assert_eq!(
        own.links[0].url,
        "https://www.cracked.com/video_23456_own-host.html"
    );

    let gone = host
        .decrypt_links("https://www.cracked.com/video_99999_gone.html")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn jamendo_resolves_the_mp3_download() {
    let host = catalog_host(&["jamendo"], &plugin_replay("hosters/jamendo/replay.json")).await;

    let online = host
        .check_online("https://www.jamendo.com/track/1234567")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Song.mp3"));

    let resolved = host
        .resolve_download("https://www.jamendo.com/track/1234567")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/jamendo/1234567.mp3"
    );

    let gone = host
        .check_online("https://www.jamendo.com/track/7654321")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
    let gone = host
        .resolve_download("https://www.jamendo.com/track/7654321")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn hearthis_prefers_the_official_download_over_the_stream() {
    let host = catalog_host(
        &["hearthis"],
        &plugin_replay("hosters/hearthis/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://hearthis.at/sampleartist/sample-track/")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Track.mp3"));
    assert_eq!(online.size_bytes, Some(18_874_368));

    let resolved = host
        .resolve_download("https://hearthis.at/sampleartist/sample-track/")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/hearthis/official.mp3"
    );

    let locked = host
        .resolve_download("https://hearthis.at/sampleartist/locked-track/")
        .await
        .expect("resolve locked");
    assert_eq!(
        locked.url,
        "https://cdn.example.invalid/hearthis/locked-stream.mp3"
    );

    let gone = host
        .check_online("https://hearthis.at/sampleartist/vanished/")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn vocaroo_resolves_the_media_mp3() {
    let host = catalog_host(&["vocaroo"], &plugin_replay("hosters/vocaroo/replay.json")).await;

    let online = host
        .check_online("https://vocaroo.com/abc123")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("abc123.mp3"));
    assert_eq!(online.size_bytes, Some(12_345));

    let resolved = host
        .resolve_download("https://vocaroo.com/abc123")
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://media1.vocaroo.com/mp3/abc123");

    let gone = host
        .check_online("https://vocaroo.com/gone999")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
    let gone = host.resolve_download("https://vocaroo.com/gone999").await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn mixlr_decrypts_saved_broadcasts_and_showreels() {
    let host = catalog_host(&["mixlr"], &plugin_replay("decrypters/mixlr/replay.json")).await;

    let saved = host
        .decrypt_links("https://mixlr.com/sampleartist/sample-show")
        .await
        .expect("decrypt broadcast");
    assert_eq!(saved.package_name.as_deref(), Some("Sample Show"));
    assert_eq!(saved.links.len(), 1);
    assert_eq!(
        saved.links[0].url,
        "https://cdn.example.invalid/mixlr/show.mp3"
    );
    assert_eq!(
        saved.links[0].filename.as_deref(),
        Some("sampleartist - 2024-05-01 Sample Show 2.mp3")
    );

    let showreel = host
        .decrypt_links("https://mixlr.com/sampleartist/showreel")
        .await
        .expect("decrypt showreel");
    assert_eq!(showreel.package_name.as_deref(), Some("Archived Shows"));
    assert_eq!(showreel.links.len(), 2);
    assert_eq!(
        showreel.links[0].filename.as_deref(),
        Some("sampleartist - 2024-04-01 First Show.mp3")
    );
    assert_eq!(
        showreel.links[1].filename.as_deref(),
        Some("sampleartist - 2024-04-02 Second Show.mp3")
    );

    let gone = host
        .decrypt_links("https://mixlr.com/sampleartist/missing-show")
        .await;
    assert!(
        matches!(gone, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{gone:?}"
    );
}

#[tokio::test]
async fn yapfiles_resolves_the_hq_file() {
    let host = catalog_host(
        &["yapfiles"],
        &plugin_replay("hosters/yapfiles/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://www.yapfiles.ru/show/1234/abcdef0123456789abcdef0123456789.mp4.html")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Clip.mp4"));
    assert_eq!(online.size_bytes, Some(13_107_200));

    let resolved = host
        .resolve_download(
            "https://www.yapfiles.ru/show/1234/abcdef0123456789abcdef0123456789.mp4.html",
        )
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://www.yapfiles.ru/files/1234/abcdef0123456789abcdef0123456789.mp4?hq=1&token=abcd1234"
    );

    let gone = host
        .check_online("https://www.yapfiles.ru/show/9999/ffffffffffffffffffffffffffffffff.mp4.html")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn eltrece_returns_the_hls_master() {
    let host = catalog_host(&["eltrece"], &plugin_replay("hosters/eltrece/replay.json")).await;

    let online = host
        .check_online("https://www.eltrecetv.com.ar/videos/sample-show-12345")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Show - Episode One.mp4")
    );

    let resolved = host
        .resolve_download("https://www.eltrecetv.com.ar/videos/sample-show-12345")
        .await
        .expect("resolve");
    assert_eq!(
        resolved.url,
        "https://cdn.example.invalid/eltrece/master.m3u8"
    );
    assert!(!resolved.hls);

    let gone = host
        .check_online("https://www.eltrecetv.com.ar/videos/gone-99999")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}

#[tokio::test]
async fn bibeltv_picks_the_best_mp4_edition() {
    let host = catalog_host(&["bibeltv"], &plugin_replay("hosters/bibeltv/replay.json")).await;

    let online = host
        .check_online("https://www.bibeltv.de/mediathek/videos/sample-video-12345")
        .await
        .expect("check online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Bibel Video.mp4"));

    let resolved = host
        .resolve_download("https://www.bibeltv.de/mediathek/videos/sample-video-12345")
        .await
        .expect("resolve");
    assert_eq!(resolved.url, "https://cdn.example.invalid/bibeltv/hd.mp4");
    assert!(!resolved.hls);

    let gone = host
        .check_online("https://www.bibeltv.de/mediathek/videos/missing-video-99999")
        .await
        .expect("check offline");
    assert_eq!(gone.state, OnlineState::Offline);
}
