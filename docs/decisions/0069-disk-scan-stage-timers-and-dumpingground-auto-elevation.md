# 0069: Disk Scan Stage Timers, Measured Bottlenecks, and DumpingGround's Auto-Elevation

## Status

Accepted (v0.2.1 polish, no version bump). **Supersedes the "never prompt
UAC on its own" rule of ADR 0064** for drive-root Disk Scanner scans.

Touches:

- `owl-bridge`: `mft_scan.rs`, `sysmon.rs`, `server.rs`.
- `app-nsh`: `state.ts`, `backend.ts`, `components/SystemPanes.tsx`.

No new crates; `Cargo.lock`, `.cargo/vendor`, `UPSTREAM_LOCK.json` and
`vendor/` are unchanged. Recycle and Delete still go through `ops.delete` →
`BridgeDispatcher`.

## Context

The user found the Disk Scanner slow right after opening it. They asked us to
stop guessing, to time every stage ourselves, and to reuse the open-source
references directly instead of approximating them.

### References and licences (read-only)

**DumpingGround** (`D:\MyWords\VibeCoding\DumpingGround`)
- Licence: MIT, © 2026 DumpingGround contributors.
- Read in place: `internal/disk/mft_windows.go`, `usn_windows.go`
  (`openVolume`), `scanner.go`, and `internal/elevate/client_windows.go`
  (`call` → `Ensure`).
- Benchmarked on a copy in `%TEMP%\dg-bench`, with one added test file. The
  original was not modified.

**disktree** (`huacnlee/disktree`, cloned to `%TEMP%\disktree-ref`)
- Licence: MIT, © 2026 Jason Lee.
- Its scanner (`ext/disktree-native`) is Unix-only and cannot compile or run
  on Windows:
  - it uses `std::os::unix` `MetadataExt`;
  - its bulk fast path is macOS `getattrlistbulk`;
  - its index needs `rusqlite`, which is not vendored here.
- Off macOS it uses `read_dir` plus one `symlink_metadata` per entry. That is
  strictly more syscalls than our walk.
- Its portable parts were already ported in ADR 0067: the in-Rust index
  browse model, the 240-tile map budget, and keyed tile transitions.

## Measurements

Machine: this workstation, Windows 11 Home China 10.0.26300, 16 logical CPUs,
NTFS C:/D:/E:, Defender real-time protection on. Release builds; the session
was not elevated.

### 1. End-to-end over the real stdio pipe

`rpc_bench.py` drives `target/release/owl-bridge.exe` with NDJSON, exactly as
`app-nsh` does.

| Root | Entries | RPC total | Walk | Tree build | JSON | Transport + parse | Wire |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DuckCommander repo | 97.5k files / 19.7k dirs | 789 ms | 739 ms | 16 ms | 1 ms | 33 ms | 807 KiB |
| DumpingGround | 2.7k / 207 | 95 ms | 82 ms | 1 ms | 0 ms | 12 ms | 125 KiB |
| **C:\ (not elevated)** | **1.75M / 447k** | **31.1 s** | **30.95 s** | 95 ms | 3 ms | 44 ms | 1.4 MiB |

### 2. Directory walk comparison

Same trees, no elevation. DumpingGround was run as its own `scanDirectory`
via `go test` on the copy.

| Root | DumpingGround walk | OwlCommander before | OwlCommander after |
| --- | --- | --- | --- |
| DuckCommander repo | 8,030 ms | 1,266 ms | 619–739 ms |
| DumpingGround | 204 ms | 252 ms | 21–82 ms |
| C:\Windows | 69,403 ms | — | 8,436 ms |
| C:\ | (never walks: prompts UAC) | 44,940 ms | 30,954 ms |

### 3. Where the walk time goes

`bench_list_dir_raw`, single-threaded on `C:\Windows`:

- `std::fs::read_dir` costs **128 µs per directory**.
- A batched `GetFileInformationByHandleEx(FileFullDirectoryInfo)` costs
  **184 µs per directory**: slower, because opening a directory handle is
  the expensive part.
- More threads barely help. On `C:\Windows`, 4 threads take 10.5 s, 16 take
  8.8 s, 32 take 8.4 s and 64 take 9.3 s.

The cost is the per-directory open inside the OS and its file-system filters
(Defender on), not our code. C: has 447k directories, so no directory walk
on this machine can get far below about 30 s.

### 4. `$MFT` decode and the UI

| Item | Time | Size / count |
| --- | --- | --- |
| Synthetic `$MFT` decode (400k records) | ~100 ms | ~0.5 s of CPU for a 2M-record C: |
| Depth-2 reply build | 2–3 ms | |
| UI `JSON.parse` of a C:-sized reply | 3 ms | 491 KiB |
| Treemap layout + tile plan | 1 ms | |
| Tree rows | 0 ms | |
| NSH commit: open the Disk Scanner (mock) | 235 ms | |
| NSH commit: drill (mock) | 339 ms | 320 ms zoom included |
| NSH commit: Up (mock) | 440 ms | 320 ms zoom included |

