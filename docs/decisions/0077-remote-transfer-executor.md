# 0077: Remote transfer executor: cross-protocol copy and move

## Status

Accepted (2026-12-05) for v0.2.02 Batch 4, roadmap item 1. No version bump,
no release. No `Cargo.lock`, `UPSTREAM_LOCK.json` or vendor changes.

## Context

SFTP, FTP/FTPS/FTPES and WebDAV(S) panes, and tailcat peers (which are SFTP
URLs), can be browsed, previewed and opened. However, `ops.copy` /
`ops.move` only handled local paths:

* `DispatchRouter::plan` sent every plan whose first source is `file://` to
  the Windows Shell executor. It then rejected a remote destination with
  "Windows Shell operations require file:// sources and destination".
* `BridgeVfsExecutor` only implemented remote delete and rename.

SMB needs nothing: it opens as a UNC path through the local provider.

## Decision

1. **Routing (boundary change).** `DispatchRouter::plan` sends Copy/Move
   plans to `ExecutorKind::YaziVfs` (the remote executor) in two cases:
   * the sources are `file://` but the destination is a remote URL;
   * the sources are remote, whatever the destination is.

   The rules that stay:
   * Plans whose sources come from different providers (a local and a
     remote source in one plan) are still rejected. The existing test
     still asserts this.
   * Exactly one executor runs an operation. The Shell never sees a remote
     location, and the remote executor never calls `IFileOperation`.
2. **Remote executor** (`owl-bridge/src/remote_transfer.rs`):
   * **Transport.** All remote I/O goes through a `RemoteTransport` trait
     (`list`, `stat`, `download_file`, `upload_file`, `mkdir`, `delete`,
     `rename`). The real implementation reuses the `remote.rs` plumbing:
     * OpenSSH `sftp` batch `get`/`put`/`mkdir`
     * `curl` with a per-call `-K` temp config: `-T` upload, plus
       `--ftp-create-dirs` for the FTP family; `PUT` and `MKCOL` for
       WebDAV
     * Passwords never reach a command line, and error output is redacted.
   * **Planning.** Each top-level source expands recursively into a pure
     transfer plan: directories to create, then files with their sizes.
     Each direction is handled as follows:

     | Direction | How |
     |---|---|
     | local → remote | upload |
     | remote → local | download |
     | remote → remote, different servers, or same-server Copy | download into a bridge-private staging directory under `%TEMP%\OwlCommander\xfer-staging\`, then upload |
     | remote → remote, same server, Move | the server-side rename |
   * **Conflict policy** (`rename` | `replace` | `skip`), applied per
     top-level item at the destination:
     * `rename` picks `name (2).ext`, the same pattern Windows uses.
     * `replace` deletes the existing destination item first.
     * `ops.checkConflicts` now also lists a remote destination folder,
       and stats local targets for remote sources.
   * **Move.**
     * A top-level item's source is deleted only after every file of that
       item has transferred successfully.
     * A local source of a remote-bound Move is removed with `std::fs` as
       part of that same Move. It is not a separate Shell operation, so
       it is not recycled: a moved item now lives on the server.
     * A remote source is removed with the provider's delete.
     * After a partial failure, the sources that did not finish stay
       where they are, and the error names the failed items.
   * **Cancel and progress.**
     * Between files, the executor checks the dispatcher's per-task cancel
       flag, which is registered for the `op-<id>` key of `ops.copy` /
       `ops.move`.
     * It reports progress (files and bytes done, percent) through a
       callback that `ops.copy` / `ops.move` turn into `task.update`
       events.
     * The dispatcher is still the single entry point:
       `dispatch_copy_or_move_with_progress`.
   * **Undo.** Remote transfers push no undo action. Undoing one would
     mean another network transfer or a non-recoverable delete.
   * **Delete.** Remote delete stays `DeleteCapability::Permanent`. Nothing
     here represents a remote delete as recoverable.

## Not done

* Resuming a partial transfer, and parallel transfers. Files move one at a
  time.
* Server-side copy (SFTP has none; WebDAV `COPY` is not used). A
  same-server Copy goes through staging.

## Evidence (automated)

* **`yazi-gui-bridge`**,
  `local_to_remote_transfers_route_to_the_remote_executor_only`:
  * local → remote and remote → local Copy/Move plan to `YaziVfs`
  * local → local stays on `WindowsShell`
  * mixed-provider sources are rejected

  The existing test that rejects mixed sources for a local destination is
  unchanged. 46 tests pass.
* **`owl-bridge` `remote_transfer`**: 10 tests run against an in-memory
  remote and pass, and 1 is ignored. They cover:
  * endpoint parsing (`file://`, drive, UNC = local, remote URLs; `archive://`
    refused)
  * Windows-style unique names, and policy parsing
  * a recursive upload, with ordered progress reaching 100 %
  * downloading a folder and a file into a local directory
  * rename, skip and replace at a remote destination, plus `find_conflicts`
    for remote and local targets
  * a Move that removes the fully transferred item and leaves the source of
    the failing item in place, with a "1 of 2 item(s) failed" error
  * a remote → local Move that deletes the remote source only after the
    download
  * a same-server Move done as one rename, and a cross-server Copy through
    staging
  * cancel after two files: it stops, and the Move sources stay intact
  * refusing a folder into itself, a root, local → local and a missing
    source
* **`owl-bridge` `server`**,
  `dispatcher_routes_remote_copy_and_move_through_the_remote_executor`, runs
  the real `BridgeDispatcher` with the in-memory remote. It covers:
  * an upload through `dispatch_copy_or_move`
  * `check_conflicts` reporting the remote target
  * a remote → local Move with a progress callback
  * no undo entry being pushed
  * mixed sources being refused
* **Whole workspace:** `cargo +1.98.0 test --locked --offline` is green
  (`owl-bridge` 140 passed, 8 ignored). `cargo +1.98.0 clippy --locked
  --offline -- -D warnings` and `cargo +1.98.0 fmt --check` are clean.
* **Live SFTP test.** `live_sftp_round_trip` is `#[ignore]`d and gated on
  `OWL_TEST_SFTP_URL`. It **has not been run**. On the development machine
  the OpenSSH server (`sshd`) is installed but stopped, and it was not
  started for this work.
* **Rendered UI** (`app-nsh/V0202.test.tsx › item 1`, mock mode): copy a
  local file and paste it into the prod-web SFTP workspace pane, then copy a
  remote file and paste it into a local pane. Live mode runs the same
  `pasteToActivePane` → `ops.checkConflicts` → `ops.copy` path, and drag
  and drop between panes uses `transferIntoDir` (ADR 0076). The mock does
  not exercise the bridge executor itself.

## Manual validation — pending

None of the following has been run against a real server yet:

* With the live bridge, copy and move between a local pane and each of:
  * an SFTP server
  * a tailcat peer share
  * an FTP / FTPS / FTPES server
  * a WebDAV(S) server

  Do it in both directions, with a single file and with a nested folder.
  Check the task progress and `task.cancel` mid-transfer.
* Remote → remote between two different servers, and a same-server move.
* The conflict dialog against a remote destination: Rename, Skip and
  Replace.
* Run `OWL_TEST_SFTP_URL=sftp://user@host[:port]/writable/dir cargo +1.98.0
  test -p owl-bridge -- --ignored live_sftp` against a disposable directory.
* `sftp` / `scp` are resolved through `PATH`. On the development machine
  `sftp` resolves to `C:\Program Files\Git\usr\bin\sftp.exe` (Git for
  Windows) rather than Windows OpenSSH. Confirm which binary runs on a
  packaged install. This was already the case before this work.
