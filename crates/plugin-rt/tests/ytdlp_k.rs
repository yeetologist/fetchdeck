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
    let host = catalog_host(&["eporner"], &plugin_replay("hosters/eporner/replay.json")).await;
    let capped = host
        .check_online("https://www.eporner.com/hd-porn/8u0Ba1VGkGH/Sample-Morning/")
        .await
        .expect("capped eporner check_online");
    assert_eq!(capped.state, OnlineState::Online);
    assert_eq!(capped.size_bytes, None);

    let uncapped = host
        .check_online("https://www.eporner.com/video-720only1234/")
        .await
        .expect("uncapped eporner check_online");
    assert_eq!(uncapped.state, OnlineState::Online);
    assert_eq!(uncapped.filename.as_deref(), Some("Compact Clip.mp4"));
    assert_eq!(uncapped.size_bytes, Some(12_750_684));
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

async fn k06_host(id: &str, dir: &str) -> fetchdeck_plugin_rt::QuickJsHost {
    catalog_host(&[id], &plugin_replay(&format!("{dir}/{id}/replay.json"))).await
}

async fn k06_resolve(id: &str, url: &str, want_url: &str, want_name: &str) {
    let host = k06_host(id, "hosters").await;
    let r = host.resolve_download(url).await.expect(id);
    assert_eq!(r.url, want_url);
    assert_eq!(r.filename.as_deref(), Some(want_name));
}

