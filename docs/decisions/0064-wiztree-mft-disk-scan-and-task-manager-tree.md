# 0064: WizTree-Style `$MFT` Disk Scan, UAC Handle Donation & Task Manager Tree

## Status

Accepted (v0.2.01 follow-up to decision 0062; no version bump — the app stays
`0.2.1` / `0.2.01`). **Partly superseded by 0069**, which replaces "never
prompt UAC on its own" with DumpingGround's prompt-on-scan for drive roots,
once per session until declined. Implemented in:

* `app/crates/owl-bridge/src/mft_scan.rs` — raw `$MFT` reader and decoder.
* `app/crates/owl-bridge/src/elevate.rs` — elevation status, the elevated
  volume-handle worker, and the explicit app relaunch.
* `app/crates/owl-bridge/src/sysmon.rs` — process private bytes and start
  time, `tree` termination, and `fast-scan` metadata.
* `app/crates/owl-bridge/src/server.rs` — RPC wiring.
* `app-nsh/src/components/SystemPanes.tsx`, `state.ts`, `backend.ts` and
  `mockFs.ts` — the UI.

The behaviour is ported, read-only, from the sister prototype `DumpingGround`
(`internal/disk/mft_windows.go`, `internal/disk/ntfs/record.go`,
`internal/elevate`, `internal/elevwork`, `internal/app/process_view.go`). No
source is copied verbatim, and nothing inside `DumpingGround` is modified.

No manifest, lockfile, vendor or upstream change is made. Every Win32 entry
point outside the frozen `windows = 0.61.3` feature set is hand-declared with
`#[link(kind = "raw-dylib")]`. That covers named pipes, `ShellExecuteExW`,
token queries and `DuplicateHandle`.

## Context

