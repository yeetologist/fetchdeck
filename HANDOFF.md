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
- **ADR-009 (`cc` missing on Windows):** `rquickjs` (`unit-09`) and native C/SQLite crates (`turso` in `unit-05`, if building from source) may require MSVC Build Tools (`Desktop development with C++`) or `clang` on `PATH`. Verify before `unit-05` / `unit-09`.
- **Standing user preference:** Commit and push completed units automatically after all gates pass. Never write raw `.js` files by hand (author TypeScript under `plugins/` with `biome` + `bun`).

## Key References
- Plan & claims: [MAP.md](MAP.md)
- Decisions: [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-016)
- Domain terms: [GLOSSARY.md](GLOSSARY.md)
- CI workflow: [.github/workflows/ci.yml](.github/workflows/ci.yml)
