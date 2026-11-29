# FetchDeck Session Handoff — Wave 4 / Phase 2 Exit Checkpoint

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3)
- **Progress:** **Phase 2 complete (5/5 Wave 4 units)** on top of the Phase 1 MVP (13/13 units): Wave 1 (4/4), Wave 2 (5/5), Wave 3 (4/4), Wave 4 (5/5).
- **Status:** Wave 4 / Phase 2 exit checkpoint. Ready for user review, then Phase 3 direction.
- **Active Mode:** Full ponytail (minimum code, reuse existing modules, zero dead code); auto-commit & push after all gates pass.
- **Workflow used in Wave 4:** an Opus architect/reviewer briefs one unit at a time to Gemini 4 Neon (Medium) via `delegate_task`, reviews the diff, fixes small findings, runs the gates, commits and pauses.

## Completed Units & Verification (Wave 4, ADR-017..022)
- `unit-14-phase1-closeout` (81 tests, +5): the engine reports periodic `ByteRangeMap` checkpoints (≤ 5 s), which are persisted; verified by a restart that resumes with `Range:`. `smart_subfolder` and `delete_archives_after_extract` now take effect, and volumes are deleted only after a successful extract. `dlc_key_service_url` appears as a Settings field and as `get --dlc-key-service`.
- `unit-15-remote-server` (88, +7): `crates/server` adds an `axum` `/v1` router with SSE `GET /v1/events`, constant-time bearer auth, and an owner-only token file. The `fetchdeckd` daemon refuses a non-loopback bind unless explicitly requested. Every route, SSE included, returns 401 without the token, and `PUT config` cannot change `api_bind`.
- `unit-16-remote-client` (95, +7): `CoreClient` is `Local | Remote`. Its SSE pump reconnects with 1 s → 30 s backoff and emits `Resync` on every connect or lag. A parity scenario passes through both Local and Remote. The UI gained `--connect`, an embedded API server, and Serve API settings.
- `unit-17-account-manager` (104, +9): passwords are sealed with ChaCha20-Poly1305 (AAD = account id, key in `secret.key`). Plugins get `login` and per-account jars. Account failover goes invalid → re-login once, quota → next account, then the free resolve. Credentials only reach the plugin whose `manifest.id` matches. The password never appears in the DB file, API, SSE or `Debug` output (verified by string search). The UI has an Accounts tab.
- `unit-18-captcha-broker` (116, +12):
  - Plugins call `ctx.captcha.solve(challenge)`, which supports `image` and `token` challenges. The core queues a `CaptchaRequest`, emits `CaptchaChanged`, and is answered through `solve_captcha` locally or via `GET/POST /v1/captchas[/{id}]` remotely.
  - The plugin deadline is a single slot shared by the QuickJS interrupt and a watchdog that replaces the outer `tokio::time::timeout`. A solve disarms it and re-arms the remaining time. Verified: an answer arrives after more than `call_timeout`, and a busy loop after the solve still times out.
  - Skip, expiry (`captcha_timeout_secs`, default 300) and pause/remove all remove the request through one drop guard. Pause/remove races `resolve`, and the cancelled call drops its plugin instance.
  - Remote test: after a reconnect, a fresh client lists the request and its answer completes the download.
  - UI: a Submit/Skip-only modal for the oldest image challenge, and a status-bar notice with Skip for token challenges.
- **Fixed in review (unit-18):** the UI no longer renders plugin-supplied SVG, since resvg can load local files and SVG is a parser-bomb vector. The CAPTCHA modal can no longer be dismissed by Escape or an overlay click, which used to strand the request until expiry. After Submit/Skip the request is dropped from local state, so the follow-up refresh can't close an unrelated dialog.
- **Gates:** `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` (**116/116 passing**), `cargo build -p fetchdeck-ui`, and in `plugins/` `biome check .` and `bun run build` with no fixture drift. CI runs on Windows, Linux, macOS and the TS plugins.

## Known Shortcuts (Documented in Code — `rg "shortcut:" crates`)
- `crates/ui/src/shell.rs`: the native file picker has no extension filter; non-containers are reported after picking.
- `crates/plugin-rt/src/host.rs`: a broken plugin bundle is retried (and logged) on every hot-reload poll.
- `crates/core/src/client/remote.rs`: Remote `config()` returns the last cached config on transport failure.
- `crates/core/src/client.rs`: in Remote mode, clipboard-monitor toggles made by other clients are seen only after reconnect.

## Known Limits Not Yet Marked in Code (Wave 4 review notes)
- A plugin that fires `ctx.captcha.solve` without awaiting it and then returns leaves the request pending until that plugin's next call or until the core drops it on expiry. Only one solve can be in flight per call.
- The CAPTCHA modal was build-verified and covered by view-model tests, but its live layout was not eyeballed on desktop.
- `captcha_timeout_secs` has no Settings field; it can be changed only via `PUT /v1/config` or the DB.

## Still Open After Wave 4 (Intentionally, from `MAP.md`)
File-picker extension filter, broken-plugin retry on each hot-reload poll, in-process TLS, per-user API auth/scopes, event replay, remote daemon shutdown, live API rebind, CLI account commands, built-in CAPTCHA solver services, persisted plugin sessions, account rotation/load-balancing.

## Next Milestone
Await the user's Phase 3 direction. Candidates are the "still open" list above and the shortcut ledger. No new ADRs or units have been drafted.

## Key References
- Agent instructions: [AGENTS.md](AGENTS.md)
- Plan & claims: [MAP.md](MAP.md)
- Decisions: [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-022)
- Domain terms: [GLOSSARY.md](GLOSSARY.md)
- CI workflow: [.github/workflows/ci.yml](.github/workflows/ci.yml)
