# FetchDeck Session Handoff — Wave 6 / Phase 4 Closed (Standalone Census Exhausted)

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3)
- **Status:** Wave 6 (ADR-028) is closed. Gemini ran `unit-26`..`unit-42` until its quota ran out. opencode `omniroute/deepseek-v4` (`variant: high`) then ran `unit-43`..`unit-53`, which triaged every remaining non-adult domain of the 757-domain standalone census. Waves 7–11 ran in parallel in other sessions and worktrees and push to the same `main`.

## Wave 12 Checkpoint (UNSUPPORTED.md port, branch `wave-12-port`, 2026-12-01, done)
- **Scope:** the "Dead in the census, alive on recheck", "Never triaged" and "Adult, deferred" tables of the untracked `UNSUPPORTED.md` (brief: untracked `PORT-BRIEF.md`). All three queues are exhausted: `unit-54`..`unit-118` triaged every row, and `unit-119-wave12-records` lists the account-only families and the `Offline.java` rows that were never batched.
- **Outcome:** 66 new catalog plugins, 51 more XFS / YetiShare family sites, new `plugins/lib/kvs.ts` (KVS `function/0/` URL decoder) and `extractLinks` in `plugins/lib/common.ts`. Catalog suite at 349 tests. Every plugin is `replay-only`: the live harness was not run, and many family domains were checked only on their File Not Found page.
- **Workflow:** architect in `../rust-port`; implementers were one Opus (low effort) subagent per category in `../rust-w12-{recheck,never,adult}` (branches `w12-*`, reset to `wave-12-port` after each unit). Units were cherry-picked into `wave-12-port`, family entries were applied by the architect, and each unit is one commit. Not pushed and not merged into `main`: the user merges. The three worktrees can be removed after the merge.
- **Resume:** no queue is left. Follow-up candidates are at the end of the `unit-119` row in `MAP.md` (TurboBit / hitfile with broker CAPTCHA, an XFS http option for filedd / loadstar, offline markers for upload.tn / xdisk.site, k2s.cc, moving `camwhores` / `baddiesonly` onto `lib/kvs.ts`).

## Wave 6 Close-Out (units 43–53, 2026-11-30 → 2026-12-01)
- **Outcome:** 86 more plugins, for 267 catalog hosters + decrypters in total (169 + 98). Notable additions: OneDrive and Google Photos public shares, Filer.net, Alfafile, AkiraBox family (filearn.top, uploadzap, upload.city), MultiUp, MirrorAce, 4sync, Emload/Jumploads, Hostr, kShared, MountFile, Free.fr transfert. 709 workspace tests. Every unit passed the Section 6 gates and the live harness (9 pass / 2 FileDitch blocked).
- **Content-filter workaround:** that model's provider route rejects adult content with HTTP 400 `data_inspection_failed`, even content that only shows up in repo files it reads. So the implementer worked in a sparse worktree, `../rust-w6` (branch `wave-6-batch`). It leaves out `MAP.md`, `plugins/census`, `plugins/dist`, `catalog.rs` and 56 adult plugin folders, and tests went into a temporary `catalog_batch.rs`. The reviewer copied each unit into `rust/`, appended the tests to `catalog.rs`, and ran the full gates there. Nothing was renamed or disguised.
- **Deferred:** about 170 adult domains from positions 251–757, each listed in its MAP row as `Deferred (adult, delegate content filter)`. They need an implementer whose route does not filter adult content.
- **Review fixes worth repeating:**
  - When extending a shared plugin (`akirabox`), keep its existing hosts on their existing path; the delegate cannot see their tests.
  - Token CAPTCHAs (reCAPTCHA/hCaptcha/Turnstile) are not a skip reason, because the broker solves them.
  - A POST that returns a page holding a GET link is fine.
  - Re-run `biome check` yourself; delegates sometimes report it clean when it is not.
  - Regex overlap with the Java reference: about half of each plugin's regexes match page markup the same way the reference does. That is the same baseline as earlier units, but legacy fallback chains copied from the reference get trimmed in review.
- **Workflow:** an Opus architect/reviewer briefs Gemini one unit at a time through `delegate_task` (shared checkout). The reviewer then:
  1. checks the diff and anonymisation;
  2. runs the gates and the live harness;
  3. updates `MAP.md`;
  4. pulls with `--rebase`, because other sessions push to the same `main`;
  5. commits and pushes.

