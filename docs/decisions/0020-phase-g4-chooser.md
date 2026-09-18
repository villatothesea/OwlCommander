# 0020: Phase G4 chooser mode

Date: 2026-09-18

## Status

**G4 in progress**. G3: [0019](0019-phase-g3-sort-from-config.md). Keymap backlog still deferred.

## Must deliver

1. Args: --chooser-file <path>, --chooser-cwd <path> (also = form).
2. Banner + Confirm / Cancel buttons when enabled.
3. Confirm writes selected local paths (one per line) and optional cwd, then quits.
4. Cancel quits without writing chooser-file.
5. Normal launch unchanged.

## Out of scope

Full Yazi CLI parity, DDS multi-instance, Lua/keymap expansion.

## Hand test

Launch with --chooser-file and --chooser-cwd under TEMP, select files, Confirm, inspect output files.
