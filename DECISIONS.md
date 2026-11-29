# Architecture Decision Records (ADRs)

Source of truth for porting `svn_trunk` into a standalone pure-Rust application under `rust/`. ADRs are numbered sequentially and never renumbered; superseded decisions get a new ADR.

---

## ADR-001: GPLv3 License, Legal Boundary & Placeholder App Name
Status: accepted (2026-11-29)
Context: This repository mirrors JDownloader SVN trees (`svn_trunk`, `svn_utils`, `svn_browser`, `svn_MyJDownloaderClient`) with mixed licenses and proprietary/trademarked assets (`synthetica*.jar`, `artwork/`, JDownloader branding).
Decision: License the Rust port under GPLv3. Port verified core logic ONLY from `svn_trunk`. Never port or translate any code or assets from `svn_utils` (`org.appwork`), `svn_MyJDownloaderClient`, `synthetica*.jar`, or `artwork/`. Replace all utility layers with idiomatic Rust crates. Use placeholder app name **FetchDeck** (crate prefix `fetchdeck-*`, binaries `fetchdeck` / `fetchdeckd`, zero JDownloader branding).
Consequences: Eliminates licensing and trademark conflicts. Every `org.appwork` and `jd.http`/`jd.parser` call site in `svn_trunk` is replaced by standard Rust crates rather than translated.

---

## ADR-002: Cargo Workspace Architecture
Status: accepted (2026-11-29)
Context: The Java codebase tangles Swing UI, controllers, plugins, and storage into a ~270-unit import cycle. A clean separation enables headless operation, independent testing, and a native desktop UI.
Decision: Structure `rust/` as a Cargo workspace with four crates:
- `fetchdeck-core` (`rust/crates/core`): Pure-logic domain modules (containers, link parsing/filtering, byte-range chunking, archive detection) + headless Tokio daemon (multi-chunk HTTP engine, LinkGrabber service, auto-extractor, `turso` SQLite persistence).
- `fetchdeck-plugin-rt` (`rust/crates/plugin-rt`): Compact hoster/decrypter plugin trait + embedded QuickJS (`rquickjs`) hot-reloadable JS runtime + optional `yt-dlp` subprocess fallback.
- `fetchdeck-ui` (`rust/crates/ui`): Native desktop UI built with **GPUI** (`gpui` + `gpui-component`), communicating with `fetchdeck-core` via in-process channels (extensible to IPC/RPC in Phase 2).
- `fetchdeck-cli` (`rust/crates/cli`): Thin headless CLI binary for scripted downloads, smoke tests, and `rust-anything app replay` verification.
Consequences: Core logic compiles and tests without GUI dependencies; GPUI stays decoupled from download/storage internals.

---

## ADR-003: Phase 1 (MVP) Scope & Phase 2 Deferrals
Status: accepted (2026-11-29)
Context: `svn_trunk` contains 5,181 files (838,925 LOC) across 388 units, including legacy extensions, Swing views, and 2,294 hoster/decrypter plugins.
Decision:
- **Phase 1 (MVP):**
  1. Multi-chunk HTTP/S download engine (pause/resume, speed limits, retries, queue persistence via `turso`).
  2. LinkGrabber (clipboard monitor, link parsing, package grouping, Packagizer/filter rules, online availability check).
  3. Container & archive support (DLC/CCF/RSDF decryption + auto-extract ZIP/RAR/7z).
- **Phase 2 (Deferred / Out of Scope):** Account manager, CAPTCHA broker, remote HTTP/WS API.
- **Permanently Dropped:** Swing/Synthetica UI, `svn_utils` (AppWorkUtils), MyJDownloader client, router reconnect/UPnP (`org.seamless`/`org.fourthline`), IRC chat (`org.schwering`), EventScripter/Rhino, SVN updater (`org.tmatesoft`), 1-to-1 Java hoster/decrypter plugins.
Consequences: Cuts initial porting surface from 388 units to 12 focused workspace units across Waves 1–3. (Updated 2026-11-30: Phase 2 scope and order accepted in ADR-017; the remote API uses HTTP + SSE per ADR-018.)

---

