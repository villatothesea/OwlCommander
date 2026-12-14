# 0037 — Homepage-hosted update channel

## Status

Accepted — `dl/latest.json` on the product homepage is the primary update
source; GitHub Releases remains the fallback. Updates replace only the exe.

## Context

The self-updater originally polled GitHub Releases in a dedicated public
repo (`villatothesea/OwlCommander-releases`). Two problems: the download
site and the update source lived in different places, and updates via zip
forced users to re-unpack a bundle — risky beside a `Data/` config folder
(0024).

## Decision

### Distribution layout (static site, Cloudflare Pages)

`Homepage/scripts/publish.mjs` emits `_site/dl/`:

- `OwlCommander.exe` — the bare executable, taken from the packaged
  portable folder matching `examples/dock/Cargo.toml`'s version
  (`dist/OwlCommander-<ver>-portable/`), falling back to
  `artifacts/release-v*`.
- `OwlCommander.exe.sha256` — `<hex>  OwlCommander.exe` sidecar.
- `README.txt` — copied from the same package.
- `latest.json` — `{version, exe_url, exe_size, sha256_url, readme_url?,
  readme_sha256?}`; URLs are site-relative.

Only the zip matching the shipped release is bundled under `_site/dist/`
(first-install bundle; older zips can carry a stray `Data/` snapshot).

### Client behavior

`fetch_latest()` order:

1. `OWL_UPDATE_API_URL` env override (GitHub-shaped; local mock testing).
2. `https://owlcommander.pages.dev/dl/latest.json`.
3. GitHub Releases API fallback when the manifest is unreachable.

The app already polls ~4 s after launch, which is equivalent to push for
a static site. Download, `.sha256` verification, rename-swap and relaunch
are unchanged. Only the exe is swapped; `README.txt` is refreshed beside
the exe only when the manifest's `readme_sha256` differs from the on-disk
hash, and a readme failure never blocks the exe swap.

## Consequences

- No API server or token required on either channel.
- The exe-only update cannot clobber user settings (`Data/` or
  `%APPDATA%` are untouched).
- First-time users who want portable `Data/` layout still get
  `portable.flag` via the zip, linked as the secondary download.

## Amendment (2026-12-14) — NSH shell re-checks in the background

The NSH UI (`app-nsh`) ran the silent check only once, right after the
bridge connected. An OwlCommander window left open across a release (v0.2.05
was published while a v0.2.04 session was running) — or one whose startup
check failed before the network was up — never turned the title-bar owl
green until restarted. `startUpdateRecheckLoop()` now repeats the silent
`update.check` every `UPDATE_RECHECK_MS` (10 min) while the live bridge is up
and no install is running. A silent check toasts only when it sees a version
it has not announced yet (`shouldAnnounceUpdate`); the owl tint follows
`updateInfo.updateAvailable` and a failed re-check keeps the last result.

Validation: Windows 11 Home 10.0.26300, `nsh test --target windows` with a
real `owl-bridge.exe` — a v0.2.04 bridge against the live manifest (0.2.05)
tints `titlebar-owl-button` `ok` green within ~1 s of launch; with the
re-check interval shortened, a manifest that turns newer after launch
tints the owl without a restart.
