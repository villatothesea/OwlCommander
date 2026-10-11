# 0047 — Multi-rename tool (TC parity)

## Status

Accepted.

## Context

The original bulk rename only understood `{name}` `{stem}` `{ext}` `{i}`
`{index:NN}` — a fixed-token pattern with no search/replace, no counter
control, no case operations and no presets. Total Commander's Multi-Rename
tool (Ctrl+M in its file list; here opened from the Organize menu / command
palette) is considerably richer.

## Decision

A pure transformation engine (`yazi_rename.rs`) now computes the new names;
the only write path remains `FileOp::RenameBatch` through the operation
dispatcher (decision 0027), so queueing, progress, cancel and undo semantics
are unchanged.

Supported surface, matching TC's Multi-Rename tool:

- **Mask tokens**: `[N]` full name, `[E]` extension, `[P]`/`[G]` parent and
  grandparent directory name, `[Y] [y] [M] [D] [h] [m] [s]` file-modified
  date parts, `[C]` counter, `[Ca+b]` counter with inline start/step,
  `[Na-b]`/`[Na-]`/`[N-b]`/`[N--b]` 1-based character ranges of the original
  name. Legacy `{name}`/`{stem}`/`{ext}`/`{i}`/`{index:NN}` tokens keep
  working so old patterns and presets don't break.
- **Search & replace**: literal or regex, case-sensitive or insensitive.
  The case-insensitive literal path compares by character, not by
  lowercased byte offsets — Unicode case folding can change byte length,
  so byte offsets would slice inside multi-byte characters.
- **Case operations**: none / upper / lower / first-letter / every word.
  As in TC, the op applies to the whole resulting name including the
  extension.
- **Counter**: start, step and digit-width fields; `[Ca+b]` overrides
  start/step inline. Negative counters print unpadded.
- **Presets**: the full dialog state (mask, find, replace, flags, counter,
  case op) persists in `settings.json` under `rename_presets`. Click loads,
  right-click deletes.

## Safety

- **Preview before apply**: the table shows old → new for every row,
  recomputed live. Duplicated results get a `conflict` chip; Windows-
  illegal results (`\ / : * ? " < > |`, trailing dot/space, blank) get a
  red `invalid` chip and are skipped on apply — a name containing a
  separator could otherwise rename a file into a different directory.
- **No partial surprises**: rows whose result equals the old name are
  skipped, so `RenameBatch` only performs real renames.
- **No overwrites**: `RenameBatch` reports an existing destination as an
  error instead of overwriting (pre-existing behavior, preserved).

## Deliberate gaps vs Total Commander

- No `[A]` (counter with letters) and no file-content/plugin fields
  (`[=tc.*]`, ID3/EXIF via plugins) — we have no TC plugin interface.
- No per-row manual rename inside the preview list.
- No "rename files in subfolders" recursion — the tool operates on the
  current selection only.

## Verification

- `cargo +1.98.0 test --locked --offline -p example-dock` — 130 tests
  pass, including token expansion, `[N]` ranges, counter inline/dialog,
  parent/date tokens, regex and literal replace (incl. the Unicode-safe
  case-insensitive path), case ops, invalid-name flagging and preset
  serialization round-trip.
- `cargo +1.98.0 clippy --locked --offline -p example-dock -- -D warnings`
  — clean.
- Manual Windows validation pending: open the dialog on a mixed
  selection, exercise `[N2-5]_[C10+3]`, a regex find, a case op, save and
  reload a preset, and confirm invalid names are skipped on apply.
