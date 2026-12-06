# 0074 — Drag/drop, clipboard interop and marquee selection parity audit

## Status

Proposed. Read-only audit of the shipped NSH frontend (`app-nsh/`) against the
original GPUI application (`vendor/gpui-component/examples/dock/`), recording
which v0.1.x interop features the v0.2.01 rewrite does and does not carry over.
No code is changed by this decision; implementation is gated on a follow-up.

## Context

A user reported: *"原版有的我们没有。比如拖拽文件和文件夹，跨 pane 拖拽，拖拽到
其他应用（比如 tg，微信，agent 页面等）；此外是否支持外部文件复制剪切到这里来，
反过来呢。鼠标框选功能也没有。"*

The original application implemented these in the GPUI dock example and in a
set of decision records: 0003 (Explorer wiring POC), 0007 (outbound drag
backend gap), 0038 (outbound OLE drag), 0055 (inbound drop + clipboard
precedence), 0056 (virtual-file clipboard/drop), 0057 (archive clipboard/drag).
The v0.2.01 product is a rewrite: an NSH (TypeScript) frontend (`app-nsh/`)
over a Rust backend bridge (`app/crates/owl-bridge/`). This decision audits
each gap against the current source.

## Evidence map

| Capability | Original (GPUI dock) | v0.2.01 (NSH + owl-bridge) | Verdict |
|---|---|---|---|
| 1. In-app / cross-pane file & folder drag-drop | `main.rs` `begin_file_drag` (1920), `PaneSelection` drag state, `.on_drop` at 30387/30489/30532 | no file-drag in `ActiveDrag` (`state.ts:438`), no drop handlers on file rows | Not implemented |
| 2. Outbound OLE drag to external apps | `FileDragPromoter` (`main.rs:4818`) → `win_drag::drag_files` (`main.rs:4907`); ADR 0038 | no drag RPC in `owl-bridge`; no NSH 0.8.0 drag API | Not implemented |
| 3. Inbound drag from external apps | `IDropTarget` → `ExternalPaths` → `accept_external_drop` (`main.rs:8255`, 10819, 13651) | no `IDropTarget`/`ExternalPaths`/drop RPC in `owl-bridge` | Not implemented |
| 4. Clipboard file interop (both directions) | 0055/0056/0057: CF_HDROP + virtual files + DropEffect | `clipboard.setFiles`/`getFiles` RPC (`server.rs:805`) → CF_HDROP only (`shell_win.rs:1193`) | Partial |
| 5. Mouse marquee / rubber-band selection | `RubberBand` (`main.rs:6296`, arm 7531, paint 7642) | Ctrl/Shift-click only (`FilePane.tsx:1095`); no marquee | Not implemented |

## Decision

### 1. In-app / cross-pane file & folder drag-drop — Not implemented

The NSH frontend has no drag payload for file items. `ActiveDrag`
(`app-nsh/src/state.ts:438`) enumerates only `sidebar`, `preview`, `bottom`,
`split`, `col`, and `workspaceTab`; there is no `file` / `pane` drag kind.
`FilePane` rows register click handlers with Ctrl/Shift multi-select
(`FilePane.tsx:1071`, `selectEntry` at `1095`) but no `onDrag`/`onDrop`
handlers, so a row cannot be dragged into a subfolder, across panes, or onto a
drive/sidebar block.

Archive packing/extraction exists only as menu/dialog commands
(`activeDialog` `packFiles`/`extractArchive`, `DEFAULT_CONTEXT_MENU_ITEMS`
`state.ts:335`), never as a drag gesture (drag a file onto a `.zip` to add it,
or drag an archive entry out to extract it).

The `crossPaneDragMode` setting (`state.ts:287`, signal at `2179`) and its
"Shift = move, Ctrl = copy" copy (`Overlays.tsx:2364`) are a **stale remnant**
of the original design: there is no transfer path that consumes it. Cross-pane
transfer today is clipboard-only (copy/paste).

### 2. Outbound OLE drag to external apps — Not implemented

The original promotes an internal drag into a real `DoDragDrop` session once the
pointer leaves the viewport (ADR 0038; `FileDragPromoter` `main.rs:4818`,
`win_drag::drag_files` `main.rs:4907`). The NSH bridge exposes no drag RPC
(`server.rs` has no drag/drop handler), and NSH 0.8.0 (`app-nsh/.nsh/types/`)
exposes no native drag-start API — its only file interop surface is
`openFiles` (file-association open), not drag-out. Dragging a file onto
Telegram, WeChat, a browser or a browser-based agent page is therefore
impossible today.

### 3. Inbound drag from external apps — Not implemented

The original consumed Explorer drops through GPUI's Windows `IDropTarget`
(0055/0056). The NSH rewrite has no `RegisterDragDrop`/`WM_DROPFILES`/drop RPC
anywhere in `owl-bridge` (`shell_win.rs` only reads/writes the clipboard), and
the NSH 0.8.0 type surface has no drop listener. An Explorer → OwlCommander
drag is silently ignored.