### 5. Not measured unattended

The elevated `$MFT` read of C: needs a person to accept UAC, so it was not
run here. The user's earlier elevated run took 6.81 s, before the ADR 0066
preemption and decode changes. The new timers report this path's breakdown
on the next run:

- UAC wait
- volume open
- read I/O
- reader wait
- decode CPU
- tree link
- reply
- JSON
- IPC
- UI apply
- layout

## Decision

### 1. Port DumpingGround's prompt-on-scan

This is the `openVolume` → `elevate.OpenVolume` → `Ensure()` path.

**UI side.** `sys.disk_scan_start` takes `autoElevate`. The UI sets it
(`shouldAutoElevate`) when the scan is:

- fresh (not served from the cache);
- of a drive root;
- not already elevated;
- not declined earlier in this session;
- possible, because a worker exists.

**Bridge side.** When the volume is refused, the donate callback runs
`ElevationBroker::start_worker()`, which shows one UAC prompt. It then uses
the donated `\\.\X:` handle for the `$MFT` read.

**On decline.** The session is marked declined, exactly as in ADR 0064. The
scan falls back to the directory walk with a reason, and there are no
further automatic prompts. The explicit **Elevate** button stays available.

**Mock mode** simulates an accepted prompt.

### 2. Stage timers everywhere

**Bridge.** Every `sys.disk_scan_start` reply carries a `timings` object.

| Path | Keys |
| --- | --- |
| `$MFT` | `elevateMs`, `openVolumeMs`, `mftReadIoMs` (inside `read_exact`), `mftReadWaitMs` (reader waiting for a free buffer, i.e. decode-bound), `mftDecodeCpuMs` (summed workers), `mftReadDecodeMs` (wall), `treeBuildMs` (link, aggregate, sort), `scanMs`, `replyMs` |
| Walk | `walkMs`, `treeBuildMs` |
| Cache hit | `cacheHit` |
| Every reply | `totalMs`, `ipcSerializeMs`, `replyBytes` (from `server.rs`) |

`MftSnapshot.timings` holds the `$MFT` read numbers.

**UI.**

- `startDiskScan` records `rpcMs` (call to reply) and `applyMs`, and the
  view adds `layoutMs`.
- `diskScanTimingLine` renders one line, for example: `UAC 2.10 s · open 3
  ms · read 1.40 s · decode 380 ms · tree 210 ms · reply 3 ms · JSON 2 ms ·
  IPC 38 ms · UI 6 ms · layout 1 ms · total 4.15 s`. IPC is the RPC time not
  spent inside the handler.
- The line appears in a chip at the bottom-left of the scan
  (`disk-scan-timings-*`) and in the log (`[diskscan] timings …`).
- While a scan runs, a live stopwatch (`disk-scan-live-timer-*`) shows its
  elapsed time.

### 3. Directory walk fixes (when not elevated or declined)

- **Threads:** `walk_threads()` uses 2 × cores, clamped to 4–32.
  `OWL_WALK_THREADS` overrides it.
- **Completion check:** the controller checks every 20 ms instead of
  sleeping 250 ms. Small trees used to pay up to a quarter second of idle
  time (DumpingGround tree: 252 → 21 ms).
- **Enumeration API:** `list_dir` stays on `std::fs::read_dir`, because it
  measured faster than the handle-based batch API.

### 4. Benchmarks kept in the tree

All are ignored tests, so they need `--ignored`.

| Test | Measures |
| --- | --- |
| `bench_disk_scan_roots` | `OWL_SCAN_BENCH_ROOTS`, run through `run_disk_scan` with every timer |
| `bench_list_dir_raw` | `OWL_LIST_BENCH_ROOT`, raw directory enumeration |
| `bench_synthetic_decode_throughput` | `$MFT` decode, plus reply size and time |
| `bench_real_volume` | the elevated `$MFT` read |

The NSH test `disk scanner UI timing bench` prints parse, layout and commit
timings.

## Consequences

**Benefits:**
- Scanning C: or another drive root without admin now costs one UAC click
  instead of a ~31 s walk. Every scan states where its time went, on screen
  and in the log.

**Costs and limits:**
- A scan may now show a UAC prompt. This is what DumpingGround does, and it
  happens only for whole-drive scans, at most until the user declines once
  in the session.
- The elevated C: `$MFT` timing still needs one manual admin run to record.
  The readout now shows its exact breakdown.

## Verification

- `cargo +1.98.0 test --locked --offline`.
- `nsh test app-nsh`:
  - `disk scan stage timers: breakdown line, DumpingGround auto-elevation
    rule and the on-screen readout`;
  - the timing bench;
  - the ADR 0064 test, updated so a drive-root scan goes straight to
    `$MFT`.
- The measurements above come from the commands named in §4 and from
  `%TEMP%\owl-scripts\rpc_bench.py`.
