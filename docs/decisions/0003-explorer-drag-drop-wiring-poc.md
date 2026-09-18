# 0003: Explorer drag/drop wiring POC

Status: wired and build-verified; Explorer round-trip manual verification is
pending.

The POC window exposes both native file-drag directions supported by the
frozen GPUI Windows backend:

* **Explorer → POC:** GPUI's `IDropTarget` accepts `CF_HDROP`, converts it to
  `ExternalPaths`, and dispatches an `ExternalPaths` drop to the POC root. The
  POC displays the received paths and performs no file operation.
* **POC → Explorer:** dragging the labeled tile creates an
  `ExternalDragPayload::Files(FileDragPaths)` containing the POC executable.
  The platform owns the short-lived `IDataObject`; the application provides
  only the path and directory metadata.

This POC intentionally proves wiring only. Before phase B, a person must run
the debug POC and record Explorer-to-POC and POC-to-Explorer results for copy,
move and link modifiers (Ctrl, Shift, Alt), cancellation, and an UNC target.
That test must use disposable fixtures and must not treat a drag gesture as
permission to write until an `OperationPlan` is accepted by the dispatcher.
