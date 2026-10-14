# 0057 — Archive-pane clipboard ownership, drag extraction, native unzip

## Status

Accepted — archive-pane copy/paste and drag/drop work again; entry
extraction is fully in-process (no PowerShell child process).

## Context

Two independent regressions/gaps surfaced once users exercised the app's
own archive provider (`archive://…` panes):

1. **Paste unreachable**: `copy_selection` for an archive pane stages
   `archive_clipboard` and clears `self.clipboard`. Decision 0055 made the
   system `CF_HDROP` win over in-app staging, and the "clipboard empty"
   early-return fired before the `archive_clipboard`/`remote_clipboard`
   arms were ever reached — archive copies always pasted "clipboard
   empty". The same ordering dead-coded the remote-download arm.
2. **Drag used local-path semantics**: `begin_file_drag` stored
   archive-internal names as `PathBuf`s, and `try_accept_file_drop` fed
   them to `shell_copy_async`/`shell_move_async` — a shell op on paths
   that do not exist on disk.
3. **Extraction latency**: `extract_zip_entries` shelled out to
   PowerShell `System.IO.Compression` per call. Process spawn plus
   assembly load is a fixed ~1–2 s cost, making even a 200 KB preview
   extraction feel stalled.

## Decision

- **Clipboard ownership via sequence number**: `copy_selection` records
  `GetClipboardSequenceNumber()` after every in-app copy (local, archive,
  remote). At paste, an unchanged counter means the system clipboard
  still holds our own `CF_HDROP` and in-app staging is the freshest copy;
  a bumped counter means an external app copied something newer — that
  wins and all in-app staging is invalidated. This preserves 0055's
  "external copy beats stale staging" rule without needing to mirror
  virtual payloads into the system clipboard.
- **Archive drag carries provider context**: `PaneSelection::drag_archive`
  holds `(zip, inner entry paths)`, set at drag start when the source
  pane's provider is `Archive`. `take_drop` stays untouched; the drop
  side reads the payload before `clear_drag` and routes to
  `accept_archive_drop`: local destination → worker-thread
  `expand_inner_files` + `extract_zip_entries`; remote destination →
  extract into a `%TEMP%\owl-zipdrop-<pid>` scratch dir, upload its top
  level via the session, then remove it (startup sweep already collects
  stale `owl-zipdrop-*`). Archive/search destinations reject via status.
  Extraction is always a copy — nothing is ever removed from an archive.
- **Native extraction**: `extract_zip_entries` parses the central
  directory (`read_cd`), seeks to each member's local header, and writes
  stored members directly or inflates method-8 members with `flate2`
  (raw DEFLATE), verifying the central-directory CRC before writing.
  Encrypted and unsupported-method members return a clear error. No
  child process, no quoting, no PowerShell dependency. Preview
  (`extract_entry_for_preview`) and the tailcat bootstrap benefit from
  the same fast path.

## Validation

- `cargo +1.98.0 test --locked --offline`: 166 tests, including the new
  `extract_zip_entries_roundtrips_stored_and_deflated` (stored + deflate
  roundtrip, nested dirs, `..` refusal, corrupt-payload CRC refusal).
- `clippy -D warnings`, `cargo fmt`, `git diff --check` clean.
- Manual (Windows 11, debug build replaced into `D:\Programs\OwlCommander`):
  user confirmed archive-pane Ctrl+C/Ctrl+V into a local pane extracts
  files, and drag from an archive pane to another pane works; reported
  latency traced to the PowerShell spawn and removed by native
  extraction.
