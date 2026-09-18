# 0002: `IFileOperation` local operation POC

Status: implemented and automatically verified on Windows; interactive Shell
UI, conflict, progress and cancellation verification remain pending.

The `WindowsComBroker` now accepts data-only local-path requests for copy,
rename and recycle. It creates `IShellItem` and `IFileOperation` only after
the dedicated broker thread has initialized its STA, performs the queued
operation there, checks `GetAnyOperationsAborted`, then returns a normalized
success or error through a channel. No caller receives a COM object.

The Windows test creates an isolated temporary fixture and verifies all three
effects: a file is copied into a destination folder with its contents intact,
the copy is renamed, and a separate file disappears after an
`FOFX_RECYCLEONDELETE` operation. The fixture is removed only after broker
shutdown.

The POC deliberately uses `FOF_NOERRORUI`/`FOF_NOCONFIRMATION` for its
machine-local test fixture; product operations must instead route through an
`OperationPlan` with user-facing conflict and deletion disposition decisions.
It does not yet implement `IFileOperationProgressSink`, interactive conflict
resolution, cancellation, UNC behavior, or Recycle Bin restoration. Those are
required before phase B, as specified in the platform operation contract.
