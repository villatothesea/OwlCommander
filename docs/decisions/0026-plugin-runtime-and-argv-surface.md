# 0026 — No embedded plugin runtime; argv surface as the automation seam

## Status

Accepted — plugin runtime **rejected** (confirmed 2026-09-27: no embedded
runtime, no external plugin interface; extension happens in the application
layer only); argv/IPC command surface on the main exe accepted.

## Context

`vendor/yazi` upstream carries a full Lua plugin runtime (`yazi-plugin` +
`yazi-runner`) and a companion `ya` CLI (`emit`/`pub`/`sub`/`pkg`/`exec`).
OwlCommander is a Windows-first, mouse-first GPUI product. Upstream plugins
are coupled to mlua and the TUI render pipeline; the user-facing value they
provided upstream (fd/rg/fzf/zoxide search, previews, jump) is already
reimplemented natively in `examples/dock`, where it has better UX and no
runtime cost.

Maintaining an embedded Lua runtime plus sandbox, distribution (`ya pkg`)
and a public API commitment is a large ongoing cost with a target audience
(mouse-first Windows users) that is unlikely to use it.

## Decision

### Plugin runtime

- **Rejected.** No embedded Lua/mlua or other plugin runtime, and no
  external-process plugin protocol either — the target audience cannot and
  does not want to install plugins. Community plugin parity is out of the
  compatibility promise; `docs/yazi-compatibility.md` reflects this.
- Capability growth happens as native code in the application layer
  (registered providers/traits for search sources, previewers, Spotter
  sources, VFS domains) — an internal seam for our own development, not a
  public extension surface.

### Automation surface

- No separate `ya`-style CLI suite. `pub`/`pub-to`/`sub` (terminal scripting
  streams), `pkg` (plugin packages) and `cache` are dropped.
- Extend the **main exe argv surface** and forward to the running instance
  over the existing DDS hub instead:

  ```
  OwlCommander.exe [path]            open path in a new tab / running instance
  OwlCommander.exe --reveal <file>   locate and select the file
  OwlCommander.exe --emit <event> [payload]   send DDS event to the running instance
  OwlCommander.exe --chooser-file | --chooser-cwd   (existing chooser mode)
  ```

- This covers the real integration cases (build scripts revealing artifacts,
  shell "Show in OwlCommander", post-download refresh) without a second
  binary or protocol.

## Consequences

- `main.rs` gains argv parsing and single-instance forwarding over
  `yazi_dds`; `yazi_dds` gains `emit`/`emit-to` on top of the existing
  refresh polling.
- DDS event vocabulary may grow toward upstream `ember` kinds
  (cd/hover/rename/move/trash/delete/yank/bulk/tab/theme/mount) as needed;
  `emit refresh` is the minimum useful first step.
- `docs/yazi-compatibility.md`: plugin row marked "not planned" rather than
  "future".

## Verification

Automated smoke run on Windows (debug build `target\debug\OwlCommander.exe`,
2026-09-27):

| Command | Result |
|---|---|
| `OwlCommander.exe D:\MyWords` | Instance launched, process alive |
| `OwlCommander.exe --emit refresh D:\MyWords` | exit 0, instance alive (event forwarded over DDS UDP) |
| `OwlCommander.exe --emit reveal <file>` | exit 0, instance alive |
| `OwlCommander.exe --emit quit` | exit 0, instance terminated cleanly |

Implemented DDS kinds: `refresh`, `cd`, `reveal`, `yank` (push path onto the
system clipboard), `trash` (move to app recycle bin), `quit`. GUI-level
click-through (overlays, pickers) still requires a manual pass; the automated
checks cover the argv → DDS → running-instance pipeline only.
