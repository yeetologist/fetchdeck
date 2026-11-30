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

---

## ADR-023: Phase 3 Scope, Order & Run Mode
Status: accepted (2026-11-30)
Context: Phase 2 is complete (Wave 4 checkpoint). Accounts and CAPTCHAs have nothing real to exercise without real hoster plugins. ADR-003 forbids 1-to-1 Java plugin ports. The user supplied 11 test links across eight hosts.
Decision:
- Phase 3 is Wave 5, a plugin catalog for the user's hosts: Pixeldrain, Bunkr, turbo.cr (Saint), Cyberdrop, Cyberfile, FileDitch, Filester and MEGA, plus the folder, album and list decrypters those links need.
- Each plugin is a clean TypeScript rewrite. The matching `svn_trunk/src/jd/plugins/{hoster,decrypter}` Java plugin is a behaviour reference only (URL shapes, request flow, offline markers). Nothing is translated line by line, and no `org.appwork` or `jd.http` internals are used (ADR-001).
- Catalog plugins live in `plugins/hosters/<name>/index.ts` and `plugins/decrypters/<name>/index.ts`, with shared code in `plugins/lib/`. They build into `plugins/dist/` (GPLv3, same repo).
- Order: `unit-19-plugin-sdk-v2` → `unit-20-pixeldrain` → `unit-21-bunkr-family` → `unit-22-cyberfile` → `unit-23-fileditch` → `unit-24-filester` → `unit-25-mega`.
- By user directive, Wave 5 runs end to end without pausing for approval between units. `HANDOFF.md` is written once, at the end of the wave.
- Known mirror domains are hardcoded in `urlPatterns`. A domain move is fixed by editing the plugin (hot-reload). There is no user domain setting.
- No bot-protection bypass. A challenge page makes the plugin throw `blocked by bot protection` (SDK `blockedError`). There is no headless browser and no clearance-cookie handling.
Consequences: Real hosts exercise the account and CAPTCHA paths. Catalog maintenance stays a plugin-only change.

---

## ADR-024: Host-Side Plugin Helpers (`html`, `crypto`)
Status: accepted (2026-11-30); extends ADR-012
Context: QuickJS has no `DOMParser` and no WebCrypto. ADR-012 promised HTML helpers, but the host only exposes `http`, `log` and `captcha`.
Decision:
- `ctx.html.select(source: string, selector: string) → Array<{ text, html, attrs: Record<string,string> }>`, backed by the `scraper` crate (pure Rust, html5ever). It is a pure function with no I/O. `source` is capped at 8 MiB (the fetch body cap), and an invalid selector throws. Regex stays native JS. No `selectOne`, XPath or DOM tree until a plugin needs one.
- `ctx.crypto` (added in `unit-25-mega`) is decrypt-only: `aesDecrypt({ mode: "ecb" | "cbc", key, iv?, data })`, with base64 in and base64 out. Keys must be 16, 24 or 32 bytes, and `data` must be a multiple of 16 bytes and at most 1 MiB. It uses the existing `aes`, `ecb` and `cbc` workspace crates.
Consequences: The sandbox stays I/O-free. The helpers are deterministic and covered by unit tests in `plugin-rt`.

---

## ADR-025: Rich Decrypter Results
Status: accepted (2026-11-30)
Context: `decryptLinks` returns `string[]`, so the LinkGrabber loses album names, filenames and sizes and has to probe every file.
Decision: `decryptLinks` may return either a plain `string[]` (unchanged) or `{ packageName?: string, links: Array<string | { url, filename?, sizeBytes? }> }`. `QuickJsHost::decrypt_links` returns `DecryptedLinks { package_name: Option<String>, links: Vec<DecryptedLink { url, filename: Option<String>, size_bytes: Option<u64> }> }`. The LinkGrabber builds the same `GrabbedLink`s as the container path: `desired_package` comes from `packageName`, and filename and size are prefilled. A link with a decrypter-supplied filename skips the online probe and is marked `Online`.
Consequences: Album and folder names become package names. Large albums cost one decrypt call instead of N probes.

