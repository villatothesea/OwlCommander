# 0051 — Built-in viewer and editor (F3/F4)

## Context

Total Commander's Lister (F3) views the file under the cursor and its
editor (F4) edits text files in place. OwlCommander had a small preview
pane and F3 was bound to "find next in pane" — not Lister parity.

## Decision

- `F3` opens a modal **Lister** on the cursor file; `F4` opens the same
  overlay in **edit** mode. Inside the lister `F3`/`Shift-F3` step
  through find matches (TC behaviour); in-pane find-next keeps
  `n`/`shift-n`.
- View mode: **Text** and **Hex** chips, **Wrap** toggle, find field with
  live match count, all rendered through a virtualized `uniform_list`.
  Binary files (undecodable by the shared UTF-16/UTF-8/ANSI sniffer)
  open directly in hex; text files can still be inspected as hex.
- Edit mode is a real `TextareaState` buffer: dirty tracking, `modified`
  indicator, `Save` via `FileOp::WriteFile` (atomic temp+rename through
  the operation queue — never a direct write).
- Save guards: read-only or binary files open view-only; files loaded
  **truncated** (cap 16 MiB) refuse to save so a partial buffer can never
  overwrite a complete file; a changed-on-disk mtime refuses to save and
  asks for a reopen.
- Line endings round-trip: the loaded CRLF/LF style is preserved on
  save. Buffer is stored as the decoded string; `encode_save` re-applies
  the original ending.
- Closing with unsaved changes is a two-step gate: first Esc warns
  ("Esc again discards"), second Esc discards. Outside-click and the ×
  use the same gate.

## Consequences

- Keys: F3/shift-F3 changed semantics (were in-pane find next/prev —
  that stays on `n`/`shift-n`). Inside the lister they walk find matches.
- Read caps at 16 MiB — TC streams arbitrarily large files; we show the
  head and mark `truncated` in the toolbar.
- Known gaps vs TC Lister: no separate viewer window (modal overlay),
  no plugin-based renderers (image/multimedia inside lister), no
  encoding picker (auto-detect only), no byte-level find in hex mode
  (find searches rendered rows), editor has no syntax highlighting or
  per-character undo UI beyond the Textarea's own history.
- `View file` / `Edit file` added to the Organize menu next to Pack.

## Validation

- Engine tests in `yazi_viewer`: hex offset/grouping/ascii, find
  case-insensitivity, CRLF-preserving encode, text line extraction.
- `cargo +1.98.0 test --locked --offline` — 145 pass.
- `cargo +1.98.0 clippy --locked --offline -- -D warnings` — clean.
- `git diff --check` — clean.

### Manual Windows checklist (pending)

- F3 on a text file → scroll, wrap toggle, find + F3/shift-F3 stepping.
- F3 on a binary file → hex rows (offset + 16 bytes + ascii panel).
- F4 → edit, modified indicator, Save → content on disk, CRLF file keeps CRLF.
- F4 on read-only file → view only + banner.
- Edit, change text, Esc → warning; Esc again → discards.
- >16 MiB file → truncated badge; Save refuses.
