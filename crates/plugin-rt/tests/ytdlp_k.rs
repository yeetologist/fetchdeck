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
