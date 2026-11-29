# FetchDeck Session Handoff — Wave 2 Checkpoint

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3)
- **Progress:** Wave 1 complete (4/4) + Wave 2 complete (5/5 + ponytail cleanup)
- **Status:** Wave 2 checkpoint (ADR-010) — stop for user review before starting Wave 3.
- **Next Unit (after approval):** `unit-10-gpui-shell`
- **Active Mode:** Full ponytail (minimum code, reuse existing modules, zero dead code); auto-commit & push after all gates pass.

## Completed Units & Gates
- `unit-01-container-crypto`: done — 6/6 tests (Java 25 oracle parity)
- `unit-02-byte-range-chunking`: done — 6/6 tests (Java 25 oracle + 200-round bitmap-oracle invariants)
- `unit-03-link-parsing-naming`: done — 5/5 tests
- `unit-04-archive-detection`: done — 5/5 tests (Java 25 oracle parity)
- `unit-05-queue-persistence`: done — 4/4 async `turso` tests
- `unit-06-http-download-engine`: done — 7/7 async mock-server tests (unified single/multi-chunk transfer)
- `unit-07-linkgrabber-service`: done — 3/3 async tests (concurrent probe, container ingest, clipboard watcher)
- `unit-08-archive-extractor`: done — 7/7 tests (`extract::unpack::extract_set`: ZIP/7z pure Rust incl. split volumes & AES, `7z` CLI fallback, password trial, Zip-Slip refusal, rollback, skip-existing)
- `unit-09-plugin-runtime`: done — 9/9 tests (`fetchdeck_plugin_rt::QuickJsHost`)
- `fetchdeck-cli`: 2/2 CLI tests
- **Total:** `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` (**54/54 passing**), `plugins/` `biome check .` & `bun run build` passing.

## Wave 2 Notes for Review
- **Plugin sandbox:** one `rquickjs` runtime per plugin, 64 MiB / 30 s per call (rebuilt after timeout or OOM); host API is `http.fetch` (http/https, GET/POST/HEAD, ≤10 redirects, per-plugin in-memory cookie jar, 8 MiB body cap, loopback/private/link-local blocked after DNS and on redirects) plus `log.*`. Limits live in `HostConfig` (defaults = production policy; tests relax them).
- **Routing:** manifest `urlPatterns` (Rust regex) prefilter, then JS `canHandle`; first bundle by file name wins, duplicate ids ignored.
- **Hot reload:** `QuickJsHost::watch` polls `plugins/dist/*.js` mtimes every 2 s; a bundle that fails to reload keeps its old version.
- **`yt-dlp` fallback:** `-J --no-playlist -f b` for `check_online` / `resolve_download` when no hoster plugin matches (60 s timeout).
- **Build:** `bun run build` writes `plugins/dist/<folder>.js` and `crates/plugin-rt/tests/fixtures/<fixture>.js` (committed). The Rust CI job now installs bun, builds, and fails on fixture drift (ubuntu).
- **Security fix:** `sanitize_entry_path` now rejects Windows drive prefixes inside path segments (`foo/C:x`).
- **Not yet wired:** plugin host and extractor are not connected to the LinkGrabber / download engine — that is Wave 3 (`CoreClient`, ADR-013).
- **CLI extractor:** `7z` only (ADR-008 updated; `unrar`/`unar` dropped as untestable). `yt-dlp` runs with `--ignore-config`; covered by a JSON-parsing unit test plus a manual offline check against a local server.

## Key References
- Agent instructions: [AGENTS.md](AGENTS.md)
- Plan & claims: [MAP.md](MAP.md)
- Decisions: [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-016)
- Domain terms: [GLOSSARY.md](GLOSSARY.md)
- CI workflow: [.github/workflows/ci.yml](.github/workflows/ci.yml)