## Wave 10 / Phase 8 Checkpoint (ADR-032, done)
- Ran in worktree `../rust-features` (branch `wave-10-features`, pushed as `HEAD:main`) next to the Wave 6, 9 and 11 sessions; opencode `omniroute/deepseek-v4` (`variant: high`) implemented, Opus planned each unit, reviewed and ran the gates. Scope came from a grilling session with the user (Rust features that do not touch `plugins/`).
- **Outcome:** `f-01` Click'n'Load (`127.0.0.1:9666`, `jk` in a bare QuickJS context), `f-02` folder watch, `f-03` hoster rules, `f-04` scheduler, `f-05` keep-awake + shutdown when done, `f-06` per-domain HTTP/SOCKS5 proxies for the engine and plugins, `cs-01`/`cs-02` 8 CAPTCHA solver services configured as accounts. 671 workspace tests; every unit passed the Section 6 gates and the live harness (9 pass / 2 FileDitch blocked).
- **Review fixes worth repeating:** an armed shutdown must only fire after a transfer *ends*, never after a pause or cancel (regression test in `tests/power.rs`); keep OS power guards on one dedicated thread.
- **Resume point:** none, the unit list and the solver pool are done. Candidates: the "Still open after Wave 10" list in `MAP.md`.

## Wave 11 / Phase 9 Checkpoint (ADR-033, list done)
- Ran in worktree `../rust-hostaccounts` (branch `wave-11-host-accounts`, pushed as `HEAD:main`) next to the Wave 6 and Wave 10 sessions; opencode `omniroute/deepseek-v4` (`variant: high`) implemented `ha-01`..`ha-04`, Opus reviewed. Scope came from a grilling session with the user (template families deferred, CAPTCHA-on-login skipped, free accounts use the free path, stale session → `invalid`).
- **Outcome:** 17 of 23 premium-capable catalog hosters have `login` and a premium path (Pixeldrain, pCloud, Rapidgator, WeTransfer, 1fichier, Sankaku, DepositFiles, Model-Kartei, Nitroflare, UploadHaven, Filestore, Cyberfile, Emload, Alfafile, Old-Games, Filer, Jumploads); 68 replay tests in `tests/accounts.rs`, free `catalog.rs` tests unchanged. Every unit passed the Section 6 gates and the live harness (9 pass / 2 FileDitch blocked).
- **Review fixes worth repeating:** `invalid` only after a definite credential rejection, never after the credentials were accepted and a later page looks wrong; daily caps are plain errors, not `quota`; reuse `plugins/lib` helpers (`bytesToBase64`, `utf8Bytes`, `cookieHeader`) instead of new copies.
- **Resume point:** none, the list is done. Candidates: the "Still open after Wave 11" list in `MAP.md` (host crypto for mega / sendspace / webshare, domain-scoped family accounts, CAPTCHA-on-login via the broker).

## Wave 9 / Phase 7 Checkpoint (ADR-031, pool exhausted)
- Ran in worktree `../rust-multihost` (branch `wave-9-multihost`, pushed as `HEAD:main`) next to the Wave 6 and Wave 10 sessions. Opus reviewed; opencode `omniroute/deepseek-v4` (`variant: high`) implemented `mh-01`..`mh-07`.
- **Outcome:** 52 census multihoster services triaged in Tranco order, 22 `multihost` plugins written (27 with Wave 8), 112 replay tests in `crates/plugin-rt/tests/multihost.rs`. Each unit passed the Section 6 gates and the live harness (9 pass / 2 FileDitch blocked).
- **Review fixes worth repeating:** only an exact credential rejection may return `invalid` (never a broad /invalid/ match, a 5xx, an IP ban or an unparsable reply), and a stale-session check must match only the stale-session answer. A PostToolUse edit hook reformats `.ts` with tabs, so run `biome format --write` after hand edits.
- **Resume point:** none, the pool is done. Candidates: the "Still open after Wave 9" list in `MAP.md` (transfer polling for seven services, dailyleech/filebit contract changes, scraped host lists).

## Outcome
- **Catalog size:** 267 plugins (169 hosters, 98 decrypters), up from 15 at the end of Wave 5, plus 2 template-family bundles covering 79 sites. At the Gemini checkpoint (`unit-42`) it was 181.
- **Tests:** 709 workspace tests pass and 1 live test is ignored (333 at the Gemini checkpoint).
- **Live links:** the user's 11 links still give 9 pass and 2 blocked (FileDitch PoW gate) after every unit.

## Units (details in `MAP.md`, Wave 6 table)
- `unit-26-plugin-wait`:
  - Adds `ctx.wait(seconds)`, limited to (0, 600]. The call deadline is paused while it waits, as with `captcha.solve`.
  - Adds `plugins/scripts/census.ts` (DNS + HTTP + fingerprint).
