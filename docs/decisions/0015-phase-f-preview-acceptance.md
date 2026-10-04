# 0015: Phase F — preview and search, device acceptance

Date: 2026-09-18

## Status

**Phase F conditional exit (2026-09-18 Villa)**: F0 text/image preview, F1 recursive name search, and PDF/video/archive metadata previews passed manual testing; page rasterization, video decode preview, fonts and the Yazi preview adapter are deferred — none block phase G.

Related: kickoff scope in [0014](0014-phase-f-preview-kickoff.md).

## Delivered and accepted

| Item | Result | Notes |
|---|---|---|
| Selection-coupled preview | Pass | shows on single-select; hint on empty/multi |
| Text preview | Pass | background read, 64 KiB cap, generation drops stale results |
| Image preview | Pass | ThumbnailCache + `img`; no synchronous decode in render |
| Recursive name search | Pass | toolbar "search" ≠ "filter"; bounded depth/visits/results |
| PDF metadata | Pass | no rasterization; Enter opens via the system |
| Video/archive metadata | Pass | mp4 container probing; zip sample entries; no decode/extract |
| Preview panel scrolling | Pass | |
| List scrolls after taller toolbar | Pass | flex + `min_h_0` viewport chain |

## Explicitly deferred (does not block G)

1. PDF page rasterization / multi-page seek
2. Video keyframe or decoded preview
3. Font glyph preview
4. Upstream-aligned Yazi preview adapter / preload protocol
5. Dedicated preview cache budget (separate from thumbnails)
6. VFS / global search provider

## Manual test environment

* Build: `cargo +1.98.0 build --locked --offline -p yazi-gui-app`
* Suggested samples: `%TEMP%\yazigpui-phase-e` (contains sample.pdf / sample.mp4 / sample.zip)
* Constraints: do not touch `vendor/`; no new heavy native PDF/video stack

## Next

Phase G: config/keymap/theme import and the extension surface. See [0016](0016-phase-g-extensions-kickoff.md).
