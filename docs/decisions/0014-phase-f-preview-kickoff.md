# 0014: Phase F — preview and search, kickoff scope

Date: 2026-09-18

## Status

**Wrapped into [0015](0015-phase-f-preview-acceptance.md). History: F0 accepted (2026-09-18 Villa).** Text/image sidebar preview and the address-bar Enter fork have been manually tested.

Phase E in [0013](0013-phase-e-operations-acceptance.md). This file keeps tracking F1+.


## Must deliver first (F0)

1. **Selection coupling**: with the preview panel open and exactly 1 local file selected, show its preview; 0/multi-select shows a hint.
2. **Text preview**: common text extensions read in the background, 64 KiB cap, truncation noted; stale results discarded on selection change (generation).
3. **Image preview**: reuse the existing GPUI `img` + `ThumbnailCache` async loading; no synchronous decoding in render.
4. **Other types**: show name/path/"preview not supported for this type" — never crash.
5. **No UI-thread file I/O**: text goes through the background; images through asset/cache.

## Later slices (F1+, not required in this commit)

* PDF / video / archive / font presenters
* Yazi preview adapter alignment
* Current-dir / global / VFS search providers
* A dedicated preview cache budget (separate from thumbnails)

## Constraints

* `--locked --offline`; do not touch `vendor/`
* Preview failures must be visible (status or panel copy), never silently blank
* Each runnable slice may be committed; final clippy `-D warnings`, relevant tests, hand the build to Villa

## Reuse

* Grid thumbnails: `ThumbnailCache` + `img(...).image_cache`
* Layout: `preview_visible` / `preview_width` (phase C)

## Current F1 slice (in progress)

Current-directory **name filter** (toolbar "filter") already exists and only filters listed entries.

F1 adds:

1. **Recursive subdirectory search**: type a keyword, walk the current folder tree in the background (bounded depth/count), results are clickable to jump; generation discards stale results on keyword or directory change.
2. **PDF preview (in progress)**: dependency-free metadata summary (version/size/page-count estimate/Title/Author); Enter opens the system reader; page rasterization deferred.


## F1b media/archive summaries (2026-09-18)

Delivered: **metadata previews** for video/audio and zip-family archives (container probing, size, zip sample entries); no frame decoding, no extraction. Samples: sample.mp4 / sample.zip.
