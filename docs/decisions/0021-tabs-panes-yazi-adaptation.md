# 0021: Tabs / Panes and the Yazi foundation adaptation

Date: 2026-09-18
**Status: superseded by [0023](0023-tab-pane-grid.md) (2026-09-19)**

## Original conclusion (incomplete — no longer the single source of truth)

1. Tab = Yazi tab
2. Pane ≠ IDE split; only `mgr.ratio` = parent / current / preview
3. Multi-directory work relies on switching tabs + yank/paste

## Why it was incomplete (Villa feedback)

A GUI file manager that cannot show several browsable directories (multiple cwds) side by side in one tab makes cross-folder copy/compare painful.
Equating "Pane" with Yazi's three-ratio columns underestimated the product's need for a **multi-pane layout**.

## Migration

- Layout and Tab/Pane ownership → governed by **0023**.
- Yazi alignment stays at the "operation semantics" layer; window layout no longer has to mirror the terminal one-to-one.
- Parent / Preview remain **optional columns or a sidebar mode**, no longer the only layout.
