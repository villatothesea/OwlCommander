# 0026 — No embedded plugin runtime; argv surface as the automation seam

## Status

Accepted — plugin runtime deferred (tentatively out of scope); argv/IPC
command surface on the main exe accepted.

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

- Do **not** embed Lua/mlua or another plugin runtime now. Community plugin
  parity is explicitly out of the current compatibility promise; update
  `docs/yazi-compatibility.md` accordingly.
- Keep internal **provider seams** instead of a plugin promise: search
  sources, previewers, Spotter sources and VFS domains are written as
  registered providers/traits in the application layer so new capabilities
  can be added without touching navigation or list skeleton code.
- If extensibility is ever needed, prefer the GUI-native model — external
  executable plugins (manifest + child process, JSON over stdio) — over an
  embedded scripting runtime. Revisit via a new decision record.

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