## ADR-004: Plugin Architecture (QuickJS + yt-dlp Fallback)
Status: accepted (2026-11-29)
Context: Porting 2,294 Java hoster/decrypter plugins (`src/jd/plugins/hoster/`, `src/jd/plugins/decrypter/`) 1-to-1 is unmaintainable and tightly coupled to `jd.http.Browser` and `org.appwork`.
Decision: Design a small hoster/decrypter plugin API (`can_handle`, `check_online`, `resolve_download`, `decrypt_links`) backed by embedded QuickJS (`rquickjs`) for sandboxed, hot-reloadable JS plugins, plus an optional `yt-dlp` subprocess fallback for video/media URLs.
Consequences: New hosters ship as lightweight JS scripts without recompiling Rust; media sites work out of the box when `yt-dlp` is available. Requires a C compiler for `rquickjs` in Wave 2 (see ADR-009).

---

## ADR-005: Dependency Replacement & Crate Map
Status: accepted (2026-11-29)
Context: `rust-anything analyze svn_trunk --whole-app --json` flagged all 33 Java package imports with `fit: unknown` because `svn_trunk` has no Maven/Gradle manifest.
Decision: Map all 33 detected dependencies as follows:

| Java Dependency | Units | Disposition / Rust Replacement |
| --- | ---: | --- |
| `org.appwork` | 358 | Excluded (`svn_utils`); replace with `tokio`, `serde`, `serde_json`, `turso`, `tracing`, `thiserror`, `directories`, `regex`, `url` |
| `org.jdownloader` | 143 | Internal `svn_trunk` packages; port Phase 1 core logic only |
| `jd.http`, `jd.parser`, `jd.websocket` | 91 / 40 / 2 | Excluded (`svn_browser`); replace with `reqwest` (rustls), `url`, `scraper`, `regex` / `fancy-regex`, `cookie_store` |
| `net.miginfocom`, `jd.gui`, `de.javasoft`, `jsyntaxpane.*`, `com.jhlabs` | 72 / 9 / 2 / 3 / 2 | Swing UI; replace with `gpui` + `gpui-component` |
| `jd.plugins`, `jd.controlling`, `jd.nutils`, `jd.config`, `jd.utils` | 55 / 49 / 37 / 1 / 1 | Internal `svn_trunk`; port Phase 1 core algorithms selectively |
| `org.bouncycastle`, `jd.crypt` | 12 / 1 | RustCrypto: `aes`, `cbc`, `ecb`, `cfb8`, `block-padding`, `sha2`, `sha1`, `md-5`, `whirlpool`, `crc32fast`, `crc32c`, `base64`, `hex` |
| `org.w3c`, `org.xml` | 10 / 7 | `quick-xml` (safe, no XXE) |
| `org.mozilla` (Rhino) | 5 | `rquickjs` (QuickJS) per ADR-004 |
| `net.sf` (`sevenzipjbinding`), `net.lingala` (`zip4j`) | 5 / 1 | `zip`, `sevenz-rust2` (with multi-volume `Read + Seek` adapter), and RAR strategy per ADR-008 |
| `com.btr` (proxy-vole), `org.freedesktop`, `com.apple` | 3 / 1 / 1 | `arboard` (clipboard), GPUI OS APIs, `reqwest` / OS proxy env |
| `org.seamless`, `org.fourthline`, `org.tmatesoft`, `org.schwering`, `jd.captcha` | 8 / 2 / 3 / 1 / 1 | Dropped / deferred per ADR-003 |

Consequences: Zero Java runtime dependencies remain in the standalone Rust workspace. RAR extraction is explicitly handled as a missing pure-Rust crate fit in ADR-008.

---

## ADR-006: Verification & Bridging Strategy
Status: accepted (2026-11-29)
Context: `svn_trunk` cannot compile standalone with `javac` because 358/388 units import `org.appwork.*` (excluded `svn_utils`) and 91 import `jd.http.*` (`svn_browser`). Only isolated pure-logic leaf classes (e.g., `src/jd/crypt/` minus 1 `LogController` import, `ChunkRange.java`, `extraction/content/`) compile without external trees.
Decision: Use `rust-anything bridge`/`record`/`diff`/`gate` on standalone-compilable leaf units where JNI bridging provides direct behavioral ground truth. For Phase 1 units coupled to `org.appwork` or `jd.http`, port the verified algorithms directly into clean-room modules in `fetchdeck-core` with deterministic characterization test vectors derived from `svn_trunk`, gated by `cargo fmt --check`, `cargo clippy -- -D warnings`, and `cargo test`.
Consequences: Avoids pulling excluded `svn_utils` into the build classpath while preserving strict behavioral verification and quality gates.

---

