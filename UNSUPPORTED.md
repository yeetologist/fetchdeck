# JDownloader plugins FetchDeck does not support yet

Snapshot from 2026-12-01, updated after Wave 12: 2225 rows. The Java plugins are in `svn_trunk/src/jd/plugins/{hoster,decrypter}`, and FetchDeck's are in `rust/plugins/{hosters,decrypters,multihosters,lib}`.

A plugin counts as supported when one of its domains (or its main domain label) appears in a FetchDeck plugin source. Every other Java plugin is listed below, grouped by why it isn't supported. Each row is one Java plugin class, or one census domain of a template family.

## Never triaged (0)

Java plugins with no FetchDeck plugin and no triage entry in `MAP.md`. That covers alive census domains with no MAP mention, alive template-family domains, and plugin classes that never went into any census (subclasses of other base classes, abstract bases, and plugins that work out their domains at runtime).

None left: Wave 12 (`unit-54`..`unit-119` in `MAP.md`) ported or triaged every row.

## Wave 13 candidates (recovered) (233)

Recovered from `census: challenge` false positives (HTTP 200 pages carrying Cloudflare's passive `challenge-platform` beacon), `svn_trunk` API-backed plugins, and prior bot-wall skips that now answer cleanly. Sorted by Tranco rank.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `BoxCom.java` | decrypter | box.com | 630 | from challenge; home: http-200 |
| `BoxCom.java` | hoster | box.com | 630 | from challenge; home: http-200; api: https://api.box.com/2.0/files (http-401) |
| `MediafireComFolder.java` | decrypter | mediafire.com, mfi.re | 748 | from challenge; home: http-200 |
| `CnetCom.java` | hoster | cnet.com | 770 | from skipped (unit-32-standalone-batch-1); home: http-200; was bot-wall skip |
| `PixivNet.java` | hoster | pixiv.net | 1002 | from challenge; home: http-200; api: https://pixiv.net/ajax/novel (http-404) |
| `Rule34Xxx.java` | decrypter | rule34.xxx | 1177 | from challenge; home: challenge; api: https://api.rule34.xxx/index.php (http-200) |
| `FuraffinityNet.java` | hoster | furaffinity.net | 1208 | from challenge; home: http-200 |
| `FuraffinityNetCrawler.java` | decrypter | furaffinity.net | 1208 | from challenge; home: http-200 |
| `UpskirtTv.java` | hoster | upskirt.tv | 1497 | from skipped (unit-54-recheck-batch-1); home: http-200; api: https://api.upskirt.tv/hls (http-405) |
| `F95zoneTo.java` | hoster | f95zone.to | 2135 | from challenge; home: http-200 |
| `OrfAt.java` | decrypter | orf.at | 3375 | from skipped (unit-33-standalone-batch-2); home: http-200; api: https://api-tvthek.orf.at/api/v4.3/public (http-404) |
| `FivehundretPxCom.java` | hoster | 500px.com | 4178 | from skipped (unit-33-standalone-batch-2); home: http-200; api: https://api.500px.com (http-200) |
| `FivehundretPxComCrawler.java` | decrypter | 500px.com | 4178 | from skipped (unit-33-standalone-batch-2); home: http-200; api: https://api.500px.com/v1/users (http-200) |
| `GameBananaCom.java` | decrypter | gamebanana.com | 5191 | from challenge; home: http-200; api: https://gamebanana.com/api (http-200) |
| `LiveStreamCom.java` | decrypter | livestream.com | 5389 | from challenge; home: http-200 |
| `LiveStreamCom.java` | hoster | livestream.com | 5389 | from challenge; home: http-200 |
| `MangadexOrg.java` | decrypter | mangadex.org, mangadex.cc | 5807 | from skipped (unit-34-standalone-batch-3); home: http-200; api: https://api.mangadex.org (http-200, ua: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36) |
| `LiteroticaCom.java` | hoster | literotica.com | 5929 | from skipped (unit-34-standalone-batch-3); home: http-200; api: https://literotica.com/api/3/stories (http-405) |
| `VidyardCom.java` | hoster | vidyard.com | 7455 | from challenge; home: http-200 |
| `TopkySk.java` | decrypter | topky.sk, zoznam.sk | 7824 | from challenge; home: http-200 |
| `EliteBabesCom.java` | decrypter | elitebabes.com | 7858 | from challenge; home: http-200 |
| `FilesFm.java` | hoster | files.fm | 11507 | from challenge; home: http-200 |
| `FilesFmFolder.java` | decrypter | files.fm | 11507 | from challenge; home: http-200 |
| `HogTv.java` | hoster | hog.tv, hog.mobi | 18786 | from challenge; home: http-200 |
| `WallhavenCc.java` | hoster | wallhaven.cc, whvn.cc | 20702 | from challenge; home: http-200 |
| `GirlswithmuscleCom.java` | decrypter | girlswithmuscle.com | 21169 | from skipped (unit-36-standalone-batch-5); home: http-200; was bot-wall skip |
| `PicdropCom.java` | hoster | picdrop.com | 24333 | from challenge; home: http-200 |
| `JoyReactor.java` | decrypter | reactor.cc, joyreactor.cc, joyreactor.com | 26386 | from skipped (unit-36-standalone-batch-5); home: http-200; was bot-wall skip |
| `ModTheSimsInfo.java` | hoster | modthesims.info, modthesims.com, modthesims2.info (+1) | 35396 | from challenge; home: http-200 |
| `VidaraTo.java` | hoster | vidara.to, vidara.so, vidaraa.cc (+2) | 36278 | from skipped (unit-38-standalone-batch-7); home: http-200; api: https://vidara.to/api/stream (http-405) |
| `PastedCo.java` | decrypter | controlc.com, tinypaste.com, tny.cz (+2) | 40260 | from challenge; home: http-200 |
| `JpgChurch.java` | hoster | goonbox.cr, jpg6.su, jpg7.cr (+10) | 40261 | from challenge; home: http-200; api: https://goonbox.cr/api/images (http-401) |
| `SextvxCom.java` | hoster | sextvx.com | 41020 | from challenge; home: http-200 |
| `TurboimagehostCom.java` | decrypter | turboimagehost.com, turboimagehost.net, turboimg.net | 45541 | from challenge; home: http-200 |
| `GetComicsInfo.java` | decrypter | getcomics.org, getcomics.info | 54773 | from challenge; home: http-200 |
| `JizzbunkerCom.java` | hoster | jizzbunker.com | 55064 | from challenge; home: http-200 |
| `DirtyshipCom.java` | hoster | dirtyship.com | 62697 | from challenge; home: http-200 |
| `SexhdPics.java` | decrypter | sexhd.pics | 65034 | from challenge; home: http-200 |
| `HdPorn92Com.java` | decrypter | hdporn92.com | 66656 | from challenge; home: http-200 |
| `PornComixInfoPornIlikecomixCom.java` | decrypter | ilikecomix.com | 70039 | from challenge; home: http-200 |
| `PorncomixinfoNet.java` | decrypter | gedecomix.com, porncomixinfo.com, porncomixinfo.net (+1) | 70158 | from challenge; home: http-200 |
| `AndroidFileHostCom.java` | hoster | androidfilehost.com | 73624 | from challenge; home: http-200 |
| `FreetpOrg.java` | hoster | freetp.org | 76175 | from challenge; home: http-200 |
| `VexfileCom.java` | hoster | vexfile.com | 80567 | from challenge; home: http-200 |
| `ModsTo.java` | hoster | mods.to | 81728 | from challenge; home: http-200 |
| `UfileIo.java` | hoster | ufile.io, uploadfiles.io | 82179 | from challenge; home: http-200 |
| `SubsourceNet.java` | hoster | subsource.net | 86289 | from challenge; home: http-200 |
| `SubsourceNetCrawler.java` | decrypter | subsource.net | 86289 | from challenge; home: http-200 |
| `MetArtCom.java` | hoster | metartnetwork.com | 94812 | from skipped (unit-58-adult-batch-1); home: http-200; api: https://metartnetwork.com/api/user-data (http-200) |
| `MetArtCom.java` | hoster | metart.com | 110676 | from skipped (unit-58-adult-batch-1); home: http-200; api: https://metart.com/api/user-data (http-200) |
| `ExtMatrixCom.java` | hoster | extmatrix.com | 114147 | from skipped (unit-42-standalone-batch-11); home: http-200; api: https://extmatrix.com/v2/terms (http-200) |
| `PutIO.java` | hoster | put.io | 121537 | from skipped (unit-15-remote-server); home: http-200; api: https://api.put.io/v2 (http-404) |
| `BestcamTv.java` | hoster | bestcam.tv | 121560 | from challenge; home: http-200 |
| `RecordbateCom.java` | hoster | recordbate.com | 126058 | from challenge; home: http-200 |
| `RmzCr.java` | decrypter | rapidmoviez.me, rapidmoviez.com, rapidmoviez.cr (+7) | 127266 | from challenge; home: http-200 |
| `IcedriveNet.java` | hoster | icedrive.net | 135323 | from challenge; home: http-200 |
| `IcedriveNetFolder.java` | decrypter | icedrive.net | 135323 | from challenge; home: http-200; api: https://icedrive.net/API/Internal/V1 (http-403) |
| `SaveTv.java` | hoster | save.tv | 138372 | from skipped (unit-14-phase1-closeout); home: http-200; api: https://api.save.tv/v3 (http-200, ua: JDownloader) |
| `WunschgutscheinCouponCrawler.java` | decrypter | wunschgutschein.de | 142126 | from skipped (unit-43-standalone-batch-12); home: http-200; api: https://app.wunschgutschein.de/api/v2 (http-200) |
| `StreamcashTo.java` | hoster | streamcash.to | 143436 | from challenge; home: http-200 |
| `OnlineTvRecorderCom.java` | hoster | onlinetvrecorder.com | 150144 | from skipped (unit-44-standalone-batch-13); home: http-200; api: https://www.onlinetvrecorder.com/v2 (http-200) |
| `FreeDiscPl.java` | hoster | freedisc.pl | 173486 | from skipped (unit-44-standalone-batch-13); home: http-200; was bot-wall skip |
| `FreeDiscPlFolder.java` | decrypter | freedisc.pl | 173486 | from skipped (unit-44-standalone-batch-13); home: http-200; was bot-wall skip |
| `PsaWf.java` | decrypter | psa.wf | 173861 | from challenge; home: http-200 |
| `ScnlogEu.java` | decrypter | scnlog.me, scnlog.eu, scnlog.life | 177027 | from challenge; home: http-200 |
| `NfScRlCm.java` | decrypter | scene-rls.com, scene-rls.net | 180109 | from challenge; home: http-200 |
| `LiveMixTapesCom.java` | hoster | livemixtapes.com | 195215 | from skipped (unit-44-standalone-batch-13); home: http-200; api: https://api.livemixtapes.com/v3/mixtapes (http-200, ua: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.61 Safari/537.36) |
| `KrakenfilesCom.java` | hoster | krakenfiles.com | 200470 | from challenge; home: http-200 |
| `KrakenfilesComFolder.java` | decrypter | krakenfiles.com | 200470 | from challenge; home: http-200 |
| `MetArtCom.java` | hoster | sexart.com | 205904 | from skipped (unit-62-adult-batch-3); home: http-200; api: https://sexart.com/api/user-data (http-200) |
| `GenericBase64Decrypter.java` | decrypter | hovatek.com | 206932 | from challenge; home: http-200 |
| `FirestreamTo.java` | hoster | firestream.to | 223492 | from skipped (unit-44-standalone-batch-13); home: http-200; api: https://firestream.to/api/videos (http-401) |
| `SexyAndFunnyCom.java` | hoster | sexyandfunny.com | 233636 | from challenge; home: http-200 |
| `MetArtCom.java` | hoster | alsscan.com | 268223 | from skipped (unit-119-wave12-records); home: http-200; api: https://alsscan.com/api/user-data (http-200) |
| `Puls4Com.java` | hoster | puls4.com | 289425 | from skipped (unit-45-standalone-batch-14); home: http-200; api: https://puls4.com/api/json-fe/page (http-200) |
| `IvPasteCom.java` | decrypter | ivpaste.com | 294401 | from challenge; home: http-200 |
| `Porn3dxComCrawler.java` | decrypter | porn3dx.com | 303744 | from challenge; home: http-200 |
| `MetArtCom.java` | hoster | metartx.com | 329713 | from skipped (unit-119-wave12-records); home: http-200; api: https://metartx.com/api/user-data (http-200) |
| `ChipDe.java` | hoster | chip.eu, chip.asia | 351815 | from skipped (unit-33-standalone-batch-2); home: http-200; was bot-wall skip |
| `MetArtCom.java` | hoster | vivthomas.com | 359051 | from skipped (unit-119-wave12-records); home: http-200; api: https://vivthomas.com/api/user-data (http-200) |
| `UpstoRe.java` | hoster | upstore.net, upsto.re | 363302 | from challenge; home: http-200 |
| `Lhtranslation.java` | decrypter | lhtranslation.net | 363654 | from challenge; home: http-200 |
| `BoysfoodCom.java` | hoster | boysfood.com | 381007 | from challenge; home: http-200 |
| `MakinaManiaCom.java` | hoster | makinamania.net | 381261 | from challenge; home: http-200 |
| `ZbigzCom.java` | hoster | zbigz.com | 386155 | from skipped (unit-45-standalone-batch-14); home: http-200; api: https://api.zbigz.com/v1 (http-404) |
| `HqMatureTubeCom.java` | decrypter | hqmaturetube.com | 400579 | from skipped (unit-67-adult-batch-5); home: http-200; was bot-wall skip |
| `RappersIn.java` | decrypter | rappers.in | 406769 | from challenge; home: http-200 |
| `StreamMdh.java` | decrypter | stream-mdh.co | 410516 | from challenge; home: http-200 |
| `CnnT.java` | decrypter | canna-power.to, canna.to | 424508 | from challenge; home: http-200 |
| `Fast2shareCom.java` | hoster | fast2share.com, f2s.im | 433101 | from challenge; home: http-200; api: https://api.fast2share.com/v1 (http-404) |
| `WebmshareCom.java` | hoster | webmshare.com | 440588 | from challenge; home: http-200 |
| `HotpornfileOrg.java` | decrypter | hotpornfile.org | 442720 | from challenge; home: http-200 |
| `MetArtCom.java` | hoster | thelifeerotic.com | 462664 | from skipped (unit-119-wave12-records); home: http-200; api: https://thelifeerotic.com/api/user-data (http-200) |
| `MetArtCom.java` | hoster | errotica-archives.com | 519554 | from skipped (unit-119-wave12-records); home: http-200; api: https://errotica-archives.com/api/user-data (http-200) |
| `DataHu.java` | hoster | data.hu | 522299 | from skipped; home: http-200; api: https://data.hu/api (http-200, ua: JDownloader) |
| `MetArtCom.java` | hoster | eroticbeauty.com | 529958 | from skipped (unit-119-wave12-records); home: http-200; api: https://eroticbeauty.com/api/user-data (http-200) |
| `MetArtCom.java` | hoster | stunning18.com | 546821 | from skipped (unit-119-wave12-records); home: http-200; api: https://stunning18.com/api/user-data (http-200) |
| `MetArtCom.java` | hoster | eternaldesire.com | 582910 | from skipped (unit-119-wave12-records); home: http-200; api: https://eternaldesire.com/api/user-data (http-200) |
| `MetArtCom.java` | hoster | straplez.com | 586541 | from skipped (unit-119-wave12-records); home: http-200; api: https://straplez.com/api/user-data (http-200) |
| `BcVc.java` | decrypter | bc.vc, bcvc.live, bcvc.ink (+4) | 589018 | from challenge; home: http-200 |
| `GirlsReleasedCom.java` | decrypter | girlsreleased.com | 661449 | from challenge; home: http-200; api: https://www.girlsreleased.com/api/0.3 (http-404) |
| `MetArtCom.java` | hoster | rylskyart.com | 671977 | from skipped (unit-119-wave12-records); home: http-200; api: https://rylskyart.com/api/user-data (http-200) |
| `BesargajiCom.java` | decrypter | ponselharian.com, besargaji.com, bahasteknologi.com | 698976 | from challenge; home: http-200 |
| `FcLc.java` | decrypter | fc.lc, fcc.lc, short.fc-lc.com (+3) | 720310 | from challenge; home: http-200 |
| `MetArtCom.java` | hoster | domai.com | 728171 | from skipped (unit-119-wave12-records); home: http-200; api: https://domai.com/api/user-data (http-200) |
| `PlayhydraxCom.java` | hoster | playhydrax.com, abyss.to, abysscdn.com | 736284 | from challenge; home: http-200 |
| `DncHllArCom.java` | decrypter | dancehallarena.com | 913834 | from challenge; home: http-200 |
| `AbdlSt.java` | decrypter | abdl.st |  | from challenge; home: http-200; api: https://abdl.st/api/verify-turnstile (http-405) |
| `AnonymfileCom.java` | hoster | anonfilesnew.com |  | from challenge; home: http-200 |
| `ApkadminCom.java` | hoster | apkadmin.com |  | from challenge; home: http-200 |
| `AppFrameIo.java` | decrypter | app.frame.io |  | from skipped; home: http-200; api: https://api.frame.io/v2/review_links (http-404) |
| `AudioMackComHoster.java` | hoster | audiomack.com |  | from skipped (unit-61-never-batch-2); home: http-200; api: https://api.audiomack.com (http-200) |
| `BaixarPremiumNet.java` | hoster | baixarpremium.net |  | from skipped (unit-48-standalone-batch-17); home: http-200; api: https://baixarpremium.net/api/index.php (http-200) |
| `BaixarPremiumNetComprarpremiumCom.java` | hoster | comprarpremium.com |  | from challenge; home: http-200 |
| `BeatexsCom.java` | hoster | beatexs.com |  | from challenge; home: http-200 |
| `BestfileIo.java` | hoster | bestfile.io |  | from challenge; home: http-200 |
| `BigfileCc.java` | decrypter | bigfile.cc |  | from skipped (unit-59-recheck-batch-4); home: http-200; was bot-wall skip |
| `BigwarpIo.java` | hoster | bigwarp.pro, bigwarp.io, bigwarp.art (+1) |  | from challenge; home: http-200 |
| `CboxeraCom.java` | hoster | cboxera.com |  | from skipped (mh-02-batch-2); home: http-200; api: https://api.cboxera.com (http-404, ua: JDownloader) |
| `ChThnhInfo.java` | hoster | chauthanh.info |  | from skipped (unit-48-standalone-batch-17); home: http-200; was bot-wall skip |
| `ChThnhInfoCrawler.java` | decrypter | chauthanh.info |  | from skipped (unit-48-standalone-batch-17); home: http-200; was bot-wall skip |
| `CloubixCom.java` | hoster | cloubix.com |  | from challenge; home: http-200 |
| `CloudMailRu.java` | hoster | cloud.mail.ru |  | from skipped (unit-48-standalone-batch-17); home: http-200; api: https://cloud.mail.ru/api/v2 (http-200) |
| `ContasturboCom.java` | hoster | contasturbo.com |  | from skipped (mh-02-batch-2); home: http-200; api: https://contasturbo.com/api/ext/linkRequest (http-200) |
| `DailyleechCom.java` | hoster | dailyleech.com |  | from skipped (mh-03-batch-3); home: http-200; api: https://dailyleech.com/v2/jdownloader (http-200) |
| `DailyuploadsNet.java` | hoster | dailyuploads.net, dailyuploads.cc, dailyuploads.im (+2) |  | from challenge; home: http-200 |
| `DaofileCom.java` | hoster | daofile.com, dsht.link |  | from challenge; home: http-200 |
| `DatanodesTo.java` | hoster | datanodes.to |  | from challenge; home: http-200 |
| `DbreeOrg.java` | hoster | dbree.org, dbree.me |  | from challenge; home: http-200 |
| `DoubleJNetAu.java` | hoster | doublej.net.au |  | from skipped (unit-49-standalone-batch-18); home: http-200; api: https://program.abcradio.net.au/api/v1/programitems (http-200, ua: Opera/9.80 (Windows NT 6.1; Win64; x64) Presto/2.12.388 Version/12.17) |
| `DuploadNet.java` | hoster | dupload.net, dupload.org, dupload.com |  | from challenge; home: http-200 |
| `EasyuploadUs.java` | hoster | easyupload.us |  | from challenge; home: http-200 |
| `FbjavNet.java` | decrypter | fbjav.net |  | from skipped (unit-81-adult-batch-8); home: http-200; was bot-wall skip |
| `FileaxaCom.java` | hoster | fileaxa.com |  | from challenge; home: http-200 |
| `FileBitPl.java` | hoster | filebit.pl |  | from skipped (mh-04-batch-4); home: http-200; api: https://filebit.pl/api/index.php (http-200, ua: JDownloader) |
| `FlyfileApp.java` | hoster | flyfile.app |  | from challenge; home: http-200; api: https://api.flyfile.app/api (http-404) |
| `FourShareVn.java` | hoster | 4share.vn |  | from skipped (unit-47-standalone-batch-16); home: http-200; api: https://api.4share.vn/api/v1 (http-200) |
| `FreediscussionsCom.java` | hoster | freediscussions.com |  | from skipped (unit-79-never-batch-9); home: http-200; api: https://janus.freediscussions.com/graphql (http-400) |
| `FreedlInk.java` | hoster | freedl.ink, frdl.to, frdl.io (+2) |  | from challenge; home: http-200 |
| `GrooveSharingCom.java` | hoster | groovesharing.com, groovestreams.com, 01files.me |  | from challenge; home: http-200 |
| `HdVkCom.java` | hoster | hd-vk.com |  | from challenge; home: http-200 |
| `HerouploadCom.java` | hoster | heroupload.com, heroupload.us |  | from challenge; home: http-200 |
| `HexloadCom.java` | hoster | hexload.com, hexupload.net, hexupload.com |  | from challenge; home: http-200 |
| `HighpornNet.java` | decrypter | tanix.net |  | from challenge; home: http-200 |
| `HighWayMe2.java` | hoster | high-way.me |  | from skipped (unit-82-never-batch-10); home: http-200; api: https://high-way.me/apiV2.php (http-200) |
| `HxfileCo.java` | hoster | hxfile.co |  | from challenge; home: http-200 |
| `IcerBoxCom.java` | decrypter | icerbox.com |  | from skipped (unit-50-standalone-batch-19); home: http-200; api: https://icerbox.com/api/v1/folder (http-422) |
| `IcerBoxCom.java` | hoster | icerbox.com |  | from skipped (unit-50-standalone-batch-19); home: http-200; api: https://icerbox.com/api/v1 (http-404) |
| `IceyfileCom.java` | hoster | iceyfile.com, iceyfile.net |  | from challenge; home: http-200 |
| `ImcontentMe.java` | decrypter | player.imcontent.me |  | from skipped (unit-84-adult-batch-9); home: http-200; api: https://player.imcontent.me/v2/getVideo (http-200) |
| `ImdbComCrawler.java` | decrypter | imdb.com |  | from skipped (unit-85-never-batch-11); home: http-202; was bot-wall skip |
| `ImgcubbyCom.java` | hoster | imgcubby.com |  | from challenge; home: http-200 |
| `IronfilesNet.java` | hoster | ironfiles.net |  | from skipped (unit-50-standalone-batch-19); home: http-200; api: https://ironfiles.net/api (http-200) |
| `JiouploadXyz.java` | hoster | jioupload.com, jioupload.xyz, zoroly.lol (+2) |  | from challenge; home: http-200 |
| `JoinPeerTubeOrg.java` | hoster | joinpeertube.org |  | from skipped (unit-85-never-batch-11); home: http-200; api: https://instances.joinpeertube.org/api/v1/instances (http-200) |
| `Keep2ShareCcDecrypter.java` | decrypter | k2s.cc, keep2share.cc, k2share.cc (+6) |  | from skipped (unit-90-never-batch-12); home: http-200; api: https://api.k2s.cc/v1/files (http-401) |
| `KeepshieldOrg.java` | decrypter | keepshield.org |  | from challenge; home: http-200 |
| `KenfilesCom.java` | hoster | kenfiles.com, kfs.space |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | faapy.com |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | fapbox.com |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | freepornvideos.xxx |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | katestube.com |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | nakedtube.com |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | x-video.tube |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xgroovy.com |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xmegadrive.com |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xozilla.com, xozilla.xxx |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xxbrits.com |  | from challenge; home: http-200 |
| `KernelVideoSharingComV2HostsDefault2.java` | hoster | alotporn.com |  | from challenge; home: http-200 |
| `LeechallIo.java` | hoster | leechall.io |  | from skipped (mh-04-batch-4); home: http-200; api: https://leechall.io/api (http-200) |
| `MaisUolComBr.java` | hoster | mais.uol.com.br |  | from skipped (unit-50-standalone-batch-19); home: http-200; api: https://api.mais.uol.com.br/api (http-200) |
| `Mega4upCom.java` | hoster | mega4upload.net, mega4upload.com, mega4up.org (+1) |  | from challenge; home: http-200 |
| `MegadbNet.java` | hoster | megadb.net |  | from challenge; home: http-200 |
| `MetArtCom.java` | hoster | goddessnudes.com |  | from skipped (unit-119-wave12-records); home: http-200; api: https://goddessnudes.com/api/user-data (http-200) |
| `MetArtCom.java` | hoster | lovehairy.com |  | from skipped (unit-119-wave12-records); home: http-200; api: https://lovehairy.com/api/user-data (http-200) |
| `MiravdCom.java` | hoster | miravd.com, miravid.club |  | from challenge; home: http-200 |
| `MiravidClub.java` | hoster | miravid.club |  | from challenge; home: http-200 |
| `MwdyCc.java` | hoster | mwdy.cc, mwdy.org |  | from challenge; home: http-200 |
| `MylinkLi.java` | decrypter | mylink.vc, mylink.li, mylink.how (+2) |  | from challenge; home: http-200 |
| `NippyShareCom.java` | hoster | nippyfile.com |  | from challenge; home: http-200 |
| `OboomIo.java` | hoster | oboom.io |  | from skipped (unit-51-standalone-batch-20); home: http-200; api: https://oboom.io/api/2.0 (http-404) |
| `OffCloudCom.java` | hoster | offcloud.com |  | from skipped (unit-51-standalone-batch-20); home: http-200; api: https://offcloud.com/api (http-401, ua: JDownloader) |
| `OkprimeSite.java` | hoster | okprime.site |  | from challenge; home: http-200 |
| `PanBaiduCom.java` | hoster | pan.baidu.com |  | from skipped (unit-51-standalone-batch-20); home: http-200; api: https://pan.baidu.com/api/getcaptcha (http-200) |
| `PervclipsCom.java` | hoster | pervclips.com |  | from challenge; home: http-200 |
| `PietsmietDe.java` | decrypter | pietsmiet.de |  | from challenge; home: http-200; api: https://www.pietsmiet.de/api/v1/videos (http-404) |
| `PixivNetSketch.java` | decrypter | sketch.pixiv.net |  | from challenge; home: http-200; api: https://sketch.pixiv.net/api/walls (http-200) |
| `PluginForCaptchaSolverAntiCaptchaCom.java` | hoster | anti-captcha.com |  | from skipped (unit-102-never-batch-16); home: http-200; api: https://api.anti-captcha.com (http-405) |
| `PluginForCaptchaSolverCaptchasIo.java` | hoster | captchas.io |  | from skipped (unit-102-never-batch-16); home: http-200; api: https://api.captchas.io (http-200) |
| `PluginForCaptchaSolverTwoCaptcha.java` | hoster | 2captcha.com |  | from skipped (unit-103-never-batch-17); home: http-200; api: https://api.2captcha.com (http-200) |
| `PonyFm.java` | decrypter | pony.fm |  | from challenge; home: http-200; api: https://pony.fm/api/web/tracks (http-200) |
| `Porn00Org.java` | hoster | porn00.org |  | from challenge; home: http-200 |
| `PornalinCom.java` | hoster | pornalin.com |  | from challenge; home: http-200 |
| `PornktuBe.java` | hoster | pornktube.com, pornktube.club, pornktube.tv (+2) |  | from challenge; home: http-200 |
| `PreFilesCom.java` | hoster | prefiles.com |  | from skipped (unit-104-never-batch-18); home: http-200; was bot-wall skip |
| `RarlinkCom.java` | hoster | rarlink.com |  | from challenge; home: http-200 |
| `ReactorCC.java` | decrypter | reactor.cc, joyreactor.cc |  | from skipped (unit-105-never-batch-19); home: http-200; was bot-wall skip |
| `ReadAllComics.java` | decrypter | readallcomics.com |  | from challenge; home: http-200 |
| `SexCom.java` | decrypter | sex.com |  | from skipped (unit-107-never-batch-21); home: http-200; was bot-wall skip |
| `SexComCrawler.java` | decrypter | sex.com |  | from skipped (unit-107-never-batch-21); home: http-200; api: https://shorts.sex.com/api/media/getMedia (http-422) |
| `Sextube6Com.java` | hoster | sextube-6.com |  | from challenge; home: http-200 |
| `ShareplaceOrg.java` | hoster | shareplace.org, shareplace.com |  | from challenge; home: http-200 |
| `SharingWtf.java` | hoster | sharing.wtf, dirrtyshar.es, filesharing.io |  | from challenge; home: http-200 |
| `SimplyDebridCom.java` | hoster | simply-debrid.com |  | from skipped (unit-51-standalone-batch-20); home: http-200; api: https://simply-debrid.com/api (http-404, ua: Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:26.0) Gecko/20100101 Firefox/26.0) |
| `SimplyPremiumCom2.java` | hoster | simply-premium.com |  | from skipped (unit-107-never-batch-21); home: http-200; api: https://simply-premium.com/apiV2.php (http-200) |
| `StreamrubyCom.java` | hoster | streamruby.com |  | from challenge; home: http-200 |
| `SwiftloadIo.java` | hoster | swiftload.io |  | from skipped (unit-109-never-batch-23); home: http-200; was bot-wall skip |
| `TengbVn.java` | hoster | 10gb.vn, uploading.vn, files.pw |  | from challenge; home: http-200 |
| `ThefileslockerCom.java` | hoster | thefileslocker.com |  | from challenge; home: http-200 |
| `TubePerverzijaCom.java` | decrypter | tube.perverzija.com |  | from challenge; home: http-200 |
| `TurbovidMe.java` | hoster | turbovid.me |  | from challenge; home: http-200 |
| `TwojplikPl.java` | hoster | twojplik.to, twojplik.pl, plik.to |  | from skipped (unit-52-standalone-batch-21); home: http-200; was bot-wall skip |
| `UbiqfileCom.java` | hoster | ubiqfile.com |  | from challenge; home: http-200 |
| `UnknownPornScript2.java` | hoster | chickswithdicks.video |  | from challenge; home: http-200 |
| `UnknownPornScript2.java` | hoster | tubechica.com |  | from challenge; home: http-200 |
| `Up4everCom.java` | hoster | upload-4ever.com, up-4ever.org, up-4ever.com (+2) |  | from challenge; home: http-200 |
| `Up4streamCom.java` | hoster | up4stream.com, ups2up.fun |  | from skipped (unit-111-never-batch-25); home: http-200; was bot-wall skip |
| `UploadcafeCom.java` | hoster | uploadcafe.com |  | from challenge; home: http-200 |
| `UploaderJp.java` | hoster | uploader.jp |  | from skipped (unit-96-adult-batch-13); home: http-200; was bot-wall skip |
| `UploaderJpFolder.java` | decrypter | uploader.jp |  | from skipped (unit-96-adult-batch-13); home: http-200; was bot-wall skip |
| `UploadgCom.java` | hoster | uploadg.com |  | from challenge; home: http-200 |
| `UploadrarCom.java` | hoster | uploadrar.com, uploadrar.net, cloud.getpczone.com |  | from challenge; home: http-200 |
| `UploadyIo.java` | hoster | uploady.io, uploadydl.com, uploady.to |  | from challenge; home: http-200 |
| `VideofloppyCom.java` | decrypter | videofloppy.com |  | from challenge; home: http-200 |
| `VineCo.java` | hoster | vine.co |  | from skipped (unit-115-never-batch-29); home: http-200; was bot-wall skip |
| `VinovoTo.java` | hoster | vinovo.to, vinovo.si |  | from challenge; home: http-200 |
| `ViprIm.java` | hoster | vipr.im |  | from challenge; home: http-200 |
| `WebcamsbabeCom.java` | hoster | sexcams-24.com, webcamsbabe.com |  | from challenge; home: http-200 |
| `WickedsickTv.java` | hoster | wickedsick.tv |  | from challenge; home: http-200 |
| `WunschgutscheinCouponCrawler.java` | decrypter | wunschgutschein.at |  | from skipped (unit-43-standalone-batch-12); home: http-200; api: https://app.wunschgutschein.at/api/v2 (http-404) |
| `XeroticaCom.java` | hoster | xerotica.com |  | from challenge; home: http-200 |
| `XxxTube.java` | hoster | x-x-x.tube |  | from challenge; home: http-200 |
| `ZerofsLink.java` | hoster | zerofs.link |  | from challenge; home: http-200 |

## Skipped, with a reason (881)

Triaged and skipped. The reason is in the named `MAP.md` row (changed beyond the reference, discontinued, bot wall, account-only, DRM, multihoster contract gaps, …).

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `AmazonCloud.java` | hoster | amazon.com | 27 | see MAP.md `unit-32-standalone-batch-1` |
| `AmazonCloudDecrypter.java` | decrypter | amazon.com | 27 | see MAP.md `unit-32-standalone-batch-1` |
| `GoogleDriveDirectoryIndex.java` | hoster | workers.dev, workers.cloudflare.com | 91 | see MAP.md `unit-32-standalone-batch-1` |
| `OracleCom.java` | hoster | oracle.com | 221 | see MAP.md `unit-01-container-crypto` |
| `OracleComCrawler.java` | decrypter | oracle.com | 221 | see MAP.md `unit-01-container-crypto` |
| `Etsy.java` | decrypter | etsy.com | 341 | see MAP.md `unit-32-standalone-batch-1` |
| `ScribdCom.java` | hoster | scribd.com | 505 | see MAP.md `unit-32-standalone-batch-1` |
| `ScribdComCrawler.java` | decrypter | scribd.com | 505 | see MAP.md `unit-32-standalone-batch-1` |
| `DeviantArtCom.java` | hoster | deviantart.com | 579 | see MAP.md `unit-32-standalone-batch-1` |
| `DeviantArtComCrawler.java` | decrypter | deviantart.com | 579 | see MAP.md `unit-32-standalone-batch-1` |
| `PbsOrg.java` | hoster | pbs.org | 934 | see MAP.md `unit-32-standalone-batch-1` |
| `HitomiLa.java` | decrypter | hitomi.la | 1455 | see MAP.md `unit-32-standalone-batch-1` |
| `ShutterStockCom.java` | hoster | shutterstock.com | 1930 | see MAP.md `unit-33-standalone-batch-2` |
| `IgnCom.java` | decrypter | ign.com | 2080 | see MAP.md `unit-33-standalone-batch-2` |
| `MathworksCom.java` | hoster | mathworks.com | 2975 | see MAP.md `unit-33-standalone-batch-2` |
| `Ardmediathek.java` | decrypter | wdr.de | 3343 | see MAP.md `unit-33-standalone-batch-2` |
| `ARDMediathek.java` | hoster | wdr.de | 3343 | see MAP.md `unit-33-standalone-batch-2` |
| `ORFMediathek.java` | hoster | orf.at | 3375 | see MAP.md `unit-33-standalone-batch-2` |
| `SternDe.java` | hoster | stern.de | 3832 | see MAP.md `unit-33-standalone-batch-2` |
| `ArdmediathekEmbed.java` | decrypter | swrfernsehen.de, swr.de | 4097 | see MAP.md `unit-33-standalone-batch-2` |
| `FourSharedCom.java` | hoster | 4shared.com | 4192 | see MAP.md `unit-33-standalone-batch-2` |
| `FourSharedComFolder.java` | decrypter | 4shared.com | 4192 | see MAP.md `unit-33-standalone-batch-2` |
| `TeraboxComFolder.java` | decrypter | terabox.com, teraearn.com, 1024tera.com (+8) | 4507 | see MAP.md `unit-33-standalone-batch-2` |
| `PscpTv.java` | hoster | pscp.tv | 6730 | see MAP.md `unit-34-standalone-batch-3` |
| `Ardmediathek.java` | decrypter | sportschau.de | 6760 | see MAP.md `unit-34-standalone-batch-3` |
| `ARDMediathek.java` | hoster | sportschau.de | 6760 | see MAP.md `unit-34-standalone-batch-3` |
| `MyPikpakCom.java` | hoster | mypikpak.com, mypikpak.net, pickpackapp.com | 7208 | see MAP.md `unit-34-standalone-batch-3` |
| `HanimeTv.java` | hoster | hanime.tv | 7594 | see MAP.md `unit-34-standalone-batch-3` |
| `Mangafox.java` | decrypter | fanfox.net | 7855 | see MAP.md `unit-34-standalone-batch-3` |
| `Mangafox.java` | hoster | fanfox.net, mangahome.com | 7855 | see MAP.md `unit-34-standalone-batch-3` |
| `SerienStreamTo.java` | decrypter | aniworld.to, aniworld.info | 8422 | see MAP.md `unit-34-standalone-batch-3` |
| `Offline.java` | hoster | serveporn.com, seansporno.com, einfachporno.com (+19) | 10125 | see MAP.md `unit-34-standalone-batch-3` |
| `Offline.java` | hoster | vine.co | 10972 | see MAP.md `unit-35-standalone-batch-4` |
| `VineCoDecrypter.java` | decrypter | vine.co | 10972 | see MAP.md `unit-35-standalone-batch-4` |
| `ComicWalkerCom.java` | decrypter | comic-walker.com | 11329 | see MAP.md `unit-35-standalone-batch-4` |
| `AlphatvGr.java` | decrypter | alphatv.gr | 11995 | see MAP.md `unit-35-standalone-batch-4` |
| `AlphatvGr.java` | hoster | alphatv.gr | 11995 | see MAP.md `unit-35-standalone-batch-4` |
| `ChoMikujPl.java` | hoster | chomikuj.pl | 13401 | see MAP.md `unit-35-standalone-batch-4` |
| `ChoMikujPlFolder.java` | decrypter | chomikuj.pl | 13401 | see MAP.md `unit-35-standalone-batch-4` |
| `ArdMediathekRedirector.java` | decrypter | ard.de | 14956 | see MAP.md `unit-35-standalone-batch-4` |
| `RtlBe.java` | decrypter | rtl.be | 15016 | see MAP.md `unit-35-standalone-batch-4` |
| `Ardmediathek.java` | decrypter | daserste.de | 18547 | see MAP.md `unit-35-standalone-batch-4` |
| `ARDMediathek.java` | hoster | daserste.de | 18547 | see MAP.md `unit-35-standalone-batch-4` |
| `StreamrecorderIo.java` | hoster | streamrecorder.io | 19517 | see MAP.md `unit-36-standalone-batch-5` |
| `AkiHCom.java` | hoster | aki-h.com | 21403 | see MAP.md `unit-36-standalone-batch-5` |
| `CutyIo.java` | decrypter | cuttty.com, cuty.io, cutty.app (+2) | 22318 | see MAP.md `unit-36-standalone-batch-5` |
| `Offline.java` | hoster | rarbg.to, rarbg.com, rarbgproxied.org (+15) | 22335 | see MAP.md `unit-36-standalone-batch-5` |
| `Offline.java` | hoster | veoh.com | 22575 | see MAP.md `unit-36-standalone-batch-5` |
| `VeohComDecrypter.java` | decrypter | veoh.com | 22575 | see MAP.md `unit-36-standalone-batch-5` |
| `VideosectionCom.java` | hoster | videosection.com | 24214 | see MAP.md `unit-36-standalone-batch-5` |
| `ProSevenDeDecrypter.java` | decrypter | prosieben.de | 24359 | see MAP.md `unit-36-standalone-batch-5` |
| `VizCom.java` | hoster | viz.com | 24548 | see MAP.md `unit-36-standalone-batch-5` |
| `VizComCrawler.java` | decrypter | viz.com | 24548 | see MAP.md `unit-36-standalone-batch-5` |
| `DegooCom.java` | decrypter | degoo.com | 24606 | see MAP.md `unit-36-standalone-batch-5` |
| `DegooCom.java` | hoster | degoo.com | 24606 | see MAP.md `unit-36-standalone-batch-5` |
| `SoundClickCom.java` | hoster | soundclick.com | 25939 | see MAP.md `unit-36-standalone-batch-5` |
| `VidsrcCrawler.java` | decrypter | vidsrc.sh, vidsrc.net, vidsrcme.ru (+5) | 28244 | see MAP.md `unit-37-standalone-batch-6` |
| `UpfilesIo.java` | hoster | upfiles.com, upfiles.app, upfiles.io (+5) | 28872 | see MAP.md `unit-37-standalone-batch-6` |
| `VivaTvDecrypt.java` | decrypter | mtv.de | 29118 | see MAP.md `unit-37-standalone-batch-6` |
| `FacecastNet.java` | hoster | facecast.net | 29571 | see MAP.md `unit-37-standalone-batch-6` |
| `FlshGt.java` | decrypter | flashget.com | 30109 | see MAP.md `unit-37-standalone-batch-6` |
| `HdsexOrg.java` | hoster | hdsex.org | 30414 | see MAP.md `unit-37-standalone-batch-6` |
| `ZMagsCom.java` | hoster | zmags.com | 30520 | see MAP.md `unit-37-standalone-batch-6` |
| `HentaiFoundryComGallery.java` | decrypter | hentai-foundry.com | 32686 | see MAP.md `unit-37-standalone-batch-6` |
| `SproutVideoCom.java` | hoster | sproutvideo.com | 32781 | see MAP.md `unit-37-standalone-batch-6` |
| `OneTwoThreePanComFolder.java` | decrypter | 123pan.com | 33759 | see MAP.md `unit-37-standalone-batch-6` |
| `KatholischDe.java` | decrypter | katholisch.de | 34087 | see MAP.md `unit-37-standalone-batch-6` |
| `TvnowDe.java` | decrypter | tvnow.de | 34820 | see MAP.md `unit-38-standalone-batch-7` |
| `TvnowDe.java` | hoster | tvnow.de | 34820 | see MAP.md `unit-38-standalone-batch-7` |
| `PornportalCom.java` | hoster | brazzers.com, brazzer.com | 35420 | see MAP.md `unit-38-standalone-batch-7` |
| `FourPlayersDe.java` | hoster | 4players.de | 35537 | see MAP.md `unit-38-standalone-batch-7` |
| `FourPlayersDeCrawler.java` | decrypter | 4players.de | 35537 | see MAP.md `unit-38-standalone-batch-7` |
| `AdultempireComCrawler.java` | decrypter | adultempire.com | 35626 | see MAP.md `unit-38-standalone-batch-7` |
| `KinkCom.java` | hoster | kink.com | 36219 | see MAP.md `unit-38-standalone-batch-7` |
| `RTLCms.java` | hoster | wetter.de | 37060 | see MAP.md `unit-38-standalone-batch-7` |
| `FrancetelevisionsCom.java` | hoster | francetelevisions.fr | 37918 | see MAP.md `unit-38-standalone-batch-7` |
| `BrighteonCom.java` | hoster | brighteon.com | 37977 | see MAP.md `unit-38-standalone-batch-7` |
| `PornportalCom.java` | hoster | bangbros.com, bangbrothers.com, bangbrothers.net | 41113 | see MAP.md `unit-38-standalone-batch-7` |
| `ExposureCo.java` | decrypter | exposure.co | 42144 | see MAP.md `unit-38-standalone-batch-7` |
| `NaughtyamericaCom.java` | hoster | naughtyamerica.com | 43295 | see MAP.md `unit-38-standalone-batch-7` |
| `NaughtyamericaComCrawler.java` | decrypter | naughtyamerica.com | 43295 | see MAP.md `unit-38-standalone-batch-7` |
| `MobilismOrg.java` | hoster | mobilism.org | 48305 | multihoster; see MAP.md `mh-01-batch-1` |
| `ProSevenDeDecrypter.java` | decrypter | sat1.de | 48676 | see MAP.md `unit-39-standalone-batch-8` |
| `MixdropCo.java` | hoster | mixdrop.ag, mixdrop.co, mixdrop.to (+34) | 50237 | multihoster; see MAP.md `mh-01-batch-1` |
| `SuicidegirlsCom.java` | hoster | suicidegirls.com | 50768 | see MAP.md `unit-39-standalone-batch-8` |
| `SuicidegirlsComCrawler.java` | decrypter | suicidegirls.com | 50768 | see MAP.md `unit-39-standalone-batch-8` |
| `MydirtyhobbyCom.java` | hoster | mydirtyhobby.com, mydirtyhobby.de | 52050 | see MAP.md `unit-39-standalone-batch-8` |
| `CumcamsCc.java` | hoster | cumcams.cc | 52415 | see MAP.md `unit-39-standalone-batch-8` |
| `VoeSxCrawler.java` | decrypter | voe.sx, voe-unblock.com, voe-unblock.net (+138) | 54986 | multihoster; see MAP.md `mh-01-batch-1` |
| `SerienStreamTo.java` | decrypter | serienstream.to, serienstream.sx, s.to (+6) | 59484 | see MAP.md `unit-40-standalone-batch-9` |
| `VivaTvDecrypt.java` | decrypter | spike.com | 60549 | see MAP.md `unit-40-standalone-batch-9` |
| `MangahomeComCrawler.java` | decrypter | mangahome.com | 61254 | see MAP.md `unit-40-standalone-batch-9` |
| `FypttTo.java` | hoster | fyptt.to | 62882 | see MAP.md `unit-40-standalone-batch-9` |
| `ArchivebateComCrawler.java` | decrypter | archivebate.com, archivebate.cc | 63156 | see MAP.md `unit-40-standalone-batch-9` |
| `SoundSnapCom.java` | hoster | soundsnap.com | 64381 | see MAP.md `unit-40-standalone-batch-9` |
| `SoundSnapComCrawler.java` | decrypter | soundsnap.com | 64381 | see MAP.md `unit-40-standalone-batch-9` |
| `AventertainmentsCom.java` | hoster | aventertainments.com | 65699 | see MAP.md `unit-40-standalone-batch-9` |
| `AventertainmentsComCrawler.java` | decrypter | aventertainments.com | 65699 | see MAP.md `unit-40-standalone-batch-9` |
| `JavynowCom.java` | hoster | javynow.com | 67711 | see MAP.md `unit-40-standalone-batch-9` |
| `SxrNt.java` | decrypter | sexuria.net, sexuria.org | 70017 | see MAP.md `unit-40-standalone-batch-9` |
| `AvxHmeW.java` | hoster | avxhm.se | 72063 | see MAP.md `unit-41-standalone-batch-10` |
| `LiveDriveComFolder.java` | decrypter | livedrive.com | 72954 | see MAP.md `unit-41-standalone-batch-10` |
| `PoopeegirlsCom.java` | hoster | poopeegirls.com | 73275 | see MAP.md `unit-41-standalone-batch-10` |
| `FastShareCz.java` | hoster | fastshare.cloud, fastshare.live, fastshare.cz (+3) | 78857 | see MAP.md `unit-41-standalone-batch-10` |
| `ShortxlinksCom.java` | decrypter | shortxlinks.com, shortxlinks.in | 81534 | see MAP.md `unit-41-standalone-batch-10` |
| `BsTo.java` | decrypter | burningseries.ac, bs.to, burningseries.co (+10) | 87418 | see MAP.md `unit-41-standalone-batch-10` |
| `SnipboardIo.java` | hoster | snipboard.io | 91372 | see MAP.md `unit-41-standalone-batch-10` |
| `VivaTvDecrypt.java` | decrypter | mtv.co.uk | 97215 | see MAP.md `unit-37-standalone-batch-6` |
| `BatoTo.java` | hoster | bato.to, battwo.com, batotoo.com (+54) | 97628 | multihoster; see MAP.md `mh-01-batch-1` |
| `DatPiffCom.java` | hoster | datpiff.com | 98207 | see MAP.md `unit-42-standalone-batch-11` |
| `DatpiffComCrawler.java` | decrypter | datpiff.com | 98207 | see MAP.md `unit-42-standalone-batch-11` |
| `FotografDe.java` | decrypter | fotograf.de | 100362 | see MAP.md `unit-42-standalone-batch-11` |
| `YoutvDe.java` | hoster | youtv.de | 100501 | see MAP.md `unit-42-standalone-batch-11` |
| `CadoozVoucherCrawler.java` | decrypter | cadooz.com | 106046 | see MAP.md `unit-42-standalone-batch-11` |
| `MirroredTo.java` | decrypter | mirrored.to, mirrorcreator.com, mir.cr | 106941 | see MAP.md `unit-42-standalone-batch-11` |
| `UploadsRu.java` | hoster | uploads.ru | 110346 | see MAP.md `unit-42-standalone-batch-11` |
| `DownmagazNet.java` | decrypter | downmagaz.net | 120172 | see MAP.md `unit-42-standalone-batch-11` |
| `PropStoreAuction.java` | decrypter | propstoreauction.com | 121299 | see MAP.md `unit-42-standalone-batch-11` |
| `PicstateCom.java` | hoster | picstate.com | 124084 | see MAP.md `unit-43-standalone-batch-12` |
| `SeedrCc.java` | hoster | seedr.cc | 124184 | see MAP.md `unit-43-standalone-batch-12` |
| `SeedrCcCrawler.java` | decrypter | seedr.cc | 124184 | see MAP.md `unit-43-standalone-batch-12` |
| `AdfocUs.java` | decrypter | adfoc.us | 124384 | see MAP.md `unit-43-standalone-batch-12` |
| `UlozTo.java` | hoster | uloz.to, ulozto.sk, ulozto.cz (+2) | 125782 | see MAP.md `unit-43-standalone-batch-12` |
| `UlozToFolder.java` | decrypter | uloz.to, ulozto.sk, ulozto.cz (+2) | 125782 | see MAP.md `unit-43-standalone-batch-12` |
| `AdriveCom.java` | hoster | adrive.com | 128286 | see MAP.md `unit-43-standalone-batch-12` |
| `AdriveComDecrypter.java` | decrypter | adrive.com | 128286 | see MAP.md `unit-43-standalone-batch-12` |
| `Filmpalast.java` | decrypter | filmpalast.to | 129991 | see MAP.md `unit-43-standalone-batch-12` |
| `SaveTvDecrypter.java` | decrypter | save.tv | 138372 | see MAP.md `unit-14-phase1-closeout` |
| `WunschgutscheinCouponDownload.java` | hoster | wunschgutschein.de | 142126 | see MAP.md `unit-43-standalone-batch-12` |
| `ProSevenDeDecrypter.java` | decrypter | kabeleins.de | 147894 | see MAP.md `unit-43-standalone-batch-12` |
| `FondsfinanzDe.java` | hoster | fondsfinanz.de | 149586 | see MAP.md `unit-43-standalone-batch-12` |
| `ProtectedTo.java` | decrypter | protected.to | 167975 | see MAP.md `unit-44-standalone-batch-13` |
| `RomHustlerCrawler.java` | decrypter | romhustler.org, romhustler.net | 168410 | see MAP.md `unit-44-standalone-batch-13` |
| `RomulationOrg.java` | hoster | romulation.org | 175132 | see MAP.md `unit-44-standalone-batch-13` |
| `PandoraTV.java` | hoster | pandora.tv | 176854 | see MAP.md `unit-44-standalone-batch-13` |
| `MultCloudCom.java` | hoster | multcloud.com | 178174 | see MAP.md `unit-44-standalone-batch-13` |
| `SledujtetoCz.java` | hoster | sledujteto.cz | 178590 | see MAP.md `unit-44-standalone-batch-13` |
| `SdilejCz.java` | hoster | sdilej.cz | 192017 | see MAP.md `unit-44-standalone-batch-13` |
| `LiveMixtapesComDecrypter.java` | decrypter | livemixtapes.com | 195215 | see MAP.md `unit-44-standalone-batch-13` |
| `OdriveCom.java` | hoster | odrive.com | 204529 | see MAP.md `unit-44-standalone-batch-13` |
| `OdriveComCrawler.java` | decrypter | odrive.com | 204529 | see MAP.md `unit-44-standalone-batch-13` |
| `SnotrCom.java` | hoster | snotr.com | 206722 | see MAP.md `unit-44-standalone-batch-13` |
| `VivaTvDecrypt.java` | decrypter | tvland.com | 228520 | see MAP.md `unit-44-standalone-batch-13` |
| `StaSh.java` | hoster | sta.sh | 242918 | see MAP.md `unit-44-standalone-batch-13` |
| `StaShDecrypter.java` | decrypter | sta.sh | 242918 | see MAP.md `unit-44-standalone-batch-13` |
| `LoadvidCom.java` | hoster | loadvid.com | 244994 | see MAP.md `unit-45-standalone-batch-14` |
| `FilesMonsterCom.java` | hoster | filesmonster.com | 248963 | see MAP.md `unit-45-standalone-batch-14` |
| `FilesMonsterComFolder.java` | decrypter | filesmonster.com | 248963 | see MAP.md `unit-45-standalone-batch-14` |
| `EasyuploadIo.java` | hoster | easyupload.io | 256345 | see MAP.md `unit-45-standalone-batch-14` |
| `GigaPetaCom.java` | hoster | gigapeta.com | 274756 | see MAP.md `unit-45-standalone-batch-14` |
| `GigapetaComFolder.java` | decrypter | gigapeta.com | 274756 | see MAP.md `unit-45-standalone-batch-14` |
| `TitulkyCom.java` | hoster | titulky.com | 279628 | see MAP.md `unit-45-standalone-batch-14` |
| `JpgChurch.java` | hoster | putmega.com | 282423 | see MAP.md `unit-45-standalone-batch-14` |
| `Ardmediathek.java` | decrypter | eurovision.de | 296032 | see MAP.md `unit-45-standalone-batch-14` |
| `ARDMediathek.java` | hoster | eurovision.de | 296032 | see MAP.md `unit-45-standalone-batch-14` |
| `MtlAreRg.java` | decrypter | metalarea.org | 304072 | see MAP.md `unit-45-standalone-batch-14` |
| `UploadgigCom.java` | hoster | uploadgig.com | 328692 | see MAP.md `unit-45-standalone-batch-14` |
| `Wrdprss.java` | decrypter | cgpersia.com | 359342 | see MAP.md `unit-45-standalone-batch-14` |
| `LinkSnappyCom.java` | hoster | linksnappy.com | 369629 | multihoster; see MAP.md `mh-01-batch-1` |
| `EdiskCz.java` | hoster | edisk.cz, edisk.sk, edisk.eu | 372334 | see MAP.md `unit-45-standalone-batch-14` |
| `AxfcNet.java` | hoster | axfc.net | 386586 | see MAP.md `unit-45-standalone-batch-14` |
| `AnimeggOrg.java` | hoster | animegg.org | 390663 | see MAP.md `unit-46-standalone-batch-15` |
| `VixeoIo.java` | hoster | vixeo.io | 401246 | see MAP.md `unit-46-standalone-batch-15` |
| `RTLCms.java` | hoster | vip.de | 401289 | see MAP.md `unit-46-standalone-batch-15` |
| `VidsonicNet.java` | hoster | vidsonic.net | 410238 | see MAP.md `unit-46-standalone-batch-15` |
| `Offline.java` | hoster | vidguard.to, vid-guard.com, vgfplay.com (+6) | 412081 | see MAP.md `unit-46-standalone-batch-15` |
| `VivaTvDecrypt.java` | decrypter | mtv.com.au | 469942 | see MAP.md `unit-37-standalone-batch-6` |
| `AnimeUltimeNet.java` | hoster | anime-ultime.net | 474974 | see MAP.md `unit-46-standalone-batch-15` |
| `Offline.java` | hoster | burningcamel.com, camelstyle.net | 485601 | see MAP.md `unit-46-standalone-batch-15` |
| `NzbKingCom.java` | decrypter | nzbking.com | 491971 | see MAP.md `unit-46-standalone-batch-15` |
| `EpubbooksCom.java` | hoster | epubbooks.com | 503582 | see MAP.md `unit-46-standalone-batch-15` |
| `EpubbooksComCrawler.java` | decrypter | epubbooks.com | 503582 | see MAP.md `unit-46-standalone-batch-15` |
| `WindfilesCom.java` | hoster | windfiles.com | 505074 | see MAP.md `unit-46-standalone-batch-15` |
| `ThinfiCom.java` | decrypter | thinfi.com | 508038 | see MAP.md `unit-46-standalone-batch-15` |
| `DataHuFolder.java` | decrypter | data.hu | 522299 | see MAP.md |
| `BiqleRuCrawler.java` | decrypter | novids.com | 530893 | see MAP.md `unit-46-standalone-batch-15` |
| `Nima4k.java` | decrypter | nima4k.org | 530985 | see MAP.md `unit-46-standalone-batch-15` |
| `HostUjeNet.java` | hoster | hostuje.net | 539203 | see MAP.md `unit-46-standalone-batch-15` |
| `AtvAt.java` | decrypter | atv.at | 543513 | see MAP.md `unit-46-standalone-batch-15` |
| `NzbindexCom.java` | decrypter | nzbindex.com | 548531 | see MAP.md `unit-46-standalone-batch-15` |
| `GxplayerXyz.java` | hoster | gxplayer.xyz | 558113 | see MAP.md `unit-46-standalone-batch-15` |
| `VivaTvDecrypt.java` | decrypter | mtvu.com | 558580 | see MAP.md `unit-46-standalone-batch-15` |
| `Offline.java` | hoster | avgle.com, avgle.io | 602804 | see MAP.md `unit-46-standalone-batch-15` |
| `CopyCaseCom.java` | hoster | copycase.com | 615146 | see MAP.md `unit-46-standalone-batch-15` |
| `Offline.java` | hoster | myvi.ru | 641174 | see MAP.md `unit-46-standalone-batch-15` |
| `VideaCesky.java` | decrypter | videacesky.cz | 652243 | see MAP.md `unit-46-standalone-batch-15` |
| `SpiegelDe.java` | decrypter | spon.de | 663670 | see MAP.md `unit-47-standalone-batch-16` |
| `GermanTVChannelMediathek.java` | decrypter | frankenfernsehen.tv | 663807 | see MAP.md `unit-47-standalone-batch-16` |
| `EmulatorgamesNet.java` | decrypter | emulatorgames.net | 705494 | see MAP.md `unit-47-standalone-batch-16` |
| `Offline.java` | hoster | emulatorgames.net | 705494 | see MAP.md `unit-47-standalone-batch-16` |
| `FeemooCom.java` | hoster | feemoo.com, feimaoyun.com | 711898 | see MAP.md `unit-47-standalone-batch-16` |
| `Ez4shortCom.java` | decrypter | ez4short.com | 736543 | see MAP.md `unit-47-standalone-batch-16` |
| `MegawrzutaPl.java` | hoster | megawrzuta.pl | 743705 | see MAP.md `unit-47-standalone-batch-16` |
| `SatdlCom.java` | decrypter | satdl.com | 826081 | see MAP.md `unit-47-standalone-batch-16` |
| `ZincdriveCom.java` | hoster | zincdrive.com, zdrive.to | 848650 | see MAP.md `unit-47-standalone-batch-16` |
| `Ardmediathek.java` | decrypter | sputnik.de | 850971 | see MAP.md `unit-47-standalone-batch-16` |
| `ARDMediathek.java` | hoster | sputnik.de | 850971 | see MAP.md `unit-47-standalone-batch-16` |
| `GermanTVChannelMediathek.java` | decrypter | niederbayerntv.de | 853756 | see MAP.md `unit-47-standalone-batch-16` |
| `ProSevenDeDecrypter.java` | decrypter | sixx.de | 878388 | see MAP.md `unit-47-standalone-batch-16` |
| `OrangedoxCom.java` | decrypter | orangedox.com | 883707 | see MAP.md `unit-47-standalone-batch-16` |
| `GigabazaRu.java` | hoster | gigabaza.ru | 884516 | see MAP.md `unit-47-standalone-batch-16` |
| `MegaDebridEu.java` | hoster | mega-debrid.eu | 926327 | multihoster; see MAP.md `mh-02-batch-2` |
| `ProSevenDeDecrypter.java` | decrypter | prosiebenmaxx.de | 949929 | see MAP.md `unit-47-standalone-batch-16` |
| `Hamburg1De.java` | decrypter | hamburg1.de | 974932 | see MAP.md `unit-47-standalone-batch-16` |
| `AccioDebridCom.java` | hoster | accio-debrid.com |  | multihoster; see MAP.md `mh-02-batch-2` |
| `AnimeFrenzy.java` | decrypter | animefrenzy.cc, animefrenzy.vip, animefrenzy.net (+1) |  | see MAP.md `unit-47-standalone-batch-16` |
| `AppFrameIo.java` | hoster | app.frame.io |  | see MAP.md |
| `Ardmediathek.java` | decrypter | sandmann.de |  | see MAP.md `unit-51-standalone-batch-20` |
| `ARDMediathek.java` | hoster | sandmann.de |  | see MAP.md `unit-51-standalone-batch-20` |
| `BaseShareCom.java` | hoster | baseshare.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `BiqleRu.java` | hoster | biqle.ru |  | see MAP.md `unit-48-standalone-batch-17` |
| `BoxCaCom.java` | hoster | boxca.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `ClictuneCom.java` | decrypter | clictune.com, mylinks.xyz, dlink4.com (+1) |  | see MAP.md `unit-48-standalone-batch-17` |
| `Cloud1und1De.java` | decrypter | cloud.1und1.de |  | see MAP.md `unit-48-standalone-batch-17` |
| `CloudgenicNet.java` | hoster | cloudgenic.net |  | see MAP.md `unit-48-standalone-batch-17` |
| `CloudMailRuDecrypter.java` | decrypter | cloud.mail.ru |  | see MAP.md `unit-48-standalone-batch-17` |
| `ConexaomegaCom.java` | hoster | conexaomega.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `ConexaomegaComBr.java` | hoster | conexaomega.com.br |  | see MAP.md `unit-48-standalone-batch-17` |
| `ContainerCool.java` | decrypter | container.cool |  | see MAP.md `unit-01-container-crypto` |
| `CopyCaseCom.java` | hoster | uxlo.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `DaddyScriptsDaddysLinkProtector.java` | decrypter | lnk.snahp.eu |  | see MAP.md `unit-50-standalone-batch-19` |
| `DdebridCom.java` | hoster | ddebrid.com |  | multihoster; see MAP.md `mh-03-batch-3` |
| `DebridFileCom.java` | hoster | debrid-file.com |  | multihoster; see MAP.md `mh-03-batch-3` |
| `DebridplanetCom.java` | hoster | debridplanet.com |  | multihoster; see MAP.md `mh-03-batch-3` |
| `DeluxemusicTvPlaylist.java` | decrypter | deluxemusic.de, deluxemusic.tv |  | see MAP.md `unit-48-standalone-batch-17` |
| `DoodriveCom.java` | hoster | doodrive.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `DownloadGg.java` | hoster | download.gg |  | see MAP.md `unit-02-byte-range-chunking` |
| `DropdenCom.java` | decrypter | dropden.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `DuFileCom.java` | hoster | dufile.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `FEmbedDecrypter.java` | decrypter | fembed.com, fembed.net, there.to (+32) |  | multihoster; see MAP.md `mh-03-batch-3` |
| `FileImCom.java` | hoster | fileim.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `FilesonicMe.java` | hoster | filesonic.me |  | see MAP.md `unit-49-standalone-batch-18` |
| `FiveSingCom.java` | hoster | 5sing.kugou.com |  | see MAP.md `unit-47-standalone-batch-16` |
| `ForumXDADevelopersCom.java` | hoster | forum.xda-developers.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `FourShareVnFolder.java` | decrypter | 4share.vn |  | see MAP.md `unit-47-standalone-batch-16` |
| `FstoreBiz.java` | hoster | fstore.biz, uploadfree.info, 2speed.net |  | see MAP.md `unit-49-standalone-batch-18` |
| `GamesReveurDe.java` | hoster | games.reveur.de |  | see MAP.md `unit-49-standalone-batch-18` |
| `GeneralMultiuploadDecrypter.java` | decrypter | uploadonall.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `GermanTVChannelMediathek.java` | decrypter | baden-tv.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `GermanTVChannelMediathek.java` | decrypter | tvingolstadt.de |  | see MAP.md `unit-52-standalone-batch-21` |
| `GirlShareRo.java` | hoster | girlshare.ro |  | see MAP.md `unit-49-standalone-batch-18` |
| `GlobalFilesNet.java` | hoster | global-files.net |  | see MAP.md `unit-49-standalone-batch-18` |
| `GoogleDriveDirectoryIndex.java` | hoster | cdn.web-dl.eu.org |  | see MAP.md `unit-43-standalone-batch-12` |
| `Grab8Com.java` | hoster | grab8.com |  | multihoster; see MAP.md `mh-04-batch-4` |
| `Grab8Com.java` | hoster | prem.link |  | multihoster; see MAP.md `mh-04-batch-4` |
| `GrabItShareCom.java` | hoster | grabitshare.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `HatfileCom.java` | hoster | hatfile.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `IcerboxBiz.java` | hoster | icerbox.biz |  | see MAP.md `unit-50-standalone-batch-19` |
| `ImageHosterDecrypter.java` | decrypter | imagecurl.com |  | see MAP.md `unit-50-standalone-batch-19` |
| `In91vipWin.java` | decrypter | in91vip.win |  | see MAP.md `unit-50-standalone-batch-19` |
| `In91vipWin.java` | decrypter | lnk2.cc |  | see MAP.md `unit-50-standalone-batch-19` |
| `JubaGetCom.java` | hoster | jubaget.com, juba-get.com |  | multihoster; see MAP.md `mh-04-batch-4` |
| `LinkboxToCrawlerShorturls.java` | decrypter | lbx.to, lbx.so |  | see MAP.md `unit-50-standalone-batch-19` |
| `LinkgenVip.java` | hoster | linkgen.vip |  | multihoster; see MAP.md `mh-04-batch-4` |
| `LinkifierCom.java` | hoster | linkifier.com |  | multihoster; see MAP.md `mh-04-batch-4` |
| `LinkTl.java` | decrypter | link.tl, lnkload.com, lnk.parts (+2) |  | see MAP.md `unit-12-gpui-views` |
| `LiveMixtapesComDecrypter.java` | decrypter | livemixtap.es |  | see MAP.md `unit-50-standalone-batch-19` |
| `LixstreamCom.java` | hoster | lixstream.com, boxlinkqrr.com, boxlinksgc.com (+63) |  | multihoster; see MAP.md `mh-05-batch-5` |
| `LocknexCom.java` | decrypter | locknex.com |  | see MAP.md `unit-50-standalone-batch-19` |
| `Me2lineCom.java` | decrypter | me2line.com |  | see MAP.md `unit-50-standalone-batch-19` |
| `MegaCrypter.java` | hoster | megacrypter.noestasinvitado.com |  | see MAP.md `unit-50-standalone-batch-19` |
| `MegaloadOrg.java` | hoster | megaload.org |  | see MAP.md `unit-50-standalone-batch-19` |
| `MFS_ShortUrlScript.java` | decrypter | gourl.us |  | see MAP.md `unit-49-standalone-batch-18` |
| `MooncloudSite.java` | hoster | mooncloud.site |  | see MAP.md `unit-50-standalone-batch-19` |
| `MooncloudSiteCrawler.java` | decrypter | mooncloud.site |  | see MAP.md `unit-50-standalone-batch-19` |
| `MultiShareCz.java` | hoster | multishare.cz |  | multihoster; see MAP.md `mh-05-batch-5` |
| `MultiVipNet.java` | hoster | multivip.net |  | multihoster; see MAP.md `mh-05-batch-5` |
| `MvpdjCom.java` | hoster | dj1234.com, mvpdj.com, mvpdj.cn |  | see MAP.md `unit-48-standalone-batch-17` |
| `MyrientEristaMeFolder.java` | decrypter | myrient.erista.me |  | see MAP.md `unit-51-standalone-batch-20` |
| `NnmT.java` | decrypter | relinker.org |  | see MAP.md `unit-51-standalone-batch-20` |
| `Offline.java` | hoster | dansmovies.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `Offline.java` | hoster | filerio.in, filerio.com, filekeen.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `Offline.java` | hoster | fileupup.com |  | see MAP.md `unit-49-standalone-batch-18` |
| `Offline.java` | hoster | hotfile.io |  | see MAP.md `unit-50-standalone-batch-19` |
| `Offline.java` | hoster | imgmaze.com, imgmaze.pw, imgmaze.co (+1) |  | see MAP.md `unit-50-standalone-batch-19` |
| `Offline.java` | hoster | imgview.net, imgview.pw, imgview.co |  | see MAP.md `unit-50-standalone-batch-19` |
| `Offline.java` | hoster | isra.click |  | see MAP.md `unit-50-standalone-batch-19` |
| `Offline.java` | hoster | letsupload.cc |  | see MAP.md `unit-50-standalone-batch-19` |
| `Offline.java` | hoster | longfiles.com |  | see MAP.md `unit-50-standalone-batch-19` |
| `Offline.java` | hoster | megaupload.nz |  | see MAP.md `unit-50-standalone-batch-19` |
| `Offline.java` | hoster | myrient.erista.me |  | see MAP.md `unit-51-standalone-batch-20` |
| `Offline.java` | hoster | openload.cc |  | see MAP.md `unit-51-standalone-batch-20` |
| `Offline.java` | hoster | otrkeyfinder.com |  | see MAP.md `unit-51-standalone-batch-20` |
| `Offline.java` | hoster | outletpic.com, imgoutlet.com, imgoutlet.pw (+1) |  | see MAP.md `unit-51-standalone-batch-20` |
| `Offline.java` | hoster | pornfile.ulozto.net, pinkfile.cz, pornfile.cz |  | see MAP.md `unit-51-standalone-batch-20` |
| `Offline.java` | hoster | saikoanimes.net |  | see MAP.md `unit-51-standalone-batch-20` |
| `Offline.java` | hoster | streamup.ws, streamup.cc, strmup.to |  | see MAP.md `unit-52-standalone-batch-21` |
| `Offline.java` | hoster | upload.st |  | see MAP.md `unit-15-remote-server` |
| `Offline.java` | hoster | xfpan.cc, upfilex.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `Offline.java` | hoster | yourvoyeurvideos.com, homemade-voyeur.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `OiiIo.java` | decrypter | oii.io |  | see MAP.md `unit-51-standalone-batch-20` |
| `OneTwoThreeEnjoy.java` | decrypter | upmovies.to, 123enjoy.net |  | see MAP.md `unit-53-standalone-batch-22` |
| `ORFMediathekDecrypter.java` | decrypter | tvthek.orf.at |  | see MAP.md `unit-52-standalone-batch-21` |
| `OtrDatenkellerNet.java` | hoster | otr.datenkeller.net, otr.datenkeller.at |  | see MAP.md `unit-51-standalone-batch-20` |
| `OtrkeyfinderCom.java` | decrypter | otrkeyfinder.com |  | see MAP.md `unit-51-standalone-batch-20` |
| `OuoIo.java` | decrypter | uskip.me |  | see MAP.md `unit-53-standalone-batch-22` |
| `PanBaiduCom.java` | decrypter | pan.baidu.com |  | see MAP.md `unit-51-standalone-batch-20` |
| `ParteeeyDe.java` | hoster | parteeey.de |  | see MAP.md `unit-51-standalone-batch-20` |
| `ParteeeyDeGallery.java` | decrypter | parteeey.de |  | see MAP.md `unit-51-standalone-batch-20` |
| `PremiumizeMeZeveraFolder.java` | decrypter | zevera.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `ProSevenDeDecrypter.java` | decrypter | kabeleinsdoku.de |  | see MAP.md `unit-50-standalone-batch-19` |
| `ProSevenDeDecrypter.java` | decrypter | sat1gold.de |  | see MAP.md `unit-51-standalone-batch-20` |
| `ProSevenDeDecrypter.java` | decrypter | the-voice-of-germany.de |  | see MAP.md `unit-52-standalone-batch-21` |
| `Q32Pw.java` | decrypter | q32.pw, q32.link, q32.ru |  | see MAP.md `unit-51-standalone-batch-20` |
| `RapidoxPl.java` | hoster | rapidox.pl |  | multihoster; see MAP.md `mh-06-batch-6` |
| `RapidsPl.java` | hoster | rapids.pl |  | see MAP.md `unit-51-standalone-batch-20` |
| `ReadMng.java` | decrypter | readmng.com |  | see MAP.md `unit-51-standalone-batch-20` |
| `RinkuMe.java` | decrypter | rinku.me |  | see MAP.md `unit-51-standalone-batch-20` |
| `RlCtCm.java` | decrypter | urlcut.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `RTLCms.java` | hoster | frauenzimmer.de |  | see MAP.md `unit-49-standalone-batch-18` |
| `SaikoanimesNetFolder.java` | decrypter | saikoanimes.net |  | see MAP.md `unit-51-standalone-batch-20` |
| `ShaHidMbcNetDecrypter.java` | decrypter | bluefishtv.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `ShortxlinksCom.java` | decrypter | arlinks.in |  | see MAP.md `unit-48-standalone-batch-17` |
| `SuperdownComBr.java` | hoster | superdown.com.br |  | multihoster; see MAP.md `mh-06-batch-6` |
| `SzrtPl.java` | decrypter | szort.pl |  | see MAP.md `unit-52-standalone-batch-21` |
| `TaiwebsComBr0wsersCom.java` | decrypter | br0wsers.com |  | see MAP.md `unit-48-standalone-batch-17` |
| `TeraboxUrlShortener.java` | decrypter | terabox.fun, terastream.fun |  | see MAP.md `unit-33-standalone-batch-2` |
| `ThirteenDlNet.java` | decrypter | 13dl.net, 13dl.link, 13dl.to |  | see MAP.md `unit-47-standalone-batch-16` |
| `ToplikPl.java` | hoster | toplik.pl |  | see MAP.md `unit-52-standalone-batch-21` |
| `TrainbitCom.java` | hoster | trainbit.com |  | see MAP.md `unit-52-standalone-batch-21` |
| `TransferChomikujPl.java` | hoster | transfer-chomikuj.pl |  | multihoster; see MAP.md `mh-06-batch-6` |
| `TransloadMe.java` | hoster | transload.me |  | multihoster; see MAP.md `mh-07-batch-7` |
| `TrinimixzoneCom.java` | hoster | trinimixzone.com |  | see MAP.md `unit-52-standalone-batch-21` |
| `TrLink.java` | decrypter | tr.link |  | see MAP.md `unit-52-standalone-batch-21` |
| `TrnmxznCm.java` | decrypter | trinimixzone.com |  | see MAP.md `unit-52-standalone-batch-21` |
| `TrnTblMe.java` | decrypter | trntbl.me |  | see MAP.md `unit-52-standalone-batch-21` |
| `TropicShareCom.java` | hoster | tropicshare.com |  | see MAP.md `unit-52-standalone-batch-21` |
| `TvShowsClub.java` | decrypter | tvshows.club, tvshows.show, tvshows.me (+1) |  | see MAP.md `unit-52-standalone-batch-21` |
| `TwojLimitPl.java` | hoster | twojlimit.pl |  | see MAP.md `unit-52-standalone-batch-21` |
| `UbUniKoelnDe.java` | decrypter | ub.uni-koeln.de |  | see MAP.md `unit-53-standalone-batch-22` |
| `UnionmangasCom.java` | decrypter | unionmangas.com, unionmangas.net, unionmangas.top (+1) |  | see MAP.md `unit-53-standalone-batch-22` |
| `Up2shaRe.java` | hoster | up2sha.re |  | see MAP.md `unit-53-standalone-batch-22` |
| `UpFileVn.java` | hoster | upfile.vn |  | see MAP.md `unit-53-standalone-batch-22` |
| `UplodashCom.java` | hoster | uplodash.com, uploda.sh |  | see MAP.md `unit-53-standalone-batch-22` |
| `VdiskWeiboCom.java` | hoster | vdisk.weibo.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `VidbleCom.java` | hoster | vidble.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `VidcloudStreameeeeee.java` | decrypter | streameeeeee.site |  | see MAP.md `unit-52-standalone-batch-21` |
| `VidsSt.java` | hoster | vids.st |  | see MAP.md `unit-53-standalone-batch-22` |
| `VivaTvDecrypt.java` | decrypter | funnyclips.cc |  | see MAP.md `unit-49-standalone-batch-18` |
| `VivaTvDecrypt.java` | decrypter | mtviggy.com |  | see MAP.md `unit-50-standalone-batch-19` |
| `VivaTvDecrypt.java` | decrypter | thedailyshow.cc.com |  | see MAP.md `unit-52-standalone-batch-21` |
| `WiadomosciPlessPl.java` | decrypter | wiadomosci.pless.pl |  | see MAP.md `unit-53-standalone-batch-22` |
| `WikiFortioCom.java` | hoster | wikifortio.com |  | see MAP.md `unit-53-standalone-batch-22` |
| `WorldDebridCom.java` | hoster | world-debrid.com |  | multihoster; see MAP.md `mh-07-batch-7` |
| `WrzutaNet.java` | hoster | wrzuta.net |  | see MAP.md `unit-53-standalone-batch-22` |
| `WunschgutscheinCouponDownload.java` | hoster | wunschgutschein.at |  | see MAP.md `unit-43-standalone-batch-12` |
| `GenericRedirectors.java` | decrypter | ixxx.com | 1462 | see MAP.md `unit-54-recheck-batch-1` |
| `HulkShareCom.java` | hoster | hulkshare.com | 33910 | see MAP.md `unit-54-recheck-batch-1` |
| `HulkShareComFolder.java` | decrypter | hulkshare.com | 33910 | see MAP.md `unit-54-recheck-batch-1` |
| `AncensoredCom.java` | hoster | ancensored.com | 49090 | see MAP.md `unit-54-recheck-batch-1` |
| `GotpornCom.java` | hoster | gotporn.com | 52572 | see MAP.md `unit-54-recheck-batch-1` |
| `RTLCms.java` | hoster | kochbar.de | 52803 | see MAP.md `unit-57-never-batch-1` |
| `PornhdCom.java` | hoster | pornhd.com | 52927 | see MAP.md `unit-54-recheck-batch-1` |
| `GenericRedirectors.java` | decrypter | ymlp.com | 59150 | see MAP.md `unit-57-never-batch-1` |
| `FuqerCom.java` | hoster | fuqer.com | 61989 | see MAP.md `unit-54-recheck-batch-1` |
| `LiveMeCom.java` | decrypter | liveme.com | 62716 | see MAP.md `unit-55-recheck-batch-2` |
| `PrimewireTf.java` | decrypter | primewire.tf, primewire.zip, primewire.si (+2) | 64418 | see MAP.md `unit-55-recheck-batch-2` |
| `AvxHmeWCrawler.java` | decrypter | avxhome.st, xsava.xyz, avxhm.in (+15) | 72063 | see MAP.md `unit-57-never-batch-1` |
| `RTLCms.java` | hoster | vox.de | 80955 | see MAP.md `unit-57-never-batch-1` |
| `MuchohentaiCom.java` | hoster | muchohentai.com | 96091 | see MAP.md `unit-55-recheck-batch-2` |
| `Open3dlabCom.java` | hoster | smutba.se | 96673 | see MAP.md `unit-58-adult-batch-1` |
| `JulesjordanComDecrypter.java` | decrypter | julesjordan.com | 106566 | see MAP.md `unit-58-adult-batch-1` |
| `AbbyWintersCom.java` | hoster | abbywinters.com | 110385 | see MAP.md `unit-58-adult-batch-1` |
| `BadoinkvrCom.java` | hoster | povr.com | 113810 | see MAP.md `unit-58-adult-batch-1` |
| `PornportalCom.java` | hoster | realitykings.com, gfleaks.com, inthevip.com (+15) | 117163 | see MAP.md `unit-58-adult-batch-1` |
| `PorncideOnline.java` | hoster | porncide.online | 121806 | see MAP.md `unit-58-adult-batch-1` |
| `HdsexOrg.java` | hoster | hdsex2.com | 122162 | see MAP.md `unit-58-adult-batch-1` |
| `DeviantartShortlinks.java` | decrypter | fav.me | 139219 | see MAP.md `unit-55-recheck-batch-2` |
| `XtremestreamCo.java` | hoster | xtremestream.co, xtremestream.xyz | 150805 | see MAP.md `unit-60-adult-batch-2` |
| `PornportalCom.java` | hoster | letsdoeit.com | 161237 | see MAP.md `unit-60-adult-batch-2` |
| `Open3dlabCom.java` | hoster | open3dlab.com | 164483 | see MAP.md `unit-60-adult-batch-2` |
| `PornportalCom.java` | hoster | mofos.com, publicpickups.com, iknowthatgirl.com (+1) | 185697 | see MAP.md `unit-60-adult-batch-2` |
| `PornportalCom.java` | hoster | digitalplayground.com | 207183 | see MAP.md `unit-62-adult-batch-3` |
| `Offline.java` | hoster | uptobox.com, uptobox.fr, uptobox.eu (+4) | 210876 | see MAP.md `unit-55-recheck-batch-2` |
| `NnmT.java` | decrypter | 2ch.io | 210971 | see MAP.md `unit-55-recheck-batch-2` |
| `PornportalCom.java` | hoster | twistys.com, teenpinkvideos.com | 225839 | see MAP.md `unit-62-adult-batch-3` |
| `SwrMediathekDeDecrypter.java` | decrypter | swrmediathek.de | 231041 | see MAP.md `unit-55-recheck-batch-2` |
| `PornportalCom.java` | hoster | fakehub.com, femalefaketaxi.com, fakedrivingschool.com (+1) | 236321 | see MAP.md `unit-62-adult-batch-3` |
| `BentBoxCo.java` | hoster | bentbox.co | 245442 | see MAP.md `unit-62-adult-batch-3` |
| `BentBoxCoCrawler.java` | decrypter | bentbox.co | 245442 | see MAP.md `unit-62-adult-batch-3` |
| `PornportalCom.java` | hoster | spicevids.com, babes.com, blackisbetter.com | 254561 | see MAP.md `unit-62-adult-batch-3` |
| `XArt.java` | decrypter | x-art.com | 254575 | see MAP.md `unit-62-adult-batch-3` |
| `XArtCom.java` | hoster | x-art.com | 254575 | see MAP.md `unit-65-adult-batch-4` |
| `HotscopeTv.java` | hoster | hotscope.tv | 255357 | see MAP.md `unit-65-adult-batch-4` |
| `PornportalCom.java` | hoster | seancody.com | 305010 | see MAP.md `unit-119-wave12-records` |
| `GayTubeCom.java` | hoster | gaytube.com | 306584 | see MAP.md `unit-65-adult-batch-4` |
| `ClipHunterCom.java` | hoster | cliphunter.com | 308370 | see MAP.md `unit-65-adult-batch-4` |
| `Open3dlabCom.java` | hoster | sfmlab.com | 319545 | see MAP.md `unit-65-adult-batch-4` |
| `CzechavCom.java` | hoster | czechav.com | 327199 | see MAP.md `unit-65-adult-batch-4` |
| `CzechavComCrawler.java` | decrypter | czechav.com | 327199 | see MAP.md `unit-65-adult-batch-4` |
| `PervcityCom.java` | hoster | pervcity.com | 332213 | see MAP.md `unit-67-adult-batch-5` |
| `Offline.java` | hoster | sockshare.ws, putlocker.ws, vodu.ch (+1) | 337715 | see MAP.md `unit-55-recheck-batch-2` |
| `DefineBabeCom.java` | hoster | definefetish.com | 345186 | see MAP.md `unit-67-adult-batch-5` |
| `ProSevenDe.java` | hoster | 7tv.de | 352334 | see MAP.md `unit-55-recheck-batch-2` |
| `UflashTv.java` | hoster | uflash.tv | 354147 | see MAP.md `unit-67-adult-batch-5` |
| `TubePerverzijaCom.java` | decrypter | pervtube.net | 387073 | see MAP.md `unit-67-adult-batch-5` |
| `PornportalCom.java` | hoster | sexyhub.com, fitnessrooms.com | 422134 | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | transangels.com | 433652 | see MAP.md `unit-119-wave12-records` |
| `VipissyCom.java` | hoster | vipissy.com | 447947 | see MAP.md `unit-67-adult-batch-5` |
| `FuskatorCom.java` | decrypter | fuskator.com | 465992 | see MAP.md `unit-55-recheck-batch-2` |
| `UnknownPornScript2.java` | hoster | tinydicktube.com | 486351 | see MAP.md `unit-56-recheck-batch-3` |
| `OneTwoThreeVideoNl.java` | hoster | 123video.nl | 509866 | see MAP.md `unit-70-adult-batch-6` |
| `DosyaTc.java` | hoster | dosya.tc | 521509 | see MAP.md `unit-56-recheck-batch-3` |
| `MangareaderTo.java` | decrypter | mangareader.to | 522252 | see MAP.md `unit-56-recheck-batch-3` |
| `AnyhentaiCom.java` | hoster | anyhentai.com | 522756 | see MAP.md `unit-70-adult-batch-6` |
| `PornportalCom.java` | hoster | transsensual.com | 557626 | see MAP.md `unit-119-wave12-records` |
| `RealGfPornCom.java` | hoster | realgfporn.com | 560739 | see MAP.md `unit-70-adult-batch-6` |
| `FfetishPhotos.java` | decrypter | ffetish.video | 561239 | see MAP.md `unit-70-adult-batch-6` |
| `OnlySpankingOrg.java` | decrypter | onlyspanking.video, onlyspanking.org | 590907 | see MAP.md `unit-70-adult-batch-6` |
| `FfetishPhotos.java` | decrypter | ffetish.photos | 596002 | see MAP.md `unit-70-adult-batch-6` |
| `KndGrlsCom.java` | decrypter | kindgirls.com | 616396 | see MAP.md `unit-70-adult-batch-6` |
| `PornportalCom.java` | hoster | propertysex.com | 617592 | see MAP.md `unit-119-wave12-records` |
| `OnlySpankingOrgSpankingPhotos.java` | decrypter | spanking.photos | 635877 | see MAP.md `unit-70-adult-batch-6` |
| `PornportalCom.java` | hoster | hentaipros.com | 658749 | see MAP.md `unit-119-wave12-records` |
| `HqqTv.java` | hoster | hqq.tv | 668704 | see MAP.md `unit-56-recheck-batch-3` |
| `FikperCom.java` | hoster | fikper.com | 683998 | see MAP.md `unit-56-recheck-batch-3` |
| `Offline.java` | hoster | tezzpic.com, imgrock.net, imgrock.info (+4) | 706910 | see MAP.md `unit-55-recheck-batch-2` |
| `UnknownPornScript2.java` | hoster | chopsticktube.com | 893128 | see MAP.md `unit-77-adult-batch-7` |
| `PornportalCom.java` | hoster | trueamateurs.com | 896772 | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | milehighmedia.com, sweetheartvideo.com, realityjunkies.com | 903413 | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | dancingbear.com | 921220 | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | erito.com, eritos.com | 927554 | see MAP.md `unit-119-wave12-records` |
| `ZeroscansCom.java` | decrypter | zscans.com, zeroscans.com | 973861 | see MAP.md `unit-56-recheck-batch-3` |
| `AdfLy.java` | decrypter | adf.ly |  | see MAP.md `unit-57-never-batch-1` |
| `AdshortCo.java` | hoster | adshort.co, adsrt.com, adsrt.me (+2) |  | see MAP.md `unit-57-never-batch-1` |
| `AndroidhostRu.java` | hoster | androidhost.ru |  | see MAP.md `unit-57-never-batch-1` |
| `AniStreamCom.java` | hoster | ani-stream.com |  | see MAP.md `unit-61-never-batch-2` |
| `AnonfileDe.java` | hoster | anonfile.de |  | see MAP.md `unit-61-never-batch-2` |
| `ARDMediathekCrawler.java` | decrypter | ardmediathek.de, daserste.de, sandmann.de (+7) |  | see MAP.md `unit-61-never-batch-2` |
| `ArtStationComProjects.java` | decrypter | artstation.com |  | see MAP.md `unit-61-never-batch-2` |
| `BoobinspectorComDecrypter.java` | decrypter | boobinspector.com |  | see MAP.md `unit-61-never-batch-2` |
| `BoxComCrawler.java` | decrypter | box.com |  | see MAP.md `unit-61-never-batch-2` |
| `BoysfoodComCrawler.java` | decrypter | boysfood.com |  | see MAP.md `unit-63-never-batch-3` |
| `BurningCamelCom.java` | decrypter | burningcamel.com, camelstyle.net |  | see MAP.md `unit-63-never-batch-3` |
| `BurningCamelComCrawler.java` | decrypter | burningcamel.com, camelstyle.net |  | see MAP.md `unit-63-never-batch-3` |
| `CamseekTv.java` | decrypter | camseek.tv |  | see MAP.md `unit-63-never-batch-3` |
| `CentfileCom.java` | hoster | centfile.com |  | see MAP.md `unit-63-never-batch-3` |
| `ClicksflyCom.java` | hoster | clicksfly.com, clkfly.pw, clk.asia (+1) |  | see MAP.md `unit-63-never-batch-3` |
| `ClipHunterComDecrypt.java` | decrypter | cliphunter.com |  | see MAP.md `unit-66-never-batch-4` |
| `CloudcapcityCom.java` | hoster | cloudcapcity.com |  | see MAP.md `unit-66-never-batch-4` |
| `CovynNet.java` | hoster | covyn.net |  | see MAP.md `unit-66-never-batch-4` |
| `CrazypornXxxCrawler.java` | decrypter | crazyporn.xxx |  | see MAP.md `unit-66-never-batch-4` |
| `DailyMotionComDecrypterV2.java` | decrypter | dailymotion.com |  | see MAP.md `unit-66-never-batch-4` |
| `DailyMotionComV2.java` | hoster | dailymotion.com |  | see MAP.md `unit-66-never-batch-4` |
| `DashfileNet.java` | hoster | dashfile.net |  | see MAP.md `unit-66-never-batch-4` |
| `DociPlCrawler.java` | decrypter | doci.pl |  | see MAP.md `unit-68-never-batch-5` |
| `DonkPartyComCrawler.java` | decrypter | donkparty.com |  | see MAP.md `unit-68-never-batch-5` |
| `DroploadIo.java` | hoster | dropload.io, dropload.tv, dropload.pro (+2) |  | see MAP.md `unit-68-never-batch-5` |
| `EightChanMoe.java` | decrypter | 8chan.moe, 8chan.se, 8chan.ce |  | see MAP.md `unit-68-never-batch-5` |
| `EmbedriseCom.java` | hoster | embedrise.com |  | see MAP.md `unit-68-never-batch-5` |
| `EroScriptsComCrawler.java` | decrypter | discuss.eroscripts.com |  | see MAP.md `unit-68-never-batch-5` |
| `EroVideoNet.java` | decrypter | ero-video.net |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelAdulttimeCom.java` | hoster | adulttime.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelBlowpassCom.java` | hoster | blowpass.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilAngelCom.java` | hoster | evilangel.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelDfxtraCom.java` | hoster | dfxtra.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelFilthykingsCom.java` | hoster | filthykings.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelGangbangcreampieCom.java` | hoster | gangbangcreampie.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelGenderxfilmsCom.java` | hoster | genderxfilms.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelGirlfriendsfilmsCom.java` | hoster | girlfriendsfilms.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelGloryholesecretsCom.java` | hoster | gloryholesecrets.com |  | see MAP.md `unit-72-never-batch-6` |
| `EvilangelInterracialvisionCom.java` | hoster | interracialvision.com |  | see MAP.md `unit-119-wave12-records` |
| `EvilangelLethalhardcoreCom.java` | hoster | lethalhardcore.com |  | see MAP.md `unit-119-wave12-records` |
| `EvilangelMypervyfamilyCom.java` | hoster | mypervyfamily.com |  | see MAP.md `unit-119-wave12-records` |
| `EvilangelTabooheatCom.java` | hoster | tabooheat.com |  | see MAP.md `unit-119-wave12-records` |
| `EvilangelTouchmywifeCom.java` | hoster | touchmywife.com |  | see MAP.md `unit-119-wave12-records` |
| `EvilangelWickedCom.java` | hoster | wicked.com |  | see MAP.md `unit-119-wave12-records` |
| `EvilangelXempireCom.java` | hoster | xempire.com |  | see MAP.md `unit-119-wave12-records` |
| `EvilangelZerotolerancefilmsCom.java` | hoster | zerotolerancefilms.com |  | see MAP.md `unit-119-wave12-records` |
| `FapboxComCrawler.java` | decrypter | fapbox.com |  | see MAP.md `unit-73-never-batch-7` |
| `Fastdownloader42webIo.java` | hoster | fastdownloader.42web.io |  | see MAP.md `unit-73-never-batch-7` |
| `FasttGg.java` | hoster | fastt.gg |  | see MAP.md `unit-73-never-batch-7` |
| `FastuploadIo.java` | hoster | fastupload.io |  | see MAP.md `unit-73-never-batch-7` |
| `FilehdCc.java` | hoster | filehd.cc |  | see MAP.md `unit-73-never-batch-7` |
| `FilekeeperNet.java` | hoster | filekeeper.net |  | see MAP.md `unit-73-never-batch-7` |
| `FilesMonsterDecrypter.java` | decrypter | filesmonster.com |  | see MAP.md `unit-75-never-batch-8` |
| `FilozNet.java` | hoster | filoz.net |  | see MAP.md `unit-75-never-batch-8` |
| `FiveEuroUseNetCom.java` | hoster | 5eurousenet.com |  | see MAP.md `unit-75-never-batch-8` |
| `FrancetelevisionsFr.java` | hoster | francetelevisions.fr, hdfauthftv-a.akamaihd.net, hdfauth.francetv.fr |  | see MAP.md `unit-75-never-batch-8` |
| `FrancetelevisionsFrCrawler.java` | decrypter | france.tv, franceo.fr, francetvinfo.fr (+4) |  | see MAP.md `unit-79-never-batch-9` |
| `FreeViewMoviesComCrawler.java` | decrypter | freeviewmovies.com |  | see MAP.md `unit-79-never-batch-9` |
| `FrprnComCrawler.java` | decrypter | frprn.com |  | see MAP.md `unit-79-never-batch-9` |
| `Gb7Pl.java` | hoster | gb7.pl |  | see MAP.md `unit-79-never-batch-9` |
| `GenericImgShot.java` | hoster | imgdrive.net, imgadult.com, imgwallet.com (+2) |  | see MAP.md `unit-79-never-batch-9` |
| `GettSu.java` | hoster | gett.su |  | see MAP.md `unit-79-never-batch-9` |
| `GiganewsCom.java` | hoster | giganews.com |  | see MAP.md `unit-79-never-batch-9` |
| `HentaiDudeComCrawler.java` | decrypter | hentaidude.com |  | see MAP.md `unit-82-never-batch-10` |
| `HexuploadNet.java` | hoster | hexload.com, hexupload.net, hexupload.com |  | see MAP.md `unit-82-never-batch-10` |
| `HighWayMeFolder.java` | decrypter | high-way.me, dwld.link |  | see MAP.md `unit-82-never-batch-10` |
| `HighWayMeFolder3.java` | decrypter | high-way.me |  | see MAP.md `unit-82-never-batch-10` |
| `HitFileNet.java` | hoster | hitfile.net |  | see MAP.md `unit-82-never-batch-10` |
| `HitNewsCom.java` | hoster | hitnews.com |  | see MAP.md `unit-82-never-batch-10` |
| `HostmyDe.java` | hoster | hostmy.de |  | see MAP.md `unit-82-never-batch-10` |
| `ILoadUsenet.java` | hoster | iload-usenet.com |  | see MAP.md `unit-85-never-batch-11` |
| `ImgSpiceCom.java` | hoster | imgspice.com |  | see MAP.md `unit-85-never-batch-11` |
| `IndiShareMe.java` | hoster | indishare.org, indishare.cc, indi-share.com (+6) |  | see MAP.md `unit-85-never-batch-11` |
| `JwpasteCom.java` | decrypter | jwpaste.com |  | see MAP.md `unit-90-never-batch-12` |
| `KamababaComCrawler.java` | decrypter | kamababax.com, kamababa.desi, kamababa.com (+1) |  | see MAP.md `unit-90-never-batch-12` |
| `KeepLinksMe.java` | decrypter | kprotector.com, keeplinks.org |  | see MAP.md `unit-90-never-batch-12` |
| `LetsuploadCo.java` | hoster | letsupload.io, letsupload.org, letsupload.to (+1) |  | see MAP.md `unit-90-never-batch-12` |
| `LinkslyCo.java` | hoster | linksly.co |  | see MAP.md `unit-90-never-batch-12` |
| `LnkAcbIm.java` | decrypter | lnk.acb.im |  | see MAP.md `unit-90-never-batch-12` |
| `MangahostCom.java` | decrypter | mangahost.com |  | see MAP.md `unit-90-never-batch-12` |
| `ManHubCom.java` | hoster | manhub.com |  | see MAP.md `unit-90-never-batch-12` |
| `MaximumUsenetCom.java` | hoster | maximumusenet.com |  | see MAP.md `unit-90-never-batch-12` |
| `MegauptoCom.java` | hoster | megaupto.com |  | see MAP.md `unit-93-never-batch-13` |
| `MetaraidIo.java` | hoster | metaraid.io |  | see MAP.md `unit-93-never-batch-13` |
| `MicloudfilesCom.java` | hoster | micloudfiles.com |  | see MAP.md `unit-93-never-batch-13` |
| `MightyScriptAdLinkFlyDefault.java` | decrypter | cut-urls.com, safelinku.com, idsly.bid (+1) |  | see MAP.md `unit-93-never-batch-13` |
| `MixSharedCom.java` | hoster | mixshared.com |  | see MAP.md `unit-93-never-batch-13` |
| `MoondlCom.java` | hoster | moondl.com |  | see MAP.md `unit-93-never-batch-13` |
| `MySpassDeCrawler.java` | decrypter | myspass.de |  | see MAP.md `unit-93-never-batch-13` |
| `NewsAstraWebCom.java` | hoster | astraweb.com |  | see MAP.md `unit-98-never-batch-14` |
| `NewsDemonCom.java` | hoster | newsdemon.com |  | see MAP.md `unit-98-never-batch-14` |
| `NewsGroupDirectCom.java` | hoster | newsgroupdirect.com |  | see MAP.md `unit-98-never-batch-14` |
| `NewsHostingCom.java` | hoster | newshosting.com, news.newshosting.com, news-us.newshosting.com (+3) |  | see MAP.md `unit-98-never-batch-14` |
| `NewsTweaknewsEu.java` | hoster | tweaknews.eu |  | see MAP.md `unit-98-never-batch-14` |
| `NoPremiumPl.java` | hoster | nopremium.pl |  | see MAP.md `unit-98-never-batch-14` |
| `NovaFileCom.java` | hoster | novafile.org, novafile.com |  | see MAP.md `unit-98-never-batch-14` |
| `NudespreeCom.java` | decrypter | nudespree.com |  | see MAP.md `unit-98-never-batch-14` |
| `NxtfiledropCom.java` | hoster | nxtfiledrop.com |  | see MAP.md `unit-98-never-batch-14` |
| `OrgasmCom.java` | hoster | orgasm.com |  | see MAP.md `unit-101-never-batch-15` |
| `OxyCloud.java` | hoster | oxy.cloud |  | see MAP.md `unit-101-never-batch-15` |
| `PanBaiduComCrawler.java` | decrypter | pan.baidu.com, yun.baidu.com |  | see MAP.md `unit-101-never-batch-15` |
| `PasteHereXyz.java` | decrypter | pastehere.xyz |  | see MAP.md `unit-101-never-batch-15` |
| `PeerTubeCrawler.java` | decrypter | joinpeertube.org |  | see MAP.md `unit-102-never-batch-16` |
| `PixRouteCom.java` | hoster | pixroute.com |  | see MAP.md `unit-102-never-batch-16` |
| `PluginForCaptchaSolverAzcaptcha.java` | hoster | azcaptcha.com |  | see MAP.md `unit-102-never-batch-16` |
| `PluginForCaptchaSolverCapmonsterCloud.java` | hoster | capmonster.cloud |  | see MAP.md `unit-102-never-batch-16` |
| `PluginForCaptchaSolverCheapcaptchaCom.java` | hoster | cheapcaptcha.com |  | see MAP.md `unit-102-never-batch-16` |
| `PluginForCaptchaSolverDeathByCaptcha.java` | hoster | deathbycaptcha.com |  | see MAP.md `unit-102-never-batch-16` |
| `PluginForCaptchaSolverEndcaptcha.java` | hoster | endcaptcha.com |  | see MAP.md `unit-102-never-batch-16` |
| `PluginForCaptchaSolverImagetyperz.java` | hoster | imagetyperz.com |  | see MAP.md `unit-102-never-batch-16` |
| `PluginForCaptchaSolverNineKw.java` | hoster | 9kw.eu |  | see MAP.md `unit-103-never-batch-17` |
| `PobierajNet.java` | hoster | pobieraj.net, pobieraj.to, pobieraj.io (+1) |  | see MAP.md `unit-103-never-batch-17` |
| `PobierzBiz.java` | hoster | pobierz.biz |  | see MAP.md `unit-103-never-batch-17` |
| `PonychanNet.java` | decrypter | ponychan.net |  | see MAP.md `unit-103-never-batch-17` |
| `PornadoCo.java` | decrypter | pornado.co, tubesafari.com |  | see MAP.md `unit-103-never-batch-17` |
| `PornHubCom.java` | hoster | pornhub.com, pornhub.org, pornhubpremium.com |  | see MAP.md `unit-103-never-batch-17` |
| `PornHubComVideoCrawler.java` | decrypter | pornhub.com, pornhub.org, pornhubpremium.com (+1) |  | see MAP.md `unit-103-never-batch-17` |
| `PornozavrNetCrawler.java` | decrypter | pornozavr.net |  | see MAP.md `unit-103-never-batch-17` |
| `PornvideohostCom.java` | decrypter | pornvideost.com |  | see MAP.md `unit-104-never-batch-18` |
| `PornzogCom.java` | decrypter | pornzog.com |  | see MAP.md `unit-104-never-batch-18` |
| `PremiumNewsDe.java` | hoster | premiumnews.de |  | see MAP.md `unit-104-never-batch-18` |
| `PrivateRecordsCom.java` | decrypter | privaterecords.life, private-records.com, webcamvau.com (+1) |  | see MAP.md `unit-104-never-batch-18` |
| `PrzeslijCom.java` | hoster | przeslij.com |  | see MAP.md `unit-104-never-batch-18` |
| `PureUseNetNL.java` | hoster | pureusenet.nl |  | see MAP.md `unit-104-never-batch-18` |
| `QquploadCom.java` | hoster | qqupload.com |  | see MAP.md `unit-104-never-batch-18` |
| `QtyFilesCom.java` | hoster | qtyfiles.com |  | see MAP.md `unit-104-never-batch-18` |
| `RanozGg.java` | hoster | ranoz.gg |  | see MAP.md `unit-105-never-batch-19` |
| `RapidbytezCom.java` | hoster | rapidbytez.com |  | see MAP.md `unit-105-never-batch-19` |
| `RapideoPl.java` | hoster | rapideo.net |  | see MAP.md `unit-105-never-batch-19` |
| `RapidtrafficPl.java` | hoster | rapidtraffic.pl |  | see MAP.md `unit-105-never-batch-19` |
| `RapiduVip.java` | hoster | pobieraj.net, rapidu.vip |  | see MAP.md `unit-105-never-batch-19` |
| `RashaPornoCom.java` | decrypter | rasha-porno.cc, rasha-porno.com, rasha-porno.top |  | see MAP.md `unit-105-never-batch-19` |
| `RepackcloudCom.java` | hoster | repackcloud.com |  | see MAP.md `unit-106-never-batch-20` |
| `RestFileCom.java` | hoster | restfilee.com, restfile.ws, restfile.ca (+5) |  | see MAP.md `unit-106-never-batch-20` |
| `RLCsh.java` | decrypter | urlcash.net, bat5.com, urlcash.org (+5) |  | see MAP.md `unit-106-never-batch-20` |
| `RonemoCom.java` | hoster | ronemo.com, ronemo.net |  | see MAP.md `unit-106-never-batch-20` |
| `RosefileNet.java` | hoster | rosefile.net, rsfile.cc |  | see MAP.md `unit-106-never-batch-20` |
| `Rule34CollectionCom.java` | decrypter | rule34collection.com |  | see MAP.md `unit-106-never-batch-20` |
| `SflnkgNt.java` | decrypter | 3download.safelinking.net, deni1743-safelink.tk, nexushd2urlprotector.tytung.com (+7) |  | see MAP.md `unit-107-never-batch-21` |
| `SharebitUploadCom.java` | hoster | sharebit-upload.com |  | see MAP.md `unit-107-never-batch-21` |
| `ShrinkeMe.java` | hoster | shrinkme.click, shrinke.me, shrinkme.io (+5) |  | see MAP.md `unit-107-never-batch-21` |
| `ShurtPw.java` | hoster | shurt.pw |  | see MAP.md `unit-107-never-batch-21` |
| `SmoozedCom.java` | hoster | smoozed.com |  | see MAP.md `unit-107-never-batch-21` |
| `SmutrComCrawler.java` | decrypter | smutr.com |  | see MAP.md `unit-108-never-batch-22` |
| `SnelNLUsenet.java` | hoster | snelnl.com |  | see MAP.md `unit-108-never-batch-22` |
| `SoliddriveCo.java` | hoster | soliddrive.co |  | see MAP.md `unit-108-never-batch-22` |
| `SolidFilesCom.java` | hoster | solidfiles.com |  | see MAP.md `unit-108-never-batch-22` |
| `SourceForgeNetCrawler.java` | decrypter | sourceforge.net |  | see MAP.md `unit-108-never-batch-22` |
| `SpicyFileCom.java` | hoster | spicyfile.com |  | see MAP.md `unit-108-never-batch-22` |
| `StileProjectComDecrypter.java` | decrypter | pornrabbit.com, stileproject.com |  | see MAP.md `unit-108-never-batch-22` |
| `StreamhideCom.java` | hoster | streamhide.to, streamhide.com, guccihide.com (+4) |  | see MAP.md `unit-108-never-batch-22` |
| `StreamupWs.java` | hoster | streamup.ws, streamup.cc, strmup.to |  | see MAP.md `unit-108-never-batch-22` |
| `SubSceneCom.java` | hoster | subscene.com |  | see MAP.md `unit-108-never-batch-22` |
| `SundryfilesCom.java` | hoster | sundryfiles.com |  | see MAP.md `unit-109-never-batch-23` |
| `SunnyUsenetCom.java` | hoster | sunnyusenet.com |  | see MAP.md `unit-109-never-batch-23` |
| `SwzzXyz.java` | hoster | swzz.xyz |  | see MAP.md `unit-109-never-batch-23` |
| `Tb7Pl.java` | hoster | tb7.pl |  | see MAP.md `unit-109-never-batch-23` |
| `TeenpornocityCom.java` | hoster | teenpornocity.com |  | see MAP.md `unit-109-never-batch-23` |
| `TerabytezOrg.java` | hoster | terabytez.org |  | see MAP.md `unit-109-never-batch-23` |
| `ThisAVCom.java` | hoster | thisav.com |  | see MAP.md `unit-110-never-batch-24` |
| `ThotdriveCom.java` | hoster | thotdrive.com |  | see MAP.md `unit-110-never-batch-24` |
| `ThunderNewsCom.java` | hoster | thundernews.com |  | see MAP.md `unit-110-never-batch-24` |
| `TransferSh.java` | hoster | transfer.sh |  | see MAP.md `unit-110-never-batch-24` |
| `Try2LinkCom.java` | hoster | try2link.com |  | see MAP.md `unit-110-never-batch-24` |
| `TubousCom.java` | hoster | tubous.com |  | see MAP.md `unit-110-never-batch-24` |
| `TurboBitNet.java` | hoster | turbobit.net, ifolder.com.ua, turo-bit.net (+47) |  | see MAP.md `unit-110-never-batch-24` |
| `TurbovidCo.java` | hoster | turbovid.org, turbovid.co |  | see MAP.md `unit-110-never-batch-24` |
| `TwoSharedCom.java` | hoster | 2shared.com |  | see MAP.md `unit-111-never-batch-25` |
| `U115Com.java` | hoster | u.115.com |  | see MAP.md `unit-111-never-batch-25` |
| `UnknownPornScript1Crawler.java` | decrypter | pornsteep.com, vidxporn.com |  | see MAP.md `unit-111-never-batch-25` |
| `UploadAc.java` | hoster | upload.ac |  | see MAP.md `unit-111-never-batch-25` |
| `UploadBoyCom.java` | hoster | uploadboy.com, uploadboy.me, uploadb.me |  | see MAP.md `unit-111-never-batch-25` |
| `UploadcornerCom.java` | hoster | uploadcorner.com |  | see MAP.md `unit-112-never-batch-26` |
| `UploadkingNet.java` | hoster | uploadking.net |  | see MAP.md `unit-112-never-batch-26` |
| `UploadmallCom.java` | hoster | uploadmall.com |  | see MAP.md `unit-112-never-batch-26` |
| `UploadrajaCom.java` | hoster | uploadraja.com |  | see MAP.md `unit-112-never-batch-26` |
| `UploadTn.java` | hoster | upload.tn |  | see MAP.md `unit-112-never-batch-26` |
| `UplodIr.java` | hoster | uplod.ir |  | see MAP.md `unit-112-never-batch-26` |
| `UplyMe.java` | hoster | uply.me |  | see MAP.md `unit-112-never-batch-26` |
| `UptoearnXyz.java` | hoster | uptoearn.xyz |  | see MAP.md `unit-112-never-batch-26` |
| `UsafilesNet.java` | hoster | usafiles.net |  | see MAP.md `unit-113-never-batch-27` |
| `UsenetBucketCom.java` | hoster | usenetbucket.com |  | see MAP.md `unit-113-never-batch-27` |
| `UseNetEwekaNl.java` | hoster | eweka.nl |  | see MAP.md `unit-113-never-batch-27` |
| `UseNetFarm.java` | hoster | usenet.farm |  | see MAP.md `unit-113-never-batch-27` |
| `UsenetNow.java` | hoster | usenetnow.net |  | see MAP.md `unit-113-never-batch-27` |
| `UsenextCom.java` | hoster | usenext.com |  | see MAP.md `unit-113-never-batch-27` |
| `UseruploadIn.java` | hoster | userupload.in |  | see MAP.md `unit-113-never-batch-27` |
| `UupbomCom.java` | hoster | uupbom.com, upbaam.com, upbam.org (+1) |  | see MAP.md `unit-113-never-batch-27` |
| `VdiskCn.java` | hoster | vdisk.cn |  | see MAP.md `unit-113-never-batch-27` |
| `VeohCom.java` | hoster | veoh.com |  | see MAP.md `unit-114-never-batch-28` |
| `VidearnCom.java` | hoster | pornxs.com |  | see MAP.md `unit-114-never-batch-28` |
| `VidelloNet.java` | hoster | vidello.net |  | see MAP.md `unit-114-never-batch-28` |
| `VideoFCTwoCom.java` | hoster | video.fc2.com, xiaojiadianvideo.asia, jinniumovie.be |  | see MAP.md `unit-114-never-batch-28` |
| `VideoLaxdCom.java` | hoster | video.laxd.com |  | see MAP.md `unit-114-never-batch-28` |
| `VideoWoodTv.java` | hoster | videowood.tv |  | see MAP.md `unit-114-never-batch-28` |
| `VidguardTo.java` | hoster | vidguard.to, vid-guard.com, vgfplay.com (+6) |  | see MAP.md `unit-114-never-batch-28` |
| `VidmolyTo.java` | hoster | vidmoly.me, vidmoly.biz, vidmoly.to (+1) |  | see MAP.md `unit-114-never-batch-28` |
| `VidozaNet.java` | hoster | vidoza.net, vidoza.org, videzz.net |  | see MAP.md `unit-114-never-batch-28` |
| `VidsharTv.java` | hoster | vidshar.org, vedshare.com, vidshar.tv (+1) |  | see MAP.md `unit-114-never-batch-28` |
| `VimeoComDecrypterPlay.java` | decrypter | vimeo.com |  | see MAP.md `unit-115-never-batch-29` |
| `VivudCom.java` | hoster | vivud.com |  | see MAP.md `unit-115-never-batch-29` |
| `VolafileIo.java` | hoster | volafile.org |  | see MAP.md `unit-115-never-batch-29` |
| `WatchFreeCom.java` | decrypter | watchfree.com |  | see MAP.md `unit-115-never-batch-29` |
| `WavehdCom.java` | hoster | tenstream.net, wavehd.com, bigwings.io |  | see MAP.md `unit-115-never-batch-29` |
| `WdfilesRu.java` | hoster | wdfiles.ru |  | see MAP.md `unit-116-never-batch-30` |
| `WdhoRu.java` | hoster | wdho.ru |  | see MAP.md `unit-116-never-batch-30` |
| `WildPornstarsComCrawler.java` | decrypter | wild-pornstars.com |  | see MAP.md `unit-116-never-batch-30` |
| `WolfstreamTv.java` | hoster | wolfstream.tv, aparat.cam, wolfstream.top |  | see MAP.md `unit-116-never-batch-30` |
| `WupfileCom.java` | hoster | wupfile.com, salefiles.com |  | see MAP.md `unit-116-never-batch-30` |
| `WyslijPlikPl.java` | hoster | uploadfile.pl, wyslij-plik.pl, wrzucplik.pl |  | see MAP.md `unit-116-never-batch-30` |
| `XdiskSite.java` | hoster | xdisk.site |  | see MAP.md `unit-117-never-batch-31` |
| `XHamsterCom.java` | hoster | xhamsterpremium.com, faphouse.com, gold.xhamsterpremium.com (+2) |  | see MAP.md `unit-117-never-batch-31` |
| `XnxxCom.java` | hoster | xnxx.com, xnxx.cc |  | see MAP.md `unit-117-never-batch-31` |
| `XnxxGold.java` | hoster | xnxx.gold |  | see MAP.md `unit-117-never-batch-31` |
| `XsNewsNl.java` | hoster | xsnews.nl |  | see MAP.md `unit-117-never-batch-31` |
| `XSUseNetCom.java` | hoster | xsusenet.com |  | see MAP.md `unit-117-never-batch-31` |
| `Xt7Pl.java` | hoster | xt7.pl |  | see MAP.md `unit-117-never-batch-31` |
| `XtapesPorn.java` | hoster | xtapes.porn |  | see MAP.md `unit-117-never-batch-31` |
| `XueqiupanCom.java` | hoster | xueqiupan.com |  | see MAP.md `unit-117-never-batch-31` |
| `XunniupanCom.java` | hoster | xunniuyun.com, xunniufxpan.com, xunniuwp.com (+6) |  | see MAP.md `unit-118-never-batch-32` |
| `XvideosCom.java` | hoster | xvideos2.com, xvideos3.com, haysex.biz |  | see MAP.md `unit-118-never-batch-32` |
| `XvideosharingCom.java` | hoster | xvideosharing.com |  | see MAP.md `unit-118-never-batch-32` |
| `YimuheCom.java` | hoster | yimuhe.com |  | see MAP.md `unit-118-never-batch-32` |
| `ZDFMediathekShorturlsMaithinkx.java` | decrypter | maithinkx.de |  | see MAP.md `unit-118-never-batch-32` |
| `ZeveraCom.java` | hoster | zevera.com |  | see MAP.md `unit-118-never-batch-32` |
| `ZofileCom.java` | hoster | zofile.com |  | see MAP.md `unit-118-never-batch-32` |
| `AvThNet.java` | decrypter | av-th.co, av-th.net |  | see MAP.md `unit-77-adult-batch-7` |
| `AvThXyz.java` | hoster | av-th.xyz |  | see MAP.md `unit-77-adult-batch-7` |
| `BadoinkvrCom.java` | hoster | kinkvr.com |  | see MAP.md `unit-77-adult-batch-7` |
| `BangbrosCom.java` | hoster | mygf.com |  | see MAP.md `unit-77-adult-batch-7` |
| `BangbrosComCrawler.java` | decrypter | mygf.com |  | see MAP.md `unit-77-adult-batch-7` |
| `BangCom.java` | hoster | eroticavipclub.com |  | see MAP.md `unit-77-adult-batch-7` |
| `DatoidCz.java` | hoster | pornoid.cz, pornoid.sk |  | see MAP.md `unit-81-adult-batch-8` |
| `EroScriptsCom.java` | decrypter | discuss.eroscripts.com |  | see MAP.md `unit-81-adult-batch-8` |
| `EroScriptsCom.java` | hoster | discuss.eroscripts.com |  | see MAP.md `unit-81-adult-batch-8` |
| `FantasymassageCom.java` | decrypter | fantasymassage.com |  | see MAP.md `unit-81-adult-batch-8` |
| `FantasymassageCom.java` | hoster | fantasymassage.com |  | see MAP.md `unit-81-adult-batch-8` |
| `Free18Net.java` | hoster | free18.net |  | see MAP.md `unit-81-adult-batch-8` |
| `HitbdsmCom.java` | decrypter | hitbdsm.com |  | see MAP.md `unit-81-adult-batch-8` |
| `HqwoCc.java` | hoster | hqwo.cc |  | see MAP.md `unit-81-adult-batch-8` |
| `JulesjordanComDecrypter.java` | decrypter | auntjudysxxx.com |  | see MAP.md `unit-84-adult-batch-9` |
| `JulesjordanComDecrypter.java` | decrypter | girlgirl.com |  | see MAP.md `unit-84-adult-batch-9` |
| `JulesjordanComDecrypter.java` | decrypter | manuelferrara.com |  | see MAP.md `unit-84-adult-batch-9` |
| `JulesjordanComDecrypter.java` | decrypter | spermswallowers.com |  | see MAP.md `unit-84-adult-batch-9` |
| `JulesjordanComDecrypter.java` | decrypter | theassfactory.com |  | see MAP.md `unit-84-adult-batch-9` |
| `LezlezlezCom.java` | decrypter | lezlezlez.com |  | see MAP.md `unit-84-adult-batch-9` |
| `MdhTo.java` | decrypter | mdh.to |  | see MAP.md `unit-84-adult-batch-9` |
| `MywikifeetCom.java` | decrypter | mywikifeet.com |  | see MAP.md `unit-84-adult-batch-9` |
| `Offline.java` | hoster | fbjav.net, fbjav.com |  | see MAP.md `unit-84-adult-batch-9` |
| `Offline.java` | hoster | freehardcore.com |  | see MAP.md `unit-86-adult-batch-10` |
| `Offline.java` | hoster | hotshag.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PalcomixCom.java` | hoster | palcomix.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PeestreamCom.java` | hoster | peestream.com, peeplayer.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PervcityCom.java` | hoster | analoverdose.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PervcityCom.java` | hoster | bangingbeauties.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PervcityCom.java` | hoster | chocolatebjs.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PervcityCom.java` | hoster | oraloverdose.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PervcityCom.java` | hoster | upherasshole.com |  | see MAP.md `unit-86-adult-batch-10` |
| `PornComixInfoIComixzillaCom.java` | decrypter | porncomix.online, comixzilla.com, ilikecomix.io |  | see MAP.md `unit-86-adult-batch-10` |
| `PornComixInfoPornComixOne.java` | decrypter | porncomixone.net |  | see MAP.md `unit-88-adult-batch-11` |
| `PornosCc.java` | hoster | omapornos.com |  | see MAP.md `unit-88-adult-batch-11` |
| `PornosCc.java` | hoster | porno-austria.at |  | see MAP.md `unit-88-adult-batch-11` |
| `PornosCc.java` | hoster | pornos.cc, sexmovieporn.com |  | see MAP.md `unit-88-adult-batch-11` |
| `PornportalCom.java` | hoster | adultmobile.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | biempire.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | lilhumpers.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | metrohd.com, familyhookups.com, kinkyspa.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | pornportal.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | site-ma.touchmywife.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | spankwirepremium.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | squirted.com |  | see MAP.md `unit-119-wave12-records` |
| `PornportalCom.java` | hoster | whynotbi.com |  | see MAP.md `unit-119-wave12-records` |
| `PornRoleplayOrg.java` | decrypter | pornroleplay.org |  | see MAP.md `unit-88-adult-batch-11` |
| `PornSe.java` | hoster | porn.se, sexfilmer.nu |  | see MAP.md `unit-88-adult-batch-11` |
| `PrettynubilesCom.java` | decrypter | prettynubiles.com |  | see MAP.md `unit-88-adult-batch-11` |
| `SexbotCom.java` | hoster | sexbot.com |  | see MAP.md `unit-88-adult-batch-11` |
| `SexComShortsCrawler.java` | decrypter | shorts.sex.com |  | see MAP.md `unit-91-adult-batch-12` |
| `StreamclClick.java` | hoster | streamcl.click |  | see MAP.md `unit-91-adult-batch-12` |
| `TwentyOneMembersCom.java` | hoster | 21members.com |  | see MAP.md `unit-91-adult-batch-12` |
| `TwntnMmbrsCm.java` | decrypter | 21members.com |  | see MAP.md `unit-91-adult-batch-12` |
| `UnknownPornScript2.java` | hoster | bdsmpornflix.com |  | see MAP.md `unit-91-adult-batch-12` |
| `UnknownPornScript2.java` | hoster | chubbycut.com |  | see MAP.md `unit-96-adult-batch-13` |
| `UnknownPornScript2.java` | hoster | freeyogaporn.com |  | see MAP.md `unit-96-adult-batch-13` |
| `UnknownPornScript2.java` | hoster | machinefucked.me |  | see MAP.md `unit-96-adult-batch-13` |
| `UnknownPornScript2.java` | hoster | pinaysmut.com |  | see MAP.md `unit-96-adult-batch-13` |
| `UnknownPornScript5.java` | hoster | bigcamtube.com |  | see MAP.md `unit-96-adult-batch-13` |
| `UnknownPornScript8.java` | hoster | xnhub.com |  | see MAP.md `unit-96-adult-batch-13` |
| `VideoFc2ComProfileCrawler.java` | decrypter | video.laxd.com |  | see MAP.md `unit-96-adult-batch-13` |
| `AkmfilesCom.java` | hoster | filepro.live, akmfiles.com, akmfls.xyz |  | see MAP.md `unit-56-recheck-batch-3` |
| `AllySh.java` | decrypter | ally.sh |  | see MAP.md `unit-56-recheck-batch-3` |
| `AniLinkzCom.java` | decrypter | anilinkz.com |  | see MAP.md `unit-56-recheck-batch-3` |
| `AnonymfileCom.java` | hoster | filefa.st, anonymfile.com, anonfiles.me |  | see MAP.md `unit-59-recheck-batch-4` |
| `Arabplus2Co.java` | hoster | arabplus2.co |  | see MAP.md `unit-59-recheck-batch-4` |
| `AudionowDe.java` | decrypter | audionow.de |  | see MAP.md `unit-59-recheck-batch-4` |
| `AusfileCom.java` | hoster | ausfile.com |  | see MAP.md `unit-59-recheck-batch-4` |
| `AvThXyz.java` | hoster | loadx.ws |  | see MAP.md `unit-59-recheck-batch-4` |
| `BitpornoCom.java` | hoster | bitporno.to, bitporno.sx, bitporno.com |  | see MAP.md `unit-59-recheck-batch-4` |
| `CasthqTo.java` | hoster | casthq.to |  | see MAP.md `unit-59-recheck-batch-4` |
| `ClassicCinemaOnline.java` | decrypter | classiccinemaonline.com |  | see MAP.md `unit-64-recheck-batch-5` |
| `ComicOnlineFree.java` | decrypter | azcomix.me, viewcomics.org, viewcomics.co (+1) |  | see MAP.md `unit-64-recheck-batch-5` |
| `CouchTuner.java` | decrypter | couchtuner.show, couchtuner.cloud, couchtuner.click (+21) |  | see MAP.md `unit-64-recheck-batch-5` |
| `CrackHub.java` | decrypter | crackhub.site |  | see MAP.md `unit-64-recheck-batch-5` |
| `CrockotubeCom.java` | hoster | crockotube.com |  | see MAP.md `unit-64-recheck-batch-5` |
| `DlFreeFr.java` | hoster | dl.free.fr |  | see MAP.md `unit-64-recheck-batch-5` |
| `DramaCoolVideo.java` | decrypter | asianc.sh, dramacool.pa, dramacool.cr (+10) |  | see MAP.md `unit-64-recheck-batch-5` |
| `DriveSgpediaCom.java` | hoster | drive.sgpedia.com |  | see MAP.md `unit-64-recheck-batch-5` |
| `Dz4upCom.java` | hoster | dz4up1.com, dz4up.com, speed4up.net (+1) |  | see MAP.md `unit-69-recheck-batch-6` |
| `EmbedyCc.java` | decrypter | embedy.cc |  | see MAP.md `unit-69-recheck-batch-6` |
| `EspafilesCom.java` | hoster | espafiles.com, bajafiles.com |  | see MAP.md `unit-69-recheck-batch-6` |
| `EternalfileCom.java` | hoster | eternalfile.com |  | see MAP.md `unit-69-recheck-batch-6` |
| `ExpfileCom.java` | hoster | expfile.com |  | see MAP.md `unit-69-recheck-batch-6` |
| `FEmbedCom.java` | hoster | fembed.com |  | see MAP.md `unit-69-recheck-batch-6` |
| `FEmbedDecrypter.java` | decrypter | watch-jav-english.live, dutrag.com, nekolink.site (+19) |  | see MAP.md `unit-69-recheck-batch-6` |
| `File2btcCom.java` | hoster | file2btc.com |  | see MAP.md `unit-69-recheck-batch-6` |
| `FileddCom.java` | hoster | filedd.com |  | see MAP.md `unit-69-recheck-batch-6` |
| `FileKareliaRu.java` | hoster | file.karelia.ru |  | see MAP.md `unit-69-recheck-batch-6` |
| `FileKareliaRuDecrypter.java` | decrypter | file.karelia.ru |  | see MAP.md `unit-71-recheck-batch-7` |
| `FilelandIo.java` | hoster | fileland.io |  | see MAP.md `unit-71-recheck-batch-7` |
| `FilelionsTo.java` | hoster | filelions.to, filelions.com, filelions.online (+3) |  | see MAP.md `unit-71-recheck-batch-7` |
| `FilenextCom.java` | hoster | filenext.com |  | see MAP.md `unit-71-recheck-batch-7` |
| `FilepvCom.java` | hoster | filepv.com |  | see MAP.md `unit-71-recheck-batch-7` |
| `FilericeCom.java` | hoster | filerice.com |  | see MAP.md `unit-71-recheck-batch-7` |
| `FivemodFileRu.java` | decrypter | 5mod-file.ru |  | see MAP.md `unit-71-recheck-batch-7` |
| `FivemodFileRu.java` | hoster | 5mod-file.ru |  | see MAP.md `unit-71-recheck-batch-7` |
| `FlimmitCom.java` | hoster | flimmit.com |  | see MAP.md `unit-71-recheck-batch-7` |
| `FlimmitComCrawler.java` | decrypter | flimmit.com |  | see MAP.md `unit-74-recheck-batch-8` |
| `FreeFuckVidzCom.java` | hoster | freefuckvidz.com |  | see MAP.md `unit-74-recheck-batch-8` |
| `FreeLoopsCom.java` | decrypter | free-loops.com |  | see MAP.md `unit-74-recheck-batch-8` |
| `FreemoviesfullCc.java` | decrypter | freemoviesfull.cc |  | see MAP.md `unit-74-recheck-batch-8` |
| `GamesDatabaseCom.java` | hoster | games-database.com, gamesdatabase.net |  | see MAP.md `unit-74-recheck-batch-8` |
| `GenericBase64Decrypter.java` | decrypter | bookgn.com |  | see MAP.md `unit-74-recheck-batch-8` |
| `GenericBase64Decrypter.java` | decrypter | noriskdomain.com |  | see MAP.md `unit-74-recheck-batch-8` |
| `GenericRedirectors.java` | decrypter | artofx.org |  | see MAP.md `unit-74-recheck-batch-8` |
| `GenericRedirectors.java` | decrypter | clickthru.ca |  | see MAP.md `unit-74-recheck-batch-8` |
| `GenericRedirectors.java` | decrypter | hbaz.co |  | see MAP.md `unit-74-recheck-batch-8` |
| `GenericRedirectors.java` | decrypter | hungryleech.com |  | see MAP.md `unit-76-recheck-batch-9` |
| `GenericRedirectors.java` | decrypter | moourl.com |  | see MAP.md `unit-76-recheck-batch-9` |
| `GenericRedirectors.java` | decrypter | share-films.net |  | see MAP.md `unit-76-recheck-batch-9` |
| `GenericRedirectors.java` | decrypter | short.redirect.am |  | see MAP.md `unit-76-recheck-batch-9` |
| `GenericRedirectors.java` | decrypter | up.ht |  | see MAP.md `unit-76-recheck-batch-9` |
| `GenericRedirectors.java` | decrypter | upx.nz |  | see MAP.md `unit-76-recheck-batch-9` |
| `GenericWBoardDecrypter.java` | decrypter | ddl-mdh.org |  | see MAP.md `unit-76-recheck-batch-9` |
| `GenericWBoardDecrypter.java` | decrypter | warez-world.org |  | see MAP.md `unit-76-recheck-batch-9` |
| `GivemegayCom.java` | hoster | givemegay.com |  | see MAP.md `unit-76-recheck-batch-9` |
| `GoodstreamUno.java` | hoster | goodstream.one, goodstream.uno |  | see MAP.md `unit-76-recheck-batch-9` |
| `GounlimitedTo.java` | hoster | gounlimited.to |  | see MAP.md `unit-78-recheck-batch-10` |
| `GulfUpCom.java` | hoster | gulf-up.com |  | see MAP.md `unit-78-recheck-batch-10` |
| `HdvidTv.java` | hoster | hdbestvd.online, hdvid.tv, hdvid.fun (+1) |  | see MAP.md `unit-78-recheck-batch-10` |
| `HighLivingDe.java` | decrypter | hi-living.de |  | see MAP.md `unit-78-recheck-batch-10` |
| `HitomilaTo.java` | decrypter | hitomila.to |  | see MAP.md `unit-78-recheck-batch-10` |
| `HomemadeVoyeurCom.java` | decrypter | homemade-voyeur.com |  | see MAP.md `unit-78-recheck-batch-10` |
| `ImgclickNet.java` | hoster | imgclick.net |  | see MAP.md `unit-78-recheck-batch-10` |
| `JavfreeSh.java` | decrypter | javfree.sh |  | see MAP.md `unit-78-recheck-batch-10` |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | femdomtb.com |  | see MAP.md `unit-78-recheck-batch-10` |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pornfd.com |  | see MAP.md `unit-80-recheck-batch-11` |
| `LeechpubCom.java` | hoster | leechpub.com |  | see MAP.md `unit-80-recheck-batch-11` |
| `LewdWebNet.java` | decrypter | forum.lewdweb.net |  | see MAP.md `unit-80-recheck-batch-11` |
| `LewdWebNet.java` | hoster | forum.lewdweb.net |  | see MAP.md `unit-80-recheck-batch-11` |
| `LinkspyCc.java` | decrypter | linkspy.cc, l4s.cc |  | see MAP.md `unit-80-recheck-batch-11` |
| `LnkTNt.java` | decrypter | linkto.net |  | see MAP.md `unit-80-recheck-batch-11` |
| `LoadstarClub.java` | hoster | loadstar.club |  | see MAP.md `unit-80-recheck-batch-11` |
| `LulacloudCom.java` | hoster | lulacloud.com |  | see MAP.md `unit-80-recheck-batch-11` |
| `MangaTx.java` | decrypter | manga-tx.com |  | see MAP.md `unit-80-recheck-batch-11` |
| `MegaDpUa.java` | hoster | mega.dp.ua, mega2.dp.ua, mega2.cc |  | see MAP.md `unit-83-recheck-batch-12` |
| `MtLnk.java` | decrypter | metalinker.org |  | see MAP.md `unit-83-recheck-batch-12` |
| `MulherespeladasvipCom.java` | hoster | mulherespeladasvip.com |  | see MAP.md `unit-83-recheck-batch-12` |
| `MundofileCom.java` | hoster | mundofile.com |  | see MAP.md `unit-83-recheck-batch-12` |
| `MundofileInfo.java` | hoster | mundofile.info |  | see MAP.md `unit-83-recheck-batch-12` |
| `MvidooCom.java` | hoster | mvidoo.com |  | see MAP.md `unit-83-recheck-batch-12` |
| `NifteamInfo.java` | decrypter | nifteam.info |  | see MAP.md `unit-83-recheck-batch-12` |
| `NippyShareCom.java` | hoster | nippyspace.com |  | see MAP.md `unit-83-recheck-batch-12` |
| `NnmT.java` | decrypter | redirect.am |  | see MAP.md `unit-83-recheck-batch-12` |
| `Offline.java` | hoster | azcomix.me, viewcomics.org, viewcomics.co (+1) |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | bigfile.cc |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | embedy.cc |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | fas.li, likn.xyz, sloomp.space |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | femdomrip.com |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | hellshare.com, hellshare.sk, hellshare.hu (+3) |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | imgdew.com, dewimg.com |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | kufile.net, onstclouds.com |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | linkto.net |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | rockfile.co, rockfile.eu, rockfileserver.eu (+1) |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | streamlare.com, slmaxed.com, slwatch.co (+1) |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | swiftload.io |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | tubous.com |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | vdisk.cn |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | watch-jav-english.live, dutrag.com, nekolink.site (+19) |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | xueqiupan.com |  | see MAP.md `unit-55-recheck-batch-2` |
| `Offline.java` | hoster | xunniuyun.com, xunniufxpan.com, xunniuwp.com (+6) |  | see MAP.md `unit-55-recheck-batch-2` |
| `OncamMe.java` | hoster | oncam.me |  | see MAP.md `unit-87-recheck-batch-13` |
| `OneInkCc.java` | decrypter | cuturl.cc |  | see MAP.md `unit-87-recheck-batch-13` |
| `OnuploadsCom.java` | hoster | onuploads.com |  | see MAP.md `unit-87-recheck-batch-13` |
| `OuoIo.java` | decrypter | ouo.today |  | see MAP.md `unit-87-recheck-batch-13` |
| `PandafilesCom.java` | hoster | pandafiles.com |  | see MAP.md `unit-87-recheck-batch-13` |
| `PicbaronCom.java` | hoster | picbaron.com |  | see MAP.md `unit-87-recheck-batch-13` |
| `PornhitsCom.java` | hoster | pornhits.com |  | see MAP.md `unit-87-recheck-batch-13` |
| `ProtectMylinksCom.java` | decrypter | protect-mylinks.com |  | see MAP.md `unit-87-recheck-batch-13` |
| `PublicfeetCom.java` | decrypter | publicfeet.com |  | see MAP.md `unit-87-recheck-batch-13` |
| `RacatyNet.java` | hoster | racaty.io, racaty.net, racaty.com |  | see MAP.md `unit-87-recheck-batch-13` |
| `RapidFileShareNet.java` | hoster | rapidfileshare.net |  | see MAP.md `unit-89-recheck-batch-14` |
| `RarcloudsCom.java` | hoster | rarwp.com, rarclouds.com |  | see MAP.md `unit-89-recheck-batch-14` |
| `RareFileNet.java` | hoster | rarefile.net |  | see MAP.md `unit-89-recheck-batch-14` |
| `SafestreamCc.java` | hoster | safestream.cc |  | see MAP.md `unit-89-recheck-batch-14` |
| `SamaupCo.java` | hoster | sama-share.com, samaup.co, samaup.com (+1) |  | see MAP.md `unit-89-recheck-batch-14` |
| `SeedgrabberCom.java` | hoster | seedgrabber.com |  | see MAP.md `unit-89-recheck-batch-14` |
| `SegavidCom.java` | hoster | segavid.com |  | see MAP.md `unit-89-recheck-batch-14` |
| `SendFileSu.java` | hoster | sendfile.su |  | see MAP.md `unit-89-recheck-batch-14` |
| `SharewithClick.java` | hoster | sharewith.click |  | see MAP.md `unit-89-recheck-batch-14` |
| `SkyveIo.java` | hoster | skyve.io |  | see MAP.md `unit-92-recheck-batch-15` |
| `SolarMovieCr.java` | decrypter | solarmovie.cx, solarmovie.cr, solarmovie.one |  | see MAP.md `unit-92-recheck-batch-15` |
| `StoragelyCom.java` | hoster | storagely.com |  | see MAP.md `unit-92-recheck-batch-15` |
| `Streama2zCom.java` | hoster | streama2z.com, streama2z.xyz, streama2z.pro |  | see MAP.md `unit-92-recheck-batch-15` |
| `StreamboltTv.java` | hoster | streambolt.tv |  | see MAP.md `unit-92-recheck-batch-15` |
| `StreamCryptNet.java` | decrypter | streamcrypt.net |  | see MAP.md `unit-92-recheck-batch-15` |
| `StreamdavCom.java` | hoster | streamdav.com |  | see MAP.md `unit-92-recheck-batch-15` |
| `StreamhubTo.java` | hoster | streamhub.to, streamhub.gg |  | see MAP.md `unit-92-recheck-batch-15` |
| `StreamsbNet.java` | hoster | streamsb.com, sblanh.com, streamsb.net (+21) |  | see MAP.md `unit-92-recheck-batch-15` |
| `StreamvidNet.java` | hoster | streamvid.net |  | see MAP.md `unit-92-recheck-batch-15` |
| `Sxrcm.java` | decrypter | sexuria.com |  | see MAP.md `unit-94-recheck-batch-16` |
| `TenFilesCom.java` | hoster | tenfiles.com |  | see MAP.md `unit-94-recheck-batch-16` |
| `TheTube.java` | hoster | the.tube, they.tube |  | see MAP.md `unit-94-recheck-batch-16` |
| `TrLink.java` | decrypter | ay.link |  | see MAP.md `unit-94-recheck-batch-16` |
| `TwoRe.java` | decrypter | two.re |  | see MAP.md `unit-94-recheck-batch-16` |
| `UnknownPornScript2.java` | hoster | acuptube.com |  | see MAP.md `unit-94-recheck-batch-16` |
| `UnknownPornScript2.java` | hoster | domsubtube.com |  | see MAP.md `unit-94-recheck-batch-16` |
| `UnknownPornScript2.java` | hoster | freedptube.com |  | see MAP.md `unit-94-recheck-batch-16` |
| `UnknownPornScript2.java` | hoster | gropingtube.com |  | see MAP.md `unit-95-recheck-batch-17` |
| `UnknownPornScript2.java` | hoster | habibiporn.com |  | see MAP.md `unit-95-recheck-batch-17` |
| `Up4loadCom.java` | hoster | up4load.to, up4load.com |  | see MAP.md `unit-95-recheck-batch-17` |
| `UpcloudsTo.java` | hoster | upclouds.to |  | see MAP.md `unit-95-recheck-batch-17` |
| `UploadbankCom.java` | hoster | uploadbank.com |  | see MAP.md `unit-95-recheck-batch-17` |
| `UploadDo.java` | hoster | upload.do |  | see MAP.md `unit-95-recheck-batch-17` |
| `UploadeverCom.java` | hoster | uploadever.in, uploadever.com |  | see MAP.md `unit-95-recheck-batch-17` |
| `UploadfoxNet.java` | hoster | uploadfox.net |  | see MAP.md `unit-95-recheck-batch-17` |
| `UploadhubTo.java` | hoster | uploadhub.to |  | see MAP.md `unit-95-recheck-batch-17` |
| `UploadscloudCom.java` | hoster | uploadscloud.com |  | see MAP.md `unit-95-recheck-batch-17` |
| `UppItCom.java` | hoster | uppit.com, uppcdn.com |  | see MAP.md `unit-97-recheck-batch-18` |
| `UppomLive.java` | hoster | upbaam.com, upbam.org, uppom.live (+1) |  | see MAP.md `unit-97-recheck-batch-18` |
| `UpvidBiz.java` | hoster | opvid.org, opvid.online, opvid.co (+4) |  | see MAP.md `unit-97-recheck-batch-18` |
| `VDiskCn.java` | decrypter | vdisk.cn |  | see MAP.md `unit-97-recheck-batch-18` |
| `VeeosyncCom.java` | hoster | veeosync.com |  | see MAP.md `unit-97-recheck-batch-18` |
| `VeryfilesCom.java` | hoster | veryfiles.com |  | see MAP.md `unit-97-recheck-batch-18` |
| `VidbmCom.java` | hoster | vedbam.xyz, vidbam.org, vidbm.com (+3) |  | see MAP.md `unit-97-recheck-batch-18` |
| `VidhideCom.java` | hoster | vidhide.com, vidhidepro.com, vidhidehub.com (+26) |  | see MAP.md `unit-97-recheck-batch-18` |
| `VidproNet.java` | hoster | vidpro.net |  | see MAP.md `unit-97-recheck-batch-18` |
| `VipfileCc.java` | hoster | vipfile.cc |  | see MAP.md `unit-97-recheck-batch-18` |
| `VizeyCo.java` | hoster | vizey.co |  | see MAP.md `unit-99-recheck-batch-19` |
| `WnacgOrg.java` | decrypter | wnacg.org |  | see MAP.md `unit-99-recheck-batch-19` |
| `WorldClipsRu.java` | hoster | worldclips.ru |  | see MAP.md `unit-99-recheck-batch-19` |
| `WplikCom.java` | hoster | wplik.com |  | see MAP.md `unit-99-recheck-batch-19` |
| `WuShareCom.java` | hoster | wushare.com |  | see MAP.md `unit-99-recheck-batch-19` |
| `WyslijNet.java` | hoster | wyslij.net |  | see MAP.md `unit-99-recheck-batch-19` |
| `XingyaodiskCom.java` | hoster | xingyaodisk.com, xingyaopan.com |  | see MAP.md `unit-99-recheck-batch-19` |
| `XporniumNet.java` | hoster | xpornium.net |  | see MAP.md `unit-99-recheck-batch-19` |
| `XxxsexzooCom.java` | hoster | xxxsexzoo.com |  | see MAP.md `unit-99-recheck-batch-19` |
| `XyouCom.java` | hoster | xyou.com |  | see MAP.md `unit-99-recheck-batch-19` |
| `YoudboxCom.java` | hoster | youdbox.site, youdboox.com, youdbox.net (+1) |  | see MAP.md `unit-100-recheck-batch-20` |
| `ZovoInk.java` | decrypter | go.zovo.ink, zovo2.top |  | see MAP.md `unit-100-recheck-batch-20` |

## Adult, deferred (0)

Alive domains from positions 251–757 of the census, listed as `Deferred (adult, delegate content filter)` in `MAP.md`.

None left: Wave 12 (`unit-54`..`unit-119` in `MAP.md`) ported or triaged every row.

## Multihosters (1)

Census multihoster services with no FetchDeck plugin that `MAP.md` does not mention.

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `DebridLinkFr2.java` | hoster | debrid-link.fr | 423502 |  |

## Dead in the census, alive on recheck (0)

Failed the 2026-11-30 census but got a 2xx/3xx answer with no challenge marker on the 2026-12-01 recheck (one HTTPS GET, falling back to HTTP, following redirects). "Alive" can still mean a parked or redirected domain, so these need triage.

None left: Wave 12 (`unit-54`..`unit-119` in `MAP.md`) ported or triaged every row.

## Dead in the census, still dead on recheck (537)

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
| `YoukuCom.java` | decrypter | tudou.com | 12357 | census: dns → recheck: unreachable |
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
| `GenericBase64Decrypter.java` | decrypter | vip-files.net | 600947 | census: challenge → recheck: challenge |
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
| `ArchiveOrgCrawler.java` | decrypter | subdomain.archive.org |  | census: dns → recheck: unreachable |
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
| `GenericBase64Decrypter.java` | decrypter | ctvout.buzz |  | census: dns → recheck: unreachable |
| `GenericBase64Decrypter.java` | decrypter | hbrowse.com |  | census: timeout → recheck: unreachable |
| `GenericBase64Decrypter.java` | decrypter | psdkeys.com |  | census: timeout → recheck: unreachable |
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
| `MwdyOrg.java` | hoster | mwdy.org |  | census: challenge → recheck: challenge |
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
| `ThisvidCom.java` | hoster | thisvid.com |  | census: http-403 → recheck: http-403 |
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
| `VivaTvDecrypt.java` | decrypter | tosh.cc.com |  | census: http-404 → recheck: http-404 |
| `VolaFileOrg.java` | decrypter | volafile.org |  | census: http-0 → recheck: unreachable |
| `VudeoWs.java` | hoster | vudeo.ws |  | census: http-0 → recheck: unreachable |
| `VvvvidIt.java` | decrypter | vvvvid.it |  | census: dns → recheck: unreachable |
| `VvvvidIt.java` | hoster | vvvvid.it |  | census: dns → recheck: unreachable |
| `WatchMdhTo.java` | hoster | mdhporn.co, fyxporn.co |  | census: dns → recheck: unreachable |
| `WatchMdhTo.java` | hoster | mdhstream.cc, fyxstream.cc |  | census: dns → recheck: unreachable |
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
| `YourUploadCom.java` | hoster | yucache.net |  | census: timeout → recheck: unreachable |
| `YouWatchOrg.java` | hoster | youwatch.org, sikafika.info, voodaith7e.com (+1) |  | census: dns → recheck: unreachable |
| `ZapiszTo.java` | hoster | zapisz.to |  | census: timeout → recheck: unreachable |
| `ZapuploadTop.java` | hoster | zapupload.top |  | census: dns → recheck: unreachable |
| `ZDFMediathekShorturls.java` | decrypter | maithinkx.de |  | census: http-503 → recheck: http-503 |
| `ZopharNetCrawler.java` | decrypter | roms.zophar.net |  | census: dns → recheck: unreachable |
| `ZtreamhubCom.java` | hoster | ztreamhub.com |  | census: http-0 → recheck: unreachable |
| `ZzupCom.java` | hoster | zzup.com |  | census: dns → recheck: unreachable |
| `ZzupComCrawler.java` | decrypter | zzup.com |  | census: dns → recheck: unreachable |

## Left to yt-dlp (375)

Domains that a yt-dlp extractor handles (`plugins/census/ytdlp-domains.txt`), plus KVS sites, which yt-dlp's generic extractor handles (unit-29).

| Java plugin | Kind | Domains | Tranco | Note |
|---|---|---|---|---|
| `DzenRu.java` | hoster | dzen.ru, zen.yandex.ru | 36 |  |
| `GenericRedirectors.java` | decrypter | youtu.be | 51 |  |
| `ZoomUs.java` | hoster | zoom.us, zoom.com | 59 |  |
| `TiktokCom.java` | hoster | tiktok.com | 63 |  |
| `VimeoCom.java` | hoster | vimeo.com | 84 |  |
| `VimeoComDecrypter.java` | decrypter | vimeo.com | 84 |  |
| `DiskYandexNetFolder.java` | decrypter | disk.yandex.net, yandex.net, yandex.com (+6) | 106 |  |
| `DropboxCom.java` | hoster | dropbox.com | 130 |  |
| `DropBoxComCrawler.java` | decrypter | dropbox.com | 130 |  |
| `ArchiveOrg.java` | hoster | archive.org | 143 |  |
| `ArchiveOrgCrawler.java` | decrypter | archive.org | 143 |  |
| `TumblrCom.java` | hoster | tumblr.com | 151 |  |
| `TumblrComDecrypter.java` | decrypter | tumblr.com | 151 |  |
| `VKontakteRu.java` | decrypter | vk.ru, vk.com, vkontakte.com (+2) | 167 |  |
| `FlickrCom.java` | hoster | flickr.com | 180 |  |
| `FlickrComCrawler.java` | decrypter | flickr.com | 180 |  |
| `SoundcloudCom.java` | hoster | soundcloud.com | 193 |  |
| `SoundCloudComDecrypter.java` | decrypter | soundcloud.com | 193 |  |
| `Ebay.java` | decrypter | ebay.com | 197 |  |
| `BbcCom.java` | hoster | bbc.com, bbc.co.uk | 217 |  |
| `BbcComDecrypter.java` | decrypter | bbc.com | 217 |  |
| `TwitchTv.java` | hoster | twitch.tv | 234 |  |
| `TwitchTvDecrypt.java` | decrypter | twitch.tv | 234 |  |
| `TwitterComShorturls.java` | decrypter | t.co | 256 |  |
| `ImdbCom.java` | decrypter | imdb.com | 269 |  |
| `ImDbCom.java` | hoster | imdb.com | 269 |  |
| `WsjCom.java` | hoster | wsj.com | 329 |  |
| `BilibiliCom.java` | hoster | bilibili.com | 354 |  |
| `BilibiliComDecrypter.java` | decrypter | bilibili.com | 354 |  |
| `OkRu.java` | hoster | ok.ru | 355 |  |
| `OkRuDecrypter.java` | decrypter | ok.ru | 355 |  |
| `DailyMotionCom.java` | hoster | dailymotion.com | 449 |  |
| `DailyMotionComDecrypter.java` | decrypter | dailymotion.com | 449 |  |
| `BloggerCom.java` | decrypter | blogger.com | 521 |  |
| `SlideShareNet.java` | hoster | slideshare.net | 584 |  |
| `SlideShareNetDecrypter.java` | decrypter | slideshare.net | 584 |  |
| `XHamsterGallery.java` | decrypter | xhamster.com, xhamster.xxx, xhamster.desi (+20) | 680 |  |
| `SpiegelDe.java` | decrypter | spiegel.de | 689 |  |
| `BandCampCom.java` | hoster | bandcamp.com | 705 |  |
| `ImgurComGallery.java` | decrypter | imgur.com | 806 |  |
| `ImgurComHoster.java` | hoster | imgur.com | 806 |  |
| `TedCom.java` | decrypter | ted.com | 848 |  |
| `TedCom.java` | hoster | ted.com | 848 |  |
| `XvideosComProfile.java` | decrypter | xvideos.com, xvideos.es, xvideos2.com (+8) | 851 |  |
| `MyspaceCom.java` | decrypter | myspace.com | 874 |  |
| `PornHubComGallery.java` | decrypter | pornhub.com | 899 |  |
| `YoukuCom.java` | decrypter | youku.com | 949 |  |
| `YoukuCom.java` | hoster | youku.com | 949 |  |
| `NtvDe.java` | hoster | n-tv.de | 980 |  |
| `TnaFlixCom.java` | hoster | tnaflix.com | 1043 |  |
| `EPornerCom.java` | hoster | eporner.com | 1054 |  |
| `DouyinCom.java` | hoster | douyin.com, iesdouyin.com | 1063 |  |
| `SpankBangComCrawler.java` | decrypter | spankbang.com, spankbang.party | 1220 |  |
| `RuTubeRu.java` | hoster | rutube.ru | 1228 |  |
| `RuTubeRuDecrypter.java` | decrypter | rutube.ru | 1228 |  |
| `AbcNtAu.java` | decrypter | abc.net.au | 1259 |  |
| `YouPornCom.java` | hoster | youporn.com, youpornru.com, youporngay.com (+1) | 1280 |  |
| `RedTubeCom.java` | hoster | redtube.com | 1324 |  |
| `ThisvidComAlbums.java` | decrypter | thisvid.com | 1328 |  |
| `YouJizzCom.java` | hoster | youjizz.com | 1333 |  |
| `DwCom.java` | decrypter | dw.com | 1377 |  |
| `SxyprnCom.java` | hoster | sxyprn.com | 1474 |  |
| `SxyprnComCrawler.java` | decrypter | sxyprn.com | 1474 |  |
| `Tube8Com.java` | hoster | tube8.com, tube8.es, tube8.fr | 1619 |  |
| `UdemyCom.java` | hoster | udemy.com | 1969 |  |
| `UdemyComDecrypter.java` | decrypter | udemy.com | 1969 |  |
| `Ardmediathek.java` | decrypter | tagesschau.de | 2049 |  |
| `ARDMediathek.java` | hoster | tagesschau.de | 2049 |  |
| `PhotobucketComAlbum.java` | decrypter | photobucket.com | 2159 |  |
| `MixCloudCom.java` | hoster | mixcloud.com | 2391 |  |
| `MixCloudComCrawler.java` | decrypter | mixcloud.com | 2391 |  |
| `RedditComCrawlerRedditMedia.java` | decrypter | redditmedia.com | 2475 |  |
| `RumbleCom.java` | decrypter | rumble.com | 2654 |  |
| `SunoCom.java` | hoster | suno.com, suno.ai | 3021 |  |
| `BrightcoveDecrypter.java` | decrypter | brightcove.com | 3107 |  |
| `NicoVideoJp.java` | hoster | nicovideo.jp | 3114 |  |
| `NicoVideoJpPlaylist.java` | decrypter | nicovideo.jp | 3114 |  |
| `TmzCom.java` | hoster | tmz.com | 3128 |  |
| `RtveEs.java` | hoster | rtve.es | 3216 |  |
| `Ardmediathek.java` | decrypter | ndr.de | 3453 |  |
| `ARDMediathek.java` | hoster | ndr.de | 3453 |  |
| `Ardmediathek.java` | decrypter | ardmediathek.de | 3467 |  |
| `ARDMediathek.java` | hoster | ardmediathek.de | 3467 |  |
| `WistiaCom.java` | hoster | wistia.com | 3663 |  |
| `BrDeMediathekCrawler.java` | decrypter | br.de | 3716 |  |
| `ArtstationCom.java` | hoster | artstation.com | 3739 |  |
| `ArtstationComCrawler.java` | decrypter | artstation.com | 3739 |  |
| `RedbullTv.java` | decrypter | redbull.com | 3757 |  |
| `GenericKalturaVideoPlatformCrawler.java` | decrypter | kaltura.com | 3934 |  |
| `Ardmediathek.java` | decrypter | mdr.de | 4308 |  |
| `ARDMediathek.java` | hoster | mdr.de | 4308 |  |
| `SrfChCrawler.java` | decrypter | srf.ch | 4376 |  |
| `AudioMa.java` | hoster | audiomack.com | 4720 |  |
| `AudioMackComDecrypter.java` | decrypter | audiomack.com | 4720 |  |
| `NewgroundsCom.java` | hoster | newgrounds.com | 4733 |  |
| `NewgroundsComDecrypter.java` | decrypter | newgrounds.com | 4733 |  |
| `ArteMediathekV3.java` | decrypter | arte.tv, arte.fr | 4836 |  |
| `ArteTv.java` | hoster | arte.tv | 4836 |  |
| `BeegCom.java` | hoster | beeg.com | 4847 |  |
| `Tf1Fr.java` | hoster | tf1.fr | 5075 |  |
| `GofileIo.java` | hoster | gofile.io | 5097 |  |
| `GoFileIoCrawler.java` | decrypter | gofile.io | 5097 |  |
| `RaiplayItCrawler.java` | decrypter | raiplay.it, raiplay.tv, rai.it (+3) | 5167 |  |
| `StreamableCom.java` | hoster | streamable.com | 5173 |  |
| `ReverBnationCom.java` | decrypter | reverbnation.com | 5332 |  |
| `ReverBnationComHoster.java` | hoster | reverbnation.com | 5332 |  |
| `BundestagDe.java` | hoster | bundestag.de | 5392 |  |
| `SvtSe.java` | hoster | svt.se | 5488 |  |
| `NinegagCom.java` | hoster | 9gag.com | 5754 |  |
| `RtbfBe.java` | hoster | rtbf.be | 5816 |  |
| `RtbfBeDecrypter.java` | decrypter | rtbf.be | 5816 |  |
| `SrfChCrawler.java` | decrypter | swissinfo.ch | 5900 |  |
| `VivaTv.java` | hoster | mtv.com | 5961 |  |
| `VivaTvDecrypt.java` | decrypter | mtv.com | 5961 |  |
| `ZDFMediathekDecrypter.java` | decrypter | zdfheute.de | 6322 |  |
| `IvooxCom.java` | hoster | ivoox.com | 6411 |  |
| `OnefootballCom.java` | decrypter | onefootball.com, onefootball.tv | 6795 |  |
| `UnknownPornScript5.java` | hoster | pornoxo.com | 6837 |  |
| `LikeeVideo.java` | hoster | likee.video | 6869 |  |
| `Rule34Us.java` | hoster | rule34.us | 7347 |  |
| `GoProCloud.java` | hoster | gopro.com | 7373 |  |
| `GoProCloudDecrypter.java` | decrypter | gopro.com | 7373 |  |
| `BitchuteCom.java` | hoster | bitchute.com | 7483 |  |
| `BitchuteComChannel.java` | decrypter | bitchute.com | 7483 |  |
| `YandexAlbum.java` | hoster | yadi.sk | 7549 |  |
| `EroProfileCom.java` | hoster | eroprofile.com | 7658 |  |
| `EroProfileComGallery.java` | decrypter | eroprofile.com | 7658 |  |
| `GamestarDeCrawler.java` | decrypter | gamestar.de | 8979 |  |
| `CspanOrg.java` | hoster | c-span.org | 9325 |  |
| `OdyseeCom.java` | hoster | odysee.com, lbry.tv | 9612 |  |
| `CoubCom.java` | hoster | coub.com | 10228 |  |
| `CoubComDecrypter.java` | decrypter | coub.com | 10228 |  |
| `ThreeCatCat.java` | decrypter | 3cat.cat | 11725 |  |
| `VivaTvDecrypt.java` | decrypter | cc.com | 11919 |  |
| `IwaraTvCrawler.java` | decrypter | iwara.tv, trollvids.com, iwara.ai | 12508 |  |
| `PornflipCom.java` | hoster | playvids.com | 12792 |  |
| `PornflipComCrawler.java` | decrypter | playvids.com | 12792 |  |
| `PluralsightCom.java` | hoster | pluralsight.com | 13006 |  |
| `PluralsightComDecrypter.java` | decrypter | pluralsight.com | 13006 |  |
| `ManyvidsCom.java` | hoster | manyvids.com | 14000 |  |
| `ManyvidsComCrawler.java` | decrypter | manyvids.com | 14000 |  |
| `SrfChCrawler.java` | decrypter | rts.ch | 14345 |  |
| `VimeoProComDecrypter.java` | decrypter | vimeopro.com | 15226 |  |
| `VivaTvDecrypt.java` | decrypter | southparkstudios.com | 15851 |  |
| `CrackedCom.java` | decrypter | cracked.com | 16356 |  |
| `CrackedCom.java` | hoster | cracked.com | 16356 |  |
| `GettrCom.java` | hoster | gettr.com | 16378 |  |
| `JamendoCom.java` | hoster | jamendo.com, jamen.do | 17730 |  |
| `DrTuberCom.java` | hoster | drtuber.com | 18397 |  |
| `SoundGasmNet.java` | hoster | soundgasm.net | 18958 |  |
| `RozhlasCz.java` | decrypter | rozhlas.cz | 23159 |  |
| `ZDFMediathekDecrypter.java` | decrypter | 3sat.de | 24352 |  |
| `VideopressCom.java` | hoster | videopress.com | 25013 |  |
| `HearthisAt.java` | hoster | hearthis.at | 26627 |  |
| `OnfCa.java` | hoster | nfb.ca | 27007 |  |
| `VocarooCom.java` | hoster | vocaroo.com | 27125 |  |
| `ArdaudiothekDe.java` | decrypter | ardaudiothek.de, ardsounds.de | 28207 |  |
| `RedbullTv.java` | hoster | redbull.tv | 28765 |  |
| `WorldStarHipHopComDecrypter.java` | decrypter | worldstarhiphop.com, worldstar.com | 28949 |  |
| `SrfChCrawler.java` | decrypter | rsi.ch | 29453 |  |
| `NnmT.java` | decrypter | href.li | 29521 |  |
| `GenericRedirectors.java` | decrypter | dai.ly | 29749 |  |
| `PeekVidsCom.java` | hoster | peekvids.com | 36366 |  |
| `MixlrCom.java` | decrypter | mixlr.com | 36928 |  |
| `EmpflixCom.java` | hoster | empflix.com | 37111 |  |
| `YapfilesRu.java` | hoster | yapfiles.ru, yapfiles.com | 37980 |  |
| `ServusCom.java` | hoster | servustv.com, servus.com | 42215 |  |
| `PornboxCom.java` | hoster | pornbox.com | 42313 |  |
| `FuxCom.java` | hoster | 4tube.com | 42703 |  |
| `SexuCom.java` | hoster | sexu.com, sexu.site | 46063 |  |
| `YounowCom.java` | hoster | younow.com | 46531 |  |
| `YounowComChannel.java` | decrypter | younow.com | 46531 |  |
| `ThumbzillaCom.java` | decrypter | thumbzilla.com | 50309 |  |
| `PornflipCom.java` | hoster | pornflip.com | 52583 |  |
| `PornflipComCrawler.java` | decrypter | pornflip.com | 52583 |  |
| `EltrecetvComAr.java` | hoster | eltrecetv.com.ar | 60505 |  |
| `Ardmediathek.java` | decrypter | wdrmaus.de | 62589 |  |
| `ARDMediathek.java` | hoster | wdrmaus.de | 62589 |  |
| `FuxCom.java` | hoster | fux.com | 62994 |  |
| `SlidesliveCom.java` | decrypter | slideslive.com | 64358 |  |
| `BibeltvDe.java` | hoster | bibeltv.de | 78110 |  |
| `KikaDeCrawler.java` | decrypter | kika.de | 80836 |  |
| `ClypIt.java` | hoster | clyp.it | 83541 |  |
| `MojeVideoSk.java` | hoster | mojevideo.sk | 95232 |  |
| `TvigleRu.java` | hoster | tvigle.ru | 95287 |  |
| `HypemCom.java` | decrypter | hypem.com | 95775 |  |
| `DliveTv.java` | hoster | dlive.tv | 102627 |  |
| `ZDFMediathekDecrypter.java` | decrypter | phoenix.de | 102897 |  |
| `Invidious.java` | decrypter | invidious.snopyta.org, invidious.kavin.rocks, invidious.zapashcanon.fr (+9) | 107088 |  |
| `VivaTvDecrypt.java` | decrypter | southpark.de | 124291 |  |
| `OnfCa.java` | hoster | onf.ca | 124974 |  |
| `MovieFapCom.java` | hoster | moviefap.com | 149055 |  |
| `YourUploadCom.java` | hoster | yourupload.com | 160367 |  |
| `ZDFMediathekDecrypter.java` | decrypter | logo.de | 182798 |  |
| `GronkhTv.java` | decrypter | gronkh.tv | 184342 |  |
| `GermanTVChannelMediathek.java` | decrypter | muenchen.tv | 238823 |  |
| `FilemoonSxCrawler.java` | decrypter | filemoon.sx, bysejikuar.com, bysedikamoum.com (+14) | 242277 |  |
| `MochaMy.java` | hoster | mocha.my | 256802 |  |
| `ServusCom.java` | hoster | pm-wissen.com | 260931 |  |
| `RokfinCom.java` | decrypter | rokfin.com | 291516 |  |
| `MagentamusikDe.java` | decrypter | magentamusik.de | 329423 |  |
| `SrfChCrawler.java` | decrypter | rtr.ch | 332141 |  |
| `NonktubeCom.java` | hoster | nonktube.com | 391565 |  |
| `MySpassDe.java` | decrypter | myspass.de | 396169 |  |
| `MySpassDe.java` | hoster | myspass.de | 396169 |  |
| `VivaTvDecrypt.java` | decrypter | nick.de | 460449 |  |
| `MassengeschmackTv.java` | hoster | massengeschmack.tv | 505977 |  |
| `MassengeschmackTvCrawler.java` | decrypter | massengeschmack.tv | 505977 |  |
| `Gaskrank.java` | decrypter | gaskrank.tv | 511466 |  |
| `GaskrankTv.java` | hoster | gaskrank.tv | 511466 |  |
| `HooktubeCom.java` | decrypter | hooktube.com, cinemaphile.com | 521496 |  |
| `Offline.java` | hoster | pornerbros.com, givemegay.com | 530025 |  |
| `Offline.java` | hoster | thisav.com | 566304 |  |
| `DctpTv.java` | hoster | dctp.tv | 731875 |  |
| `Offline.java` | hoster | gounlimited.to | 903764 |  |
| `AdultdeepfakesCom.java` | hoster | adultdeepfakes.com |  | KVS: yt-dlp generic (unit-29) |
| `AnypornCom.java` | hoster | anyporn.com |  | KVS: yt-dlp generic (unit-29) |
| `AnysexCom.java` | hoster | anysex.com |  | KVS: yt-dlp generic (unit-29) |
| `AppleTrailer.java` | decrypter | trailers.apple.com |  |  |
| `AreenaYleFi.java` | decrypter | areena.yle.fi |  |  |
| `BravopornCom.java` | hoster | bravoporn.com |  | KVS: yt-dlp generic (unit-29) |
| `CamwhoresbayCom.java` | hoster | camwhoresbay.com |  | KVS: yt-dlp generic (unit-29) |
| `CamwhoreshdCom.java` | hoster | camwhoreshd.com, cwtvembeds.com |  | KVS: yt-dlp generic (unit-29) |
| `CartoontubeXxx.java` | hoster | cartoontube.xxx |  | KVS: yt-dlp generic (unit-29) |
| `CommonsWikimediaOrg.java` | decrypter | commons.wikimedia.org |  |  |
| `CommonsWikimediaOrg.java` | hoster | commons.wikimedia.org |  |  |
| `DiskYandexNet.java` | hoster | disk.yandex.net, disk.yandex.com, disk.yandex.ru |  |  |
| `FilmBildDe.java` | hoster | film.bild.de |  |  |
| `FrprnCom.java` | hoster | frprn.com |  | KVS: yt-dlp generic (unit-29) |
| `GoogleDrive.java` | hoster | drive.google.com, docs.google.com, drive.usercontent.google.com |  |  |
| `HdtubePorn.java` | hoster | hdtube.porn |  | KVS: yt-dlp generic (unit-29) |
| `JapanWhoresCom.java` | hoster | japan-whores.com |  | KVS: yt-dlp generic (unit-29) |
| `JavbangersCom.java` | hoster | javbangers.com, javwhores.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComCamhubCc.java` | hoster | camhub.cc, camhub.world, camhub.one (+2) |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComCamstreamsTv.java` | hoster | camstreams.tv |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComHomoXxx.java` | hoster | homo.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComThepornbangCom.java` | hoster | porngrey.net |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComThepornbangCom.java` | hoster | thepornbang.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2AbxxxCom.java` | hoster | abxxx.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2FapnadoXxx.java` | hoster | fapnado.xxx, fapnado.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HclipsCom.java` | hoster | hclips.com, videohclips.com, privatehomeclips.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | 3movs.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | ah-me.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | alphaporno.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | bdsmx.tube |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | bigwank.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | bootyexpo.net |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | bravoteens.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | bravotube.net |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | cloudbate.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | cluset.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | donkparty.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | extreme.adult |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | femefun.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | fetishshrine.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | footstockings.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | fpo.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | free4kporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | fullhd.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | fullpornxxx.net |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | gayboystube.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | gayporntube.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | havefunporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | hellporno.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | homemade.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | hotmovs.com, hotmovs.tube |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | justporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | lesbian8.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | maturetubehere.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | megatube.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | mrgay.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | mylust.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | needgayporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | neporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | nudez.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | onlygayvideo.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | ooxxx.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pervertium.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | porndd.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pornditt.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | porndos.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | porndr.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pornicom.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pornwex.tv |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | pornwhite.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | punishbang.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | severeporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | shameless.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | shemale6.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | sheshaft.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | sleazyneasy.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | thegay.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | tubepornclassic.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | upornia.com, upornia.tube |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | urgayporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | vikiporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | vr.pornhat.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | w4nkr.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | wankoz.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | wild-pornstars.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | wowxxx.to, wow.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | x-fetish.tube |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | x-tg.tube |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xhand.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xhand.net |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xxxshake.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | xxxymovies.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | yeswegays.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault.java` | hoster | zbporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2HostsDefault4.java` | hoster | watcherotic.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2NudeyogaNet.java` | hoster | nudeyoga.net |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2TabootubeXxx.java` | hoster | tabootube.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComV2TheclassicpornCom.java` | hoster | theclassicporn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingComWatchpornTo.java` | hoster | watchporn.to |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingFapnowXxx.java` | hoster | fapnow.xxx |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingHdzogCom.java` | hoster | hdzog.com, videohdzog.com, hdzog.tube |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingMypornhereCom.java` | hoster | mypornhere.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingNudogramCom.java` | hoster | nudogram.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingPorntnCom.java` | hoster | porntn.com |  | KVS: yt-dlp generic (unit-29) |
| `KernelVideoSharingShooshtimeCom.java` | hoster | shooshtime.com |  | KVS: yt-dlp generic (unit-29) |
| `KvsDemoCom.java` | hoster | kvs-demo.com |  | KVS: yt-dlp generic (unit-29) |
| `MediaCCCde.java` | decrypter | media.ccc.de |  |  |
| `MediasetplayMediasetIt.java` | hoster | mediasetplay.mediaset.it, mediasetinfinity.mediaset.it |  |  |
| `MilffoxCom.java` | hoster | milffox.com |  | KVS: yt-dlp generic (unit-29) |
| `Music163Com.java` | decrypter | music.163.com |  |  |
| `Music163Com.java` | hoster | music.163.com |  |  |
| `MyMailRu.java` | decrypter | my.mail.ru |  |  |
| `MyMailRu.java` | hoster | my.mail.ru |  |  |
| `Offline.java` | hoster | highstream.tv, clipwatching.com |  |  |
| `OkXxx.java` | hoster | ok.xxx |  | KVS: yt-dlp generic (unit-29) |
| `PerfectgirlsXxx.java` | hoster | perfectgirls.xxx, perfectgirls.net, perfektdamen.co |  | KVS: yt-dlp generic (unit-29) |
| `PlayerBfiOrgUk.java` | hoster | player.bfi.org.uk |  |  |
| `PornbimboCom.java` | hoster | pornbimbo.com |  | KVS: yt-dlp generic (unit-29) |
| `PorngemCom.java` | hoster | porngem.com |  | KVS: yt-dlp generic (unit-29) |
| `PorngoCom.java` | hoster | porngo.com |  | KVS: yt-dlp generic (unit-29) |
| `PornhatCom.java` | hoster | pornhat.com |  | KVS: yt-dlp generic (unit-29) |
| `PorntrexCom.java` | hoster | porntrex.com |  | KVS: yt-dlp generic (unit-29) |
| `Rule34videoCom.java` | hoster | rule34gen.com |  | KVS: yt-dlp generic (unit-29) |
| `Rule34videoCom.java` | hoster | rule34video.com, rule34video.party |  | KVS: yt-dlp generic (unit-29) |
| `Sex3Com.java` | hoster | sex3.com |  | KVS: yt-dlp generic (unit-29) |
| `SexvidXxx.java` | hoster | pornid.xxx |  | KVS: yt-dlp generic (unit-29) |
| `SexvidXxx.java` | hoster | sexvid.xxx |  | KVS: yt-dlp generic (unit-29) |
| `ShaHidMbcNet.java` | hoster | shahid.mbc.net |  |  |
| `ShaHidMbcNetDecrypter.java` | decrypter | shahid.mbc.net |  |  |
| `SunPornoCom.java` | hoster | sunporno.com |  | KVS: yt-dlp generic (unit-29) |
| `TheyarehugeCom.java` | hoster | theyarehuge.com, tryboobs.com |  | KVS: yt-dlp generic (unit-29) |
| `ThothubOrg.java` | hoster | thothub.org, thothub.to |  | KVS: yt-dlp generic (unit-29) |
| `ThreeQVideo.java` | decrypter | playout.3qsdn.com |  |  |
| `TrailersAppleCom.java` | hoster | trailers.apple.com |  |  |
| `TubewolfCom.java` | hoster | tubewolf.com |  | KVS: yt-dlp generic (unit-29) |
| `TvNrkNo.java` | hoster | tv.nrk.no |  |  |
| `TxxxCom.java` | hoster | txxx.com, txxx.me, tubecup.com (+3) |  | KVS: yt-dlp generic (unit-29) |
| `UipornCom.java` | hoster | uiporn.com |  | KVS: yt-dlp generic (unit-29) |
| `VeryfreepornCom.java` | hoster | veryfreeporn.com |  | KVS: yt-dlp generic (unit-29) |
| `VideocelebsNet.java` | hoster | videocelebs.net |  | KVS: yt-dlp generic (unit-29) |
| `VideoFc2ComProfileCrawler.java` | decrypter | video.fc2.com |  |  |
| `VideoGoogle.java` | hoster | video.google.com |  |  |
| `VideoMediasetIt.java` | hoster | video.mediaset.it |  |  |
| `VideosSapo.java` | hoster | videos.sapo.pt |  |  |
| `VidsMySpaceCom.java` | hoster | vids.myspace.com |  |  |
| `VivaTvDecrypt.java` | decrypter | comedycentral.tv |  |  |
| `VivaTvDecrypt.java` | decrypter | southpark.cc.com |  |  |
| `VjavCom.java` | hoster | vjav.com |  | KVS: yt-dlp generic (unit-29) |
| `VxxxCom.java` | hoster | vxxx.com |  | KVS: yt-dlp generic (unit-29) |
| `WatchMdhTo.java` | hoster | fyxxr.to, watchdirty.org, watchdirty.is (+2) |  | KVS: yt-dlp generic (unit-29) |
| `WebcamsbabeCom.java` | hoster | privaterecords.life, private-records.com, webcamvau.com (+1) |  | KVS: yt-dlp generic (unit-29) |
| `WhoreshubCom.java` | hoster | whoreshub.com |  | KVS: yt-dlp generic (unit-29) |
| `XbabeCom.java` | hoster | xbabe.com |  | KVS: yt-dlp generic (unit-29) |
| `XcafeCom.java` | hoster | xcafe.com |  | KVS: yt-dlp generic (unit-29) |
| `XcumCom.java` | hoster | xcum.com |  | KVS: yt-dlp generic (unit-29) |
| `XfreehdCom.java` | hoster | xfreehd.com |  | KVS: yt-dlp generic (unit-29) |
| `XtitsCom.java` | hoster | xtits.com, xtits.xxx |  | KVS: yt-dlp generic (unit-29) |
| `YogapornNet.java` | hoster | yogaporn.net |  | KVS: yt-dlp generic (unit-29) |
| `YoukuCom.java` | decrypter | video.tudou.com |  |  |
| `YourlustCom.java` | hoster | yourlust.com |  | KVS: yt-dlp generic (unit-29) |

## Excluded on purpose (198)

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