### 4. Bidirectional clipboard file interop — Partial

Clipboard file interop is the one direction that **is** wired, but with three
known shortfalls relative to the original.

- **External Ctrl+C / Ctrl+X → Ctrl+V here (Explorer → OwlCommander):
  Supported for plain files/folders.** `pasteToActivePane` falls back to
  `backend.getClipboardFiles()` when the in-app staging is empty
  (`state.ts:6735`), which reads system `CF_HDROP` via
  `clipboard.getFiles` (`server.rs:810`) → `shell_win::get_clipboard_files`
  (`shell_win.rs:1198`, `yazi_gui_platform_windows::clipboard_get_hdrop`).
- **OwlCommander Ctrl+C / Ctrl+X → Ctrl+V into Explorer/TG/WeChat/browser:
  Supported for plain files/folders.** `copyOrCutSelection` mirrors the staging
  into the system clipboard with `backend.setClipboardFiles(paths)`
  (`state.ts:6680`) → `clipboard.setFiles` (`server.rs:806`) →
  `shell_win::set_clipboard_files` (`shell_win.rs:1193`,
  `clipboard_set_hdrop`).

The three shortfalls (all regressions from 0055/0056/0057):

1. **No virtual-file support.** The original reads Explorer's
   `FileGroupDescriptorW` + `FileContents` so copy/drag from an opened `.zip`
   works (ADR 0056). The NSH bridge is `CF_HDROP`-only, so a copy from
   Explorer's zip view looks empty.
2. **Cut is demoted to copy, both directions.** `setClipboardFiles(paths)` takes
   paths only and never sets `Preferred DropEffect` = move, and
   `pasteToActivePane` always calls `runWithSources(false, …)`
   (`state.ts:6738`) — an external Cut is pasted as a copy and the source is
   never consumed/cleared (the 0055 cut-consume semantics are absent).
3. **No sequence-number ownership.** 0057 added `GetClipboardSequenceNumber()`
   so a stale in-app staging can never shadow a newer external copy. The NSH
   `clipboard` signal is authoritative on first read (`state.ts:6729`), so an
   in-app copy made earlier shadows a newer Explorer copy until the in-app
   staging is consumed or cleared — the exact 0055 bug this was meant to fix.

### 5. Mouse marquee / rubber-band selection — Not implemented

The original arms a rubber band on a blank-area left press and hit-tests rows
against it (`RubberBand` `main.rs:6296`, arm `7531`, paint `7642`). The NSH
frontend supports only click multi-select: Ctrl+click toggles, Shift+click
extends from the anchor (`handleRowPress` `FilePane.tsx:1071`, `selectEntry`
with `ctrl`/`shift` at `1095`; `anchorName` in `PaneState` `state.ts:227`).
There is no marquee/box-select, and no disambiguation path exists because no
item drag exists either — blank-area press currently selects nothing.

## Consequences

- No change today. These are parity gaps to be planned (likely as their own
  decision records) once capacity returns, in the user's stated order:
  cross-pane drag → outbound OLE drag → inbound drop → clipboard parity
  (virtual files + DropEffect + sequence ownership) → marquee selection.
- **Blocking constraint:** NSH 0.8.0 exposes no drag/drop API. Inbound drop,
  outbound drag, and the raw `DoDragDrop`/`IDropTarget` work must live in the
  `owl-bridge` Rust process (or a new native adapter), exposed to `app-nsh`
  over new RPCs — mirroring how `win_clipboard`/`shell_win` already bridge the
  clipboard. Cross-pane drag and marquee are pure frontend work and can land
  without touching the bridge.
- The `crossPaneDragMode` setting should either be wired to the eventual
  cross-pane drag or removed until then, so the UI no longer advertises a
  behavior that does not exist.

## References

- Decisions: 0003, 0007, 0038, 0055, 0056, 0057.
- Original app: `vendor/gpui-component/examples/dock/src/main.rs`
  (`RubberBand` 6296, `FileDragPromoter` 4818, `win_drag::drag_files` 4907,
  `accept_external_drop` 8255, `drag_over::<ExternalPaths>` 10819/13651,
  `on_drop` 30387/30489/30532).
- NSH frontend: `app-nsh/src/state.ts` (`ActiveDrag` 438, `clipboard` 3317,
  `copyOrCutSelection` 6672, `pasteToActivePane` 6694, `crossPaneDragMode` 2179),
  `app-nsh/src/components/FilePane.tsx` (`handleRowPress` 1071).
- Bridge: `app/crates/owl-bridge/src/server.rs` (`clipboard.*` 805–815),
  `app/crates/owl-bridge/src/shell_win.rs` (`set_clipboard_files` 1193,
  `get_clipboard_files` 1198).
