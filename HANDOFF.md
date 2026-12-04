# FetchDeck Session Handoff

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3). Older checkpoints (Waves 6–11): [docs/archive/MAP-history.md](docs/archive/MAP-history.md).

## Upstream Sync Checkpoint (branch `upstream-2026-12-03`, 2026-12-04, merged)
- **Scope:** Pulled the parent mirror (3 bot commits, 2026-11-30..12-03), sorted the changes in [docs/upstream/2026-12-03.md](docs/upstream/2026-12-03.md), and applied the Act tier: imx.to redesign (hoster + gallery), wikifeet `tdata` anchor, viet69 `og:title`, xvideos-profile 350 ms paging, arte geo-block → blocked. All gates are green.
- **Follow-ups:** Candidate tier (CeskaTelevize, ServusCom via yt-dlp; Mixdrop, Fuckingfast, Khinsider, SerienStream, StreamMdh, Voe) is unread; the imx new-layout fixtures are inferred from upstream regexes, not from live pages.

## Wave 14 Checkpoint ("Left to yt-dlp" Port + HLS Downloader, branch `wave-14-ytdlp-port`, 2026-12-02, ready to merge)
- **Scope:** Implemented `preferYtdlp: true` fallback routing (try `yt-dlp` first, fall back to FetchDeck's own plugin when `yt-dlp` is missing or fails), added a pure-Rust HLS/m3u8 downloader (`crates/core/src/engine/hls.rs` with master variant selection, byte ranges, init segments, AES-128, pause/cancel/throttle, checkpoint resume, optional ffmpeg remux), and ported the "Left to yt-dlp" catalog from `UNSUPPORTED.md`.
- **Outcome:** 652 plugin bundles (+198 new bundles from Wave 13's 454), plus shared `plugins/lib/hls.ts`, `plugins/lib/audiomack.ts`, `plugins/lib/sha1.ts` (`sha1Bytes`/`hmacSha1`), and `plugins/lib/tube.ts`. Four new integration replay suites (`ytdlp_a` 56, `ytdlp_b` 53, `ytdlp_c` 15, `ytdlp_k` 71 = 195 tests) plus `crates/core/tests/hls.rs` (2 tests), all 100% green alongside `catalog` (441), `accounts` (102), `multihost` (125), `cargo fmt`, `cargo clippy -D warnings`, `biome check .`, and `smoke-ui.sh`. 10 rows intentionally skipped (dead/410, RTMPE/Blowfish/DASH-split-only, account/DRM-only Udemy, or pseudo-URL stubs).
- **Workflow:** Architect/reviewer on `wave-14-ytdlp-port` in `../rust-ytdlp`; 3 parallel `opencode` (`omniroute/deepseek-v4`) workers in isolated worktrees (plus earlier Claude batches `k-01..k-09`), zero Rust compiles per batch, single wave-end Rust gate pass. Held on `wave-14-ytdlp-port` (not merged into `main`) because `../rust` (`main`) has uncommitted edits from another session.
- **Follow-ups:** Broadcaster decrypters (`ard`, `zdf`, `srgssr`, `viacom`) and `dailymotion` emit direct media links as decrypters and currently bypass `yt-dlp`-first; HLS checkpoint does not guard against mid-pause playlist mutations, resolves relative segments against the pre-redirect URL, and treats any mid-segment control change as pause.

## Wave 13 Checkpoint (Recovered Challenge & API Candidates, branch `wave-13-port`, 2026-12-01, done)
- **Scope:** Fixed `plugins/scripts/census.ts` 403/503 challenge gating (eliminating Cloudflare passive `challenge-platform` false positives on HTTP 200 pages), added `plugins/scripts/recheck-unsupported.ts` to re-probe all 306 `census: challenge` + 965 `Skipped` rows with `svn_trunk` API extraction, recovering 233 rows into `UNSUPPORTED.md`, and triaged/ported all 233 rows (`unit-120`..`unit-140`).
- **Outcome:** 454 plugin bundles (+84 new bundles from Wave 12's 370), plus 38 new XFS / YetiShare / KVS family entries and 3 new multihosters (`comprarpremium`, `contasturbo`, `highway`) and 9 new account-enabled hosters (`extmatrix`, `savetv`, `livemixtapes`, `makinamania`, `fast2share`, `datahu`, `twojplik`, `icerbox`, `ironfiles`). Replay suites at 441 catalog / 102 accounts / 125 multihost tests, 100% green alongside `cargo clippy -D warnings` and `smoke-ui.sh`. All new plugins are `replay-only`.
- **Workflow:** 3 parallel `flash` subagents in isolated `share` worktrees (`biome check .` + `bun run build` per unit; single finish-line Rust compile + full suite). Merged into `main` and pushed.
- **Resume:** `Wave 13 candidates (recovered)` queue is exhausted (0 remaining). Follow-up candidates are in the "Open Work" list of `MAP.md`.

## Wave 12 Checkpoint (UNSUPPORTED.md port, branch `wave-12-port`, 2026-12-01, done)
- **Scope:** the "Dead in the census, alive on recheck", "Never triaged" and "Adult, deferred" tables of the untracked `UNSUPPORTED.md` (brief: untracked `PORT-BRIEF.md`). All three queues are exhausted: `unit-54`..`unit-118` triaged every row, and `unit-119-wave12-records` lists the account-only families and the `Offline.java` rows that were never batched.
- **Outcome:** 66 new catalog plugins, 51 more XFS / YetiShare family sites, new `plugins/lib/kvs.ts` (KVS `function/0/` URL decoder) and `extractLinks` in `plugins/lib/common.ts`. Catalog suite at 349 tests. Every plugin is `replay-only`: the live harness was not run, and many family domains were checked only on their File Not Found page.
- **Workflow:** architect in `../rust-port`; implementers were one Opus (low effort) subagent per category in `../rust-w12-{recheck,never,adult}` (branches `w12-*`, reset to `wave-12-port` after each unit). Units were cherry-picked into `wave-12-port`, family entries were applied by the architect, and each unit is one commit. Merged into `main` and pushed. The `../rust-w12-*` worktrees can be removed.
- **Resume:** no queue is left. Follow-up candidates are in the "Open Work" list of `MAP.md`.

## Known Shortcuts
`rg "shortcut:" crates plugins` lists every documented limit.
