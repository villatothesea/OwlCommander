# 0072: Disk Scanner Up Plays the Exit Zoom and Moves One Folder per Click

## Status

Accepted (v0.2.1 polish, no version bump). It amends the "Up above the
returned root" rule of ADR 0067. UI-only:

- `app-nsh/src/state.ts`
- `app-nsh/src/components/SystemPanes.tsx`
- `app-nsh/App.test.tsx`

No bridge, protocol, lock or vendor changes.

## Context

The user tested the live app on drive E: and reported that Up (`↑`) played
no animation ("向上的时候没动效呢"). Drilling down did animate.

Up has two paths:

1. **Inside the loaded tree.** Up moves the focus to the parent, and the
   exit zoom played. This was the only Up path the UI tests covered.
2. **At the root the scan returned.** This is the usual live case: the scan
   starts at the pane folder, and every drill into a folder beyond the
   inlined depth re-roots the scan there. `drillUpDiskScan` started a scan of
   the parent but passed the **old folder** as its `focusPath`. As a result:
   - the first Up showed the same folder again, and only a second Up moved,
     a two-click behaviour the old tests had recorded
     (`// scan D:\Projects` → `// focus D:\Projects`);
   - `goUp` took the zoom target from `focusPath` right after the call, so
     the target was the old folder and no zoom out of the parent ever ran;
   - `startDiskScan` set `result: null`, so the treemap unmounted for the
     whole request ("Reading $MFT…"). A zoom started as the reply landed
     drove a camera view that did not exist yet.

## Decision

### `drillUpDiskScan(paneId)` returns the new focus folder, or `null`

- **Inside the tree:** focus moves to the parent, and the parent's path is
  returned.
- **At the returned root:** the parent is scanned **and focused** in the same
  click, and `parentRoot` is returned. An `$MFT` result is still browsed from
  the bridge index (`useCache`). One Up click always means one folder up.

`goUp` zooms to that returned target. The exit zoom waits until the target is
the focus, which may be after an async reply. It is anchored on the tile of
the folder we came from, found among the parent's tiles.

### Re-roots keep the map

A re-rooting drill or Up now passes `startDiskScan(…, { keepPrevious: true })`:

- While the reply is pending, the state keeps the previous `result` and
  `focusPath`. The treemap stays mounted on the old folder, so the zoom has a
  live camera and runs from the old view to the new one.
- The new `focusPath` is applied together with the new result.
- On error or cancel, the user simply stays where they were.
- `$MFT` index browses are near-instant. A slow directory walk shows its
  progress text and stopwatch in a small overlay over the old map
  (`disk-scan-loading-overlay-<pane>`) instead of blanking the body.
- Fresh scans from the root menu or Rescan still start blank, as before.

### Diagnostics and small fixes

- **Camera description:** the treemap camera's `accessibilityDescription` now
  records the anchor, as `enter:<tile>`, `exit:<tile>` or `exit:centre`.
  Tests can therefore tell a zoom out of the right folder from a centred
  fallback.
- **Path text:** `disk-scan-path-<pane>` exposes the focus path as its
  accessibility value.
- **Interrupted zooms:** an interrupted zoom only clears its own motion,
  never a newer one.

## Verification

`nsh test app-nsh`: 42/42 pass.

**New test** — `Disk Scanner Up from the scanned root moves one folder up in
one click and plays the exit zoom out of the folder we left`. It renders the
app and presses the toolbar `↑`:

| Step | Expected |
| --- | --- |
| Up from the scan root | `D:\Projects\OwlCommander` → `D:\Projects` in one click; the camera plays `exit:OwlCommander` (the old code gave the same folder and `exit:centre`) |
| Drill back in | `enter:OwlCommander` |
| Up again, inside the tree | `exit:OwlCommander` |
| Up to the drive root (`$MFT` in mock) | `D:\`, `exit:Projects` |
| Up at `D:\` | changes nothing; no loading overlay is left behind |

**Updated tests:**

- the zoom test now expects anchored descriptions;
- the auto-elevation test now needs two Up presses from
  `OwlCommander` to `D:\`, not four.

**Limits:**

- The NSH test runner completes animations at once, and the mock backend
  answers synchronously. Tests therefore assert which zoom ran and where it
  was anchored, not frame timing. The keep-the-map-during-a-reply path cannot
  be observed in the mock.
- Not yet re-checked by hand in the live Windows app. The fix should be
  confirmed there by pressing `↑` after drilling past the inlined depth.

`nsh check app-nsh` and `git diff --check` are clean. No Rust changed.
