# System tools

Any pane can show a **Task Manager** or a **Disk Scanner** instead of files.
Switch with the pane's mode button in its path bar (**Files**, **Task
Manager**, **Disk Scanner**), the segmented switcher at the top of a system
pane, or the command palette (`Ctrl+K` → **Pane: Task Manager** /
**Pane: Disk Scanner** / **Pane: Files**). Switching never changes the
pane's folder, so **Files** brings you straight back.

## Task Manager

- **Tree** shows parent/child processes with subtree totals (Tree CPU %,
  Tree Working Set, Tree Threads); **List** shows a flat list. **Expand
  All** / **Collapse All** fold every tree at once.
- Columns include CPU %, Working Set, Private Bytes and Threads; each row
  has the program's real icon.
- **Filter processes** narrows the list by name; **Refresh** reloads it.
- Select a process to see it in the **Inspector** in the preview dock,
  including its child processes.
- **End Task** and **End Process Tree** ask for confirmation first; critical
  system processes are protected. **Reveal Exe Location** opens the
  program's folder in this pane, and **Copy Path** copies the executable
  path.

## Disk Scanner

- Pick what to scan from the root menu: **Current Folder**, or any drive —
  each drive row shows its icon, free/total space and a usage bar, plus a
  USB / CD / NET badge for non-fixed drives.
- Whole NTFS drives are read straight from the `$MFT` (**NTFS $MFT**), which
  finishes in seconds. Reading the `$MFT` needs administrator rights, so a
  drive-root scan shows one UAC prompt; if you decline, the scan falls back
  to a **Directory walk** and does not prompt again this session. The
  **Elevate ($MFT)** button stays available.
- Views: **Tree** (folders sorted by size), **Treemap**, or **Split**
  (both side by side). Treemap tiles are heat-coloured from green (small)
  to red (large).
- Click a folder tile to zoom into it; **Up** (`↑`) zooms back out one
  folder per click, keeping the map on screen while the parent loads.
- **Size** shows logical file size; **Allocated** shows the space actually
  used on disk.
- **Recycle** moves the selected item to the Recycle Bin; **Delete**
  removes it permanently. Both ask for confirmation in the toolbar.
- A live stopwatch runs during a scan, and a timing chip afterwards breaks
  the scan into stages (UAC, open, read, decode, tree, reply, UI).
  **Rescan** scans the folder again; **Stop scanning** cancels.

## Status bar telemetry

The status bar shows live system readings:

- **CPU** — total CPU usage in %.
- **RAM** — used / total memory in GB.
- **Disk** — read ↓ and write ↑ throughput.
- **Net** — download ↓ and upload ↑ throughput.

Hover the readings for a tooltip. Disk counters can be unavailable on some
systems.
