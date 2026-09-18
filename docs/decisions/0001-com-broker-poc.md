# 0001: STA COM broker lifecycle POC

Status: implemented; runtime verification pending the recorded interactive run.

The POC owns Windows COM on a dedicated named STA thread,
`yazi-windows-com-broker`. It initializes with `COINIT_APARTMENTTHREADED`,
pumps its message queue at most every 16 ms, accepts only channel requests, and
calls `CoUninitialize` on that same thread after shutdown. GPUI never receives a
COM interface pointer.

`WindowsComBroker::ping` is an intentional non-Shell request that proves the
startup handshake, cross-thread request/reply path, message-pump loop, and
deterministic join. The unit test covers the lifecycle without creating a
window. The executable starts the broker, verifies a ping, opens the existing
GPUI window, then shuts the broker down after the final window closes.

This does not validate `IFileOperation`, OLE drag/drop, or Shell dialog
behavior. Those are separate phase-A POCs and remain required before phase B.