---

## ADR-026: Plugin Testing — Hermetic Replay + Live Job
Status: accepted (2026-11-30)
Context: Live hosts change, rate-limit, and block datacenter IPs. The repo is public, and the user's test links include explicit content.
Decision:
- **Replay (gates every commit):** a non-default cargo feature `replay` on `fetchdeck-plugin-rt` (enabled for its own tests through a self dev-dependency) adds `QuickJsHost::set_fetch_replay(Vec<RecordedResponse>)`. When it is set, `http.fetch` answers from recorded `{ method, url, status, finalUrl?, headers, text }` entries and errors on any unrecorded request. Each catalog plugin has `plugins/<kind>s/<name>/replay.json` and one test in `crates/plugin-rt/tests/catalog.rs` that loads the built bundle from `plugins/dist/` and asserts its `checkOnline`, `resolveDownload` or `decryptLinks` output.
- **Replay content is anonymised:** only the markup or JSON the plugin reads, neutral placeholder ids, names and titles, and no media or thumbnails. Nothing from the user's real links is committed.
- **Live (nightly, non-blocking):** `crates/plugin-rt/tests/live.rs` is `#[ignore]` and runs with `cargo test -p fetchdeck-plugin-rt --test live -- --ignored`. It reads links from the `LIVE_TEST_LINKS` env var, or else the gitignored `plugins/live-links.txt`, or else reports "no links" and passes. For each link it decrypts if needed (taking the first link), runs `checkOnline`, resolves, and does a 64 KiB `Range:` GET with the resolved headers. Each result is `pass`, `fail`, `blocked` or `unsupported` (no plugin matches the link yet): blocked means a `blocked by bot protection` error, or a 403/503 whose body has a challenge marker. Only `fail` fails the test.
- The live test reports a host plus a link index, never the URL, and writes a table to `$GITHUB_STEP_SUMMARY` when it is set. The `plugins-live` workflow runs nightly and on `workflow_dispatch`, uses the `LIVE_TEST_LINKS` secret, and is not a required check.
Consequences: Parsing regressions block commits, site changes show up within a day, and no test link or explicit content enters git history or the public logs.

---

## ADR-027: Encrypted Content Downloads (MEGA)
Status: accepted (2026-11-30)
Context: MEGA serves AES-128-CTR ciphertext, and the file key is wrapped by the folder or link key. The engine writes raw bytes.
Decision:
- `ResolvedDownload` gains an optional `cipher: { alg: "aes-128-ctr", key, iv }` (base64, 16 bytes each, snake_case on the Rust side). The core passes it through as `DownloadRequest.cipher`.
- The engine decrypts each chunk at its absolute byte offset: counter block = `iv + offset / 16`, skipping `offset % 16` bytes of keystream. Multi-chunk downloads, `Range:` resume and checksums all work on plaintext.
- It uses the RustCrypto `ctr` crate (new workspace dependency) with the existing `aes`.
- The MEGA plugin unwraps keys through `ctx.crypto.aesDecrypt` and talks to the public MEGA JSON API through `http.fetch`.
- MAC verification is skipped (`shortcut:`). Only public file and folder links are supported, with no login.
Consequences: Encrypted hosts fit the same engine. Corrupt ciphertext goes undetected until the MAC check is added.

---

