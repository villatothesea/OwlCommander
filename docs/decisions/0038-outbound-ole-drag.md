# 0038 — Outbound OLE drag-and-drop for file selections

## Status

Accepted — file rows dragged past the window edge are promoted into a real
OLE `DoDragDrop` session from app-side code (`win_drag.rs`); the frozen
`gpui-pre-windows` backend is not touched.

## Context

Users expect to drag files out of the app onto external windows (WeChat,
Explorer, browsers). GPUI's cross-platform hook for this exists —
`ExternalDragPayload::Files` + `Window::promote_external_drag_to_platform` —
but the vendored `gpui-pre-windows` `start_external_drag` is an unimplemented
stub, and the frozen baseline (`UPSTREAM_LOCK.json`, `.cargo/vendor`)
forbids patching it. The app therefore promotes the drag itself.

The pane drag is manual state on `PaneSelection` (`dragging`, `drag_paths`,
threshold-based), not a GPUI `on_drag`, so platform promotion would never
see it anyway. Windows keeps `SetCapture` during the gesture, so
window-level mouse listeners still receive moves with out-of-bounds
coordinates.

## Decision

- `FileDragPromoter` (zero-size `Element` mounted in the workspace root,
  same pattern as `DockResizeTracker`) registers a bubble-phase
  `window.on_mouse_event` listener each frame. When a `MouseMoveEvent` with
  the left button lands outside the viewport while `PaneSelection.dragging`
  is active, it takes `drag_paths`, clears the internal drag, and calls
  `win_drag::drag_files`.
- `win_drag.rs` is a self-contained platform adapter (all COM/Shell
  pointers stay inside it): `ILCreateFromPathW` → PIDLs →
  `SHCreateDataObject` (shell-grade `IDataObject` with CF_HDROP and drag
  images) → minimal hand-written `IDropSource` (`QueryContinueDrag` /
  `GiveFeedback` defaults) → `DoDragDrop` on the UI thread, which is
  already an OLE STA because the window registered an `IDropTarget` at
  startup.
- `DoDragDrop` runs its own modal message loop and returns on drop,
  cancel, or release over a non-target — blocking the UI thread during the
  gesture is by design (same as Explorer).
- All items must share one parent folder (`SHCreateDataObject` takes a
  folder + relative PIDLs). A single-pane selection satisfies this;
  mixed-parent input is rejected with an error instead of a wrong payload.
- Internal pane-to-pane drops are unaffected: promotion only fires after
  the position leaves the viewport, and the internal drop paths act on
  `mouse-up` inside the window before that can happen.

## Consequences

- No vendored-crate changes; baseline stays frozen.
- Works with any OLE-aware target (CF_HDROP): WeChat, Explorer, desktop,
  browsers, IM file boxes.
- A drag that leaves and re-enters our own window drops onto the app's
  registered `IDropTarget`, arriving as a normal inbound `FileDrop` — no
  special-casing needed.
- Manual validation (drag to WeChat/Explorer, internal drag regression)
  must be recorded here after the release build is exercised on Windows.