- `unit-27-yetishare` and `unit-28-xfilesharing`:
  - Shared `plugins/lib/{yetishare,xfilesharing}.ts`. One bundle per family covers 21 YetiShare domains (cyberfile is now a thin wrapper) and 58 XFS domains (176 hosts).
  - XFS reads the digit "code" CAPTCHA itself and sends reCAPTCHA/hCaptcha to the broker.
  - Replay can now match POST bodies (`bodyContains`).
- `unit-29-kvs` was skipped: the yt-dlp generic extractor already handles `kt_player`. `unit-30-adlinkfly` was skipped: none of its sites are alive.
- `unit-31-standalone-census`:
  - 1972 candidates.
  - Excluded: ytdlp, template, multihoster, catalog, usenet, captcha-solver and no-domain entries.
  - 757 live domains remain, ranked by Tranco.
  - `plugins/census/ytdlp-domains.txt` is built from yt-dlp 2026.11.23 `_VALID_URL`s plus extractor-name matches.
- `unit-32`..`unit-41` cover Tranco positions 1–250, triaged 25 at a time. Notable plugins:
  - one `redirector` for 40+ short-link domains;
  - Rapidgator, 1fichier, DepositFiles, Nitroflare, UploadHaven, FileFactory, Sendspace and Streamtape;
  - WeTransfer, SwissTransfer, Smash, transfer.it, SendGB, Filemail and Hightail;
  - pCloud, Koofr, Gigafile, Jumpshare, Workupload, FEX, VikingFile, CTFile and IPFS;
  - image and gallery hosts.
- `unit-42` (partial): HiDrive, Webshare.cz, StackStorage, Filestore, Upload.ee and Zophar.
- `unit-43`..`unit-53` (opencode): the rest of the census, positions 251–757 (alphabetical from about 478, where Tranco ranks end). Non-adult sites only; see the close-out above.

## Triage Rules Applied (every batch)
A site is skipped, with the reason recorded in `MAP.md`, when it:
- is supported by yt-dlp;
- is discontinued;
- needs an account or is paid (left for ADR-030);
- has a JS-eval/signed/DRM/HLS-only flow;
- has a POST-only download;
- has an image CAPTCHA;
- sits behind a bot wall (ADR-023);
- changed beyond the Java reference;
- is an aggregator or ad-wall shortener.

## Known Gaps Found in Wave 6
- **Image CAPTCHAs:** `http.fetch` returns lossy UTF-8 text only, so plugins cannot fetch an image CAPTCHA. Affected: XFS image variant, FastShare, Nitroflare legacy. Fix: a binary/base64 response mode in `crates/plugin-rt/src/net.rs`.
- **POST-only downloads:** `ResolvedDownload` is GET-only. Affected: Upfiles, ZMags, Smash single-file refresh.
- **Password-protected shares:** skipped everywhere.
- **`replay-only`:** every Wave 6 plugin is tested against anonymised fixtures modelled on the Java flow. None is verified against a real file link. Adding real links to `LIVE_TEST_LINKS` / `plugins/live-links.txt` is the only way to catch markup drift.
- **Census:** it is a single point-in-time check, so domains that were slow or briefly down were marked dead. The yt-dlp domain list is a heuristic: it misses some extractors, and a few name matches may be false positives.

## Known Shortcuts (Documented in Code — `rg "shortcut:" crates plugins`)
Unchanged from Wave 5: no MEGA MAC, no file-picker filter, broken-plugin retry on every hot-reload poll, Remote config cache fallback, remote clipboard toggle seen only after reconnect. Waves 7 and 8 add their own; see their rows in `MAP.md`.

## Next Steps (candidates, wait for the user's direction)
1. Binary `http.fetch` and POST-body downloads. Each is one small plugin-rt or engine unit, and each unblocks hosts skipped for an image CAPTCHA or a POST file body: XFS image variant, FastShare, uloz.to, grabitshare, tropicshare, titulky, edisk, axfc, download.gg, megawrzuta, gigabaza, Upfiles, ZMags. Add a no-follow fetch option at the same time; `getshared` reads up to 8 MB just to learn its redirect.
2. The deferred adult domains, with an implementer whose route does not filter adult content. The MAP rows from `unit-43` on list them.
3. Real links in `LIVE_TEST_LINKS` for the higher-value `replay-only` plugins (OneDrive, Google Photos, Filer, Alfafile, MultiUp).
4. Remove the `../rust-w6` worktree once it is no longer needed (`git worktree remove ../rust-w6`).

## Key References
- [AGENTS.md](AGENTS.md)
- [MAP.md](MAP.md)
- [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-033)
- [GLOSSARY.md](GLOSSARY.md)
- [plugins/census/](plugins/census/)
