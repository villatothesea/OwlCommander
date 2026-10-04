# 0022: Close out everything except H — execution ledger

Date: 2026-09-18

Villa's request: finish everything except phase H; then polish gpui-component; and think tabs/panes through.

## Completed baseline

A–D done; E/F conditional exits; G0–G4 delivered (chooser pending final manual confirmation).

## This epic must reach (demonstrable)

### E follow-ups
- [x] System clipboard interop (CF_HDROP)
- [x] Bulk rename: multi-select + `{stem}-{i}.{ext}` template ("bulk name" button)
- [x] Paste conflicts: replace / keep both / cancel
- [x] Recycle bin: opens the system bin (in-app restore list still deferred)
- [x] In-flight cancellation: queue-clear button + STA limitation note (cannot interrupt a running Shell op)

### F follow-ups (within offline constraints)
- [x] PDF: metadata + system open (rasterization frozen)
- [x] Video: metadata (keyframes deferred)
- [x] Fonts: extension + size metadata (rasterization deferred)
- [x] preview adapter: docs/compatibility/preview-adapter-notes.md

### G remainder
- [x] Shortcuts: produce a **unified checklist document** for decision (no unilateral rebinding) → docs/compatibility/keymap-checklist.md
- [x] yazi.toml write-back for show_hidden/sort_* (settings panel "write back to yazi.toml")
- [x] opener: docs/compatibility/opener-windows.md
- [x] theme: docs/compatibility/theme-thin-map.md
- [x] plugin inventory: docs/compatibility/plugin-inventory.md
- [x] Lua: minimal host skeleton (lua_stub, no mlua)
- [x] DDS: in-process pubsub skeleton (dds::InProcessBus)
- [ ] chooser: G4 manual wrap-up

### Tabs/Panes
- [x] parent pane (see 0021; Parent / Ctrl+Shift+0)
- [x] TabBar: keep the Button strip + border/spacing tuning (a full gpui TabBar component can still be mined later)

### Polish
- [x] One polish pass: conflict overlay Dialog, Parent border, toolbar Buttons; deeper Dialog/Tab/Sidebar unification can continue

## Honest boundary

Full mlua + yazi-plugin + complete GuiView + cross-instance DDS + real PDF/video rasterization cannot be faked in one pass under "no vendor edits, offline, no heavy native stack". This epic delivers **runnable slices + inventories/skeletons**; the heavy items are marked "frozen pending dependency decision" in the docs.
