# FetchDeck Session Handoff — Wave 1 Checkpoint

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3)
- **Current Wave:** Wave 1 **complete (4/4 units done)**
- **Next Unit:** `unit-05-queue-persistence` (Wave 2 — `turso` SQLite schema & repository)
- **Skill to load next:** `rust-anything` (`whole-app.md`)

## Wave 1 Verification Summary
- `unit-01-container-crypto`: done — 6/6 tests (Java 25 oracle parity)
- `unit-02-byte-range-chunking`: done — 5/5 tests (Java 25 oracle parity)
- `unit-03-link-parsing-naming`: done — 5/5 tests
- `unit-04-archive-detection`: done — 5/5 tests (Java 25 `ContentView` oracle parity)
- Workspace gates: `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` (21/21 passing), `plugins/` `biome check .` & `bun run build` passing.

## Active Prerequisites for Wave 2
- **ADR-009 (Resolved):** MSVC 14.44 `cl.exe` (`VS 2022 Build Tools`) is installed and auto-discovered by `cc`; `turso` uses `default-features = false` (no `mimalloc` `#[global_allocator]` hijack). Both `turso` (`unit-05`) and `rquickjs` (`unit-09`) are unblocked locally.
- **Standing user preference:** Commit and push completed units automatically after all gates pass. Never write raw `.js` files by hand (author TypeScript under `plugins/` with `biome` + `bun`).

## Key References
- Plan & claims: [MAP.md](MAP.md)
- Decisions: [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-016)
- Domain terms: [GLOSSARY.md](GLOSSARY.md)
- CI workflow: [.github/workflows/ci.yml](.github/workflows/ci.yml)
