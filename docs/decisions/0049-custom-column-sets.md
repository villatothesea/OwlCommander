# 0049 — Custom column sets

## Status

Accepted.

## Context

Total Commander's *Configuration → Custom columns* lets the user define
named column views and switch between them per tab. The pane list was a
fixed responsive layout (Name / Size / Modified / Type with Type and
Modified dropping at ~520/380 px) with no way to add Extension, Created
or Attribute columns — three of the most-used TC columns — and no way to
slim the list to name-only.

## Decision

- `DirEntry` gains `readonly` (FILE_ATTRIBUTE_READONLY via
  `meta.permissions().readonly()`). Archive/search/remote-derived
  entries carry `false` — their providers expose no writability bit.
- The pane stores a `cols: u8` bitmask (`COL_SIZE`, `COL_MTIME`,
  `COL_TYPE`, `COL_EXT`, `COL_CTIME`, `COL_ATTRS`). Name is always
  rendered; every other cell is opt-in. Default `COLS_DEFAULT`
  (size+mtime+type) reproduces the historical layout exactly.
- Row order is fixed: Name · Ext · Size · Modified · Created · Attrs ·
  Type. Tree rows share the same mask so the shared header stays
  honest. The existing width-driven drops still apply on top: Modified
  hides below ~380 px and Type below ~520 px regardless of the mask —
  the mask is a user choice, the responsive drop is a layout fallback.
- The column header renders the same cells with sort arrows. New sort
  keys: `7` = bare extension (dirs group under ""), `8` = attrs
  (readonly, hidden tuple). Sort `3` (type) is unchanged. The sort
  dropdown lists all fields, not just visible ones — TC behaves the
  same way.
- Entry point: path-bar More (⋯) → *Columns ▸*. Three presets —
  **Brief** (name only), **Full** (default set), **All** (every column)
  — plus per-column checkmark toggles.
- Persistence: `app_settings.list_columns` (u8, serde default 7). A
  change writes back as the global default that new panes inherit —
  matching TC, where column views are a configuration, not transient
  per-tab state. Session files keep only paths/layout as before.
- Attrs column renders condensed DOS letters `r`/`h` (or `-`) rather
  than the full `Type/Attrs` text the `linemode` permissions flag adds
  to the Type cell — both coexist.

## Safety

- Read-only feature — no write path added. `readonly` is display data
  only; no operation consults it yet (UAC-elevation work may later).

## Deliberate gaps vs Total Commander

- No free-form column *editor*: columns cannot be reordered or given
  custom widths via the set (Size/Modified keep their drag-resize
  handles; Ext/Attrs are fixed-width). TC's `tc.name`, `tc.ext` plugin
  field catalogue (media, EXIF, version info, checksum columns) is not
  implemented — our set covers filesystem metadata only.
- Column sets are global, not named per-tab profiles; TC can assign a
  different saved view to each tab.
- No footer/total row and no per-column alignment options.

## Verification

- `cargo +1.98.0 test --locked --offline -p example-dock` — 137 tests,
  including new `col_set_tests`: extension sort groups files by
  lowercase ext with dirs first; attrs sort orders the
  (readonly, hidden) tuple both directions.
- `cargo +1.98.0 clippy --locked --offline -p example-dock -- -D warnings`
  — clean.
- Manual Windows validation pending: More → Columns ▸ presets and
  toggles; confirm header cells match row cells in both list and tree
  view; confirm the choice survives a restart (settings.json
  `list_columns`); sort by Ext/Created/Attr headers.