## ADR-028: Phase 4 — Catalog Rewrite by Template Family
Status: accepted (2026-11-30)
Context: `svn_trunk/src/jd/plugins` holds 1433 hosters and 861 decrypters, many for dead hosts. About 520 are thin subclasses of four templates: `XFileSharingProBasic` (316), `KernelVideoSharingComV2` (95), `YetiShareCore` (85) and `MightyScriptAdLinkFly` (21). Free XFS/YetiShare downloads usually have a server-enforced 30–90 s countdown, and the sandbox has no way to wait. The user has no test links for these hosts.
Decision:
- Wave 6 rewrites the catalog until the Gemini 4 Neon (Medium) budget runs out. It runs end to end without pausing; when the budget is gone the wave stops and `HANDOFF.md` is written. That counts as completion.
- Order: `unit-26-plugin-wait` (host `ctx.wait` + the census script) → `unit-27-yetishare` (built from the Cyberfile code) → `unit-28-xfilesharing` → `unit-29-kvs` → `unit-30-adlinkfly` → `unit-31+` standalone batches of about 25, ordered by Tranco rank (unranked last, alphabetical).
- Each template family ships as one bundle (`hosters/<family>`, plus a decrypter where the family has folders) whose `urlPatterns` cover all live domains, with a per-domain override table. There are no per-site bundles.
- Census: before each unit, `plugins/scripts/census.ts` checks each candidate domain. A domain is alive only if DNS resolves, it answers HTTP, and the response carries the family fingerprint. Dead domains, and live domains that no longer run the template, are listed in `MAP.md` with the reason and get no plugin (live non-template domains move to the standalone pool).
- Skipped categories: Usenet (needs NNTP), sites `yt-dlp` already supports, account-only sites, and CAPTCHA-solver service plugins.
- Free (anonymous) downloads only. No premium login for catalog plugins.
- A digit "code" CAPTCHA whose answer is in the page as CSS-positioned HTML text is read by the plugin. This is a site download check, not bot protection. reCAPTCHA and hCaptcha go to the broker as token challenges. Cloudflare-style walls and proof-of-work gates still throw `blockedError()` (ADR-023).
- Testing: each plugin gets a replay test with an anonymised fixture modelled on the Java plugin's request flow (ADR-026), plus one live smoke check of the homepage or a public test file where one exists. Plugins with no working public link are marked `replay-only` in `MAP.md`.
- The Java code stays a behaviour reference only (ADR-001/023). Domain lists are facts and may be copied; logic is rewritten, never translated.
Consequences: Most supported sites per token. One template bug can break a whole family, so each family's replay tests cover its main variants. Unverified plugins are labelled as such.

---

## ADR-029: Phase 5 — Updates (Silent Plugin Channel + App Release Notice)
Status: accepted (2026-11-30)
Context: The catalog changes daily (Wave 6), but users only get plugins by building `plugins/dist` themselves. The app itself has no release channel. JDownloader's own updater lives in `org.appwork`, which ADR-001 forbids, so this design is clean-room.
Decision:
- Two channels. **App:** a tag-triggered (`v*`) GitHub Release with the full binaries for Windows, Linux and macOS. The app checks the latest release at startup and only shows a "new version" notice that opens the release page. It never replaces its own executable.
- **Plugins:** a static, signed channel on GitHub Pages (`https://yeetologist.github.io/fetchdeck/plugins/`), with no update server. It holds `index.json` (`schema`, `sequence`, and per bundle `file`, `id`, `version`, `sha256`, `size`, `minHostApi`), `index.json.sig` (base64 Ed25519 over the exact bytes of `index.json`), and the bundles.
- Publishing runs only after `FetchDeck CI` passes on `main` (`workflow_run`). CI signs with the `PLUGIN_SIGNING_KEY` secret. The public key is a constant in `fetchdeck-core`. The private key is never stored in the repo or on the VPS.
- The process that runs plugins (desktop app with its built-in core, or `fetchdeckd`) updates them silently: on startup (which also fills a fresh install) and every 6 hours, while `AppConfig.plugin_auto_update` (default `true`) is on. It verifies the signature, rejects a `sequence` lower than the last one it accepted, downloads only bundles whose sha256 changed, verifies each hash, writes atomically (temp file + rename) into `<data>/plugins`, and lets hot-reload load them. `<data>/plugins/.installed.json` records the accepted `sequence` and the files the updater installed. Only those files are removed when they leave the index; user-added `.js` files are never touched.
- `HOST_API` (an integer in `fetchdeck-plugin-rt`, starting at 1) is raised whenever `HostContext` gains a feature. A manifest may set the optional `minHostApi` (default 1). The updater skips entries newer than `HOST_API`, and the host refuses to load them.
- A `--connect` remote UI does not update anything itself. Its toggle and "Check now" act on the daemon through `POST /v1/plugins/update`. `fetchdeck-cli plugins update` runs the same update.
Consequences: Plugin fixes reach users within about 6 hours without a new app release. Any host can serve the channel because it is signed. An old app never gets plugins it cannot run. A lost signing key requires an app release with a new public key.

