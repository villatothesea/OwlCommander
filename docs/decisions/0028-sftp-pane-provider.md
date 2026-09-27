# 0028: sftp:// locations in the main file panes

## Context

`yazi_remote` (OpenSSH `ssh`/`scp`/`sftp` subprocesses) already powers the
remote overlay: bookmarks, listing, mkdir/rm/rename, download/upload. But the
main file panes (`MidColumnPanel`) only understand local paths — `DirEntry` is
fed by `std::fs::read_dir` and every op assumes a local `PathBuf`. Before this
decision, typing `sftp://` in a path bar merely pre-filled the session and
opened the overlay; browsing a remote host inside a pane was impossible.

AGENTS.md requires preserving `Location`/provider capabilities end-to-end and
not collapsing every location into a local `PathBuf`.

## Decision

Remote browsing is a **pane mode**, not a separate view:

- `MidColumnPanel.remote: Option<RemoteSession>` marks remote mode. While set,
  `self.path` carries the display URL `sftp://user@host:port/cwd`. The `sftp://`
  scheme cannot parse as a Windows path, so accidental local `PathBuf` use of
  it is inert rather than destructive.
- Remote `DirEntry.full` holds the remote absolute path (`/var/log/x`). It is
  display/identity data only — file ops on a remote pane are routed through
  remote executors, never through the local `std::fs` paths.
- Listing is asynchronous: `kick_remote_listing` runs
  `list_remote_with_timeout` on a worker thread (mpsc + executor timer, same
  pattern as `folder_bytes`); `reload_listed` converts cached `remote_rows`
  into `DirEntry` rows so render never blocks on SSH.
- Navigation: `navigate_to("sftp://…")` attaches a session (auth fields merge
  from the pane's existing session when host/port match, or from the
  workspace-level `remote_session`); entering a remote dir joins with
  `join_remote`; `go_up` uses `parent_remote`. Navigating to a local path
  detaches remote mode.

## Executor boundary (extends 0027)

Remote ops do **not** go through the local `FileOp` dispatcher — they are not
local filesystem mutations and cannot produce `EditOp` undo payloads. They run
on dedicated worker threads that report via status/refresh:

- `remote_mkdir` / `remote_rm_*` / `remote_rename` for mkdir/delete/rename.
- `download_file` / `upload_file` for cross-provider transfer:
  - copy on a remote pane stores `(session, remote_paths)` in
    `remote_clipboard`; paste on a local pane downloads into its directory;
  - paste on a remote pane with local clipboard paths uploads them into the
    remote cwd.

## Safety semantics

- Remote delete is **permanent** (SFTP has no recycle bin). The status line
  says so; undo is not offered. This is honest — not represented as recycling.
- Remote ops are not undoable; `EditOp` never stores remote paths.
- Errors surface via `remote_error` (rendered in the pane) and the status
  line; a failed attach leaves the pane on its previous location.

## Explicitly not done

- No preview/thumbnails for remote files (would require a fetch cache;
  preview stays local-only).
- Remote→remote transfers, recursive remote copy, chmod/permissions editing.
- The remote overlay remains for auth/bookmark management — attaching via a
  path bar reuses its stored credentials but cannot enter new passwords.