The 0062 Disk Scanner walks directories with `read_dir`. That is correct but
slow on a whole system drive (minutes on a cold `C:\`). WizTree-class tools
read the NTFS Master File Table directly and finish in seconds. On this
machine the non-elevated bridge gets `ERROR_ACCESS_DENIED` for `\\.\C:` (the
same probe recorded in decision 0061), so the fast path also needs a safe
elevation story.

The Task Manager lists processes flat. Users want Process Explorer style
parent/child trees with subtree totals, private bytes, real icons, and
"End Process Tree".

## Decision

### 1. Scan method selection (`sys.disk_scan_start`)

```
root is a drive root (X:\) and method != "fast"
 ├─ volume FS is NTFS?                     no → fast-scan, fallbackReason "Not NTFS (<fs>)"
 ├─ open \\.\X: directly                    ok → ntfs-mft (elevated = token elevation)
 ├─ denied and the elevated worker is up?   yes → donated handle → ntfs-mft (elevated = true)
 └─ otherwise                               → fast-scan, fallbackReason "<reason>"
any MFT decode/consistency error            → fast-scan, fallbackReason "MFT unavailable: <err>"
non-root folders                            → fast-scan (fallbackReason "Folder scan")
```

* The bridge never shows a UAC prompt on its own. A prompt happens only from
  the two explicit user actions in §3.
* Fallback is synchronous and bounded. A denied open fails immediately. The
  worker is only asked for a handle when it is already connected; it answers
  at once, and a dead worker surfaces as a broken pipe that drops the
  connection. The scan therefore never waits on a UAC prompt or hangs on the
  worker.

Result and progress metadata (fast-scan fills the same fields):

| field | meaning |
| --- | --- |
| `method` | `"ntfs-mft"` or `"fast-scan"` |
| `elapsedMs` | wall time of the whole scan |
| `logicalBytes` / `allocatedBytes` | Σ file sizes / Σ on-disk allocation. Fast-scan estimates allocation by rounding each file up to the volume cluster size and sets `allocatedEstimated: true` |
| `totalFiles` / `totalDirs` | reachable files / directories |
| `skipped` | MFT: torn, corrupt, reparse, offline or unlinked records. Fast-scan: unreadable directories |
| `fallbackReason` | why `ntfs-mft` was not used (`null` when it was) |
| `elevated` | the scan read the volume with administrator rights (own token or donated handle) |
| `fromCache` | a drill-down served from the last MFT snapshot |

Every tree node gains `allocatedBytes` next to `sizeBytes`, so the UI can
switch the *Allocated* / *Size* metric without rescanning.

### 2. `$MFT` reader (`mft_scan.rs`)

1. **Volume and header.**
   * `CreateFileW("\\.\X:", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE)`, reusing `ntfs_index::open_volume` so `VolumeAccess` stays the single probe vocabulary.
   * `FSCTL_GET_NTFS_VOLUME_DATA` (0x90064) supplies: total clusters at offset 16, bytes per sector at 40, per cluster at 44, per file record at 48, `MftValidDataLength` at 56, and `MftStartLcn` at 64.
   * Sanity bounds:
     * sector size in 256..=4096;
     * cluster ≥ sector;
     * record size ≥ sector, at most 64 KiB, and a multiple of the sector size;
     * record count in 16..=8 M;
     * the `$MFT` start LCN lies inside the volume.
   * Anything outside these bounds raises `Unsupported`, which leads to fast-scan.
2. **Record #0.**
   * Read record #0 and apply the Update Sequence Array fixup (USA offset u16 at 4, count u16 at 6, `(count-1)*sector == recordBytes`, torn-sector check).
   * Decode the unnamed non-resident `$DATA` mapping pairs (header nibbles, signed LCN delta).
   * Every run must lie inside the volume, and the runs must cover `MftValidDataLength`.
   * An attribute-list `$MFT` is refused (falls back).
3. **Streaming.**
   * Runs are read serially with `FileExt::seek_read` in 4 MiB chunks (rounded down to whole records).
   * A fixed pool of `min(cores, 16)` buffers bounds memory.
   * Decoding is parallel: worker threads receive `(chunk seq, first record, buffer)` over a bounded channel.
4. **Record decode** (pure, unit-tested on synthetic records):
   * Requires the `FILE` magic and the in-use flag (bit 0); the directory flag is bit 1.
   * Reads the sequence number from offset 16 and the base reference from 32.
   * Attributes:
     * `0x10` standard information: attributes at value+32.
     * `0x20` attribute list: marks the record only.
     * `0x30` file name: parent ref at +0, length at +64, namespace at +65, UTF-16 name from +66.
     * `0x80` unnamed `$DATA`:
       * Resident: logical = value length, allocated = 8-byte aligned.
       * Non-resident with VCN 0: logical at +48.
       * Non-resident allocation: +64 when compressed or sparse (flags & 0x8001), else +40, summed over segments.
   * Skips:
     * system records < 16 except the root (#5);
     * reparse, offline and `RECALL_*` files (0x400 | 0x1000 | 0x40000 | 0x400000);
     * DOS 8.3 names when a long name exists.
   * Hard links: every name is listed, but only the first counts allocated bytes.
   * Extension records (base ≠ 0) carry their `$DATA` back to the base record, bounded by the volume size.
5. **Linking and aggregation.**
   * A parent is linked by `ref & 0xFFFF_FFFF_FFFF` *and* sequence `ref >> 48`; stale references count as `skipped`.
   * A BFS from the root keeps reachable nodes only. A revisited node means a cyclic graph, which is an error and falls back.
   * A reverse-BFS post-order pass totals logical and allocated bytes.
   * Children are sorted largest-first by allocated bytes.
6. **Output and cache.**
   * The output is the existing 0062 JSON tree (`maxDepth` and `maxChildren` folding into "(N smaller items)").
   * The last snapshot is kept, one volume at a time.
   * `sys.disk_scan_start { useCache: true }` for a path inside that volume is answered from it (`fromCache: true`), so treemap drill-down below the returned depth stays instant.
   * Refresh and post-delete rescans never use the cache.
7. **Cancel and progress.**
   * Cancel uses the dispatcher cancel registry, as in 0062.
   * A cancelled MFT scan returns `cancelled: true` with whatever was linked.
   * Progress reports a read phase (`reading $MFT n / N`), then a decode phase (`NTFS records n / N`), followed by linking and aggregating.

### 3. Elevation: handle donation, with a single-EXE constraint

Two explicit, user-triggered paths. Neither ever starts automatically.

**(a) `sys.elevate_worker` — handle donation (WizTree speed without
elevating the UI).**

1. The bridge locates an `owl-bridge.exe` image, in this order:
   * `OWL_BRIDGE_EXE`;
   * the current exe, when it *is* the bridge;
   * `owl-bridge.exe` or `bin\owl-bridge.exe` next to the current exe.
2. It runs `ShellExecuteExW("runas", owl-bridge.exe, "--elevated-worker --elev-parent=<pid> --elev-pipe=\\.\pipe\OwlCommander-elev-<pid>-<128-bit nonce>")` with `SEE_MASK_NOCLOSEPROCESS` and a hidden window.
   * `ERROR_CANCELLED` (1223) marks the session *declined*. The bridge never re-prompts on its own; only another explicit click tries again.
3. The worker side:
   * Opens the parent with `SYNCHRONIZE | PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION`. Holding this handle pins the PID, so it cannot be recycled.
   * Creates the pipe with `FILE_FLAG_FIRST_PIPE_INSTANCE`, `PIPE_REJECT_REMOTE_CLIENTS` and one instance, in byte mode with 4-byte LE length-prefixed JSON frames.
   * Requires `GetNamedPipeClientProcessId == parent`.
4. Protocol:
   * The only operations are `ping`, `open_volume {letter: A–Z}` and `shutdown`.
   * `open_volume` opens `\\.\X:` read-only and `DuplicateHandle`s it into the parent (`DUPLICATE_SAME_ACCESS | DUPLICATE_CLOSE_SOURCE`).
   * The worker returns the numeric handle *value*, which is valid only in the parent. No handle object or COM pointer crosses a process or thread boundary in any other form.
5. The worker exits on parent death, pipe EOF, `shutdown`, or 10 minutes of inactivity.
6. **Security note:** a donated `GENERIC_READ` volume handle lets the non-elevated parent read raw sectors. That is the WizTree trade-off. It is acceptable here because:
   * it needs an explicit UAC consent;
   * it goes only to the PID-verified parent;
   * it is read-only;
   * it covers a single volume letter;
   * nothing writes through it.

**(b) `sys.relaunch_elevated` — "Scan as Admin (MFT)".**

* **The single-EXE constraint.** Packaged builds are one `OwlCommander.exe`, and `package-windows.ps1` *fails* if any `owl-bridge*.exe` sidecar is present. NSH owns the process `main`, so the packaged app cannot dispatch an `--elevated-worker` argument before NSH starts its window.
* In that layout (a) reports `workerAvailable: false`. The UI then offers *Scan as Admin (MFT)* instead, after a confirmation that the window will restart.
* `nsh.json` sets `"singleInstance": true`. NSH's single-instance mutex makes a second launch forward its arguments over `WM_COPYDATA` and exit before opening a window. A `runas` launch made while the current instance is alive would therefore be swallowed.
* So `sys.relaunch_elevated` starts a hidden, **non-elevated** waiter: `powershell -NoProfile -WindowStyle Hidden -EncodedCommand …`.
  * The waiter runs `Wait-Process -Id <app pid>` and then `Start-Process -Verb RunAs -FilePath <host exe>`.
  * The consent dialog therefore names OwlCommander itself, not PowerShell.
  * If UAC is cancelled, the waiter relaunches the app *non-elevated*, so the user is never left without a window.
* The UI stores the pending scan root in app storage and calls NSH `quit()`.
* On the next start, an elevated instance consumes the stored root and opens the Disk Scanner on it. The volume opens directly, so the scan reports `method: "ntfs-mft"` and `elevated: true`.
* Dev and sidecar layouts (where `owl-bridge.exe` exists) use (a), which keeps the window and needs no restart.

`sys.elevation_status` returns:

* `elevated` — `TokenElevation` of the current process;
* `workerAvailable` and `workerConnected`;
* `declined`;
* `workerPath`, redacted to the file name.

### 4. Task Manager: private bytes, start time, tree, and safe termination

* `sys.processes` adds `privateBytes` (`PROCESS_MEMORY_COUNTERS_EX.PrivateUsage`, 80-byte struct; falls back to the 72-byte call and `null`) and `createdTicks` / `startedMs` (`GetProcessTimes` creation FILETIME → Unix ms). It keeps `ppid`, `exePath`, `exeDir`, `cpuPercent`, `workingSetBytes`, `threads`, `accessible` and `critical`.
* **Tree rules** (UI, pure and tested). A process is attached under its parent only when *all* of these hold:
  * the parent exists in the current list;
  * `ppid ≠ 0`;
  * `ppid ≠ pid`;
  * the parent is not `explorer.exe` — case-insensitive, so shell-launched apps stand as roots;
  * the parent did not start after the child — `parent.startedMs ≤ child.startedMs` when both are known; this stale-PPID guard catches recycled parent PIDs;
  * walking up does not cycle.

  Otherwise the process is a root.
* Tree mode shows **subtree aggregates** of CPU %, working set, private bytes and threads, with an active-set cycle guard. Sorting applies within each sibling list, with PID as the tie-break.
* The filter keeps every match plus its full ancestor chain, and auto-expands those ancestors.
* Top-10 accent tinting is applied per metric over visible rows with a value > 0.
* **`sys.kill_process { tree: true }`** requires `confirmed: true` and `expectedName` (alias `name`).
  * The bridge refuses the request outright when the target is:
    * critical;
    * the bridge itself;
    * an ancestor of the bridge, since ending it would kill the host app.
  * Descendants are found from a fresh snapshot with the same stale-PPID guard. Critical, own-PID and ancestor descendants are *skipped*, never terminated.
  * Children are terminated deepest first, then the target.
  * The result is `{killed: [...], skipped: [...], failed: [...]}`.
  * The UI confirmation states the descendant count.

### 5. Toolbar icon crispness (finding)

* NSH 0.8 rasterizes SVGs at a "bucketed" pixel size. `nsh-core` `Want::longest` takes `ceil(box × scale)` and rounds it up through the √2 bucket progression (… 8, 11, 16, 23, 32 …).
* So 14 px and 15 px boxes both rasterize at 16 px and are *downscaled*, which blurs them. A 16 px box is exact at 100 % (16) and 200 % (32).
* The SVG `width`/`height` attributes are ignored whenever the view has a size; `viewBox="0 0 24 24"` stays authoritative.
* Toolbar icons therefore use `size={16}` inside the unchanged 28×26 buttons.
* Remaining caveat: at 125 % and 150 % (20 px and 24 px wanted, against buckets 23 and 32) NSH still resamples. No app-side setting can avoid that.

### 6. File-pane active indicator

The 2 px accent bar sits at `bottom: 0` of the path bar in both Rounded and
Square modes. The Square-only top variant is removed.

## Consequences

* System-drive scans on NTFS finish in seconds when elevated or donated. Non-elevated users keep the 0062 fast-scan with an explicit `fallbackReason` and an *Elevate* affordance.
* Deletes from the Disk Scanner remain `ops.delete` → `BridgeDispatcher`. The raw volume handle is used for reads only.
* The MFT path reports *allocated* bytes accurately (compressed, sparse and resident files). Fast-scan allocation is an estimate, and is marked as such.

## Verification

* Unit tests cover:
  * USA fixup and torn-sector rejection;
  * mapping-pair decoding (signed deltas, sparse runs, malformed headers);
  * attribute decoding (resident and non-resident `$DATA`, compressed allocation, file names, DOS-name preference, extension records);
  * linking (sequence mismatch → unlinked, cycle → error, hard-link allocation);
  * post-order aggregation and sort;
  * worker framing and argument parsing;
  * the kill-tree guard planning;
  * the UI tree rules, filter, aggregation and ranking (NSH tests on a deterministic mock tree).
* The real `owl-bridge.exe --elevated-worker` runs non-elevated in `tests/elevated_worker.rs`. The test covers:
  * PID-bound arguments;
  * framed ping, the closed verb set, and refusal of invalid letters;
  * a denied `open_volume` reported (not hung);
  * shutdown with exit 0;
  * malformed arguments, which exit 2;
  * a non-parent client, which is refused;
  * exit on parent death.

### Results (2026-12-04, Windows 11 Home China 10.0.26300, non-elevated session)

* **Synthetic decode benchmark** (`bench_synthetic_decode_throughput`, release build): 400 000 records (390 MiB) decode, link and aggregate in **126 ms**, yielding 397 984 files and 2 000 dirs.
* **Real-volume benchmark** (`bench_real_volume`): `\\.\C:` open → `Denied`. It was **not measured**, because this session is not elevated.
  * To measure it, run it from an elevated shell: `$env:OWL_MFT_BENCH_ROOT='C:\'; cargo +1.98.0 test --release --locked --offline -p owl-bridge --lib bench_real_volume -- --ignored --nocapture`
* **Still to be validated manually on this machine:**
  * the `runas` UAC consent and the elevated handle donation (`sys.elevate_worker`);
  * the waiter relaunch (`sys.relaunch_elevated`);
  * a live `ntfs-mft` scan.

  Each needs an interactive UAC click. They are not claimed as passed.
