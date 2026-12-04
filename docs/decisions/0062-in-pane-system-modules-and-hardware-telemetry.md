# 0062: In-Pane System Modules (Task Manager, Disk Scanner) & Hardware Telemetry

## Status

Accepted (Track B, priority 2). Implemented in
`app/crates/owl-bridge/src/sysmon.rs`, wired through `server.rs`, and surfaced
in `app-nsh` as alternate file-pane modes plus StatusBar telemetry. No version
bump; no manifest, lockfile, vendor or upstream change.

## Context

Users want Total Commander / Directory Opus style system tools without
leaving a pane: a process list, a disk-usage treemap that can free space, and
a glanceable CPU / RAM / disk / network readout. The constraints are the same
as decision 0061: frozen dependencies, a bridge-only backend, and the write
path rule `Intent → OperationPlan → OperationDispatcher → executor`.

## Decision

### 1. Backend module `sysmon` (read-only probes)

`SysMonitor` is owned by `Bridge`. It keeps only the previous counter
samples needed to turn cumulative counters into rates; it holds no handles
between calls and never touches the STA COM broker or the dispatcher, so a
slow probe can never block file operations.

Win32 entry points that the frozen `windows = 0.61.3` feature set does not
enable (`GlobalMemoryStatusEx`, Toolhelp32 snapshots,
`K32GetProcessMemoryInfo`, `GetIfTable2`) are declared locally as
`extern "system"` with `#[link(kind = "raw-dylib")]`. This uses Rust's
built-in linker support only; no crate or manifest feature is added.

| RPC | Source |
| --- | --- |
| `sys.telemetry` | CPU % from `GetSystemTimes` deltas; RAM from `GlobalMemoryStatusEx`; disk bytes/s from `IOCTL_DISK_PERFORMANCE` on `\\.\PhysicalDriveN` (`null` when the counters are unavailable); network bytes/s from `GetIfTable2` octet counters over hardware, non-filter, up interfaces |
| `sys.processes` | Toolhelp32 snapshot (PID, parent, name, threads) + `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` for exe path, working set and CPU % (process-time delta ÷ wall time ÷ logical CPUs) |
| `sys.kill_process` | `TerminateProcess` after guards (below) |
| `sys.disk_scan_start` / `sys.disk_scan_cancel` | parallel directory scan, progress via `sys.disk_scan_progress` events, cancel through the dispatcher's task-cancel registry |

Rates are computed against the previous call (the first call samples twice,
~150 ms apart). The UI polls `sys.telemetry` every 2 s only while the bridge
is live; mock mode / `nsh test` uses fixed deterministic values and starts no
timers.

### 2. Process termination is not a filesystem write

Ending a process does not mutate a `Location`, so it is outside the
dispatcher rule. It is still guarded:

* `confirmed: true` is required (the UI shows an End Task confirmation);
* PID 0/4, the bridge's own PID and session-critical images (`system`,
  `smss.exe`, `csrss.exe`, `wininit.exe`, `winlogon.exe`, `services.exe`,
  `lsass.exe`, `lsaiso.exe`, `fontdrvhost.exe`, `dwm.exe`) are refused;
* the caller passes the expected image name; if the PID now belongs to a
  different image (PID reuse) the request is refused.

### 3. Disk scanner

Directories are scanned with the same shared-queue worker pool as the
fast-scan index (std threads, `FindFirst/NextFile` metadata, reparse points
not followed). Each directory keeps its 24 largest files as leaves and folds
the rest into an aggregate `(N smaller files)` leaf, so memory stays
proportional to the directory count. The response is a nested tree limited to
`maxDepth` (default 4) and the 40 largest children per node, with sizes always
totalled over the full subtree. Deeper levels are fetched by re-scanning the
drilled-into folder.

**Deleting from the treemap reuses `ops.delete`** — i.e.
`BridgeDispatcher::dispatch_delete` — so recycle vs permanent capability,
the explicit permanent-delete confirmation, and the Shell/VFS executor split
are exactly those of a file pane. The scanner itself never writes.

### 4. UI

Every file pane gains a mode menu (pathbar, Command Palette `Pane: Files /
Task Manager / Disk Scanner`). Modes are per pane and do not alter the pane's
path, so switching back to Files restores the listing. The StatusBar shows
CPU, RAM, disk and network telemetry compactly on the right.

## Consequences

* Telemetry and process listing cost a few milliseconds per poll on a worker
  thread.
* Disk read/write rates require Windows disk performance counters
  (enabled by default); when unavailable the StatusBar shows `—`.
* Processes the user cannot open (protected / other sessions) are listed with
  name, PID and threads only.

## Verification

Automated: telemetry bounds (CPU 0–100, RAM used ≤ total), process enumeration
contains the test process with its exe path, guarded kill of a spawned child
(refusals for unconfirmed, critical, own PID and name mismatch), disk-scan
breakdown totals and cancellation on a temporary tree, and treemap delete
routed through `ops.delete` (permanent delete refused without confirmation).
Frontend: pane mode switching, End Task confirmation, treemap drill-down and
StatusBar telemetry in mock mode.

Manual validation on the desktop host has **not** been performed in this
change (Windows 11 Home China `10.0.26300`, non-elevated).
