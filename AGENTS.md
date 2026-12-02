# FetchDeck — Agent Operating Guide

## Legal Boundary (ADR-001)
- **App:** **FetchDeck** (`fetchdeck-*` crates, GPLv3) — standalone pure-Rust port of Phase 1 core logic from `../svn_trunk`.
- **Repo:** Standalone git repo at `rust/` → `https://github.com/yeetologist/fetchdeck` (`main`).
- **Parent repo:** `d:\Documents\Github\jdownloader_mirror` is reference-only (`rust/` is in its `.git/info/exclude`). Never touch unrelated dirty files in the parent mirror.
- **Strict legal boundary:** Port verified Phase 1 logic ONLY from `../svn_trunk`. **NEVER** port, copy, or translate anything from `svn_utils` (`org.appwork`), `svn_MyJDownloaderClient`, `synthetica*.jar`, or `artwork/`. Keep zero JDownloader branding or `*.java` / `svn_trunk` provenance comments in public Rust source (`crates/*/src/`).
- **Local-only files:** `rust/plan.md` is gitignored — never commit it to `yeetologist/fetchdeck`.

## Architecture
Cargo workspace (Edition 2024, `unsafe_code = "forbid"`, `clippy::pedantic`): `crates/core` (engine, LinkGrabber, containers, extract, `turso` storage, accounts, `CoreClient`, CAPTCHA broker, scheduler/proxy/solvers), `crates/plugin-rt` (sandboxed QuickJS plugin host + `yt-dlp` fallback), `crates/server` (`/v1` API + SSE, `fetchdeckd`, Click'n'Load), `crates/ui` (GPUI desktop), `crates/cli`. `plugins/`: TypeScript catalog (`hosters/`, `decrypters/`, `multihosters/`, shared `lib/` incl. the XFS / YetiShare / KVS families), each with an anonymised `replay.json` tested in `crates/plugin-rt/tests/{catalog,multihost,accounts}.rs`; `tests/live.rs` (ignored) checks real links.

## State
Waves 1–12 (Phases 1–9 + the UNSUPPORTED.md port) are done; nothing is in progress. Open work: `MAP.md`. Latest checkpoint: `HANDOFF.md`. History (every unit row, old checkpoints): `docs/archive/MAP-history.md`. ADR-001..033 are all accepted; search `DECISIONS.md` / `GLOSSARY.md` when a question touches them, do not re-ask.

## Standing Rules
- **Ponytail:** smallest complete diff, reuse existing modules, no speculative abstractions; end each turn with 1–2 lines on what was skipped and any risk.
- **No comments:** do not write code comments (`//`, `///`, `//!`, `/* */`, `#`) anywhere in the repo (Rust, TypeScript, configs, scripts — except `#!` shebangs and generated `bun run build` fixture headers). Comments drift and mislead agents.
- **Never hand-write `.js`:** plugins are TypeScript under `plugins/` (`biome`, `bun run build`). Test-plugin bundles in `crates/plugin-rt/tests/fixtures/` are committed; rebuild after editing (CI fails on drift).
- **Rust:** zero `unsafe`, zero production `.unwrap()` / `.expect()` / `panic!()`, zero pedantic warnings, functions < 100 lines.
- **Git:** each wave runs on its own branch + worktree; one commit per unit after the gates pass, with a `MAP.md` row. At wave end the agent merges into `main` and pushes `origin/main` without asking; update `HANDOFF.md` then. Small docs-only changes go straight to `main`.

## Verification Gates (Run Before Every Commit)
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

## Known Toolchain & Crate Gotchas
- **`turso = { version = "0.9.0-pre.6", default-features = false }`**: MUST keep `default-features = false` so `turso` does not enable C-backed `mimalloc` (`#[global_allocator]` hijack).
- **`reqwest = { version = "0.12", features = ["stream", "gzip", "deflate"] }`**: Stay on `0.12` native TLS (avoids `reqwest 0.13`'s `aws-lc-rs` `cmake`/`nasm` Windows build requirement).
- **`arboard = { version = "3", default-features = false }`**: Text-only pure Rust; do not hold `Clipboard` across threads (create inside `spawn_blocking` or a dedicated OS thread for macOS/Linux/Windows `Send` safety).
- **Windows MSVC:** VS 2022 Build Tools (`MSVC 14.44` `cl.exe`) is installed and auto-discovered by `cc` (`rquickjs` & `gpui` unblocked). `7z.exe`, `yt-dlp.exe`, `bun`, `biome`, `gh`, `javac 25` are on `PATH`.
- **No `eza` under dumb terminals** (`TERM=dumb` hangs it); use `fd` / `rg`.

## Resume Checklist
1. `git status` and `gh run list -R yeetologist/fetchdeck --limit 3`.
2. Read `HANDOFF.md` and the open list in `MAP.md`, then wait for the user's direction.
3. Before touching a catalog plugin, run the live harness (`cd plugins && bun run build && cd .. && cargo test -p fetchdeck-plugin-rt --test live -- --ignored --nocapture`) and check the latest `plugins-live` run.
