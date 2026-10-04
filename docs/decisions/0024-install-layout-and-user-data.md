# 0024 — Install layout, portable data, uninstall, and relocation

## Status

Accepted — portable `Data/`, CLI install/uninstall, Inno installer, in-app relocate (phase A–C).

## Context

OwlCommander ships as a single `OwlCommander.exe` with embedded `fd`/`rg`.
User settings and session state must persist, but users without an uninstaller
perceive `%APPDATA%\OwlCommander` as leftover junk when they only delete the
exe.

Windows does **not** notify applications when a user deletes an executable.
Automatic cleanup of `%APPDATA%` on exe deletion is **not possible** without
a registered uninstall entry or a separate uninstall tool the user runs.

## Decision

### Layout modes

| Mode | Detection | User data |
|------|-----------|-----------|
| **Portable** | `portable.flag` next to exe, or `OWL_PORTABLE=1` | `<install_root>/Data/` |
| **Per-user** (default installer later) | no flag | `%APPDATA%/OwlCommander/` |

Portable zip releases include `portable.flag`. Deleting the whole install
folder removes exe, flag, `Data/`, and extracted search tools — no separate
APPDATA sweep required.

### Uninstall

- **Portable**: user deletes install folder; document in README.
- **Installed** (phase B): Inno Setup / MSI registers `UninstallString` and
  optional checkbox “Remove settings” that deletes `%APPDATA%\OwlCommander`
  and `HKCU\Software\OwlCommander`.

### Relocation and upgrade (phase C–D)

- Record `InstallDir` in `install.json` beside exe and mirror in
  `HKCU\Software\OwlCommander` for installed builds.
- In-app **Move install** copies `{exe, portable.flag, Data, install.json}`
  to a chosen directory, rewrites registry/shortcuts, spawns new location,
  offers to remove old folder after success.
- **Upgrade** replaces binaries under the recorded `InstallDir` or user-selected
  target; portable mode upgrades by replacing exe (keeping `Data/`).

## Consequences

- `app_settings::config_dir()` portable branch; `install_manage.rs` for manifest/registry/CLI.
- `OwlCommander.exe --register-install | --uninstall [--remove-user-data] | --finish-relocate=OLD`.
- `installer/OwlCommander.iss` + `scripts/build-installer.ps1` / `install-owlcommander.ps1`.
- Settings → About: **Move install directory**, **Uninstall**.
- Upgrade: re-run installer over same `InstallLocation` or replace portable exe (keep `Data/`).
