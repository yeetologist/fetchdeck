<p align="center"><img src="assets/icon-256.png" width="128" height="128" alt="FetchDeck icon"></p>

# FetchDeck

Standalone GPLv3 pure-Rust multi-chunk download manager with LinkGrabber, container/archive support (DLC/CCF/RSDF + ZIP/RAR/7z), hot-reloadable TypeScript plugins compiled for embedded QuickJS (`rquickjs`) + optional `yt-dlp` fallback, and a native **GPUI** desktop UI.

## Workspace Layout

| Path | Description |
| --- | --- |
| `crates/core` | `fetchdeck-core` — pure-logic domain modules (containers, crypto, byte-range chunking, link parsing, archive detection) + headless Tokio download/LinkGrabber daemon + `turso` SQLite persistence |
| `crates/plugin-rt` | `fetchdeck-plugin-rt` — hoster/decrypter plugin traits + sandboxed QuickJS (`rquickjs`) runtime + optional `yt-dlp` fallback |
| `crates/ui` | `fetchdeck-ui` — native desktop app built with GPUI (`gpui` + `gpui-component`) |
| `crates/cli` | `fetchdeck-cli` — thin headless CLI for scripted downloads and smoke testing |
| `plugins/` | TypeScript plugin SDK and examples (linted with Biome, bundled to ESM via Bun for `rquickjs`) |

## Status

**Phase 1 MVP complete (13/13 units)** — 76 workspace tests passing across Windows, Linux, and macOS CI (`cargo fmt`, `cargo clippy -D warnings`, `cargo test`, `biome check`, `bun run build`). See [HANDOFF.md](HANDOFF.md) for the Wave 3 / Phase 1 exit summary.

## Quick Start

```sh
# Desktop app (GPUI)
cargo run -p fetchdeck-ui

# Headless CLI download (URLs or .ccf / .rsdf / .dlc containers)
cargo run -p fetchdeck-cli -- get --dir ./downloads https://example.com/file.bin

# Decode a container to JSON
cargo run -p fetchdeck-cli -- decode-container sample.ccf
```

## Development & Verification

```sh
# Rust workspace (Edition 2024)
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# TypeScript plugins (Biome + Bun)
cd plugins
biome check .
bun run build
```

## Architecture & Migration Docs
- [MAP.md](MAP.md) — Wave 1–3 unit roadmap and live status
- [DECISIONS.md](DECISIONS.md) — Architecture Decision Records (ADR-001..ADR-016)
- [GLOSSARY.md](GLOSSARY.md) — Domain terminology map

## License
GNU General Public License v3.0 or later ([LICENSE](LICENSE)).
