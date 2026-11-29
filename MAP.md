# FetchDeck Migration Map

**Repository:** `https://github.com/yeetologist/fetchdeck` (public, GPLv3)
**Goal:** Port verified Phase 1 core logic from `svn_trunk` into a standalone, GPLv3 pure-Rust workspace under `rust/` (headless `fetchdeck-core` daemon, `fetchdeck-plugin-rt` QuickJS + `yt-dlp` runtime, `fetchdeck-ui` GPUI desktop app, and `fetchdeck-cli`), keeping `svn_trunk` as reference only.

## Analyzer Baseline
- Raw analyzer report: local-only `plan.md` (gitignored, not published to `yeetologist/fetchdeck`)
- Scale: `5,181` Java source files (`838,925` LOC), `48` test files, `388` units (`129` ready, `259` caution, `0` blocked, `0` keep, `1` parse error in `src/org/jdownloader/crosssystem/macos/` — out of scope).
- Dependency graph: `analyze` found 33 `unknown`-fit Java imports (`org.appwork` in 358 units, `jd.http` in 91 units) and a ~270-unit Wave 2 import cycle caused by Swing UI + controller tangling. Dropping Swing/`org.appwork` breaks the cycle into clean domain waves.
- Generic `start_here` top 10 in `plan.md` skews toward captcha/UI leaf files (`ImagePHash`, `AADecoder`, `captchaMethodChecker`, `GeeTestChallenge`, etc.); the waves below prioritize Phase 1 MVP core logic instead.

## ADR Index
See [DECISIONS.md](DECISIONS.md) for full context and consequences:
- **ADR-001** (`accepted`): GPLv3 license, legal boundary (`svn_trunk` only), placeholder name **FetchDeck**
- **ADR-002** (`accepted`): Cargo workspace (`fetchdeck-core`, `fetchdeck-plugin-rt`, `fetchdeck-ui`, `fetchdeck-cli`)
- **ADR-003** (`accepted`): Phase 1 MVP scope & Phase 2 deferrals
- **ADR-004** (`accepted`): Embedded QuickJS (`rquickjs`) + optional `yt-dlp` fallback plugin model
- **ADR-005** (`accepted`): Crate replacement map for all 33 Java dependencies
- **ADR-006** (`accepted`): Hybrid `rust-anything` JNI bridging + clean-room characterization test strategy
- **ADR-007** (`accepted`): DLC remote key-service boundary (`DlcKeyResolver` trait, configurable endpoint)
- **ADR-008** (`accepted`): RAR extraction via user-installed 7-Zip (`7z`) for GPLv3 compliance
- **ADR-009** (`accepted`): Windows `cc` toolchain prerequisite before Wave 2 (`rquickjs` / `turso`)
- **ADR-010** (`accepted`): Stop-and-review checkpoints after planning and after each Wave
- **ADR-011** (`accepted`): TypeScript plugin authoring (`bun` + `biome` → ESM JS hot-reload; never hand-write JS)
- **ADR-012** (`accepted`): Plugin sandbox (zero FS/process/env; manifest URL patterns; host `http.fetch` + cookie jar)
- **ADR-013** (`accepted`): Phase 1 in-process `fetchdeck-ui` ↔ `fetchdeck-core` behind the `CoreClient` handle
- **ADR-014** (`accepted`): `<filename>.part` + `turso` `ByteRangeMap` checkpoints + atomic rename + auto-rename default
- **ADR-015** (`accepted`): Clipboard monitor ON + smart-subfolder auto-extract ON + keep source archives by default
- **ADR-016** (`accepted`): Rust Edition 2024 + Windows/Linux/macOS GitHub Actions CI matrix

---

## Wave 1 — Pure-Logic Core Units (No Network, No GUI, No C Compiler)

