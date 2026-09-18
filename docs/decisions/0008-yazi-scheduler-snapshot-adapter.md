# 0008: Yazi scheduler snapshot adapter boundary

Status: implemented as a DTO adapter; direct frozen-Yazi linkage deferred.

The frozen `vendor/yazi` tree is an independent Cargo workspace. Its scheduler
depends on the full Yazi runtime, configuration, Lua and terminal-adjacent
crates. Adding it directly as a path dependency from this workspace would
change Cargo workspace resolution and violate the frozen-source rule.

The GUI bridge therefore accepts data-only scheduler snapshots: stable external
task id, Yazi status, optional progress and message. Its mapping is grounded in
the frozen scheduler's actual states (`Pending`, `Started`, `Succeeded`,
`Failed`, `Canceled`) and exposes only `NormalizedTaskEvent` to the rest of
the app. No Yazi type, Tokio handle, UI entity or COM pointer crosses this
boundary.

An eventual direct runtime adapter must be introduced through a separate
dependency/source decision, lock update and integration test. It may emit only
the same snapshot DTOs; the bridge contract below must not change.
