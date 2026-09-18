# Windows opener summary (phase G)

Date: 2026-09-18

## Current behavior

- **Open selection**: shell `ShellExecute` / Explorer default verb via existing Open op.
- **Edit**: not a separate verb yet; same as open for most associations.
- **Chooser mode** (`--chooser-file`): writes selected paths and exits (G4).

## Rules to host later (from Yazi opener)

Map `open` / `edit` / `reveal` / `extract` rules from `yazi.toml` `[opener]` + `[open]` once config write-back and rule matching land. Until then, rely on Windows file associations.

## Hand-test

1. Select a `.txt` / `.pdf` / folder → Open.
2. Confirm Explorer / default app launches.