| Unit ID | State | `svn_trunk` Sources | Scope & Deliverables | Notes / Risks |
| --- | --- | --- | --- | --- |
| `unit-01-container-crypto` | `done (2026-11-29)` — 6/6 tests (Java 25 oracle parity), clippy `-D warnings` & fmt clean | `src/jd/crypt/` (768 LOC, 0 ext deps), `src/org/jdownloader/container/C.java` (235 LOC), `R.java` (279 LOC), `D.java` (995 LOC) | Pure-Rust crypto helpers + offline CCF (0.7/1.0/3.0/5.0) & RSDF (AES-192-CFB8) decoders + offline DLC envelope/AES-CBC+ECB/XML v1–v3 parser behind `DlcKeyResolver` | CCF 3.0 bit/byte-box 32-bit rotate semantics; BouncyCastle `RijndaelEngine` stream padding; DLC key-service boundary (ADR-007) |
| `unit-02-byte-range-chunking` | `done (2026-11-29)` — 5/5 tests (Java 25 oracle parity), clippy `-D warnings` & fmt clean | `src/jd/plugins/download/raf/ChunkRange.java` (103 LOC, 0 ext deps), `FileBytesMap.java` (454 LOC), `MaxJumpStrategy.java` (197 LOC), `src/jd/plugins/download/HashInfo.java` (245 LOC), `PureJavaCrc32C.java` | `ByteRangeMap` (interval merge, `skippable`, `unmarked_areas`, serde snapshot), `ChunkRange` HTTP Range header builder, adaptive `ChunkScheduler`, `ChecksumSpec` parser & strength ordering | Zero external crypto/service decisions; `FileBytesMap` integer overflow & inclusive-end (`begin + len - 1`) edge cases |
| `unit-03-link-parsing-naming` | `done (2026-11-29)` — 5/5 tests, clippy `-D warnings` & fmt clean | `src/jd/plugins/ParsedFilename.java` (90 LOC), `src/jd/controlling/linkcollector/LinknameCleaner.java` (499 LOC), `src/org/jdownloader/controlling/filter/` (3,475 LOC), `src/org/jdownloader/controlling/packagizer/` (1,661 LOC) | Multipart filename parser (`.part01.rar`, `.7z.001`), package-name cleaner, URL extractor, filesize/filetype/regex filter rules, Packagizer `<jd:*>` variable replacer & grouping rules | Java regex vs Rust `regex`/`fancy-regex` (`\w`, case folding, lookaround); strip `jd.gui` refs from filter classes |
| `unit-04-archive-detection` | `done (2026-11-29)` — 5/5 tests (Java 25 oracle parity), clippy `-D warnings` & fmt clean | `src/org/jdownloader/extensions/extraction/content/` (130 LOC, Wave 0 `ready`, 0 ext deps), `multi/ArchiveType.java` (1,828 LOC), `split/SplitType.java` (1,680 LOC) | `ArchiveManifest` content tree, multipart archive pattern & magic-byte detection (RAR/ZIP/7z/TAR/GZ/BZ2/XZ), missing-part calculation, HJSplit/Unix split detection | Pattern evaluation order matters (`ArchiveType` comment: "DO NOT CHANGE ORDER") |

---

## Wave 2 — Async Headless Core Daemon & Plugin Runtime (`fetchdeck-core` + `fetchdeck-plugin-rt`)