---

## ADR-030: Phase 6 — Account Sessions, CLI Accounts and Multihosters
Status: accepted (2026-11-30)
Context: Wave 4 built the account core (ADR-020/021), but only the test fixture implements `login`, and ADR-028 keeps the catalog free-only. Every restart logs in again because sessions live in memory. The census excluded 56 multihoster (debrid) plugins, and Wave 6 skipped account-only hosts. JDownloader (behaviour reference only, ADR-001) persists per-account cookies or API tokens on the account, orders candidates as the hoster's own accounts → multihoster accounts → free (insertion order by default, random optional, "balanced" never built), and parks a multihoster's failing host for 5 minutes. It has no automated account tests.
Decision:
- **Sessions:** `login` may return `session` (an opaque string, at most 64 KiB) in `AccountInfo`. The core seals it like the password (same key, own nonce, AAD = account id + `:session`) and hands it back to the plugin as `account.session` on later `login` and `resolveDownload` calls. A stored session counts as logged in after a restart. It is dropped when the account turns `Invalid`, is removed, or `login` returns a new one. There is no timer expiry.
- **Order:** the hoster's own enabled usable accounts → multihost accounts whose host list covers the URL's domain → free. Insertion order inside each group. Rotation and load-balancing are won't-do.
- **CLI:** `fetchdeck-cli accounts list | add <hoster> <username> | remove <id> | enable <id> | disable <id> | recheck <id>`, local only. `add` reads the password (or API key) from the first stdin line, never from argv.
- **Multihosters:** a third plugin kind, `multihost`, in `plugins/multihosters/<id>/`. `login` also returns `hosts: string[]` (bare domains), stored per account in plaintext and refreshed on each login or recheck. `resolveDownload(ctx, url, account)` returns the usual `ResolvedDownload`. A new `hostUnavailableError()` parks that domain for that account for 5 minutes (in memory) and moves on. Per-host traffic, link counts and chunk limits are not modelled.
- A URL with no hoster plugin whose domain is covered by a usable multihost account is accepted by the LinkGrabber without a probe and resolved through the multihost at download time.
- **Login:** API key in the password field only. OAuth device-code and PIN flows are a `shortcut:`.
- First services: Real-Debrid, AllDebrid, TorBox, Debrid-Link, Premiumize. All are `replay-only`, with fixtures anonymised per ADR-026 and modelled on the public API docs and the Java request flow.
- `HOST_API` goes to 2 (session and multihost kind). Wave 8 never edits `plugins/hosters`, `plugins/decrypters` or `crates/plugin-rt/tests/catalog.rs`; multihost replay tests live in `crates/plugin-rt/tests/multihost.rs`.
Consequences: One debrid key unlocks many hosters, including ones with no catalog plugin. Restarts no longer re-login. No account plugin is verified against a real account until a user adds one; a session leak is as bad as a password leak, so it gets the same sealing.

---

