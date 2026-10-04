# 0030: archive entry preview via %TEMP% extraction cache

## Context

Decision 0029 made `archive://<zip>!<inner>` a browsable pane location, but
the preview panel treats `MidColumnPanel::selected` as a local `PathBuf` —
for archive panes that string is the inner path, so every preview fell into
the "unreadable" error branch. Remote rows have the same mismatch.

## Decision

`PreviewPanel` resolves its target through a `PreviewTarget` seam instead of
assuming `selected` is a local path:

```rust
enum PreviewTarget {
    Empty,
    Dir(String),                     // local dir hint
    File { display: String, path: PathBuf },  // real local file
    Note { title: &'static str, detail: String },  // remote/archive-dir/pending/error
}
```

`File.path` is always a real local path; for archive entries it is a
**preview cache extraction** while `display` keeps the `archive://` URL for
labels and page-track identity.

## Cache semantics

- Cache root: `%TEMP%/owl-archive-preview/<hash>/` where `hash` covers
  canonical zip path + length + mtime — a rebuilt zip lands on a fresh slot
  instead of serving stale content (`preview_cache_key`).
- `extract_entry_for_preview(zip, inner)` reuses the PowerShell
  `System.IO.Compression` bridge (same pattern as paste-extraction),
  preserving the inner directory structure under the slot dir so the file
  name (and its extension) survives for `classify_name`.
- Size gate: entries over `MAX_PREVIEW_EXTRACT_BYTES` (256 MB) get a hint
  instead of an extraction — selection-highlight must never start an
  unbounded unpack.
- Extraction runs off the UI thread (`archive-preview` worker + mpsc +
  executor timer, same pattern as `kick_remote_listing`); `archive_pending`
  de-dups in-flight work and `archive_failed` memoizes errors so render
  does not respawn forever.
- Cache is write-once read-many; orphaned slots from deleted/rebuilt zips
  are left for the OS temp cleaner (no eviction bookkeeping).

## Safety

- New `inner_path_safe` rejects inner paths with `..`/`.`/empty segments,
  `\\`, or `:` before any materialization. It now guards both
  `extract_entry_for_preview` **and** `extract_zip_entries`, closing a
  zip-slip hole the paste-extract path had since 0029.
- Preview extraction writes only under `%TEMP%`; the archive itself stays
  read-only.

## Non-goals / notes

- Remote preview is still a `Note` hint ("remote locations cannot be previewed yet"); pulling a
  remote file into a cache is a separate item.
- Details footer and the spot details page use `DetailsOverride`
  (type/size/location/URL from provider rows) instead of fs metadata; the
  Properties shell button is hidden for non-local rows.
- Quick-look is passive: it shows the cached extraction if present, a hint
  otherwise (it does not kick extractions itself).
- `sync_track` now takes `(key, path)` — key = display URL for identity,
  path = local file for `pdf_page_count`.
