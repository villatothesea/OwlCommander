# 0029: archive provider + pane provider enum

## Context

Decision 0028 made `sftp://` a pane mode. Adding a second non-local provider
(zip archive browsing) forces the seam to formalize: two parallel
`Option<…>` fields would allow invalid states and scatter provider checks.

## Decision

`MidColumnPanel` carries `provider: PaneProvider`:

```rust
enum PaneProvider {
    Local,
    Remote(yazi_remote::RemoteSession),
    Archive { zip: PathBuf, inner: String },
}
```

While non-local, `self.path` holds the display URL
(`sftp://user@host:port/cwd`, `archive://<zip>!/<inner>`) — never a usable
local `PathBuf`. Local navigation, `set_drive`, and session restore all go
through `detach_provider`.

## Archive semantics

- `yazi_archive.rs` parses the real zip central directory (EOCD tail scan →
  central records), not the preview prefix scanner — pane listings must be
  complete, not capped at 100 names.
- Enter a `.zip` file or type `archive://path.zip!/inner` → browse inside.
  `..`/up at the archive root exits to the zip's parent dir.
- Archives are **read-only**: mkdir/rename/delete report a status error
  rather than pretending to work. Copy on an archive pane stores
  `(zip, inner_paths)`; paste into a local pane extracts selected entries
  via PowerShell `System.IO.Compression` (preserving inner structure) on a
  worker thread.
- `Remote` keeps 0028 semantics unchanged.

## Executor boundary

Archive listing/extraction reads local files — no remote auth, no undo
payloads. Extraction produces real local files via a platform bridge
(PowerShell), reported through the status line; it is not routed through
`FileOp` (the dispatcher handles local fs mutations of known semantics,
archive extraction is a provider-boundary read→write transfer like remote
download).