| Unit ID | State | `svn_trunk` Sources | Scope & Deliverables | Notes / Risks |
| --- | --- | --- | --- | --- |
| `unit-05-queue-persistence` | `done (2026-11-29)` — 4/4 async `turso` tests (in-memory & disk reopen resume), clippy `-D warnings` & fmt clean | `src/jd/controlling/downloadcontroller/DownloadControllerStorable.java`, `FilePackageStorable.java` | `turso` SQLite schema & repository for packages, download items, `ByteRangeMap` resume checkpoints, grabbed links, and settings | Uses `turso = { version = "0.9.0-pre.6", default-features = false }` (ADR-009) |
| `unit-06-http-download-engine` | `done (2026-11-29)` — 7/7 async mock-server tests (multi-chunk, turso pause/resume, fallback, 503 retry, checksum, collision, throttle), clippy `-D warnings` & fmt clean | `src/jd/plugins/download/raf/HTTPDownloader.java`, `HTTPChunk.java`, `src/jd/controlling/downloadcontroller/DownloadSpeedManager.java` (268 LOC), `DownloadWatchDog.java` | `tokio` + `reqwest` multi-chunk HTTP/S engine using `ByteRangeMap` + `ChunkScheduler`, global/per-connection `BandwidthLimiter`, pause/resume, retry/backoff, checksum verification | Range fallback when server ignores `Range` / returns `200 OK`; sparse/preallocated file writes on Windows |
| `unit-07-linkgrabber-service` | `done (2026-11-29)` — 3/3 async tests (concurrent probe/filter/group/dedup, CCF/RSDF/DLC container ingest, clipboard watcher), clippy `-D warnings` & fmt clean | `src/jd/controlling/ClipboardMonitoring.java`, `linkcollector/LinkCollector.java`, `linkchecker/LinkChecker.java` | Clipboard watcher (`arboard`), URL extraction, container auto-decoding, filter + Packagizer pipeline, package grouping, concurrent HEAD/GET online availability checker | Deduplication against active download queue and staged LinkGrabber items |
| `unit-08-archive-extractor` | `done (2026-11-29)` — 7/7 tests (`extract/unpack.rs`: ZIP/7z incl. split volumes & AES, password trial, Zip-Slip refusal, rollback on failure, skip-existing, gated 7z CLI backend), clippy `-D warnings` &amp; fmt clean | `src/org/jdownloader/extensions/extraction/ExtractionController.java`, `multi/Multi.java`, `src/jd/nutils/zip/` | Post-download auto-extraction worker: pure-Rust `zip` + `sevenz-rust2` (with multi-volume `Read + Seek` adapter), external CLI fallback for RAR (ADR-008), password list trial from containers | Path-traversal sanitization (`..` / absolute paths inside archives); multi-part RAR password & volume errors |
| `unit-09-plugin-runtime` | `done (2026-11-29)` — 9/9 tests (`QuickJsHost`: per-plugin `rquickjs` runtime, 64 MiB / 30 s limits with rebuild, `http.fetch` with redirects, cookie jar & private-address blocking, mtime hot-reload, `yt-dlp` fallback; committed TS-built fixtures + CI drift check), clippy `-D warnings` & fmt clean | New design replacing `src/jd/plugins/hoster/` & `decrypter/` (ADR-004) | `fetchdeck-plugin-rt`: `rquickjs` sandboxed hot-reloadable JS plugin host (`can_handle`, `check_online`, `resolve_download`, `decrypt_links`) + optional `yt-dlp` subprocess fallback | Requires C compiler on Windows for `rquickjs` (ADR-009); sandbox network/FS capabilities |

---

## Wave 3 — GPUI Desktop App (`fetchdeck-ui`) & End-to-End Verification

