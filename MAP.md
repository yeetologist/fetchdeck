# FetchDeck Map

**Repository:** `https://github.com/yeetologist/fetchdeck` (GPLv3). Waves 1–12 are done; every unit row (`unit-01`..`unit-119`, `upd-*`, `acc-*`, `mh-*`, `f-*`, `cs-*`, `ha-*`, `ui-*`) and the per-wave notes are in [docs/archive/MAP-history.md](docs/archive/MAP-history.md). ADRs: [DECISIONS.md](DECISIONS.md).

A new wave adds its section and unit table here; move it to the archive once the wave is merged.

## Wave 13 — Recovered Challenge & API Candidates (branch `wave-13-port`)

| Unit | Status | Scope / Notes |
|---|---|---|
| `unit-120-wave13-census` | `done (2026-12-01)` | Fixed `census.ts` 403/503 challenge gating, added `recheck-unsupported.ts`, recovered 233 rows (148 challenge false-positives, 1 challenge API-only, 63 skipped API-backed, 21 skipped bot-wall now ok) into `UNSUPPORTED.md`. |
| `unit-121-w13-a-00` | `done (2026-12-01)` | Slice A Batch 0 (`replay-only`). Ported (10): `box`, `box-folder`, `mediafire-folder`, `furaffinity`, `furaffinity-crawler`, `gamebanana`, `topky`, `elitebabes`, `filesfm`, `filesfm-folder`. Skipped (6): `pixiv.net` (internal URLs/reCAPTCHA login), `rule34.xxx` (API key + 403 wall), `f95zone.to` (login-only dummy), `livestream.com` (hoster+decrypter, discontinued → vimeo), `vidyard.com` (yt-dlp). |
| `unit-122-w13-b-00` | `done (2026-12-01)` | Slice B Batch 0 (`replay-only`). Ported (11): `abdl`, `anonfilesnew`, `comprarpremium`, `bestfile`, `bigwarp`, `datanodes`, + 5 XFS (`apkadmin.com`, `beatexs.com`, `cloubix.com`, `dailyuploads.net`, `daofile.com`). Skipped (1): `dbree.org` (redirected/changed + JS bot challenge). |
| `unit-123-w13-a-01` | `done (2026-12-01)` | Slice A Batch 1 (`replay-only`). Ported (10): `wallhaven`, `modthesims`, `pasted`, `jpgchurch`, `sextvx`, `turboimagehost`, `getcomics`, `jizzbunker`, `dirtyship`, `sexhd`. Skipped (2): `hog.tv` (403 Cloudflare on video pages), `picdrop.com` (requires HTTP PUT). |
| `unit-124-w13-b-01` | `done (2026-12-01)` | Slice B Batch 1 (`replay-only`). Ported (8): `easyupload-us`, `flyfile`, `freedl`, + 4 XFS (`dupload.net`, `fileaxa.com`, `hd-vk.com`, `hxfile.co`), + 1 YetiShare (`iceyfile.com`). Skipped (4): `groovesharing.com` (maintenance/CF403), `heroupload.com` (hijacked/NXDOMAIN), `hexload.com` (reCAPTCHA v3 + fake 200), `tanix.net` (CF403 redirect). |
| `unit-125-w13-b-02` | `done (2026-12-01)` | Slice B Batch 2 (`replay-only`). Ported (8): `keepshield`, `kenfiles.com` (XFS), + 6 KVS (`faapy.com`, `freepornvideos.xxx`, `katestube.com`, `x-video.tube`, `xgroovy.com`, `xmegadrive.com`). Skipped (4): `imgcubby.com` (changed/redirect), `jioupload.com` (migration/dead), `fapbox.com` and `nakedtube.com` (cam affiliate). |
| `unit-126-w13-a-02` | `done (2026-12-01)` | Slice A Batch 2 (`replay-only`). Ported (11): `hdporn92`, `ilikecomix`, `gedecomix`, `androidfilehost`, `vexfile`, `mods-to`, `ufile`, `subsource`, `subsource-crawler`, `recordbate`, `rmz`. Skipped (2): `freetp.org` (Turnstile gate/403), `bestcam.tv` (HLS-only). |
| `unit-127-w13-b-03` | `done (2026-12-01)` | Slice B Batch 3 (`replay-only`). Ported (10): 4 KVS (`xozilla.com`, `xxbrits.com`, `alotporn.com`, `pervclips.com`), 6 XFS (`mega4upload.net`, `megadb.net`, `miravd.com`/`miravid.club`, `mwdy.cc`, `okprime.site`). Skipped (2): `mylink.vc` (dead/changed), `nippyfile.com` (redirected/changed). |
| `unit-128-w13-b-04` | `done (2026-12-01)` | Slice B Batch 4 (`replay-only`). Ported (9): `pixiv-sketch`, `ponyfm`, `pornktube`, + 2 KVS (`porn00.org`, `pornalin.com`), + 2 XFS (`rarlink.com`, `streamruby.com`), + 2 YetiShare (`shareplace.org`, `sharing.wtf`). Skipped (3): `pietsmiet.de` (HLS-only/404 API), `readallcomics.com` (changed beyond ref), `sextube-6.com` (HLS + Anubis PoW). |
| `unit-129-w13-a-03` | `done (2026-12-01)` | Slice A Batch 3 (`replay-only`). Ported (10): `icedrive`, `icedrive-folder`, `scnlog`, `scene-rls-nfo`, `krakenfiles`, `krakenfiles-folder`, `generic-base64`, `porn3dx`, `upstore`, `lhtranslation`. Skipped (4): `streamcash.to` (HLS-only), `psa.wf` (unimplemented btcut step), `sexyandfunny.com` (changed to WP), `ivpaste.com` (truncated HTML). |
| `unit-130-w13-b-05` | `done (2026-12-01)` | Slice B Batch 5 (`replay-only`). Ported (10): `perverzija`, `uploadcafe`, `uploadg`, + 7 XFS (`10gb.download`, `thefileslocker.net`, `turbovid.me`, `ubiqfile.com`, `up-4ever.net`, `uploadrar.com`, `uploady.io`). Skipped (2): `chickswithdicks.video` (expired/parked), `tubechica.com` (cam affiliate). |
| `unit-131-w13-c-00` | `done (2026-12-01)` | Slice C Batch 0 (`replay-only`). Ported (3): `upskirttv`, `mangadex`, `extmatrix` (with `accounts.rs`). Skipped (11): `cnet.com` (412 Fastly bot wall), `orf.at` (yt-dlp), `500px.com` (hoster+crawler, v1 API retired), `literotica.com` (TextDownloader-only), `girlswithmuscle.com` and `reactor.cc` (Anubis PoW), `vidara.to` (HLS-only), `metartnetwork.com`/`metart.com` (reCAPTCHA v2 account-only). |
| `unit-132-w13-b-06` | `done (2026-12-01)` | Slice B Batch 6 (`replay-only`, Slice B complete). Ported (7): `videofloppy`, `vinovo`, `zerofs`, `vipr.im` (XFS), + 3 KVS (`sexcams-24.com`/`webcamsbabe.com`, `xerotica.com`, `x-x-x.tube`). Skipped (1): `wickedsick.tv` (HTTP 503). |
| `unit-133-w13-c-01` | `done (2026-12-01)` | Slice C Batch 1 (`replay-only`). Ported (4): `savetv` (with `accounts.rs`), `livemixtapes` (with `accounts.rs`), `firestream`, `chip` (`chip.eu`/`chip.asia`). Skipped (9): `put.io` (requires HTTP PUT), `wunschgutschein.de` (mutating voucher/SPA), `onlinetvrecorder.com` (raw IP only), `freedisc.pl` (hoster+folder, geo-blocked 404), `sexart.com`/`alsscan.com`/`metartx.com` (MetArt reCAPTCHA v2 account-only), `puls4.com` (migrated to joyn.at). |
| `unit-134-w13-a-04` | `done (2026-12-01)` | Slice A Batch 4 (`replay-only`). Ported (7): `makinamania` (+ `accounts.rs`), `rappersin`, `stream-mdh`, `fast2share` (+ `accounts.rs`), `webmshare`, `hotpornfile`, `girlsreleased`. Skipped (5): `boysfood.com` (cam aggregator), `canna-power.to` (binary PNG CAPTCHA), `bc.vc` (dead/NXDOMAIN), `ponselharian.com` (WP/anti-bot), `fc.lc` (multi-step ad wall/dead). |
| `unit-135-w13-c-02` | `done (2026-12-01)` | Slice C Batch 2 (`replay-only`). Ported (1): `datahu` (+ `accounts.rs`). Skipped (11): 9 MetArt domains (reCAPTCHA v2 account-only), `zbigz.com` (reCAPTCHA v2 login), `hqmaturetube.com` (Cloudflare 403). |
| `unit-136-w13-c-03` | `done (2026-12-01)` | Slice C Batch 3 (`replay-only`). Ported (1): `contasturbo` (multihoster). Skipped (12): `app.frame.io` (v2 retired), `audiomack.com` (yt-dlp), `baixarpremium.net` (login image CAPTCHA), `bigfile.cc` and `fbjav.net` (parked), `cboxera.com` (login reCAPTCHA), `chauthanh.info` (hoster+crawler, CF403), `cloud.mail.ru` (challenge gate), `dailyleech.com` and `filebit.pl` (async polling contract), `doublej.net.au` (redesigned/HLS). |
| `unit-137-w13-c-06` | `done (2026-12-01)` | Slice C Batch 6 (`replay-only`). Ported (1): `twojplik` (+ `accounts.rs`). Skipped (5): `up4stream.com` (parked), `uploader.jp` (hoster+folder, CF403), `vine.co` (discontinued), `wunschgutschein.at` (mutating voucher/SPA). |
| `unit-138-w13-c-05` | `done (2026-12-01)` | Slice C Batch 5 (`replay-only`). Ported (1): `sexcom`. Skipped (12): `lovehairy.com` (MetArt), `oboom.io` (repurposed), `offcloud.com` (unimplemented), `pan.baidu.com` (broken login), 3 captcha solvers (`anti-captcha.com`, `captchas.io`, `2captcha.com`), `prefiles.com` (CF403), `SexCom.java` (superseded), `simply-debrid.com` (SPA), `simply-premium.com` (HighWayCore), `swiftload.io` (parked/HLS). |
| `unit-139-w13-a-05-c04` | `done (2026-12-01)` | Slice A Batch 5 + Slice C Batch 4 (`replay-only`, Wave 13 queue exhausted). Ported (6): `dancehallarena`, `highway` (multihoster), `icerbox-folder`, `icerbox` (+ `accounts.rs`), `ironfiles` (+ `accounts.rs`), `k2s-folder`. Skipped (9): `playhydrax.com` (AES-CTR segments/CF403), `4share.vn` (broken API/reCAPTCHA), `freediscussions.com` (Usenet), `player.imcontent.me` (HLS-only), `imdb.com` (AWS WAF 202), `joinpeertube.org` (yt-dlp), `leechall.io` (hCaptcha login), `mais.uol.com.br` (HLS-only), `goddessnudes.com` (MetArt). |

