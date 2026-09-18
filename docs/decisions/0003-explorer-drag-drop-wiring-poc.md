# 0003: Explorer drag/drop wiring POC

Status: inbound and outbound wiring are build-verified; manual Explorer
verification is pending.

The POC window exposes the native inbound file-drop direction supported by the
frozen GPUI Windows backend:

* **Explorer → POC:** GPUI's `IDropTarget` accepts `CF_HDROP`, converts it to
  `ExternalPaths`, and dispatches an `ExternalPaths` drop to the POC root. The
  POC displays the received paths and performs no file operation.
* **POC → Explorer:** a project-owned Shell adapter creates an `IDataObject`
  from the POC executable and calls `SHDoDragDrop`; it bypasses the frozen
  backend's unimplemented outbound GPUI hooks. See decision 0007.

Before phase B, a person must record the inbound result and the outbound copy,
move and link modifiers (Ctrl, Shift, Alt), cancellation, and UNC target. The
test must use disposable fixtures and must not treat a drag gesture as
permission to write until an `OperationPlan` is accepted by the dispatcher.
