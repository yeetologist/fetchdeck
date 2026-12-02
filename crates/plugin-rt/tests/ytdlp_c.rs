//! Replay tests for the wave-14 batch C media plugins (`VideoPress`, Rozhlas, ARD Audiothek,
//! `WorldStarHipHop`, Apple Trailers, Wikimedia Commons, Google Drive, `3Q SDN`, `FC2`, Myspace,
//! `my.mail.ru`, BFI Player, Video Mediaset); fixtures are anonymised per ADR-026.

#[path = "support/replay.rs"]
mod support;

use fetchdeck_plugin_rt::{OnlineState, PluginError};
use support::{catalog_host, plugin_replay};

#[tokio::test]
async fn videopress_online_resolve_and_missing() {
    let host = catalog_host(
        &["videopress"],
        &plugin_replay("hosters/videopress/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://videopress.com/v/AbCd1234")
        .await
        .expect("videopress check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample & clip.mp4"));

    let resolved = host
        .resolve_download("https://videopress.com/v/AbCd1234")
        .await
        .expect("videopress resolve_download");
    assert_eq!(resolved.url, "https://cdn.example.invalid/v/video.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample & clip.mp4"));

    let offline = host
        .check_online("https://videopress.com/v/Missing9")
        .await
        .expect("videopress offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn rozhlas_playlist_and_missing() {
    let host = catalog_host(
        &["rozhlas"],
        &plugin_replay("decrypters/rozhlas/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://dvojka.rozhlas.cz/sample-episode-8689401")
        .await
        .expect("rozhlas decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Episode"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://portal.rozhlas.cz/sites/default/files/audios/aaa111.mp3"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Track One_1.mp3")
    );
    assert_eq!(
        decrypted.links[1].url,
        "https://croaod.cz/stream/bbb222.m4a/chunklist.m3u8"
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("Track One_2.m4a")
    );

    let missing = host
        .decrypt_links("https://dvojka.rozhlas.cz/missing-episode-7654321")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn ard_audiothek_episode_and_show() {
    let host = catalog_host(
        &["ardaudiothek"],
        &plugin_replay("decrypters/ardaudiothek/replay.json"),
    )
    .await;

    let episode = host
        .decrypt_links("https://www.ardaudiothek.de/episode/sample-show/sample-episode/12345/")
        .await
        .expect("ard audiothek episode decrypt");
    assert_eq!(episode.package_name.as_deref(), Some("Sample Episode"));
    assert_eq!(episode.links.len(), 1);
    assert_eq!(episode.links[0].url, "https://cdn.example.invalid/high.mp3");
    assert_eq!(
        episode.links[0].filename.as_deref(),
        Some("Sample Episode.mp3")
    );

    let show = host
        .decrypt_links("https://www.ardaudiothek.de/sendung/sample-show/67890/")
        .await
        .expect("ard audiothek show decrypt");
    assert_eq!(show.package_name.as_deref(), Some("Sample Show"));
    assert_eq!(show.links.len(), 2);
    assert_eq!(
        show.links[0].filename.as_deref(),
        Some("1 - Episode One.mp3")
    );
    assert_eq!(
        show.links[1].filename.as_deref(),
        Some("2 - Episode Two.mp3")
    );
}

#[tokio::test]
async fn worldstar_self_hosted_and_missing() {
    let host = catalog_host(
        &["worldstarhiphop"],
        &plugin_replay("decrypters/worldstarhiphop/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://www.worldstarhiphop.com/videos/v/abc123/sample-video-title")
        .await
        .expect("worldstar decrypt");
    assert_eq!(decrypted.links.len(), 1);
    assert_eq!(
        decrypted.links[0].url,
        "https://media.example.invalid/vid/sample.mp4"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Sample Video Title.mp4")
    );

    let missing = host
        .decrypt_links("https://www.worldstarhiphop.com/videos/v/gone999/gone-video")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn apple_trailers_feed_and_missing() {
    let host = catalog_host(
        &["trailers-apple"],
        &plugin_replay("decrypters/trailers-apple/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://trailers.apple.com/trailers/sample-studio/sample-movie/")
        .await
        .expect("apple trailers decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("Sample Movie"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://mov.example.invalid/sample_1080.mov"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("Sample Movie_1080p.mov")
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("Sample Movie_480p.mov")
    );

    let missing = host
        .decrypt_links("https://trailers.apple.com/trailers/sample-studio/missing-movie/")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn wikimedia_commons_file_online_and_missing() {
    let host = catalog_host(
        &["wikimedia-commons"],
        &plugin_replay("hosters/wikimedia-commons/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://commons.wikimedia.org/wiki/File:Example.jpg")
        .await
        .expect("commons check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Example.jpg"));
    assert_eq!(online.size_bytes, Some(9022));

    let resolved = host
        .resolve_download("https://commons.wikimedia.org/wiki/File:Example.jpg")
        .await
        .expect("commons resolve_download");
    assert_eq!(
        resolved.url,
        "https://upload.example.invalid/commons/a/a9/Example.jpg"
    );
    assert_eq!(resolved.filename.as_deref(), Some("Example.jpg"));

    let offline = host
        .check_online("https://commons.wikimedia.org/wiki/File:Missing.jpg")
        .await
        .expect("commons offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn wikimedia_commons_user_gallery_and_missing() {
    let host = catalog_host(
        &["wikimedia-commons-user"],
        &plugin_replay("decrypters/wikimedia-commons-user/replay.json"),
    )
    .await;

    let gallery = host
        .decrypt_links("https://commons.wikimedia.org/wiki/Category:Pictures_by_User:SampleUser")
        .await
        .expect("commons gallery decrypt");
    assert_eq!(gallery.package_name.as_deref(), Some("SampleUser"));
    assert_eq!(gallery.links.len(), 2);
    assert_eq!(
        gallery.links[0].url,
        "https://commons.wikimedia.org/wiki/File:Sample_One.jpg"
    );
    assert_eq!(gallery.links[0].filename.as_deref(), Some("Sample_One.jpg"));
    assert_eq!(gallery.links[0].size_bytes, Some(1_572_864));
    assert_eq!(gallery.links[1].filename.as_deref(), Some("Sample_Two.jpg"));
    assert_eq!(gallery.links[1].size_bytes, Some(2_097_152));

    let missing = host
        .decrypt_links("https://commons.wikimedia.org/wiki/Category:Pictures_by_User:Nobody")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn google_drive_file_document_and_missing() {
    let host = catalog_host(
        &["google-drive"],
        &plugin_replay("hosters/google-drive/replay.json"),
    )
    .await;

    let online = host
        .check_online("https://drive.google.com/file/d/FILEID123/view")
        .await
        .expect("google drive check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample.pdf"));
    assert_eq!(online.size_bytes, Some(1024));

    let resolved = host
        .resolve_download("https://drive.google.com/file/d/FILEID123/view")
        .await
        .expect("google drive resolve_download");
    assert_eq!(
        resolved.url,
        "https://drive.usercontent.example.invalid/download?id=FILEID123&export=download"
    );
    assert_eq!(resolved.filename.as_deref(), Some("sample.pdf"));

    // Google documents are exported without a network call.
    let document = host
        .resolve_download("https://docs.google.com/document/d/DOCID456/edit")
        .await
        .expect("google doc resolve_download");
    assert_eq!(
        document.url,
        "https://docs.google.com/document/d/DOCID456/export?format=docx"
    );
    assert_eq!(document.filename.as_deref(), Some("DOCID456.docx"));

    let offline = host
        .check_online("https://drive.google.com/file/d/MISSING789/view")
        .await
        .expect("google drive offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn three_q_sdn_progressive_and_missing() {
    let host = catalog_host(
        &["threeqsdn"],
        &plugin_replay("decrypters/threeqsdn/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://playout.3qsdn.com/3f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8")
        .await
        .expect("3q sdn decrypt");
    assert_eq!(
        decrypted.package_name.as_deref(),
        Some("2020-01-02_Sample clip")
    );
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://cdn.example.invalid/sample_720.mp4"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("2020-01-02_Sample clip_720p.mp4")
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("2020-01-02_Sample clip_480p.mp4")
    );

    let missing = host
        .decrypt_links("https://playout.3qsdn.com/00000000-0000-0000-0000-000000000000")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn fc2_profile_lists_videos_and_login_required() {
    let host = catalog_host(
        &["fc2-profile"],
        &plugin_replay("decrypters/fc2-profile/replay.json"),
    )
    .await;

    let decrypted = host
        .decrypt_links("https://video.fc2.com/a/account/12345678")
        .await
        .expect("fc2 profile decrypt");
    assert_eq!(decrypted.package_name.as_deref(), Some("SampleUser"));
    assert_eq!(decrypted.links.len(), 2);
    assert_eq!(
        decrypted.links[0].url,
        "https://video.fc2.com/content/AbC123"
    );
    assert_eq!(
        decrypted.links[0].filename.as_deref(),
        Some("SampleUser_First Video.mp4")
    );
    assert_eq!(
        decrypted.links[1].filename.as_deref(),
        Some("SampleUser_Second Video.mp4")
    );

    let login = host
        .decrypt_links("https://video.fc2.com/a/account/99999999")
        .await;
    assert!(
        matches!(login, Err(PluginError::Execution(ref m)) if m.contains("login")),
        "{login:?}"
    );
}

#[tokio::test]
async fn myspace_video_online_resolve_and_missing() {
    let host = catalog_host(
        &["vids-myspace"],
        &plugin_replay("hosters/vids-myspace/replay.json"),
    )
    .await;
    let url = "https://myspace.com/sampleuser/video/sample-video/123456789";

    let online = host.check_online(url).await.expect("myspace check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Video.mp4"));

    let resolved = host
        .resolve_download(url)
        .await
        .expect("myspace resolve_download");
    assert_eq!(resolved.url, "https://media.example.invalid/vid/sample.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video.mp4"));

    let offline = host
        .check_online("https://myspace.com/sampleuser/video/gone-video/999999999")
        .await
        .expect("myspace offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn my_mail_ru_video_online_and_resolve() {
    let host = catalog_host(
        &["my-mail-ru"],
        &plugin_replay("hosters/my-mail-ru/replay.json"),
    )
    .await;
    let url = "https://my.mail.ru/mail/sampleuser/video/123.html";

    let online = host
        .check_online(url)
        .await
        .expect("my.mail.ru check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("Sample Video.mp4"));

    let resolved = host
        .resolve_download(url)
        .await
        .expect("my.mail.ru resolve_download");
    assert_eq!(resolved.url, "https://cdn.example.invalid/video/720.mp4");
    assert_eq!(resolved.filename.as_deref(), Some("Sample Video.mp4"));
}

#[tokio::test]
async fn my_mail_ru_photos_album_and_missing() {
    let host = catalog_host(
        &["my-mail-ru-photos"],
        &plugin_replay("decrypters/my-mail-ru-photos/replay.json"),
    )
    .await;

    let album = host
        .decrypt_links("https://my.mail.ru/mail/sampleuser/photo?album_id=42")
        .await
        .expect("my.mail.ru album decrypt");
    assert_eq!(album.package_name.as_deref(), Some("Sample Album"));
    assert_eq!(album.links.len(), 2);
    assert_eq!(
        album.links[0].url,
        "https://my.mail.ru/mail/sampleuser/photo/111/1.html"
    );
    assert_eq!(album.links[0].filename.as_deref(), Some("1.jpg"));
    assert_eq!(album.links[1].filename.as_deref(), Some("2.jpg"));

    let missing = host
        .decrypt_links("https://my.mail.ru/mail/sampleuser/photo?album_id=missing")
        .await;
    assert!(
        matches!(missing, Err(PluginError::Execution(ref m)) if m.contains("not found")),
        "{missing:?}"
    );
}

#[tokio::test]
async fn bfi_player_hls_and_missing() {
    let host = catalog_host(
        &["bfi-player"],
        &plugin_replay("hosters/bfi-player/replay.json"),
    )
    .await;
    let url = "https://player.bfi.org.uk/film/watch-sample-film-2024";

    let online = host.check_online(url).await.expect("bfi check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("bfiorguk_Sample Film (2024).mp4")
    );

    let resolved = host
        .resolve_download(url)
        .await
        .expect("bfi resolve_download");
    assert_eq!(
        resolved.url,
        "https://hls.example.invalid/sample/master.m3u8"
    );
    assert_eq!(
        resolved.filename.as_deref(),
        Some("bfiorguk_Sample Film (2024).mp4")
    );

    let offline = host
        .check_online("https://player.bfi.org.uk/film/watch-missing-film-1999")
        .await
        .expect("bfi offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn video_mediaset_stream_and_missing() {
    let host = catalog_host(
        &["video-mediaset"],
        &plugin_replay("hosters/video-mediaset/replay.json"),
    )
    .await;
    let url = "https://www.video.mediaset.it/video/sample-show/sample-clip/1234567.html";

    let online = host.check_online(url).await.expect("mediaset check_online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("2020-02-01_video_mediaset_it_Sample Clip.mp4")
    );

    let resolved = host
        .resolve_download(url)
        .await
        .expect("mediaset resolve_download");
    assert_eq!(resolved.url, "http://cdn.example.invalid/high.mp4");
    assert_eq!(
        resolved.filename.as_deref(),
        Some("2020-02-01_video_mediaset_it_Sample Clip.mp4")
    );

    let offline = host
        .check_online("https://www.video.mediaset.it/video/sample-show/missing-clip/9999999.html")
        .await
        .expect("mediaset offline check_online");
    assert_eq!(offline.state, OnlineState::Offline);
}
