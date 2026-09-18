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

## Automated evidence

`yazi-gui-platform-windows` now runs a real temporary-directory test which
starts `ReadDirectoryChangesW`, writes a child file, receives its `Created`
DTO, and stops the worker without waiting for another filesystem change. The
bridge has an additional lifecycle test proving navigation stops the previous
watcher, the new watcher pumps external changes, and tab/session shutdown
stops the active watcher.

## Manual Explorer acceptance (after desktop shell wiring)

This is deliberately pending, because no desktop FileViewport/tab owns a
`WatchedFolderSession` yet. Once phase C wires one in, test on the target
Windows machine:

1. Open one local directory in the GUI, then create, rename, edit, and delete
   a child from Explorer.
2. Confirm each operation produces a relisted current snapshot without stale
   selection; then switch to a second directory and repeat an Explorer edit in
   the first, which must no longer affect the second tab.
3. Close the tab/window and confirm no watcher error or late update arrives.
4. Record Windows version, filesystem type, exact operations, and outcome
   below before changing the status to manually accepted.

| Date | Windows / filesystem | Tester | Result | Notes |
|---|---|---|---|---|
| pending | pending | pending | pending | requires phase C shell wiring |
