# 0013: Phase E — full file operations, device acceptance

Date: 2026-09-18

## Status

**Phase E device exit (conditionally accepted).** Villa finished on-machine manual testing on 2026-09-18; the "delivered" items below passed, and the "explicitly deferred" items do not block phase F.

Landing commit: `d50ce6c` (wiring) plus follow-up fixes `b73af36` / `57bd87d` / `f11c469`.

## Delivered and accepted

| Item | Result | Notes |
|---|---|---|
| OperationPlan sole write path | Pass | UI → DispatchRouter → WindowsShellExecutor; no UI-direct IFileOperation |
| Copy / Cut / Paste | Pass | in-app yank; same-directory paste relies on `FOF_RENAMEONCOLLISION` |
| Delete → recycle bin | Pass | Delete key / delete button |
| Permanent delete confirm | Pass | requires two clicks on "delete permanently" |
| Rename | Pass | input box + button / F2 |
| Hard link | Pass | same-volume file hard links |
| Symbolic link | Conditional | WinError 1314 without developer privilege; status bar suggests enabling Developer Mode |
| Shell open | Pass | Open / Enter |
| Explorer drag-in → Copy plan | Pass | |
| Task Dock | Pass | bottom-panel toggle; auto-shows after an operation; root layout switched to vertical flex |
| Retry failed | Wired | keeps last_failed_plan |

## Explicitly deferred (does not block F)

1. System-level clipboard (interoperating with Explorer)
2. Batch rename dialog
3. In-flight cancellation (current STA execution completes synchronously)
4. In-app recycle-bin restore list (currently opens the system bin)
5. Conflict dialog with "replace / keep both / cancel" (conflicts currently auto-rename)

## Manual test environment

* Directory: `%TEMP%\yazigpui-phase-e`
* Build: `cargo +1.98.0 build --locked --offline -p yazi-gui-app`
* Constraints: do not touch `vendor/`; dangerous ops go through OperationPlan

## Next

Phase F: preview and search. See [0014](0014-phase-f-preview-kickoff.md).