## ADR-031: Phase 7 — Multihoster Catalog
Status: accepted (2026-11-30)
Context: ADR-030 shipped five debrid services. The census (`plugins/census/standalone.json`) excluded 56 entries as `multihoster`; after the five done services, 52 remain. Some of them are census false positives (video hosts, forums, link mirrors), many are small or dead, and several log in with a username and password instead of an API key.
Decision:
- Wave 9 extends ADR-030's service list to the census multihoster pool (`excluded == "multihoster"`), minus Real-Debrid, AllDebrid, TorBox, Debrid-Link (both domains) and Premiumize. The pool is ordered by Tranco rank (unranked last, alphabetical) and taken 8 services per unit (`mh-01-batch-1`, `mh-02-batch-2`, …).
- A plugin is written only for a live debrid / premium-link service whose account status and host list a plugin can reach without a browser. Each is a `multihost` plugin in `plugins/multihosters/<id>/` on the acc-04..08 pattern, reusing `plugins/lib/multihost.ts`.
- **Login:** besides the ADR-030 API key in the password field, a plugin may log in with username + password through a JSON API or a form POST, and return the resulting token or cookie as `session` (sealed per ADR-030). CAPTCHA-on-login, OAuth/PIN device flows and 2FA are out of scope: such services are skipped with "login flow not supported".
- Skip reasons recorded in `MAP.md`: not a multihost (census false positive), discontinued, bot wall, login flow not supported, no usable API / needs JS eval, already covered, needs contract change. A service that needs a host, SDK or core change is skipped, not acted on.
- Scope: implementers edit only `plugins/multihosters`, `plugins/lib` (new helpers, plus additive `multihost.ts` changes that keep the existing five plugins green), `crates/plugin-rt/tests/multihost.rs` and its fixtures. Core, `build.ts`, the SDK, `plugins/hosters`, `plugins/decrypters` and `catalog.rs` are untouched.
- Testing: all `replay-only`, 4 tests per plugin in `tests/multihost.rs` (login + hosts, resolve, bad credentials → invalid, host down → host-unavailable, the last dropped when the API has no such code). Fixtures anonymised per ADR-026. No live account tests.
- The Java code stays a behaviour reference only (ADR-001); API facts may be used, logic is never translated.
- Run mode: end to end without pausing; the wave stops when the implementer quota runs out or the pool is exhausted, and `HANDOFF.md` is updated.
Consequences: More debrid services per token, each unverified against a real account. Password logins put a long-lived session token in the sealed store, with the same protection as the password.

---

## ADR-032: Phase 8 — Standalone Features and CAPTCHA Solver Services
Status: accepted (2026-11-30)
Context: Phases 1–7 cover the download engine, LinkGrabber, remote API, accounts and the plugin catalogs. Several self-contained JDownloader features (behaviour reference only, ADR-001) still have no FetchDeck counterpart: Click'n'Load, folder watch, per-host limits, a scheduler, shutdown when done, keep-awake while downloading, proxies, and paid CAPTCHA-solver services. Waves 6 and 9 run in parallel and edit only `plugins/` and the plugin-rt test files, so Rust work in `crates/` does not collide with them.
Decision:
- Wave 10 runs in worktree `../rust-features` (branch `wave-10-features`), one unit at a time, rebased onto `origin/main` and pushed to `main`. It runs end to end without pausing and stops when the implementer quota runs out, the units are done, or a decision no ADR covers comes up.
- Units, in order: `f-01-clicknload`, `f-02-folderwatch`, `f-03-hoster-rules`, `f-04-scheduler`, `f-05-shutdown-keepawake`, `f-06-proxy`, then `cs-01…` CAPTCHA solver services, 4 per unit.
- **Click'n'Load:** on by default, bound to `127.0.0.1:9666` only. Plain and encrypted (`addcrypted2`) submissions; the page's `jk` key function runs in the QuickJS sandbox with no host APIs and a 1 s timeout, then AES-128-CBC decrypts. Links go to the LinkGrabber, never auto-started. A busy port is logged and the app keeps running.
- **Folder watch:** off by default, `<data>/folderwatch`. Picks up `.txt` link lists and `.dlc`/`.ccf`/`.rsdf` containers and moves each processed file into `added/`. `.crawljob` is not supported.
- **Hoster rules:** per-domain chunk and parallel-download limits.
- **Scheduler:** start, pause and speed-limit actions at a daily time and weekdays.
- **Shutdown / keep-awake:** keep-awake on while anything downloads (default on). Shutdown when the queue finishes is off and can only be armed per session; tests use a dry-run hook.
- **Proxy:** a list of HTTP / SOCKS5 proxies, optionally per domain. The only unit allowed into the download engine.
- List-shaped settings (hoster rules, scheduler, proxies) are edited as a multi-line text box, one entry per line in a documented syntax, validated on save with a per-line error. Table editors are a `shortcut:`.
- **CAPTCHA solvers:** written in Rust in `fetchdeck-core`, not as a new plugin kind. The API key is sealed like an account password. The broker tries the configured solver first and falls back to the existing manual prompt. Dead services are skipped with the reason in `MAP.md`.
- Every setting is a field on `AppConfig`, so `update_config` carries it to the daemon and a `--connect` UI with no extra API. Features run where the core runs.
- Scope per unit: new modules in `crates/core/src/<feature>/`, additive `AppConfig` fields, wiring in `client.rs`, the Settings form in `crates/ui`, CLI and server only when the unit plan says so, tests under `crates/*/tests`. Never `plugins/**`, `catalog.rs`, `multihost.rs`, the plugin SDK, or the engine (except `f-06`). New crates only when the unit plan names them.
- Tests run without network: mock HTTP servers, temp folders, an injected clock, dry-run shutdown.
- Out of scope: UPnP / router reconnect, MyJDownloader, EventScripter (ADR-003), anything needing admin rights (system proxy, service install), `.crawljob`.
Consequences: Browser extensions and link-protection pages that speak Click'n'Load work against FetchDeck. Background features (folder watch, scheduler, shutdown) act without the UI open in daemon mode. A solver API key is as sensitive as a password and gets the same sealing.

