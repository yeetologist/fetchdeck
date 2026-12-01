# FetchDeck Session Handoff

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3). Older checkpoints (Waves 6–11): [docs/archive/MAP-history.md](docs/archive/MAP-history.md).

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
