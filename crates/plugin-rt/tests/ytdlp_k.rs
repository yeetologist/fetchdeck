#[path = "support/replay.rs"]
mod support;
use fetchdeck_plugin_rt::{OnlineState, PluginKind};
use support::{catalog_host, plugin_replay};

#[tokio::test]
async fn w14_k01_kvs_ytdlp_resolve_and_offline() {
    let host = catalog_host(
        &["kvs-ytdlp"],
        &plugin_replay("hosters/kvs-ytdlp/replay.json"),
    )
    .await;

    let cases = [
        (
            "https://www.3movs.com/videos/469291/sample-clip/",
            "https://cdn.example.invalid/get_file/8/aaa/469000/469291/469291.mp4/",
            "Sample 3movs Clip.mp4",
        ),
        (
            "https://www.fapnado.xxx/videos/79417/sample-clip/",
            "https://www.fapnado.xxx/get_file/3/dd0089dd0b5e62bfc201710387ae199a/79000/79417/79417_720p.mp4/?br=1500",
            "Sample Fapnado Clip.mp4",
        ),
        (
            "https://anyporn.com/1174584/",
            "https://cdn.example.invalid/get_file/1/bbb/1174000/1174584/1174584.mp4/",
            "Sample Anyporn Clip.mp4",
        ),
        (
            "https://www.cartoontube.xxx/video8034/sample-clip/",
            "https://cdn.example.invalid/get_file/1/aaa/8000/8034/8034.mp4/",
            "Sample Cartoon Clip.mp4",
        ),
        (
            "https://www.camwhoreshd.com/videos/2437519/sample-clip/",
            "https://cdn.example.invalid/get_file/5/bbb/17525000/17525101/17525101_720p.mp4/",
            "Sample CamwhoresHD Clip.mp4",
        ),
        (
            "https://www.bravoporn.com/videos/1339351/",
            "https://cdn.example.invalid/get_file/1/bbb/1339000/1339351/1339351_hq.mp4/",
            "Sample Bravoporn Clip.mp4",
        ),
    ];
    for (page, media, name) in cases {
        let r = host.resolve_download(page).await.expect(page);
        assert_eq!(r.url, media, "{page}");
        assert_eq!(r.filename.as_deref(), Some(name), "{page}");
    }

    let private = host
        .resolve_download("https://www.camwhoresbay.com/videos/402696/sample-clip/")
        .await;
    assert!(private.is_err(), "private video must not resolve");

    let offline = host
        .check_online("https://www.hdtube.porn/videos/missing-sample-clip/")
        .await
        .expect("hdtube offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k01_kvs_ytdlp_can_handle_all_domains() {
    let host = catalog_host(
        &["kvs-ytdlp"],
        &plugin_replay("hosters/kvs-ytdlp/replay.json"),
    )
    .await;
    for url in [
        "https://www.3movs.com/videos/1/a-b/",
        "https://adultdeepfakes.com/videos/416-sample-clip/",
        "https://anysex.com/411229/",
        "https://anysex.com/video/411229/sample-clip/",
        "https://www.camhub.world/videos/621064/sample/",
        "https://camstreams.tv/videos/44213/sample-clip/",
        "https://www.fapnado.com/videos/610541/sample-clip/",
        "https://homo.xxx/videos/45931/",
        "https://homo.xxx/embed/45931",
        "https://japan-whores.com/videos/342652/sample-clip/",
        "https://www.javbangers.com/video/237653/sample-clip",
        "https://www.porngrey.net/video/sample-clip_v1/",
        "https://www.thepornbang.com/video/a-big-will/",
    ] {
        assert!(host.find(url, PluginKind::Hoster).await.is_some(), "{url}");
    }
    assert!(
        host.find(
            "https://www.hdtube.porn/videos/latest-updates/",
            PluginKind::Hoster
        )
        .await
        .is_none()
    );
}

#[tokio::test]
async fn w14_k01_kvs_api_resolve_and_offline() {
    let host = catalog_host(&["kvs-api"], &plugin_replay("hosters/kvs-api/replay.json")).await;
    let r = host
        .resolve_download("https://hclips.com/videos/sample-clip-10710069/")
        .await
        .expect("hclips resolve");
    assert_eq!(
        r.url,
        "https://hclips.com/get_file/13/56cd6e75f1a3e32d11ed91d6d9fd15dad6cb58bf93/10710000/10710069/10710069_hq.mp4/?d=479&br=216&ti=1796138499"
    );
    assert_eq!(r.filename.as_deref(), Some("Sample Hclips Clip.mp4"));

    let offline = host
        .check_online("https://abxxx.com/videos/999999/missing/")
        .await
        .expect("abxxx offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k02_kvs_ytdlp_resolve_and_offline() {
    let host = catalog_host(
        &["kvs-ytdlp"],
        &plugin_replay("hosters/kvs-ytdlp/replay.json"),
    )
    .await;
    let cases = [
        (
            "https://www.vikiporn.com/videos/4388210/sample-clip/",
            "https://www.vikiporn.com/get_file/1/bbb/4388000/4388210/4388210_720p.mp4/",
            "Sample Vikiporn Clip.mp4",
        ),
        (
            "https://www.ah-me.com/videos/41118/sample-clip/",
            "https://www.ah-me.com/get_file/3/aaa/41000/41118/41118.mp4/",
            "Sample Ah-Me Clip.mp4",
        ),
        (
            "https://www.fullhd.to/videos/93823340/sample-clip/",
            "https://cdn.example.invalid/get_file/8512/bbb/93823000/93823340/93823340_2160m.mp4/",
            "Sample FullHD Clip.mp4",
        ),
    ];
    for (page, media, name) in cases {
        let r = host.resolve_download(page).await.expect(page);
        assert_eq!(r.url, media, "{page}");
        assert_eq!(r.filename.as_deref(), Some(name), "{page}");
    }
    let offline = host
        .check_online("https://zbporn.com/videos/1/missing-clip/")
        .await
        .expect("zbporn offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k02_kvs_can_handle_new_domains() {
    let host = catalog_host(
        &["kvs-ytdlp", "kvs-api"],
        &plugin_replay("hosters/kvs-ytdlp/replay.json"),
    )
    .await;
    let ytdlp = [
        "ah-me.com",
        "alphaporno.com",
        "bigwank.com",
        "bootyexpo.net",
        "bravoteens.com",
        "bravotube.net",
        "cloudbate.com",
        "cluset.com",
        "extreme.adult",
        "femefun.com",
        "fetishshrine.com",
        "footstockings.com",
        "fpo.xxx",
        "free4kporn.com",
        "fullhd.xxx",
        "fullhd.to",
        "fullpornxxx.net",
        "gayporntube.com",
        "gayboystube.com",
        "havefunporn.com",
        "hellporno.com",
        "justporn.com",
        "lesbian8.com",
        "maturetubehere.com",
        "megatube.xxx",
        "mylust.com",
        "needgayporn.com",
        "neporn.com",
        "nudez.com",
        "onlygayvideo.com",
        "pervertium.com",
        "porndd.com",
        "pornditt.com",
        "v.pornditt.com",
        "porndos.com",
        "porndr.com",
        "pornicom.com",
        "pornwex.tv",
        "pornwhite.com",
        "punishbang.com",
        "severeporn.com",
        "shameless.com",
        "shemale6.com",
        "sheshaft.com",
        "sleazyneasy.com",
        "urgayporn.com",
        "vikiporn.com",
        "vr.pornhat.com",
        "wankoz.com",
        "wowxxx.to",
        "wow.xxx",
        "x-fetish.tube",
        "x-tg.tube",
        "xhand.com",
        "xhand.net",
        "xxxshake.com",
        "xxxymovies.com",
        "yeswegays.com",
        "zbporn.com",
    ];
    for domain in ytdlp {
        let url = format!("https://{domain}/videos/12345/sample-clip/");
        let found = host.find(&url, PluginKind::Hoster).await.expect(&url);
        assert_eq!(found.id, "kvs-ytdlp", "{url}");
    }
    let api = [
        "hotmovs.com",
        "hotmovs.tube",
        "upornia.com",
        "upornia.tube",
        "tubepornclassic.com",
        "thegay.com",
        "ooxxx.com",
        "mrgay.com",
        "bdsmx.tube",
    ];
    for domain in api {
        let url = format!("https://{domain}/videos/12345/sample-clip/");
        let found = host.find(&url, PluginKind::Hoster).await.expect(&url);
        assert_eq!(found.id, "kvs-api", "{url}");
    }
}

#[tokio::test]
async fn w14_k02_kvs_api_hotmovs_resolve() {
    let host = catalog_host(&["kvs-api"], &plugin_replay("hosters/kvs-api/replay.json")).await;
    let r = host
        .resolve_download("https://hotmovs.com/videos/13188935/sample-clip/")
        .await
        .expect("hotmovs resolve");
    assert_eq!(
        r.url,
        "https://cdn.example.invalid/get_file/25/aaa/13188000/13188935/13188935_hq.mp4/"
    );
    assert_eq!(r.filename.as_deref(), Some("Sample Hotmovs Clip.mp4"));
}

#[tokio::test]
async fn w14_k03_kvs_ytdlp_page_shapes() {
    let host = catalog_host(
        &["kvs-ytdlp"],
        &plugin_replay("hosters/kvs-ytdlp/replay.json"),
    )
    .await;
    let r = host
        .resolve_download("https://theclassicporn.com/videos/95255/sample-clip/")
        .await
        .expect("theclassicporn resolve");
    assert_eq!(
        r.url,
        "https://cdn.example.invalid/get_file/1/aaa/95000/95255/95255_t.mp4/"
    );
    assert_eq!(r.filename.as_deref(), Some("Sample Classic Clip.mp4"));
    let r = host
        .resolve_download("https://mypornhere.com/videos/356000/356129/")
        .await
        .expect("mypornhere resolve");
    assert_eq!(
        r.url,
        "https://mypornhere.com/contents/videos/356000/356129/356129.mp4"
    );
    let r = host
        .resolve_download("https://www.sexvid.xxx/sample-sexvid-clip.html")
        .await
        .expect("sexvid resolve");
    assert_eq!(
        r.url,
        "https://cdn.example.invalid/get_file/3/bbb/92000/92390/92390_720p.mp4/"
    );
    assert_eq!(r.filename.as_deref(), Some("Sample Sexvid Clip.mp4"));
    let private = host
        .resolve_download("https://porntn.com/video/40749/sample-clip/")
        .await;
    assert!(private.is_err(), "login-only video must not resolve");
    let offline = host
        .check_online("https://www.xcum.com/v/999999/")
        .await
        .expect("xcum offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k03_kvs_api_vxxx_resolve() {
    let host = catalog_host(&["kvs-api"], &plugin_replay("hosters/kvs-api/replay.json")).await;
    let r = host
        .resolve_download("https://vxxx.com/video-1723793/")
        .await
        .expect("vxxx resolve");
    assert_eq!(
        r.url,
        "https://cdn.example.invalid/get_file/1/bbb/1723000/1723793/1723793_hq.mp4/"
    );
    assert_eq!(r.filename.as_deref(), Some("Sample Vxxx Clip.mp4"));
}

#[tokio::test]
async fn w14_k03_can_handle_new_domains() {
    let host = catalog_host(
        &["kvs-ytdlp", "kvs-api"],
        &plugin_replay("hosters/kvs-ytdlp/replay.json"),
    )
    .await;
    let ytdlp = [
        "https://watcherotic.com/video/sample-clip/",
        "https://nudeyoga.net/sample-clip/",
        "https://yogaporn.net/sample-clip/",
        "https://www.tabootube.xxx/video/sample-clip",
        "https://theclassicporn.com/videos/95255/sample-clip/",
        "https://watchporn.to/video/171830/sample-clip/",
        "https://www.fapnow.xxx/videos/287154/sample-clip/",
        "https://mypornhere.com/videos/356000/356129/",
        "https://nudogram.com/videos/2198/sample-clip/",
        "https://porntn.com/video/40749/sample-clip/",
        "https://shooshtime.com/videos/688974/sample-clip/",
        "https://www.kvs-demo.com/video/2188/easy/",
        "https://www.milffox.com/porn-movies/3e58481995086383cc9c82a59d3f9d1d/",
        "https://ok.xxx/video/809980/",
        "https://www.perfectgirls.xxx/video/814447/",
        "https://www.perfectgirls.net/video/814447/",
        "https://perfektdamen.co/video/814447/",
        "https://pornbimbo.com/video/78098/sample-clip",
        "https://www.porngem.com/videos/sample-clip-124249/",
        "https://www.porngo.com/videos/2034246/sample-clip/",
        "https://pornhat.com/video/sample-clip/",
        "https://porntrex.com/video/3425801/sample-clip",
        "https://rule34gen.com/video/55877/sample-clip/",
        "https://rule34video.com/video/4756046/sample-clip/",
        "https://rule34video.party/video/4756046/sample-clip/",
        "https://sex3.com/video/12345/",
        "https://www.pornid.xxx/sample-clip.html",
        "https://www.sexvid.xxx/sample-clip.html",
        "https://www.sunporno.com/v/62950/sample-clip/",
        "https://www.theyarehuge.com/v/sample-clip/",
        "https://www.tryboobs.com/v/sample-clip/",
        "https://thothub.org/videos/1603087/sample-clip/",
        "https://thothub.to/videos/1603087/sample-clip/",
        "https://tubewolf.com/movies/sample-clip/",
        "https://www.uiporn.com/videos/sample-clip-59934/",
        "https://www.veryfreeporn.com/videos/16016848/sample-clip/",
        "https://videocelebs.net/sample-clip.html",
        "https://fyxxr.to/video/sample-clip/",
        "https://fyxstream.cc/video/sample-clip/",
        "https://fyxporn.co/video/sample-clip/",
        "https://www.whoreshub.com/videos/780774/sample-clip/",
        "https://xbabe.com/videos/sample-clip/",
        "https://xcafe.com/330888/",
        "https://xcum.com/v/306339/",
        "https://beta.xfreehd.com/video/1100981/sample-clip",
        "https://www.xtits.com/videos/139598/sample-clip/",
        "https://xtits.xxx/videos/139598/sample-clip/",
        "https://yourlust.com/videos/sample-clip.html",
    ];
    for url in ytdlp {
        let found = host.find(url, PluginKind::Hoster).await.expect(url);
        assert_eq!(found.id, "kvs-ytdlp", "{url}");
    }
    let api = [
        "https://hdzog.com/videos/3056481/sample-clip/",
        "https://videohdzog.com/videos/3056481/sample-clip/",
        "https://hdzog.tube/videos/3056481/sample-clip/",
        "https://txxx.com/videos/21877315/sample-clip/",
        "https://txxx.me/videos/21877315/sample-clip/",
        "https://tubecup.com/videos/21877315/sample-clip/",
        "https://videotxxx.com/videos/21877315/sample-clip/",
        "https://txxxporn.tube/videos/21877315/sample-clip/",
        "https://vjav.com/videos/997797/sample-clip/",
        "https://vxxx.com/video-1723793/",
    ];
    for url in api {
        let found = host.find(url, PluginKind::Hoster).await.expect(url);
        assert_eq!(found.id, "kvs-api", "{url}");
    }
}

async fn k04_hoster(id: &str, page: &str, media: &str, name: &str, offline: &str) {
    let host = catalog_host(&[id], &plugin_replay(&format!("hosters/{id}/replay.json"))).await;
    let online = host.check_online(page).await.expect(page);
    assert_eq!(online.state, OnlineState::Online, "{page}");
    let r = host.resolve_download(page).await.expect(page);
    assert_eq!(r.url, media, "{page}");
    assert_eq!(r.filename.as_deref(), Some(name), "{page}");
    let gone = host.check_online(offline).await.expect(offline);
    assert_eq!(gone.state, OnlineState::Offline, "{offline}");
}

#[tokio::test]
async fn w14_k04_soundgasm() {
    k04_hoster(
        "soundgasm",
        "https://soundgasm.net/u/sampleuser/Sample-Audio",
        "https://media.soundgasm.net/sounds/0123456789abcdef0123456789abcdef01234567.m4a",
        "Sample Audio by sampleuser.m4a",
        "https://soundgasm.net/u/sampleuser/Missing",
    )
    .await;
}

#[tokio::test]
async fn w14_k04_rule34us() {
    k04_hoster(
        "rule34us",
        "https://rule34.us/index.php?r=posts/view&id=13815497",
        "https://video.example.invalid/images/91/e7/91e7a043c3e782459cc7377ace86b3f6.webm",
        "13815497.webm",
        "https://rule34.us/index.php?r=posts/view&id=1",
    )
    .await;
}

#[tokio::test]
async fn w14_k04_youjizz_best_progressive() {
    k04_hoster(
        "youjizz",
        "https://www.youjizz.com/videos/sample-clip-128443631.html",
        "https://cdn.example.invalid/videos/a-720.mp4?h=1",
        "Sample Clip.mp4",
        "https://www.youjizz.com/videos/embed/1",
    )
    .await;
}

#[tokio::test]
async fn w14_k04_sexu_api_fallback() {
    k04_hoster(
        "sexu",
        "https://sexu.com/21235113/",
        "https://v.example.invalid/sexu/88/21235113-720p-x.mp4",
        "Sample Clip.mp4",
        "https://sexu.com/99999999/",
    )
    .await;
}

#[tokio::test]
async fn w14_k04_redtube_best_mp4() {
    k04_hoster(
        "redtube",
        "https://www.redtube.com/12345678",
        "https://cdn.example.invalid/1080.mp4",
        "Sample Clip.mp4",
        "https://www.redtube.com/87654321",
    )
    .await;
}

#[tokio::test]
async fn w14_k04_eroprofile_video_photo_private() {
    k04_hoster(
        "eroprofile",
        "https://www.eroprofile.com/m/videos/view/Sample-Clip",
        "https://cdn.example.invalid/v/sample.m4v?h=1",
        "Sample Clip.m4v",
        "https://www.eroprofile.com/m/videos/view/Gone-Clip",
    )
    .await;
    let host = catalog_host(
        &["eroprofile"],
        &plugin_replay("hosters/eroprofile/replay.json"),
    )
    .await;
    let photo = host
        .resolve_download("https://www.eroprofile.com/p/photos/view/Sample-Photo")
        .await
        .expect("photo");
    assert_eq!(photo.url, "https://cdn.example.invalid/p/sample.jpg");
    assert_eq!(photo.filename.as_deref(), Some("Sample Photo.jpg"));
    let private = host
        .resolve_download("https://www.eroprofile.com/m/videos/view/Private-Clip")
        .await;
    assert!(private.is_err(), "private video needs an account");
}

#[tokio::test]
async fn w14_k04_thumbzilla_to_pornhub() {
    let host = catalog_host(
        &["thumbzilla"],
        &plugin_replay("decrypters/thumbzilla/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.thumbzilla.com/video/ph5abc123def/sample-clip")
        .await
        .expect("thumbzilla");
    assert_eq!(res.links.len(), 1);
    assert_eq!(
        res.links[0].url,
        "https://www.pornhub.com/view_video.php?viewkey=ph5abc123def"
    );
}

#[tokio::test]
async fn w14_k04_pornhub_album_pages() {
    let host = catalog_host(
        &["pornhub-album"],
        &plugin_replay("decrypters/pornhub-album/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://de.pornhub.com/album/111")
        .await
        .expect("album");
    assert_eq!(res.package_name.as_deref(), Some("Sample Album"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.pornhub.com/photo/1001",
            "https://www.pornhub.com/photo/1002",
            "https://www.pornhub.com/photo/1003",
        ]
    );
    assert_eq!(res.links[2].filename.as_deref(), Some("1003.mp4"));
    assert!(
        host.decrypt_links("https://www.pornhub.com/album/999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k04_eroprofile_gallery_pages() {
    let host = catalog_host(
        &["eroprofile-gallery"],
        &plugin_replay("decrypters/eroprofile-gallery/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.eroprofile.com/m/photos/album/Sample-Album")
        .await
        .expect("gallery");
    assert_eq!(res.package_name.as_deref(), Some("Sample Album"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.eroprofile.com/m/photos/view/p1",
            "https://www.eroprofile.com/m/photos/view/p2",
        ]
    );
    assert!(
        host.decrypt_links("https://www.eroprofile.com/m/photos/album/Gone-Album")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k05_pornhub_video_and_photo() {
    k04_hoster(
        "pornhub",
        "https://de.pornhub.org/view_video.php?viewkey=ph5abc123def",
        "https://cdn.example.invalid/1080.mp4",
        "Sample Clip.mp4",
        "https://www.pornhub.com/view_video.php?viewkey=ph0gone",
    )
    .await;
    let host = catalog_host(&["pornhub"], &plugin_replay("hosters/pornhub/replay.json")).await;
    let photo = host
        .resolve_download("https://www.pornhub.com/photo/1003")
        .await
        .expect("photo");
    assert_eq!(photo.url, "https://img.example.invalid/1003.jpg");
    assert_eq!(photo.filename.as_deref(), Some("1003.jpg"));
}

#[tokio::test]
async fn w14_k05_xvideos_hls_first() {
    k04_hoster(
        "xvideos",
        "https://www.xvideos2.com/video.olpbevlecbe/59911963/0/sample_clip",
        "https://hls.example.invalid/abc/6/hls.m3u8",
        "92716696_Sample Clip.mp4",
        "https://de.xvideos.es/video.zzzzzzzz/1/0/gone",
    )
    .await;
}

#[tokio::test]
async fn w14_k05_xvideos_profile_pages() {
    let host = catalog_host(
        &["xvideos-profile"],
        &plugin_replay("decrypters/xvideos-profile/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.xvideos.es/pornstars/sample-star")
        .await
        .expect("profile");
    assert_eq!(res.package_name.as_deref(), Some("sample-star"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.xvideos.com/video.aaa111/first_clip",
            "https://www.xvideos.com/video.bbb222/second_clip",
            "https://www.xvideos.com/video.ccc333/third_clip",
        ]
    );
    assert_eq!(res.links[0].filename.as_deref(), Some("101_First Clip.mp4"));
    assert!(
        host.decrypt_links("https://www.xvideos.com/profiles/nobody-here")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k05_spankbang_best_progressive() {
    k04_hoster(
        "spankbang",
        "https://de.spankbang.com/8abcd/video/sample+bang",
        "https://cdn.example.invalid/1080p.mp4?d=1",
        "Sample Bang.mp4",
        "https://spankbang.party/9gone/embed/",
    )
    .await;
}

#[tokio::test]
async fn w14_k05_spankbang_playlist_pages() {
    let host = catalog_host(
        &["spankbang-playlist"],
        &plugin_replay("decrypters/spankbang-playlist/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://spankbang.com/abc12/playlist/sample+list")
        .await
        .expect("playlist");
    assert_eq!(res.package_name.as_deref(), Some("sample+list"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://spankbang.com/v1aa/video/",
            "https://spankbang.com/v2bb/video/",
            "https://spankbang.com/v3cc/video/",
        ]
    );
    let one = host
        .decrypt_links("https://spankbang.com/abc12-v9zz/playlist/sample+list")
        .await
        .expect("entry");
    assert_eq!(one.links[0].url, "https://spankbang.com/v9zz/video/");
    assert!(
        host.decrypt_links("https://spankbang.com/zz99/playlist/gone")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k05_eporner_stream_for_free_1080p() {
    k04_hoster(
        "eporner",
        "https://www.eporner.com/hd-porn/8u0Ba1VGkGH/Sample-Morning/",
        "https://cdn.example.invalid/18938278-1080p.mp4",
        "Sample Morning.mp4",
        "https://www.eporner.com/video-zzzzzzzzzzz/x/",
    )
    .await;
}

#[tokio::test]
async fn w14_k05_sxyprn_decoded_path() {
    k04_hoster(
        "sxyprn",
        "https://www.sxyprn.net/post/6b0dcf0aa960d.html",
        "https://sxyprn.com/cdn8/NTMtc3h5cHJuLmNvbS0zNA../c6/1s1c1t83zd9j91z46k42zi1d2/WQYLUnfZcLxasn3K67pw3g/1796144248/566v4sdv1s9xf0dpfa6y907f0td/nj6hb50idrc0fu0dana89k6q0bd.vid",
        "Sample Post Title #Tag1 #Tag2.mp4",
        "https://sxyprn.com/post/0000000000000.html",
    )
    .await;
}

#[tokio::test]
async fn w14_k05_sxyprn_crawler_listing() {
    let host = catalog_host(
        &["sxyprn-crawler"],
        &plugin_replay("decrypters/sxyprn-crawler/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://sxyprn.com/Casting.html")
        .await
        .expect("listing");
    assert_eq!(res.package_name.as_deref(), Some("Casting"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://sxyprn.com/post/6b0eebf561c1c.html",
            "https://files.example.invalid/abc",
            "https://sxyprn.com/Casting.html?page=30",
        ]
    );
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("{NEW} Sample Casting #british.mp4")
    );
    assert!(
        host.decrypt_links("https://sxyprn.com/Nothing.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k05_pornoxo_hls() {
    k04_hoster(
        "pornoxo",
        "https://pornoxo.com/videos/123456/sample-clip/",
        "https://hls.example.invalid/123456/master.m3u8?media=hls",
        "Sample Oxo Clip.mp4",
        "https://www.pornoxo.com/videos/999/gone-clip/",
    )
    .await;
}

#[tokio::test]
async fn w14_k05_pornflip_hls_and_playvids_progressive() {
    k04_hoster(
        "pornflip",
        "https://www.pornflip.com/de/n_o06l3k7Nz/sample-flip-clip",
        "https://hls.example.invalid/uls2/,702/a.mp4,.urlset/master.m3u8?seclink=x&sectime=1",
        "sample flip clip.mp4",
        "https://www.pornflip.com/zzzzzzzzzzz/gone",
    )
    .await;
    let host = catalog_host(
        &["pornflip"],
        &plugin_replay("hosters/pornflip/replay.json"),
    )
    .await;
    let r = host
        .resolve_download("https://playvids.com/v/AbC123")
        .await
        .expect("playvids");
    assert_eq!(r.url, "https://cdn.example.invalid/1080.mp4");
    assert_eq!(r.filename.as_deref(), Some("Sample Playvids Clip.mp4"));
}

#[tokio::test]
async fn w14_k05_manyvids_teaser_and_free() {
    k04_hoster(
        "manyvids",
        "https://www.manyvids.com/Video/1013813/sample",
        "https://cdn.example.invalid/preview/1013813_720.mp4",
        "Sample_Model_Sample Teaser_PREVIEW.mp4",
        "https://www.manyvids.com/Video/9/x",
    )
    .await;
    let host = catalog_host(
        &["manyvids"],
        &plugin_replay("hosters/manyvids/replay.json"),
    )
    .await;
    let r = host
        .resolve_download("https://www.manyvids.com/Video/2000001/free")
        .await
        .expect("free");
    assert_eq!(
        r.url,
        "https://cdn.example.invalid/tc/2000001.mp4?Signature=x"
    );
}

#[tokio::test]
async fn w14_k05_manyvids_profile_pages() {
    let host = catalog_host(
        &["manyvids-profile"],
        &plugin_replay("decrypters/manyvids-profile/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.manyvids.com/Profile/52750/sample-model/Store/Videos/")
        .await
        .expect("profile");
    assert_eq!(res.package_name.as_deref(), Some("sample_model"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.manyvids.com/Video/291097/first-clip",
            "https://www.manyvids.com/Video/291098/second-clip",
        ]
    );
    assert!(
        host.decrypt_links("https://www.manyvids.com/Profile/1/x")
            .await
            .is_err()
    );
}