## ADR-007: DLC Key-Service Boundary (`D.java`)
Status: accepted (2026-11-29)
Context: `svn_trunk/src/org/jdownloader/container/D.java` posts the trailing 88-char key block to `https://service.jdownloader.org/dlcrypt/service.php`, AES-128-ECB decrypts the `<rc>` response with static key `447e787351e60e2c6a96b3964be0c9bd`, then AES-128-CBC (with legacy ECB fallback) decrypts the payload and parses `<dlc>` XML (v1/v2/v3). Hardcoding JDownloader's proprietary endpoint/app-ID conflicts with ADR-001 and blocks offline testing.
Decision: Implement the complete offline DLC envelope parser, AES-128-ECB key unwrap, AES-128-CBC/ECB payload decryption, and XML v1/v2/v3 parser in pure Rust behind a `DlcKeyResolver` trait. Make the remote key-service URL user-configurable (no JDownloader branding or app-ID spoofing), with a deterministic offline fixture resolver for tests.
Consequences: Full DLC decryption logic is verified offline; live remote key exchange requires user-configured service URL.

---

## ADR-008: RAR Extraction & GPLv3 Compatibility (Missing Pure-Rust Crate Fit)
Status: accepted (2026-11-29)
Context: No mature pure-Rust crate exists for RAR4/RAR5 (solid, encrypted, multi-volume `.part01.rar`) extraction. The `unrar` crate links C++ `libunrar`, whose source-available license is incompatible with GPLv3 redistribution.
Decision: Bundle pure-Rust `zip` and `sevenz-rust2` (plus a thin multi-volume `Read + Seek` adapter for `.7z.001`/`.zip.001`) in `fetchdeck-core`. Handle `.rar` / `.part01.rar` (and any other non-ZIP/7z format) by invoking a user-installed 7-Zip (`7z`) detected on `PATH` at runtime. (Updated at the Wave 2 checkpoint: `unrar` / `unar` backends were dropped — `7z` covers RAR4/RAR5, passwords and multi-volume sets, and the alternatives could not be tested.)
Consequences: Preserves strict GPLv3 compliance and pure-Rust Wave 1 builds. RAR extraction requires 7-Zip on `PATH`; an optional feature-gated `libarchive` backend can be considered later if needed.

---

## ADR-009: Windows C/C++ Toolchain & Global Allocator Policy
Status: accepted (2026-11-29; updated with verified MSVC 14.44 toolchain)
Context: `rust-anything doctor` reported `cc` missing from the non-Developer PowerShell `PATH`, but Visual Studio 2022 Build Tools (`MSVC 14.44.35207\bin\Hostx64\x64\cl.exe`) is installed locally and auto-discovered by Rust's `cc` crate. Additionally, `turso 0.9.0-pre.6` enables C-backed `mimalloc` with `#[global_allocator]` by default.
Decision: Rely on auto-discovered MSVC 14.44 Build Tools for C-backed Wave 2–3 crates (`rquickjs`, `gpui`). Configure `turso = { version = "0.9.0-pre.6", default-features = false }` so `fetchdeck-core` stays pure Rust and never hijacks the workspace `#[global_allocator]`.
Consequences: `turso`, `rquickjs`, and `gpui` are all unblocked locally on Windows with zero allocator conflicts across workspace binaries.

---

## ADR-010: Checkpoint Cadence
Status: accepted (2026-11-29)
Context: Whole-app ports span multiple sessions and waves.
Decision: Stop for user approval after the initial plan (now) and at the end of each Wave (Waves 1, 2, 3). Update `rust/MAP.md` and write `rust/HANDOFF.md` at every checkpoint.
Consequences: Keeps scope, crate choices, and verification results aligned with user expectations before each major milestone.

---

## ADR-011: TypeScript Plugin Authoring & Hot-Reload Pipeline
Status: accepted (2026-11-29)
Context: Plugins execute inside embedded QuickJS (`rquickjs`), and the user has `bun` (1.4.5) and `biome` (2.6.9) installed and wants strict TypeScript authoring with zero hand-written raw JS.
Decision: Never author raw `.js` files by hand. Author all hoster/decrypter plugins and SDK definitions in TypeScript under `rust/plugins/`, formatted and linted with `biome` (`biome check .`), and bundled to single-file ESM JS via `bun build --format=esm` (`bun run build`) into `rust/plugins/dist/`. `fetchdeck-plugin-rt` watches the compiled JS output directory for hot-reload (with optional `bun --watch` during development).
Consequences: Strong static typing and Biome lint discipline on all plugin code; `rquickjs` loads clean ESM bundles with no runtime TypeScript transpiler dependency on end-user machines.

