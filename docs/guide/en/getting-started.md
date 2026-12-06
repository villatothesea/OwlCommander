# Getting started

## Requirements

- Windows 10/11 x64
- Two downloads: the Windows installer (`OwlCommander-setup.exe`) or the
  portable archive (`OwlCommander-portable.zip`). Both run as one
  self-contained `OwlCommander.exe` — the Rust system bridge runs inside the
  app, with no separate helper process.
- Settings, session and bookmarks are stored in `%APPDATA%\OwlCommander`.
  From v0.2.02 the portable zip ships a `portable.flag`: that copy keeps
  settings, the search index and the icon cache in `Data\` beside
  `OwlCommander.exe`, and offers once to copy existing per-user data there
  (Settings → About → **Copy Data from Per-User Folders**). The copy never
  removes the originals. The installer edition keeps `%APPDATA%`.

## First launch

Run the installer, or extract the portable zip and start `OwlCommander.exe`.
The window opens maximized with a single launch transition:

![Main window](../images/main-en.png)

- **Title bar** — workspace tabs, the Appearance popover (light/dark,
  corner style), Settings, and the native Windows caption buttons.
- **Toolbar** — navigation, file actions, view modes, Remote / SFTP,
  layout and search buttons, and the command palette (`Ctrl+K`).
- **Quick Access sidebar** — one scroll of collapsible blocks: Pinned,
  Locations, Drives (with usage bars), Remote, and your own file and app
  groups. Toggle it with `Ctrl+B`.
- **Panes** — one or more file panes; each has a path bar with breadcrumbs,
  a view menu, and the file list. Any pane can switch to the
  [Task Manager or Disk Scanner](system-tools.md).
- **Status bar** — selection and folder size, live CPU / RAM / disk /
  network readings, the background task button, and dock toggles.

## Interface language

The UI ships in English, 简体中文, 繁體中文, Deutsch, Français, 日本語 and
한국어:

1. Open **Settings** (title-bar Settings button, or `Ctrl+K` →
   "Open OwlCommander Settings").
2. Go to **Appearance → Corners & Language** and pick a **Language**.
3. The interface switches immediately and the choice persists across
   restarts.

## Basic navigation

- Click a folder to enter it; double-click a file to open it.
- Use the breadcrumbs, `Backspace` or `Alt+↑` to go up.
- `Alt+←` / `Alt+→` (or the toolbar arrows) walk your history.
- `Ctrl+L` edits the path bar so you can type or paste a location.
