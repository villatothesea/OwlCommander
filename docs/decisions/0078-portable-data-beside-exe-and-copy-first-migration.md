# 0078: Portable data beside the EXE, with copy-first one-click migration

## Status

Accepted (2026-12-05) for v0.2.02 Batch 4, roadmap item 2. No version bump,
no release. This revives the portable layout from decision 0024 for the
v0.2.x single-exe bridge.

## Context

* In v0.2.01, both editions store settings in `%APPDATA%\OwlCommander`
  (`storage::config_dir()`). The NTFS search index
  (`ntfs_index::default_index_dir`) and the shell icon cache
  (`win_icon::icon_cache_dir`) live in `%LOCALAPPDATA%\OwlCommander`.
* v0.1.x portable builds kept everything in `Data\` beside the exe
  (decision 0024, `portable.flag`).
* The roadmap asks for:
  * explicit portable detection, never guessed from the install path
  * a Setup edition that keeps the per-user folders
  * a copy-first, verified, idempotent migration offered once, with writes
    done by the bridge

## Decision

### Layout resolution (`owl-bridge/src/data_paths.rs`)

`resolve_layout_in(exe_dir, env)` is pure and unit-tested. The first rule
that matches wins:

| # | Condition | Mode | Reason code |
|---|---|---|---|
| 1 | `OWL_PORTABLE=0` | per-user | `env-off` |
| 2 | `unins000.exe` beside the exe (Setup edition, same rule as `app_update`) | per-user | `setup` |
| 3 | `OWL_PORTABLE=1` | portable | `env-on` |
| 4 | `portable.flag` beside the exe | portable | `marker` |
| 5 | otherwise, including a bare `Data\` folder | per-user | `default` |

* **Portable:** settings and caches all live under `<exe_dir>\Data\`. The
  index goes in `Data\search-index-v1` and the icon cache in
  `Data\icon-cache-v2`.
* **Per-user:** the v0.2.01 locations, unchanged.
* `OWL_SEARCH_INDEX_DIR` still overrides the index location.
* The install path (Program Files, Downloads, …) is never consulted.
* **A `Data\` folder alone is not a switch.** The roadmap allowed "the
  presence of `Data\`" as a signal, but it is unsafe:
  * v0.1.x portable folders left `Data\` directories beside exes that have
    since been replaced by v0.2.x exes running per-user. On this machine,
    `D:\Programs\OwlCommander\` has a v0.2 exe, a v0.1 `Data\` and no
    marker.
  * tailcat looks for `Data\runtime\`.
  * Treating `Data\` as a switch would silently move such an install into
    portable mode and start writing into the old folder.
  * Only the explicit marker or env switch counts.
* The portable zip built by `scripts/package-windows.ps1` now ships
  `portable.flag`. A v0.2.01 portable folder without the flag stays
  per-user until the user adds the flag or a `Data\` folder. That is
  deliberate: no silent switch-over.

### One-click migration

* **Offering it.** The migration is offered when the layout is portable, a
  per-user `%APPDATA%\OwlCommander` and/or `%LOCALAPPDATA%\OwlCommander`
  exists, and `Data\migration.json` says it was neither completed nor
  dismissed.
* **Copy, never move.** Files are copied from the per-user folders into
  `Data\`, and the originals are never touched.
* **Files `Data\` already has.**
  * Before the first migration completes, `Data\` only holds what the app
    autosaved on its first portable start: default settings and session.
    * A file whose content is identical is skipped (`exists`).
    * A file whose content differs is first backed up to
      `Data\pre-migration\<config|cache\…>\` and then replaced
      (`replaced`).
    * Without this rule the autosaved defaults would shadow the user's real
      settings.
  * Once a migration has completed, existing files are never overwritten
    (`exists`). Re-running is idempotent.
* **Verification.** Each copy is checked for size, plus CRC-32 for files up
  to 16 MiB. A copy that fails verification is removed again and reported
  as failed.
* **Legacy auto-import.** While the migration is pending, the v0.1 legacy
  auto-import (`storage::auto_import_legacy_if_needed`) and the frontend's
  boot-time legacy import are skipped, so they cannot seed `Data\` first.
* **Caches.** The search index and icon cache are optional (`includeCaches`).
  They can be rebuilt, so skipping them loses nothing.
* **Report.** The result lists copied, skipped and failed items with their
  relative paths and bytes.
  * `migration.json` is marked `completed` only when nothing failed, so
    re-running after a partial failure retries only what is missing.
  * The originals are never touched. The report says where they are so the
    user can remove them.
* **Switch-over.** Portable mode already reads from `Data\`, so after a
  migration the frontend re-hydrates settings and session from the bridge.
  Nothing is restarted behind the user's back.
* **Where writes happen.** Every write happens in the bridge. The GUI only
  calls `data.layout`, `data.migrate {includeCaches}` and
  `data.dismissMigration`. This is app-private data, the same class as
  `settings.save`, so it does not go through the file-operation dispatcher.

### Not done

* No automatic move of a v0.2.01 per-user install into portable mode, and
  no "convert to Setup" path.
* Homepage download notes and the changelog are not edited. v0.2.02 is
  neither versioned nor released (user instruction), and the site describes
  the released v0.2.01 behaviour. The repo's user guide (`docs/guide`) does
  describe the new layout, marked as v0.2.02.

## Implementation

* `owl-bridge/src/data_paths.rs`: `resolve_layout_in`, `layout`,
  `config_dir`, `cache_dir`, `migrate_into` / `migrate_tree`,
  `layout_info`, `dismiss_migration`.
* `storage::config_dir`, `ntfs_index::default_index_dir` and
  `win_icon::icon_cache_dir` now resolve through `data_paths`. Unit tests
  always resolve per-user, so they never touch a `Data\` beside the test
  binary.
* RPCs:
  * `data.layout` → `{mode, reason, configDir, cacheDir, exeDir,
    legacyConfigDir, legacyCacheDir, legacyExists, migration,
    offerMigration}`
  * `data.migrate {includeCaches}` → `{copied, skipped, failed, replaced,
    bytes, sources, target, completed}`
  * `data.dismissMigration`
* Frontend:
  * On a live boot it reads `data.layout`. When `offerMigration` is set it
    opens the migration dialog *instead of* the boot-time legacy import.
  * Settings → About → **Copy Data from Per-User Folders**, shown in
    portable mode only.
  * The dialog has an optional caches checkbox and a report: copied, kept,
    failed, backed-up defaults, and where the originals are.
  * After copying it re-reads settings, session and bookmarks from the
    bridge.
* `scripts/package-windows.ps1` writes `portable.flag` into the portable
  zip only, and removes it before the installer is built.
* User guide (`docs/guide/{en,zh-CN,zh-TW}/getting-started.md`): a
  "From v0.2.02" note on where data lives.

## Evidence (automated)

* `data_paths` unit tests (6):
  * The rule table, including a v0.1-era `Data\` with no marker staying
    per-user, and the Setup edition winning over marker, `Data\` and
    `OWL_PORTABLE=1`.
  * A full migration copies and verifies, leaves the originals, and records
    `completed`.
  * Re-running after completion is idempotent and never overwrites.
  * A first migration backs up and replaces the defaults the app autosaved,
    and skips identical files.
  * A partial failure is reported, not marked completed, and a retry
    copies only the missing file.
  * The offer appears only in portable mode with per-user data present and
    no earlier decision.
* `server::tests::data_layout_rpcs_report_per_user_in_tests_and_refuse_migration_there`.
* `V0202.test.tsx › item 2 (ADR 0078)` (mock layout): the Settings action,
  the dialog paths, the caches toggle, and the report text, including the
  backed-up defaults and the untouched originals.

## Manual Windows validation — pending

Not performed on a desktop session:

* Extract a freshly packaged portable zip next to an existing
  `%APPDATA%\OwlCommander`. Start it and confirm the one-time offer, then:
  * **Copy Now:** settings and session appear, `Data\pre-migration\`
    holds the replaced defaults, and the originals are still present.
  * Restart: no offer.
  * Delete the zip folder: nothing is left in `Data\`.
* Run the installer edition: it stays on `%APPDATA%` with no offer.
* Drop a v0.2.02 exe into `D:\Programs\OwlCommander\` (v0.1 `Data\`, no
  marker). It must stay per-user and write nothing into that `Data\`.