| Unit ID | State | `svn_trunk` Sources | Scope & Deliverables | Notes / Risks |
| --- | --- | --- | --- | --- |
| `unit-10-core-controller` | `done (2026-11-30)` — 5/5 async tests + 1 CLI test (`client::CoreClient` handle over `LocalCore`: staged→queued confirm, concurrency limit, global/package start-pause-remove, pause/resume across restart, `Running`→`Queued` & `Extracting`→`Completed` recovery, failure state, auto-extract with container + configured passwords, decrypter expansion, event stream; `fetchdeck-cli get`) | Inserted at Wave 3 start: in-process download controller behind `CoreClient` (ADR-013) | Storage, engine, LinkGrabber, extractor, plugin host | UI and CLI are thin clients over it |
| `unit-11-gpui-shell` | `done (2026-11-30)` — 4/4 view-model tests (`ShellState` event reducer, rate/limit labels, first-run download folder), Windows launch + clean close verified by hand; `gpui-kit =0.11.0` façade (`gpui-component 0.11.0` + `gpui-pre 0.3.14`), binary `fetchdeck`, data in `data_local_dir()/FetchDeck` (`FETCHDECK_DATA_DIR` override), core calls on a tokio runtime, 3 s bounded shutdown on close | New GPUI UI replacing `src/jd/gui/swing/` (ADR-002) | `fetchdeck-ui` (`gpui` + `gpui-component`): main window, tabs (Downloads, LinkGrabber, Settings), toolbar (Start/Pause/Add Links/Speed Limit), status bar | Verify `gpui` + `gpui-component` Windows DirectX/MSVC build |
| `unit-12-gpui-views` | `done (2026-11-30)` — 11/11 view-model tests (package/file rows with collapse + selection follow, live progress/state patching, byte-map resume progress, 0-byte guard, 10k-row flatten, Settings validate + merge onto fresh config, container detection); Windows launch on a 10k-row temp `FETCHDECK_DATA_DIR` verified by hand. `DataTable` per tab with chevron toggle and package Start/Pause/Remove menu, per-file progress bars (shortcut: no per-chunk bars, core reports per-file progress only), Add Links dialog (clipboard prefill, Open container…, window drop), Settings form (6 honoured fields), `arboard` dropped from the UI | New GPUI UI replacing `src/org/jdownloader/gui/views/` | Virtualized Downloads & LinkGrabber package/link tree tables, per-chunk progress bars, Add Links / container drag-and-drop dialog, settings panel | High row-count table rendering performance & live speed/progress streaming |
| `unit-13-e2e-verification` | `done (2026-11-30)` — 76/76 workspace tests passing (+5 new E2E tests: `crates/core/tests/e2e.rs` DLC HTTP key service + multipart `.7z` container-password auto-extract, CCF/RSDF container downloads, true `Range` resume across restart without byte-0 refetch, decrypter→hoster→download with redirect/headers/filename; `crates/cli/tests/cli_get.rs` RSDF multipart archive extract + failed-archive non-hang regression); wired `config.dlc_key_service_url` HTTP resolver in `CoreClient` (ADR-007), fixed `fetchdeck-cli get` failed-archive hang, cleaned 2 `jd.*` doc comments in `crypto/mod.rs` (ADR-001 audit clean), Windows GPUI `fetchdeck` launch/close verified, `fmt` / `clippy -D warnings` / `biome` / `bun build` green | All Phase 1 crates + `fetchdeck-cli` | End-to-end integration tests (local mock HTTP range server, pause/resume across daemon restart, DLC/CCF/RSDF fixtures, multi-part archive auto-extraction), `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test` | Full Phase 1 exit gate |

---

## Open Questions & Flagged Blockers
1. **ADR-006 (Hybrid Bridge vs Clean-Room Core):** Confirm JNI `rust-anything bridge` only for standalone leaf units vs clean-room `fetchdeck-core` modules + golden test vectors for `org.appwork`-coupled units.
2. **ADR-007 (DLC Key Service):** Confirm pluggable `DlcKeyResolver` trait with user-configured endpoint (no hardcoded JDownloader service/app-ID).
3. **ADR-008 (RAR Extraction):** Confirm pure-Rust `zip` + `sevenz-rust2` + external `7z` CLI fallback for RAR to stay GPLv3-clean.
4. **ADR-009 (`cc` Missing in `doctor`):** Wave 1 is pure Rust (unblocked); MSVC Build Tools (`Desktop development with C++`) will be needed before Wave 2 (`rquickjs` / `turso`).
5. **Parse error in `svn_trunk`:** `src/org/jdownloader/crosssystem/macos/` had 1 parse error in `analyze` — out of scope for Phase 1.

## Out of Scope
See **ADR-003** in [DECISIONS.md](DECISIONS.md) (Phase 2: Account manager, CAPTCHA broker, remote HTTP/WS API; permanently dropped: Swing/Synthetica UI, `svn_utils`, MyJDownloader, UPnP reconnect, IRC chat, EventScripter, 1-to-1 Java plugins).
