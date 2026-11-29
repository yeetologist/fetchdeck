# FetchDeck Session Handoff — Wave 5 / Phase 3 Exit Checkpoint

- **Repository:** `https://github.com/yeetologist/fetchdeck` (`main`, GPLv3)
- **Progress:** **Phase 3 complete (7/7 Wave 5 units)** on top of Phase 1 (13 units) and Phase 2 (5 units).
- **Status:** Wave 5 / Phase 3 exit checkpoint. Wave 5 ran end to end without approval pauses (user directive, ADR-023). Awaiting the user's next direction.
- **Workflow:** an Opus architect/reviewer briefed one unit at a time to Gemini 4 Neon (Medium) via `delegate_task`, reviewed the diff, fixed small findings, ran the gates and the live harness, then committed and pushed.

## Completed Units & Verification (Wave 5, ADR-023..027)
- `unit-19-plugin-sdk-v2` (122 tests, +6):
  - `ctx.html.select` uses `scraper`, with an 8 MiB input cap and a 16 MiB output cap.
  - Decrypters can return rich results `{packageName, links:[{url, filename, sizeBytes}]}`. The LinkGrabber maps them like containers, and links that already have a filename skip the probe.
  - A test-only `replay` cargo feature plus the `catalog.rs` harness.
  - Live harness `tests/live.rs` reports pass, fail, blocked or unsupported, with URLs redacted, and runs nightly in the `plugins-live` workflow.
- `unit-20-pixeldrain` (126, +4): JSON API hoster and list decrypter. A reCAPTCHA token challenge is routed to `ctx.captcha`.
- `unit-21-bunkr-family` (132, +6):
  - Hosters: Bunkr (sign-URL and `/api/_001_v2` flows), Saint/turbo.cr and Cyberdrop (`api.cyberdrop.cr` `auth_url`).
  - Decrypters: Bunkr and Cyberdrop albums.
  - Shared code in `plugins/lib/`.
- `unit-22-cyberfile` (135, +3): YetiShare AJAX `file_details` / `load_files` flows, with subfolders flattened into one package.
- `unit-23-fileditch` (138, +3): direct, share and short links, and albums. **Live: blocked** by a WASM proof-of-work gate, which is not bypassed.
- `unit-24-filester` (141, +3): `/d/` is a file and `/f/` a folder. Resolves through `POST /v2/api/public/download`. Folders paginate and their subfolders are flattened.
- `unit-25-mega` (151, +10):
  - `ResolvedDownload.cipher` → engine AES-128-CTR applied at each write's absolute offset, so multi-chunk downloads and resume from unaligned offsets both work.
  - `ctx.crypto.aesDecrypt` (ECB/CBC, NIST vectors pass).
  - `mega` and `mega-folder` plugins with a subfolder filter. An end-to-end download produced a valid file signature.
- **Fixed in review:**
  - `html.select` output grew quadratically on nested matches, so it is now capped.
  - The catch-all `direct-http` example is now kept out of the loaded `dist/` root.
  - The live harness now shows redacted error text instead of a bare "plugin error".
  - Added Pixeldrain mirror domains.
  - Made the CTR seek fallible (`try_seek`), so it cannot panic.
- **Live check (11 user links):** 9 pass (Bunkr ×2, Filester ×2, turbo.cr, Pixeldrain, Cyberfile, MEGA folder, Cyberdrop). 2 are `blocked` (FileDitch file and album).
- **Gates:** `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace` (**151 passed, 1 ignored live test**), `cargo build -p fetchdeck-ui`, and in `plugins/` `biome check .` and `bun run build` with no fixture drift. CI covers Windows, Linux, macOS and the TS plugins.

## Privacy Handling of the Test Links
- The links live only in the `LIVE_TEST_LINKS` repo secret and in the gitignored `plugins/live-links.txt`.
- Replay fixtures are synthetic, with placeholder ids and names and `.invalid` CDN hosts.
- Live output names only a host and a link index, never the URL.

## Known Shortcuts (Documented in Code — `rg "shortcut:" crates plugins`)
- `crates/core/src/engine/http.rs`: no MEGA MAC verification.
- `crates/ui/src/shell.rs`: the native file picker has no extension filter.
- `crates/plugin-rt/src/host.rs`: a broken plugin bundle is retried on every hot-reload poll.
- `crates/core/src/client/remote.rs`: Remote `config()` returns the cached config on transport failure.
- `crates/core/src/client.rs`: in Remote mode, clipboard toggles from other clients are seen only after reconnect.

## Known Limits (Not Marked in Code)
- FileDitch downloads stay blocked until the host drops its WASM proof-of-work gate.
- Pixeldrain's reCAPTCHA token challenges and every other token challenge need an external API solver.
- Plugins are loaded from `<data_dir>/plugins`. Users must copy `plugins/dist/*.js` there; there is no installer or updater yet.
- Not handled: password-protected Cyberfile and Filester folders, MEGA RAID multi-part URLs and login, Pixeldrain `/d/` filesystem links, and 429 backoff in folder pagination.
- `cyberdrop-album` is covered by replay tests only; none of the user's links is a Cyberdrop album.

## Still Open After Wave 5 (from `MAP.md`)
Plugin installer/updater and in-app catalog, MEGA MAC verification and login, bot-protection bypass (intentionally excluded), live-link test history. Everything still open after Wave 4 also remains: file-picker extension filter, broken-plugin retry on each hot-reload poll, in-process TLS, per-user API auth/scopes, event replay, remote daemon shutdown, live API rebind, CLI account commands, built-in CAPTCHA solver services, persisted plugin sessions, and account rotation/load-balancing.

## Next Milestone
Await the user's direction. The likely next step is plugin distribution: bundling or installing `plugins/dist` into the data directory so the catalog works out of the box.

## Key References
- Agent instructions: [AGENTS.md](AGENTS.md)
- Plan & claims: [MAP.md](MAP.md)
- Decisions: [DECISIONS.md](DECISIONS.md) (ADR-001..ADR-027)
- Domain terms: [GLOSSARY.md](GLOSSARY.md)
- CI: [.github/workflows/ci.yml](.github/workflows/ci.yml), [.github/workflows/plugins-live.yml](.github/workflows/plugins-live.yml)
