# FetchDeck Session Handoff

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3). Older checkpoints (Waves 6–11): [docs/archive/MAP-history.md](docs/archive/MAP-history.md).

## Wave 12 Checkpoint (UNSUPPORTED.md port, branch `wave-12-port`, 2026-12-01, done)
- **Scope:** the "Dead in the census, alive on recheck", "Never triaged" and "Adult, deferred" tables of the untracked `UNSUPPORTED.md` (brief: untracked `PORT-BRIEF.md`). All three queues are exhausted: `unit-54`..`unit-118` triaged every row, and `unit-119-wave12-records` lists the account-only families and the `Offline.java` rows that were never batched.
- **Outcome:** 66 new catalog plugins, 51 more XFS / YetiShare family sites, new `plugins/lib/kvs.ts` (KVS `function/0/` URL decoder) and `extractLinks` in `plugins/lib/common.ts`. Catalog suite at 349 tests. Every plugin is `replay-only`: the live harness was not run, and many family domains were checked only on their File Not Found page.
- **Workflow:** architect in `../rust-port`; implementers were one Opus (low effort) subagent per category in `../rust-w12-{recheck,never,adult}` (branches `w12-*`, reset to `wave-12-port` after each unit). Units were cherry-picked into `wave-12-port`, family entries were applied by the architect, and each unit is one commit. Merged into `main` and pushed. The `../rust-w12-*` worktrees can be removed.
- **Resume:** no queue is left. Follow-up candidates are in the "Open Work" list of `MAP.md`.

## Known Shortcuts
`rg "shortcut:" crates plugins` lists every documented limit.
