# FetchDeck — Agent Operating Guide (`AGENTS.md`)

## 1. Project & Legal Boundary (ADR-001)
- **App:** **FetchDeck** (`fetchdeck-*` crates, GPLv3) — standalone pure-Rust port of Phase 1 core logic from `../svn_trunk`.
- **Repo:** Standalone git repo at `rust/` → `https://github.com/yeetologist/fetchdeck` (`main`).
- **Parent repo:** `d:\Documents\Github\jdownloader_mirror` is reference-only (`rust/` is in its `.git/info/exclude`). Never touch unrelated dirty files in the parent mirror.
- **Strict legal boundary:** Port verified Phase 1 logic ONLY from `../svn_trunk`. **NEVER** port, copy, or translate anything from `svn_utils` (`org.appwork`), `svn_MyJDownloaderClient`, `synthetica*.jar`, or `artwork/`. Keep zero JDownloader branding or `*.java` / `svn_trunk` provenance comments in public Rust source (`crates/*/src/`).
- **Local-only files:** `rust/plan.md` is gitignored — never commit it to `yeetologist/fetchdeck`.

## 2. Source-of-Truth Docs (Read First on Resume)
- `MAP.md` — wave plan, unit states, deliverables, risks
- `DECISIONS.md` — ADR-001 through ADR-033 (all accepted; do not re-ask; ADR-017..022 = Phase 2, ADR-023..027 = Phase 3, ADR-028 = Phase 4, ADR-029 = Phase 5, ADR-030 = Phase 6, ADR-031 = Phase 7, ADR-032 = Phase 8, ADR-033 = Phase 9)
- `GLOSSARY.md` — domain terminology
- `.github/workflows/ci.yml` — Windows / Linux / macOS + TS plugins CI matrix

## 3. Architecture & Scope (ADR-002..ADR-027)
Cargo workspace (Rust Edition 2024, `unsafe_code = "forbid"`, `clippy::pedantic`):
- `crates/core` (`fetchdeck-core`): containers, crypto, byte-range chunking, checksums, LinkGrabber, `turso` storage (incl. sealed accounts), multi-chunk HTTP/S engine, archive detection/extraction, `client::CoreClient` controller (`Local` | `Remote` over HTTP/SSE) with account failover and the CAPTCHA broker (depends on `fetchdeck-plugin-rt`).
- `crates/plugin-rt` (`fetchdeck-plugin-rt`): sandboxed QuickJS (`rquickjs`) hot-reloadable ESM plugin host + optional `yt-dlp` subprocess fallback (zero FS/process/env access; host exposes `http.fetch` + cookie jar, `login`/account calls, `captcha.solve` via a host-supplied solver).
- `crates/server` (`fetchdeck-server`): `axum` `/v1` API + SSE, bearer-token auth, `fetchdeckd` daemon.
- `crates/ui` (`fetchdeck-ui`): GPUI (`gpui` + `gpui-component`) desktop UI over `CoreClient` (embedded core, optional embedded API server, or `--connect` remote).
- `crates/cli` (`fetchdeck-cli`): thin headless CLI.
- `plugins/`: TypeScript plugin SDK, examples, fixtures and the plugin catalog (`hosters/`, `decrypters/`, shared `lib/`; `biome` + `bun build --format=esm` → `plugins/dist/`, examples in `dist/examples/`). Each catalog plugin has an anonymised `replay.json` tested in `crates/plugin-rt/tests/catalog.rs`. The ignored `tests/live.rs` plus the nightly `plugins-live` workflow check real links from the `LIVE_TEST_LINKS` secret, or the gitignored `plugins/live-links.txt` locally.

