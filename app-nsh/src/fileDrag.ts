// File drag-drop, external drops and marquee selection (ADR 0076): pure
// helpers shared by state.ts, FilePane.tsx and the tests. No signals, no I/O.

/** A rectangle in page (window) or content coordinates. */
export type Rect = { x: number; y: number; w: number; h: number };

/** Movement (points) before a press on a row becomes a drag, or a press on blank space a band. */
export const FILE_DRAG_THRESHOLD_PX = 6;
/** Distance from a list's top/bottom edge where a band auto-scrolls. */
export const MARQUEE_EDGE_PX = 28;
/** Fastest auto-scroll step per move event. */
export const MARQUEE_MAX_STEP_PX = 18;

/** Grid view card geometry (FilePane "grid" mode). */
export const GRID_CARD_W = 136;
export const GRID_CARD_H = 122;
export const GRID_GAP = 10;
export const GRID_PAD = 12;

export type CrossPaneDragMode = "auto" | "copy" | "move";

/** `file:` URL (as `onFileDrop` / `PasteEvent.uris` deliver them) → local Windows path. */
export function fileUrlToPath(uri: string): string | null {
  if (typeof uri !== "string") return null;
  const raw = uri.trim();
  if (!/^file:/i.test(raw)) return null;
  let rest = raw.replace(/^file:/i, "");
  let host = "";
  if (rest.startsWith("//")) {
    rest = rest.slice(2);
    const slash = rest.indexOf("/");
    host = slash < 0 ? rest : rest.slice(0, slash);
    rest = slash < 0 ? "" : rest.slice(slash);
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (host && host.toLowerCase() !== "localhost") {
    // UNC: file://server/share/x → \\server\share\x
    return `\\\\${host}${decoded.replace(/\//g, "\\")}`;
  }
  // file:///C:/x → C:\x
  const m = /^\/?([A-Za-z]):(\/.*)?$/.exec(decoded);
  if (m) {
    const tail = (m[2] ?? "/").replace(/\//g, "\\");
    return `${m[1].toUpperCase()}:${tail}`;
  }
  // POSIX-style path (non-Windows hosts): keep as is.
  return decoded || null;
}

/** Normalised rectangle between two points. */
export function rectFromPoints(x0: number, y0: number, x1: number, y1: number): Rect {
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

export function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Indices of fixed-height rows (content coordinates, row 0 at y=0) a band covers. */
export function rowsInBand(band: Rect, rowH: number, count: number): number[] {
  if (rowH <= 0 || count <= 0 || band.h < 0) return [];
  const first = Math.max(0, Math.floor(band.y / rowH));
  const last = Math.min(count - 1, Math.floor((band.y + Math.max(band.h, 0.001) - 0.001) / rowH));
  const out: number[] = [];
  for (let i = first; i <= last; i++) out.push(i);
  return out;
}

/** Columns of the grid view for a content width. */
export function gridColumns(width: number): number {
  return Math.max(1, Math.floor((width - 2 * GRID_PAD + GRID_GAP) / (GRID_CARD_W + GRID_GAP)));
}

/** Content rectangle of grid card `i`. */
export function gridCellRect(i: number, cols: number): Rect {
  const col = i % cols;
  const row = Math.floor(i / cols);
  return {
    x: GRID_PAD + col * (GRID_CARD_W + GRID_GAP),
    y: GRID_PAD + row * (GRID_CARD_H + GRID_GAP),
    w: GRID_CARD_W,
    h: GRID_CARD_H,
  };
}

/** Indices of grid cards a band (content coordinates) touches. */
export function gridCellsInBand(band: Rect, width: number, count: number): number[] {
  const cols = gridColumns(width);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    if (intersects(band, gridCellRect(i, cols))) out.push(i);
  }
  return out;
}

/** Item index at a content point: details rows, or grid cards (gaps hit nothing). */
export function itemIndexAt(
  mode: "details" | "grid" | "tree",
  x: number,
  y: number,
  geo: { rowH: number; width: number; count: number },
): number | null {
  if (y < 0 || x < 0) return null;
  if (mode === "details") {
    const i = Math.floor(y / geo.rowH);
    return i >= 0 && i < geo.count ? i : null;
  }
  if (mode === "grid") {
    const cols = gridColumns(geo.width);
    const col = Math.floor((x - GRID_PAD) / (GRID_CARD_W + GRID_GAP));
    const row = Math.floor((y - GRID_PAD) / (GRID_CARD_H + GRID_GAP));
    if (col < 0 || col >= cols || row < 0) return null;
    const i = row * cols + col;
    if (i >= geo.count) return null;
    return pointInRect(x, y, gridCellRect(i, cols)) ? i : null;
  }
  return null;
}

/**
 * Selection after a band: a plain band selects exactly what it covers; with
 * Ctrl the covered items toggle against the selection the band started from.
 */
export function applyMarquee(
  base: readonly string[],
  covered: readonly string[],
  additive: boolean,
): string[] {
  if (!additive) return [...covered];
  const cov = new Set(covered);
  const kept = base.filter((n) => !cov.has(n));
  const added = covered.filter((n) => !base.includes(n));
  return [...kept, ...added];
}

/**
 * Scrollable content height of a pane's file view: details rows plus the
 * blank strip kept below the last row, or the grid's card rows with padding.
 * Tree mode scrolls its own (variable) rows, so it reports null.
 */
export function paneContentHeight(
  mode: "details" | "grid" | "tree",
  geo: { rowH: number; width: number; count: number; footer: number },
): number | null {
  const count = Math.max(0, geo.count);
  if (mode === "details") return count * geo.rowH + geo.footer;
  if (mode === "grid") {
    const rows = Math.ceil(count / gridColumns(geo.width));
    return rows === 0 ? 0 : 2 * GRID_PAD + rows * GRID_CARD_H + (rows - 1) * GRID_GAP;
  }
  return null;
}

/**
 * The scroll offset a list may rest at once its content or viewport changed:
 * never past the end, so a grown viewport (window restored or maximized, a
 * dock closed) or a shorter listing cannot leave the last rows stranded at the
 * top over blank space. Offsets within `slack` of the end are left alone.
 */
export function clampScrollOffset(
  offset: number,
  contentH: number,
  viewportH: number,
  slack = 0,
): number {
  if (!Number.isFinite(offset) || offset <= 0) return 0;
  if (!Number.isFinite(contentH) || !Number.isFinite(viewportH) || viewportH <= 0) return offset;
  const max = Math.max(0, contentH - viewportH);
  // `slack` absorbs a content estimate a little shorter than the real one, so
  // an offset resting at the true end is never pulled back.
  return offset > max + Math.max(0, slack) ? max : offset;
}

/** Auto-scroll step while a band's pointer is near the list's top/bottom edge (negative = up). */
export function autoScrollStep(pointerY: number, top: number, height: number): number {
  const fromTop = pointerY - top;
  const fromBottom = top + height - pointerY;
  if (fromTop < MARQUEE_EDGE_PX) {
    const k = Math.min(1, (MARQUEE_EDGE_PX - fromTop) / MARQUEE_EDGE_PX);
    return -Math.max(2, Math.round(k * MARQUEE_MAX_STEP_PX));
  }
  if (fromBottom < MARQUEE_EDGE_PX) {
    const k = Math.min(1, (MARQUEE_EDGE_PX - fromBottom) / MARQUEE_EDGE_PX);
    return Math.max(2, Math.round(k * MARQUEE_MAX_STEP_PX));
  }
  return 0;
}

/** Volume key of a local path: `c:` or `\\server\share` (lowercase); `null` for non-local. */
export function volumeOf(path: string): string | null {
  const p = path.trim();
  const drive = /^([A-Za-z]):/.exec(p);
  if (drive) return `${drive[1].toLowerCase()}:`;
  const unc = /^\\\\([^\\]+)\\([^\\]+)/.exec(p);
  if (unc) return `\\\\${unc[1]}\\${unc[2]}`.toLowerCase();
  return null;
}

/** Providers a drag can only copy (extract) out of. */
const READ_ONLY_SCHEMES = /^(archive|trash|search):\/\//i;

/**
 * Copy or move for an in-app drag: Shift forces move, Ctrl forces copy;
 * otherwise the `crossPaneDragMode` setting, where `auto` moves within a
 * volume and copies across volumes (Explorer's rule). Read-only sources copy.
 */
export function resolveDropEffect(args: {
  sourceDir: string;
  destDir: string;
  modifiers?: { control?: boolean; shift?: boolean } | null;
  mode: CrossPaneDragMode;
  intoFolder?: boolean;
}): "copy" | "move" {
  if (READ_ONLY_SCHEMES.test(args.sourceDir)) return "copy";
  if (args.modifiers?.shift) return "move";
  if (args.modifiers?.control) return "copy";
  const a = volumeOf(args.sourceDir);
  const b = volumeOf(args.destDir);
  // Dropping onto a folder always moves (Settings: the mode only affects drops
  // on a pane's blank area), as long as the items stay with the same provider:
  // local → local on any drive, or within one remote server. Local ↔ remote
  // folder drops follow the setting, so a plain drag never deletes local files
  // after an upload.
  if (args.intoFolder && ((a && b) || (!a && !b && sameRemoteRoot(args.sourceDir, args.destDir)))) {
    return "move";
  }
  const mode = args.mode;
  if (mode === "copy" || mode === "move") return mode;
  if (a && b && a === b) return "move";
  if (!a && !b && sameRemoteRoot(args.sourceDir, args.destDir)) return "move";
  return "copy";
}

function sameRemoteRoot(a: string, b: string): boolean {
  const root = (s: string) => /^([a-z]+:\/\/[^/]+)/i.exec(s)?.[1]?.toLowerCase() ?? null;
  const ra = root(a);
  return ra !== null && ra === root(b);
}

function normDir(p: string): string {
  return p.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
}

function parentOf(p: string): string {
  const n = p.replace(/[\\/]+$/, "");
  const i = Math.max(n.lastIndexOf("\\"), n.lastIndexOf("/"));
  return i <= 0 ? n : n.slice(0, i);
}

/**
 * Why a drop must be refused before any intent is built, or `null` when it
 * may go ahead: a folder onto itself or into its own subtree, or a move into
 * the folder the items already live in.
 */
export function dropRefusal(sources: readonly string[], destDir: string, isMove: boolean): string | null {
  if (sources.length === 0) return "Nothing to drop";
  const dest = normDir(destDir);
  for (const s of sources) {
    const src = normDir(s);
    if (dest === src) return "Cannot drop a folder onto itself";
    if (dest.startsWith(`${src}\\`)) return "Cannot drop a folder into its own subfolder";
  }
  if (isMove && sources.every((s) => normDir(parentOf(s)) === dest)) {
    return "Items are already in this folder";
  }
  return null;
}

/** Whether a pointer at page `(x, y)` has left a window of `size`. */
export function outsideWindow(x: number, y: number, size: { width: number; height: number }): boolean {
  return x < 0 || y < 0 || x >= size.width || y >= size.height;
}

/** Where a paste takes its items from (ADR 0076 §5, decision 0057 sequence ownership). */
export type ClipboardSource = "inApp" | "system" | "virtual" | "empty";

/**
 * The in-app staging wins only while the system clipboard still holds what
 * our own Copy/Cut put there (same sequence number). A newer system clipboard
 * (Explorer, another app) wins: its paths, else its virtual files.
 */
export function chooseClipboardSource(args: {
  inAppCount: number;
  ownSequence: number | null;
  info: { sequence: number; paths: readonly string[]; hasVirtual: boolean } | null;
}): ClipboardSource {
  const { inAppCount, ownSequence, info } = args;
  if (!info) return inAppCount > 0 ? "inApp" : "empty";
  const systemNewer = inAppCount === 0 || (ownSequence !== null && info.sequence !== ownSequence);
  if (inAppCount > 0 && !systemNewer) return "inApp";
  if (info.paths.length > 0) return "system";
  if (info.hasVirtual) return "virtual";
  return inAppCount > 0 ? "inApp" : "empty";
}
