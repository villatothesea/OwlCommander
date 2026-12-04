# 0071: Disk Scanner Drive Menu in the Quick Access Drive Style

## Status

Accepted (v0.2.1 polish, no version bump). UI-only:

- `app-nsh/src/components/SystemPanes.tsx`
- `app-nsh/App.test.tsx`

There are no bridge, lock or vendor changes.

## Context

The Disk Scanner root dropdown listed drives as plain `Windows (C:) — C:\`
lines. The user asked for the same look as the Quick Access → DRIVES rows in
the left dock: icon, horizontal bar and numbers.

## Decision

The root menu (`disk-scan-root-<pane>`) is now 280 px wide and has two kinds of
row.

### Current Folder (`disk-scan-root-current-<pane>`)

The first row, 34 px high:

- an accent folder icon;
- **Current Folder** in semibold;
- the pane's folder underneath, in small mono type.

A 1 px separator follows it.

### One row per drive (`disk-scan-root-drive-<id>`)

Each drive row is 42 px high, like the sidebar rows:

| Part | Detail |
| --- | --- |
| Icon | native `ShellIcon`, with the `hdd` icon as fallback |
| Label | the drive label |
| Badge | a USB / CD / NET pill for non-fixed drives (`driveTypeBadge`) |
| Numbers | on the right, `disk-scan-root-drive-size-<id>` |
| Bar | a 3 px usage bar, `disk-scan-root-drive-bar-<id>` |

The numbers come from `driveUsageInfo`, the same calculation the sidebar
uses:

- they read **free/total GB**, exactly as Quick Access shows them, for example
  `148/512 GB`. The request said "numbers", and keeping the sidebar's text
  means one drive reads the same everywhere;
- the bar fills to the used percentage;
- the bar turns `danger` at 85 % or more, and is `faint` otherwise.

### Active target

The row for the current scan target is highlighted:

- it uses `role="menuitemradio"` with `checked`;
- it has the `sel` background;
- its label is semibold.

Which row is active:

- **After a menu choice:** the row the user picked, while that root is the
  one scanned.
- **First automatic scan:** if the scan root is the pane's folder, Current
  Folder is active. Otherwise the active row is a drive whose path matches
  exactly, or whose letter matches a drive-root scan.

Mock drive paths can equal the pane folder. For example, mock D: is
`D:\Projects\OwlCommander`. Matching paths alone was therefore ambiguous.

`accessibilityDescription` carries `free/total GB · used%`.

### Theme

All colours are tokens, so Dark and Light both work. Corner radii go through
`uiRadius`, so Square is 0 and Rounded scales with the ADR 0070 stepper.

## Verification

`nsh test app-nsh` → `Disk Scanner drive menu uses the Quick Access drive
rows …` (41/41 pass). It covers:

- `driveUsageInfo`: 148/512 GB at 71 %; hot at 92 %; a zero total does not
  crash;
- `driveTypeBadge`;
- each row is 42 px high and sits below Current Folder;
- each row's numbers match the sidebar text;
- each row has a 3 px bar;
- the USB badge is shown;
- Current Folder is checked at first;
- choosing C: checks only C:;
- choosing D:, whose path is the pane folder, checks D: and not Current Folder;
- choosing Current Folder again moves the check back.

`nsh check app-nsh` and `git diff --check` are clean. This was not inspected
by hand in the running Windows app.
