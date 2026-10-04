# OwlCommander handoff notes

Last updated: after the sidebar-grouping / list-virtualization / v0.1.0 commits (submodule `e5a9dc55`)

## Current state

- **Workspace path**: `D:\MyWords\VibeCoding\DuckCommander` (junction `OwlCommander` → `DuckCommander`; the physical rename has not been done, see below)
- **Application**: `vendor/gpui-component/examples/dock/` (binary `OwlCommander`), GPUI-native GUI
- **Two-repo structure**: outer repo + `vendor/gpui-component` submodule; after every submodule commit the outer repo must sync the gitlink, `UPSTREAM_LOCK.json`, and the expected sha in `scripts/bootstrap.ps1`
- All verification gates green: `bootstrap.ps1 -VerifyOnly`, `cargo +1.98.0 test/clippy/fmt --locked --offline`, `git diff --check`; **37/37 tests**

## Landed (by commit)

| Feature | Commit | Decision |
|---|---|---|
| Operation dispatcher (batch delete/restore/rename through the queue) | `32989a1` | 0027 |
| System Recycle Bin browse/restore/purge (PS COM bridge) | `32989a1` | — |
| opener multi-rules + `O` open-with overlay | `32989a1` | — |
| DDS `yank`/`trash`/`quit` + `trash:`/`sftp://` address-bar routing | `32989a1` | — |
| SFTP main pane (async listing/breadcrumbs/up-download/remote ops) | `75b237a4` | 0028 |
| Toolbar entries, search-mode chips, remote tools, dependency card | `bf2a492a` | — |
| argv/shell extraction to `yazi_cli.rs` + 10 new tests | `41bdba1d` | — |
| App recycle bin popover, path completion, opener rule editor | `b8d5008`+`10805c2` | — |
| `title_format` consumption | `b8d5008` | — |
| **ZIP archive browsing (PaneProvider enum)** | `4bbf346c` | **0029** |
| **In-archive file preview (%TEMP% extraction cache + zip-slip guard)** | `0b3f5176` | **0030** |
| Typed SelKey selection keys (same-name file/dir no longer co-select), selected-row contrast | `48b96bd7` | — |
| Details merged into preview footer + 64–560px draggable split (details tab removed) | `48b96bd7` | — |
| Icon pipeline switched to in-memory BMP (no PNG/disk round-trip) + background worker + batched repaint | `48b96bd7` | — |
| Background spawn unified to `CREATE_NO_WINDOW` (win_spawn.rs) | `48b96bd7` | — |
| `archive://` breadcrumbs carry the zip's local path prefix, clickable to jump back up | `48b96bd7` | — |
| Sidebar groups: arrow-free alignment, half-icon child indent, persisted 78-color secondary palette, single-drag ghost | `50cc75a6` | — |
| File list `uniform_list` virtualization (scroll/hover no longer rebuilds every row) | `50cc75a6` | — |
| Scrollbar resets on position only (dir-watch refresh no longer yanks scroll to top) | `50cc75a6` | — |
| Settings button removed from toolbar; keyboard help switched to a question-mark icon | `50cc75a6` | — |
| Version 0.1.0 (example-dock package version + PRODUCT_VERSION) | `570131a7` | — |
| GitHub Releases self-update (owl green badge + progress bar, .old.exe swap-and-restart, session restore) | `be5e45b7` | — |
| Row right-click no longer stacks the blank-area menu (blank_ctx_press gate); shell menu delayed 90ms so the GPUI menu disappears first | `cee952dd` | — |
| Remote file preview (scp download into %TEMP%/owl-remote-preview cache, hashed by target+path+size+mtime) | `e5a9dc55` | — |
| GitHub trio in place: private source `villatothesea/OwlCommander`, fork `gpui-component@owl-app` (.gitmodules points at the fork), release repo `OwlCommander-releases` shipped v0.1.0 (exe+sha256, updater verified end-to-end) | `edbe11f` | — |

## Explicitly out of scope (do not re-propose)

- Lua/mlua plugin runtime, `ya pkg`/`pub`/`sub`/`cache`, external plugin loading (0026)
- The full `ya` CLI suite, TUI-only concepts (suspend/passthrough/terminal graphics protocols)
- `theme.toml` flavor system (replaced by the GUI theme engine)
- `scrolloff`: GPUI's managed scroll containers have no row-level viewport control; recorded as N/A
- `open --interactive` pick overlay — the system "Open with" dialog covers it

## Todo (suggested order)

1. ~~In-archive file preview~~ landed (0030): `PreviewTarget` dispatch; archive entries extract async to `%TEMP%/owl-archive-preview/` (slots keyed by zip path+len+mtime hash, 256MB cap); details footer/spot details use provider metadata; `inner_path_safe` also guards paste-extraction
2. **Trait-ify `yazi_vfs.rs`**: `PaneProvider` is currently enum dispatch; a trait would truly unify Local/Remote/Archive/trash:, and `trash:` could move into a main pane
3. **Remote preview** (pull-through cache, reusing 0030's `PreviewTarget` dispatch), remote→remote transfers, remote drag & drop, remote bookmarks pinned in the places tree
4. **Manual Windows validation**: compiling ≠ clicking. Needs a human pass: recycle bin popover restore/empty, path completion dropdown, opener editor, `;`/`:` command bar, zip double-click + paste-extract + **in-archive entry preview**, sftp address-bar entry
5. **Physical directory rename**: after closing the agent session, run:
   ```powershell
   cd D:\MyWords\VibeCoding
   rmdir OwlCommander          # remove the junction
   ren DuckCommander OwlCommander
   New-Item -ItemType Junction DuckCommander -Target OwlCommander  # keep old paths working
   ```
   Then reopen the workspace at `OwlCommander`.

## Commit discipline (AGENTS.md summary)

- Write `docs/decisions/NNNN-*.md` before changing an architectural boundary
- `cargo +1.98.0`, always `--locked --offline`, never `cargo update`
- Commit inside the submodule with `git -c user.name=… -c user.email=…` (no identity configured there)
- Before committing: `VerifyOnly` + test + `clippy -D warnings` + `git diff --check`
- `tools/_*.py` are throwaway helper scripts — delete after use, never commit

## Environment gotchas (already hit)

- **Bash heredocs / `python -c` eat one level of `\` and backticks**: for Rust `'\\'`, `\0`, or docs containing backticks, write a `.py` script with the `write` tool and run it, or build strings via `chr(92)`/`chr(39)`
- `gen` is a Rust reserved word — do not use it as a variable name
- `#[test]` inside `main.rs` once hit the recursion limit: prefer adding tests to the `yazi_*.rs` submodules
- `.cargo/vendor` is generated by `bootstrap.ps1` with `--sync` across both workspaces and is not committed; registry-cache copies must be verified against lockfile sha256
- Submodule commits need `-c user.name` per-invocation
