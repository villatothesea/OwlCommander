# 0007: Windows outbound Explorer drag backend gap

Status: remediation implemented; manual Explorer verification pending.

## Evidence

The phase-A POC originally attached `ExternalDragPayload::Files` to a visual
tile. That only supplies a payload to GPUI; it does not itself invoke Windows
OLE drag and drop.

In the frozen source, `gpui-pre/src/window.rs` begins an external drag only
when `PlatformWindow::can_start_external_drag()` returns true, then calls
`PlatformWindow::start_external_drag()`. `gpui-pre/src/platform.rs` supplies
default implementations that return false. The frozen
`gpui-pre-windows` backend does not override either method. The test platform
does implement them, which is why the API can be exercised in tests without
proving Windows support.

Consequently, no mouse gesture from the POC can initiate `IDataObject` /
`DoDragDrop` on Windows. The failed blue-card test is expected backend
behavior, not an operator error. Explorer-to-POC `CF_HDROP` remains a
separate inbound capability and must be recorded independently.

## Decision and remediation

The POC supplies a project-owned Windows adapter rather than waiting for a
vendor change. On mouse-down it creates the Shell-standard `IDataObject` with
`SHCreateDataObject`, then runs `SHDoDragDrop` with copy, move and link
effects. The adapter supplies the parent folder PIDL and a child item PIDL,
then asserts that the result advertises `CF_HDROP`; passing a full item PIDL as
a child is invalid and Explorer rejects it. The modal OLE drag loop runs on
GPUI's UI STA; it returns after drop or Escape cancellation. This is transport
only: the POC offers an ordinary temporary text fixture and does not itself
mutate files.

Phase A cannot pass its Explorer round-trip gate until this implementation is
manually validated for:

1. Copy, move, and link modifiers (Ctrl, Shift, Alt);
2. Escape cancellation; and
3. An UNC destination.

A compiled transport adapter is not acceptance evidence; the user-visible
Explorer operation remains the required device/runtime proof.