---

## ADR-033: Phase 9 — Premium Accounts for Catalog Hosters
Status: accepted (2026-12-01)
Context: ADR-028 keeps catalog plugins free-only, and Waves 8–9 brought accounts only to multihosters. The core already routes a hoster's own accounts first (ADR-021/030) and lists any plugin with `login` in the account manager. A survey of the 135 catalog hosters against the behaviour reference found 24 standalone hosters plus both template bundles with a premium tier.
Decision:
- Amends ADR-028: catalog hosters may implement `login` and a premium resolve path. Login rules are ADR-031's: an API key, or username + password through an API or form POST, with the token or cookie returned as the sealed `session`. OAuth/PIN device flows, always-on CAPTCHA and mandatory 2FA are out of scope.
- Wave 11 covers 23 hosters in Tranco order, 6 per unit (`ha-01-batch-1` … `ha-04-batch-4`): 17 with a CAPTCHA-free login (Rapidgator and 1fichier through their API only), 5 whose login shows a CAPTCHA only when asked (a shown CAPTCHA fails the login with a plain error, `shortcut:`), and MEGA (an account with 2FA enabled fails with a plain error).
- Skipped: ctfile (always image CAPTCHA or QR), sites whose accounts are free-only, and the XFileSharing / YetiShare bundles, because one plugin id covers many sites and accounts are not domain-scoped (follow-up: a domain-scoped account contract, architect-owned).
- Behaviour: a premium account gets a direct path with no wait and no CAPTCHA. A free or expired account runs the plugin's existing free path, with its login cookies. A stale session throws `invalid`, so the core drops it and logs in once more (acc-01). Per-account chunk and connection limits are out of scope.
- Scope: implementers edit only existing hoster folders on `main` (`index.ts`, a new `replay-account.json`), additive helpers in `plugins/lib`, and `crates/plugin-rt/tests/accounts.rs`. Never `catalog.rs`, core, SDK or `build.ts`. Wave 6 keeps adding hosters in parallel; existing free replay tests must stay green.
- Testing: `replay-only`, 4 tests per hoster in `tests/accounts.rs` (login + premium + session, premium resolve without wait or CAPTCHA, bad credentials → invalid, free account → free path). Fixtures anonymised per ADR-026. No live account tests.
- Run mode: worktree `../rust-hostaccounts`, Opus reviews, opencode implements, end to end without pausing until the quota runs out or the list is done.
Consequences: Premium users of the main one-click hosters skip waits and CAPTCHAs. Every account path stays unverified until a user adds a real account.
