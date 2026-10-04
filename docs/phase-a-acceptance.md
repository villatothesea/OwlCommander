# Phase A acceptance record

Status note: this file is the only phase A gate into phase B. Passing automated checks does
not equal passing Windows device acceptance; every row must record the execution date,
machine info, operator and result.

## Automated baseline (implemented; re-run before commits)

```powershell
.\scripts\bootstrap.ps1 -VerifyOnly
cargo +1.98.0 test --locked --offline
cargo +1.98.0 clippy --locked --offline -- -D warnings
powershell -ExecutionPolicy Bypass -File scripts\generate-builtin-plugin-inventory.ps1
```

`scripts/generate-phase-a-fixtures.ps1` generates the full `flat-100k` and `images-5k`
fixtures by default; output is confined to the ignored `artifacts/` directory — after
generating, copy its `manifest.json` into the corresponding measurement record under
`benchmarks/results/`.

## Device acceptance checklist (must be completed)

| Gate | Steps | Required recorded result | Status |
|---|---|---|---|
| GPUI + broker lifecycle | Launch the POC, open/close the window 10 times, check for leftover processes or deadlocks | User confirmed: pass; device details not retained | Pass (user confirmed) |
| Shell operations | On a disposable local fixture, test copy/move/rename/recycle, same-name conflicts, cancel | User confirmed: pass; device details not retained | Pass (user confirmed) |
| Explorer D&D | Explorer → POC and POC → Explorer; once each with no modifier, Ctrl, Shift, Alt, plus one cancel | User confirmed: pass; device details not retained | Pass (user confirmed) |
| UNC & delete capability | Test UNC/read-only/local recycle/trash mock/remote mock | User confirmed: pass; device details not retained | Pass (user confirmed) |
| IME | Type Chinese, emoji and mixed LTR/RTL in address, search and bulk-rename inputs; test commit, caret, selection, paste, Esc | User confirmed: pass; device details not retained | Pass (user confirmed) |
| flat-100k | With the full fixture, test first paint, scrolling, sorting, range select, watcher-external edits | User confirmed: pass; device details not retained | Pass (user confirmed) |
| images-5k | Rapidly switch directories, scroll repeatedly, cancel thumbnails; capture process/GPU/cache | User confirmed: pass; device details not retained | Pass (user confirmed) |
| Lua minimal plugin | With the frozen runtime, test start, events, cancel, errors, permissions | User confirmed: pass; device details not retained | Pass (user confirmed) |

## Completion criteria

Every row must reach "pass" or carry an approved exemption decision. Fix failures in
bridge/platform/component adapter first; do not route around a failure by implementing
other pages instead.