---

## ADR-012: Plugin Sandbox & Host API Capability Boundary
Status: accepted (2026-11-29)
Context: Third-party hoster/decrypter plugins must follow redirects across arbitrary CDN domains while remaining isolated from the user's host system.
Decision: Plugins execute inside `rquickjs` with zero filesystem, subprocess, or environment-variable access. Each plugin declares URL match patterns in its manifest; the Rust host exposes `http.fetch` (allowing CDN redirects), a scoped per-plugin cookie jar, HTML/regex helpers, and structured logging.
Consequences: Prevents plugins from reading local files or spawning processes while supporting real-world multi-hop CDN download links.

---

## ADR-013: Phase 1 In-Process Topology (`CoreClient` Handle)
Status: accepted (2026-11-29)
Context: The workspace separates `fetchdeck-core`, `fetchdeck-plugin-rt`, `fetchdeck-ui`, and `fetchdeck-cli`, and Phase 2 adds a remote HTTP/WS API.
Decision: In Phase 1, `fetchdeck-ui` embeds `fetchdeck-core` in-process behind `CoreClient`, a concrete `Clone` handle with plain `async fn` commands, snapshot queries and a broadcast event stream (single desktop binary, zero IPC overhead). It wraps `Arc<LocalCore>` today; Phase 2 turns the inner field into `enum { Local, Remote }` so `fetchdeck-cli`, the UI and the remote daemon keep the same API. (Updated 2026-11-30: a handle instead of a trait avoids `<C: CoreClient>` generics across GPUI views.)
Consequences: Fast, zero-setup Phase 1 desktop UX without locking UI code to core internals.

---

## ADR-014: Partial Download, Resume Checkpoints & Collision Defaults
Status: accepted (2026-11-29)
Context: Multi-chunk downloads need crash-safe resume without cluttering the user's download directory with sidecar metadata files.
Decision: Write active downloads into `<filename>.part`, persist `ByteRangeMap` resume checkpoints in `turso` SQLite, and atomically rename `<filename>.part` to the final path on verified completion. Default filename collision policy is auto-rename (`"file (1).ext"`), configurable to skip or overwrite.
Consequences: Clean download folder, durable resume across daemon restarts, safe non-destructive collision handling by default.

---

## ADR-015: LinkGrabber & Auto-Extract UX Defaults
Status: accepted (2026-11-29)
Context: Clipboard link ingestion and post-download archive extraction are core Phase 1 workflows.
Decision: Enable clipboard monitoring ON by default on launch (with a 1-click toolbar toggle). Enable post-download auto-extraction ON by default into a smart subfolder (`<archive_name>/` when multiple top-level entries exist), keeping source archive parts on disk by default (delete-after-extract is opt-in via settings).
Consequences: Zero-friction download workflow with safe non-destructive defaults for user archives.

---

