# 0011: FileViewport (phase D) delivery and consolidated acceptance

Date: 2026-09-18

## Delivered implementation boundary

`yazi-gui-app`'s FileViewport provides Details, List and Grid views; all three materialize only the currently visible rows through a virtual list. Selection uses each entry's stable key, so watcher refreshes, re-sorts and filter changes do not misalign selections that still exist. Supported: single click, `Ctrl` multi-select, `Shift` range select, `Ctrl+A` select all, `Esc` clear, and rubber-band selection on empty space (`Ctrl` band-select appends).

Image files in Grid now decode asynchronously through the GPUI asset loader; the render callback performs no synchronous file I/O or decoding. The per-window thumbnail cache is hard-capped at 128 entries — LRU eviction releases completed GPU images and unfinished loads are cancelled when their entry is dropped; the whole cache is cleared on directory change. Switching into a 5000-image directory therefore does not pin every image in memory/GPU.

Explorer drag-in only reports the received item count and never writes files in phase D; real copy/move/link arrives in phase E through `Intent -> OperationPlan -> Dispatcher`. With local items selected, clicking "drag to Explorer" starts a native OLE drag-out session where the OS decides copy/move/link from the drop target and modifier keys.

## Automated evidence

Ran and passed before commit `4c648c2`:

```powershell
.\scripts\bootstrap.ps1 -VerifyOnly
cargo +1.98.0 test --locked --offline
cargo +1.98.0 clippy --locked --offline -- -D warnings
git diff --check
```

This covered the bridge selection invariants, the Windows watcher, OLE path preflight, the existing 5000-item cache-policy test and all workspace unit tests.

## One-time device acceptance checklist

Use a fresh test directory — no important files:

1. Open a directory with regular files, folders and at least three `jpg/png/webp` images; click through **Details / List / Grid**. In Grid, images should show "loading…" then real content; folders and non-image files keep plain icons.
2. In any view: click one item; `Ctrl`-click two non-adjacent items; `Shift`-click another; confirm the selection count and highlight. `Esc` or "clear selection" should empty it; "select all" should select the current filtered set.
3. Drag a rubber-band rectangle on empty space in list or grid: hit items become selected (replacing); `Ctrl`-band-select should keep and append. Scroll first, then band-select again to confirm hit positions are not offset.
4. Enter a very large directory (as many items as available; target 100,000): fast scrolling, `Ctrl`/`Shift` selection and switching all three views should stay responsive with no full-page stalls or wrong selections.
5. Prepare a directory with ~5000 images (or as many as possible): switch repeatedly between Grid and Details, then quickly enter another directory; the app must not hang, crash or balloon memory. After leaving, returning to Grid must not show the old directory's thumbnails over the new contents.
6. Bidirectional Explorer drag & drop: select a **temporary file** in the app, click "drag to Explorer", hover over a temp target directory in Explorer and release; try once each with no modifiers, `Ctrl`, `Shift`, `Alt`, and `Esc` to cancel. Record the copy/move/link effect Explorer shows. Then drag a temp file from Explorer into the app window; the app may only show "received…; an operation plan is created in phase E" and must not actually copy or move files.

Once all six pass, phase D's device exit criterion can be marked complete; the actual file writes in item 6 deliberately do not belong to D and wait for phase E.


## Device acceptance progress (2026-09-18, Villa)

| Item | Status | Notes |
|---|---|---|
| 1. Details/List/Grid + thumbnails | Pass | `images-5k` grid shows the same 1×1 fixture block (expected); a CRC-corruption "image unavailable" bug was fixed by `46ad971` (generator script fixed, PNGs rewritten) |
| 2. Click / Ctrl / Shift / select all / clear | Pass | |
| 3. Rubber-band select | Pass (confirmed earlier) | includes the focus fix enabling Ctrl+A at startup (`97c58ab`) |
| 4–5. Large-dir virtualization & 5000 images | Pass | `21e74c3`: virtual list needs an ancestor with a definite pixel height; Details scrolls all 5000; Grid scroll/click does not stall |
| 6. Explorer bidirectional drag & drop | Pass | Villa confirmed it was tested earlier; inbound remains hint-only (writing belongs to phase E) |

**Phase D device exit: complete (2026-09-18).** Full speed ahead into phase E.