async fn k06_offline(id: &str, url: &str) {
    let host = k06_host(id, "hosters").await;
    let c = host.check_online(url).await.expect(id);
    assert_eq!(c.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k06_fux_and_4tube() {
    k06_resolve(
        "fux",
        "https://www.fux.com/video/111/sample-fux-clip",
        "https://cdn.example.invalid/720.mp4?t=1",
        "Sample Fux Clip.mp4",
    )
    .await;
    k06_resolve(
        "fux",
        "https://m.4tube.com/videos/222/sample-4tube",
        "https://cdn.example.invalid/4t720.mp4",
        "Sample 4tube.mp4",
    )
    .await;
    k06_offline("fux", "https://www.fux.com/embed/999").await;
}

#[tokio::test]
async fn w14_k06_nonktube() {
    k06_resolve(
        "nonktube",
        "https://www.nonktube.com/video/sample-nonk-clip",
        "https://cdn.example.invalid/720.mp4",
        "sample nonk clip.mp4",
    )
    .await;
    k06_offline("nonktube", "https://www.nonktube.com/video/gone-clip").await;
}

#[tokio::test]
async fn w14_k06_tnaflix_and_empflix() {
    k06_resolve(
        "tnaflix",
        "https://www.tnaflix.com/amateur/sample-tna-clip/video123456",
        "https://cdn.example.invalid/1080p.mp4",
        "Sample TNA Clip.mp4",
    )
    .await;
    k06_resolve(
        "tnaflix",
        "https://www.empflix.com/amateur/sample-emp-clip/video777",
        "https://cdn.example.invalid/777-720p.mp4",
        "Sample EMP Clip.mp4",
    )
    .await;
    k06_offline("tnaflix", "https://www.tnaflix.com/amateur/gone/video1").await;
}

#[tokio::test]
async fn w14_k06_youporn() {
    k06_resolve(
        "youporn",
        "https://www.youporn.com/watch/103619141/some-slug/",
        "https://cdn.example.invalid/1080P_4000K.mp4?hash=x",
        "Sample Youporn Clip's Title.mp4",
    )
    .await;
    k06_offline("youporn", "https://www.youporn.com/watch/1/").await;
}

#[tokio::test]
async fn w14_k06_tube8_hls_master() {
    k06_resolve(
        "tube8",
        "https://www.tube8.com/porn-video/225334551/",
        "https://hls.example.invalid/720P_4000K.mp4/master.m3u8?hash=x",
        "Sample Tube8 \u{e9} Clip.mp4",
    )
    .await;
    k06_offline("tube8", "https://www.tube8.com/x/y/1/").await;
}

#[tokio::test]
async fn w14_k06_beeg() {
    k06_resolve(
        "beeg",
        "https://beeg.com/-01093125839",
        "https://video.beeg.com/media/1080.m3u8?x=1",
        "Sample Beeg Clip.mp4",
    )
    .await;
    k06_resolve(
        "beeg",
        "https://beeg.com/2000000001",
        "https://video.beeg.com/key=abc/master.m3u8",
        "Only Master Clip.mp4",
    )
    .await;
    k06_offline("beeg", "https://beeg.com/-1").await;
}

#[tokio::test]
async fn w14_k06_drtuber() {
    k06_resolve(
        "drtuber",
        "https://www.drtuber.com/video/4278865/sample-slug",
        "https://cdn.example.invalid/4278865_hq.mp4?k=1",
        "Sample Drtuber Clip.mp4",
    )
    .await;
    k06_offline("drtuber", "https://m.drtuber.com/video/1").await;
}

#[tokio::test]
async fn w14_k06_peekvids() {
    k06_resolve(
        "peekvids",
        "https://www.peekvids.com/v/sample-peek-clip/30mEZ0G6iSm",
        "https://hls.example.invalid/uls2/,699/a.mp4,.urlset/master.m3u8?seclink=x&sectime=1",
        "Sample Peek Clip.mp4",
    )
    .await;
    k06_resolve(
        "peekvids",
        "https://www.peekvids.com/watch?v=AbC123",
        "https://cdn.example.invalid/1080.mp4",
        "Old Peek Clip.mp4",
    )
    .await;
    k06_offline("peekvids", "https://www.peekvids.com/v/gone/zzzz").await;
}

#[tokio::test]
async fn w14_k06_moviefap() {
    k06_resolve(
        "moviefap",
        "https://www.moviefap.com/videos/0af67bccbb342d45754d/sample-fap-clip.html",
        "https://cdn.example.invalid/290901-720p.mp4?rs=1&secure=x",
        "Sample Fap Clip.mp4",
    )
    .await;
    k06_offline("moviefap", "https://www.moviefap.com/videos/ffff/gone.html").await;
}

#[tokio::test]
async fn w14_k06_thisvid_album() {
    let host = k06_host("thisvid-album", "decrypters").await;
    let res = host
        .decrypt_links("https://thisvid.com/albums/sample-album/")
        .await
        .expect("album");
    assert_eq!(res.package_name.as_deref(), Some("sample album"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://media.thisvid.com/contents/albums/main/1280x960/1000/1001/5001.jpg",
            "https://media.thisvid.com/contents/albums/main/1280x960/1000/1001/5002.jpg",
        ]
    );
    let pl = host
        .decrypt_links("https://thisvid.com/playlist/12/video/some-vid/")
        .await
        .expect("playlist");
    assert_eq!(pl.links[0].url, "https://thisvid.com/videos/some-vid/");
    assert!(
        host.decrypt_links("https://thisvid.com/albums/gone-album/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k06_iwara_video_image_offline() {
    k06_resolve(
        "iwara",
        "https://www.iwara.tv/video/AbCdEf123/sample-dance",
        "https://cdn.example.invalid/view/source.mp4?filename=a.mp4",
        "sampleuser_AbCdEf123_Sample Dance.mp4",
    )
    .await;
    k06_resolve(
        "iwara",
        "https://www.iwara.tv/image/Img456",
        "https://filesq.iwara.tv/image/large/f-1/pic%20one.png",
        "sampleuser_Img456_Sample Pic.png",
    )
    .await;
    k06_offline("iwara", "https://iwara.ai/video/Gone000").await;
}

#[tokio::test]
async fn w14_k06_iwara_profile_and_playlist() {
    let host = k06_host("iwara-list", "decrypters").await;
    let res = host
        .decrypt_links("https://www.iwara.tv/profile/sampleuser/videos")
        .await
        .expect("profile");
    assert_eq!(res.package_name.as_deref(), Some("Sample User"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://www.iwara.tv/video/Vid1",
            "https://www.youtube.com/watch?v=sample",
            "https://www.iwara.tv/video/Vid3",
        ]
    );
    let pl = host
        .decrypt_links("https://iwara.ai/playlist/0a1b-2c3d")
        .await
        .expect("playlist");
    assert_eq!(pl.package_name.as_deref(), Some("Sample List"));
    assert_eq!(pl.links[0].url, "https://www.iwara.ai/video/Vid9");
    assert!(
        host.decrypt_links("https://www.iwara.tv/profile/nobody")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k07_xhamster_video() {
    k06_resolve(
        "xhamster",
        "https://xhamster.com/videos/sample-xhamster-clip-xhAbC12",
        "https://video5.example.invalid/key=k,end=1/031/000/001/720p.h264.mp4",
        "Sample xHamster Clip.mp4",
    )
    .await;
    k06_resolve(
        "xhamster",
        "https://de.xhamster.com/embed/sample-xhamster-clip-xhAbC12",
        "https://video5.example.invalid/key=k,end=1/031/000/001/720p.h264.mp4",
        "Sample xHamster Clip.mp4",
    )
    .await;
    k06_resolve(
        "xhamster",
        "https://xhamster.com/videos/hls-only-clip-xhHls01",
        "https://video3.example.invalid/key=k,end=1/031/000/001/_TPL_.h264.mp4.m3u8",
        "HLS Only Clip.mp4",
    )
    .await;
    k06_offline("xhamster", "https://xhamster.com/videos/gone-clip-xhGone1").await;
    k06_offline(
        "xhamster",
        "https://xhamster.com/videos/deleted-clip-xhDel01",
    )
    .await;
}

#[tokio::test]
async fn w14_k07_xhamster_gallery_and_channel() {
    let host = k06_host("xhamster-gallery", "decrypters").await;
    let res = host
        .decrypt_links("https://de.xhamster.com/photos/gallery/sample-gallery-1234")
        .await
        .expect("gallery");
    assert_eq!(res.package_name.as_deref(), Some("Sample Gallery_1234"));
    assert_eq!(res.links.len(), 3);
    assert_eq!(
        res.links[2].url,
        "https://ic-ph.example.invalid/a/x/webp/000/520/535/203_1000.jpg"
    );
    let ch = host
        .decrypt_links("https://xhamster.com/channels/samplechannel")
        .await
        .expect("channel");
    let urls: Vec<&str> = ch.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://xhamster.com/videos/one-xhOne01",
            "https://xhamster.com/videos/two-xhTwo02",
            "https://xhamster.com/videos/three-xhThr03",
        ]
    );
    assert!(
        host.decrypt_links("https://xhamster.com/photos/gallery/gone-gallery-999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k07_thisvid() {
    k06_resolve(
        "thisvid",
        "https://thisvid.com/videos/sample-thisvid-clip/",
        "https://media.example.invalid/get_file/5/abc/15018000/15018180/15018180.mp4/?v-acctoken=x",
        "Sample ThisVid Clip.mp4",
    )
    .await;
    k06_offline("thisvid", "https://thisvid.com/videos/gone-thisvid-clip/").await;
    let host = k06_host("thisvid", "hosters").await;
    assert!(
        host.resolve_download("https://thisvid.com/videos/members-only-clip/")
            .await
            .is_err()
    );
}

async fn k08_host(id: &str, dir: &str) -> fetchdeck_plugin_rt::QuickJsHost {
    catalog_host(&[id], &plugin_replay(&format!("{dir}/{id}/replay.json"))).await
}

async fn k08_single(id: &str, page: &str, media: &str, name: &str) {
    let host = k08_host(id, "decrypters").await;
    let res = host.decrypt_links(page).await.expect(page);
    assert_eq!(res.links.len(), 1, "{page}");
    assert_eq!(res.links[0].url, media, "{page}");
    assert_eq!(res.links[0].filename.as_deref(), Some(name), "{page}");
}

#[tokio::test]
async fn w14_k08_ard_mediathek_tagesschau_mdr() {
    k08_single(
        "ard",
        "https://www.ardmediathek.de/video/sample-doku/sample-doku/ard/Y3JpZDovL3NhbXBsZQ",
        "https://media.example.invalid/sample_1920.mp4",
        "2026-11-25_Sample Doku.mp4",
    )
    .await;
    k08_single(
        "ard",
        "https://www.tagesschau.de/multimedia/video/video-123456.html",
        "https://media.example.invalid/ts/ts_1080.m3u8",
        "Sample Tagesschau Clip.mp4",
    )
    .await;
    k08_single(
        "ard",
        "https://www.mdr.de/nachrichten/video-99999.html",
        "https://media.example.invalid/mdr_720.mp4",
        "Sample MDR Clip.mp4",
    )
    .await;
    let host = k08_host("ard", "decrypters").await;
    assert!(
        host.decrypt_links("https://www.ardmediathek.de/video/x/Z29uZQ")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k08_zdf_ptmd_and_content_document() {
    k08_single(
        "zdf",
        "https://www.zdf.de/video/filme/sample-film-100",
        "https://dl.example.invalid/261201_sample_3360k.mp4",
        "Sample Film.mp4",
    )
    .await;
    k08_single(
        "zdf",
        "https://www.3sat.de/kultur/sample-doku-102.html",
        "https://vod.example.invalid/doku.mp4.csmil/index_4_av.m3u8",
        "2026-11-20_Sample Doku.mp4",
    )
    .await;
    let host = k08_host("zdf", "decrypters").await;
    assert!(
        host.decrypt_links("https://www.zdfheute.de/video/gone-100.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k08_srgssr_progressive_hls_geo() {
    k08_single(
        "srgssr",
        "https://www.srf.ch/play/tv/rec-/video/sample-clip",
        "https://media.example.invalid/rec/sample_q50.mp4",
        "2026-11-30_SRF_Sample Clip.mp4",
    )
    .await;
    k08_single(
        "srgssr",
        "https://www.rts.ch/play/tv/x/video/y?urn=urn:rts:video:aaaa1111",
        "https://vod.example.invalid/hls/clip.mp4.csmil/index_4.m3u8?hdnts=exp%3D1~acl%3D%2Fhls%2F%2A~hmac%3Dabc",
        "2026-11-01_RTS_HLS Only.mp4",
    )
    .await;
    let host = k08_host("srgssr", "decrypters").await;
    let geo = host
        .decrypt_links("https://www.rsi.ch/play/tv/x?urn=urn:rsi:video:bbbb2222")
        .await;
    assert!(geo.is_err(), "geo-blocked chapter must not resolve");
    assert!(
        host.decrypt_links("https://www.srf.ch/play/tv/gone/video/missing")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k08_viacom_multi_part_hls() {
    let host = k08_host("viacom", "decrypters").await;
    let res = host
        .decrypt_links(
            "https://southpark.cc.com/episodes/abc123/south-park-sample-episode-season-1-ep-1",
        )
        .await
        .expect("southpark");
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://hls.example.invalid/p1/high.m3u8",
            "https://hls.example.invalid/p2/high.m3u8",
        ]
    );
    assert_eq!(
        res.links[1].filename.as_deref(),
        Some("Sample Episode_pt_02.mp4")
    );
    assert!(
        host.decrypt_links("https://www.cc.com/video/gone/missing-clip")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k08_onf_hls_and_offline() {
    let host = k08_host("onf", "hosters").await;
    let r = host
        .resolve_download("https://www.nfb.ca/film/sample-film")
        .await
        .expect("nfb");
    assert_eq!(
        r.url,
        "https://cdn.example.invalid/film/sample/1080/index.m3u8"
    );
    assert_eq!(r.filename.as_deref(), Some("Sample Film.mp4"));
    let offline = host
        .check_online("https://www.onf.ca/film/film-disparu")
        .await
        .expect("onf offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k08_youku_best_offline_geo() {
    let host = k08_host("youku", "hosters").await;
    let r = host
        .resolve_download("https://v.youku.com/v_show/id_XNTAAAAAAA==.html")
        .await
        .expect("youku");
    assert_eq!(r.url, "https://pl.example.invalid/playlist/1080.m3u8");
    assert_eq!(r.filename.as_deref(), Some("Sample Youku Clip.mp4"));
    let offline = host
        .check_online("https://video.tudou.com/v/XGONEGONE")
        .await
        .expect("tudou offline");
    assert_eq!(offline.state, OnlineState::Offline);
    assert!(
        host.resolve_download("https://v.youku.com/v_show/id_XGEOBLOCK")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k09_hosters() {
    k04_hoster(
        "filmbild",
        "https://www.bild.de/video/clip/news/sample-clip-12345678.bild.html",
        "https://media.example.invalid/clip.mp4",
        "Sample Clip - Part One.mp4",
        "https://www.bild.de/video/clip/news/gone-87654321.bild.html",
    )
    .await;
    k04_hoster(
        "mojevideo",
        "https://www.mojevideo.sk/video/3a1b2/sample_video.html",
        "https://cache01.mojevideo.sk/securevideos69/123456.mp4?md5=abcdef0123&expires=1700000000",
        "Sample Video.mp4",
        "https://www.mojevideo.sk/video/3a1b3/gone_video.html",
    )
    .await;
    k04_hoster(
        "younow",
        "https://www.younow.com/sampleuser/111222333",
        "https://hls.example.invalid/111222333/master.m3u8",
        "sampleuser_111222333 - Hello.mp4",
        "https://www.younow.com/x/999",
    )
    .await;
    k04_hoster(
        "rokfin",
        "https://rokfin.com/post/12345",
        "https://stream.example.invalid/12345/master.m3u8",
        "Sample Post.mp4",
        "https://rokfin.com/post/404",
    )
    .await;
    k04_hoster(
        "nrk",
        "https://tv.nrk.no/serie/sample-serie/sesong/1/episode/2",
        "https://nrk.example.invalid/open/ps/kmte5000/master.m3u8?bw_low=10",
        "Sample Serie_S01E02 - Episode Two.mp4",
        "https://tv.nrk.no/serie/gone-serie/sesong/1/episode/1",
    )
    .await;
    k04_hoster(
        "myspass",
        "https://www.myspass.de/player/1234/sample-episode/44001",
        "https://cdn.example.invalid/videos/44001/master.m3u8",
        "Sample Show - S02E03 - Gast.mp4",
        "https://www.myspass.de/player/1234/gone-episode/99999",
    )
    .await;
}

#[tokio::test]
async fn w14_k09_hoster_errors() {
    let younow = k08_host("younow", "hosters").await;
    assert!(
        younow
            .resolve_download("https://www.younow.com/x/777")
            .await
            .is_err()
    );
    let rokfin = k08_host("rokfin", "hosters").await;
    assert!(
        rokfin
            .resolve_download("https://rokfin.com/stream/777")
            .await
            .is_err()
    );
}

async fn k09_urls(id: &str, url: &str) -> (Option<String>, Vec<String>) {
    let host = k08_host(id, "decrypters").await;
    let res = host.decrypt_links(url).await.expect(url);
    (
        res.package_name.clone(),
        res.links.iter().map(|l| l.url.clone()).collect(),
    )
}

#[tokio::test]
async fn w14_k09_redirect_decrypters() {
    let (_, links) = k09_urls("href-li", "https://href.li/?https://example.com/a?b=1").await;
    assert_eq!(links, ["https://example.com/a?b=1"]);
    let (_, links) = k09_urls("hooktube", "https://cinemaphile.com/watch?v=dQw4w9WgXcQ").await;
    assert_eq!(links, ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
    let (_, links) = k09_urls("kika", "https://www.kika.de/x/videos/ard-clip-100").await;
    assert_eq!(
        links,
        [
            "https://www.ardmediathek.de/video/dummy-series/dummy-title-url/ard/Y3JpZDovL2FyZC5kZS8xMjM"
        ]
    );
}

#[tokio::test]
async fn w14_k09_media_decrypters() {
    let host = k08_host("hypem", "decrypters").await;
    let res = host
        .decrypt_links("https://hypem.com/track/2abcd")
        .await
        .expect("hypem");
    assert_eq!(res.links[0].url, "https://media.example.invalid/sample.mp3");
    assert_eq!(
        res.links[0].filename.as_deref(),
        Some("Sample Artist - Sample Song.mp3")
    );
    assert!(
        host.decrypt_links("https://hypem.com/track/gone1")
            .await
            .is_err()
    );

    let host = k08_host("germantv-mediathek", "decrypters").await;
    let res = host
        .decrypt_links("https://www.muenchen.tv/mediathek/video/sample-clip-01-02-2024/")
        .await
        .expect("muenchen.tv");
    assert_eq!(res.links[0].url, "https://media.example.invalid/clip.mp4");
    assert_eq!(res.links[0].filename.as_deref(), Some("Sample & Clip.mp4"));

    let (pkg, links) = k09_urls("areena-yle", "https://areena.yle.fi/1-4000001").await;
    assert_eq!(pkg.as_deref(), Some("Sample Show"));
    assert_eq!(links.len(), 2);
    assert!(links[0].ends_with("/720.m3u8"));

    let (pkg, links) = k09_urls("mediaccc", "https://media.ccc.de/v/sample-talk").await;
    assert_eq!(pkg.as_deref(), Some("Sample Talk"));
    assert_eq!(links[0], "https://cdn.example.invalid/talk-hd.mp4");
    let (_, links) = k09_urls("mediaccc", "https://media.ccc.de/c/sample-conf").await;
    assert_eq!(
        links,
        [
            "https://media.ccc.de/v/talk-one",
            "https://media.ccc.de/v/talk-two"
        ]
    );

    let (pkg, links) = k09_urls(
        "kika",
        "https://www.kika.de/sample-show/videos/sample-folge-100",
    )
    .await;
    assert_eq!(pkg.as_deref(), Some("Sample Folge"));
    assert_eq!(links.len(), 2);

    let (pkg, links) = k09_urls("slideslive", "https://slideslive.com/38955218/sample-talk").await;
    assert_eq!(pkg.as_deref(), Some("Sample Talk"));
    assert_eq!(
        links,
        [
            "https://vod.example.invalid/abc123/master.m3u8",
            "https://slides.example.invalid/38955218/slides/original/00001.png?class=432",
            "https://slides.example.invalid/38955218/slides/original/00002.png?class=432",
        ]
    );

    let (pkg, links) = k09_urls("younow-channel", "https://www.younow.com/sampleuser").await;
    assert_eq!(pkg.as_deref(), Some("sampleuser"));
    assert_eq!(
        links,
        [
            "https://www.younow.com/sampleuser/111",
            "https://www.younow.com/sampleuser/222"
        ]
    );
}

async fn k10_hoster(id: &str, page: &str, media: &str, name: &str, offline: &str) {
    let host = catalog_host(&[id], &plugin_replay(&format!("hosters/{id}/replay.json"))).await;
    let online = host.check_online(page).await.expect(page);
    assert_eq!(online.state, OnlineState::Online, "{page}");
    let r = host.resolve_download(page).await.expect(page);
    assert_eq!(r.url, media, "{page}");
    assert_eq!(r.filename.as_deref(), Some(name), "{page}");
    let gone = host.check_online(offline).await.expect(offline);
    assert_eq!(gone.state, OnlineState::Offline, "{offline}");
}

async fn k10_hoster_state(id: &str, page: &str, offline: &str) {
    let host = catalog_host(&[id], &plugin_replay(&format!("hosters/{id}/replay.json"))).await;
    let online = host.check_online(page).await.expect(page);
    assert_eq!(online.state, OnlineState::Online, "{page}");
    let gone = host.check_online(offline).await.expect(offline);
    assert_eq!(gone.state, OnlineState::Offline, "{offline}");
}

async fn k10_hoster_online(id: &str, page: &str, name: &str, offline: &str) {
    let host = catalog_host(&[id], &plugin_replay(&format!("hosters/{id}/replay.json"))).await;
    let online = host.check_online(page).await.expect(page);
    assert_eq!(online.state, OnlineState::Online, "{page}");
    assert_eq!(online.filename.as_deref(), Some(name), "{page}");
    let gone = host.check_online(offline).await.expect(offline);
    assert_eq!(gone.state, OnlineState::Offline, "{offline}");
}

async fn k10_dec(id: &str, page: &str, pkg: &str, urls: &[&str]) {
    let host = catalog_host(
        &[id],
        &plugin_replay(&format!("decrypters/{id}/replay.json")),
    )
    .await;
    let res = host.decrypt_links(page).await.expect(page);
    assert_eq!(res.package_name.as_deref(), Some(pkg), "{page}");
    let got: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(got, urls, "{page}");
}

#[tokio::test]
async fn w14_k10_onefootball_decrypt() {
    let host = catalog_host(
        &["onefootball"],
        &plugin_replay("decrypters/onefootball/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://onefootball.com/es/clips/a1B2c3D4")
        .await
        .expect("onefootball");
    assert_eq!(res.package_name.as_deref(), Some("Sample Match Highlights"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert_eq!(
        urls,
        [
            "https://img.example.invalid/poster1.jpg",
            "https://video.example.invalid/highlights/abcd1234_720p.mp4",
            "https://video.example.invalid/highlights/abcd1234_360p.mp4",
        ]
    );
    assert!(
        host.decrypt_links("https://onefootball.com/es/clips/Gone00001")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k10_massengeschmack_hoster() {
    k10_hoster_online(
        "massengeschmack",
        "https://massengeschmack.tv/dl/fktv1/best.mp4",
        "best.mp4",
        "https://massengeschmack.tv/dl/gone-episode/best.mp4",
    )
    .await;
}

#[tokio::test]
async fn w14_k10_massengeschmack_crawler() {
    let host = catalog_host(
        &["massengeschmack-list"],
        &plugin_replay("decrypters/massengeschmack-list/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://massengeschmack.tv/play/fktv100")
        .await
        .expect("massengeschmack-list");
    assert_eq!(res.package_name.as_deref(), Some("Fernsehkritik-TV 100"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert!(
        urls.iter().any(|u| u.contains("/dl/")),
        "expected dl link in {urls:?}"
    );
    assert!(
        urls.iter().any(|u| u.contains("dl.example.invalid")),
        "expected media in {urls:?}"
    );
    assert!(
        host.decrypt_links("https://massengeschmack.tv/play/gone999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k10_likee_resolve_and_offline() {
    k10_hoster(
        "likee",
        "https://l.likee.video/v/AbCdEf01",
        "https://video.example.invalid/likee/12345678.mp4",
        "@sampleuser - Sample Likee Clip.mp4",
        "https://l.likee.video/v/Gone00001",
    )
    .await;
}

#[tokio::test]
async fn w14_k10_gamestar_decrypt() {
    let host = catalog_host(
        &["gamestar"],
        &plugin_replay("decrypters/gamestar/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://www.gamestar.de/videos/sample-game-review,123456.html")
        .await
        .expect("gamestar");
    assert_eq!(res.package_name.as_deref(), Some("Sample Game Review"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert!(urls.len() >= 2, "expected >=2 links, got {urls:?}");
    assert!(
        urls.contains(&"https://video.example.invalid/gs/sample-720p.mp4"),
        "expected content url in {urls:?}"
    );
    assert!(
        host.decrypt_links("https://www.gamestar.de/videos/gone-video,999999.html")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k10_threecat_decrypt() {
    k10_dec(
        "threecat",
        "https://www.3cat.cat/3cat/sample-show/video/1234567/",
        "Sample Program - Sample Episode Title",
        &[
            "https://media.example.invalid/3cat/video_1080.mp4",
            "https://media.example.invalid/3cat/video_720.mp4",
            "https://img.example.invalid/3cat/thumb.jpg",
        ],
    )
    .await;
    let host = catalog_host(
        &["threecat"],
        &plugin_replay("decrypters/threecat/replay.json"),
    )
    .await;
    assert!(
        host.decrypt_links("https://www.3cat.cat/3cat/gone-show/video/9999999/")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k10_gettr_resolve_and_offline() {
    k10_hoster(
        "gettr",
        "https://gettr.com/streaming/abc123def456",
        "https://hls.example.invalid/gettr/abc123/master.m3u8",
        "2025-01-01_Sample Post Title.mp4",
        "https://gettr.com/streaming/gone00000001",
    )
    .await;
}

#[tokio::test]
async fn w14_k10_music163_hoster() {
    let host = catalog_host(
        &["music163"],
        &plugin_replay("hosters/music163/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://music.163.com/song?id=1234567")
        .await
        .expect("music163 online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(
        online.filename.as_deref(),
        Some("Sample Artist - Sample Song.mp3")
    );
    let r = host
        .resolve_download("https://music.163.com/song?id=1234567")
        .await
        .expect("music163 resolve");
    assert_eq!(r.url, "https://m7.music.126.net/20240101123456/abc123.mp3");
    assert_eq!(
        r.filename.as_deref(),
        Some("Sample Artist - Sample Song.mp3")
    );
    let offline = host
        .check_online("https://music.163.com/song?id=9999999")
        .await
        .expect("music163 offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k10_music163_crawler() {
    k10_dec(
        "music163-list",
        "https://music.163.com/album?id=12345",
        "Sample Artist - Sample Album",
        &[
            "http://music.163.com/song?id=111",
            "http://music.163.com/song?id=222",
        ],
    )
    .await;
    let host = catalog_host(
        &["music163-list"],
        &plugin_replay("decrypters/music163-list/replay.json"),
    )
    .await;
    assert!(
        host.decrypt_links("https://music.163.com/album?id=99999")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k10_odysee_resolve_hls() {
    k10_hoster(
        "odysee",
        "https://odysee.com/@sample-video:abc123def456",
        "https://cdn.example.invalid/odysee/abc123/master.m3u8",
        "2025-01-01_Sample Odysee Video.mp4",
        "https://odysee.com/@gone-video:zzz999",
    )
    .await;
}

#[tokio::test]
async fn w14_k10_gopro_hoster_head_check() {
    k10_hoster_state(
        "gopro",
        "https://gopro.com/downloadfree/abc123/variant1",
        "https://gopro.com/downloadfree/gone001/variant1",
    )
    .await;
}

#[tokio::test]
async fn w14_k10_gopro_crawler_collection() {
    k10_dec(
        "gopro-list",
        "https://gopro.com/v/AbCdEf01",
        "Sample GoPro Collection",
        &[
            "https://gopro.com/downloadfree/media001/source",
            "https://gopro.com/downloadfree/media002/source",
        ],
    )
    .await;
    let host = catalog_host(
        &["gopro-list"],
        &plugin_replay("decrypters/gopro-list/replay.json"),
    )
    .await;
    assert!(
        host.decrypt_links("https://gopro.com/v/Gone00001")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k10_pluralsight_crawler() {
    let host = catalog_host(
        &["pluralsight-list"],
        &plugin_replay("decrypters/pluralsight-list/replay.json"),
    )
    .await;
    let res = host
        .decrypt_links("https://app.pluralsight.com/library/courses/abc123def456789012345678")
        .await
        .expect("pluralsight-list");
    assert_eq!(res.package_name.as_deref(), Some("Sample Course"));
    let urls: Vec<&str> = res.links.iter().map(|l| l.url.as_str()).collect();
    assert!(
        urls.iter().any(|u| u.contains("clipId=clip001")),
        "expected clip link in {urls:?}"
    );
    assert!(
        urls.iter().any(|u| u.contains("files.example.invalid")),
        "expected direct link in {urls:?}"
    );
    assert!(
        host.decrypt_links("https://app.pluralsight.com/library/courses/gone00000000000000000000")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn w14_k10_pluralsight_hoster_can_handle() {
    let host = catalog_host(
        &["pluralsight"],
        &plugin_replay("hosters/pluralsight/replay.json"),
    )
    .await;
    assert!(
        host.find(
            "https://app.pluralsight.com/course-player?clipId=abc123def456",
            PluginKind::Hoster
        )
        .await
        .is_some()
    );
}

#[tokio::test]
async fn w14_k10_mocha_my_check_online() {
    let host = catalog_host(
        &["mocha-my"],
        &plugin_replay("hosters/mocha-my/replay.json"),
    )
    .await;
    let online = host
        .check_online("https://mocha.my/dl/AbCdEf012345")
        .await
        .expect("mocha-my online");
    assert_eq!(online.state, OnlineState::Online);
    assert_eq!(online.filename.as_deref(), Some("sample-file.zip"));
    let offline = host
        .check_online("https://mocha.my/dl/Gone000000001")
        .await
        .expect("mocha-my offline");
    assert_eq!(offline.state, OnlineState::Offline);
}

#[tokio::test]
async fn w14_k10_can_handle_all() {
    let host = catalog_host(
        &[
            "massengeschmack",
            "massengeschmack-list",
            "likee",
            "onefootball",
            "gamestar",
            "threecat",
            "gettr",
            "music163",
            "music163-list",
            "odysee",
            "gopro",
            "gopro-list",
            "pluralsight",
            "pluralsight-list",
            "mocha-my",
        ],
        &plugin_replay("hosters/massengeschmack/replay.json"),
    )
    .await;
    let cases: &[(&str, PluginKind)] = &[
        (
            "https://massengeschmack.tv/dl/fktv1/best.mp4",
            PluginKind::Hoster,
        ),
        (
            "https://cdn.massengeschmack.tv/deliver/video.mp4",
            PluginKind::Hoster,
        ),
        ("https://likee.video/@user/video/12345", PluginKind::Hoster),
        ("https://l.likee.video/v/AbCd", PluginKind::Hoster),
        (
            "https://onefootball.com/la/clips/Abc123",
            PluginKind::Decrypter,
        ),
        (
            "https://gamestar.de/videos/test,123.html",
            PluginKind::Decrypter,
        ),
        (
            "https://www.3cat.cat/show/video/12345/",
            PluginKind::Decrypter,
        ),
        ("https://gettr.com/streaming/abc123", PluginKind::Hoster),
        ("https://music.163.com/song?id=12345", PluginKind::Hoster),
        (
            "https://music.163.com/album?id=12345",
            PluginKind::Decrypter,
        ),
        ("https://odysee.com/@user:abc123/title", PluginKind::Hoster),
        ("https://lbry.tv/$/embed/user/file-id", PluginKind::Hoster),
        (
            "https://gopro.com/downloadfree/abc/var1",
            PluginKind::Hoster,
        ),
        ("https://gopro.com/v/AbCdEf01", PluginKind::Decrypter),
        (
            "https://app.pluralsight.com/course-player?clipId=abc",
            PluginKind::Hoster,
        ),
        (
            "https://app.pluralsight.com/library/courses/abc123",
            PluginKind::Decrypter,
        ),
        ("https://mocha.my/dl/AbCdEf01", PluginKind::Hoster),
    ];
    for (url, kind) in cases {
        let found = host.find(url, *kind).await.expect(url);
        match kind {
            PluginKind::Hoster => {
                assert!(matches!(&found.kind, PluginKind::Hoster), "{url}");
            }
            PluginKind::Decrypter => {
                assert!(matches!(&found.kind, PluginKind::Decrypter), "{url}");
            }
            PluginKind::Multihost => {}
        }
    }
}
