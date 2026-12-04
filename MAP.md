# FetchDeck Map

**Repository:** `https://github.com/yeetologist/fetchdeck` (GPLv3). Waves 1–14 are done (Wave 14 on `wave-14-ytdlp-port`, ready to merge into `main`); every unit row (`unit-01`..`unit-140`, `upd-*`, `acc-*`, `mh-*`, `f-*`, `cs-*`, `ha-*`, `ui-*`) and the per-wave notes are in [docs/archive/MAP-history.md](docs/archive/MAP-history.md). ADRs: [DECISIONS.md](DECISIONS.md).

A new wave adds its section and unit table here; move it to the archive once the wave is merged.

## Upstream Sync 2026-12-03 (branch `upstream-2026-12-03`)

Report: [docs/upstream/2026-12-03.md](docs/upstream/2026-12-03.md).

| Unit ID | State | Notes |
| --- | --- | --- |
| `up-01-imx-redesign` | `done (2026-12-04)` | New `.img-title` / "File size" / `.gal-title` / `.gal-sum` selectors with old ones as fallback; gallery items named from the thumbnail `title`. |
| `up-02-wikifeet-tdata` | `done (2026-12-04)` | Lazy `tdata` match now ends at `};</script` or `tbody`. |
| `up-03-viet69-og-title` | `done (2026-12-04)` | `og:title` minus " - Viet69", slug fallback. |
| `up-04-xvideos-throttle` | `done (2026-12-04)` | Matches the upstream per-host request interval. |
| `up-05-arte-geo` | `done (2026-12-04)` | `ERROR_GEOLOCATION` with no streams → `blockedError`. |

## Pixeldrain eu.cc proxy (branch `pixeldrain-eucc`)

| Unit ID | State | Notes |
| --- | --- | --- |
| `px-01-eucc-proxy` | `done (2026-12-04)` | `*.pixeldrain.eu.cc` links accepted; account-less pixeldrain.com links download via `cdn.pixeldrain.eu.cc/{id}` unless `plugin_flags` has `pixeldrain.official`; accounts use the official API. New `ctx.flag(name)`. UI notice on Add Links / paste with Keep proxy / Use official / Add account + "Don't show again"; Settings checkbox. |
| `px-02-clipboard-notice` | `done (2026-12-04)` | `CoreClient::clipboard_links()` broadcasts clipboard-monitor batches; the UI raises the same notice (one at a time, opened on next render). |

## Remove with files (branch `remove-with-files`)

| Unit ID | State | Notes |
| --- | --- | --- |
| `rm-01-delete-files` | `done (2026-12-04)` | Del / "Remove (Del)" in Downloads opens a dialog: Cancel, Remove from list (Enter), Remove and delete files. `CoreClient::{remove, remove_items}` take `delete_files`; `?files=true` on `DELETE /v1/packages/{id}` and `POST /v1/downloads/remove`. Deletes `.part` + HLS sidecar always and the final file only for Completed items; removes the item folder if empty, never the default download dir; extracted output untouched; permanent delete. Remove finished and LinkGrabber Del stay list-only. |

## UI search (branch `ui-search`)

| Unit ID | State | Notes |
| --- | --- | --- |
| `ui-01-search` | `done (2026-12-04)` | Add Account hoster picker is a searchable `Select`. Downloads and LinkGrabber each get a search box (case-insensitive substring on package name, file name, URL, hoster) with a "shown / total links" count; partially matching packages show only matching links, auto-expanded. `Tree::set_query` filters; Del on a partially shown package removes only its visible links; Start/Pause stay per package. Ctrl+F focuses the current tab's box, Esc clears; query is not persisted. |
| `ui-02-rg-url` | `done (2026-12-04)` | LinkGrabber search box no longer stretches vertically. Rapidgator URL pattern accepts `/file/<id>/<name>` without `.html` (was reported offline without a request); live check of 5 such links reaches the page, free path stops at "premium only" for 499 MB parts. |
| `ui-03-url-tolerant` | `done (2026-12-04)` | Plugin URL patterns accept trailing text like upstream's `find()`: extra `/segment`, trailing `/`, `?`/`&` params, `#hash`. Codemod on `^https?…$` patterns (`(?:[/?#].*)?$`) plus hand fixes (kvs, xfilesharing, yetishare libs, ~30 plugins). 13 file/folder decrypters (mega-folder, swisstransfer-folder, gaskrank, vimeo-lists, …) stay strict to avoid stealing single-file links. Guard: `bun run test:urls` (`plugins/scripts/url-variants.ts`) in CI. Domain drift report: `docs/upstream/2026-12-04-url-domains.md`. |

## Open Work (candidates, wait for the user's direction)

**Engine / plugin runtime**
- URL domain drift vs upstream: 13 plugins miss mirror domains, see [docs/upstream/2026-12-04-url-domains.md](docs/upstream/2026-12-04-url-domains.md).
- Binary `http.fetch` (image CAPTCHAs: XFS image variant, FastShare, Nitroflare legacy, uloz.to, …), POST-body downloads (Upfiles, ZMags, Smash refresh) and a no-follow fetch option (`getshared`).
- Host crypto helper (MD5 / SHA-1 / PBKDF2 / RSA): unblocks MEGA login + MAC check, sendspace, webshare.
- CAPTCHA on login through the broker (filefactory); broken-plugin retry on every hot-reload poll; file-picker extension filter.

**Catalog**
- TurboBit (+47 aliases) and hitfile: hCaptcha / reCAPTCHA + wait, broker-solvable like `flyfiles`.
- XFS http option (filedd, loadstar); offline markers for upload.tn, xdisk.site; k2s.cc; move `camwhores` / `baddiesonly` onto `lib/kvs.ts`; povr.com may fit `badoinkvr`.
- Domain-scoped accounts for the XFS / YetiShare families; account-only sites (Wave 6 skips, the `unit-119` list); password-protected shares.
- Every catalog plugin is `replay-only`: add real links to `LIVE_TEST_LINKS` / `plugins/live-links.txt`; live-link test history; in-app plugin catalog.

**Accounts / multihosters**
- Server-side transfer polling (rpnet, rapidb, storageportal, pliko, fakirdebrid, uploadedpremiumlink, zapiszse; dailyleech, filebit need a contract change); HTML-scraped host lists (deepbrid, linksvip).
- OAuth device-code / PIN logins; AllDebrid delayed links, TorBox readiness, Premiumize queue hosts; per-host traffic and chunk limits; `QuotaExhausted` auto-clear; `fetchdeck-cli accounts --connect`; a live account harness (no login is verified against a real account).

**Server / features**
- In-process TLS, per-user API auth / scopes, event replay, remote daemon shutdown, live API rebind, remote shutdown-when-done.
- Click'n'Load package name + passwords and a live listener toggle; table editors for rules / schedule / proxies; sealed proxy credentials.
- Solvers: traffic through the proxy, reCAPTCHA v3 / enterprise, solve feedback, more services (azcaptcha, captchas.io, cheapcaptcha); none verified against a real key.

**Won't do:** account rotation / load-balancing (ADR-030); Swing/Synthetica UI, `svn_utils`, MyJDownloader, UPnP reconnect, IRC chat, EventScripter, 1-to-1 Java plugins (ADR-003).
