# 0008: Yazi scheduler snapshot adapter boundary

Status: implemented as a DTO adapter and frozen-runtime sidecar boundary;
in-process linkage remains prohibited.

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

## Frozen runtime relay

The GUI launches a separately built relay whose source/build belongs to the
frozen Yazi workspace, not this Cargo workspace. The relay's stdout is JSONL;
stderr is diagnostics only. Every line has exactly this DTO shape:

```json
{"scheduler_task_id":42,"status":"started","completed":3,"total":10,"message":null}
```

`status` is one of `pending`, `started`, `succeeded`, `failed`, `cancelled`.
The GUI rejects unknown states or malformed/missing fields, maps accepted lines
through `YaziSchedulerAdapter`, and projects them into `TaskCenter`. Relay
exit is an explicit error, never interpreted as task completion.

This is the minimal real-runtime integration without in-process dependency
contamination. Building/publishing the relay beside a frozen Yazi artifact and
performing an end-to-end scheduler run remain release integration work; they
require that artifact, not an unreviewed path dependency. The bridge contract
does not change when that relay becomes available.