## Open Work (candidates, wait for the user's direction)

**Engine / plugin runtime**
- Binary `http.fetch` (image CAPTCHAs: XFS image variant, FastShare, Nitroflare legacy, uloz.to, …), POST-body downloads (Upfiles, ZMags, Smash refresh) and a no-follow fetch option (`getshared`).
- Host crypto helper (MD5 / SHA-1 / PBKDF2 / RSA): unblocks MEGA login + MAC check, sendspace, webshare.
- CAPTCHA on login through the broker (filefactory); broken-plugin retry on every hot-reload poll; file-picker extension filter.

**Catalog**
- TurboBit (+47 aliases) and hitfile: hCaptcha / reCAPTCHA + wait, broker-solvable like `flyfiles`.
- XFS http option (filedd, loadstar); offline markers for upload.tn, xdisk.site; k2s.cc; move `camwhores` / `baddiesonly` onto `lib/kvs.ts`; povr.com may fit `badoinkvr`.
- Domain-scoped accounts for the XFS / YetiShare families; account-only sites (Wave 6 skips, the `unit-119` list); password-protected shares.
- Every catalog plugin is `replay-only`: add real links to `LIVE_TEST_LINKS` / `plugins/live-links.txt`; live-link test history; in-app plugin catalog.

**Accounts / multihosters**
- Server-side transfer polling (rpnet, rapidb, storageportal, pliko, fakirdebrid, uploadedpremiumlink, zapiszse; dailyleech, filebit need a contract change); HTML-scraped host lists (deepbrid, linksvip).
- OAuth device-code / PIN logins; AllDebrid delayed links, TorBox readiness, Premiumize queue hosts; per-host traffic and chunk limits; `QuotaExhausted` auto-clear; `fetchdeck-cli accounts --connect`; a live account harness (no login is verified against a real account).

**Server / features**
- In-process TLS, per-user API auth / scopes, event replay, remote daemon shutdown, live API rebind, remote shutdown-when-done.
- Click'n'Load package name + passwords and a live listener toggle; table editors for rules / schedule / proxies; sealed proxy credentials.
- Solvers: traffic through the proxy, reCAPTCHA v3 / enterprise, solve feedback, more services (azcaptcha, captchas.io, cheapcaptcha); none verified against a real key.

**Won't do:** account rotation / load-balancing (ADR-030); Swing/Synthetica UI, `svn_utils`, MyJDownloader, UPnP reconnect, IRC chat, EventScripter, 1-to-1 Java plugins (ADR-003).
