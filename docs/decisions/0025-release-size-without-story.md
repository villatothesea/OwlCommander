# 0025 — Release size: LTO/strip, no story crate

## Status

Accepted.

## Context

Portable `OwlCommander.exe` was ~81 MB. The dock example linked
`gpui-component-story` (gallery, all component stories, default
`tree-sitter-languages`, QuickJS shell, reqwest) only to call `init` and
register a unused `Open` action. The gpui-component workspace had no
`[profile.release]`, so release builds were unstripped and not LTO’d.

Embedded `fd`/`rg` and Geist Mono stay in the exe (search runtime and UI
mono). `panic = "abort"` is not used.

## Decision

- OwlCommander (`example-dock`) depends on `gpui-kit` only. Startup calls
  `gpui_kit::init`; Kami themes remain embedded in dock.
- `[profile.release]` in `vendor/gpui-component`: `lto = "thin"`,
  `codegen-units = 1`, `strip = true`. Debug profile unchanged.
- Do not change `panic` (keep unwind). Keep bundled `fd.exe`/`rg.exe` and
  Geist Mono.

## Consequences

Debug `cargo build` stays fast. Release compiles slower and should shrink.
File-manager UI does not use story Gallery or tree-sitter grammars; code
highlighting in preview was already plain text / markdown.
