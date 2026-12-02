# JDownloader plugins FetchDeck does not support yet

Snapshot from 2026-12-02, updated after Wave 14: 1671 rows. The Java plugins are in `svn_trunk/src/jd/plugins/{hoster,decrypter}`, and FetchDeck's are in `rust/plugins/{hosters,decrypters,multihosters,lib}`.

A plugin counts as supported when one of its domains (or its main domain label) appears in a FetchDeck plugin source. Every other Java plugin is listed below, grouped by why it isn't supported. Each row is one Java plugin class, or one census domain of a template family.

## Never triaged (4)

Java plugins with no FetchDeck plugin and no triage entry in `MAP.md`. That covers alive census domains with no MAP mention, alive template-family domains, and plugin classes that never went into any census (subclasses of other base classes, abstract bases, and plugins that work out their domains at runtime).

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `GoogleShortURL2.java` | decrypter | share.google |  | missed by label match (`share`) |
| `PinterestCom.java` | hoster | pinterest.com, pinterest.co.uk, pinterest.de (+20) |  | `redirector` only handles `api.pinterest.com/url_shortener/`, not pins |
| `PinterestComShorturl.java` | decrypter | pin.it |  | missed by label match (`pin`) |
| `SimpleHtmlBasedGalleryPlugin.java` | decrypter | erocurves.com, xxxporn.pics, fapcat.com (+5) |  | missed by label match (`xxxporn`); 8 gallery domains |

## Wave 13 candidates (recovered) (0)

