# FileViewport regression handoff (2026-09-18)

## Current state

The user's last screenshot shows the app at `file://d:/` with the file area **completely
empty**. The same problem first appeared as each directory showing only the first one or
two sorted items. Do not claim phase D is done, and do not ask the user to continue
phase D acceptance.

The user explicitly asked the current agent to stop development; a different agent picks
this up next.

## Confirmed facts

Read-only PowerShell checks on 2026-09-18:

| Path | Real item count |
|---|---:|
| `D:\MyWords\VibeCoding` | 33 |
| `D:\` | 11 |
| `E:\` | 4 |

The local engine in `app/crates/yazi-gui-engine/src/lib.rs` uses `fs::read_dir` with
`LOCAL_LIST_BATCH_SIZE = 128`; all of the above directories should arrive in a single
`ListEvent::Entries` batch.

`FolderSnapshot` in `app/crates/yazi-gui-bridge/src/lib.rs` merges entries through a
`BTreeMap<stable_key, Entry>`. Commit `32b97a8` added `entry_count()` plus a regression
test with 384 items across three entry pages — passing. That only proves the engine →
bridge path in a unit test does not drop all but the first two items; **it does not prove
the real app's render path is correct**.

## Regression history

User feedback: while `Ctrl+A`, `Ctrl` multi-select and `Esc` clear were being accepted,
directory listings were complete.

Two subsequent commits replaced the full `.children(entries)` render with
`v_virtual_list`:

    83ce908 feat(viewport): virtualize details and list rows
    2c99ab1 feat(viewport): virtualize grid rows

The user then began reporting that all views show only the first one or two items. This
is the strongest regression correlation so far, but there is still no executable test
evidence on the same UI path.

Current HEAD also contains:

    32b97a8 test(viewport): expose folder snapshot count
    6206851 fix(viewport): restore complete directory rendering

`6206851` removed the virtual list and rubber-band dependencies (~200 net lines deleted),
yet the user's last screenshot shows an empty file area, so it is not an acceptable fix
either.

Three wrong UI patches and their reverts are also in history:

    fe03578 / 744c25a / ae30433
    06df460 / 2584aa3 / 69819c4

Do not speculatively add another wrapper, `flex_1`, scroll container or ordinary
directory branch on top of those commits.

## Takeover steps (evidence-driven)

1. Run `git status --short` and `git log --oneline -20` first; do not rewrite history or
   use `git reset --hard`.
2. Build a minimal UI reproduction with a fixed 4-item fixture covering the same render
   path as `DesktopShell::render`, asserting the final view tree or a screenshot contains
   4 entries; do not only test `FolderSnapshot`.
3. For temporary diagnosis, display `FolderSnapshot::entry_count()` and
   `filtered_entries().len()` and confirm the real window reports 11 for `D:\`; remove
   the debug copy once located — do not leave it as a product feature.
4. Use `git worktree` or a reversible checkout to compare `0815bf8` (the selection
   acceptance point) against `83ce908` / `2c99ab1`, validating one binary at a time; do
   not pollute the main worktree.
5. If the virtual list is the root cause, first restore the verified full
   `.children(rows)`; reintroduce virtualization only after a GPUI layout test and a
   real 100k run.
6. One commit per fix. Before each commit run `scripts/bootstrap.ps1 -VerifyOnly`,
   `cargo +1.98.0 test --locked --offline`, `cargo +1.98.0 clippy --locked --offline --
   -D warnings`, `git diff --check`.
7. After the fix, verify only this first: `D:\` shows 11 items, `E:\` shows 4,
   `D:\MyWords\VibeCoding` shows 33; resume selection acceptance after that passes.

## Forbidden

- Do not modify `vendor/`; normal builds must be `--locked --offline`.
- Phase D must not write files; the Explorer drag-in hint is not a completed file
  operation.
- Do not claim thumbnails, virtualization, drag & drop or phase D are fully done.
- While a directory is missing items or empty, do not ask the user to accept any later
  functionality.

## Related files

- `app/crates/yazi-gui-app/src/main.rs`: render, selection, address bar, thumbnails.
- `app/crates/yazi-gui-bridge/src/lib.rs`: `FolderSnapshot`, `FolderSession`, watcher
  session.
- `app/crates/yazi-gui-engine/src/lib.rs`: local `read_dir` and paging.
- `docs/delivery-plan.md` and
  `docs/decisions/0011-file-viewport-phase-d-acceptance.md`: the earlier phase-D
  completion claims were disproven by this regression and should be corrected after a
  real fix and acceptance.
