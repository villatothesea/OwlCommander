# Settings

Open **Settings** from the title-bar Settings button or the palette
(`Ctrl+K` → **Open OwlCommander Settings**). The left rail has Appearance,
Behavior, Menus, Keybindings, Advanced, and About pages, and a search box
that filters them.

## Appearance

- **Base surface themes** — the theme families, plus a live **Token
  Editor** and theme JSON **Import / Export**.
- **Color mode** — Light, Dark, or Follow Windows. The native caption
  buttons follow the app's theme.
- **Surface tone** and accent color.
- **Corners & Language**:
  - **Corner style** — Square or Rounded. Both share one title-bar and
    toolbar colour scheme; only corner radius and card shadows differ.
  - In Rounded mode, the `− N px +` stepper beside it sets the corner
    radius from 5 to 12 px and applies live to every tab, pane, card and
    dock. In Square mode it is disabled and shows 0 px; your radius returns
    when you switch back to Rounded.
  - **Language** — English, 简体中文, 繁體中文, Deutsch, Français, 日本語,
    한국어; applied live and persisted.
- **Fonts & Size** — interface size, CJK / Latin / monospace fonts, list
  density.
- **Icons** — stroke weight, line ends, folder icons, file-type badge.
- **Visuals & Owl companion** — file icons, row stripes, grid lines, and the
  owl.

The title-bar **Appearance** popover offers the same corner-style toggle and
radius stepper without opening Settings.

## Behavior

- **Mouse** — single-click behaviour, drag between panes, middle-click a
  folder, tooltip delay.
- **Safety** — what the `Delete` key does, confirmations, task-finished
  toasts, pinned preview.
- **Startup** — launch privileges, restore last session.

## Menus

Choose the Windows native shell menu or OwlCommander's own context menu, and
edit which items appear and in what order.

## Keybindings

A searchable list of actions and their keys — see
[Keyboard shortcuts](shortcuts.md).

## Advanced

- **yazi.toml · [mgr]** — show hidden files, directories first, sort by,
  reverse order, line mode; **Reload configuration** re-reads `yazi.toml`,
  `keymap.toml` and settings.
- **Tools & performance defaults** — default pack format, checksum
  algorithm, split chunk size, background worker count, preview byte limit.

## About

Version, runtime and bridge status, diagnostics (with **Copy Diagnostics**),
and the open-source components list.
