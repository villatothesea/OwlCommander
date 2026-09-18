# Windows directory watcher adapter

## Decision

`yazi-gui-platform-windows` owns the Windows directory notification handle and
its worker thread. It exposes only serializable watcher DTOs to the bridge:
changed `Location`, normalized `Created`/`Modified`/`Removed` kind, and a
monotonically increasing revision. No Win32 handle, callback, COM object, or
UI entity crosses this boundary.

The adapter watches one local `file://` directory at a time, without recursive
subtree watching. It translates `ReadDirectoryChangesW` filename changes into
child `file://` locations. Rename pairs are conservatively emitted as a
removal followed by a creation. A zero-length / overflow notification, an
unparseable filename, or an I/O failure becomes a refresh-required signal;
the bridge must relist rather than suppress it as an expected operation.

## Consequences

The bridge remains provider-neutral and applies its existing revision and
expected-effect reconciliation. Remote and plugin providers retain ownership
of their own watcher implementations. The first adapter deliberately favours
an extra relist over a potentially stale folder snapshot.

## Validation boundary

Unit tests cover DTO normalization and path rejection. A manual Windows
exercise remains required before claiming Explorer/external-change delivery:
create, rename, modify, and delete files in a watched directory; then confirm
the emitted events and overflow refresh behavior on the target Windows build.
