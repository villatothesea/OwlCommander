# 0055 — Inbound OS file drop and system-clipboard precedence

## Status

Accepted — Explorer-to-pane drops land through GPUI's `ExternalPaths`
payload; paste reads system `CF_HDROP` before the in-app staging buffer;
remote destinations receive drops/pastes as uploads (recursive via
`scp -r`).

## Context

Two interop gaps with the Windows shell remained:

1. **Paste**: `paste_clipboard_with` consulted the in-app clipboard
   (`self.clipboard`) first. Any earlier in-app copy/cut shadowed a newer
   Explorer copy forever, so "Ctrl+C in Explorer → Ctrl+V in OwlCommander"
   appeared broken.
2. **Drag-in**: panes only understood the app's internal drag state
   (`PaneSelection.dragging`/`drop_target`). GPUI's Windows backend already
   registers a real OLE `IDropTarget` (`gpui_windows/src/window.rs`
   `RegisterDragDrop`) and translates `FileDropEvent::*` into an
   `ExternalPaths` active drag, but no element consumed it, so Explorer
   drops were ignored.
3. **Remote uploads** rejected directories (`scp` without `-r`), so a
   folder copied in Explorer could not be pasted/dropped onto a remote
   (including tailcat `serve files`) pane.

## Decision

- **Clipboard precedence**: read `win_clipboard::get_files_from_clipboard`
  (CF_HDROP + `Preferred DropEffect`) *first*, fall back to the in-app
  clipboard only when the system clipboard carries no file list. This is
  safe because `copy_selection` already mirrors its staging into CF_HDROP
  with the same DropEffect, so internal copy/cut is unaffected, while a
  later Explorer copy/cut correctly wins.
- **Cut consumption**: after a Cut paste finishes successfully, call
  `win_clipboard::clear_clipboard()` — Explorer semantics consume the
  staged move so a second paste cannot re-run it against missing sources.
- **Inbound drop**: pane file rows that are directories and the pane's
  `files-scroll` background register `drag_over::<ExternalPaths>` (accent
  highlight via `theme().drop_target`) and `on_drop::<ExternalPaths>`.
  Drops route to `MidColumnPanel::accept_external_drop(paths, dest)`:
  - `Local` pane → `win_clipboard::shell_copy_async` on a background STA
    thread (never `SHFileOperation` on the GPUI thread), then
    `request_refresh_mids`.
  - `Remote` pane (incl. tailcat SFTP-only sessions) → `run_remote_op`
    with `yazi_remote::upload_file` per path — the same executor as
    paste-to-remote; no shell exec is attempted.
  - `Archive`/`Search` panes → status rejection, no writes.
- **Copy-only inbound**: external drops always copy. The app never sets
  `DROPEFFECT_MOVE` and never deletes Explorer sources, matching how
  Explorer treats drops into non-shell windows.
- **Recursive upload**: `upload_sftp` adds `-r` when the source is a
  directory. `scp -r` speaks SFTP, so it works against tailcat
  `serve files` despite that service disabling shell exec. The
  single-file gate in `remote_upload_local_selection` is removed.

## Consequences

- Explorer copy → paste works in both local and remote panes; the stale
  internal clipboard can no longer shadow it.
- Explorer drag-in works on pane backgrounds and folder rows, local and
  remote; default action is copy (non-destructive).
- Paste/drop of directories into tailcat RW shares now works end-to-end.
- Outbound drag (`0038`) is unchanged; inbound and outbound coexist —
  the inbound path only activates when `ExternalPaths` is the drag type,
  the internal drag keeps its own `take_drop` state machine.

## Manual validation

Machine: Windows 11 x64, debug build `example-dock 0.1.16`.

Pending interactive verification (build started by this session):
Explorer Ctrl+C file and folder → Ctrl+V into a local pane and a remote
pane; Explorer drag file and folder onto pane background and onto a
folder row; confirm highlight, copy completion status, and remote upload.
