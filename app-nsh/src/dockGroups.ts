// Quick Access free groups (roadmap v0.2.02 item 3, ADR 0075 §6): pure helpers
// shared by state.ts, LeftDock.tsx and the tests. No signals, no I/O.
import type { IconName } from "./icons";
import type { DriveItem, PinnedFileGroup, PinnedFileItem, PlaceItem } from "./fsTypes";

/** The free group that replaced the fixed PINNED block (folders pinned from menus land here). */
export const PINNED_GROUP_ID = "fg-pinned";
export const PINNED_GROUP_BLOCK = `file:${PINNED_GROUP_ID}`;

export type DockItemSort = "alpha" | "manual";

/** Icons a group header may use: the bundled Solar glyphs minus window chrome and arrows. */
export const DOCK_GROUP_ICON_CHOICES: readonly IconName[] = [
  "pin",
  "folder",
  "folderFill",
  "fileText",
  "image",
  "music",
  "zip",
  "download",
  "terminal",
  "monitor",
  "home",
  "hdd",
  "server",
  "remote",
  "palette",
  "settings",
  "sliders",
  "scan",
  "search",
  "checksum",
  "compare",
  "sync",
  "bulk",
  "editFile",
  "splitFile",
  "symlink",
  "keymap",
  "sun",
  "eye",
  "info",
  "help",
  "alert",
  "grid",
  "list",
  "layout",
  "folderTree",
  "open",
  "quickLook",
  "recycleBin",
  "extract",
  "newFolder",
  "newFile",
  "copyPath",
  "undo",
];

/**
 * Case-insensitive, numeric-aware ("file2" < "file10") comparison. Written out
 * by hand because the embedded engine's `localeCompare` compares code points.
 */
export function naturalCompare(a: string, b: string): number {
  const re = /(\d+)|(\D+)/g;
  const ta = a.toLowerCase().match(re) ?? [];
  const tb = b.toLowerCase().match(re) ?? [];
  const n = Math.min(ta.length, tb.length);
  for (let i = 0; i < n; i++) {
    const x = ta[i];
    const y = tb[i];
    if (x === y) continue;
    const dx = /^\d/.test(x);
    const dy = /^\d/.test(y);
    if (dx && dy) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d < 0 ? -1 : 1;
      if (x.length !== y.length) return x.length - y.length;
      continue;
    }
    return x < y ? -1 : 1;
  }
  if (ta.length !== tb.length) return ta.length - tb.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

const collator = naturalCompare;

/** Items in display order: alphabetical ascending (default) or the user's manual order. */
export function sortDockItems<T extends { label: string }>(
  items: readonly T[],
  sort: DockItemSort | undefined,
): T[] {
  if (sort === "manual") return [...items];
  return [...items].sort((a, b) => collator(a.label, b.label));
}

/**
 * Move item `id` to insertion slot `slot` of the *displayed* list (counted with
 * the item still in place, like `moveDockBlock`). Returns the new manual order.
 */
export function moveDockItem<T extends { id: string }>(
  displayed: readonly T[],
  id: string,
  slot: number,
): T[] {
  const from = displayed.findIndex((x) => x.id === id);
  if (from < 0) return [...displayed];
  const clamped = Math.max(0, Math.min(displayed.length, Math.round(slot)));
  const moving = displayed[from];
  const next = displayed.filter((x) => x.id !== id);
  next.splice(clamped > from ? clamped - 1 : clamped, 0, moving);
  return next;
}

/** Full path an item opens: an explicit `path`, else `dirPath\label`. */
export function dockItemPath(item: Pick<PinnedFileItem, "dirPath" | "label" | "path">): string {
  if (item.path) return item.path;
  const dir = item.dirPath;
  if (!dir) return item.label;
  const sep = dir.includes("/") && !dir.includes("\\") ? "/" : "\\";
  return dir.endsWith("\\") || dir.endsWith("/") ? `${dir}${item.label}` : `${dir}${sep}${item.label}`;
}

/**
 * Fold the legacy PINNED folders into the "Pinned" free group (created at the
 * top when missing). Idempotent: paths already present (case-insensitive) are
 * skipped, so re-running a hydrate never duplicates rows.
 */
export function migrateLegacyPinnedPlaces(
  places: readonly PlaceItem[] | null | undefined,
  groups: readonly PinnedFileGroup[],
): PinnedFileGroup[] {
  const list = (places ?? []).filter((p) => p && typeof p.path === "string" && p.path.trim());
  const existing = groups.find((g) => g.id === PINNED_GROUP_ID);
  if (list.length === 0) return [...groups];
  const base: PinnedFileGroup = existing ?? {
    id: PINNED_GROUP_ID,
    label: "Pinned",
    icon: "pin",
    items: [],
  };
  const have = new Set(base.items.map((it) => dockItemPath(it).toLowerCase()));
  const added: PinnedFileItem[] = [];
  for (const p of list) {
    const key = p.path.toLowerCase();
    if (have.has(key)) continue;
    have.add(key);
    added.push({
      id: p.id || `pin-${added.length}`,
      label: p.label || p.path,
      dirPath: p.path,
      path: p.path,
      kind: "folder",
      extCategory: "folder",
      tag: "DIR",
      sizeLabel: "",
    });
  }
  const merged: PinnedFileGroup = { ...base, items: [...base.items, ...added] };
  return existing
    ? groups.map((g) => (g.id === PINNED_GROUP_ID ? merged : g))
    : [merged, ...groups];
}

/** Legacy block ids → current ones (the fixed PINNED block became a free group). */
export function mapLegacyDockBlockId(id: string): string {
  return id === "pinned" ? PINNED_GROUP_BLOCK : id;
}

// --- Removable media (roadmap v0.2.02 item 4) ------------------------------

/** Removable media goes to its own block: removable/optical drives and USB/SD-bus disks. */
export function isRemovableDrive(d: Pick<DriveItem, "driveType" | "removable" | "media">): boolean {
  if (d.removable === true) return true;
  if (d.driveType === "removable" || d.driveType === "cdrom") return true;
  return d.media === "usb" || d.media === "sd";
}

/** Compact media pill for the removable block: USB / HDD / SSD / SD / CD. */
export function driveMediaPill(
  d: Pick<DriveItem, "driveType" | "media">,
): "USB" | "HDD" | "SSD" | "SD" | "CD" {
  switch (d.media) {
    case "hdd":
      return "HDD";
    case "ssd":
      return "SSD";
    case "sd":
      return "SD";
    case "cd":
      return "CD";
    case "usb":
      return "USB";
    default:
      return d.driveType === "cdrom" ? "CD" : "USB";
  }
}

/** Compact pixel width matching `text` so inline inputs fit snugly instead of stretching tabs/blocks. */
export function compactInlineInputWidth(
  text: string,
  fontSize = 12,
  minW = 28,
  maxW = 168,
): number {
  let px = 14;
  for (let i = 0; i < text.length; i++) {
    px += text.charCodeAt(i) > 0x7f ? fontSize * 1.02 : fontSize * 0.62;
  }
  return Math.max(minW, Math.min(maxW, Math.ceil(px)));
}