**Phase 1 (done):** (1) Multi-chunk HTTP/S download engine + `turso` persistence, (2) LinkGrabber + clipboard monitor (ON by default) + online check, (3) DLC/CCF/RSDF + ZIP/RAR/7z auto-extract.
**Phase 2 (done, Wave 4, ADR-017..022):** remote HTTP + SSE API and daemon, remote client, account manager, CAPTCHA broker. Phase 3 (done, Wave 5, ADR-023..027): plugin catalog for Pixeldrain, Bunkr, turbo.cr, Cyberdrop, Cyberfile, FileDitch, Filester and MEGA, plus `html.select`, `crypto.aesDecrypt` and AES-CTR content decryption. Phase 4 (done, Wave 6, ADR-028): YetiShare + XFileSharing family bundles (79 sites) and 267 catalog plugins in total; all 757 standalone census domains triaged (about 170 adult domains deferred). Phase 7 (done, Wave 9, ADR-031): 22 more `multihost` plugins from the census multihoster pool (27 in total), including username + password logins with a sealed `session`. Phase 8 (done, Wave 10, ADR-032): Click'n'Load listener, folder watch, per-host rules, scheduler, keep-awake + shutdown when done, per-domain HTTP/SOCKS5 proxies, and 8 CAPTCHA solver services configured as accounts. Phase 9 (done, Wave 11, ADR-033): premium `login` + a direct premium path for 17 catalog hosters (amends ADR-028's free-only rule).

## 4. Standing Rules & Style
- **Full Ponytail Mode (active):** Solve each unit with the smallest complete diff. Reuse existing modules (`HttpDownloadEngine::probe`, `sanitize_entry_path`, `CompiledRuleCriteria`, `ChunkScheduler::plan_batch`, etc.). No speculative abstractions, dead code, or unrequested knobs. End every turn with 1–2 lines noting what was skipped and any risk.
- **Never hand-write `.js`:** Author all plugins/scripts in TypeScript under `plugins/`, linted with `biome` and bundled via `bun run build`. Test plugins live in `plugins/fixtures/` and their bundles are committed to `crates/plugin-rt/tests/fixtures/` (rebuild + commit after editing; CI fails on drift).
- **Rust safety & lints:** Zero `unsafe`, zero production `.unwrap()` / `.expect()` / `panic!()`, zero `clippy::pedantic` warnings (`-D warnings`). Keep functions < 100 lines (`clippy::too_many_lines`).
- **Git workflow:** After all gates pass for a completed unit, update `MAP.md` and **commit + push to `origin/main` automatically** without asking.
- **Checkpoints:** Write/update `HANDOFF.md` at Wave checkpoints (end of Wave 2, 3, 4, 5). Waves 1–4 paused for approval between units; **Waves 5 and 6 run end to end without pausing** (user directive, ADR-023/028) and stop only for a decision the ADRs do not cover; Wave 6 also stops when the Gemini budget runs out.

## 5. Current Progress
- **Wave 1 (4/4 done):** `unit-01-container-crypto`, `unit-02-byte-range-chunking`, `unit-03-link-parsing-naming`, `unit-04-archive-detection` + Wave 1 hardening.
- **Wave 2 (5/5 done + ponytail cleanup):**
  - `unit-05-queue-persistence` — done (`storage/mod.rs`, `turso`)
  - `unit-06-http-download-engine` — done (`engine/{http,throttle,fs_util}.rs`, unified single/multi-chunk transfer)
  - `unit-07-linkgrabber-service` — done (`linkgrabber/service.rs`, concurrent probe via `HttpDownloadEngine::probe`, container ingest, `arboard` clipboard watcher)
  - `unit-08-archive-extractor` — done (`extract/unpack.rs`: pure-Rust `zip` + `sevenz-rust2`, `7z` CLI fallback)
  - `unit-09-plugin-runtime` — done (`plugin-rt/src/{host,net,ytdlp}.rs`: `QuickJsHost`, sandboxed `http.fetch`, hot-reload, `yt-dlp` fallback)
- **Wave 3 (4/4 done — Phase 1 MVP complete):**
  - `unit-10-core-controller` — done (`client.rs`: `CoreClient` handle, scheduler, pause/resume, recovery, auto-extract, events; `fetchdeck-cli get`)
  - `unit-11-gpui-shell` — done (`crates/ui/src/{main,shell,state}.rs`: window, toolbar, tabs, status bar + clipboard toggle)
  - `unit-12-gpui-views` — done (`crates/ui/src/{tables,shell,state}.rs`: `DataTable` package/file trees, progress bars, Add Links dialog + container drop, Settings form; `Tree`/`SettingsForm` view-model tests)
  - `unit-13-e2e-verification` — done (`crates/core/tests/e2e.rs`, extended `crates/cli/tests/cli_get.rs`, HTTP `dlc::resolve_key_http` wired via `config.dlc_key_service_url`, fixed `fetchdeck-cli get` failed-archive hang, ADR-001 audit clean, Windows GPUI smoke launch verified, Wave 3 `HANDOFF.md` written)
- **Test baseline:** 151 passed, 0 failed across workspace; all GitHub Actions jobs green across Windows, Linux, macOS, and TS plugins.
- **Wave 4 / Phase 2 (5/5 done, ADR-017..022, contracts in `MAP.md`):** `unit-14-phase1-closeout`, `unit-15-remote-server`, `unit-16-remote-client`, `unit-17-account-manager`, `unit-18-captcha-broker` — done. Workflow: Opus architect/reviewer delegates one unit at a time to Gemini 4 Neon (Medium) via `delegate_task`, reviews the diff, runs gates, commits, pauses for approval.
- **Wave 5 / Phase 3 (7/7 done, ADR-023..027):** `unit-19-plugin-sdk-v2`, `unit-20-pixeldrain`, `unit-21-bunkr-family`, `unit-22-cyberfile`, `unit-23-fileditch`, `unit-24-filester`, `unit-25-mega` — done, run end to end without pauses. Live: 9/11 user links pass. Both FileDitch links are `blocked` by a WASM proof-of-work bot gate, which is not bypassed (ADR-023).
- **Wave 6 / Phase 4 (closed, ADR-028):** `unit-26`..`unit-53` done (`unit-29`/`unit-30` skipped). Gemini ran up to `unit-42`, then opencode `omniroute/deepseek-v4` (`variant: high`) ran `unit-43`..`unit-53` in the sparse worktree `../rust-w6`. That worktree hides adult content because the provider route filters it; see `HANDOFF.md`. The standalone census is exhausted. About 170 adult domains are deferred, listed in the `MAP.md` rows. 709 workspace tests. No resume point.
- **Wave 7 / Phase 5 (5/5 done, ADR-029, branch `wave-7-updater`, worktree `../rust-updater`):** `upd-01-index` → `upd-05-release`. Plugins update silently from the signed Pages channel (`plugins-publish.yml` after CI on `main`, key in secret `PLUGIN_SIGNING_KEY`); app releases come from `v*` tags (`release.yml`), and the UI only shows a notice.
- **Wave 8 / Phase 6 (8/8 done, ADR-030, branch `wave-8-accounts`, worktree `../rust-accounts`):** `acc-01-sessions` → `acc-08-premiumize`. Account sessions are sealed and survive restarts; `fetchdeck-cli accounts …` (local, password on stdin); `multihost` plugin kind with own → multihost → free routing and 5 min host parking; Real-Debrid, AllDebrid, TorBox, Debrid-Link and Premiumize in `plugins/multihosters/` (all `replay-only`, API key in the password field).
- **Wave 9 / Phase 7 (7/7 done, ADR-031, branch `wave-9-multihost`, worktree `../rust-multihost`):** `mh-01-batch-1` → `mh-07-batch-7`; the 52-service census multihoster pool is exhausted (22 written, 30 skipped with reasons in `MAP.md`). Implementer: opencode `omniroute/deepseek-v4` (`variant: high`). All `replay-only`, 112 tests in `tests/multihost.rs`. No resume point: next candidates are the "Still open after Wave 9" list in `MAP.md`.
- **Wave 10 / Phase 8 (8/8 done, ADR-032, branch `wave-10-features`, worktree `../rust-features`):** `f-01-clicknload` → `f-06-proxy`, `cs-01-solvers-1`, `cs-02-solvers-2`. New core modules `folderwatch`, `hosterrules`, `scheduler`, `power`, `proxy`, `solvers`; `fetchdeck_server::clicknload`; `fetchdeck_plugin_rt::eval_key_function`. Implementer: opencode `omniroute/deepseek-v4` (`variant: high`). 671 workspace tests. No resume point: next candidates are the "Still open after Wave 10" list in `MAP.md`.
- **Wave 11 / Phase 9 (4/4 done, ADR-033, branch `wave-11-host-accounts`, worktree `../rust-hostaccounts`):** `ha-01-batch-1` → `ha-04-batch-4`; 23 premium-capable catalog hosters triaged, 17 got `login` + a premium path (6 skipped with reasons in `MAP.md`). Account replay fixtures are `plugins/hosters/<id>/replay-account.json`, tests in `crates/plugin-rt/tests/accounts.rs` (68). No resume point: next candidates are the "Still open after Wave 11" list in `MAP.md`.

## 6. Verification Gates (Run Before Every Commit)
In `rust/`:
```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo build -p fetchdeck-ui && bash scripts/smoke-ui.sh   # app must still be running after 10 s
```
In `rust/plugins/`:
```sh
biome check .
bun run build
```

## 7. Known Toolchain & Crate Gotchas
- **`turso = { version = "0.9.0-pre.6", default-features = false }`**: MUST keep `default-features = false` so `turso` does not enable C-backed `mimalloc` (`#[global_allocator]` hijack).
- **`reqwest = { version = "0.12", features = ["stream", "gzip", "deflate"] }`**: Stay on `0.12` native TLS (avoids `reqwest 0.13`'s `aws-lc-rs` `cmake`/`nasm` Windows build requirement).
- **`arboard = { version = "3", default-features = false }`**: Text-only pure Rust; do not hold `Clipboard` across threads (create inside `spawn_blocking` or a dedicated OS thread for macOS/Linux/Windows `Send` safety).
- **Windows MSVC:** VS 2022 Build Tools (`MSVC 14.44` `cl.exe`) is installed and auto-discovered by `cc` (`rquickjs` & `gpui` unblocked). `7z.exe`, `yt-dlp.exe`, `bun`, `biome`, `gh`, `javac 25` are on `PATH`.
- **No `eza` under dumb terminals** (`TERM=dumb` hangs it); use `fd` / `rg`.

## 8. Resume Checklist for Next Session
1. Run `git status` and `gh run list -R yeetologist/fetchdeck --limit 3` to verify latest CI passed.
2. Read `HANDOFF.md` (Wave 6 close-out plus the later wave checkpoints) and wait for the user's next direction (candidates: the "Still open after Wave 5" list in `MAP.md` and the documented `shortcut:` comments).
3. Before touching a catalog plugin, run the live harness locally (`cd plugins && bun run build && cd .. && cargo test -p fetchdeck-plugin-rt --test live -- --ignored --nocapture`) and check the latest `plugins-live` run.
