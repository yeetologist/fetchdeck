# FetchDeck Session Handoff — Wave 3 / Phase 1 Exit Checkpoint

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3)
- **Progress:** **Phase 1 MVP complete (13/13 units)** — Wave 1 (4/4), Wave 2 (5/5), Wave 3 (4/4)
- **Status:** Wave 3 / Phase 1 exit checkpoint (ADR-010) — ready for user review before Phase 2 planning.
- **Active Mode:** Full ponytail (minimum code, reuse existing modules, zero dead code); auto-commit & push after all gates pass.

## Completed Units & Verification Gates
- **Wave 1 (4/4):** `unit-01-container-crypto` (6), `unit-02-byte-range-chunking` (6), `unit-03-link-parsing-naming` (5), `unit-04-archive-detection` (5) — Java 25 oracle parity + randomized bitmap-oracle invariants.
- **Wave 2 (5/5):** `unit-05-queue-persistence` (4, `turso`), `unit-06-http-download-engine` (7), `unit-07-linkgrabber-service` (3), `unit-08-archive-extractor` (7), `unit-09-plugin-runtime` (9, `rquickjs` + `yt-dlp` fallback).
- **Wave 3 (4/4):**
  - `unit-10-core-controller` (5 core + 1 CLI): `CoreClient` handle over `LocalCore`, scheduler, crash recovery, auto-extract, plugin expansion, `fetchdeck-cli get`.
  - `unit-11-gpui-shell`: `fetchdeck` GPUI desktop window, toolbar, tabs, status bar, clipboard toggle, 3 s bounded shutdown.
  - `unit-12-gpui-views` (11 UI view-model tests): `DataTable` package/file trees, progress bars, Add Links dialog + container drop, Settings form; 10k-row Windows launch verified.
  - `unit-13-e2e-verification` (4 core E2E + 1 CLI E2E):
    - Wired async HTTP `dlc::resolve_key_http` from `AppConfig.dlc_key_service_url` in `LinkGrabberService` / `CoreClient` (ADR-007; no hardcoded JDownloader endpoint or app-ID spoofing).
    - Fixed `fetchdeck-cli get` hang when an item in an archive package fails (`package_archives` cancelled on `DownloadStatus::Failed`; empty-input early return).
    - Verified E2E: DLC HTTP key service + multi-part encrypted `.7z.001/.002` auto-extract with container password; CCF & RSDF container downloads; true pause → restart → `Range:` resume (asserting `Paused` persists across reopen and no byte-0 refetch); decrypter → hoster redirect/custom `Referer`/filename download pipeline; `fetchdeck-cli get` container + multi-part archive + failed-archive exit.
    - ADR-001 hygiene audit clean across `crates/*/src/**` (cleaned 2 `jd.*` doc mentions in `crypto/mod.rs`; only DLC XML v1 format check `header.generator_app == Some("jDownloader")` remains in `dlc.rs`).
    - Windows GPUI smoke launch verified (`fetchdeck.exe`: window titled `FetchDeck`, `fetchdeck.db` created in isolated `FETCHDECK_DATA_DIR`, clean exit code `0` on `WM_CLOSE`).
- **Gates:** `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` (**76/76 passing**), `plugins/` `biome check .` & `bun run build` + fixture drift check passing.

## Known Phase 1 Shortcuts (Documented in Code)
- `crates/core/src/client.rs:269`: `remove()` leaves removed URLs in LinkGrabber's in-memory dedup set until restart.
- `crates/core/src/client.rs:606`: `ByteRangeMap` checkpoints are written on pause/shutdown, not periodically mid-transfer.
- `crates/core/src/client.rs:726`: `ExtractionConfig.smart_subfolder = false` and `delete_archives_after_extract = true` are stored in config but not yet branched in `maybe_extract` (Phase 1 defaults: smart subfolder ON, keep archives ON).
- `crates/ui/src/shell.rs:224`: native file picker has no extension filter; non-containers are reported after selection.
- `crates/ui/src/state.rs`: Settings UI edits the 6 primary fields (`dlc_key_service_url` is honoured by `CoreClient` via `AppConfig` / DB, not yet exposed as a 7th Settings input or CLI flag).
- `crates/plugin-rt/src/host.rs:284`: broken plugin bundles retry on each hot-reload poll.

## Next Milestone (Phase 2 — Out of Scope Until Approved)
Per ADR-003 / ADR-013:
1. Remote HTTP/WS API (`CoreClient` inner `enum { Local, Remote }`) + standalone `fetchdeckd` daemon mode.
2. Account manager & CAPTCHA broker.
3. Optional follow-ups from the shortcut list above (`delete_archives_after_extract` / `smart_subfolder` toggles, `dlc_key_service_url` UI/CLI input, `remove()` dedup cleanup, periodic `ByteRangeMap` checkpoints).

## Key References
- Agent instructions: [AGENTS.md](AGENTS.md)
- Plan & claims: [MAP.md](MAP.md)
- Decisions: [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-016)
- Domain terms: [GLOSSARY.md](GLOSSARY.md)
- CI workflow: [.github/workflows/ci.yml](.github/workflows/ci.yml)
