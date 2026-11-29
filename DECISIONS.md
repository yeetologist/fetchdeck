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
Consequences: Cuts initial porting surface from 388 units to 12 focused workspace units across Waves 1–3.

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
