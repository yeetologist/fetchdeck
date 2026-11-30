# FetchDeck Session Handoff — Wave 6 / Phase 4 Checkpoint (Gemini Budget Spent)

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3)
- **Status:** Wave 6 (ADR-028) stopped because the Gemini 4 Neon (Medium) quota ran out during `unit-42`. Under ADR-028, a wave that stops for budget counts as completed. Waves 7 (updates, ADR-029) and 8 (accounts and multihosters, ADR-030) were run in parallel by other sessions, in separate worktrees, and push to the same `main`.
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
- **Catalog size:** 181 plugins (115 hosters, 66 decrypters), up from 15 at the end of Wave 5, plus 2 template-family bundles covering 79 sites.
- **Tests:** 333 workspace tests pass (188 catalog replay tests) and 1 live test is ignored. Every Wave 6 commit got a green CI run.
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
- `unit-42` (partial): HiDrive, Webshare.cz, StackStorage, Filestore, Upload.ee and Zophar. Positions 251–275 still have 15 domains that were never triaged.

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

## Next Steps (in order)
1. When the Gemini quota resets, continue Wave 6 from `unit-43`:
   - triage the 15 untriaged positions in 251–275;
   - then take positions 276+ of `plugins/census/standalone.json`, using the same brief as `unit-42`.
2. Optionally first add binary `http.fetch` and POST downloads. Each is one small plugin-rt or engine unit, and each unblocks skipped hosts. Coordinate with the Wave 8 session, which owns `crates/plugin-rt/src` and `plugins/sdk` while it runs.

## Key References
- [AGENTS.md](AGENTS.md)
- [MAP.md](MAP.md)
- [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-030)
- [GLOSSARY.md](GLOSSARY.md)
- [plugins/census/](plugins/census/)
