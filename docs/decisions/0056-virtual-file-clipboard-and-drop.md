# 0056 — Virtual-file clipboard and drop (Explorer zip view)

## Status

Accepted — `win_clipboard` reads the OLE virtual-file formats
(`FileGroupDescriptorW` + `FileContents`) when `CF_HDROP` is absent, and a
vendored `[patch.crates-io]` copy of `gpui-pre-windows` 0.3.6 accepts the
same payload on `IDropTarget`, materializing it to a `%TEMP%` staging dir
that the app consumes and deletes.

## Context

Explorer's zip-folder view (and other shell namespace extensions) do not
export real file paths. A copy/drag from inside an opened zip publishes
only `FileGroupDescriptorW` (names/attributes) plus `FileContents` streams
addressed by `lindex`; there is no `CF_HDROP`. Two paths therefore failed:

1. **Paste**: `win_clipboard` only understood `CF_HDROP`, so Ctrl+C inside
   a zip looked like an empty clipboard.
2. **Drag-in**: the `gpui-pre-windows` `IDropTarget` rejects any drag
   without `CF_HDROP` (`DROPEFFECT_NONE` at `DragEnter`), so a zip drag
   never reached `ExternalPaths`.

`gpui-pre-windows` is a frozen baseline component. Patching it is done
explicitly here: `vendor/gpui-component/vendor-patches/gpui-pre-windows/`
is a byte-for-byte copy of the published 0.3.6 crate (identical to
`vendor/zed@68ec865b` `crates/gpui_windows`) plus a confined diff in
`src/window.rs`; `vendor/gpui-component/Cargo.toml` gains a
`[patch.crates-io]` path entry. The root workspace's `gpui-pre-windows`
0.3.5 (`yazi-gui-poc`) is untouched.

## Decision

- **Format detection**: `RegisterClipboardFormatW(CFSTR_FILEDESCRIPTORW)`
  per call (no cached static; the id is per-session but stable in
  practice). Descriptor entries are read with `read_unaligned` — the wire
  layout packs `FILEDESCRIPTORW` at a 4-byte offset (`cItems: u32` then
  tightly packed array), not the C struct's natural alignment.
- **Path safety**: descriptor names are split on `/` and `\`; empty, `.`,
  `..`, and `:`-containing components are dropped before joining under the
  destination, so traversal payloads cannot escape the target dir.
- **Clipboard paste** (`win_clipboard::materialize_clipboard_virtual_files`):
  `OleGetClipboard` → `IDataObject` → `FileContents` per index, reading
  `TYMED_ISTREAM` first with `TYMED_HGLOBAL` fallback. `paste_clipboard_with`
  prefers the system clipboard over in-app staging (consistent with 0055).
  Local panes materialize straight into the pane dir; remote panes
  materialize into `%TEMP%\owl-zippaste-<pid>\`, upload via
  `yazi_remote::upload_file` on a worker thread, then remove the scratch
  dir. All COM calls happen on the calling thread only — no interface
  pointer crosses a thread boundary.
- **Inbound drop** (patched `window.rs`): `DragEnter` falls through to
  virtual-payload detection when `CF_HDROP` is absent, fabricates the
  staging paths `%TEMP%\gpui-zipdrop-<pid>-<n>\<top>` and reports them via
  the existing `FileDropEvent::Entered { paths: ExternalPaths }`; `Drop`
  materializes the streams *before* emitting `Submit` so the reported paths
  exist when the app's drop handler copies them; `DragLeave` discards the
  staged state without creating directories.
- **Staging cleanup**: `MidColumnPanel::accept_external_drop` detects
  `gpui-zipdrop-*` parents and removes them after the copy/upload finishes
  (all provider arms, including rejection). `sweep_stale_virtual_staging()`
  runs once at startup and removes `gpui-zipdrop-*`/`owl-zippaste-*` dirs
  idle for >15 min, covering drops that never reached a drop handler and
  crashed runs while sparing a concurrent instance's live staging.
- **Copy semantics unchanged**: virtual-file payloads are copy-only — the
  shell offers no move semantics for zip members, matching 0055.

## Consequences

- Explorer zip-view copy → paste and drag → drop now work into local and
  remote panes, including nested directory trees.
- The vendored patch directory is the single source of truth for the
  `gpui-pre-windows` 0.3.6 delta; upgrading the snapshot means rebasing the
  `window.rs` diff, which is confined to the `WindowsDragDropHandler`
  region (~200 lines).
- Temporary files live only under `%TEMP%` with app-owned prefixes and are
  removed after consumption or at the next startup sweep.

## Verification

- `cargo +1.98.0 check/clippy -p example-dock --locked --offline`: clean,
  `-D warnings` passes; the patched crate compiles as
  `gpui-pre-windows 0.3.6 (vendor-patches/gpui-pre-windows)`.
- `cargo +1.98.0 test -p example-dock --locked --offline`: 165 pass.
- Manual Windows validation (Explorer zip drag/paste into local and remote
  panes, nested paths, duplicate names, traversal rejection): **pending** —
  record machine/OS and exact results here before release.