## ADR-016: Rust Edition 2024 & Cross-Platform CI Matrix
Status: accepted (2026-11-29)
Context: Local toolchain is `rustc 1.100.0` on Windows x64, and the app targets desktop users across operating systems.
Decision: Target Rust Edition 2024 with cross-platform-clean code and configure a GitHub Actions CI matrix (`.github/workflows/ci.yml` at the `rust/` standalone repo root, `yeetologist/fetchdeck`) across `windows-latest`, `ubuntu-latest`, and `macos-latest` immediately (running `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, plus a `plugins-ts` job running `biome check .` and `bun run build`).
Consequences: Platform regressions and lint drift are caught from the first commit.

---

## ADR-017: Phase 2 Scope, Order & Phase 1 Closeout
Status: accepted (2026-11-30)
Context: Phase 1 is complete (ADR-010 Wave 3 checkpoint). ADR-003 deferred the remote API, the account manager and the CAPTCHA broker to Phase 2. `HANDOFF.md` lists five Phase 1 shortcuts.
Decision: Phase 2 is Wave 4. It runs five units, one at a time, in this order: `unit-14-phase1-closeout` → `unit-15-remote-server` → `unit-16-remote-client` → `unit-17-account-manager` → `unit-18-captcha-broker`. The remote API comes before the CAPTCHA broker because API clients double as external solvers (ADR-022). Accounts come before CAPTCHAs because CAPTCHAs mostly appear in login and resolve flows. Unit 14 closes three shortcuts: periodic `ByteRangeMap` checkpoints, honouring `smart_subfolder` / `delete_archives_after_extract`, and the `dlc_key_service_url` Settings field + CLI flag. Two shortcuts stay open: the file-picker extension filter and the broken-plugin retry on each hot-reload poll.
Consequences: Phase 2 builds on a daemon-safe core (a crash no longer restarts files from byte 0), and every config field the API exposes is honoured.

---

## ADR-018: Remote API Transport, Topology & Event Semantics
Status: accepted (2026-11-30); amends ADR-003 ("HTTP/WS" → HTTP + SSE) and completes ADR-013
Context: `CoreClient` commands are request/response, and the only push channel is the one-way, lossy `CoreEvent` broadcast. The workspace has no HTTP server or WebSocket crate. `reqwest 0.12` is already a dependency of the core.
Decision:
- Transport is HTTP JSON under `/v1` (bodies use the core types' existing serde field names, snake_case — several are persisted as JSON, so they are never renamed), plus Server-Sent Events at `GET /v1/events`. The server uses `axum` 0.8 (its built-in `Sse`). The client is the existing `reqwest` byte stream with a small `data:` line parser. No WebSocket dependency.
- New crate `crates/server` (`fetchdeck-server`) holds the router and `serve(core, addr, token)`, plus `[[bin]] fetchdeckd`. The desktop app links it, so an embedded (Local) core can also serve the API.
- The Remote client lives in core (`client/remote.rs`). `CoreClient` wraps `enum Inner { Local(Arc<LocalCore>), Remote(RemoteCore) }` and each method dispatches with a `match`. Config shortcuts (`set_speed_limit`, `set_max_concurrent`, `set_clipboard_monitor`) and `confirm_all` stay read-modify-write helpers over `config` / `update_config` / `confirm`, so they need no routes.
- Events stay lossy. On every SSE (re)connect, and when the server reports its broadcast lagged, the remote pump emits `CoreEvent::Resync` (never emitted by Local), and clients treat it exactly like `RecvError::Lagged`: they re-read snapshots. Reconnect is automatic with 1 s → 30 s capped backoff. There are no event IDs and no replay buffer.
- Some operations are tied to one machine. `add_container` uploads raw bytes (`POST /v1/containers`, `X-Filename` header), and the server stages them through a temp file into the existing `add_container`. A Remote client watches its local clipboard and follows the flag it read at connect time or set itself. `default_download_dir` is a path on the daemon's filesystem. Errors travel as `{"error": "<display>"}` with a 4xx/5xx status and arrive as the new `CoreError::Remote(String)`.
Consequences: The UI, CLI and daemon share one `CoreClient` API. Remote mode loses typed error variants (nothing matches on them today). Clipboard toggles made by other clients are seen only after reconnect.

---

## ADR-019: Remote API Auth & Bind Boundary
Status: accepted (2026-11-30)
Context: Other local users and DNS-rebinding web pages can reach a loopback listener. The API exposes download control and config, and later account and CAPTCHA operations.
Decision:
- Every route needs `Authorization: Bearer <token>`, SSE and loopback included. The check is constant-time (`subtle`).
- The token is 32 random bytes from the OS RNG, hex-encoded. It is created on first serve at `<data_dir>/api-token` with owner-only permissions. Delete the file and restart to rotate it. Logs carry the file path, never the token.
- The default bind is `127.0.0.1:7313`. Any other address needs an explicit `--bind` (daemon) or a Settings edit (desktop).
- No CORS headers. No TLS inside the process: a non-loopback bind is documented to sit behind a reverse proxy, SSH tunnel or tailnet. There is one shared token, with no users or scopes.
- The desktop app keeps the setting in `AppConfig.api_bind: Option<SocketAddr>` (`None` = off). It applies on restart. `PUT /v1/config` always keeps the current `api_bind`, so the API cannot widen its own exposure. Settings shows the token file path and a Copy-token button.
- `fetchdeck --connect <url>` reads the token from `--token` or `FETCHDECK_TOKEN` and never opens a local DB. `fetchdeckd [--bind ADDR] [--data-dir DIR]`.
Consequences: Without the token, a local attacker cannot drive the API, and neither can a browser page (cross-origin requests cannot add the header). Transport security off-host is the operator's job.

---

## ADR-020: Account Credential Storage at Rest
Status: accepted (2026-11-30)
Context: Hoster accounts need passwords that persist and work unattended on a headless daemon after a reboot. OS keyrings are often missing on headless Linux or NAS boxes, and a master password blocks unattended start.
Decision: Store accounts in a new turso `accounts` table. The password, and any later session secret, is sealed with `chacha20poly1305` 0.10 (pure RustCrypto, matching the existing `cipher 0.4` generation). Each row has a random nonce, and the row id is the AAD. The key is 32 random bytes in `<data_dir>/secret.key` with owner-only permissions, created on first use. Hoster, username, enabled flag and status stay in plaintext so they can be listed. A password never leaves the core after `add_account`: no API response, event, `Debug` output or log contains one.
Consequences: Leaks of DB copies, backups or sync folders don't expose credentials. Malware running as the same user does (no scheme here prevents that). Losing `secret.key` loses the stored passwords, and the accounts have to be re-entered.

---

## ADR-021: Account Model & Plugin Auth Handoff
Status: accepted (2026-11-30)
Context: Hoster plugins (ADR-004/012) currently have no credential input and one cookie jar per plugin. Account semantics (validity, premium, expiry, traffic left) are modeled from `svn_trunk`'s account classes, field meanings only (ADR-001).
Decision:
- A hoster can have many accounts. The resolver uses the first enabled account whose status allows use, in insertion order.
- The SDK change is backward compatible:
  - Optional `login(ctx, account: {username, password}): Promise<AccountInfo>` returning `{valid, premium?, expiresAt?, trafficLeftBytes?}`.
  - `checkOnline` / `resolveDownload` take an optional third argument, `account?`.
  - Helper `accountError(kind: "invalid" | "quota", message)` throws a tagged error, which the host maps to `PluginError::Account { kind }`.
- The host detects `login` at load time and exposes it as `PluginManifest.supports_accounts`. Authors declare nothing.
- Each account gets its own `reqwest` client and cookie jar, kept in memory only. Login is lazy before the first resolve and also runs on add or recheck.
- On `invalid`, the host re-runs `login` once. If it fails again, the account is marked `Invalid` and the next account is tried. On `quota`, the account is marked `QuotaExhausted` (cleared by the next successful recheck) and the next account is tried. When all accounts are used up, the item falls back to a free (no-account) resolve.
- Credentials only go to the plugin whose manifest `id` equals the account's `hoster`.
- Surface: `CoreClient::{accounts, add_account, remove_account, set_account_enabled, recheck_account}`, `/v1/accounts` routes, and a GPUI Accounts tab. No CLI account commands (`fetchdeck-cli get` has no plugins).
Consequences: Existing plugins keep working unchanged. Stated trust: a plugin sees its own hoster's plaintext password and, under ADR-012's any-domain fetch, could send it anywhere. Users trust a hoster plugin with that hoster's credentials.

---

## ADR-022: CAPTCHA Broker & Solver Boundary
Status: accepted (2026-11-30)
Context: Hosters gate downloads with image and token CAPTCHAs. ADR-003 drops `jd.captcha`. Built-in third-party solver services would need commercial API keys. GPUI has no webview.
Decision:
- Clean-room design. Plugins call `ctx.captcha.solve(challenge)`, where the challenge is `{kind: "image", mime, dataBase64, hint?}` or `{kind: "token", provider, siteKey, pageUrl}`, and get back a string answer.
- The broker is a queue inside the core. It emits `CoreEvent::CaptchaChanged` on add and on remove. `CoreClient::captchas()` lists pending `CaptchaRequest {id, plugin, challenge, createdAt}` for resync, and `solve_captcha(id, Option<String>)` answers (`None` = skip). Routes: `GET /v1/captchas`, `POST /v1/captchas/{id}`.
- Solvers are whoever answers. The GPUI app shows a modal for the oldest pending image challenge (answer field + Skip). Token challenges appear as a status-bar notice with Skip and can only be answered by an external Remote API client. No built-in solver services.
- The plugin's call deadline (`host.rs` interrupt deadline) is disarmed while `solve` awaits and re-armed afterwards. A challenge expires after `AppConfig.captcha_timeout_secs` (default 300). A skipped or expired challenge throws in the plugin and surfaces as `PluginError::Captcha`, which fails the item with that message.
Consequences: No solver-vendor code or keys. Any automation (a browser extension, a script, a paid solver bridge) plugs in through the authenticated API. Token CAPTCHAs need such a client.