Recovered from `census: challenge` false positives (HTTP 200 pages carrying Cloudflare's passive `challenge-platform` beacon), `svn_trunk` API-backed plugins, and prior bot-wall skips that now answer cleanly. Sorted by Tranco rank.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|

## Skipped, with a reason (920)

Triaged and grouped by implementability tier (from actionable now down to dead/out-of-scope):

| Tier | Category | Rows | Why |
|---|---|---:|---|
| **1 — Implementable now** | HLS / m3u8 streams | 46 | Unblocked by Wave 14 pure-Rust HLS downloader (`crates/core/src/engine/hls.rs`, `plugins/lib/hls.ts`). |
| **1 — Implementable now** | Ready & minor follow-ups | 18 | Broker-solvable CAPTCHAs, minor XFS family options (`http` fallback / offline marker), non-multihost plugins skipped during multihost triage, or straightforward unimplemented hosts. |
| **1 — Implementable now** | yt-dlp / fallback candidates | 19 | Sites that can use `preferYtdlp: true` routing or remain delegated to `yt-dlp`. |
| **1 — Implementable now** | Needs live sample link | 9 | Site is alive, but no live file/paste URL was available during triage to verify selectors or offline markers. |
| **2 — Needs engine/rt** | HTTP & contract gaps | 10 | Requires engine or plugin-rt additions: POST-body downloads, HTTP `PUT`, or async multihost polling. |
| **2 — Needs engine/rt** | Image CAPTCHA (binary fetch) | 19 | Requires binary image fetch in `plugin-rt` and image-CAPTCHA broker/solver support. |
| **2 — Needs engine/rt** | JS eval, signed flows & redesigned sites | 48 | Requires JS evaluation / signature reverse-engineering, SPA API discovery, or porting from scratch after a site redesign. |
| **3 — External gate** | Account / paid / premium-only | 162 | No free download path; requires a paid subscription, members-only account, or login credentials. |
| **3 — External gate** | Bot wall / Cloudflare / PoW / CAPTCHA | 86 | Blocked by Cloudflare challenges, Anubis PoW, Turnstile, reCAPTCHA/hCaptcha walls, or geo/403 blocks. |
| **3 — External gate** | Ad wall / shorteners / aggregators | 42 | Ad-monetized link shorteners, link protectors, cam affiliates, or third-party embed aggregators. |
| **3 — External gate** | DRM | 22 | Protected by DRM (Widevine/Joyn/AES-CTR) and not decryptable without keys. |
| **4 — Pointless** | Discontinued / dead / parked / unreachable | 399 | Shut down, parked, taken over, NXDOMAIN, persistent timeout/TLS/522 failure, or already marked offline in the reference. |
| **4 — Pointless** | Already covered / migrated | 9 | Superseded by an existing FetchDeck plugin or permanently migrated into another host. |
| **4 — Pointless** | Out of scope / non-hoster | 31 | Usenet providers, CAPTCHA solver services (core solver candidates, not hosters), policy exclusions, or no fixed URL pattern. |

### Tier 1 — Implementable now: HLS / m3u8 streams (46)

Unblocked by Wave 14 pure-Rust HLS downloader (`crates/core/src/engine/hls.rs`, `plugins/lib/hls.ts`).

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `ComicWalkerCom.java` | decrypter | comic-walker.com | 11329 | site changed / HLS only |
| `AlphatvGr.java` | decrypter | alphatv.gr | 11995 | site changed / HLS only |
| `AlphatvGr.java` | hoster | alphatv.gr | 11995 | site changed / HLS only |
| `RtlBe.java` | decrypter | rtl.be | 15016 | site changed / HLS only |
| `AkiHCom.java` | hoster | aki-h.com | 21403 | HLS only |
| `VideosectionCom.java` | hoster | videosection.com | 24214 | HLS only |
| `FacecastNet.java` | hoster | facecast.net | 29571 | HLS only |
| `HdsexOrg.java` | hoster | hdsex.org | 30414 | HLS only |
| `KatholischDe.java` | decrypter | katholisch.de | 34087 | HLS only |
| `BrighteonCom.java` | hoster | brighteon.com | 37977 | HLS only |
| `ArchivebateComCrawler.java` | decrypter | archivebate.com, archivebate.cc | 63156 | HLS only |
| `JavynowCom.java` | hoster | javynow.com | 67711 | HLS only |
| `SnotrCom.java` | hoster | snotr.com | 206722 | HLS only |
| `VivaTvDecrypt.java` | decrypter | tvland.com | 228520 | HLS only |
| `VixeoIo.java` | hoster | vixeo.io | 401246 | HLS only |
| `VidsonicNet.java` | hoster | vidsonic.net | 410238 | HLS only |
| `BiqleRuCrawler.java` | decrypter | novids.com | 530893 | HLS only |
| `AtvAt.java` | decrypter | atv.at | 543513 | HLS only |
| `GxplayerXyz.java` | hoster | gxplayer.xyz | 558113 | HLS only |
| `VivaTvDecrypt.java` | decrypter | mtvu.com | 558580 | HLS only |
| `SatdlCom.java` | decrypter | satdl.com | 826081 | session-dependent or HLS video |
| `OrangedoxCom.java` | decrypter | orangedox.com | 883707 | session-dependent or HLS video |
| `Hamburg1De.java` | decrypter | hamburg1.de | 974932 | session-dependent or HLS video |
| `DeluxemusicTvPlaylist.java` | decrypter | deluxemusic.de, deluxemusic.tv |  | JS-only config, HLS or multi-step JS flow |
| `DoodriveCom.java` | hoster | doodrive.com |  | JS-only config, HLS or multi-step JS flow |
| `FileImCom.java` | hoster | fileim.com |  | changed beyond reference / HLS radio |
| `GlobalFilesNet.java` | hoster | global-files.net |  | changed beyond reference / HLS radio |
| `VidcloudStreameeeeee.java` | decrypter | streameeeeee.site |  | HLS only |
| `VidsSt.java` | hoster | vids.st |  | HLS only |
| `VivaTvDecrypt.java` | decrypter | funnyclips.cc |  | changed beyond reference / HLS radio |
| `HdsexOrg.java` | hoster | hdsex2.com | 122162 | HLS only |
| `XtremestreamCo.java` | hoster | xtremestream.co, xtremestream.xyz | 150805 | AES HLS only |
| `HotscopeTv.java` | hoster | hotscope.tv | 255357 | HLS only |
| `ZDFMediathekShorturlsMaithinkx.java` | decrypter | maithinkx.de |  | ZDF, HLS |
| `AvThNet.java` | decrypter | av-th.co, av-th.net |  | HLS only, hoster + crawler |
| `AvThXyz.java` | hoster | av-th.xyz |  | HLS only, hoster + crawler |
| `StreamclClick.java` | hoster | streamcl.click |  | encrypted HLS |
| `UnknownPornScript5.java` | hoster | bigcamtube.com |  | HLS only |
| `VidhideCom.java` | hoster | vidhide.com, vidhidepro.com, vidhidehub.com (+26) |  | now EarnVids, HLS; the reference's official download path likely CAPTCHA, no sample file seen |
| `BestcamTv.java` | hoster | bestcam.tv | 121560 | HLS-only |
| `PietsmietDe.java` | decrypter | pietsmiet.de |  | HLS-only/404 API |
| `StreamcashTo.java` | hoster | streamcash.to | 143436 | HLS-only |
| `VidaraTo.java` | hoster | vidara.to, vidara.so, vidaraa.cc (+2) | 36278 | HLS-only |
| `DoubleJNetAu.java` | hoster | doublej.net.au |  | redesigned/HLS |
| `ImcontentMe.java` | decrypter | player.imcontent.me |  | HLS-only |
| `MaisUolComBr.java` | hoster | mais.uol.com.br |  | HLS-only |

### Tier 1 — Implementable now: Ready & minor follow-ups (18)

Broker-solvable CAPTCHAs, minor XFS family options (`http` fallback / offline marker), non-multihost plugins skipped during multihost triage, or straightforward unimplemented hosts.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `MobilismOrg.java` | hoster | mobilism.org | 48305 | not a multihost: forum, video hosts, manga site, link mirror |
| `MixdropCo.java` | hoster | mixdrop.ag, mixdrop.co, mixdrop.to (+34) | 50237 | not a multihost: forum, video hosts, manga site, link mirror |
| `VoeSxCrawler.java` | decrypter | voe.sx, voe-unblock.com, voe-unblock.net (+138) | 54986 | not a multihost: forum, video hosts, manga site, link mirror |
| `BatoTo.java` | hoster | bato.to, battwo.com, batotoo.com (+54) | 97628 | not a multihost: forum, video hosts, manga site, link mirror |
| `FEmbedDecrypter.java` | decrypter | fembed.com, fembed.net, there.to (+32) |  | not a multihost: video embed host |
| `LixstreamCom.java` | hoster | lixstream.com, boxlinkqrr.com, boxlinksgc.com (+63) |  | not a multihost: video host |
| `HitFileNet.java` | hoster | hitfile.net |  | Turbobit family, CAPTCHA |
| `PobierajNet.java` | hoster | pobieraj.net, pobieraj.to, pobieraj.io (+1) |  | own front end, census `no-fingerprint` |
| `TurboBitNet.java` | hoster | turbobit.net, ifolder.com.ua, turo-bit.net (+47) |  | hCaptcha / reCAPTCHA v2 + wait: broker-solvable like `flyfiles`, so a follow-up candidate together with hitfile.net from unit-82 |
| `UploadTn.java` | hoster | upload.tn |  | XFS, but a bogus id shows a maintenance page, so dead links would read online: add with an offline marker once a real link is seen |
| `XdiskSite.java` | hoster | xdisk.site |  | XFS, but a bogus id shows a blog filler page, so dead links would read online: add with an offline marker once a real link is seen |
| `FileddCom.java` | hoster | filedd.com |  | XFS but http-only, the family fetches https: possible family option |
| `LoadstarClub.java` | hoster | loadstar.club |  | XFS, but expired TLS and only works over http, like filedd.com in unit-69: an http option for the family would unblock both |
| `PsaWf.java` | decrypter | psa.wf | 173861 | unimplemented btcut step |
| `LiteroticaCom.java` | hoster | literotica.com | 5929 | TextDownloader-only |
| `OnlineTvRecorderCom.java` | hoster | onlinetvrecorder.com | 150144 | raw IP only |
| `OffCloudCom.java` | hoster | offcloud.com |  | unimplemented |
| `SimplyPremiumCom2.java` | hoster | simply-premium.com |  | HighWayCore |

### Tier 1 — Implementable now: yt-dlp / fallback candidates (19)

Sites that can use `preferYtdlp: true` routing or remain delegated to `yt-dlp`.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `PbsOrg.java` | hoster | pbs.org | 934 | yt-dlp |
| `IgnCom.java` | decrypter | ign.com | 2080 | yt-dlp |
| `ORFMediathek.java` | hoster | orf.at | 3375 | yt-dlp |
| `ArdmediathekEmbed.java` | decrypter | swrfernsehen.de, swr.de | 4097 | yt-dlp |
| `ArdMediathekRedirector.java` | decrypter | ard.de | 14956 | yt-dlp |
| `SproutVideoCom.java` | hoster | sproutvideo.com | 32781 | yt-dlp |
| `FrancetelevisionsCom.java` | hoster | francetelevisions.fr | 37918 | yt-dlp |
| `VivaTvDecrypt.java` | decrypter | mtv.co.uk | 97215 | yt-dlp |
| `VivaTvDecrypt.java` | decrypter | mtv.com.au | 469942 | yt-dlp |
| `ORFMediathekDecrypter.java` | decrypter | tvthek.orf.at |  | yt-dlp |
| `TrnTblMe.java` | decrypter | trntbl.me |  | yt-dlp |
| `VivaTvDecrypt.java` | decrypter | mtviggy.com |  | yt-dlp/HLS |
| `EroVideoNet.java` | decrypter | ero-video.net |  | flowplayer HLS only, yt-dlp |
| `PeerTubeCrawler.java` | decrypter | joinpeertube.org |  | yt-dlp |
| `ThisAVCom.java` | hoster | thisav.com |  | DASH, left to yt-dlp |
| `PeestreamCom.java` | hoster | peestream.com, peeplayer.com |  | HLS only, left to yt-dlp |
| `VidyardCom.java` | hoster | vidyard.com | 7455 | yt-dlp |
| `OrfAt.java` | decrypter | orf.at | 3375 | yt-dlp |
| `JoinPeerTubeOrg.java` | hoster | joinpeertube.org |  | yt-dlp |

### Tier 1 — Implementable now: Needs live sample link (9)

Site is alive, but no live file/paste URL was available during triage to verify selectors or offline markers.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `PicstateCom.java` | hoster | picstate.com | 124084 | shape unverifiable |
| `GigaPetaCom.java` | hoster | gigapeta.com | 274756 | no file-page reference |
| `GigapetaComFolder.java` | decrypter | gigapeta.com | 274756 | no file-page reference |
| `GenericRedirectors.java` | decrypter | ixxx.com | 1462 | `/out/?l=` only 302s to the home page, unverifiable |
| `AnonfileDe.java` | hoster | anonfile.de |  | client-rendered XFS UI, no sample link |
| `LnkAcbIm.java` | decrypter | lnk.acb.im |  | paste index 500, no live paste found |
| `VidozaNet.java` | hoster | vidoza.net, vidoza.org, videzz.net |  | every known link 404, no sample |
| `EspafilesCom.java` | hoster | espafiles.com, bajafiles.com |  | template placeholders, every known file 404 |
| `FileKareliaRu.java` | hoster | file.karelia.ru |  | alive, no public file link to verify |

### Tier 2 — Needs engine / runtime work: HTTP & contract gaps (10)

Requires engine or plugin-rt additions: POST-body downloads, HTTP `PUT`, or async multihost polling.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `UpfilesIo.java` | hoster | upfiles.com, upfiles.app, upfiles.io (+5) | 28872 | POST-only downloads, which the engine cannot do |
| `ZMagsCom.java` | hoster | zmags.com | 30520 | POST-only downloads, which the engine cannot do |
| `SledujtetoCz.java` | hoster | sledujteto.cz | 178590 | POST-only link |
| `WindfilesCom.java` | hoster | windfiles.com | 505074 | POST-only jump form |
| `MegawrzutaPl.java` | hoster | megawrzuta.pl | 743705 | POST file body |
| `GigabazaRu.java` | hoster | gigabaza.ru | 884516 | POST file body |
| `PicdropCom.java` | hoster | picdrop.com | 24333 | requires HTTP PUT |
| `PutIO.java` | hoster | put.io | 121537 | requires HTTP PUT |
| `DailyleechCom.java` | hoster | dailyleech.com |  | async polling contract |
| `FileBitPl.java` | hoster | filebit.pl |  | async polling contract |

### Tier 2 — Needs engine / runtime work: Image CAPTCHA (binary fetch) (19)

Requires binary image fetch in `plugin-rt` and image-CAPTCHA broker/solver support.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `FastShareCz.java` | hoster | fastshare.cloud, fastshare.live, fastshare.cz (+3) | 78857 | image CAPTCHA, which needs binary fetch |
| `UlozTo.java` | hoster | uloz.to, ulozto.sk, ulozto.cz (+2) | 125782 | image CAPTCHA |
| `UlozToFolder.java` | decrypter | uloz.to, ulozto.sk, ulozto.cz (+2) | 125782 | image CAPTCHA |
| `TitulkyCom.java` | hoster | titulky.com | 279628 | image CAPTCHA |
| `EdiskCz.java` | hoster | edisk.cz, edisk.sk, edisk.eu | 372334 | image CAPTCHA |
| `AxfcNet.java` | hoster | axfc.net | 386586 | image CAPTCHA |
| `HostUjeNet.java` | hoster | hostuje.net | 539203 | packed JS + image CAPTCHA |
| `DaddyScriptsDaddysLinkProtector.java` | decrypter | lnk.snahp.eu |  | image/click CAPTCHA |
| `GoogleDriveDirectoryIndex.java` | hoster | cdn.web-dl.eu.org |  | image CAPTCHA on every page |
| `GrabItShareCom.java` | hoster | grabitshare.com |  | image CAPTCHA |
| `LocknexCom.java` | decrypter | locknex.com |  | image/click CAPTCHA |
| `Q32Pw.java` | decrypter | q32.pw, q32.link, q32.ru |  | image-click CAPTCHA |
| `TropicShareCom.java` | hoster | tropicshare.com |  | image CAPTCHA |
| `OnlySpankingOrg.java` | decrypter | onlyspanking.video, onlyspanking.org | 590907 | image CAPTCHA on every page |
| `OnlySpankingOrgSpankingPhotos.java` | decrypter | spanking.photos | 635877 | image CAPTCHA on every page |
| `XunniupanCom.java` | hoster | xunniuyun.com, xunniufxpan.com, xunniuwp.com (+6) |  | image CAPTCHA |
| `PornRoleplayOrg.java` | decrypter | pornroleplay.org |  | image CAPTCHA |
| `CnnT.java` | decrypter | canna-power.to, canna.to | 424508 | binary PNG CAPTCHA |
| `BaixarPremiumNet.java` | hoster | baixarpremium.net |  | login image CAPTCHA |

### Tier 2 — Needs engine / runtime work: JS eval, signed flows & redesigned sites (48)

Requires JS evaluation / signature reverse-engineering, SPA API discovery, or porting from scratch after a site redesign.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `HitomiLa.java` | decrypter | hitomi.la | 1455 | needs JS eval |
| `SternDe.java` | hoster | stern.de | 3832 | site changed |
| `MyPikpakCom.java` | hoster | mypikpak.com, mypikpak.net, pickpackapp.com | 7208 | signed flows |
| `HanimeTv.java` | hoster | hanime.tv | 7594 | signed flows |
| `Mangafox.java` | decrypter | fanfox.net | 7855 | needs JS eval |
| `Mangafox.java` | hoster | fanfox.net, mangahome.com | 7855 | needs JS eval |
| `OneTwoThreePanComFolder.java` | decrypter | 123pan.com | 33759 | signed API |
| `FourPlayersDe.java` | hoster | 4players.de | 35537 | site changed |
| `FourPlayersDeCrawler.java` | decrypter | 4players.de | 35537 | site changed |
| `MangahomeComCrawler.java` | decrypter | mangahome.com | 61254 | needs JS eval |
| `WunschgutscheinCouponDownload.java` | hoster | wunschgutschein.de | 142126 | mutating voucher/SPA |
| `PandoraTV.java` | hoster | pandora.tv | 176854 | JS-signed |
| `EasyuploadIo.java` | hoster | easyupload.io | 256345 | JS-eval |
| `UploadgigCom.java` | hoster | uploadgig.com | 328692 | JS-eval |
| `ZincdriveCom.java` | hoster | zincdrive.com, zdrive.to | 848650 | CSRF + session gate |
| `ContainerCool.java` | decrypter | container.cool |  | changed beyond reference / redirects away |
| `FiveSingCom.java` | hoster | 5sing.kugou.com |  | signed API |
| `ShaHidMbcNetDecrypter.java` | decrypter | bluefishtv.com |  | changed beyond reference / redirects away |
| `ThirteenDlNet.java` | decrypter | 13dl.net, 13dl.link, 13dl.to |  | changed beyond reference |
| `TrainbitCom.java` | hoster | trainbit.com |  | changed beyond reference |
| `UbUniKoelnDe.java` | decrypter | ub.uni-koeln.de |  | changed beyond reference / unverifiable |
| `Up2shaRe.java` | hoster | up2sha.re |  | JS-rendered SPA |
| `UpFileVn.java` | hoster | upfile.vn |  | changed beyond reference / unverifiable |
| `VidbleCom.java` | hoster | vidble.com |  | changed beyond reference / unverifiable |
| `WunschgutscheinCouponDownload.java` | hoster | wunschgutschein.at |  | mutating voucher/SPA |
| `FuqerCom.java` | hoster | fuqer.com | 61989 | signed media URL built in JS, changed beyond reference |
| `GayTubeCom.java` | hoster | gaytube.com | 306584 | moved to a YouPorn-network layout, changed beyond reference |
| `AniStreamCom.java` | hoster | ani-stream.com |  | now a Laravel app, not XFS |
| `DashfileNet.java` | hoster | dashfile.net |  | custom app, no longer XFS |
| `FasttGg.java` | hoster | fastt.gg |  | JS SPA, no longer XFS |
| `FilekeeperNet.java` | hoster | filekeeper.net |  | download built in JS with no form, the family cannot follow it |
| `IndiShareMe.java` | hoster | indishare.org, indishare.cc, indi-share.com (+6) |  | changed, new non-XFS site |
| `StreamupWs.java` | hoster | streamup.ws, streamup.cc, strmup.to |  | signed JS redirect |
| `UploadkingNet.java` | hoster | uploadking.net |  | now an R2 file manager |
| `UploadmallCom.java` | hoster | uploadmall.com |  | JWT JS redirect on the home page; file pages not checked |
| `UploadrajaCom.java` | hoster | uploadraja.com |  | JWT JS redirect on the home page; file pages not checked |
| `VidmolyTo.java` | hoster | vidmoly.me, vidmoly.biz, vidmoly.to (+1) |  | now a storage SPA, no live sample |
| `XvideosharingCom.java` | hoster | xvideosharing.com |  | new apps, not XFS |
| `ZofileCom.java` | hoster | zofile.com |  | new apps, not XFS |
| `File2btcCom.java` | hoster | file2btc.com |  | JS token redirect |
| `ImgcubbyCom.java` | hoster | imgcubby.com |  | changed/redirect |
| `NippyShareCom.java` | hoster | nippyfile.com |  | redirected/changed |
| `ReadAllComics.java` | decrypter | readallcomics.com |  | changed beyond ref |
| `SexyAndFunnyCom.java` | hoster | sexyandfunny.com | 233636 | changed to WP |
| `IvPasteCom.java` | decrypter | ivpaste.com | 294401 | truncated HTML |
| `WunschgutscheinCouponCrawler.java` | decrypter | wunschgutschein.de | 142126 | mutating voucher/SPA |
| `WunschgutscheinCouponCrawler.java` | decrypter | wunschgutschein.at |  | mutating voucher/SPA |
| `SimplyDebridCom.java` | hoster | simply-debrid.com |  | SPA |

### Tier 3 — External gate: Account / paid / premium-only (162)

No free download path; requires a paid subscription, members-only account, or login credentials.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `OracleCom.java` | hoster | oracle.com | 221 | account required |
| `OracleComCrawler.java` | decrypter | oracle.com | 221 | account required |
| `ScribdCom.java` | hoster | scribd.com | 505 | account required |
| `ScribdComCrawler.java` | decrypter | scribd.com | 505 | account required |
| `FourSharedCom.java` | hoster | 4shared.com | 4192 | account required |
| `FourSharedComFolder.java` | decrypter | 4shared.com | 4192 | account required |
| `TeraboxComFolder.java` | decrypter | terabox.com, teraearn.com, 1024tera.com (+8) | 4507 | account required |
| `ChoMikujPl.java` | hoster | chomikuj.pl | 13401 | bot wall + account required |
| `ChoMikujPlFolder.java` | decrypter | chomikuj.pl | 13401 | bot wall + account required |
| `StreamrecorderIo.java` | hoster | streamrecorder.io | 19517 | account required |
| `SuicidegirlsCom.java` | hoster | suicidegirls.com | 50768 | paid |
| `SuicidegirlsComCrawler.java` | decrypter | suicidegirls.com | 50768 | paid |
| `MydirtyhobbyCom.java` | hoster | mydirtyhobby.com, mydirtyhobby.de | 52050 | paid |
| `SoundSnapCom.java` | hoster | soundsnap.com | 64381 | paid |
| `SoundSnapComCrawler.java` | decrypter | soundsnap.com | 64381 | paid |
| `AventertainmentsCom.java` | hoster | aventertainments.com | 65699 | paid |
| `AventertainmentsComCrawler.java` | decrypter | aventertainments.com | 65699 | paid |
| `FotografDe.java` | decrypter | fotograf.de | 100362 | password galleries |
| `YoutvDe.java` | hoster | youtv.de | 100501 | account, premium or multihost |
| `SeedrCc.java` | hoster | seedr.cc | 124184 | account, premium or multihost |
| `SeedrCcCrawler.java` | decrypter | seedr.cc | 124184 | account, premium or multihost |
| `RomHustlerCrawler.java` | decrypter | romhustler.org, romhustler.net | 168410 | account |
| `RomulationOrg.java` | hoster | romulation.org | 175132 | guest limit, paid for large files |
| `MultCloudCom.java` | hoster | multcloud.com | 178174 | account |
| `SdilejCz.java` | hoster | sdilej.cz | 192017 | account |
| `OdriveCom.java` | hoster | odrive.com | 204529 | account |
| `OdriveComCrawler.java` | decrypter | odrive.com | 204529 | account |
| `FilesMonsterCom.java` | hoster | filesmonster.com | 248963 | premium only |
| `FilesMonsterComFolder.java` | decrypter | filesmonster.com | 248963 | premium only |
| `MtlAreRg.java` | decrypter | metalarea.org | 304072 | account |
| `FeemooCom.java` | hoster | feemoo.com, feimaoyun.com | 711898 | paid only |
| `ClictuneCom.java` | decrypter | clictune.com, mylinks.xyz, dlink4.com (+1) |  | ad-wall/paid shortener |
| `CloudgenicNet.java` | hoster | cloudgenic.net |  | account/login |
| `ConexaomegaCom.java` | hoster | conexaomega.com |  | account/login |
| `ConexaomegaComBr.java` | hoster | conexaomega.com.br |  | account/login |
| `HatfileCom.java` | hoster | hatfile.com |  | premium only |
| `JubaGetCom.java` | hoster | jubaget.com, juba-get.com |  | multihoster; login flow not supported: reCAPTCHA / hCaptcha / Turnstile on login |
| `LinkgenVip.java` | hoster | linkgen.vip |  | multihoster; login flow not supported: reCAPTCHA / hCaptcha / Turnstile on login |
| `LiveMixtapesComDecrypter.java` | decrypter | livemixtap.es |  | anti-DDoS + account |
| `MegaloadOrg.java` | hoster | megaload.org |  | premium/account |
| `MooncloudSite.java` | hoster | mooncloud.site |  | premium/account |
| `MooncloudSiteCrawler.java` | decrypter | mooncloud.site |  | premium/account |
| `OtrDatenkellerNet.java` | hoster | otr.datenkeller.net, otr.datenkeller.at |  | ticket queue of up to 600 min |
| `PanBaiduCom.java` | decrypter | pan.baidu.com |  | broken login |
| `ParteeeyDe.java` | hoster | parteeey.de |  | account/multihoster |
| `ParteeeyDeGallery.java` | decrypter | parteeey.de |  | account/multihoster |
| `PremiumizeMeZeveraFolder.java` | decrypter | zevera.com |  | multihoster service |
| `RapidoxPl.java` | hoster | rapidox.pl |  | multihoster; login flow not supported: reCAPTCHA v2 on the login form, no API |
| `RapidsPl.java` | hoster | rapids.pl |  | account/multihoster |
| `ShortxlinksCom.java` | decrypter | arlinks.in |  | ad-wall/paid shortener |
| `SuperdownComBr.java` | hoster | superdown.com.br |  | multihoster; login flow not supported: reCAPTCHA v2 on the login form, no API |
| `TeraboxUrlShortener.java` | decrypter | terabox.fun, terastream.fun |  | account required |
| `TrinimixzoneCom.java` | hoster | trinimixzone.com |  | account/premium only |
| `TrnmxznCm.java` | decrypter | trinimixzone.com |  | account/premium only |
| `TwojLimitPl.java` | hoster | twojlimit.pl |  | account/premium only |
| `WrzutaNet.java` | hoster | wrzuta.net |  | account |
| `JulesjordanComDecrypter.java` | decrypter | julesjordan.com | 106566 | Pornportal |
| `AbbyWintersCom.java` | hoster | abbywinters.com | 110385 | Pornportal |
| `BadoinkvrCom.java` | hoster | povr.com | 113810 | Pornportal |
| `PornportalCom.java` | hoster | realitykings.com, gfleaks.com, inthevip.com (+15) | 117163 | Pornportal |
| `PornportalCom.java` | hoster | letsdoeit.com | 161237 | Pornportal, account only |
| `PornportalCom.java` | hoster | mofos.com, publicpickups.com, iknowthatgirl.com (+1) | 185697 | Pornportal, account only |
| `PornportalCom.java` | hoster | digitalplayground.com | 207183 | account/premium only |
| `PornportalCom.java` | hoster | twistys.com, teenpinkvideos.com | 225839 | account/premium only |
| `PornportalCom.java` | hoster | fakehub.com, femalefaketaxi.com, fakedrivingschool.com (+1) | 236321 | account/premium only |
| `BentBoxCo.java` | hoster | bentbox.co | 245442 | account/premium only |
| `BentBoxCoCrawler.java` | decrypter | bentbox.co | 245442 | account/premium only |
| `PornportalCom.java` | hoster | spicevids.com, babes.com, blackisbetter.com | 254561 | account/premium only |
| `XArt.java` | decrypter | x-art.com | 254575 | account/premium only |
| `XArtCom.java` | hoster | x-art.com | 254575 | hoster + crawler |
| `PornportalCom.java` | hoster | seancody.com | 305010 | account/members-only adult network (no free path) |
| `CzechavCom.java` | hoster | czechav.com | 327199 | hoster + crawler |
| `CzechavComCrawler.java` | decrypter | czechav.com | 327199 | hoster + crawler |
| `PornportalCom.java` | hoster | sexyhub.com, fitnessrooms.com | 422134 | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | transangels.com | 433652 | account/members-only adult network (no free path) |
| `VipissyCom.java` | hoster | vipissy.com | 447947 | account only |
| `PornportalCom.java` | hoster | transsensual.com | 557626 | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | propertysex.com | 617592 | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | hentaipros.com | 658749 | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | trueamateurs.com | 896772 | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | milehighmedia.com, sweetheartvideo.com, realityjunkies.com | 903413 | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | dancingbear.com | 921220 | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | erito.com, eritos.com | 927554 | account/members-only adult network (no free path) |
| `EroScriptsComCrawler.java` | decrypter | discuss.eroscripts.com |  | account only |
| `EvilangelAdulttimeCom.java` | hoster | adulttime.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelBlowpassCom.java` | hoster | blowpass.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilAngelCom.java` | hoster | evilangel.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelDfxtraCom.java` | hoster | dfxtra.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelFilthykingsCom.java` | hoster | filthykings.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelGangbangcreampieCom.java` | hoster | gangbangcreampie.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelGenderxfilmsCom.java` | hoster | genderxfilms.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelGirlfriendsfilmsCom.java` | hoster | girlfriendsfilms.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelGloryholesecretsCom.java` | hoster | gloryholesecrets.com |  | Evilangel family: account only; the reference's only free path, the evilangel.com trailer markup, is gone with the JS app |
| `EvilangelInterracialvisionCom.java` | hoster | interracialvision.com |  | account/members-only adult network (no free path) |
| `EvilangelLethalhardcoreCom.java` | hoster | lethalhardcore.com |  | account/members-only adult network (no free path) |
| `EvilangelMypervyfamilyCom.java` | hoster | mypervyfamily.com |  | account/members-only adult network (no free path) |
| `EvilangelTabooheatCom.java` | hoster | tabooheat.com |  | account/members-only adult network (no free path) |
| `EvilangelTouchmywifeCom.java` | hoster | touchmywife.com |  | account/members-only adult network (no free path) |
| `EvilangelWickedCom.java` | hoster | wicked.com |  | account/members-only adult network (no free path) |
| `EvilangelXempireCom.java` | hoster | xempire.com |  | account/members-only adult network (no free path) |
| `EvilangelZerotolerancefilmsCom.java` | hoster | zerotolerancefilms.com |  | account/members-only adult network (no free path) |
| `FilesMonsterDecrypter.java` | decrypter | filesmonster.com |  | reCAPTCHA + mostly premium, no hoster for the crawler |
| `FilozNet.java` | hoster | filoz.net |  | every file redirects to a login |
| `Gb7Pl.java` | hoster | gb7.pl |  | multihoster, account only |
| `MaximumUsenetCom.java` | hoster | maximumusenet.com |  | Cloudflare, account only |
| `NoPremiumPl.java` | hoster | nopremium.pl |  | paid multihoster, no account |
| `PanBaiduComCrawler.java` | decrypter | pan.baidu.com, yun.baidu.com |  | broken login |
| `QtyFilesCom.java` | hoster | qtyfiles.com |  | every file premium only |
| `RapideoPl.java` | hoster | rapideo.net |  | multihosters, account only |
| `RapidtrafficPl.java` | hoster | rapidtraffic.pl |  | multihosters, account only |
| `Tb7Pl.java` | hoster | tb7.pl |  | multihoster |
| `TerabytezOrg.java` | hoster | terabytez.org |  | login required |
| `XnxxGold.java` | hoster | xnxx.gold |  | account only |
| `XsNewsNl.java` | hoster | xsnews.nl |  | account only |
| `Xt7Pl.java` | hoster | xt7.pl |  | account only |
| `ZeveraCom.java` | hoster | zevera.com |  | multihoster |
| `BangbrosCom.java` | hoster | mygf.com |  | Bangbros hoster + crawler |
| `BangbrosComCrawler.java` | decrypter | mygf.com |  | Bangbros hoster + crawler |
| `BangCom.java` | hoster | eroticavipclub.com |  | Bang |
| `EroScriptsCom.java` | decrypter | discuss.eroscripts.com |  | hoster + crawler |
| `EroScriptsCom.java` | hoster | discuss.eroscripts.com |  | hoster + crawler |
| `FantasymassageCom.java` | decrypter | fantasymassage.com |  | hoster + crawler |
| `FantasymassageCom.java` | hoster | fantasymassage.com |  | hoster + crawler |
| `JulesjordanComDecrypter.java` | decrypter | auntjudysxxx.com |  | Julesjordan family, account only; trailers only for free visitors |
| `JulesjordanComDecrypter.java` | decrypter | girlgirl.com |  | Julesjordan family, account only; trailers only for free visitors |
| `JulesjordanComDecrypter.java` | decrypter | manuelferrara.com |  | Julesjordan family, account only; trailers only for free visitors |
| `JulesjordanComDecrypter.java` | decrypter | spermswallowers.com |  | Julesjordan family, account only; trailers only for free visitors |
| `JulesjordanComDecrypter.java` | decrypter | theassfactory.com |  | Julesjordan family, account only; trailers only for free visitors |
| `PornportalCom.java` | hoster | adultmobile.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | biempire.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | lilhumpers.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | metrohd.com, familyhookups.com, kinkyspa.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | pornportal.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | site-ma.touchmywife.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | spankwirepremium.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | squirted.com |  | account/members-only adult network (no free path) |
| `PornportalCom.java` | hoster | whynotbi.com |  | account/members-only adult network (no free path) |
| `TwentyOneMembersCom.java` | hoster | 21members.com |  | account only |
| `TwntnMmbrsCm.java` | decrypter | 21members.com |  | account only |
| `VipfileCc.java` | hoster | vipfile.cc |  | premium only since 2022 |
| `WorldClipsRu.java` | hoster | worldclips.ru |  | account only per the reference |
| `F95zoneTo.java` | hoster | f95zone.to | 2135 | login-only dummy |
| `MetArtCom.java` | hoster | metartnetwork.com | 94812 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | metart.com | 110676 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | sexart.com | 205904 | MetArt reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | alsscan.com | 268223 | MetArt reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | metartx.com | 329713 | MetArt reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | vivthomas.com | 359051 | reCAPTCHA v2 account-only |
| `ZbigzCom.java` | hoster | zbigz.com | 386155 | reCAPTCHA v2 login |
| `MetArtCom.java` | hoster | thelifeerotic.com | 462664 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | errotica-archives.com | 519554 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | eroticbeauty.com | 529958 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | stunning18.com | 546821 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | eternaldesire.com | 582910 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | straplez.com | 586541 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | rylskyart.com | 671977 | reCAPTCHA v2 account-only |
| `MetArtCom.java` | hoster | domai.com | 728171 | reCAPTCHA v2 account-only |
| `CboxeraCom.java` | hoster | cboxera.com |  | login reCAPTCHA |
| `MetArtCom.java` | hoster | lovehairy.com |  | MetArt |
| `PanBaiduCom.java` | hoster | pan.baidu.com |  | broken login |
| `LeechallIo.java` | hoster | leechall.io |  | hCaptcha login |
| `MetArtCom.java` | hoster | goddessnudes.com |  | MetArt |

### Tier 3 — External gate: Bot wall / Cloudflare / PoW / CAPTCHA (86)

Blocked by Cloudflare challenges, Anubis PoW, Turnstile, reCAPTCHA/hCaptcha walls, or geo/403 blocks.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `Etsy.java` | decrypter | etsy.com | 341 | bot wall |
| `DeviantArtCom.java` | hoster | deviantart.com | 579 | bot wall |
| `DeviantArtComCrawler.java` | decrypter | deviantart.com | 579 | bot wall |
| `ShutterStockCom.java` | hoster | shutterstock.com | 1930 | bot wall |
| `MathworksCom.java` | hoster | mathworks.com | 2975 | bot wall |
| `SerienStreamTo.java` | decrypter | aniworld.to, aniworld.info | 8422 | CAPTCHA wall |
| `DegooCom.java` | decrypter | degoo.com | 24606 | bot wall |
| `DegooCom.java` | hoster | degoo.com | 24606 | bot wall |
| `SoundClickCom.java` | hoster | soundclick.com | 25939 | bot wall |
| `HentaiFoundryComGallery.java` | decrypter | hentai-foundry.com | 32686 | bot wall |
| `ExposureCo.java` | decrypter | exposure.co | 42144 | bot wall |
| `CumcamsCc.java` | hoster | cumcams.cc | 52415 | bot wall |
| `FypttTo.java` | hoster | fyptt.to | 62882 | bot wall |
| `LiveDriveComFolder.java` | decrypter | livedrive.com | 72954 | bot wall |
| `PoopeegirlsCom.java` | hoster | poopeegirls.com | 73275 | bot wall |
| `SnipboardIo.java` | hoster | snipboard.io | 91372 | bot wall |
| `UploadsRu.java` | hoster | uploads.ru | 110346 | bot wall |
| `AnimeUltimeNet.java` | hoster | anime-ultime.net | 474974 | 403 / Cloudflare block |
| `CopyCaseCom.java` | hoster | copycase.com | 615146 | 403 / Cloudflare block |
| `EmulatorgamesNet.java` | decrypter | emulatorgames.net | 705494 | bot wall |
| `BoxCaCom.java` | hoster | boxca.com |  | 403 / Cloudflare |
| `Cloud1und1De.java` | decrypter | cloud.1und1.de |  | challenge gate |
| `CloudMailRuDecrypter.java` | decrypter | cloud.mail.ru |  | challenge gate |
| `CopyCaseCom.java` | hoster | uxlo.com |  | Cloudflare 403 |
| `ForumXDADevelopersCom.java` | hoster | forum.xda-developers.com |  | PoW bot wall |
| `FourShareVnFolder.java` | decrypter | 4share.vn |  | broken API/reCAPTCHA |
| `In91vipWin.java` | decrypter | in91vip.win |  | shortener + CAPTCHA/ad wall |
| `In91vipWin.java` | decrypter | lnk2.cc |  | shortener + CAPTCHA/ad wall |
| `LinkboxToCrawlerShorturls.java` | decrypter | lbx.to, lbx.so |  | shortener + CAPTCHA/ad wall |
| `OiiIo.java` | decrypter | oii.io |  | ad wall + CAPTCHA |
| `RinkuMe.java` | decrypter | rinku.me |  | ad wall + CAPTCHA |
| `SzrtPl.java` | decrypter | szort.pl |  | JS bot challenge |
| `ToplikPl.java` | hoster | toplik.pl |  | Cloudflare 403 |
| `AvxHmeWCrawler.java` | decrypter | avxhome.st, xsava.xyz, avxhm.in (+15) | 72063 | every `/go/` link needs hCaptcha + CSRF; crawler output would be unresolvable |
| `MuchohentaiCom.java` | hoster | muchohentai.com | 96091 | files behind reCAPTCHA, reference has downloads disabled |
| `Open3dlabCom.java` | hoster | smutba.se | 96673 | Anubis proof-of-work on every page |
| `Open3dlabCom.java` | hoster | open3dlab.com | 164483 | Anubis proof-of-work |
| `Open3dlabCom.java` | hoster | sfmlab.com | 319545 | Anubis proof-of-work |
| `CrazypornXxxCrawler.java` | decrypter | crazyporn.xxx |  | Cloudflare on listings |
| `DroploadIo.java` | hoster | dropload.io, dropload.tv, dropload.pro (+2) |  | bot wall / no connection |
| `EightChanMoe.java` | decrypter | 8chan.moe, 8chan.se, 8chan.ce |  | proof-of-work page |
| `EmbedriseCom.java` | hoster | embedrise.com |  | JS player with a custom CAPTCHA, off-template |
| `HexuploadNet.java` | hoster | hexload.com, hexupload.net, hexupload.com |  | reCAPTCHA v3 + fake 200 |
| `KamababaComCrawler.java` | decrypter | kamababax.com, kamababa.desi, kamababa.com (+1) |  | Cloudflare challenge |
| `KeepLinksMe.java` | decrypter | kprotector.com, keeplinks.org |  | CAPTCHA every time |
| `MicloudfilesCom.java` | hoster | micloudfiles.com |  | JS challenge |
| `MightyScriptAdLinkFlyDefault.java` | decrypter | cut-urls.com, safelinku.com, idsly.bid (+1) |  | AdLinkFly default (cut-urls.com dead, safelinku Cloudflare, idsly.bid JS loader; no family lib) |
| `MoondlCom.java` | hoster | moondl.com |  | new Turnstile script, not XFS |
| `PixRouteCom.java` | hoster | pixroute.com |  | JS redirect, then Forbidden |
| `PornozavrNetCrawler.java` | decrypter | pornozavr.net |  | Cloudflare challenge |
| `SourceForgeNetCrawler.java` | decrypter | sourceforge.net |  | Cloudflare on every page |
| `TeenpornocityCom.java` | hoster | teenpornocity.com |  | Cloudflare |
| `UnknownPornScript1Crawler.java` | decrypter | pornsteep.com, vidxporn.com |  | Cloudflare |
| `UploadAc.java` | hoster | upload.ac |  | JS challenge → Forbidden |
| `UplodIr.java` | hoster | uplod.ir |  | invisible reCAPTCHA bot page |
| `WdfilesRu.java` | hoster | wdfiles.ru |  | click-the-button bot check |
| `WdhoRu.java` | hoster | wdho.ru |  | click-the-button bot check |
| `HqwoCc.java` | hoster | hqwo.cc |  | nginx 403; hqporner now embeds mydaddy.cc |
| `MdhTo.java` | decrypter | mdh.to |  | invisible reCAPTCHA, root redirects to mydirtyhobby.com |
| `Arabplus2Co.java` | hoster | arabplus2.co |  | JS challenge on every page |
| `AusfileCom.java` | hoster | ausfile.com |  | JS challenge on every page |
| `BitpornoCom.java` | hoster | bitporno.to, bitporno.sx, bitporno.com |  | JS challenge on every page |
| `VeeosyncCom.java` | hoster | veeosync.com |  | JS challenge |
| `Rule34Xxx.java` | decrypter | rule34.xxx | 1177 | API key + 403 wall |
| `DbreeOrg.java` | hoster | dbree.org, dbree.me |  | redirected/changed + JS bot challenge |
| `HogTv.java` | hoster | hog.tv, hog.mobi | 18786 | 403 Cloudflare on video pages |
| `GrooveSharingCom.java` | hoster | groovesharing.com, groovestreams.com, 01files.me |  | maintenance/CF403 |
| `HexloadCom.java` | hoster | hexload.com, hexupload.net, hexupload.com |  | reCAPTCHA v3 + fake 200 |
| `HighpornNet.java` | decrypter | tanix.net |  | CF403 redirect |
| `FreetpOrg.java` | hoster | freetp.org | 76175 | Turnstile gate/403 |
| `Sextube6Com.java` | hoster | sextube-6.com |  | HLS + Anubis PoW |
| `CnetCom.java` | hoster | cnet.com | 770 | 412 Fastly bot wall |
| `GirlswithmuscleCom.java` | decrypter | girlswithmuscle.com | 21169 | Anubis PoW |
| `JoyReactor.java` | decrypter | reactor.cc, joyreactor.cc, joyreactor.com | 26386 | Anubis PoW |
| `ReactorCC.java` | decrypter | reactor.cc, joyreactor.cc |  | Anubis PoW |
| `FreeDiscPl.java` | hoster | freedisc.pl | 173486 | hoster+folder, geo-blocked 404 |
| `FreeDiscPlFolder.java` | decrypter | freedisc.pl | 173486 | hoster+folder, geo-blocked 404 |
| `BesargajiCom.java` | decrypter | ponselharian.com, besargaji.com, bahasteknologi.com | 698976 | WP/anti-bot |
| `HqMatureTubeCom.java` | decrypter | hqmaturetube.com | 400579 | Cloudflare 403 |
| `ChThnhInfo.java` | hoster | chauthanh.info |  | hoster+crawler, CF403 |
| `ChThnhInfoCrawler.java` | decrypter | chauthanh.info |  | hoster+crawler, CF403 |
| `CloudMailRu.java` | hoster | cloud.mail.ru |  | challenge gate |
| `UploaderJp.java` | hoster | uploader.jp |  | hoster+folder, CF403 |
| `UploaderJpFolder.java` | decrypter | uploader.jp |  | hoster+folder, CF403 |
| `PreFilesCom.java` | hoster | prefiles.com |  | CF403 |
| `FourShareVn.java` | hoster | 4share.vn |  | broken API/reCAPTCHA |

### Tier 3 — External gate: Ad wall / shorteners / aggregators (42)

Ad-monetized link shorteners, link protectors, cam affiliates, or third-party embed aggregators.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `CutyIo.java` | decrypter | cuttty.com, cuty.io, cutty.app (+2) | 22318 | ad wall |
| `VidsrcCrawler.java` | decrypter | vidsrc.sh, vidsrc.net, vidsrcme.ru (+5) | 28244 | aggregator |
| `SerienStreamTo.java` | decrypter | serienstream.to, serienstream.sx, s.to (+6) | 59484 | aggregators |
| `SxrNt.java` | decrypter | sexuria.net, sexuria.org | 70017 | aggregators |
| `AvxHmeW.java` | hoster | avxhm.se | 72063 | aggregators/ad wall |
| `ShortxlinksCom.java` | decrypter | shortxlinks.com, shortxlinks.in | 81534 | aggregators/ad wall |
| `BsTo.java` | decrypter | burningseries.ac, bs.to, burningseries.co (+10) | 87418 | aggregators/ad wall |
| `AdfocUs.java` | decrypter | adfoc.us | 124384 | aggregator/ad wall |
| `Filmpalast.java` | decrypter | filmpalast.to | 129991 | aggregator/ad wall |
| `Wrdprss.java` | decrypter | cgpersia.com | 359342 | aggregator |
| `AnimeggOrg.java` | hoster | animegg.org | 390663 | YouTube embeds only |
| `ThinfiCom.java` | decrypter | thinfi.com | 508038 | link protector/aggregator |
| `Nima4k.java` | decrypter | nima4k.org | 530985 | link protector/aggregator |
| `VideaCesky.java` | decrypter | videacesky.cz | 652243 | YouTube embeds only |
| `Ez4shortCom.java` | decrypter | ez4short.com | 736543 | ad wall |
| `AnimeFrenzy.java` | decrypter | animefrenzy.cc, animefrenzy.vip, animefrenzy.net (+1) |  | aggregator |
| `GeneralMultiuploadDecrypter.java` | decrypter | uploadonall.com |  | aggregator |
| `GirlShareRo.java` | hoster | girlshare.ro |  | coordinate-click ad form |
| `MFS_ShortUrlScript.java` | decrypter | gourl.us |  | ad wall |
| `OneTwoThreeEnjoy.java` | decrypter | upmovies.to, 123enjoy.net |  | aggregator |
| `OuoIo.java` | decrypter | uskip.me |  | ad wall |
| `TrLink.java` | decrypter | tr.link |  | ad wall |
| `GotpornCom.java` | hoster | gotporn.com | 52572 | now aggregators, no video pages |
| `PornhdCom.java` | hoster | pornhd.com | 52927 | now aggregators, no video pages |
| `RealGfPornCom.java` | hoster | realgfporn.com | 560739 | pornhub embeds only |
| `BoysfoodComCrawler.java` | decrypter | boysfood.com |  | cam aggregator |
| `ClicksflyCom.java` | hoster | clicksfly.com, clkfly.pw, clk.asia (+1) |  | shortener ad wall |
| `FapboxComCrawler.java` | decrypter | fapbox.com |  | cam affiliate |
| `FreeViewMoviesComCrawler.java` | decrypter | freeviewmovies.com |  | now a cam aggregator |
| `PornadoCo.java` | decrypter | pornado.co, tubesafari.com |  | embed aggregator |
| `PornzogCom.java` | decrypter | pornzog.com |  | vxxx.com embeds only |
| `ShrinkeMe.java` | hoster | shrinkme.click, shrinke.me, shrinkme.io (+5) |  | AdLinkFly, no family lib |
| `SwzzXyz.java` | hoster | swzz.xyz |  | AdLinkFly |
| `WildPornstarsComCrawler.java` | decrypter | wild-pornstars.com |  | eporner embeds |
| `PornSe.java` | hoster | porn.se, sexfilmer.nu |  | only xvideos embeds |
| `AllySh.java` | decrypter | ally.sh |  | JS ad wall |
| `DramaCoolVideo.java` | decrypter | asianc.sh, dramacool.pa, dramacool.cr (+10) |  | aggregators/ad wall |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | fapbox.com |  | cam affiliate |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | nakedtube.com |  | cam affiliate |
| `UnknownPornScript2.java` | hoster | tubechica.com |  | cam affiliate |
| `BoysfoodCom.java` | hoster | boysfood.com | 381007 | cam aggregator |
| `FcLc.java` | decrypter | fc.lc, fcc.lc, short.fc-lc.com (+3) | 720310 | multi-step ad wall/dead |

### Tier 3 — External gate: DRM (22)

Protected by DRM (Widevine/Joyn/AES-CTR) and not decryptable without keys.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `ProSevenDeDecrypter.java` | decrypter | prosieben.de | 24359 | DRM |
| `VizCom.java` | hoster | viz.com | 24548 | DRM |
| `VizComCrawler.java` | decrypter | viz.com | 24548 | DRM |
| `TvnowDe.java` | decrypter | tvnow.de | 34820 | paid, account or DRM |
| `TvnowDe.java` | hoster | tvnow.de | 34820 | paid, account or DRM |
| `PornportalCom.java` | hoster | brazzers.com, brazzer.com | 35420 | paid, account or DRM |
| `AdultempireComCrawler.java` | decrypter | adultempire.com | 35626 | paid, account or DRM |
| `KinkCom.java` | hoster | kink.com | 36219 | paid, account or DRM |
| `PornportalCom.java` | hoster | bangbros.com, bangbrothers.com, bangbrothers.net | 41113 | paid, account or DRM |
| `NaughtyamericaCom.java` | hoster | naughtyamerica.com | 43295 | paid, account or DRM |
| `NaughtyamericaComCrawler.java` | decrypter | naughtyamerica.com | 43295 | paid, account or DRM |
| `ProSevenDeDecrypter.java` | decrypter | sat1.de | 48676 | Joyn DRM |
| `ProSevenDeDecrypter.java` | decrypter | kabeleins.de | 147894 | DRM |
| `LoadvidCom.java` | hoster | loadvid.com | 244994 | HLS/DRM |
| `ProSevenDeDecrypter.java` | decrypter | sixx.de | 878388 | DRM |
| `ProSevenDeDecrypter.java` | decrypter | prosiebenmaxx.de | 949929 | DRM |
| `ProSevenDeDecrypter.java` | decrypter | kabeleinsdoku.de |  | DRM |
| `ProSevenDeDecrypter.java` | decrypter | sat1gold.de |  | yt-dlp/DRM |
| `ProSevenDeDecrypter.java` | decrypter | the-voice-of-germany.de |  | DRM |
| `FrancetelevisionsFr.java` | hoster | francetelevisions.fr, hdfauthftv-a.akamaihd.net, hdfauth.francetv.fr |  | HLS / DRM, yt-dlp |
| `FrancetelevisionsFrCrawler.java` | decrypter | france.tv, franceo.fr, francetvinfo.fr (+4) |  | HLS / DRM, yt-dlp |
| `PlayhydraxCom.java` | hoster | playhydrax.com, abyss.to, abysscdn.com | 736284 | AES-CTR segments/CF403 |

### Tier 4 — Pointless: Discontinued / dead / parked / unreachable (399)

Shut down, parked, taken over, NXDOMAIN, persistent timeout/TLS/522 failure, or already marked offline in the reference.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `AmazonCloud.java` | hoster | amazon.com | 27 | discontinued |
| `AmazonCloudDecrypter.java` | decrypter | amazon.com | 27 | discontinued |
| `PscpTv.java` | hoster | pscp.tv | 6730 | discontinued |
| `Offline.java` | hoster | serveporn.com, seansporno.com, einfachporno.com (+19) | 10125 | discontinued |
| `Offline.java` | hoster | vine.co | 10972 | discontinued |
| `VineCoDecrypter.java` | decrypter | vine.co | 10972 | discontinued |
| `Offline.java` | hoster | rarbg.to, rarbg.com, rarbgproxied.org (+15) | 22335 | discontinued |
| `Offline.java` | hoster | veoh.com | 22575 | discontinued |
| `VeohComDecrypter.java` | decrypter | veoh.com | 22575 | discontinued |
| `FlshGt.java` | decrypter | flashget.com | 30109 | legacy |
| `VivaTvDecrypt.java` | decrypter | spike.com | 60549 | discontinued |
| `DatPiffCom.java` | hoster | datpiff.com | 98207 | time out |
| `DatpiffComCrawler.java` | decrypter | datpiff.com | 98207 | time out |
| `CadoozVoucherCrawler.java` | decrypter | cadooz.com | 106046 | time out |
| `MirroredTo.java` | decrypter | mirrored.to, mirrorcreator.com, mir.cr | 106941 | time out |
| `DownmagazNet.java` | decrypter | downmagaz.net | 120172 | parked, same parklogic lander |
| `PropStoreAuction.java` | decrypter | propstoreauction.com | 121299 | time out |
| `AdriveCom.java` | hoster | adrive.com | 128286 | discontinued or feature gone |
| `AdriveComDecrypter.java` | decrypter | adrive.com | 128286 | discontinued or feature gone |
| `FondsfinanzDe.java` | hoster | fondsfinanz.de | 149586 | discontinued or feature gone |
| `ProtectedTo.java` | decrypter | protected.to | 167975 | dead |
| `LinkSnappyCom.java` | hoster | linksnappy.com | 369629 | multihoster; discontinued: domain resolves to 0.0.0.0, no NS |
| `Offline.java` | hoster | vidguard.to, vid-guard.com, vgfplay.com (+6) | 412081 | reference plugin already marked offline |
| `Offline.java` | hoster | burningcamel.com, camelstyle.net | 485601 | reference plugin already marked offline |
| `EpubbooksCom.java` | hoster | epubbooks.com | 503582 | download API dead |
| `EpubbooksComCrawler.java` | decrypter | epubbooks.com | 503582 | download API dead |
| `Offline.java` | hoster | avgle.com, avgle.io | 602804 | reference plugin already marked offline |
| `Offline.java` | hoster | myvi.ru | 641174 | reference plugin already marked offline |
| `Offline.java` | hoster | emulatorgames.net | 705494 | bot wall |
| `MegaDebridEu.java` | hoster | mega-debrid.eu | 926327 | multihoster; discontinued: NXDOMAIN |
| `AccioDebridCom.java` | hoster | accio-debrid.com |  | multihoster; discontinued: NXDOMAIN |
| `AppFrameIo.java` | hoster | app.frame.io |  | v2 retired |
| `BaseShareCom.java` | hoster | baseshare.com |  | discontinued |
| `BiqleRu.java` | hoster | biqle.ru |  | discontinued |
| `DdebridCom.java` | hoster | ddebrid.com |  | multihoster; discontinued: TCP timeout |
| `DebridFileCom.java` | hoster | debrid-file.com |  | multihoster; discontinued: parked domains |
| `DebridplanetCom.java` | hoster | debridplanet.com |  | multihoster; discontinued: parked domains |
| `DownloadGg.java` | hoster | download.gg |  | parked, parklogic lander |
| `DuFileCom.java` | hoster | dufile.com |  | discontinued |
| `FilesonicMe.java` | hoster | filesonic.me |  | discontinued |
| `FstoreBiz.java` | hoster | fstore.biz, uploadfree.info, 2speed.net |  | discontinued |
| `GamesReveurDe.java` | hoster | games.reveur.de |  | discontinued |
| `Grab8Com.java` | hoster | grab8.com |  | multihoster; discontinued: TCP timeout; prem.link in mh-05 is the same dead backend |
| `Grab8Com.java` | hoster | prem.link |  | multihoster; discontinued: same dead backend as grab8.com |
| `ImageHosterDecrypter.java` | decrypter | imagecurl.com |  | discontinued |
| `LinkifierCom.java` | hoster | linkifier.com |  | multihoster; discontinued: resolves to 0.0.0.0 |
| `LinkTl.java` | decrypter | link.tl, lnkload.com, lnk.parts (+2) |  | time out |
| `Me2lineCom.java` | decrypter | me2line.com |  | discontinued |
| `MegaCrypter.java` | hoster | megacrypter.noestasinvitado.com |  | discontinued |
| `MultiShareCz.java` | hoster | multishare.cz |  | multihoster; discontinued: NXDOMAIN |
| `MultiVipNet.java` | hoster | multivip.net |  | multihoster; discontinued: TCP timeout |
| `MvpdjCom.java` | hoster | dj1234.com, mvpdj.com, mvpdj.cn |  | discontinued |
| `MyrientEristaMeFolder.java` | decrypter | myrient.erista.me |  | shut down 2026-03-31 |
| `NnmT.java` | decrypter | relinker.org |  | parked |
| `Offline.java` | hoster | dansmovies.com |  | time out |
| `Offline.java` | hoster | filerio.in, filerio.com, filekeen.com |  | marked offline in reference, nothing to port |
| `Offline.java` | hoster | fileupup.com |  | marked offline in reference, nothing to port |
| `Offline.java` | hoster | hotfile.io |  | marked offline in reference, nothing to port |
| `Offline.java` | hoster | imgmaze.com, imgmaze.pw, imgmaze.co (+1) |  | time out |
| `Offline.java` | hoster | imgview.net, imgview.pw, imgview.co |  | parked, same parklogic lander |
| `Offline.java` | hoster | isra.click |  | marked offline in reference, nothing to port |
| `Offline.java` | hoster | letsupload.cc |  | for sale / unrelated blog / JS bot gate |
| `Offline.java` | hoster | longfiles.com |  | time out |
| `Offline.java` | hoster | megaupload.nz |  | marked offline in reference, nothing to port |
| `Offline.java` | hoster | myrient.erista.me |  | shut down 2026-03-31 |
| `Offline.java` | hoster | openload.cc |  | marked offline in reference, nothing to port |
| `Offline.java` | hoster | otrkeyfinder.com |  | time out |
| `Offline.java` | hoster | outletpic.com, imgoutlet.com, imgoutlet.pw (+1) |  | time out |
| `Offline.java` | hoster | pornfile.ulozto.net, pinkfile.cz, pornfile.cz |  | parked, same parklogic lander |
| `Offline.java` | hoster | saikoanimes.net |  | parked, same parklogic lander |
| `Offline.java` | hoster | streamup.ws, streamup.cc, strmup.to |  | signed JS redirect |
| `Offline.java` | hoster | upload.st |  | JS challenge → Forbidden |
| `Offline.java` | hoster | xfpan.cc, upfilex.com |  | time out |
| `Offline.java` | hoster | yourvoyeurvideos.com, homemade-voyeur.com |  | time out |
| `OtrkeyfinderCom.java` | decrypter | otrkeyfinder.com |  | time out |
| `ReadMng.java` | decrypter | readmng.com |  | domain taken over |
| `RlCtCm.java` | decrypter | urlcut.com |  | discontinued/parked |
| `SaikoanimesNetFolder.java` | decrypter | saikoanimes.net |  | parked, same parklogic lander |
| `TaiwebsComBr0wsersCom.java` | decrypter | br0wsers.com |  | discontinued |
| `TransferChomikujPl.java` | hoster | transfer-chomikuj.pl |  | multihoster; discontinued: NXDOMAIN |
| `TransloadMe.java` | hoster | transload.me |  | multihoster; no usable API: `api.` and `sandbox.api.` hosts are NXDOMAIN |
| `TvShowsClub.java` | decrypter | tvshows.club, tvshows.show, tvshows.me (+1) |  | aggregator, origin down |
| `UnionmangasCom.java` | decrypter | unionmangas.com, unionmangas.net, unionmangas.top (+1) |  | discontinued/parked |
| `UplodashCom.java` | hoster | uplodash.com, uploda.sh |  | discontinued/parked |
| `VdiskWeiboCom.java` | hoster | vdisk.weibo.com |  | discontinued/parked |
| `WikiFortioCom.java` | hoster | wikifortio.com |  | discontinued/parked |
| `WorldDebridCom.java` | hoster | world-debrid.com |  | multihoster; no usable API: token exchange needs a vendor client credential, no public docs |
| `HulkShareCom.java` | hoster | hulkshare.com | 33910 | down on recheck: 502/timeouts |
| `HulkShareComFolder.java` | decrypter | hulkshare.com | 33910 | down on recheck: 502/timeouts |
| `AncensoredCom.java` | hoster | ancensored.com | 49090 | down on recheck: 502/timeouts |
| `LiveMeCom.java` | decrypter | liveme.com | 62716 | unreachable on 2026-12-01: no DNS / timeouts |
| `PrimewireTf.java` | decrypter | primewire.tf, primewire.zip, primewire.si (+2) | 64418 | .tf bad TLS, .si no DNS, .zip landing page only |
| `DeviantartShortlinks.java` | decrypter | fav.me | 139219 | unreachable on 2026-12-01: no DNS / timeouts |
| `Offline.java` | hoster | uptobox.com, uptobox.fr, uptobox.eu (+4) | 210876 | time out |
| `NnmT.java` | decrypter | 2ch.io | 210971 | unreachable on 2026-12-01: no DNS / timeouts |
| `SwrMediathekDeDecrypter.java` | decrypter | swrmediathek.de | 231041 | unreachable on 2026-12-01: no DNS / timeouts |
| `ClipHunterCom.java` | hoster | cliphunter.com | 308370 | unreachable |
| `Offline.java` | hoster | sockshare.ws, putlocker.ws, vodu.ch (+1) | 337715 | marked offline in reference, nothing to port |
| `DefineBabeCom.java` | hoster | definefetish.com | 345186 | now picture galleries only |
| `ProSevenDe.java` | hoster | 7tv.de | 352334 | unreachable on 2026-12-01: no DNS / timeouts |
| `UflashTv.java` | hoster | uflash.tv | 354147 | video pages redirect home |
| `FuskatorCom.java` | decrypter | fuskator.com | 465992 | unreachable on 2026-12-01: no DNS / timeouts |
| `UnknownPornScript2.java` | hoster | tinydicktube.com | 486351 | unreachable |
| `OneTwoThreeVideoNl.java` | hoster | 123video.nl | 509866 | now a cam site |
| `DosyaTc.java` | hoster | dosya.tc | 521509 | unreachable |
| `MangareaderTo.java` | decrypter | mangareader.to | 522252 | Cloudflare 522, origin down |
| `KndGrlsCom.java` | decrypter | kindgirls.com | 616396 | closed |
| `HqqTv.java` | hoster | hqq.tv | 668704 | taken over, redirects to 56.com |
| `FikperCom.java` | hoster | fikper.com | 683998 | Cloudflare 522, origin down |
| `Offline.java` | hoster | tezzpic.com, imgrock.net, imgrock.info (+4) | 706910 | time out |
| `UnknownPornScript2.java` | hoster | chopsticktube.com | 893128 | parked |
| `ZeroscansCom.java` | decrypter | zscans.com, zeroscans.com | 973861 | parked |
| `AdfLy.java` | decrypter | adf.ly |  | unreachable |
| `AdshortCo.java` | hoster | adshort.co, adsrt.com, adsrt.me (+2) |  | reCAPTCHA ad wall, adsrt.com unreachable |
| `AndroidhostRu.java` | hoster | androidhost.ru |  | taken over, now a blog |
| `BoobinspectorComDecrypter.java` | decrypter | boobinspector.com |  | unreachable |
| `BurningCamelCom.java` | decrypter | burningcamel.com, camelstyle.net |  | redirects elsewhere; camelstyle.net unreachable |
| `BurningCamelComCrawler.java` | decrypter | burningcamel.com, camelstyle.net |  | redirects elsewhere; camelstyle.net unreachable |
| `CamseekTv.java` | decrypter | camseek.tv |  | unreachable |
| `CentfileCom.java` | hoster | centfile.com |  | taken over |
| `ClipHunterComDecrypt.java` | decrypter | cliphunter.com |  | now a live-cam site |
| `CloudcapcityCom.java` | hoster | cloudcapcity.com |  | taken over |
| `CovynNet.java` | hoster | covyn.net |  | taken over |
| `DociPlCrawler.java` | decrypter | doci.pl |  | unreachable |
| `DonkPartyComCrawler.java` | decrypter | donkparty.com |  | redirects to other sites |
| `Fastdownloader42webIo.java` | hoster | fastdownloader.42web.io |  | empty index |
| `FastuploadIo.java` | hoster | fastupload.io |  | for sale |
| `FilehdCc.java` | hoster | filehd.cc |  | taken over |
| `GenericImgShot.java` | hoster | imgdrive.net, imgadult.com, imgwallet.com (+2) |  | imgdrive, imgadult timeouts; imgwallet ad redirect; imgtaxi empty behind Cloudflare; acidimg parked |
| `GettSu.java` | hoster | gett.su |  | taken over |
| `HentaiDudeComCrawler.java` | decrypter | hentaidude.com |  | unreachable |
| `HostmyDe.java` | hoster | hostmy.de |  | parked |
| `ImgSpiceCom.java` | hoster | imgspice.com |  | gambling takeover |
| `JwpasteCom.java` | decrypter | jwpaste.com |  | parked |
| `LetsuploadCo.java` | hoster | letsupload.io, letsupload.org, letsupload.to (+1) |  | for sale / unrelated blog / JS bot gate |
| `LinkslyCo.java` | hoster | linksly.co |  | parked |
| `MangahostCom.java` | decrypter | mangahost.com |  | unreachable |
| `ManHubCom.java` | hoster | manhub.com |  | taken over |
| `MegauptoCom.java` | hoster | megaupto.com |  | for sale |
| `MetaraidIo.java` | hoster | metaraid.io |  | for sale |
| `MixSharedCom.java` | hoster | mixshared.com |  | HTTP 404 |
| `NewsAstraWebCom.java` | hoster | astraweb.com |  | time out |
| `NewsDemonCom.java` | hoster | newsdemon.com |  | time out |
| `NewsGroupDirectCom.java` | hoster | newsgroupdirect.com |  | time out |
| `NewsHostingCom.java` | hoster | newshosting.com, news.newshosting.com, news-us.newshosting.com (+3) |  | time out |
| `NovaFileCom.java` | hoster | novafile.org, novafile.com |  | time out |
| `NudespreeCom.java` | decrypter | nudespree.com |  | time out |
| `NxtfiledropCom.java` | hoster | nxtfiledrop.com |  | time out |
| `OrgasmCom.java` | hoster | orgasm.com |  | CF 522 |
| `OxyCloud.java` | hoster | oxy.cloud |  | no DNS |
| `PasteHereXyz.java` | decrypter | pastehere.xyz |  | parked |
| `PobierzBiz.java` | hoster | pobierz.biz |  | unreachable |
| `PonychanNet.java` | decrypter | ponychan.net |  | boards gone, spam |
| `PornvideohostCom.java` | decrypter | pornvideost.com |  | TLS fails |
| `PrzeslijCom.java` | hoster | przeslij.com |  | parked |
| `QquploadCom.java` | hoster | qqupload.com |  | parked |
| `RanozGg.java` | hoster | ranoz.gg |  | no DNS |
| `RapidbytezCom.java` | hoster | rapidbytez.com |  | parked |
| `RapiduVip.java` | hoster | pobieraj.net, rapidu.vip |  | dead / changed |
| `RashaPornoCom.java` | decrypter | rasha-porno.cc, rasha-porno.com, rasha-porno.top |  | betting redirects, vidosikov embeds |
| `RepackcloudCom.java` | hoster | repackcloud.com |  | parked / taken over |
| `RestFileCom.java` | hoster | restfilee.com, restfile.ws, restfile.ca (+5) |  | parked / taken over |
| `RLCsh.java` | decrypter | urlcash.net, bat5.com, urlcash.org (+5) |  | unreachable |
| `RonemoCom.java` | hoster | ronemo.com, ronemo.net |  | unreachable |
| `RosefileNet.java` | hoster | rosefile.net, rsfile.cc |  | unreachable |
| `Rule34CollectionCom.java` | decrypter | rule34collection.com |  | parked / taken over |
| `SflnkgNt.java` | decrypter | 3download.safelinking.net, deni1743-safelink.tk, nexushd2urlprotector.tytung.com (+7) |  | unreachable |
| `SharebitUploadCom.java` | hoster | sharebit-upload.com |  | for sale |
| `ShurtPw.java` | hoster | shurt.pw |  | betting redirect |
| `SmoozedCom.java` | hoster | smoozed.com |  | unreachable |
| `SmutrComCrawler.java` | decrypter | smutr.com |  | unreachable |
| `SoliddriveCo.java` | hoster | soliddrive.co |  | parked / ad redirect |
| `SolidFilesCom.java` | hoster | solidfiles.com |  | unreachable |
| `SpicyFileCom.java` | hoster | spicyfile.com |  | parked / ad redirect |
| `StileProjectComDecrypter.java` | decrypter | pornrabbit.com, stileproject.com |  | now cam-room lists |
| `StreamhideCom.java` | hoster | streamhide.to, streamhide.com, guccihide.com (+4) |  | expired / JS redirect / 429; 4 aliases not checked |
| `SubSceneCom.java` | hoster | subscene.com |  | closed |
| `SundryfilesCom.java` | hoster | sundryfiles.com |  | parked |
| `ThotdriveCom.java` | hoster | thotdrive.com |  | parked / taken over |
| `TransferSh.java` | hoster | transfer.sh |  | no DNS |
| `Try2LinkCom.java` | hoster | try2link.com |  | parked / taken over |
| `TubousCom.java` | hoster | tubous.com |  | parked / taken over |
| `TurbovidCo.java` | hoster | turbovid.org, turbovid.co |  | parked / taken over |
| `TwoSharedCom.java` | hoster | 2shared.com |  | casino |
| `U115Com.java` | hoster | u.115.com |  | unreachable |
| `UploadBoyCom.java` | hoster | uploadboy.com, uploadboy.me, uploadb.me |  | for sale |
| `UploadcornerCom.java` | hoster | uploadcorner.com |  | parked |
| `UplyMe.java` | hoster | uply.me |  | parked |
| `UptoearnXyz.java` | hoster | uptoearn.xyz |  | unreachable |
| `UsafilesNet.java` | hoster | usafiles.net |  | for sale |
| `UseruploadIn.java` | hoster | userupload.in |  | now a blog |
| `VdiskCn.java` | hoster | vdisk.cn |  | unreachable |
| `VeohCom.java` | hoster | veoh.com |  | now an unrelated portal |
| `VidearnCom.java` | hoster | pornxs.com |  | no DNS |
| `VideoWoodTv.java` | hoster | videowood.tv |  | no DNS |
| `VidguardTo.java` | hoster | vidguard.to, vid-guard.com, vgfplay.com (+6) |  | parked / taken over |
| `VidsharTv.java` | hoster | vidshar.org, vedshare.com, vidshar.tv (+1) |  | parked / casino |
| `VivudCom.java` | hoster | vivud.com |  | HTTP 520 |
| `VolafileIo.java` | hoster | volafile.org |  | unreachable / for sale |
| `WatchFreeCom.java` | decrypter | watchfree.com |  | redirect to a cam site |
| `WavehdCom.java` | hoster | tenstream.net, wavehd.com, bigwings.io |  | unreachable / for sale |
| `WolfstreamTv.java` | hoster | wolfstream.tv, aparat.cam, wolfstream.top |  | parked |
| `WupfileCom.java` | hoster | wupfile.com, salefiles.com |  | JS redirect to a dead host |
| `WyslijPlikPl.java` | hoster | uploadfile.pl, wyslij-plik.pl, wrzucplik.pl |  | taken over |
| `XSUseNetCom.java` | hoster | xsusenet.com |  | unreachable |
| `XtapesPorn.java` | hoster | xtapes.porn |  | parked |
| `XueqiupanCom.java` | hoster | xueqiupan.com |  | parked |
| `YimuheCom.java` | hoster | yimuhe.com |  | no DNS |
| `DatoidCz.java` | hoster | pornoid.cz, pornoid.sk |  | Datoid adult mirror, maintenance page |
| `Free18Net.java` | hoster | free18.net |  | ceased publication |
| `HitbdsmCom.java` | decrypter | hitbdsm.com |  | now a live-cam page |
| `LezlezlezCom.java` | decrypter | lezlezlez.com |  | now a WordPress blog with ad iframes |
| `MywikifeetCom.java` | decrypter | mywikifeet.com |  | taken over by a gambling site |
| `Offline.java` | hoster | fbjav.net, fbjav.com |  | parked |
| `Offline.java` | hoster | freehardcore.com |  | reference only marks them offline; the domains now run other sites |
| `Offline.java` | hoster | hotshag.com |  | reference only marks them offline; the domains now run other sites |
| `PalcomixCom.java` | hoster | palcomix.com |  | now a social comic site, old gallery pages 404 |
| `PornComixInfoIComixzillaCom.java` | decrypter | porncomix.online, comixzilla.com, ilikecomix.io |  | parked |
| `PornComixInfoPornComixOne.java` | decrypter | porncomixone.net |  | redirect to other sites |
| `PornosCc.java` | hoster | omapornos.com |  | redirect to other sites |
| `PornosCc.java` | hoster | porno-austria.at |  | redirect to other sites |
| `PornosCc.java` | hoster | pornos.cc, sexmovieporn.com |  | redirect to other sites |
| `PrettynubilesCom.java` | decrypter | prettynubiles.com |  | now a link directory |
| `SexbotCom.java` | hoster | sexbot.com |  | unreachable |
| `SexComShortsCrawler.java` | decrypter | shorts.sex.com |  | redirects to sex.com home, no sex.com plugin |
| `UnknownPornScript2.java` | hoster | bdsmpornflix.com |  | taken over |
| `UnknownPornScript2.java` | hoster | chubbycut.com |  | taken over |
| `UnknownPornScript2.java` | hoster | freeyogaporn.com |  | taken over |
| `UnknownPornScript2.java` | hoster | machinefucked.me |  | taken over |
| `UnknownPornScript2.java` | hoster | pinaysmut.com |  | for sale |
| `AkmfilesCom.java` | hoster | filepro.live, akmfiles.com, akmfls.xyz |  | JS challenge on every page; filepro.live, akmfls.xyz parked |
| `AniLinkzCom.java` | decrypter | anilinkz.com |  | unreachable |
| `AnonymfileCom.java` | hoster | filefa.st, anonymfile.com, anonfiles.me |  | JS cookie challenge; anonymfile.com now WordPress, anonfiles.me no DNS |
| `AudionowDe.java` | decrypter | audionow.de |  | unreachable |
| `AvThXyz.java` | hoster | loadx.ws |  | unreachable |
| `CasthqTo.java` | hoster | casthq.to |  | parked |
| `ClassicCinemaOnline.java` | decrypter | classiccinemaonline.com |  | unreachable |
| `ComicOnlineFree.java` | decrypter | azcomix.me, viewcomics.org, viewcomics.co (+1) |  | 24 domains |
| `CouchTuner.java` | decrypter | couchtuner.show, couchtuner.cloud, couchtuner.click (+21) |  | 24 domains |
| `CrackHub.java` | decrypter | crackhub.site |  | parked / taken over |
| `CrockotubeCom.java` | hoster | crockotube.com |  | parked / taken over |
| `DriveSgpediaCom.java` | hoster | drive.sgpedia.com |  | unreachable |
| `Dz4upCom.java` | hoster | dz4up1.com, dz4up.com, speed4up.net (+1) |  | every file path redirects to an error / ad domain; dz4up1.com ad redirect, speed4up.net no DNS |
| `EmbedyCc.java` | decrypter | embedy.cc |  | parked "Redirecting..." page or timeouts |
| `EternalfileCom.java` | hoster | eternalfile.com |  | parked "Redirecting..." page or timeouts |
| `ExpfileCom.java` | hoster | expfile.com |  | unreachable |
| `FEmbedCom.java` | hoster | fembed.com |  | parked "Redirecting..." page or timeouts |
| `FEmbedDecrypter.java` | decrypter | watch-jav-english.live, dutrag.com, nekolink.site (+19) |  | parked "Redirecting..." page or timeouts |
| `FileKareliaRuDecrypter.java` | decrypter | file.karelia.ru |  | hoster + crawler |
| `FilelandIo.java` | hoster | fileland.io |  | hoster + crawler |
| `FilelionsTo.java` | hoster | filelions.to, filelions.com, filelions.online (+3) |  | .to / .online now redirect to an empty vidhidefast.com; .com unreachable |
| `FilenextCom.java` | hoster | filenext.com |  | Cloudflare 522 |
| `FilepvCom.java` | hoster | filepv.com |  | hoster + crawler |
| `FilericeCom.java` | hoster | filerice.com |  | parked |
| `FivemodFileRu.java` | decrypter | 5mod-file.ru |  | hoster + crawler |
| `FivemodFileRu.java` | hoster | 5mod-file.ru |  | hoster + crawler |
| `FlimmitCom.java` | hoster | flimmit.com |  | unreachable |
| `FlimmitComCrawler.java` | decrypter | flimmit.com |  | timeouts |
| `FreeFuckVidzCom.java` | hoster | freefuckvidz.com |  | TLS handshake fails |
| `FreeLoopsCom.java` | decrypter | free-loops.com |  | TLS handshake fails |
| `FreemoviesfullCc.java` | decrypter | freemoviesfull.cc |  | Cloudflare 522 |
| `GamesDatabaseCom.java` | hoster | games-database.com, gamesdatabase.net |  | timeouts |
| `GenericRedirectors.java` | decrypter | artofx.org |  | parked "Redirecting..." page |
| `GenericRedirectors.java` | decrypter | clickthru.ca |  | timeouts |
| `GenericRedirectors.java` | decrypter | hbaz.co |  | timeouts |
| `GenericRedirectors.java` | decrypter | hungryleech.com |  | parked / redirect landers |
| `GenericRedirectors.java` | decrypter | moourl.com |  | unreachable |
| `GenericRedirectors.java` | decrypter | share-films.net |  | parked / redirect landers |
| `GenericRedirectors.java` | decrypter | short.redirect.am |  | unreachable |
| `GenericRedirectors.java` | decrypter | up.ht |  | parked / redirect landers |
| `GenericRedirectors.java` | decrypter | upx.nz |  | parked / redirect landers |
| `GenericWBoardDecrypter.java` | decrypter | ddl-mdh.org |  | parked / redirect landers |
| `GenericWBoardDecrypter.java` | decrypter | warez-world.org |  | parked / redirect landers |
| `GivemegayCom.java` | hoster | givemegay.com |  | redirects to another site |
| `GoodstreamUno.java` | hoster | goodstream.one, goodstream.uno |  | Cloudflare 522 |
| `GounlimitedTo.java` | hoster | gounlimited.to |  | parked "Redirecting..." page |
| `GulfUpCom.java` | hoster | gulf-up.com |  | HTTP 522 |
| `HdvidTv.java` | hoster | hdbestvd.online, hdvid.tv, hdvid.fun (+1) |  | parked / 522 / TLS failure |
| `HighLivingDe.java` | decrypter | hi-living.de |  | expired certificate |
| `HitomilaTo.java` | decrypter | hitomila.to |  | parked "Redirecting..." page |
| `HomemadeVoyeurCom.java` | decrypter | homemade-voyeur.com |  | timeouts |
| `ImgclickNet.java` | hoster | imgclick.net |  | parked "Redirecting..." page |
| `JavfreeSh.java` | decrypter | javfree.sh |  | timeouts |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | femdomtb.com |  | connection refused |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pornfd.com |  | timeouts |
| `LeechpubCom.java` | hoster | leechpub.com |  | hoster + crawler |
| `LewdWebNet.java` | decrypter | forum.lewdweb.net |  | hoster + crawler |
| `LewdWebNet.java` | hoster | forum.lewdweb.net |  | hoster + crawler |
| `LinkspyCc.java` | decrypter | linkspy.cc, l4s.cc |  | parked |
| `LnkTNt.java` | decrypter | linkto.net |  | timeouts |
| `LulacloudCom.java` | hoster | lulacloud.com |  | parked |
| `MangaTx.java` | decrypter | manga-tx.com |  | parked |
| `MegaDpUa.java` | hoster | mega.dp.ua, mega2.dp.ua, mega2.cc |  | unreachable |
| `MtLnk.java` | decrypter | metalinker.org |  | unreachable |
| `MulherespeladasvipCom.java` | hoster | mulherespeladasvip.com |  | unreachable |
| `MundofileCom.java` | hoster | mundofile.com |  | unreachable |
| `MundofileInfo.java` | hoster | mundofile.info |  | unreachable |
| `MvidooCom.java` | hoster | mvidoo.com |  | parked |
| `NifteamInfo.java` | decrypter | nifteam.info |  | parked |
| `NippyShareCom.java` | hoster | nippyspace.com |  | parked |
| `NnmT.java` | decrypter | redirect.am |  | unreachable |
| `Offline.java` | hoster | azcomix.me, viewcomics.org, viewcomics.co (+1) |  | image CAPTCHA on every page |
| `Offline.java` | hoster | bigfile.cc |  | parked |
| `Offline.java` | hoster | embedy.cc |  | parked "Redirecting..." page or timeouts |
| `Offline.java` | hoster | fas.li, likn.xyz, sloomp.space |  | HLS only, hoster + crawler |
| `Offline.java` | hoster | femdomrip.com |  | time out |
| `Offline.java` | hoster | hellshare.com, hellshare.sk, hellshare.hu (+3) |  | time out |
| `Offline.java` | hoster | imgdew.com, dewimg.com |  | time out |
| `Offline.java` | hoster | kufile.net, onstclouds.com |  | time out |
| `Offline.java` | hoster | linkto.net |  | parked, same parklogic lander |
| `Offline.java` | hoster | rockfile.co, rockfile.eu, rockfileserver.eu (+1) |  | marked offline in reference, nothing to port |
| `Offline.java` | hoster | streamlare.com, slmaxed.com, slwatch.co (+1) |  | time out |
| `Offline.java` | hoster | swiftload.io |  | parked/HLS |
| `Offline.java` | hoster | tubous.com |  | parked / taken over |
| `Offline.java` | hoster | vdisk.cn |  | unreachable |
| `Offline.java` | hoster | watch-jav-english.live, dutrag.com, nekolink.site (+19) |  | time out |
| `Offline.java` | hoster | xueqiupan.com |  | parked |
| `Offline.java` | hoster | xunniuyun.com, xunniufxpan.com, xunniuwp.com (+6) |  | image CAPTCHA |
| `OncamMe.java` | hoster | oncam.me |  | parked, same parklogic lander |
| `OneInkCc.java` | decrypter | cuturl.cc |  | parked, same parklogic lander |
| `OnuploadsCom.java` | hoster | onuploads.com |  | parked, same parklogic lander |
| `OuoIo.java` | decrypter | ouo.today |  | unreachable |
| `PandafilesCom.java` | hoster | pandafiles.com |  | parked, same parklogic lander |
| `PicbaronCom.java` | hoster | picbaron.com |  | parked, same parklogic lander |
| `PornhitsCom.java` | hoster | pornhits.com |  | parked, same parklogic lander |
| `ProtectMylinksCom.java` | decrypter | protect-mylinks.com |  | parked, same parklogic lander |
| `PublicfeetCom.java` | decrypter | publicfeet.com |  | parked, same parklogic lander |
| `RacatyNet.java` | hoster | racaty.io, racaty.net, racaty.com |  | parked, same parklogic lander |
| `RapidFileShareNet.java` | hoster | rapidfileshare.net |  | CF 522 |
| `RarcloudsCom.java` | hoster | rarwp.com, rarclouds.com |  | parked |
| `RareFileNet.java` | hoster | rarefile.net |  | CF 522 |
| `SafestreamCc.java` | hoster | safestream.cc |  | parked |
| `SamaupCo.java` | hoster | sama-share.com, samaup.co, samaup.com (+1) |  | parked |
| `SeedgrabberCom.java` | hoster | seedgrabber.com |  | CF 522 |
| `SegavidCom.java` | hoster | segavid.com |  | parked |
| `SendFileSu.java` | hoster | sendfile.su |  | unreachable |
| `SharewithClick.java` | hoster | sharewith.click |  | parked |
| `SkyveIo.java` | hoster | skyve.io |  | parked, parklogic lander |
| `SolarMovieCr.java` | decrypter | solarmovie.cx, solarmovie.cr, solarmovie.one |  | for sale / parked / link aggregator |
| `StoragelyCom.java` | hoster | storagely.com |  | unreachable |
| `Streama2zCom.java` | hoster | streama2z.com, streama2z.xyz, streama2z.pro |  | unreachable |
| `StreamboltTv.java` | hoster | streambolt.tv |  | parked, parklogic lander |
| `StreamCryptNet.java` | decrypter | streamcrypt.net |  | parked, parklogic lander |
| `StreamdavCom.java` | hoster | streamdav.com |  | parked, parklogic lander |
| `StreamhubTo.java` | hoster | streamhub.to, streamhub.gg |  | parked, parklogic lander |
| `StreamsbNet.java` | hoster | streamsb.com, sblanh.com, streamsb.net (+21) |  | StreamSB domains parked / JS-redirect / dead |
| `StreamvidNet.java` | hoster | streamvid.net |  | parked, parklogic lander |
| `Sxrcm.java` | decrypter | sexuria.com |  | parked |
| `TenFilesCom.java` | hoster | tenfiles.com |  | TLS error |
| `TheTube.java` | hoster | the.tube, they.tube |  | unreachable |
| `TrLink.java` | decrypter | ay.link |  | unreachable |
| `TwoRe.java` | decrypter | two.re |  | unreachable |
| `UnknownPornScript2.java` | hoster | acuptube.com |  | "coming soon" parked |
| `UnknownPornScript2.java` | hoster | domsubtube.com |  | "coming soon" parked |
| `UnknownPornScript2.java` | hoster | freedptube.com |  | "coming soon" parked |
| `UnknownPornScript2.java` | hoster | gropingtube.com |  | unreachable / CF 522 |
| `UnknownPornScript2.java` | hoster | habibiporn.com |  | unreachable / CF 522 |
| `Up4loadCom.java` | hoster | up4load.to, up4load.com |  | parked |
| `UpcloudsTo.java` | hoster | upclouds.to |  | unreachable / CF 522 |
| `UploadbankCom.java` | hoster | uploadbank.com |  | parked |
| `UploadDo.java` | hoster | upload.do |  | parked |
| `UploadeverCom.java` | hoster | uploadever.in, uploadever.com |  | parked |
| `UploadfoxNet.java` | hoster | uploadfox.net |  | parked |
| `UploadhubTo.java` | hoster | uploadhub.to |  | parked |
| `UploadscloudCom.java` | hoster | uploadscloud.com |  | parked |
| `UppItCom.java` | hoster | uppit.com, uppcdn.com |  | unreachable |
| `UppomLive.java` | hoster | upbaam.com, upbam.org, uppom.live (+1) |  | parked / landers |
| `UpvidBiz.java` | hoster | opvid.org, opvid.online, opvid.co (+4) |  | parked / landers |
| `VDiskCn.java` | decrypter | vdisk.cn |  | unreachable |
| `VeryfilesCom.java` | hoster | veryfiles.com |  | parked / landers |
| `VidbmCom.java` | hoster | vedbam.xyz, vidbam.org, vidbm.com (+3) |  | parked / landers |
| `VidproNet.java` | hoster | vidpro.net |  | parked / landers |
| `VizeyCo.java` | hoster | vizey.co |  | parked / ad redirects |
| `WnacgOrg.java` | decrypter | wnacg.org |  | parked / ad redirects |
| `WplikCom.java` | hoster | wplik.com |  | parked / ad redirects |
| `WuShareCom.java` | hoster | wushare.com |  | refused |
| `WyslijNet.java` | hoster | wyslij.net |  | parked / ad redirects |
| `XingyaodiskCom.java` | hoster | xingyaodisk.com, xingyaopan.com |  | parked / ad redirects |
| `XporniumNet.java` | hoster | xpornium.net |  | parked / ad redirects |
| `XyouCom.java` | hoster | xyou.com |  | parked / ad redirects |
| `YoudboxCom.java` | hoster | youdbox.site, youdboox.com, youdbox.net (+1) |  | parked, parklogic |
| `ZovoInk.java` | decrypter | go.zovo.ink, zovo2.top |  | parked / registration expired |
| `LiveStreamCom.java` | decrypter | livestream.com | 5389 | hoster+decrypter, discontinued → vimeo |
| `LiveStreamCom.java` | hoster | livestream.com | 5389 | hoster+decrypter, discontinued → vimeo |
| `HerouploadCom.java` | hoster | heroupload.com, heroupload.us |  | hijacked/NXDOMAIN |
| `JiouploadXyz.java` | hoster | jioupload.com, jioupload.xyz, zoroly.lol (+2) |  | migration/dead |
| `MylinkLi.java` | decrypter | mylink.vc, mylink.li, mylink.how (+2) |  | dead/changed |
| `UnknownPornScript2.java` | hoster | chickswithdicks.video |  | expired/parked |
| `FivehundretPxCom.java` | hoster | 500px.com | 4178 | hoster+crawler, v1 API retired |
| `FivehundretPxComCrawler.java` | decrypter | 500px.com | 4178 | hoster+crawler, v1 API retired |
| `WickedsickTv.java` | hoster | wickedsick.tv |  | HTTP 503 |
| `BcVc.java` | decrypter | bc.vc, bcvc.live, bcvc.ink (+4) | 589018 | dead/NXDOMAIN |
| `AppFrameIo.java` | decrypter | app.frame.io |  | v2 retired |
| `BigfileCc.java` | decrypter | bigfile.cc |  | parked |
| `FbjavNet.java` | decrypter | fbjav.net |  | parked |
| `Up4streamCom.java` | hoster | up4stream.com, ups2up.fun |  | parked |
| `VineCo.java` | hoster | vine.co |  | discontinued |
| `OboomIo.java` | hoster | oboom.io |  | repurposed |
| `SwiftloadIo.java` | hoster | swiftload.io |  | parked/HLS |

### Tier 4 — Pointless: Already covered / migrated (9)

Superseded by an existing FetchDeck plugin or permanently migrated into another host.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `StaSh.java` | hoster | sta.sh | 242918 | moved to DeviantArt |
| `StaShDecrypter.java` | decrypter | sta.sh | 242918 | moved to DeviantArt |
| `DropdenCom.java` | decrypter | dropden.com |  | merged into dropmb |
| `IcerboxBiz.java` | hoster | icerbox.biz |  | .biz/.com |
| `FrprnComCrawler.java` | decrypter | frprn.com |  | redirects to youporn |
| `VidelloNet.java` | hoster | vidello.net |  | 301 to a nowplay.to embed, already in XFS |
| `BadoinkvrCom.java` | hoster | kinkvr.com |  | now a kink.com channel |
| `DlFreeFr.java` | hoster | dl.free.fr |  | now Free Transfert, covered by `transfert-free`; legacy pages behind an image CAPTCHA |
| `Puls4Com.java` | hoster | puls4.com | 289425 | migrated to joyn.at |

### Tier 4 — Pointless: Out of scope / non-hoster (31)

Usenet providers, CAPTCHA solver services (core solver candidates, not hosters), policy exclusions, or no fixed URL pattern.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `GoogleDriveDirectoryIndex.java` | hoster | workers.dev, workers.cloudflare.com | 91 | no fixed pattern |
| `NzbKingCom.java` | decrypter | nzbking.com | 491971 | Usenet |
| `NzbindexCom.java` | decrypter | nzbindex.com | 548531 | Usenet |
| `FiveEuroUseNetCom.java` | hoster | 5eurousenet.com |  | paid Usenet, not a file host |
| `GiganewsCom.java` | hoster | giganews.com |  | Usenet providers |
| `HitNewsCom.java` | hoster | hitnews.com |  | account / Usenet only |
| `ILoadUsenet.java` | hoster | iload-usenet.com |  | Usenet, account only |
| `NewsTweaknewsEu.java` | hoster | tweaknews.eu |  | paid Usenet |
| `PluginForCaptchaSolverAzcaptcha.java` | hoster | azcaptcha.com |  | CAPTCHA solver service, not a hoster (potential core solver) |
| `PluginForCaptchaSolverCapmonsterCloud.java` | hoster | capmonster.cloud |  | CAPTCHA solver service (handled by core CAPTCHA solvers, not a hoster) |
| `PluginForCaptchaSolverCheapcaptchaCom.java` | hoster | cheapcaptcha.com |  | CAPTCHA solver service, not a hoster (potential core solver) |
| `PluginForCaptchaSolverDeathByCaptcha.java` | hoster | deathbycaptcha.com |  | CAPTCHA solver service (handled by core CAPTCHA solvers, not a hoster) |
| `PluginForCaptchaSolverEndcaptcha.java` | hoster | endcaptcha.com |  | CAPTCHA solver service (handled by core CAPTCHA solvers, not a hoster) |
| `PluginForCaptchaSolverImagetyperz.java` | hoster | imagetyperz.com |  | CAPTCHA solver service (handled by core CAPTCHA solvers, not a hoster) |
| `PluginForCaptchaSolverNineKw.java` | hoster | 9kw.eu |  | CAPTCHA solver service, not a hoster (potential core solver) |
| `PremiumNewsDe.java` | hoster | premiumnews.de |  | Usenet |
| `PureUseNetNL.java` | hoster | pureusenet.nl |  | Usenet |
| `SnelNLUsenet.java` | hoster | snelnl.com |  | Usenet |
| `SunnyUsenetCom.java` | hoster | sunnyusenet.com |  | Usenet |
| `ThunderNewsCom.java` | hoster | thundernews.com |  | Usenet |
| `UsenetBucketCom.java` | hoster | usenetbucket.com |  | Usenet |
| `UseNetEwekaNl.java` | hoster | eweka.nl |  | Usenet |
| `UseNetFarm.java` | hoster | usenet.farm |  | Usenet |
| `UsenetNow.java` | hoster | usenetnow.net |  | Usenet |
| `UsenextCom.java` | hoster | usenext.com |  | Usenet |
| `UupbomCom.java` | hoster | uupbom.com, upbaam.com, upbam.org (+1) |  | anti-piracy redirect |
| `XxxsexzooCom.java` | hoster | xxxsexzoo.com |  | bestiality content: not ported, by policy |
| `PluginForCaptchaSolverAntiCaptchaCom.java` | hoster | anti-captcha.com |  | CAPTCHA solver service (handled by core CAPTCHA solvers, not a hoster) |
| `PluginForCaptchaSolverCaptchasIo.java` | hoster | captchas.io |  | CAPTCHA solver service, not a hoster (potential core solver) |
| `PluginForCaptchaSolverTwoCaptcha.java` | hoster | 2captcha.com |  | CAPTCHA solver service (handled by core CAPTCHA solvers, not a hoster) |
| `FreediscussionsCom.java` | hoster | freediscussions.com |  | Usenet |

## Adult, deferred (0)

Alive domains from positions 251–757 of the census, listed as `Deferred (adult, delegate content filter)` in `MAP.md`.

None left: Wave 12 (`unit-54`..`unit-119` in `MAP.md`) ported or triaged every row.

## Multihosters (0)

Census multihoster services with no FetchDeck plugin that `MAP.md` does not mention.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|

## Dead in the census, alive on recheck (0)

Failed the 2026-11-30 census but got a 2xx/3xx answer with no challenge marker on the 2026-12-01 recheck (one HTTPS GET, falling back to HTTP, following redirects). "Alive" can still mean a parked or redirected domain, so these need triage.

None left: Wave 12 (`unit-54`..`unit-119` in `MAP.md`) ported or triaged every row.

## Dead in the census, still dead on recheck (525)

Failed both the 2026-11-30 census and the 2026-12-01 recheck: unreachable (DNS, connection or timeout), an HTTP error, or a challenge page (bot wall).

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `ResearchgateNet.java` | hoster | researchgate.net | 243 | census: challenge → recheck: challenge |
| `SourceForgeNet.java` | decrypter | sourceforge.net | 255 | census: challenge → recheck: challenge |
| `SourceForgeNet.java` | hoster | sourceforge.net | 255 | census: challenge → recheck: challenge |
| `TinyurlCom.java` | decrypter | tinyurl.com | 303 | census: challenge → recheck: challenge |
| `PixaBayCom.java` | hoster | pixabay.com | 470 | census: challenge → recheck: challenge |
| `PixabayComCrawler.java` | decrypter | pixabay.com | 470 | census: challenge → recheck: challenge |
| `NexusmodsCom.java` | hoster | nexusmods.com | 912 | census: challenge → recheck: challenge |
| `NexusmodsComCrawler.java` | decrypter | nexusmods.com | 912 | census: challenge → recheck: challenge |
| `UnknownPornScript5.java` | hoster | boyfriendtv.com | 1282 | census: challenge → recheck: challenge |
| `MissavComCrawler.java` | decrypter | missav.ws, missav.com, missavtv.com | 1374 | census: challenge → recheck: challenge |
| `BiqleRuCrawler.java` | decrypter | ukdevilz.com | 1432 | census: challenge → recheck: challenge |
| `TokyomotionNet.java` | hoster | tokyomotion.net | 1504 | census: timeout → recheck: unreachable |
| `FacebookVideoShortURLs.java` | decrypter | fb.watch | 1987 | census: http-400 → recheck: http-400 |
| `ThingiverseCom.java` | decrypter | thingiverse.com | 3304 | census: challenge → recheck: challenge |
| `IsGd.java` | decrypter | is.gd | 4368 | census: challenge → recheck: challenge |
| `GenericRedirectors.java` | decrypter | ow.ly | 4931 | census: http-404 → recheck: http-404 |
| `SoftPediaCom.java` | hoster | softpedia.com | 5485 | census: challenge → recheck: challenge |
| `ApkmirrorCom.java` | hoster | apkmirror.com | 5660 | census: challenge → recheck: challenge |
| `SmaleTubeComGallery.java` | decrypter | ashemaletube.com | 6149 | census: challenge → recheck: challenge |
| `UnknownPornScript5.java` | hoster | ashemaletube.com | 6149 | census: challenge → recheck: challenge |
| `GenericRedirectors.java` | decrypter | clck.ru | 6811 | census: dns → recheck: unreachable |
| `VscoCoCrawler.java` | decrypter | vsco.co | 7725 | census: challenge → recheck: challenge |
| `ModsfireCom.java` | hoster | modsfire.com | 8162 | census: challenge → recheck: challenge |
| `OuoIo.java` | decrypter | ouo.press | 8321 | census: challenge → recheck: challenge |
| `SextbNet.java` | decrypter | sextb.net | 8590 | census: challenge → recheck: challenge |
| `HentaiReadCom.java` | decrypter | hentairead.com | 8903 | census: challenge → recheck: challenge |
| `MycimaCc.java` | decrypter | mycima.cc | 9257 | census: challenge → recheck: challenge |
| `ModDbCom.java` | hoster | moddb.com | 10294 | census: challenge → recheck: challenge |
| `ModDbComDecrypter.java` | decrypter | moddb.com | 10294 | census: challenge → recheck: challenge |
| `MediadeliveryNet.java` | hoster | mediadelivery.net | 10544 | census: dns → recheck: unreachable |
| `HeavyRCom.java` | hoster | heavy-r.com | 10848 | census: challenge → recheck: challenge |
| `OpenSubtitlesOrg.java` | hoster | opensubtitles.org | 13662 | census: challenge → recheck: challenge |
| `InboxLv.java` | hoster | inbox.lv | 13917 | census: challenge → recheck: challenge |
| `GfyCatCom.java` | hoster | gfycat.com | 15407 | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | smarturl.it | 16182 | census: http-404 → recheck: http-404 |
| `KhinsiderComCrawler.java` | decrypter | khinsider.com | 17216 | census: challenge → recheck: challenge |
| `XChinaCoCrawler.java` | decrypter | xchina.co | 19339 | census: challenge → recheck: challenge |
| `RecurbateCom.java` | hoster | recu.me, recurbate.me, recurbate.com (+2) | 20033 | census: challenge → recheck: challenge |
| `FileHippoCom.java` | hoster | filehippo.com | 20921 | census: http-412 → recheck: http-412 |
| `FileHippoComDecrypter.java` | decrypter | filehippo.com | 20921 | census: http-412 → recheck: http-412 |
| `ListalCom.java` | hoster | listal.com | 22674 | census: challenge → recheck: challenge |
| `AbloadDeGallery.java` | decrypter | abload.de | 27048 | census: http-410 → recheck: http-410 |
| `Offline.java` | hoster | abload.de | 27048 | census: http-410 → recheck: http-410 |
| `GglGrps.java` | decrypter | googlegroups.com | 29665 | census: http-404 → recheck: http-404 |
| `GoogleGroups.java` | hoster | googlegroups.com | 29665 | census: http-404 → recheck: http-404 |
| `EightTracksCom.java` | decrypter | 8tracks.com | 30456 | census: challenge → recheck: http-530 |
| `EightTracksCom.java` | hoster | 8tracks.com | 30456 | census: challenge → recheck: http-530 |
| `BangCom.java` | hoster | bang.com, videosz.com | 30606 | census: challenge → recheck: challenge |
| `JavhdCom.java` | hoster | javhd.com | 30954 | census: dns → recheck: unreachable |
| `JavhdComCrawler.java` | decrypter | javhd.com | 30954 | census: dns → recheck: unreachable |
| `OuoIo.java` | decrypter | ouo.io | 31912 | census: challenge → recheck: challenge |
| `Offline.java` | hoster | storjshare.io | 34049 | census: dns → recheck: unreachable |
| `StorjshareIoCrawler.java` | decrypter | storjshare.io | 34049 | census: dns → recheck: unreachable |
| `LusciousNet.java` | hoster | luscious.net | 35391 | census: challenge → recheck: challenge |
| `LusciousNetAlbum.java` | decrypter | luscious.net | 35391 | census: challenge → recheck: challenge |
| `TransfernowNet.java` | hoster | transfernow.net | 36740 | census: challenge → recheck: challenge |
| `PornhexCom.java` | hoster | pornhex.com | 38754 | census: challenge → recheck: challenge |
| `BuzzheavierComFolder.java` | decrypter | buzzheavier.com, bzzhr.co, bzzhr.to | 44775 | census: challenge → recheck: challenge |
| `JianguoyunCom.java` | hoster | jianguoyun.com | 44979 | census: http-0 → recheck: unreachable |
| `JianguoyunComCrawler.java` | decrypter | jianguoyun.com | 44979 | census: http-0 → recheck: unreachable |
| `DocplayerNet.java` | hoster | docplayer.net | 51674 | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | tiny.pl | 52219 | census: challenge → recheck: challenge |
| `ProxrMe.java` | decrypter | proxer.me | 52358 | census: challenge → recheck: challenge |
| `UnknownPornScript5.java` | hoster | worldsex.com | 52919 | census: dns → recheck: unreachable |
| `FileCryptCc.java` | decrypter | filecrypt.cc, filecrypt.co, filecrypt.to | 52948 | census: challenge → recheck: challenge |
| `Hentai2ReadCom.java` | decrypter | hentai2read.com | 54724 | census: challenge → recheck: challenge |
| `OpenDriveCom.java` | hoster | opendrive.com | 55240 | census: challenge → recheck: challenge |
| `OpenDriveComDecrypter.java` | decrypter | opendrive.com | 55240 | census: challenge → recheck: challenge |
| `ReadComicsOnlineRu.java` | decrypter | readcomicsonline.ru | 61072 | census: challenge → recheck: challenge |
| `GenericRedirectors.java` | decrypter | cutt.us | 63349 | census: http-523 → recheck: http-523 |
| `TopDocumentaryFilmsCom.java` | decrypter | topdocumentaryfilms.com | 64904 | census: challenge → recheck: challenge |
| `GenericRedirectors.java` | decrypter | alturl.com | 66336 | census: dns → recheck: unreachable |
| `NaughtyBlgOrg.java` | decrypter | naughtyblog.my, naughtyblog.org, naughtyblog.co (+3) | 67931 | census: dns → recheck: unreachable |
| `Offline.java` | hoster | 2shared.com | 67989 | census: http-520 → recheck: http-520 |
| `WittytvIt.java` | decrypter | wittytv.it | 69689 | census: http-0 → recheck: unreachable |
| `CamvaultXyzCrawler.java` | decrypter | camvault.xyz, camvault.to | 70203 | census: challenge → recheck: challenge |
| `HighpornNet.java` | decrypter | highporn.net | 73475 | census: challenge → recheck: challenge |
| `HighpornNet.java` | hoster | highporn.net | 73475 | census: challenge → recheck: challenge |
| `DlPrteCom.java` | decrypter | dl-protect.cc, dl-protect.net, dl-protect.info (+1) | 73618 | census: http-520 → recheck: http-520 |
| `GenericRedirectors.java` | decrypter | po.st | 74653 | census: dns → recheck: unreachable |
| `WCOForever.java` | decrypter | wcoforever.tv, wcoforever.net, wcoforever.com | 75480 | census: challenge → recheck: challenge |
| `NaughtymachinimaCom.java` | hoster | naughtymachinima.com | 79529 | census: timeout → recheck: unreachable |
| `HighpornNet.java` | decrypter | japanhub.net | 83122 | census: challenge → recheck: challenge |
| `FrstrlD.java` | decrypter | firsturl.de | 86903 | census: dns → recheck: unreachable |
| `NubilefilmsCom.java` | hoster | nubilefilms.com | 88275 | census: http-429 → recheck: http-429 |
| `Top4topIo.java` | hoster | top4top.io, top4top.net | 96229 | census: dns → recheck: unreachable |
| `NnmT.java` | decrypter | anonym.to | 101528 | census: dns → recheck: unreachable |
| `FunimationCom.java` | decrypter | funimation.com | 101968 | census: challenge → recheck: challenge |
| `FunimationCom.java` | hoster | funimation.com | 101968 | census: challenge → recheck: challenge |
| `FileUploadDotnet.java` | hoster | file-upload.net | 102702 | census: dns → recheck: unreachable |
| `FileUploadNetFolder.java` | decrypter | file-upload.net | 102702 | census: dns → recheck: unreachable |
| `Xa.java` | decrypter | ex.ua | 107408 | census: dns → recheck: unreachable |
| `HighpornNetCrawler.java` | decrypter | javhub.net | 107734 | census: challenge → recheck: challenge |
| `TurkcealtyaziOrg.java` | hoster | turkcealtyazi.org | 113264 | census: challenge → recheck: challenge |
| `Offline.java` | hoster | uploaded.to, uploaded.net, ul.to | 117299 | census: timeout → recheck: unreachable |
| `FakkuNet.java` | decrypter | fakku.net | 118906 | census: challenge → recheck: challenge |
| `FakkuNet.java` | hoster | fakku.net | 118906 | census: challenge → recheck: challenge |
| `DocworkspaceCom.java` | hoster | docworkspace.com, docs.wps.com | 121913 | census: dns → recheck: unreachable |
| `SlusheComCrawler.java` | decrypter | slushe.com | 124878 | census: challenge → recheck: challenge |
| `RGhostNet.java` | hoster | rghost.net | 131290 | census: timeout → recheck: unreachable |
| `RGhostNetCrawler.java` | decrypter | rghost.net | 131290 | census: timeout → recheck: unreachable |
| `NwLbmRlsesNet.java` | decrypter | newalbumreleases.net | 137883 | census: challenge → recheck: challenge |
| `Offline.java` | hoster | anonfiles.com, anonfile.com, myfile.is | 142610 | census: dns → recheck: unreachable |
| `ReddxxxCom.java` | decrypter | reddxxx.com | 147954 | census: dns → recheck: unreachable |
| `FilebinNet.java` | hoster | filebin.net | 155179 | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | budurl.com | 157310 | census: dns → recheck: unreachable |
| `SrBox.java` | decrypter | isrbx.me | 158221 | census: challenge → recheck: challenge |
| `GldSlTo.java` | decrypter | goldesel.bz, goldesel.sx, goldesel.to (+3) | 159479 | census: challenge → recheck: challenge |
| `Offline.java` | hoster | subscene.com | 160448 | census: challenge → recheck: challenge |
| `FShareVn.java` | hoster | fshare.vn | 162654 | census: http-413 → recheck: http-413 |
| `FShareVnFolder.java` | decrypter | fshare.vn | 162654 | census: http-413 → recheck: http-413 |
| `XiaoshenkeNet.java` | hoster | xiaoshenke.net | 172214 | census: challenge → recheck: challenge |
| `XiaoshenkeNetCrawler.java` | decrypter | xiaoshenke.net | 172214 | census: challenge → recheck: challenge |
| `MikSeriNet.java` | decrypter | mikseri.net | 191152 | census: challenge → recheck: challenge |
| `Offline.java` | hoster | transfer.sh | 204251 | census: dns → recheck: unreachable |
| `PornComixInfo.java` | decrypter | bestporncomix.com, porncomix.online, porncomix.info | 209267 | census: challenge → recheck: challenge |
| `RlGalleriesNt.java` | decrypter | urlgalleries.com, urlgalleries.net | 225419 | census: challenge → recheck: challenge |
| `KwikCx.java` | hoster | kwik.cx, kwik.si | 229549 | census: challenge → recheck: challenge |
| `PlaymateTo.java` | hoster | playmate.to | 230887 | census: http-525 → recheck: http-525 |
| `DramaCoolVideo.java` | decrypter | kisskh.com.ro | 234655 | census: dns → recheck: unreachable |
| `VideoBoxCom.java` | hoster | videobox.com | 239113 | census: dns → recheck: unreachable |
| `VideoBoxComDecrypter.java` | decrypter | videobox.com | 239113 | census: dns → recheck: unreachable |
| `FuckingfastCo.java` | hoster | fuckingfast.co | 266962 | census: challenge → recheck: challenge |
| `GameMapsCom.java` | hoster | gamemaps.com | 276518 | census: challenge → recheck: challenge |
| `UlabsDe.java` | hoster | u-labs.de | 280956 | census: timeout → recheck: unreachable |
| `ZipComic.java` | decrypter | zipcomic.com | 287032 | census: challenge → recheck: challenge |
| `MotherLessComCrawler.java` | decrypter | motherless.xxx, motherless.com | 304378 | census: timeout → recheck: unreachable |
| `Offline.java` | hoster | motherless.com | 304378 | census: dns → recheck: unreachable |
| `BiguzNet.java` | hoster | biguz.net | 310116 | census: challenge → recheck: challenge |
| `DigitalcomicmuseumCom.java` | hoster | digitalcomicmuseum.com | 323206 | census: challenge → recheck: challenge |
| `BteTo.java` | decrypter | byte.to | 326506 | census: challenge → recheck: challenge |
| `CamshowdownloadCom.java` | decrypter | camshowdownload.com | 327532 | census: challenge → recheck: challenge |
| `XpnFldr.java` | decrypter | xup.in | 350857 | census: challenge → recheck: challenge |
| `XupIn.java` | hoster | xup.in, xup.to | 350857 | census: challenge → recheck: challenge |
| `SwiftuploadsCom.java` | hoster | swiftuploads.com | 351773 | census: challenge → recheck: challenge |
| `AnimegalleriesNet.java` | hoster | animegalleries.net | 370681 | census: challenge → recheck: challenge |
| `AnimegalleriesNetCrawler.java` | decrypter | animegalleries.net | 370681 | census: challenge → recheck: challenge |
| `BuzzheavierComFolder.java` | decrypter | fuckingfast.net | 380994 | census: challenge → recheck: challenge |
| `Offline.java` | hoster | solidfiles.com | 395437 | census: dns → recheck: unreachable |
| `Offline.java` | hoster | bayfiles.com, megaupload.is | 404226 | census: dns → recheck: unreachable |
| `SnrlCm.java` | decrypter | snurl.com | 405285 | census: dns → recheck: unreachable |
| `TempSh.java` | hoster | temp.sh | 419670 | census: dns → recheck: unreachable |
| `AnimeoutCom.java` | hoster | animeout.xyz, animeout.com | 441857 | census: challenge → recheck: challenge |
| `GirlfriendvideosCom.java` | hoster | girlfriendvideos.com | 442896 | census: timeout → recheck: unreachable |
| `YuvutuCom.java` | hoster | yuvutu.com | 448083 | census: http-502 → recheck: http-502 |
| `ErtkiOg.java` | decrypter | erotelki.org | 451867 | census: challenge → recheck: challenge |
| `GenericRedirectors.java` | decrypter | tbnvid.com | 462211 | census: http-404 → recheck: http-404 |
| `CdVsCom.java` | decrypter | cd-vs.com | 470025 | census: dns → recheck: unreachable |
| `FlashfilesCom.java` | hoster | flash-files.com | 470716 | census: challenge → recheck: challenge |
| `MovingImageFansOrg.java` | decrypter | filmfans.org, serienfans.org, serienfreaks.org | 481732 | census: timeout → recheck: challenge |
| `DlcOvhRedirector.java` | decrypter | dlc.ovh | 489641 | census: dns → recheck: unreachable |
| `ShrinkServiceIt.java` | decrypter | shrink-service.it, adshnk.com, dshnk.com (+1) | 511404 | census: dns → recheck: unreachable |
| `CollectionofbestpornCom.java` | hoster | collectionofbestporn.com | 548121 | census: http-502 → recheck: http-502 |
| `DociPl.java` | decrypter | doci.pl | 566326 | census: http-404 → recheck: http-404 |
| `DociPl.java` | hoster | doci.pl | 566326 | census: http-404 → recheck: http-404 |
| `ZpasteNet.java` | decrypter | zpaste.net | 594034 | census: challenge → recheck: challenge |
| `TaiwebsCom.java` | decrypter | taiwebs.com | 603620 | census: dns → recheck: unreachable |
| `Offline.java` | hoster | smutr.com | 611399 | census: timeout → recheck: unreachable |
| `OneHundretSixteenPanXyz.java` | hoster | 116pan.xyz, 116pan.com | 628296 | census: dns → recheck: unreachable |
| `SafegoCc.java` | decrypter | safego.cc | 644038 | census: challenge → recheck: challenge |
| `TurboviplayCom.java` | hoster | turboviplay.com, emturbovid.com | 646943 | census: dns → recheck: unreachable |
| `QiwiGg.java` | hoster | qiwi.gg, spyderrock.com | 649588 | census: challenge → recheck: challenge |
| `CehennempassPw.java` | hoster | cehennempass.pw | 650101 | census: challenge → recheck: challenge |
| `TokyomotionNet.java` | hoster | osakamotion.net | 653271 | census: timeout → recheck: unreachable |
| `SkinsBe.java` | decrypter | skins.be | 664641 | census: timeout → recheck: unreachable |
| `Offline.java` | hoster | orgasm.com | 704482 | census: timeout → recheck: unreachable |
| `FeimaoyunCom.java` | hoster | feimaoyun.com, feemoo.com | 711898 | census: http-404 → recheck: http-404 |
| `SeventySevenFileCom.java` | hoster | 77file.com, 77disk.com | 726593 | census: challenge → recheck: challenge |
| `NnmT.java` | decrypter | lolinez.com | 851309 | census: challenge → recheck: challenge |
| `NnmT.java` | decrypter | nullrefer.com | 874088 | census: dns → recheck: unreachable |
| `LockmyLink.java` | decrypter | lockmy.link | 905486 | census: timeout → recheck: unreachable |
| `MirStkCm.java` | decrypter | uploadmagnet.com | 971494 | census: timeout → recheck: unreachable |
| `AllsyncCom.java` | decrypter | allsync.com | 991315 | census: challenge → recheck: challenge |
| `AdultdbIo.java` | decrypter | adultdb.io |  | census: challenge → recheck: challenge |
| `AflamWatch.java` | hoster | fs.aflam.watch |  | census: dns → recheck: unreachable |
| `AkwamCc.java` | hoster | ak.sv, akwam.to, akwam.org (+6) |  | census: dns → recheck: unreachable |
| `AmateurGaloreNet.java` | decrypter | amateurgalore.net |  | census: http-503 → recheck: http-503 |
| `AmunetCloud.java` | hoster | amunet.cloud |  | census: dns → recheck: unreachable |
| `AnonfilesMe.java` | hoster | anonfiles.me |  | census: dns → recheck: unreachable |
| `AnonsharingCom.java` | hoster | anonsharing.com |  | census: timeout → recheck: unreachable |
| `AnonVCom.java` | hoster | anon-v.com, private-shows.net |  | census: dns → recheck: unreachable |
| `ArchivosMe.java` | hoster | 95.215.205.103, archivos.club |  | census: timeout → recheck: unreachable |
| `AsmfileCom.java` | hoster | asmfile.com, filetut.com |  | census: dns → recheck: unreachable |
| `AventertainmentsCom.java` | hoster | imgs.aventertainments.com |  | census: http-500 → recheck: http-500 |
| `BangbrosCom.java` | hoster | bangbrosold.com |  | census: dns → recheck: unreachable |
| `BangbrosComCrawler.java` | decrypter | bangbrosold.com |  | census: dns → recheck: unreachable |
| `BbcComiPlayerCrawler.java` | decrypter | bbc.iplayer |  | census: dns → recheck: unreachable |
| `Bestcash2020Com.java` | hoster | bestcash2020.com |  | census: http-403 → recheck: http-403 |
| `BestfileIo.java` | hoster | zippyshare.day |  | census: challenge → recheck: challenge |
| `BigshareIo.java` | hoster | bigshare.io |  | census: challenge → recheck: challenge |
| `BitSharesCom.java` | hoster | bit-shares.com |  | census: timeout → recheck: challenge |
| `BlazingshareMe.java` | hoster | blazingshare.me |  | census: dns → recheck: unreachable |
| `BlockfilestoreComFolder.java` | decrypter | blockfilestore.com |  | census: http-404 → recheck: http-404 |
| `BlogJav4YouCom.java` | decrypter | blog.jav4you.com |  | census: timeout → recheck: unreachable |
| `BlueMediaFilesCom.java` | decrypter | bluemediafiles.com |  | census: dns → recheck: unreachable |
| `BoobInspectorCom.java` | hoster | boobinspector.com |  | census: http-0 → recheck: http-503 |
| `BoundhubCom.java` | hoster | boundhub.com |  | census: challenge → recheck: challenge |
| `BrainzapsTv.java` | hoster | brainzaps.tv |  | census: dns → recheck: unreachable |
| `Brds4Chnrg.java` | decrypter | boards.4chan.org |  | census: challenge → recheck: challenge |
| `BrfilesCom.java` | hoster | brfiles.com |  | census: dns → recheck: unreachable |
| `BtcutIo.java` | decrypter | btcut.io, psa.btcut.io |  | census: challenge → recheck: challenge |
| `CatcutNet.java` | decrypter | catcut.net, cclx.win |  | census: dns → recheck: unreachable |
| `ChedriveCom.java` | hoster | chedrives.com, chedrive.net, chedrive.com |  | census: timeout → recheck: unreachable |
| `ClickaCc.java` | decrypter | clicka.cc |  | census: challenge → recheck: challenge |
| `CloudhungerCom.java` | hoster | cloudhunger.com |  | census: timeout → recheck: unreachable |
| `CloudSaikoanimesNetFolder.java` | decrypter | cloud.saikoanimes.net |  | census: http-525 → recheck: http-525 |
| `CloudvideoTv.java` | hoster | cloudvideo.tv |  | census: challenge → recheck: challenge |
| `ComunidadmontepinarEs.java` | decrypter | comunidadmontepinar.es |  | census: dns → recheck: unreachable |
| `CrazypornXxx.java` | hoster | crazyporn.xxx |  | census: challenge → recheck: challenge |
| `CrockDownCom.java` | hoster | crockdown.com |  | census: challenge → recheck: challenge |
| `CyberSansarCom.java` | decrypter | cybersansar.com |  | census: http-0 → recheck: unreachable |
| `CyphershareNet.java` | hoster | cyphershare.net |  | census: dns → recheck: unreachable |
| `DanbooruDonmaiUs.java` | hoster | danbooru.donmai.us |  | census: challenge → recheck: challenge |
| `DanbooruDonmaiUsCrawler.java` | decrypter | danbooru.donmai.us |  | census: challenge → recheck: challenge |
| `DarkiboxCom.java` | hoster | darkibox.com |  | census: http-410 → recheck: http-410 |
| `DeimosClick.java` | hoster | deimos.click, phobos.click |  | census: dns → recheck: unreachable |
| `DeltabitCo.java` | hoster | deltabit.co |  | census: challenge → recheck: challenge |
| `DemonvideoTop.java` | hoster | demonvideo.top |  | census: dns → recheck: unreachable |
| `DesiuploadCo.java` | hoster | desiupload.co |  | census: http-526 → recheck: http-526 |
| `DigitalsiloCom.java` | hoster | digitalsilo.com |  | census: timeout → recheck: unreachable |
| `DluploadCom.java` | hoster | dlupload.com, khabarbabal.online, dlsharefile.com |  | census: challenge → recheck: challenge |
| `DosyauploadCom.java` | hoster | dosyaupload.com |  | census: dns → recheck: unreachable |
| `DosyayukleClub.java` | hoster | dosyayukle.club |  | census: dns → recheck: unreachable |
| `DouploadsNet.java` | hoster | douploads.net, douploads.com, douploads.me |  | census: dns → recheck: unreachable |
| `DownlInk.java` | decrypter | downl.ink |  | census: challenge → recheck: challenge |
| `DownloadSaikoanimesNetFolder.java` | decrypter | download.saikoanimes.net |  | census: dns → recheck: unreachable |
| `DownloadSaikoanimesNetFolder.java` | decrypter | storage.saikoanimes.net |  | census: dns → recheck: unreachable |
| `DrFarfarNet.java` | hoster | dr-farfar.net |  | census: challenge → recheck: challenge |
| `DropapkCom.java` | hoster | drop.download, dropapk.to, dropapk.com (+3) |  | census: timeout → recheck: http-502 |
| `EachpornCom.java` | hoster | eachporn.com |  | census: challenge → recheck: challenge |
| `EarnvidsCom.java` | hoster | earnvids.com |  | census: dns → recheck: unreachable |
| `EasyBytezCom.java` | hoster | easybytez.me, easybytez.eu, easybytez.co (+5) |  | census: dns → recheck: unreachable |
| `EbalkaNl.java` | hoster | ebalka.nl, ebalka.fun |  | census: http-403 → recheck: http-403 |
| `EgofilesNet.java` | hoster | egofiles.net |  | census: dns → recheck: unreachable |
| `EuropeupCom.java` | hoster | europeup.com |  | census: challenge → recheck: challenge |
| `EvilAngelLegacy.java` | hoster | evilangel.legacy |  | census: dns → recheck: unreachable |
| `FapalityCom.java` | hoster | fapality.com |  | census: dns → recheck: unreachable |
| `FfileNet.java` | hoster | ffile.net |  | census: dns → recheck: unreachable |
| `File4GoCom.java` | hoster | file4go.net |  | census: dns → recheck: unreachable |
| `FileconvoyComFolder.java` | decrypter | fileconvoy.com |  | census: http-0 → recheck: http-403 |
| `FiledoNet.java` | hoster | filedo.net |  | census: dns → recheck: unreachable |
| `FilegramTo.java` | hoster | filegram.to |  | census: dns → recheck: unreachable |
| `FileHorstDe.java` | hoster | filehorst.de |  | census: http-410 → recheck: http-410 |
| `FileMeTop.java` | hoster | file-me.top |  | census: http-0 → recheck: unreachable |
| `FilesflyCc.java` | hoster | filesfly.cc |  | census: dns → recheck: unreachable |
| `FileshareRo.java` | hoster | fileshare.ro |  | census: dns → recheck: unreachable |
| `FilesIm.java` | hoster | fi-les.com, files.im |  | census: dns → recheck: unreachable |
| `FilestoreMe.java` | hoster | filestore.me |  | census: challenge → recheck: challenge |
| `FilexCx.java` | hoster | filex.cx |  | census: dns → recheck: unreachable |
| `FilezzMe.java` | hoster | filezz.me |  | census: dns → recheck: unreachable |
| `FirefileCc.java` | hoster | firefile.cc |  | census: timeout → recheck: unreachable |
| `FireGetCom.java` | hoster | fireget.com |  | census: timeout → recheck: unreachable |
| `FiveSixSevenFileCom.java` | hoster | 567yun.cn, 567file.com, 567pan.cn |  | census: timeout → recheck: unreachable |
| `FlashbitCc.java` | hoster | flashbit.cc |  | census: timeout → recheck: unreachable |
| `FlexyStream.java` | hoster | flexy.stream |  | census: challenge → recheck: challenge |
| `FlorenfileCom.java` | hoster | florenfile.com, lafile.com |  | census: challenge → recheck: challenge |
| `FreeM3DownloadNet.java` | hoster | free-mp3-download.net |  | census: dns → recheck: unreachable |
| `Fsiblog2ComCrawler.java` | decrypter | fsiblogx.com, fsiblog.club, fsiblog2.com (+1) |  | census: challenge → recheck: challenge |
| `GamovideoCom.java` | hoster | gamovideo.com |  | census: timeout → recheck: unreachable |
| `GayfilesmonsterCom.java` | decrypter | gayfilesmonster.com |  | census: challenge → recheck: challenge |
| `GdflixCoCrawler.java` | decrypter | gdflix.co, gdflix.cc |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | 2li.ru |  | census: http-503 → recheck: http-503 |
| `GenericRedirectors.java` | decrypter | 8trx.com |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | atu.ca |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | bneo.info |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | cur.bz |  | census: http-410 → recheck: http-410 |
| `GenericRedirectors.java` | decrypter | cutl.in |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | cutmy.name |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | decenturl.com |  | census: timeout → recheck: challenge |
| `GenericRedirectors.java` | decrypter | f5y.info |  | census: timeout → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | fburls.com |  | census: timeout → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | feedproxy.google.com |  | census: http-404 → recheck: http-404 |
| `GenericRedirectors.java` | decrypter | fvs.io |  | census: timeout → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | gelen.org |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | go.madmimi.com |  | census: http-0 → recheck: http-404 |
| `GenericRedirectors.java` | decrypter | lan.wtf |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | link-hs.com |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | linkth.at |  | census: timeout → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | linx.cloud |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | noref.co |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | ovh.to |  | census: http-404 → recheck: http-404 |
| `GenericRedirectors.java` | decrypter | redirects.ca |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | ri.ms |  | census: timeout → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | sharingdb.com |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | smarturl.eu |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | smv.tv |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | somosmovies.com |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | soo.gd |  | census: timeout → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | starturl.com |  | census: timeout → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | sth.gdn |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | tinyw.in |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | urlm.in |  | census: http-0 → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | wapurl.co.uk |  | census: timeout → recheck: challenge |
| `GenericRedirectors.java` | decrypter | xfile.link |  | census: dns → recheck: unreachable |
| `GenericRedirectors.java` | decrypter | youtubz.link |  | census: dns → recheck: unreachable |
| `GetToLink.java` | decrypter | get-to.link |  | census: challenge → recheck: challenge |
| `GogodlCom.java` | hoster | gogodl.com |  | census: dns → recheck: unreachable |
| `Gogoplay4Com.java` | decrypter | asianload.net, asianembed.io, k-vid.net (+3) |  | census: dns → recheck: unreachable |
| `Gogoplay4Com.java` | decrypter | draplay.info, asianbxkiun.pro, gogoplay4.com (+14) |  | census: dns → recheck: unreachable |
| `GoodpornTo.java` | hoster | sincity.is, goodporn.to, goodporn.se |  | census: dns → recheck: unreachable |
| `GooglePremium.java` | hoster | recaptcha.google.com |  | census: http-404 → recheck: http-404 |
| `GpasteUs.java` | decrypter | gpaste.us |  | census: dns → recheck: unreachable |
| `HarefileCom.java` | hoster | harefile.com |  | census: timeout → recheck: unreachable |
| `HentaiDude.java` | decrypter | hentaidude.com |  | census: dns → recheck: unreachable |
| `HentaiDudeCom.java` | hoster | hentaidude.com |  | census: dns → recheck: unreachable |
| `HifToShortlinks.java` | decrypter | hif.to, hil.to, hitf.to (+5) |  | census: dns → recheck: unreachable |
| `HighpornNet.java` | decrypter | thatav.net |  | census: challenge → recheck: challenge |
| `HighstreamTv.java` | hoster | highstream.tv, clipwatching.com |  | census: dns → recheck: unreachable |
| `HotfilEs.java` | decrypter | hotfiles.eu |  | census: dns → recheck: unreachable |
| `HundredTwentySixDiskCom.java` | hoster | 126disk.com |  | census: timeout → recheck: unreachable |
| `HyperFileShareCom.java` | hoster | hyperfileshare.com |  | census: timeout → recheck: unreachable |
| `IllvidCom.java` | hoster | illvid.com |  | census: http-0 → recheck: unreachable |
| `ImgbaronCom.java` | hoster | imgbaron.com |  | census: dns → recheck: unreachable |
| `IncstflixCom.java` | hoster | incestflix.com, incestflix.org |  | census: dns → recheck: unreachable |
| `InfidriveNetCrawler.java` | decrypter | infidrive.net |  | census: dns → recheck: unreachable |
| `IshareIaskSinaComCn.java` | hoster | ishare.iask.sina.com.cn |  | census: http-0 → recheck: unreachable |
| `IstreamLol.java` | hoster | istream.lol |  | census: dns → recheck: unreachable |
| `IycdnCom.java` | hoster | iycdn.com |  | census: dns → recheck: unreachable |
| `KatfileDlcOvhRedirector.java` | decrypter | katfile.dlc.ovh |  | census: dns → recheck: unreachable |
| `KernelVideoSharingComBabestubeCom.java` | hoster | babestube.com, foxytube.com, moviesand.com (+1) |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | 4kporn.xxx |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | analdin.com, analdin.xxx |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | cartoonporn.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | deviants.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | everydayporn.co |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | fapcat.com |  | census: dns → recheck: unreachable |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | gaysearch.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | gotgayporn.com, bonertube.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | heavyfetish.com |  | census: http-403 → recheck: http-403 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | hoes.tube |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | momvids.com, motherporno.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pornomovies.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | thebussybandit.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | txxx.porn |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | voyeurhit.com |  | census: dns → recheck: unreachable |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | yourporngod.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingComV2HostsDefault2.java` | hoster | camvideos.tv |  | census: dns → recheck: unreachable |
| `KernelVideoSharingComV2HostsDefault4.java` | hoster | pimpbunny.com |  | census: http-403 → recheck: http-403 |
| `KernelVideoSharingFinevidsXxx.java` | hoster | finevids.xxx |  | census: http-0 → recheck: unreachable |
| `KernelVideoSharingLove4pornCom.java` | hoster | love4porn.com |  | census: challenge → recheck: challenge |
| `KernelVideoSharingPornadoXxx.java` | hoster | pornado.xxx, private-shows.net, anon-v.com (+10) |  | census: dns → recheck: unreachable |
| `KernelVideoSharingSexwebvideoCom.java` | hoster | sexwebvideo.com, sexwebvideo.net, videowebcam.tv |  | census: timeout → recheck: unreachable |
| `LeitupCom.java` | decrypter | leitup.com, leit.link |  | census: timeout → recheck: unreachable |
| `LinkcrypterXyz.java` | decrypter | linkcrypter.xyz |  | census: timeout → recheck: unreachable |
| `LinkguardOrg.java` | decrypter | linkguard.org, guard.link |  | census: timeout → recheck: unreachable |
| `LinkhubIcu.java` | decrypter | linkhub.icu |  | census: dns → recheck: unreachable |
| `LinkinporkCom.java` | decrypter | linkinpork.com |  | census: dns → recheck: unreachable |
| `LinkjustCom.java` | hoster | linkjust.com |  | census: challenge → recheck: challenge |
| `LoadTo.java` | hoster | load.to |  | census: dns → recheck: unreachable |
| `Loan2hostCom.java` | hoster | tei.ai, loan2host.com, tii.ai (+4) |  | census: dns → recheck: unreachable |
| `MambahuyambaCom.java` | hoster | vip.huyamba.mobi, caramba.huyamba.mobi, mobi.huyamba.mobi (+9) |  | census: dns → recheck: unreachable |
| `MediaCm.java` | hoster | media.cm, cloudvideo.tv |  | census: challenge → recheck: challenge |
| `MegaEncDecrypter.java` | decrypter | mega.enc |  | census: dns → recheck: unreachable |
| `MegafileCc.java` | hoster | megafiles.io, megafile.cc |  | census: dns → recheck: unreachable |
| `MegarapidoNet.java` | hoster | megarapido.net |  | census: http-503 → recheck: http-503 |
| `MegaupCc.java` | hoster | megaup.cc, megaup.live |  | census: timeout → recheck: unreachable |
| `MeocloudPtFolder.java` | decrypter | meocloud.pt |  | census: dns → recheck: unreachable |
| `MexashareCom.java` | hoster | mexa.sh, mexashare.com, mx-sh.net (+1) |  | census: http-523 → recheck: unreachable |
| `MiklproCom.java` | hoster | miklpro.com |  | census: dns → recheck: unreachable |
| `MixloadsCom.java` | hoster | mixloads.com |  | census: http-0 → recheck: challenge |
| `ModsbaseCom.java` | hoster | modsbase.com, uploadfiles.eu, modsbasedl.com |  | census: challenge → recheck: challenge |
| `Mp4playerSite.java` | hoster | mp4player.site, streamembed.com |  | census: dns → recheck: unreachable |
| `MrdeepfakesCom.java` | hoster | mrdeepfakes.com |  | census: dns → recheck: unreachable |
| `MysharingCc.java` | hoster | mysharing.cc |  | census: dns → recheck: unreachable |
| `MysiteripCom.java` | decrypter | mysiterip.com |  | census: challenge → recheck: challenge |
| `MyzukaClubCrawler.java` | decrypter | myzuka.club, myzuka.ru, myzuka.org (+2) |  | census: dns → recheck: unreachable |
| `NelionMe.java` | hoster | nelion.me |  | census: timeout → recheck: unreachable |
| `NetnaijafilesXyz.java` | hoster | netnaijafiles.xyz |  | census: dns → recheck: unreachable |
| `NinecloudUs.java` | hoster | 9cloud.us |  | census: challenge → recheck: challenge |
| `NippyShareCom.java` | hoster | nippyshare.com |  | census: timeout → recheck: unreachable |
| `NippyShareCom.java` | hoster | yolobit.com |  | census: timeout → recheck: unreachable |
| `NnmT.java` | decrypter | anon.click |  | census: timeout → recheck: unreachable |
| `NnmT.java` | decrypter | blankrefer.com |  | census: timeout → recheck: unreachable |
| `NnmT.java` | decrypter | hiderefer.com |  | census: timeout → recheck: unreachable |
| `OceanoffileCom.java` | hoster | oceanoffile.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | cambro.tv, cambro.io |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | camhoes.tv |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | fileconvoy.com |  | census: http-0 → recheck: http-403 |
| `Offline.java` | hoster | flashx.net, flashx.tv, flash-x.tv (+4) |  | census: http-0 → recheck: http-501 |
| `Offline.java` | hoster | hellspy.cz, hellspy.sk, hellspy.com |  | census: http-429 → recheck: http-429 |
| `Offline.java` | hoster | imgtown.net, imgtown.co, pictwn.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | indianpornvideos.com, indianpornvideos2.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | meocloud.pt |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | myzuka.club, myzuka.ru, myzuka.org (+2) |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | oxy.cloud, oxy.st |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | playeur.com |  | census: timeout → recheck: unreachable |
| `Offline.java` | hoster | poophd.com, do0d.co, pooop.online (+1) |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | pornxs.com, videarn.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | protect.dmd247.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | ranoz.gg |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | ronemo.com, ronemo.net |  | census: timeout → recheck: unreachable |
| `Offline.java` | hoster | rosefile.net, rsfile.cc |  | census: challenge → recheck: http-521 |
| `Offline.java` | hoster | smoozed.com |  | census: timeout → recheck: unreachable |
| `Offline.java` | hoster | stahomat.cz, stahomat.sk |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | streamzz.to, streamz.ws, streamz.cc (+2) |  | census: timeout → recheck: unreachable |
| `Offline.java` | hoster | teenpornocity.com |  | census: challenge → recheck: challenge |
| `Offline.java` | hoster | u.115.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | up2img.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | uploadfile.pl, wyslij-plik.pl, wrzucplik.pl |  | census: challenge → recheck: challenge |
| `Offline.java` | hoster | uptoearn.xyz |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | videowood.tv |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | vidhd.co, vidhd.me |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | vivud.com |  | census: http-520 → recheck: http-520 |
| `Offline.java` | hoster | volafile.org, volafile.io |  | census: http-0 → recheck: unreachable |
| `Offline.java` | hoster | yimuhe.com |  | census: dns → recheck: unreachable |
| `Offline.java` | hoster | yunfile.com, filemarkets.com, yfdisk.com (+11) |  | census: timeout → recheck: unreachable |
| `OmfoSpace.java` | hoster | omfo.space, 365file.me, 365file.net |  | census: dns → recheck: unreachable |
| `OneDlNet.java` | hoster | 1dl.net |  | census: dns → recheck: unreachable |
| `OneFiveThreeNews.java` | decrypter | 153news.net |  | census: dns → recheck: unreachable |
| `OneHundretSixteenPanCom.java` | hoster | 116pan.com |  | census: dns → recheck: unreachable |
| `OneInkCc.java` | decrypter | 1ink.cc, 1link.live |  | census: dns → recheck: unreachable |
| `OuoIo.java` | decrypter | cpmlink.net |  | census: dns → recheck: unreachable |
| `OydiskCom.java` | hoster | oydisk.com |  | census: dns → recheck: unreachable |
| `ParisanimeCom.java` | decrypter | parisanime.com |  | census: http-0 → recheck: http-404 |
| `PasfoxCom.java` | decrypter | pasfox.co, pasfox.com |  | census: dns → recheck: unreachable |
| `PhotobucketComDirectImages.java` | hoster | directimages.photobucket.com |  | census: http-0 → recheck: http-403 |
| `PlayeurCom.java` | decrypter | playeur.com |  | census: timeout → recheck: unreachable |
| `Porn4kTo.java` | decrypter | porn4k.to |  | census: challenge → recheck: challenge |
| `PornezNet.java` | hoster | pornez.net |  | census: http-404 → recheck: http-404 |
| `PorntryCom.java` | hoster | porntry.com |  | census: dns → recheck: unreachable |
| `ProtectStreamCom.java` | decrypter | protect-stream.com |  | census: dns → recheck: unreachable |
| `PrtctdScdvntCm.java` | decrypter | protected.socadvnet.com |  | census: dns → recheck: unreachable |
| `PstreamNet.java` | hoster | pstream.net |  | census: dns → recheck: unreachable |
| `PubizaCom.java` | decrypter | pubiza.com, link.tl, lnkload.com (+2) |  | census: dns → recheck: unreachable |
| `PutlockerhdIo.java` | decrypter | putlockerhd.io |  | census: timeout → recheck: unreachable |
| `RapidcryptNet.java` | decrypter | rapidcrypt.net |  | census: dns → recheck: unreachable |
| `RecTubeCom.java` | hoster | rec-tube.com |  | census: challenge → recheck: challenge |
| `RedBunkerNet.java` | hoster | redbunker.net |  | census: timeout → recheck: unreachable |
| `ReuploadLink.java` | hoster | reupload.link |  | census: timeout → recheck: unreachable |
| `ReviveLinkCom.java` | decrypter | revivelink.com |  | census: timeout → recheck: unreachable |
| `RobofileNet.java` | hoster | robofile.net |  | census: http-525 → recheck: http-525 |
| `RsHrbchn.java` | decrypter | hoerbuch.in |  | census: http-0 → recheck: challenge |
| `SaikoanimesNet.java` | hoster | direct.saikoanimes.net |  | census: dns → recheck: unreachable |
| `SaikoanimesNet.java` | hoster | drive.saikoanimes.net |  | census: dns → recheck: unreachable |
| `SamaaProCom.java` | hoster | samaa-pro.com |  | census: timeout → recheck: unreachable |
| `SavefilesCom.java` | hoster | savefiles.com |  | census: challenge → recheck: challenge |
| `SecureHoldNet.java` | hoster | secure-hold.net |  | census: dns → recheck: unreachable |
| `SevenTwoDjCom.java` | hoster | 72dj.com |  | census: http-0 → recheck: http-403 |
| `SfLnkCnvCm.java` | decrypter | safelinkconverter.com |  | census: dns → recheck: unreachable |
| `Sh2rtCom.java` | hoster | sh2rt.com |  | census: dns → recheck: unreachable |
| `ShareGadgetCom.java` | hoster | sharegadget.com, leteckaposta.cz, mysharegadget.com |  | census: timeout → recheck: unreachable |
| `SharemodsCom.java` | hoster | sharemods.com |  | census: challenge → recheck: challenge |
| `ShinkMe.java` | decrypter | shink.me, shink.in, shon.xyz |  | census: dns → recheck: unreachable |
| `ShortAm.java` | decrypter | short.am |  | census: timeout → recheck: unreachable |
| `ShortCash2Xyz.java` | hoster | short-cash2.xyz |  | census: http-0 → recheck: unreachable |
| `ShortEs.java` | hoster | short.es |  | census: timeout → recheck: unreachable |
| `ShortJamboInk.java` | hoster | short-jambo.ink, university.jargonbuzz.online, fawzy.xyz (+1) |  | census: challenge → recheck: challenge |
| `ShortpayOrg.java` | hoster | shortpay.org |  | census: timeout → recheck: unreachable |
| `ShotzonCom.java` | decrypter | shotzon.com |  | census: dns → recheck: unreachable |
| `ShrtflyVip.java` | hoster | shrtfly.com, shrtfly.vip, shrtvip.com (+6) |  | census: dns → recheck: unreachable |
| `SpasteCom.java` | decrypter | spaste.com |  | census: dns → recheck: unreachable |
| `SpeedfilesNet.java` | hoster | speedfiles.net |  | census: dns → recheck: unreachable |
| `StahomatCz.java` | decrypter | stahomat.cz |  | census: dns → recheck: unreachable |
| `StreamhbNet.java` | hoster | streamhb.net |  | census: dns → recheck: unreachable |
| `SundryshareCom.java` | hoster | sundryshare.com |  | census: dns → recheck: unreachable |
| `SupervideoTv.java` | hoster | supervideo.cc, supervideo.tv |  | census: challenge → recheck: challenge |
| `SwiftuploadsCom.java` | hoster | up4share.org |  | census: timeout → recheck: unreachable |
| `TakefileLink.java` | hoster | .takefile.link |  | census: dns → recheck: unreachable |
| `TengbDownload.java` | hoster | 10gb.com |  | census: timeout → recheck: unreachable |
| `TheyTube.java` | hoster | they.tube |  | census: dns → recheck: unreachable |
| `ThreeADiskCom.java` | hoster | 3adisk.com |  | census: dns → recheck: unreachable |
| `TktubeCom.java` | hoster | tktube.com |  | census: dns → recheck: unreachable |
| `TortugacloudCom.java` | decrypter | tortugacloud.com |  | census: http-0 → recheck: unreachable |
| `TransferioPl.java` | hoster | transferio.pl |  | census: dns → recheck: unreachable |
| `TvAdbCm.java` | decrypter | tv.adobe.com |  | census: http-503 → recheck: http-503 |
| `U115ComFolder.java` | decrypter | u.115.com |  | census: dns → recheck: unreachable |
| `UdropCom.java` | hoster | udrop.com |  | census: dns → recheck: unreachable |
| `UiiIo.java` | hoster | uii.io, szs.pw, passgen.icu (+3) |  | census: dns → recheck: unreachable |
| `Unkn0wnCloud.java` | hoster | unkn0wn.cloud |  | census: dns → recheck: unreachable |
| `UnknownPornScript2.java` | hoster | dirtypantyporn.com |  | census: dns → recheck: unreachable |
| `UnknownPornScript2.java` | hoster | inkedgirlsporn.com |  | census: dns → recheck: unreachable |
| `UnknownPornScript2.java` | hoster | mylesbianporn.com |  | census: timeout → recheck: unreachable |
| `UnknownPornScript2.java` | hoster | realteenmovies.com |  | census: timeout → recheck: unreachable |
| `UnknownPornScript2.java` | hoster | rookiepornvideos.com |  | census: dns → recheck: unreachable |
| `UnknownPornScript2.java` | hoster | skeetporntube.com |  | census: http-0 → recheck: http-444 |
| `UnknownPornScript2.java` | hoster | smartgirlstube.com |  | census: dns → recheck: unreachable |
| `UnknownPornScript2.java` | hoster | tastypussytube.com |  | census: challenge → recheck: challenge |
| `UnknownPornScript2.java` | hoster | toyspornmovies.com |  | census: challenge → recheck: challenge |
| `UnknownPornScript2.java` | hoster | xxxuniformporn.com |  | census: dns → recheck: unreachable |
| `Up2imgComAlbum.java` | decrypter | up2img.com |  | census: dns → recheck: unreachable |
| `Up4funTop.java` | hoster | up4fun.top |  | census: timeout → recheck: unreachable |
| `UpboltTo.java` | hoster | upbolt.to |  | census: challenge → recheck: challenge |
| `UploadboxIo.java` | hoster | uploadbox.io |  | census: timeout → recheck: unreachable |
| `UploadbuzzCc.java` | hoster | uploadbuzz.cc, uploadbuzz.net, uploadbuzz.org |  | census: dns → recheck: unreachable |
| `UploadevOrg.java` | hoster | uploadev.org, uploadev.com |  | census: dns → recheck: unreachable |
| `UploadgoodOnline.java` | hoster | uploadgood.online |  | census: http-503 → recheck: http-503 |
| `UploadifyNet.java` | hoster | uploadify.net |  | census: timeout → recheck: unreachable |
| `UploadingsiteLol.java` | hoster | uploadingsite.lol |  | census: dns → recheck: unreachable |
| `UploadingVn.java` | hoster | uploading.vn, files.pw |  | census: dns → recheck: unreachable |
| `UpLoadIo.java` | hoster | up-load.io |  | census: http-526 → recheck: http-526 |
| `UplodNet.java` | hoster | uplod.net |  | census: dns → recheck: unreachable |
| `UpstreamTo.java` | hoster | upstream.to |  | census: http-0 → recheck: challenge |
| `UptomegaMe.java` | hoster | uptomega.net, uptomega.me, uptomega.com |  | census: challenge → recheck: challenge |
| `UsersCloudCom.java` | hoster | userscloud.com, usercdn.com |  | census: challenge → recheck: challenge |
| `UseruploadNet.java` | hoster | userupload.net, proapk.net |  | census: http-0 → recheck: unreachable |
| `VepornNet.java` | decrypter | titfap.com, veporno.net, veporn.net (+1) |  | census: dns → recheck: unreachable |
| `VidcloudStreameeeeee.java` | decrypter | rapid-cloud.co |  | census: timeout → recheck: unreachable |
| `VidEarnDecrypter.java` | decrypter | pornxs.com |  | census: dns → recheck: unreachable |
| `VideoHaberturkCom.java` | hoster | video.haberturk.com |  | census: dns → recheck: unreachable |
| `VideqCom.java` | hoster | videq.com, videq.dev, videq.co (+5) |  | census: timeout → recheck: unreachable |
| `VidkerCom.java` | hoster | vidker.com |  | census: timeout → recheck: unreachable |
| `VidpirateCom.java` | hoster | vidpirate.com |  | census: dns → recheck: unreachable |
| `VitaminoGretmenCom.java` | hoster | vitaminogretmen.com |  | census: timeout → recheck: http-504 |
| `VolaFileOrg.java` | decrypter | volafile.org |  | census: http-0 → recheck: unreachable |
| `VudeoWs.java` | hoster | vudeo.ws |  | census: http-0 → recheck: unreachable |
| `VvvvidIt.java` | decrypter | vvvvid.it |  | census: dns → recheck: unreachable |
| `VvvvidIt.java` | hoster | vvvvid.it |  | census: dns → recheck: unreachable |
| `WayshareCc.java` | hoster | wayshare.cc |  | census: challenge → recheck: challenge |
| `WieMangaCom.java` | decrypter | wiemanga.com |  | census: dns → recheck: unreachable |
| `WorldBytezCom.java` | hoster | worldbytez.xyz, worldbytez.info, worldbytez.net (+2) |  | census: dns → recheck: unreachable |
| `WrzucajPl.java` | hoster | wrzucaj.pl |  | census: http-403 → recheck: http-403 |
| `XxembedCom.java` | hoster | xxembed.com, rutood.com |  | census: timeout → recheck: unreachable |
| `XXXAPornCom.java` | hoster | xxxaporn.com |  | census: http-0 → recheck: challenge |
| `XXXAPornComDecrypter.java` | decrypter | xxxaporn.com |  | census: http-0 → recheck: challenge |
| `YetifileCom.java` | hoster | yetifile.com, ninefile.com |  | census: timeout → recheck: unreachable |
| `YourfilestoreCom.java` | hoster | yourfilestore.com |  | census: dns → recheck: unreachable |
| `YourporntubeCom.java` | hoster | yourporntube.com |  | census: challenge → recheck: challenge |
| `YouWatchOrg.java` | hoster | youwatch.org, sikafika.info, voodaith7e.com (+1) |  | census: dns → recheck: unreachable |
| `ZapiszTo.java` | hoster | zapisz.to |  | census: timeout → recheck: unreachable |
| `ZapuploadTop.java` | hoster | zapupload.top |  | census: dns → recheck: unreachable |
| `ZDFMediathekShorturls.java` | decrypter | maithinkx.de |  | census: http-503 → recheck: http-503 |
| `ZopharNetCrawler.java` | decrypter | roms.zophar.net |  | census: dns → recheck: unreachable |
| `ZtreamhubCom.java` | hoster | ztreamhub.com |  | census: http-0 → recheck: unreachable |
| `ZzupCom.java` | hoster | zzup.com |  | census: dns → recheck: unreachable |
| `ZzupComCrawler.java` | decrypter | zzup.com |  | census: dns → recheck: unreachable |

## Left to yt-dlp (21)

Domains that a yt-dlp extractor handles (`plugins/census/ytdlp-domains.txt`), plus KVS sites, which yt-dlp's generic extractor handles (unit-29).

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `UdemyCom.java` | hoster | udemy.com | 1969 |  |
| `UdemyComDecrypter.java` | decrypter | udemy.com | 1969 |  |
| `RtveEs.java` | hoster | rtve.es | 3216 |  |
| `ServusCom.java` | hoster | servustv.com, servus.com | 42215 |  |
| `PornboxCom.java` | hoster | pornbox.com | 42313 |  |
| `ServusCom.java` | hoster | pm-wissen.com | 260931 |  |
| `Offline.java` | hoster | pornerbros.com, givemegay.com | 530025 |  |
| `Offline.java` | hoster | thisav.com | 566304 |  |
| `Offline.java` | hoster | gounlimited.to | 903764 |  |
| `FilmBildDe.java` | hoster | film.bild.de |  |  |
| `FrprnCom.java` | hoster | frprn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | donkparty.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | homemade.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | w4nkr.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | wild-pornstars.com |  | KVS: yt-dlp generic (unit-29) |
| `Offline.java` | hoster | highstream.tv, clipwatching.com |  |  |
| `ShaHidMbcNet.java` | hoster | shahid.mbc.net |  |  |
| `ShaHidMbcNetDecrypter.java` | decrypter | shahid.mbc.net |  |  |
| `VideoGoogle.java` | hoster | video.google.com |  |  |
| `VideosSapo.java` | hoster | videos.sapo.pt |  |  |
| `VidsMySpaceCom.java` | hoster | vids.myspace.com |  |  |

## Excluded on purpose (201)

Usenet and CAPTCHA-solver services, plus JDownloader built-ins, abstract base classes and plugins with no static domain (left out of Wave 12 on purpose).

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `HdencodeOrg.java` | decrypter | hdencode.org, hdencode.com, hdencode.ro | 115266 | captcha-solver |
| `HighWayMeFolder2.java` | decrypter | high-way.me | 714753 | usenet |
| `CriptTo.java` | decrypter | cript.to |  | usenet |
| `UseNet.java` | hoster | usenet |  | usenet |
| `AbbyWintersComGallery.java` | decrypter | — |  | built-in or no static domain |
| `AbstractChan.java` | decrypter | — |  | abstract base class |
| `AbstractPastebinCrawler.java` | decrypter | — |  | abstract base class |
| `AbstractPastebinHoster.java` | hoster | — |  | abstract base class |
| `AdultempireCom.java` | hoster | — |  | built-in or no static domain |
| `AkwamCcCrawler.java` | decrypter | — |  | built-in or no static domain |
| `AlfafileNetFolder.java` | decrypter | — |  | built-in or no static domain |
| `AnimeUltimeNetCrawler.java` | decrypter | — |  | built-in or no static domain |
| `AnonServicesFolder.java` | decrypter | — |  | built-in or no static domain |
| `AnotepadCom.java` | hoster | — |  | built-in or no static domain |
| `ArchivebateCom.java` | hoster | — |  | built-in or no static domain |
| `BadoinkvrComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `BandCampComDecrypter.java` | decrypter | — |  | built-in or no static domain |
| `BangComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `BaseShareComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `BatoToCrawler.java` | decrypter | — |  | built-in or no static domain |
| `BatoToCrawlerV2.java` | decrypter | — |  | built-in or no static domain |
| `BatoToCrawlerV3.java` | decrypter | — |  | built-in or no static domain |
| `BdsmlrComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `BlockfilestoreCom.java` | hoster | — |  | built-in or no static domain |
| `BurningCamelCom.java` | hoster | — |  | built-in or no static domain |
| `BuzzheavierCom.java` | hoster | — |  | built-in or no static domain |
| `BysejikuarCom.java` | hoster | — |  | built-in or no static domain |
| `CamvaultXyz.java` | hoster | — |  | built-in or no static domain |
| `CamwhoresTv.java` | hoster | — |  | built-in or no static domain |
| `ChipDeDecrypter.java` | decrypter | — |  | built-in or no static domain |
| `CivitaiComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `CNL.java` | decrypter | click n load |  | built-in or no static domain |
| `CopyCaseComFolder.java` | decrypter | — |  | built-in or no static domain |
| `CtDiskCom.java` | hoster | — |  | built-in or no static domain |
| `CumSt.java` | hoster | — |  | built-in or no static domain |
| `CyberdropMe.java` | hoster | — |  | built-in or no static domain |
| `DatoidCzFolder.java` | decrypter | — |  | built-in or no static domain |
| `DefinebabeComDecrypter.java` | decrypter | — |  | built-in or no static domain |
| `DepositfilesComFolder.java` | decrypter | — |  | built-in or no static domain |
| `DirectHTTP.java` | hoster | directhttp |  | built-in or no static domain |
| `DirectHTTP.java` | hoster | http links |  | built-in or no static domain |
| `DLdr.java` | decrypter | jdloader |  | built-in or no static domain |
| `DoodstreamComFolder.java` | decrypter | — |  | built-in or no static domain |
| `DouyinComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `DownloadRuFolder.java` | decrypter | — |  | built-in or no static domain |
| `EasyuploadIoFolder.java` | decrypter | — |  | built-in or no static domain |
| `EmloadComFolder.java` | decrypter | — |  | built-in or no static domain |
| `EPornerComGallery.java` | decrypter | — |  | built-in or no static domain |
| `EvilangelCore.java` | hoster | — |  | built-in or no static domain |
| `F95zoneToCrawler.java` | decrypter | — |  | built-in or no static domain |
| `FileBoomMe.java` | hoster | — |  | built-in or no static domain |
| `FileconvoyCom.java` | hoster | — |  | built-in or no static domain |
| `FilefactoryComFolder.java` | decrypter | — |  | built-in or no static domain |
| `FilemoonSx.java` | hoster | — |  | built-in or no static domain |
| `FilerNetFolder.java` | decrypter | — |  | built-in or no static domain |
| `FilesflyCcFolder.java` | decrypter | — |  | built-in or no static domain |
| `FilesterMeFolder.java` | decrypter | — |  | built-in or no static domain |
| `FileSystem.java` | hoster | filesystem |  | built-in or no static domain |
| `FireloadComFolder.java` | decrypter | — |  | built-in or no static domain |
| `FreeViewMoviesCom.java` | hoster | — |  | built-in or no static domain |
| `Ftp.java` | decrypter | ftp |  | built-in or no static domain |
| `Ftp.java` | hoster | ftp |  | built-in or no static domain |
| `GenericAutoContainer.java` | decrypter | genericautocontainer |  | built-in or no static domain |
| `GenericBase64Decrypter.java` | decrypter | rawbase64 |  | built-in or no static domain |
| `GenericF4M.java` | hoster | f4m |  | built-in or no static domain |
| `GenericF4MDecrypter.java` | decrypter | f4m |  | built-in or no static domain |
| `GenericHTTPDirectoryIndexCrawler.java` | decrypter | — |  | built-in or no static domain |
| `GenericImgShotCrawler.java` | decrypter | — |  | built-in or no static domain |
| `GenericNZBDecrypter.java` | decrypter | nzb |  | built-in or no static domain |
| `GenericRAMDecrypter.java` | decrypter | ram |  | built-in or no static domain |
| `GenericUseNet.java` | hoster | — |  | built-in or no static domain |
| `GoogleDriveCrawler.java` | decrypter | — |  | built-in or no static domain |
| `GoogleDriveDirectoryIndexCrawler.java` | decrypter | — |  | built-in or no static domain |
| `Gta5ModsCom.java` | decrypter | — |  | built-in or no static domain |
| `HanimeTvCrawler.java` | decrypter | — |  | built-in or no static domain |
| `HentaiFoundryCom.java` | hoster | — |  | built-in or no static domain |
| `HighWayCore.java` | hoster | — |  | built-in or no static domain |
| `HotpicCcGallery.java` | decrypter | — |  | built-in or no static domain |
| `ImageFap.java` | hoster | — |  | built-in or no static domain |
| `ImageNetzDe.java` | hoster | — |  | built-in or no static domain |
| `ImagepondNetGallery.java` | decrypter | — |  | built-in or no static domain |
| `ImagesHackCom.java` | hoster | — |  | built-in or no static domain |
| `InstaGramCom.java` | hoster | — |  | built-in or no static domain |
| `IwaraTv.java` | hoster | — |  | built-in or no static domain |
| `JamendoComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `JdLog.java` | hoster | jdlog |  | built-in or no static domain |
| `JpgChurchCrawler.java` | decrypter | — |  | built-in or no static domain |
| `JulesjordanCom.java` | hoster | — |  | built-in or no static domain |
| `JumpshareCom.java` | hoster | — |  | built-in or no static domain |
| `K2SApi.java` | hoster | — |  | built-in or no static domain |
| `KamababaCom.java` | hoster | — |  | built-in or no static domain |
| `Keep2ShareCc.java` | hoster | — |  | built-in or no static domain |
| `KemonoParty.java` | hoster | — |  | built-in or no static domain |
| `KernelVideoSharingComV2.java` | hoster | — |  | built-in or no static domain |
| `KhinsiderCom.java` | hoster | — |  | built-in or no static domain |
| `KinoxTo.java` | decrypter | — |  | built-in or no static domain |
| `KoofrNet.java` | hoster | — |  | built-in or no static domain |
| `KsharedComFolder.java` | decrypter | — |  | built-in or no static domain |
| `LeechpubComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `LibGenInfo.java` | hoster | — |  | built-in or no static domain |
| `LinkboxToCrawler.java` | decrypter | — |  | built-in or no static domain |
| `LinkCrawlerDeepHelper.java` | decrypter | linkcrawlerdeephelper |  | built-in or no static domain |
| `LinkCrawlerRetry.java` | hoster | linkcrawlerretry |  | built-in or no static domain |
| `LiteapksCom.java` | hoster | — |  | built-in or no static domain |
| `LiveDriveCom.java` | hoster | — |  | built-in or no static domain |
| `LixstreamComFolder.java` | decrypter | — |  | built-in or no static domain |
| `MajorgeeksCom.java` | hoster | — |  | built-in or no static domain |
| `MediafireCom.java` | hoster | — |  | built-in or no static domain |
| `MegaDpUaFolder.java` | decrypter | — |  | built-in or no static domain |
| `MegaNzFolder.java` | decrypter | — |  | built-in or no static domain |
| `MeoCloudPt.java` | hoster | — |  | built-in or no static domain |
| `MetArtCrawler.java` | decrypter | — |  | built-in or no static domain |
| `MightyScriptAdLinkFly.java` | decrypter | — |  | built-in or no static domain |
| `MissavCom.java` | hoster | — |  | built-in or no static domain |
| `MochaMyFolder.java` | decrypter | — |  | built-in or no static domain |
| `ModelKarteiDeCrawler.java` | decrypter | — |  | built-in or no static domain |
| `ModTheSimsInfoCrawler.java` | decrypter | — |  | built-in or no static domain |
| `MotherLessCom.java` | hoster | — |  | built-in or no static domain |
| `MyPikpakComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `MyzukaClub.java` | hoster | — |  | built-in or no static domain |
| `NitroFlareComFolder.java` | decrypter | — |  | built-in or no static domain |
| `OneFichierComFolder.java` | decrypter | — |  | built-in or no static domain |
| `OneTwoThreePanCom.java` | hoster | — |  | built-in or no static domain |
| `Open3dlabComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `Paste2Org.java` | hoster | — |  | built-in or no static domain |
| `PastebinCom.java` | hoster | — |  | built-in or no static domain |
| `PCloudCom.java` | hoster | — |  | built-in or no static domain |
| `PhotobucketCom.java` | hoster | — |  | built-in or no static domain |
| `PicdropComAlbum.java` | decrypter | — |  | built-in or no static domain |
| `PimpandhostComAlbum.java` | decrypter | — |  | built-in or no static domain |
| `PimpRollHostedTube.java` | hoster | — |  | built-in or no static domain |
| `PinterestComDecrypter.java` | decrypter | — |  | built-in or no static domain |
| `PixeldrainComFolder.java` | decrypter | — |  | built-in or no static domain |
| `PixhostToGallery.java` | decrypter | — |  | built-in or no static domain |
| `PixivNetGallery.java` | decrypter | — |  | built-in or no static domain |
| `PornboxComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `PornEmbedParser.java` | decrypter | — |  | built-in or no static domain |
| `PornozavrNet.java` | hoster | — |  | built-in or no static domain |
| `PornportalComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `PorntrexComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `PostimagesOrgGallery.java` | decrypter | — |  | built-in or no static domain |
| `PrnHstComFldr.java` | decrypter | — |  | built-in or no static domain |
| `QiwiGgFolder.java` | decrypter | — |  | built-in or no static domain |
| `RapideoCore.java` | hoster | — |  | built-in or no static domain |
| `RapidGatorNetFolder.java` | decrypter | — |  | built-in or no static domain |
| `RapidtrafficCore.java` | hoster | — |  | built-in or no static domain |
| `RecordbateComProfile.java` | decrypter | — |  | built-in or no static domain |
| `RecurbateComProfile.java` | decrypter | — |  | built-in or no static domain |
| `RedditComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `RomHustler.java` | hoster | — |  | built-in or no static domain |
| `RootzSoFolder.java` | decrypter | — |  | built-in or no static domain |
| `Rule34VideoPlaylist.java` | decrypter | — |  | built-in or no static domain |
| `SaintToFolder.java` | decrypter | — |  | built-in or no static domain |
| `SendCmFolder.java` | decrypter | — |  | built-in or no static domain |
| `SendgbComFolder.java` | decrypter | — |  | built-in or no static domain |
| `SendNowFolder.java` | decrypter | — |  | built-in or no static domain |
| `ShorteSt.java` | decrypter | — |  | built-in or no static domain |
| `SimFileShareNetFolder.java` | decrypter | — |  | built-in or no static domain |
| `SmutrCom.java` | hoster | — |  | built-in or no static domain |
| `SolidFilesComFolder.java` | decrypter | — |  | built-in or no static domain |
| `SoundclickComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `SpankBangCom.java` | hoster | — |  | built-in or no static domain |
| `SrfCh.java` | hoster | — |  | built-in or no static domain |
| `StileProjectCom.java` | hoster | — |  | built-in or no static domain |
| `StreamrecorderIoCrawler.java` | decrypter | — |  | built-in or no static domain |
| `SwiftuploadsComFolder.java` | decrypter | — |  | built-in or no static domain |
| `SwisstransferCom.java` | hoster | — |  | built-in or no static domain |
| `TeraboxCom.java` | hoster | — |  | built-in or no static domain |
| `TerabytezOrgHelper.java` | decrypter | — |  | built-in or no static domain |
| `TezFilesCom.java` | hoster | — |  | built-in or no static domain |
| `TiktokComCrawler.java` | decrypter | — |  | built-in or no static domain |
| `TransferIt.java` | hoster | — |  | built-in or no static domain |
| `TurboBitNetFolder.java` | decrypter | — |  | built-in or no static domain |
| `TwitterCom.java` | hoster | — |  | built-in or no static domain |
| `UfileIoFolder.java` | decrypter | — |  | built-in or no static domain |
| `UnknownPornScript1.java` | hoster | — |  | built-in or no static domain |
| `Up2imgCom.java` | hoster | — |  | built-in or no static domain |
| `UpdateRequiredHostPlugin.java` | hoster | updaterequired |  | built-in or no static domain |
| `UpfilesIoFolder.java` | decrypter | — |  | built-in or no static domain |
| `UploadgComFolder.java` | decrypter | — |  | built-in or no static domain |
| `UpstoReFolder.java` | decrypter | — |  | built-in or no static domain |
| `VideoFCTwoCore.java` | hoster | — |  | built-in or no static domain |
| `VimmNet.java` | hoster | — |  | built-in or no static domain |
| `VKontakteRuHoster.java` | hoster | — |  | built-in or no static domain |
| `VoeSx.java` | hoster | — |  | built-in or no static domain |
| `VscoCo.java` | hoster | — |  | built-in or no static domain |
| `WCOStream.java` | decrypter | — |  | built-in or no static domain |
| `WebShareCzFolder.java` | decrypter | — |  | built-in or no static domain |
| `WesenditCom.java` | hoster | — |  | built-in or no static domain |
| `WolfstreamTvCrawler.java` | decrypter | — |  | built-in or no static domain |
| `WorldStarHipHopCom.java` | hoster | — |  | built-in or no static domain |
| `WrzutaNetFolder.java` | decrypter | — |  | built-in or no static domain |
| `XChinaCo.java` | hoster | — |  | built-in or no static domain |
| `XvideosCore.java` | hoster | — |  | built-in or no static domain |
| `XxxBunkerCom.java` | hoster | — |  | built-in or no static domain |
| `YoutvDeCrawler.java` | decrypter | — |  | built-in or no static domain |
| `DummyCNL.java` | decrypter | dummycnl.jdownloader.org |  | built-in test host |
| `DummyDirect.java` | decrypter | dummydirect.jdownloader.org |  | built-in test host |
| `LZString.java` | hoster | — |  | utility helper, not a plugin |
| `Tb7AndXt7PlCORE.java` | hoster | — |  | abstract base class |
| `ZeveraCore.java` | hoster | — |  | base class, no static domain |
