# Remote / SFTP

Type `sftp://user@host/path` in a pane's address bar, or open the
**Remote / SFTP** dialog for a form (host, user, key path or password).

## What works

- Browse remote directories — the pane shows remote listings.
- Create folders, rename, and delete on the server.
- Copy/paste between a remote pane and a local pane (or another remote
  pane) transfers files both directions through the same task queue.
- **Bookmarks** — save connections in the remote dialog and re-open them
  with one click; **Test connection** validates credentials first.
- Batch credential entry is remembered for the session.

## Limits

- Remote panes are list-only (the file-tree toggle is disabled there).
- Remote file preview and remote↔remote direct transfers are not wired
  yet — copy to a local pane first.
- Remote bookmarks are not pinned to the Places dock yet.
