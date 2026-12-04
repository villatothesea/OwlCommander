import { batch, computed, pixelRatio, signal } from "nsh";
import { Application } from "nsh/desktop";
import {
  backend,
  candidateIconPaths,
  dtoToFsEntry,
  type BridgePingResult,
  type ConflictItemDto,
  type DependencyStatusDto,
  type LegacyImportPayloadDto,
  type LegacyImportSummaryDto,
  type OpenWithAppDto,
  type PreviewResult,
  type RemoteBookmarkDto,
  type RemoteConnectParams,
  type TailcatPeerDto,
  type TailcatShareDto,
  type SearchHitDto,
  type DiskScanNodeDto,
  type DiskScanProgressDto,
  type DiskScanResultDto,
  type ElevationStatusDto,
  type ProcessDto,
  type SysTelemetryDto,
  type SearchIndexProgressDto,
  type SearchProgressDto,
  type SearchIndexStatusDto,
  type TaskUpdateDto,
  type UpdateApplyDto,
  type UpdateCheckDto,
  type WatchChangedEvent,
} from "./backend";
import {
  APP_GROUPS,
  buildRemoteUrl,
  isRemoteUrl,
  isTailcatAddress,
  MOCK_TAILCAT,
  mockRemoteListing,
  detectProvider,
  DRIVES,
  INITIAL_DIRS,
  INITIAL_TASKS,
  joinPath,
  leafName,
  mockDiskScan,
  mockProcesses,
  mockSearchIndexStatus,
  MOCK_TELEMETRY,
  PINNED_FILE_GROUPS,
  PINNED_PLACES,
  SYSTEM_LOCATIONS,
  upPath,
  VFS_LOCATIONS,
  type AppGroup,
  type DriveItem,
  type FsEntry,
  type PinnedFileGroup,
  type PlaceItem,
  type TaskItem,
} from "./mockFs";
import { buildProcessTree, processDescendants, processSubtree } from "./processTree";
import {
  buildMonoFont,
  buildSansFont,
  isBuiltinPalette,
  isSurfaceTone,
  isValidHexColor,
  parseColour,
  resolveTheme,
  type ColorMode,
  type PaletteId,
  type SurfaceTone,
} from "./theme";
import { lang, parseLangCode, setLang, t, tf, type LangCode } from "./lang";
import {
  applyMovePose,
  bubbleExpired,
  bubbleLife,
  buildFlightArc,
  CLICK_MOVE_POOL,
  cosineEase,
  cubicBezier,
  defaultOwlPose,
  flapDeg,
  flightDurMs,
  isOwlPoseIdle,
  moodForStreak,
  moveDurMs,
  OWL_H,
  owlPoseEqual,
  pickMove,
  type OwlBubbleData,
  type OwlFlight,
  type OwlMode,
  type OwlMood,
  type OwlPerchId,
  type OwlPerchRect,
  type OwlPoint,
  type OwlPose,
} from "./owlCompanion";

export type {
  OwlBubbleData,
  OwlFlight,
  OwlMode,
  OwlMood,
  OwlPerchId,
  OwlPerchRect,
  OwlPoint,
  OwlPose,
};

export const APP_VERSION = "0.2.01";
export const INSTALLER_TRACK = "0.6.6";

export type ViewMode = "details" | "list" | "grid" | "tree";
export type SortKey =
  | "name"
  | "ext"
  | "size"
  | "modified"
  | "created"
  | "attributes"
  | "type";
export type SortDir = "asc" | "desc";
export type PaneMode = "dual" | "single";
export type Density = "compact" | "default" | "comfy";
export type KeymapProfile = "windows" | "yazi" | "tc";
/** User-created LeftDock group kinds (Places sections are built in). */
export type DockGroupKind = "file" | "apps";
export type BottomDockTab = "tasks" | "search" | "log";
export type SettingsPage =
  | "appearance"
  | "behavior"
  | "menus"
  | "keybindings"
  | "advanced"
  | "about";

export type PaneSplitDir = "h" | "v";
export type PaneSplitSide = "left" | "right" | "up" | "down";

export type PaneLayoutNode =
  | { kind: "leaf"; paneId: string }
  | {
      kind: "split";
      id: string;
      dir: PaneSplitDir;
      first: PaneLayoutNode;
      second: PaneLayoutNode;
      ratio: number;
    };

export const MAX_PANES = 6;
export const DEFAULT_SIDEBAR_W = 232;
export const DEFAULT_PREVIEW_W = 300;
export const DEFAULT_BOTTOM_H = 168;
export const DEFAULT_COL_TYPE_W = 74;
export const DEFAULT_COL_SIZE_W = 104;
export const DEFAULT_COL_MOD_W = 152;
export const DEFAULT_COL_EXT_W = 58;
export const DEFAULT_COL_CREATED_W = 152;
export const DEFAULT_COL_ATTRS_W = 64;
export const MIN_COL_DATE_W = 132;

export function minColumnWidth(
  col: "type" | "size" | "modified" | "ext" | "created" | "attributes",
): number {
  return col === "modified" || col === "created" ? MIN_COL_DATE_W : 48;
}

/** Sampled 2-row hue palette matching `vendor/gpui-component/examples/dock/src/tab_color_palette.rs`. */
export const TAB_COLOR_ROWS: { name: string; color: string }[][] = [
  [
    { name: "Indigo", color: "#5a4fab" },
    { name: "Cobalt", color: "#4f63ab" },
    { name: "Ocean", color: "#4f82ab" },
    { name: "Cyan", color: "#4fa0ab" },
    { name: "Teal", color: "#4fab97" },
    { name: "Emerald", color: "#4fab78" },
    { name: "Forest", color: "#4fab5a" },
    { name: "Olive", color: "#72ab4f" },
    { name: "Chartreuse", color: "#a0ab4f" },
    { name: "Amber", color: "#ab974f" },
    { name: "Copper", color: "#ab784f" },
    { name: "Crimson", color: "#ab5a4f" },
  ],
  [
    { name: "Rose", color: "#ab4f63" },
    { name: "Plum", color: "#ab4f82" },
    { name: "Orchid", color: "#974fab" },
    { name: "Violet", color: "#784fab" },
    { name: "Sky", color: "#769cbc" },
    { name: "Mint", color: "#76bc96" },
    { name: "Lime", color: "#a9d63f" },
    { name: "Gold", color: "#bcad76" },
    { name: "Coral", color: "#bc7e76" },
    { name: "Magenta", color: "#c23a74" },
    { name: "Slate", color: "#708984" },
    { name: "Stone", color: "#8c826b" },
  ],
];

export const TAB_COLOR_SWATCHES: { name: string; color: string }[] =
  TAB_COLOR_ROWS.flat();

export interface WorkspaceTab {
  id: string;
  title: string;
  pinned?: boolean;
  leftPath: string;
  rightPath: string;
  paneMode: PaneMode;
  accent?: string;
  panes?: { id: string; path: string }[];
  layout?: PaneLayoutNode;
  activePane?: string;
}

export interface PaneState {
  id: string;
  path: string;
  history: string[];
  historyIndex: number;
  selectedNames: string[];
  anchorName: string | null;
  viewMode: ViewMode;
  sortKey: SortKey;
  sortDir: SortDir;
  filter: string;
  filterOpen: boolean;
  filterSmartCase: boolean;
  filterRegex: boolean;
  findOpen: boolean;
  findQuery: string;
  findIndex: number;
  editingAddress: boolean;
  colTypeW: number;
  colSizeW: number;
  colModW: number;
  colExtW: number;
  colCreatedW: number;
  colAttrsW: number;
  showColType: boolean;
  showColSize: boolean;
  showColMod: boolean;
  showColExt: boolean;
  showColCreated: boolean;
  showColAttrs: boolean;
}

export interface ToastNotice {
  id: string;
  title: string;
  detail?: string;
  tone: "info" | "ok" | "warn" | "danger";
}

export interface NewItemModalState {
  kind: "folder" | "file";
  initialValue: string;
}

export interface InlineRenameState {
  paneId: string;
  dirPath: string;
  name: string;
  fullPath: string;
  isFolder: boolean;
  draft: string;
}

/**
 * Returns the end selection offset for in-place rename:
 * - Folders select the entire name.
 * - Files select only the stem before the final dot (`report.xlsx` -> `6`),
 *   except dotfiles (`.gitignore`) and extensionless files which select all.
 */
export function renameSelectionEnd(name: string, isFolder: boolean): number {
  if (isFolder) return name.length;
  const lastDot = name.lastIndexOf(".");
  return lastDot > 0 ? lastDot : name.length;
}

export type PaneClickMode = "select" | "open";
export type CrossPaneDragMode = "copy" | "move";
export type MiddleClickFolderMode = "new_tab" | "other_pane";
export type LaunchPrivilegesMode = "standard" | "administrator";
export type IconStrokeWeight = "thin" | "regular" | "bold";
export type IconLineCap = "round" | "square";
export type FolderIconStyle = "filled" | "duotone" | "outline";
export type FileBadgeStyle = "band" | "dot";
export type YaziSortBy =
  | "alphabetical"
  | "natural"
  | "mtime"
  | "btime"
  | "size"
  | "extension";
export type YaziLinemode = "size" | "mtime" | "none";

export interface ContextMenuSchemeItem {
  id: string;
  kind: "verb" | "separator";
  label: string;
  category: string;
  scope: "all" | "files" | "folders" | "background";
  enabled: boolean;
  shortcut?: string;
}

export const DEFAULT_CONTEXT_MENU_ITEMS: ContextMenuSchemeItem[] = [
  { id: "open", kind: "verb", label: "Open / Preview", category: "Open", scope: "all", enabled: true, shortcut: "Enter" },
  { id: "open-other-pane", kind: "verb", label: "Open in Other Pane", category: "Open", scope: "all", enabled: true },
  { id: "open-new-tab", kind: "verb", label: "Open in New Tab", category: "Navigation", scope: "folders", enabled: true },
  { id: "split-right", kind: "verb", label: "Split Right with Path", category: "Navigation", scope: "all", enabled: true },
  { id: "quick-look", kind: "verb", label: "Quick Look", category: "Open", scope: "all", enabled: true, shortcut: "Space" },
  { id: "edit-file", kind: "verb", label: "Edit File", category: "Edit", scope: "files", enabled: true },
  { id: "open-with", kind: "verb", label: "Open With...", category: "Open", scope: "files", enabled: true },
  { id: "reveal", kind: "verb", label: "Reveal in Explorer", category: "Navigation", scope: "all", enabled: true },
  { id: "properties", kind: "verb", label: "Properties", category: "Tools", scope: "all", enabled: true },
  { id: "sep-1", kind: "separator", label: "Separator", category: "Separator", scope: "all", enabled: true },
  { id: "copy-path", kind: "verb", label: "Copy Path", category: "Clipboard", scope: "all", enabled: true },
  { id: "copy-name", kind: "verb", label: "Copy Name", category: "Clipboard", scope: "all", enabled: true },
  { id: "pin-places", kind: "verb", label: "Pin to Quick Access", category: "Navigation", scope: "folders", enabled: true },
  { id: "send-file-dock", kind: "verb", label: "Add to Quick Access Files", category: "Navigation", scope: "files", enabled: true },
  { id: "send-apps-dock", kind: "verb", label: "Add to Quick Access Apps", category: "Navigation", scope: "files", enabled: true },
  { id: "copy", kind: "verb", label: "Copy", category: "Clipboard", scope: "all", enabled: true, shortcut: "Ctrl+C" },
  { id: "cut", kind: "verb", label: "Cut", category: "Clipboard", scope: "all", enabled: true, shortcut: "Ctrl+X" },
  { id: "paste", kind: "verb", label: "Paste", category: "Clipboard", scope: "all", enabled: true, shortcut: "Ctrl+V" },
  { id: "rename", kind: "verb", label: "Rename", category: "Edit", scope: "all", enabled: true, shortcut: "F2" },
  { id: "new-folder", kind: "verb", label: "New Folder", category: "Edit", scope: "all", enabled: true },
  { id: "sep-2", kind: "separator", label: "Separator", category: "Separator", scope: "all", enabled: true },
  { id: "pack-files", kind: "verb", label: "Compress to ZIP...", category: "Archive", scope: "all", enabled: true },
  { id: "extract-here", kind: "verb", label: "Extract Here / Extract To...", category: "Archive", scope: "files", enabled: true },
  { id: "checksums", kind: "verb", label: "Create Checksums...", category: "Tools", scope: "all", enabled: true },
  { id: "open-powershell", kind: "verb", label: "Open PowerShell Here", category: "Tools", scope: "all", enabled: true },
  { id: "open-terminal", kind: "verb", label: "Open in Terminal", category: "Tools", scope: "all", enabled: true },
  { id: "refresh", kind: "verb", label: "Refresh", category: "Navigation", scope: "all", enabled: true, shortcut: "F5" },
  { id: "open-system-menu", kind: "verb", label: "Open System Menu...", category: "Tools", scope: "all", enabled: true },
  { id: "sep-3", kind: "separator", label: "Separator", category: "Separator", scope: "all", enabled: true },
  { id: "delete", kind: "verb", label: "Move to Recycle Bin", category: "Danger", scope: "all", enabled: true, shortcut: "Del" },
  { id: "permanent-delete", kind: "verb", label: "Delete Permanently...", category: "Danger", scope: "all", enabled: true, shortcut: "Shift+Del" },
  { id: "bg-splits", kind: "verb", label: "Pane Split Verbs", category: "Navigation", scope: "background", enabled: true },
];

const RENAMED_MENU_VERBS = new Set(["pin-places", "send-file-dock", "send-apps-dock"]);

export function ensureContextMenuCatalog(
  loaded: ContextMenuSchemeItem[],
): ContextMenuSchemeItem[] {
  const existingIds = new Set(loaded.map((it) => it.id));
  // Built-in verbs renamed by ADR 0065 (unified LeftDock) take the current
  // label; order, enabled state and shortcuts stay the user's.
  const merged = loaded.map((it) => {
    if (!RENAMED_MENU_VERBS.has(it.id)) return it;
    const def = DEFAULT_CONTEXT_MENU_ITEMS.find((d) => d.id === it.id);
    return def ? { ...it, label: def.label } : it;
  });
  for (const def of DEFAULT_CONTEXT_MENU_ITEMS) {
    if (!existingIds.has(def.id)) {
      merged.push({ ...def });
    }
  }
  const hasEnabledVerb = merged.some((it) => it.kind === "verb" && it.enabled);
  if (!hasEnabledVerb) {
    return DEFAULT_CONTEXT_MENU_ITEMS.map((it) => ({ ...it }));
  }
  return merged;
}

export interface ActiveDialogConfirmClose {
  kind: "confirmCloseBusyTab";
  tabId: string;
  tabTitle: string;
  runningCount: number;
}

export type ActiveDialog =
  | { kind: "bulkCreate" }
  | { kind: "selectGroup"; mode: "select" | "unselect" }
  | { kind: "remoteSftp" }
  | { kind: "shellCommand" }
  | { kind: "bulkRename" }
  | { kind: "packFiles" }
  | { kind: "extractArchive" }
  | { kind: "syncDirs" }
  | { kind: "compareContents" }
  | { kind: "checksums"; mode: "create" | "verify" }
  | { kind: "splitFile" }
  | { kind: "fileEditor"; editable: boolean }
  | { kind: "emptyRecycleConfirm" }
  | {
      kind: "permanentDeleteConfirm";
      sources: string[];
      names: string[];
      reason: string;
      isTrashPurge?: boolean;
      binPaths?: string[];
      isRecycleAsk?: boolean;
    }
  | {
      kind: "conflict";
      isMove: boolean;
      sources: string[];
      destDir: string;
      conflicts: ConflictItemDto[];
    }
  | { kind: "openWith"; path: string; name: string }
  | { kind: "duplicateFinder" }
  | { kind: "newDockGroup"; groupKind: DockGroupKind }
  | ActiveDialogConfirmClose;

export interface TabDragSlot {
  id: string;
  left: number;
  width: number;
}

export interface ActiveWorkspaceTabDrag {
  kind: "workspaceTab";
  source: "mouse" | "pan";
  tabId: string;
  fromIndex: number;
  targetIndex: number;
  startX: number;
  currentX: number;
  dx: number;
  dragging: boolean;
  startLeft: number;
  tabWidth: number;
  stripWidth: number;
  slots: TabDragSlot[];
}

export type ActiveDrag =
  | { kind: "sidebar"; startX: number; startSize: number }
  | { kind: "preview"; startX: number; startSize: number }
  | { kind: "bottom"; startY: number; startSize: number }
  | {
      kind: "split";
      splitId: string;
      dir: PaneSplitDir;
      startPos: number;
      startRatio: number;
      containerSize: number;
    }
  | {
      kind: "col";
      paneId: string;
      col: "type" | "size" | "modified" | "ext" | "created" | "attributes";
      invertDelta: boolean;
      startX: number;
      startW: number;
    }
  | ActiveWorkspaceTabDrag;

function makePaneState(
  id: string,
  path: string,
  initialSelected?: string,
): PaneState {
  const first = initialSelected ?? INITIAL_DIRS[path]?.[0]?.name ?? null;
  return {
    id,
    path,
    history: [path],
    historyIndex: 0,
    selectedNames: first ? [first] : [],
    anchorName: first,
    viewMode: "details",
    sortKey: "name",
    sortDir: "asc",
    filter: "",
    filterOpen: false,
    filterSmartCase: true,
    filterRegex: false,
    findOpen: false,
    findQuery: "",
    findIndex: 0,
    editingAddress: false,
    colTypeW: DEFAULT_COL_TYPE_W,
    colSizeW: DEFAULT_COL_SIZE_W,
    colModW: DEFAULT_COL_MOD_W,
    colExtW: DEFAULT_COL_EXT_W,
    colCreatedW: DEFAULT_COL_CREATED_W,
    colAttrsW: DEFAULT_COL_ATTRS_W,
    showColType: true,
    showColSize: true,
    showColMod: true,
    showColExt: false,
    showColCreated: false,
    showColAttrs: false,
  };
}

// --- Backend Connection & Live Data Signals ---
export const backendLive = signal<boolean>(false);
export const bridgeInfo = signal<BridgePingResult | null>(null);
export const dependenciesStatus = signal<DependencyStatusDto[]>([]);
export const updateInfo = signal<UpdateCheckDto | null>(null);
export const updateChecking = signal<boolean>(false);
export const updateInstalling = signal<boolean>(false);
export const updateStatusMessage = signal<string>("");
export const dependenciesLoading = signal<boolean>(false);
export type PreviewTab = "preview" | "details";
export const previewTab = signal<PreviewTab>("preview");
export const shellIconsCache = signal<Record<string, string>>({});
export const shellIconAccentsCache = signal<Record<string, string>>({});
const shellIconsPending = new Set<string>();

export function getShellIconAccent(
  path: string,
  isDir: boolean,
  size = 16,
): string | undefined {
  if (!path || isDir) return undefined;
  const cache = shellIconAccentsCache();
  const bucket = shellIconBucket(size);
  const primary = shellIconKey(path, isDir, bucket);
  if (cache[primary]) return cache[primary];
  for (const fallback of [16, 20, 24, 32, 48, 64, 128] as const) {
    if (fallback === bucket) continue;
    const hit = cache[shellIconKey(path, isDir, fallback)];
    if (hit) return hit;
  }
  return undefined;
}

export type ShellIconBucket = 16 | 20 | 24 | 32 | 48 | 64 | 128;

export function shellIconBucket(displaySize = 16): ShellIconBucket {
  let ratio = 1;
  try {
    ratio = pixelRatio() || 1;
  } catch {}
  const px = Math.round(displaySize * ratio);
  if (px <= 16) return 16;
  if (px <= 20) return 20;
  if (px <= 24) return 24;
  if (px <= 32) return 32;
  if (px <= 48) return 48;
  if (px <= 64) return 64;
  return 128;
}

export function shellIconKey(
  path: string,
  isDir: boolean,
  bucket: ShellIconBucket = 64,
): string {
  const trimmed = path.trim();
  if (trimmed.startsWith("trash://")) return `special:trash:${bucket}`;
  if (isRemoteUrl(trimmed)) {
    if (isDir) return `special:netdir:${bucket}`;
    const m = trimmed.toLowerCase().match(/(\.[a-z0-9]{1,10})$/);
    return m ? `ext:${m[1]}:${bucket}` : `ext:generic:${bucket}`;
  }
  if (trimmed.startsWith("archive://")) {
    if (isDir) return `special:zip:${bucket}`;
    const m = trimmed.toLowerCase().match(/(\.[a-z0-9]{1,10})$/);
    return m ? `ext:${m[1]}:${bucket}` : `ext:generic:${bucket}`;
  }
  const lower = trimmed.toLowerCase();
  if (isDir) return `dir:${bucket}:${lower}`;
  const m = lower.match(/\.([a-z0-9]{1,10})$/);
  const ext = m ? m[1] : "";
  if (["exe", "lnk", "ico", "cur", "url", "msi", "scr"].includes(ext)) {
    return `path:${bucket}:${lower}`;
  }
  return ext ? `ext:.${ext}:${bucket}` : `ext:generic:${bucket}`;
}

const shellIconsAttempted = new Set<string>();
const shellIconsQueued = new Map<
  string,
  { key: string; path: string; isDir: boolean; size: number }
>();
let shellIconsFlushTimer: number | undefined;

/** Items per `icon.batch` RPC: small, so the first (visible) icons land fast. */
export const SHELL_ICON_BATCH_SIZE = 24;
/** `icon.batch` RPCs in flight at once (the bridge serves each on its own thread). */
export const SHELL_ICON_MAX_IN_FLIGHT = 3;

/**
 * Split queued icon requests into `icon.batch` chunks, preserving request
 * order (rows request in on-screen order) and dropping duplicate keys (many
 * `svchost.exe` / `chrome.exe` processes share one `.exe` icon).
 */
export function planShellIconBatches<T extends { key: string }>(
  items: readonly T[],
  size = SHELL_ICON_BATCH_SIZE,
): T[][] {
  const seen = new Set<string>();
  const unique = items.filter((it) => {
    if (seen.has(it.key)) return false;
    seen.add(it.key);
    return true;
  });
  const out: T[][] = [];
  const n = Math.max(1, Math.floor(size));
  for (let i = 0; i < unique.length; i += n) out.push(unique.slice(i, i + n));
  return out;
}

type ShellIconReq = { key: string; path: string; isDir: boolean; size: number };
const shellIconBatches: ShellIconReq[][] = [];
let shellIconsInFlight = 0;

function pumpShellIconBatches(): void {
  while (shellIconsInFlight < SHELL_ICON_MAX_IN_FLIGHT && shellIconBatches.length > 0) {
    const batchReq = shellIconBatches.shift()!;
    shellIconsInFlight++;
    backend
      .getIconsBatch(batchReq)
      .then((res) => {
        if (res?.icons && Object.keys(res.icons).length > 0) {
          shellIconsCache.update((prev) => ({ ...prev, ...res.icons }));
        }
        if (res?.accents && Object.keys(res.accents).length > 0) {
          shellIconAccentsCache.update((prev) => ({ ...prev, ...res.accents }));
        }
        // Only a clean answer marks keys as attempted; a rejected RPC leaves
        // them retryable (the next render requests them again).
        for (const req of batchReq) {
          shellIconsAttempted.add(req.key);
        }
      })
      .catch(() => {})
      .finally(() => {
        for (const req of batchReq) {
          shellIconsPending.delete(req.key);
        }
        shellIconsInFlight--;
        pumpShellIconBatches();
      });
  }
}

function flushShellIconsQueue(): void {
  shellIconsFlushTimer = undefined;
  if (!backendLive() || shellIconsQueued.size === 0) {
    shellIconsQueued.clear();
    return;
  }
  const queued = Array.from(shellIconsQueued.values());
  shellIconsQueued.clear();
  for (const req of queued) {
    shellIconsPending.add(req.key);
  }
  shellIconBatches.push(...planShellIconBatches(queued));
  pumpShellIconBatches();
}

/**
 * The most common plain-folder shell icon already cached for a size bucket. Folder icons are
 * keyed per path (`dir:<bucket>:<path>`), so every newly entered folder starts uncached; while
 * its exact icon is in flight the row shows this standard Explorer folder icon instead of the
 * SVG glyph, so entering a folder no longer flashes glyph -> icon.
 */
export const genericDirIconByBucket = computed(() => {
  const counts: Record<string, Map<string, number>> = {};
  for (const [key, uri] of Object.entries(shellIconsCache())) {
    const m = key.match(/^dir:(\d+):/);
    if (!m || !uri) continue;
    const bucket = m[1];
    const byUri = counts[bucket] ?? (counts[bucket] = new Map());
    byUri.set(uri, (byUri.get(uri) ?? 0) + 1);
  }
  const out: Record<string, string> = {};
  for (const [bucket, byUri] of Object.entries(counts)) {
    let best = "";
    let bestN = 0;
    for (const [uri, n] of byUri) {
      if (n > bestN) {
        best = uri;
        bestN = n;
      }
    }
    if (best) out[bucket] = best;
  }
  return out;
});

/**
 * Synchronous icon lookup for a row: the exact cached icon, else (folders) the cached generic
 * folder icon for the same bucket, else `undefined` (caller draws its extension glyph).
 */
export function resolveShellIconUri(
  path: string,
  isDir: boolean,
  bucket: ShellIconBucket,
): string | undefined {
  const exact = shellIconsCache()[shellIconKey(path, isDir, bucket)];
  if (exact) return exact;
  if (isDir && !path.includes("://")) {
    return genericDirIconByBucket()[String(bucket)];
  }
  return undefined;
}

/** Stable per-folder row identity: rows never reuse a sibling folder's row across transitions. */
export function entryRowKey(dirPath: string, entry: FsEntry): string {
  return entryFullPath(dirPath, entry).toLowerCase();
}

export function requestShellIcons(
  items: { path: string; isDir: boolean; size?: number }[],
): void {
  if (!backendLive() || items.length === 0) return;
  const cached = shellIconsCache();
  let added = 0;
  for (const it of items) {
    if (!it.path) continue;
    const bucket = shellIconBucket(it.size ?? 18);
    const key = shellIconKey(it.path, it.isDir, bucket);
    if (
      cached[key] ||
      shellIconsPending.has(key) ||
      shellIconsAttempted.has(key) ||
      shellIconsQueued.has(key)
    ) {
      continue;
    }
    shellIconsQueued.set(key, { key, path: it.path, isDir: it.isDir, size: bucket });
    added++;
  }
  if (added === 0) return;
  if (shellIconsFlushTimer === undefined) {
    shellIconsFlushTimer = setTimeout(flushShellIconsQueue, 16);
  }
}

export async function probeDependencies(): Promise<void> {
  dependenciesLoading.set(true);
  if (!backendLive()) {
    dependenciesStatus.set([
      {
        id: "pdftoppm",
        name: "pdftoppm / mutool",
        purpose: "PDF preview",
        available: false,
        hint: "Probe offline (mock mode — connect owl-bridge on Windows)",
      },
      {
        id: "ffmpeg",
        name: "ffmpeg",
        purpose: "Video thumbnails",
        available: false,
        hint: "Probe offline (mock mode — connect owl-bridge on Windows)",
      },
      {
        id: "openssh",
        name: "OpenSSH (ssh / sftp)",
        purpose: "Remote SFTP",
        available: false,
        hint: "Probe offline (mock mode — connect owl-bridge on Windows)",
      },
    ]);
    dependenciesLoading.set(false);
    return;
  }
  try {
    const res = await backend.checkDeps();
    dependenciesStatus.set(res.items ?? []);
  } catch (err) {
    addLog(`[deps] probe failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    dependenciesLoading.set(false);
  }
}

export const drives = signal<DriveItem[]>(DRIVES);
export const systemPlaces = signal<PlaceItem[]>(SYSTEM_LOCATIONS);
export const pinnedPlaces = signal<PlaceItem[]>(PINNED_PLACES);
export const vfsLocations = signal<PlaceItem[]>(VFS_LOCATIONS);
export const pinnedFileGroups = signal<PinnedFileGroup[]>(PINNED_FILE_GROUPS);
export const appGroups = signal<AppGroup[]>(APP_GROUPS);
export const remoteBookmarks = signal<RemoteBookmarkDto[]>([
  {
    id: "rm-prod-web",
    label: "prod-web (SFTP)",
    host: "10.0.4.18",
    port: 22,
    user: "prod-web",
    remotePath: "/var/www/owl",
    keyPath: "",
  },
]);
export const subdirCache = signal<
  Record<string, { name: string; path: string }[]>
>({});
export const dirCapabilities = signal<
  Record<
    string,
    {
      deleteCapability: "recycle" | "permanent" | "unsupported";
      deleteReason?: string;
    }
  >
>({});
export const activePreview = signal<PreviewResult | null>(null);
export const activePreviewLoading = signal<boolean>(false);

export const globalSearchQuery = signal<string>("");
export const globalSearchMode = signal<"name" | "content" | "dupes">("name");
export const globalSearchRegex = signal<boolean>(false);
export const globalSearchResults = signal<SearchHitDto[]>([]);
export const globalSearchLoading = signal<boolean>(false);
export const searchPopupOpen = signal<boolean>(false);

// --- Instant search index (decision 0061) ---

/** Latest `search.index_status`; mock mode mirrors a non-elevated Fast Scan index. */
export const searchIndexStatus = signal<SearchIndexStatusDto>(mockSearchIndexStatus(INITIAL_DIRS));
/** Live `search.index_progress` while a rebuild runs. */
export const searchIndexProgress = signal<SearchIndexProgressDto | null>(null);
/** Latest `search.progress` event (the overlay shows it for its active task id). */
export const searchProgress = signal<SearchProgressDto | null>(null);

/** Shorten a path in the middle, keeping the drive / root and the leaf: `C:/Users/…/src/main.rs`. */
export function middleTruncatePath(path: string, max = 72): string {
  if (path.length <= max) return path;
  const keep = Math.max(8, max - 1);
  const head = Math.ceil(keep * 0.4);
  const tail = keep - head;
  return `${path.slice(0, head)}…${path.slice(path.length - tail)}`;
}

/**
 * Text + bar model of a search progress event. `fraction` is set only when
 * the total is known (determinate bar); otherwise the bar is indeterminate
 * and `pulse` (0..1, derived from elapsed time, no timers) places its sweep.
 */
export function searchProgressView(p: SearchProgressDto | null): {
  fraction: number | null;
  pulse: number;
  summary: string;
  current: string;
} {
  if (!p) return { fraction: null, pulse: 0, summary: t("Starting search…"), current: "" };
  const n = (v: number) => v.toLocaleString("en-US");
  const total = typeof p.total === "number" && p.total > 0 ? p.total : null;
  const fraction = total ? Math.max(0, Math.min(1, p.files / total)) : null;
  const secs = `${(p.elapsedMs / 1000).toFixed(1)} s`;
  const what =
    p.phase === "hash"
      ? tf("Hashing {done} / {total} candidates", { done: n(p.files), total: n(total ?? p.files) })
      : total
        ? tf("Checked {done} / {total} files", { done: n(p.files), total: n(total) })
        : tf("{dirs} folders · {files} files", { dirs: n(p.dirs), files: n(p.files) });
  return {
    fraction,
    pulse: (p.elapsedMs % 1600) / 1600,
    summary: `${what} · ${tf("{n} hits", { n: n(p.hits) })} · ${secs}`,
    current: middleTruncatePath(p.current),
  };
}
/** Latency of the most recent name search and whether the index answered it. */
export const lastSearchLatency = signal<{ ms: number; source: "index" | "walk" } | null>(null);

export type SearchIndexBadgeTone = "ok" | "busy" | "warn" | "muted";

/** Badge text + tone for the Search overlay index strip. */
export function searchIndexBadge(st: SearchIndexStatusDto): {
  label: string;
  tone: SearchIndexBadgeTone;
} {
  if (st.building || st.state === "indexing") return { label: "Indexing...", tone: "busy" };
  if (st.state === "empty" || st.mode === "none") return { label: "Not indexed", tone: "muted" };
  if (st.mode === "mft-usn") return { label: "MFT+USN", tone: "ok" };
  if (st.mode === "mixed") return { label: "MFT+USN + Fast Scan", tone: "ok" };
  return { label: "Fast Scan", tone: "warn" };
}

/** `1234567` -> `1,234,567` (locale-independent, no Intl dependency). */
export function formatCount(n: number): string {
  const whole = Math.max(0, Math.floor(n));
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Integer-or-1-decimal millisecond label: `3.4 ms`, `128 ms`. */
export function formatLatencyMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "— ms";
  return ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
}

export function recordSearchLatency(ms: number, source: "index" | "walk") {
  lastSearchLatency.set({ ms: Math.max(0, ms), source });
}

/**
 * Refresh index status from the bridge. With `autoBuild`, the active pane's
 * folder is warmed in the background (low priority; the bridge indexes the
 * whole drive when its $MFT is readable and skips covered roots).
 */
export async function refreshSearchIndexStatus(autoBuild = false): Promise<SearchIndexStatusDto> {
  if (!backendLive()) {
    const prev = searchIndexStatus();
    if (!prev.building) {
      searchIndexStatus.set(mockSearchIndexStatus(dirs(), { lastScanMs: prev.lastScanMs }));
    }
    return searchIndexStatus();
  }
  try {
    if (autoBuild) {
      const root = currentPath(activePaneState());
      if (detectProvider(root) === "local") {
        const res = await backend.searchWarm([root]);
        searchIndexStatus.set(res.status);
        if (res.started) addLog(`[search-index] warming ${root} in the background`);
        return searchIndexStatus();
      }
    }
    searchIndexStatus.set(await backend.searchIndexStatus());
  } catch (err) {
    addLog(`[search-index] status failed: ${(err as Error).message}`);
  }
  return searchIndexStatus();
}

/** Rebuild the index (all local fixed drives when `roots` is empty). */
export async function rebuildSearchIndex(roots: string[] = []): Promise<boolean> {
  if (!backendLive()) {
    const t0 = Date.now();
    searchIndexStatus.set(mockSearchIndexStatus(dirs(), { state: "indexing" }));
    const next = mockSearchIndexStatus(dirs(), { lastScanMs: Math.max(1, Date.now() - t0) });
    searchIndexStatus.set(next);
    searchIndexProgress.set(null);
    addLog(`[search-index] mock rebuild -> ${next.entries} entries`);
    return true;
  }
  try {
    const res = await backend.searchReindex(roots);
    searchIndexStatus.set(res.status);
    if (!res.started) {
      pushToast(t("Index rebuild already running"), t("Wait for the current scan to finish"), "info");
    } else {
      addLog(`[search-index] rebuild started (${res.taskId})`);
    }
    return res.started;
  } catch (err) {
    pushToast(t("Index rebuild failed"), (err as Error).message, "danger");
    return false;
  }
}

/** Open the Search overlay and refresh (or warm) the index status. */
export function openSearchPopup() {
  searchPopupOpen.set(true);
  refreshSearchIndexStatus(true).catch(() => {});
}

export function toggleSearchPopup() {
  if (searchPopupOpen()) {
    searchPopupOpen.set(false);
  } else {
    openSearchPopup();
  }
}

// --- In-pane system modules & telemetry (decision 0062) ---

export type PaneViewMode = "files" | "tasks" | "diskscan";
export const PANE_VIEW_MODES: readonly PaneViewMode[] = ["files", "tasks", "diskscan"];
/** Per-pane module; absent = "files". Switching never changes the pane path. */
export const paneViewModes = signal<Record<string, PaneViewMode>>({});

export function paneViewMode(paneId: string): PaneViewMode {
  return paneViewModes()[paneId] ?? "files";
}

export function setPaneViewMode(paneId: string, mode: PaneViewMode) {
  paneViewModes.update((prev) => ({ ...prev, [paneId]: mode }));
  activePaneId.set(paneId);
  if (mode === "tasks") {
    refreshProcesses().catch(() => {});
    startProcessPolling();
  } else if (mode === "diskscan" && !diskScans()[paneId]) {
    startDiskScan(paneId, defaultDiskScanRoot(paneId)).catch(() => {});
  }
}

/** Fixed mock values until the bridge's first `sys.telemetry` arrives. */
export const sysTelemetry = signal<SysTelemetryDto>(MOCK_TELEMETRY);
let telemetryTimer: ReturnType<typeof setInterval> | undefined;

/** Poll `sys.telemetry` (live bridge only; mock / `nsh test` never starts a timer). */
export function startTelemetryPolling(intervalMs = 2000): boolean {
  if (telemetryTimer !== undefined || !backendLive()) return false;
  const tick = () => {
    backend
      .sysTelemetry()
      .then((tm) => sysTelemetry.set(tm))
      .catch(() => {});
  };
  tick();
  telemetryTimer = setInterval(tick, intervalMs);
  return true;
}

export function stopTelemetryPolling() {
  if (telemetryTimer !== undefined) {
    clearInterval(telemetryTimer);
    telemetryTimer = undefined;
  }
}

/** `1536` -> `1.5 KB/s`; `null` -> `—`. */
export function formatRate(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "—";
  if (bps >= 1024 ** 3) return `${(bps / 1024 ** 3).toFixed(1)} GB/s`;
  if (bps >= 1024 ** 2) return `${(bps / 1024 ** 2).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

export function formatGb(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1);
}

// Task Manager
let processTimer: ReturnType<typeof setInterval> | undefined;

/** Refresh live processes every 3 s while any pane shows Task Manager (live only). */
function startProcessPolling() {
  if (processTimer !== undefined || !backendLive()) return;
  processTimer = setInterval(() => {
    if (!Object.values(paneViewModes()).includes("tasks")) {
      clearInterval(processTimer);
      processTimer = undefined;
      return;
    }
    if (!pendingEndTask()) refreshProcesses().catch(() => {});
  }, 3000);
}

export const processList = signal<ProcessDto[]>(mockProcesses());
export const processesLoading = signal<boolean>(false);
/** Process awaiting End Task confirmation. */
export const pendingEndTask = signal<ProcessDto | null>(null);
/** The pending confirmation ends the whole process tree. */
export const pendingEndTree = signal<boolean>(false);
const mockEndedPids = new Set<number>();

/**
 * Task Manager selection per pane. The Inspector (PreviewPane) shows the
 * selected process while the active pane is in Task Manager mode.
 */
export const taskSelectedPids = signal<Record<string, number | null>>({});

export function selectTaskProcess(paneId: string, pid: number | null) {
  taskSelectedPids.update((prev) => ({ ...prev, [paneId]: pid }));
}

/** The process the Inspector should show (active pane in Task Manager mode), else null. */
export function inspectedProcess(): ProcessDto | null {
  const id = activePaneId();
  if (paneViewMode(id) !== "tasks") return null;
  const pid = taskSelectedPids()[id];
  if (pid === null || pid === undefined) return null;
  return processList().find((p) => p.pid === pid) ?? null;
}

/** Descendant count of `pid` in the current (validated) process tree. */
export function processDescendantCount(pid: number): number {
  return processDescendants(buildProcessTree(processList()), pid);
}

export async function refreshProcesses(): Promise<ProcessDto[]> {
  if (!backendLive()) {
    processList.set(mockProcesses().filter((p) => !mockEndedPids.has(p.pid)));
    return processList();
  }
  processesLoading.set(true);
  try {
    const res = await backend.sysProcesses();
    processList.set(res.processes);
    // The bridge answers the first call at once (no CPU baseline yet);
    // fetch the CPU % sample shortly after instead of blocking the pane.
    if (res.cpuSampled === false) {
      setTimeout(() => {
        refreshProcesses().catch(() => {});
      }, 600);
    }
  } catch (err) {
    pushToast(t("Process list failed"), (err as Error).message, "danger");
  } finally {
    processesLoading.set(false);
  }
  return processList();
}

/**
 * Ask for End Task / End Process Tree confirmation; protected processes are
 * refused up front (the bridge re-checks, including its own ancestors).
 */
export function requestEndTask(p: ProcessDto, tree = false): boolean {
  if (p.critical) {
    pushToast(t("Protected process"), tf("{name} cannot be ended", { name: p.name }), "danger");
    return false;
  }
  pendingEndTree.set(tree);
  pendingEndTask.set(p);
  return true;
}

export function cancelEndTask() {
  pendingEndTask.set(null);
  pendingEndTree.set(false);
}

export async function confirmEndTask(): Promise<boolean> {
  const p = pendingEndTask();
  if (!p) return false;
  const tree = pendingEndTree();
  pendingEndTask.set(null);
  pendingEndTree.set(false);
  if (!backendLive()) {
    const ended = tree
      ? processSubtree(buildProcessTree(processList()), p.pid).filter(
          (pid) => !processList().find((x) => x.pid === pid)?.critical,
        )
      : [p.pid];
    for (const pid of ended) mockEndedPids.add(pid);
    processList.update((prev) => prev.filter((x) => !ended.includes(x.pid)));
    addLog(`[tasks] ended ${tree ? "tree of " : ""}${p.name} (${p.pid}) [mock]`);
    pushToast(
      tree ? t("Process tree ended") : t("Task ended"),
      tree ? tf("{name} and {n} child processes", { name: p.name, n: ended.length - 1 }) : `${p.name} (${p.pid})`,
      "ok",
    );
    return true;
  }
  try {
    if (tree) {
      const res = await backend.killProcessTree(p.pid, p.name, true);
      addLog(
        `[tasks] ended tree of ${p.name} (${p.pid}): ${res.killed.length} ended, ${res.skipped.length} protected, ${res.failed.length} failed`,
      );
      pushToast(
        t("Process tree ended"),
        tf("{name} and {n} child processes", { name: p.name, n: Math.max(0, res.killed.length - 1) }),
        res.failed.length > 0 ? "danger" : "ok",
      );
    } else {
      await backend.killProcess(p.pid, p.name, true);
      addLog(`[tasks] ended ${p.name} (${p.pid})`);
      pushToast(t("Task ended"), `${p.name} (${p.pid})`, "ok");
    }
    await refreshProcesses();
    return true;
  } catch (err) {
    pushToast(t("End Task failed"), (err as Error).message, "danger");
    return false;
  }
}

/** Switch the pane back to Files at the process binary's folder. */
export function revealProcessLocation(paneId: string, p: ProcessDto): boolean {
  if (!p.exeDir) return false;
  setPaneViewMode(paneId, "files");
  navigatePane(paneId, p.exeDir);
  selectEntry(paneId, p.name);
  return true;
}

// Disk Scanner elevation (decision 0064)
export const elevationStatus = signal<ElevationStatusDto>({
  elevated: false,
  workerAvailable: true,
  workerConnected: false,
  declined: false,
});
/** Mock mode: "elevated" after the user grants the (simulated) UAC prompt. */
let mockElevated = false;
export const elevationBusy = signal<boolean>(false);
/** Packaged single-EXE: confirm restarting the window as administrator. */
export const pendingRelaunchElevated = signal<string | null>(null);

export async function refreshElevationStatus(): Promise<ElevationStatusDto> {
  if (!backendLive()) {
    elevationStatus.update((s) => ({ ...s, workerConnected: mockElevated }));
    return elevationStatus();
  }
  try {
    elevationStatus.set(await backend.elevationStatus());
  } catch {}
  return elevationStatus();
}

/** Drive root (`C:\`) of a scan root, or null for folders/remote paths. */
export function driveRootOf(path: string): string | null {
  const m = /^([A-Za-z]):[\\/]?$/.exec(path.trim());
  return m ? `${m[1].toUpperCase()}:\\` : null;
}

/**
 * "Elevate for WizTree $MFT Speed": start the UAC handle-donation worker and
 * rescan; in a packaged single-EXE build ask to restart as administrator.
 * Only ever called from an explicit click.
 */
export async function elevateForMftScan(paneId: string): Promise<boolean> {
  const st = diskScans()[paneId];
  const root = driveRootOf(st?.result?.root ?? st?.root ?? "") ?? st?.root ?? "";
  if (!backendLive()) {
    mockElevated = true;
    elevationStatus.update((s) => ({ ...s, workerConnected: true, declined: false }));
    addLog("[diskscan] elevated worker connected [mock]");
    if (root) await startDiskScan(paneId, root);
    return true;
  }
  const status = await refreshElevationStatus();
  if (!status.workerAvailable) {
    pendingRelaunchElevated.set(root);
    return false;
  }
  elevationBusy.set(true);
  try {
    elevationStatus.set(await backend.elevateWorker());
    addLog("[diskscan] elevated worker connected (UAC handle donation)");
    if (root) await startDiskScan(paneId, root);
    return true;
  } catch (err) {
    await refreshElevationStatus();
    pushToast(t("Elevation not granted"), (err as Error).message, "danger");
    return false;
  } finally {
    elevationBusy.set(false);
  }
}

/**
 * Search strip "Elevate / MFT Index": start the UAC handle-donation worker
 * (explicit click only), then rebuild the fixed drives through the $MFT so
 * the index carries real sizes / dates and follows the USN journal.
 */
export async function elevateForSearchIndex(): Promise<boolean> {
  if (!backendLive()) {
    mockElevated = true;
    elevationStatus.update((s) => ({ ...s, workerConnected: true, declined: false }));
    addLog("[search-index] elevated worker connected [mock]");
    return true;
  }
  const status = await refreshElevationStatus();
  if (!status.elevated && !status.workerConnected) {
    if (!status.workerAvailable) {
      pushToast(
        t("Elevation not granted"),
        t("Run OwlCommander as administrator to build the MFT index"),
        "info",
      );
      return false;
    }
    elevationBusy.set(true);
    try {
      elevationStatus.set(await backend.elevateWorker());
      addLog("[search-index] elevated worker connected (UAC handle donation)");
    } catch (err) {
      await refreshElevationStatus();
      pushToast(t("Elevation not granted"), (err as Error).message, "danger");
      return false;
    } finally {
      elevationBusy.set(false);
    }
  }
  return rebuildSearchIndex();
}

const ELEVATED_SCAN_KEY = "elevatedScan";

/** Confirmed "Scan as Admin (MFT)": hand off to the waiter, then quit. */
export async function confirmRelaunchElevated(): Promise<boolean> {
  const root = pendingRelaunchElevated();
  pendingRelaunchElevated.set(null);
  if (root === null) return false;
  if (!backendLive()) {
    addLog(`[diskscan] would relaunch elevated for ${root} [mock]`);
    return true;
  }
  try {
    await backend.saveStorage(ELEVATED_SCAN_KEY, { root, at: Date.now() });
    const exePath = (globalThis as { process?: { execPath?: unknown } }).process?.execPath;
    await backend.relaunchElevated(typeof exePath === "string" ? exePath : undefined);
    addLog(`[diskscan] relaunching elevated to scan ${root}`);
    flushPersistSettings();
    backend.shutdown();
    setTimeout(() => {
      try {
        Application.quit();
      } catch {}
    }, 250);
    return true;
  } catch (err) {
    pushToast(t("Elevation not granted"), (err as Error).message, "danger");
    return false;
  }
}

export function cancelRelaunchElevated() {
  pendingRelaunchElevated.set(null);
}

/** After an elevated relaunch, open the Disk Scanner on the stored root. */
async function resumeElevatedScan() {
  try {
    const saved = await backend.loadStorage<{ root?: string; at?: number } | null>(ELEVATED_SCAN_KEY);
    const v = saved.value;
    if (!v?.root || !v.at) return;
    await backend.saveStorage(ELEVATED_SCAN_KEY, null);
    const status = await refreshElevationStatus();
    if (!status.elevated || Date.now() - v.at > 10 * 60 * 1000) return;
    const paneId = activePaneId();
    paneViewModes.update((prev) => ({ ...prev, [paneId]: "diskscan" }));
    await startDiskScan(paneId, v.root);
  } catch {}
}

// Disk Scanner (treemap)
export interface DiskScanPaneState {
  root: string;
  scanId: string;
  loading: boolean;
  result: DiskScanResultDto | null;
  progress: DiskScanProgressDto | null;
  /** Folder currently shown by the treemap (drill-down position). */
  focusPath: string;
  error?: string;
  /**
   * Items deleted since the `$MFT` index was read (ADR 0067). Replies served
   * from the bridge's volume cache are pruned with them, so browsing the
   * index never brings a deleted item back and no delete re-reads the drive.
   */
  removed?: DiskScanRemoval[];
  /** Frontend stage timers of the last scan (ADR 0069). */
  uiTimings?: DiskScanUiTimings;
}

/** Frontend side of the Disk Scanner stage timers (ADR 0069). */
export interface DiskScanUiTimings {
  /** RPC call -> reply, end to end (bridge work + transport + parse). */
  rpcMs: number;
  /** Applying the reply to the pane state (signal updates). */
  applyMs: number;
  /** Treemap layout + tile plan of the shown folder. */
  layoutMs?: number;
}

const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)} s` : `${Math.round(ms)} ms`);

/**
 * One-line breakdown of where a scan's time went (ADR 0069), e.g.
 * `UAC 2.10 s · open 3 ms · read 1.40 s · decode 380 ms · tree 210 ms ·
 * reply 3 ms · JSON 2 ms · IPC 35 ms · UI 6 ms · layout 1 ms · total 4.12 s`.
 * `IPC` is the RPC time not spent inside the bridge handler.
 */
export function diskScanTimingLine(
  bridge: import("./backend").DiskScanTimingsDto | undefined,
  ui: DiskScanUiTimings | undefined,
): string {
  const b = bridge ?? {};
  const parts: string[] = [];
  const add = (label: string, v: number | undefined, always = false) => {
    if (typeof v === "number" && (always || v > 0)) parts.push(`${label} ${fmtMs(v)}`);
  };
  if (b.cacheHit) parts.push("index");
  // The UAC wait happens inside the volume open; show them apart.
  add("UAC", b.elevateMs);
  add("open", typeof b.openVolumeMs === "number" ? Math.max(0, b.openVolumeMs - (b.elevateMs ?? 0)) : undefined);
  add("read", b.mftReadIoMs);
  add("decode", b.mftDecodeCpuMs);
  add("walk", b.walkMs);
  add("tree", b.treeBuildMs);
  add("reply", b.replyMs);
  add("JSON", b.ipcSerializeMs);
  if (ui) {
    const handler = (b.totalMs ?? 0) + (b.ipcSerializeMs ?? 0);
    add("IPC", Math.max(0, ui.rpcMs - handler), true);
    add("UI", ui.applyMs, true);
    add("layout", ui.layoutMs);
  }
  const total = ui ? ui.rpcMs + ui.applyMs : b.totalMs;
  add("total", total, true);
  return parts.join(" · ");
}

/**
 * DumpingGround's `openVolume` behaviour (ADR 0069): a drive-root scan that
 * is not elevated asks the bridge to start the elevated worker (one UAC
 * prompt) and read the `$MFT`, instead of a ~30-45 s directory walk.
 * Declining is remembered for the session; Elevate stays available.
 */
export function shouldAutoElevate(root: string, opts: { useCache?: boolean } = {}): boolean {
  const st = elevationStatus();
  return (
    !opts.useCache &&
    driveRootOf(root) !== null &&
    !st.elevated &&
    !st.declined &&
    st.workerAvailable !== false
  );
}

export interface DiskScanRemoval {
  path: string;
  sizeBytes: number;
  allocatedBytes: number;
  files: number;
  dirs: number;
}

/**
 * The result came from the bridge's in-memory `$MFT` index (disktree-style
 * browse model, ADR 0067): drill, Up and expand are served from it and only
 * Rescan reads the volume again.
 */
export function diskScanFromIndex(result: DiskScanResultDto | null | undefined): boolean {
  return result?.method === "ntfs-mft";
}

function isUnder(path: string, parent: string): boolean {
  const norm = (x: string) => x.replace(/[\\/]+$/, "").toLowerCase();
  const p = norm(path);
  const q = norm(parent);
  return p === q || p.startsWith(`${q}\\`) || p.startsWith(`${q}/`);
}

/**
 * Copy of `tree` without the removed items: each removal is dropped where it
 * is loaded and its bytes / counts are subtracted from every loaded
 * ancestor, so totals stay consistent without a rescan.
 */
export function applyDiskScanRemovals(tree: DiskScanNodeDto, removed: readonly DiskScanRemoval[]): DiskScanNodeDto {
  let out = tree;
  for (const r of removed) {
    if (!isUnder(r.path, out.path) || samePath(r.path, out.path)) continue;
    out = pruneOne(out, r);
  }
  return out;
}

function pruneOne(node: DiskScanNodeDto, r: DiskScanRemoval): DiskScanNodeDto {
  const sub = (n: DiskScanNodeDto): DiskScanNodeDto => ({
    ...n,
    sizeBytes: Math.max(0, n.sizeBytes - r.sizeBytes),
    allocatedBytes:
      n.allocatedBytes === undefined ? undefined : Math.max(0, n.allocatedBytes - r.allocatedBytes),
    files: n.files === undefined ? undefined : Math.max(0, n.files - r.files),
    dirs: n.dirs === undefined ? undefined : Math.max(0, n.dirs - r.dirs),
    // Labels are re-derived from the bytes by the view.
    sizeLabel: "",
    allocatedLabel: undefined,
  });
  if (!Array.isArray(node.children)) return sub(node);
  const kids: DiskScanNodeDto[] = [];
  for (const c of node.children) {
    if (samePath(c.path, r.path) && !c.aggregate) continue;
    kids.push(c.isDir && !c.aggregate && isUnder(r.path, c.path) ? pruneOne(c, r) : c);
  }
  return { ...sub(node), children: kids };
}

function removalOf(node: DiskScanNodeDto): DiskScanRemoval {
  return {
    path: node.path,
    sizeBytes: node.sizeBytes,
    allocatedBytes: node.allocatedBytes ?? node.sizeBytes,
    files: node.isDir ? (node.files ?? 0) : 1,
    dirs: node.isDir ? (node.dirs ?? 0) + 1 : 0,
  };
}
export const diskScans = signal<Record<string, DiskScanPaneState>>({});

function patchDiskScan(paneId: string, patch: Partial<DiskScanPaneState>) {
  diskScans.update((prev) => {
    const cur = prev[paneId];
    if (!cur) return prev;
    return { ...prev, [paneId]: { ...cur, ...patch } };
  });
}

export function defaultDiskScanRoot(paneId: string): string {
  const pane = getPaneState(paneId);
  const cur = pane ? currentPath(pane) : "";
  if (cur && detectProvider(cur) === "local") return cur;
  return drives()[0]?.path ?? "C:\\";
}

function samePath(a: string, b: string): boolean {
  const norm = (x: string) => x.replace(/[\\/]+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

export function findDiskScanNode(
  node: DiskScanNodeDto | null | undefined,
  path: string,
): DiskScanNodeDto | null {
  if (!node) return null;
  if (node.isDir && samePath(node.path, path)) return node;
  for (const c of node.children ?? []) {
    if (c.isDir && !c.aggregate) {
      const hit = findDiskScanNode(c, path);
      if (hit) return hit;
    }
  }
  return null;
}

export async function startDiskScan(
  paneId: string,
  root: string,
  focusPath = root,
  opts: { useCache?: boolean; keepPrevious?: boolean } = {},
): Promise<DiskScanResultDto | null> {
  const scanId = `disk-scan-${paneId}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  // Removals stay valid only while replies come from the same index.
  const removed = opts.useCache ? (diskScans()[paneId]?.removed ?? []) : [];
  // A drill / Up that needs a new scan keeps the folder on screen until the
  // reply lands (ADR 0072): the treemap stays mounted, so the zoom has a
  // camera to drive and runs from the old view to the new one, and the map
  // never blanks (instant for `$MFT` index browses; a walk shows progress
  // over the old map).
  const prev = opts.keepPrevious ? diskScans()[paneId] : undefined;
  const kept = prev?.result ? prev : undefined;
  diskScans.update((all) => ({
    ...all,
    [paneId]: {
      root,
      scanId,
      loading: true,
      result: kept?.result ?? null,
      progress: null,
      focusPath: kept?.focusPath ?? focusPath,
      removed,
    },
  }));
  const autoElevate = shouldAutoElevate(root, opts);
  if (!backendLive()) {
    // Mock: the simulated UAC prompt is accepted (ADR 0069).
    if (autoElevate) {
      mockElevated = true;
      elevationStatus.update((s) => ({ ...s, workerConnected: true }));
    }
    const res = mockDiskScan(dirs(), root, scanId, 4, { elevated: mockElevated });
    patchDiskScan(paneId, { loading: false, result: res, focusPath, uiTimings: { rpcMs: 0, applyMs: 0 } });
    return res;
  }
  try {
    const t0 = Date.now();
    const raw = await backend.diskScanStart({ root, scanId, useCache: opts.useCache, autoElevate });
    const rpcMs = Date.now() - t0;
    if (autoElevate) refreshElevationStatus().catch(() => {});
    if (diskScans()[paneId]?.scanId !== scanId) return null;
    const t1 = Date.now();
    const res =
      raw.fromCache && removed.length > 0 ? { ...raw, tree: applyDiskScanRemovals(raw.tree, removed) } : raw;
    patchDiskScan(paneId, { loading: false, result: res, focusPath });
    const uiTimings: DiskScanUiTimings = { rpcMs, applyMs: Date.now() - t1 };
    patchDiskScan(paneId, { uiTimings });
    addLog(`[diskscan] timings ${root}: ${diskScanTimingLine(res.timings, uiTimings)}`);
    addLog(
      `[diskscan] ${root} -> ${res.totalBytes} bytes in ${res.elapsedMs} ms via ${res.method ?? "fast-scan"}${
        res.fromCache ? " (cached)" : ""
      }${res.fallbackReason ? ` (fallback: ${res.fallbackReason})` : ""}`,
    );
    return res;
  } catch (err) {
    if (diskScans()[paneId]?.scanId === scanId) {
      patchDiskScan(paneId, { loading: false, error: (err as Error).message });
    }
    return null;
  }
}

export function cancelDiskScan(paneId: string) {
  const st = diskScans()[paneId];
  if (!st || !st.loading) return;
  if (backendLive()) {
    backend.diskScanCancel(st.scanId).catch(() => {});
  } else {
    patchDiskScan(paneId, { loading: false });
  }
}

/** Drill into a folder: in-tree when loaded, otherwise re-scan that folder. */
export function drillDiskScan(paneId: string, node: DiskScanNodeDto): boolean {
  if (!node.isDir || node.aggregate) return false;
  const st = diskScans()[paneId];
  if (!st) return false;
  if (node.children === null || node.children === undefined) {
    if (!node.hasChildren) return false;
    // An MFT scan keeps the whole volume in the bridge: drill from cache.
    const cached = st.result?.method === "ntfs-mft";
    startDiskScan(paneId, node.path, node.path, { useCache: cached, keepPrevious: true }).catch(() => {});
    return true;
  }
  patchDiskScan(paneId, { focusPath: node.path });
  return true;
}

/** Copy of `tree` with the folder at `path` given `children` (ADR 0066). */
export function graftDiskScanChildren(
  tree: DiskScanNodeDto,
  path: string,
  children: DiskScanNodeDto[],
): DiskScanNodeDto {
  if (tree.isDir && samePath(tree.path, path)) return { ...tree, children };
  if (!Array.isArray(tree.children)) return tree;
  let changed = false;
  const next = tree.children.map((c) => {
    if (!c.isDir || c.aggregate) return c;
    const g = graftDiskScanChildren(c, path, children);
    if (g !== c) changed = true;
    return g;
  });
  return changed ? { ...tree, children: next } : tree;
}

/**
 * Expand a tree folder that lies beyond the inlined depth without moving
 * the treemap focus. `$MFT` results load it from the bridge's volume cache;
 * other scans fall back to drilling in.
 */
export async function expandDiskScanNode(paneId: string, node: DiskScanNodeDto): Promise<boolean> {
  const st = diskScans()[paneId];
  if (!st?.result || !node.isDir || node.aggregate || !node.hasChildren) return false;
  if (Array.isArray(node.children)) return true;
  if (!backendLive() || st.result.method !== "ntfs-mft") return drillDiskScan(paneId, node);
  const scanId = `${st.scanId}-expand-${Date.now()}`;
  try {
    const res = await backend.diskScanStart({ root: node.path, scanId, useCache: true });
    const cur = diskScans()[paneId];
    if (!cur?.result || cur.scanId !== st.scanId) return false;
    const sub = cur.removed?.length ? applyDiskScanRemovals(res.tree, cur.removed) : res.tree;
    patchDiskScan(paneId, {
      result: { ...cur.result, tree: graftDiskScanChildren(cur.result.tree, node.path, sub.children ?? []) },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Up one folder. Returns the folder that becomes the focus (the zoom target),
 * or null when there is no parent. Inside the loaded tree it only moves the
 * focus; at the returned root it scans the parent and focuses the parent in
 * the same click (ADR 0072; it used to keep the old folder focused, so the
 * first Up showed the same folder again with no transition).
 */
export function drillUpDiskScan(paneId: string): string | null {
  const st = diskScans()[paneId];
  if (!st?.result) return null;
  if (!samePath(st.focusPath, st.result.root)) {
    const parent = upPath(st.focusPath);
    if (!parent) return null;
    patchDiskScan(paneId, { focusPath: parent });
    return parent;
  }
  const parentRoot = upPath(st.result.root);
  if (!parentRoot) return null;
  // Above the returned root: an `$MFT` result is browsed from the bridge's
  // index (instant) instead of re-reading the whole volume.
  const cached = diskScanFromIndex(st.result);
  startDiskScan(paneId, parentRoot, parentRoot, { useCache: cached, keepPrevious: true }).catch(() => {});
  return parentRoot;
}

export function openDiskScanNodeInFiles(paneId: string, node: DiskScanNodeDto) {
  setPaneViewMode(paneId, "files");
  if (node.isDir && !node.aggregate) {
    navigatePane(paneId, node.path);
  } else {
    const parent = upPath(node.path) ?? node.path;
    navigatePane(paneId, parent);
    selectEntry(paneId, node.name);
  }
}

/**
 * Recycle / delete a treemap node. Live mode goes through `ops.delete`
 * (BridgeDispatcher) exactly like a file pane; the caller has already shown
 * the confirmation, so `confirmed` is true.
 */
export async function deleteDiskScanNode(
  paneId: string,
  node: DiskScanNodeDto,
  permanent: boolean,
): Promise<boolean> {
  const st = diskScans()[paneId];
  if (!st?.result || node.aggregate) return false;
  if (!backendLive()) {
    const parent = upPath(node.path);
    if (!parent) return false;
    dirs.update((prev) => ({
      ...prev,
      [parent]: (prev[parent] ?? []).filter((e) => e.name !== node.name),
    }));
    addLog(`[diskscan] ${permanent ? "deleted" : "recycled"} ${node.path} [mock]`);
  } else {
    try {
      await backend.deleteItems([node.path], permanent, true);
    } catch (err) {
      pushToast(t("Delete failed"), (err as Error).message, "danger");
      return false;
    }
  }
  pushToast(permanent ? t("Deleted permanently") : t("Moved to Recycle Bin"), node.name, "ok");
  const cur = diskScans()[paneId];
  if (cur?.result && diskScanFromIndex(cur.result)) {
    // `$MFT` results: prune the tree in place and remember the removal for
    // later cache-served replies; a volume re-read takes seconds (ADR 0067).
    const removal = removalOf(node);
    patchDiskScan(paneId, {
      result: { ...cur.result, tree: applyDiskScanRemovals(cur.result.tree, [removal]) },
      removed: [...(cur.removed ?? []), removal],
    });
    return true;
  }
  await startDiskScan(paneId, st.result.root, st.focusPath);
  return true;
}

export interface SearchHistoryItem {
  q: string;
  mode: number; // 0 = name, 1 = content, 2 = dupes
  scope: string;
  ts: number;
}
export const searchHistory = signal<SearchHistoryItem[]>([]);

export function recordSearchHistory(q: string, mode: "name" | "content" | "dupes", scope: string) {
  const clean = q.trim();
  if (!clean) return;
  const modeNum = mode === "content" ? 1 : mode === "dupes" ? 2 : 0;
  const key = clean.toLowerCase();
  const entry: SearchHistoryItem = {
    q: clean,
    mode: modeNum,
    scope,
    ts: Math.floor(Date.now() / 1000),
  };
  searchHistory.update((prev) => {
    const deduped = prev.filter(
      (item) => !(item.q.toLowerCase() === key && item.mode === entry.mode),
    );
    const next = [entry, ...deduped].slice(0, 16);
    if (backendLive()) {
      backend.saveStorage("searches", next).catch(() => {});
    }
    return next;
  });
}

export function removeSearchHistory(entry: {
  q: string;
  mode: number;
  scope?: string;
}) {
  const key = entry.q.trim().toLowerCase();
  searchHistory.update((prev) => {
    const next = prev.filter(
      (item) => !(item.q.toLowerCase() === key && item.mode === entry.mode),
    );
    if (backendLive()) {
      backend.saveStorage("searches", next).catch(() => {});
    }
    return next;
  });
}

// Configurable LeftDock section colors (unconfigured sections default to active theme Neon accent)
export const dockSectionColors = signal<Record<string, string>>({});

// Collapsed LeftDock sections, keyed by section id ("pinned", "drives", "file:<group>", "apps:<group>").
export const collapsedDockSections = signal<Record<string, boolean>>({});

/** Built-in LeftDock blocks, in their default top-to-bottom order. */
export const DOCK_PLACES_BLOCKS = ["pinned", "locations", "drives", "remote"] as const;

/** Stable LeftDock block id of a user group ("file:<id>" / "apps:<id>"). */
export function dockGroupBlockId(kind: DockGroupKind, id: string): string {
  return `${kind}:${id}`;
}

/** Default block order: Places sections, then file groups, then app groups. */
export function defaultDockOrder(
  fileGroupIds: readonly string[],
  appGroupIds: readonly string[],
): string[] {
  return [
    ...DOCK_PLACES_BLOCKS,
    ...fileGroupIds.map((id) => dockGroupBlockId("file", id)),
    ...appGroupIds.map((id) => dockGroupBlockId("apps", id)),
  ];
}

/**
 * Resolve the persisted LeftDock order against the blocks that exist now.
 * Unknown / duplicate ids (deleted groups, older builds) are dropped; blocks
 * missing from the saved order (new groups, first run, pre-0065 settings
 * that only knew the Places | File | Apps tabs) are inserted right after
 * their default-order predecessor, so a new file group lands below the last
 * file group instead of at a random spot.
 */
export function resolveDockOrder(
  saved: readonly string[] | null | undefined,
  fileGroupIds: readonly string[],
  appGroupIds: readonly string[],
): string[] {
  const defaults = defaultDockOrder(fileGroupIds, appGroupIds);
  const known = new Set(defaults);
  const out: string[] = [];
  for (const id of saved ?? []) {
    if (typeof id === "string" && known.has(id) && !out.includes(id)) out.push(id);
  }
  defaults.forEach((id, i) => {
    if (out.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(defaults[j]);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, id);
  });
  return out;
}

/**
 * Move block `id` so it lands at insertion slot `slot` of `order` (0 = top,
 * `order.length` = bottom; slots are counted with the block still in place,
 * exactly as the drop indicator shows them). Unknown ids are a no-op.
 */
export function moveDockBlock(order: readonly string[], id: string, slot: number): string[] {
  const from = order.indexOf(id);
  if (from < 0) return [...order];
  const clamped = Math.max(0, Math.min(order.length, Math.round(slot)));
  const next = order.filter((x) => x !== id);
  next.splice(clamped > from ? clamped - 1 : clamped, 0, id);
  return next;
}

/** Persisted LeftDock block order (raw; resolve with `leftDockBlocks()`). */
export const leftDockOrder = signal<string[]>([]);

/** The LeftDock blocks to render, top to bottom. */
export const leftDockBlocks = computed(() =>
  resolveDockOrder(
    leftDockOrder(),
    pinnedFileGroups().map((g) => g.id),
    appGroups().map((g) => g.id),
  ),
);

/** Drag-reorder commit: move a block to an insertion slot and persist it. */
export function reorderDockBlock(id: string, slot: number) {
  const current = leftDockBlocks();
  const next = moveDockBlock(current, id, slot);
  if (next.every((x, i) => x === current[i])) return;
  leftDockOrder.set(next);
  schedulePersistSettings();
}

export function isDockSectionCollapsed(key: string): boolean {
  return collapsedDockSections()[key] === true;
}

export function toggleDockSectionCollapsed(key: string) {
  collapsedDockSections.update((prev) => {
    const next = { ...prev };
    if (next[key]) {
      delete next[key];
    } else {
      next[key] = true;
    }
    return next;
  });
  schedulePersistSettings();
}

/** Collapse (or expand) every LeftDock block at once (header button). */
export function setAllDockSectionsCollapsed(collapsed: boolean) {
  const next: Record<string, boolean> = {};
  if (collapsed) {
    for (const id of leftDockBlocks()) next[id] = true;
  }
  collapsedDockSections.set(next);
  schedulePersistSettings();
}

export function setDockGroupColor(
  kind: "section" | "file" | "apps",
  id: string,
  color?: string,
) {
  if (kind === "section") {
    dockSectionColors.update((prev) => {
      const next = { ...prev };
      if (!color) {
        delete next[id];
      } else {
        next[id] = color;
      }
      return next;
    });
    schedulePersistSettings();
    schedulePersistSession();
  } else if (kind === "file") {
    pinnedFileGroups.update((groups) =>
      groups.map((g) => (g.id === id ? { ...g, color } : g)),
    );
    schedulePersistSession();
  } else {
    appGroups.update((groups) =>
      groups.map((g) => (g.id === id ? { ...g, color } : g)),
    );
    schedulePersistSession();
  }
  pushToast(
    color ? "Updated group color" : "Cleared group color (monochrome default)",
    color ?? "",
    "ok",
  );
}

// Legacy config migration status
export const legacyImported = signal<boolean>(false);
export const legacySourceDir = signal<string>("");
export const legacyImportSummary = signal<LegacyImportSummaryDto | null>(null);
export const legacyImportBusy = signal<boolean>(false);
export const defaultListColumnsMask = signal<number>(7);

export const themeFamilyId = signal<string>("pure");
export const colorMode = signal<ColorMode>("light");
export const followSystemColor = signal<boolean>(false);
/** Independent base surface depth/tone pairing (never modifies accent color). */
export const surfaceTone = signal<SurfaceTone>("default");
/** Independent global accent color override (`null` = follow active theme's accent). */
export const accentColor = signal<string | null>(null);
/** Active QuairMatrix unified palette shown in ColorPalette pickers. */
export const activePaletteId = signal<PaletteId>("executive");
/** Recently picked custom colors across all ColorPalette pickers (max 10). */
export const recentPaletteColors = signal<string[]>([]);
export const themeOverrides = signal<Record<string, Record<string, string>>>({});

export function recordRecentPaletteColor(rawHex: string) {
  const parsed = parseColour(rawHex);
  if (!parsed) return;
  recentPaletteColors.update((prev) =>
    [parsed, ...prev.filter((c) => c !== parsed)].slice(0, 10),
  );
  schedulePersistSettings();
}

export function setSurfaceTone(tone: SurfaceTone) {
  surfaceTone.set(tone);
  schedulePersistSettings();
}

export function setActivePaletteId(id: PaletteId) {
  activePaletteId.set(id);
  schedulePersistSettings();
}

export function setCustomAccent(rawHex: string | null) {
  if (!rawHex) {
    accentColor.set(null);
    // Also clear any legacy per-variant accent override so Theme Accent takes effect cleanly.
    const vk = currentVariantKey();
    if (themeOverrides()[vk]?.accent) {
      themeOverrides.update((prev) => {
        const cur = { ...(prev[vk] ?? {}) };
        delete cur.accent;
        return { ...prev, [vk]: cur };
      });
    }
    schedulePersistSettings();
    return;
  }
  const parsed = parseColour(rawHex);
  if (!parsed) return;
  accentColor.set(parsed);
  // Clear per-variant accent override so global accentColor stays authoritative across base theme switches.
  const vk = currentVariantKey();
  if (themeOverrides()[vk]?.accent) {
    themeOverrides.update((prev) => {
      const cur = { ...(prev[vk] ?? {}) };
      delete cur.accent;
      return { ...prev, [vk]: cur };
    });
  }
  recordRecentPaletteColor(parsed);
}
/** Global corner style: false = crisp 0px square corners (default), true = rounded studio corners. */
export const roundedCorners = signal<boolean>(false);
/** The design radius every `uiRadius(5)` was drawn with: the minimum (ADR 0070). */
export const CORNER_RADIUS_MIN = 5;
export const CORNER_RADIUS_MAX = 12;
/** Rounded-mode corner radius in px; scales every `uiRadius` proportionally. */
export const cornerRadius = signal<number>(CORNER_RADIUS_MIN);

export function clampCornerRadius(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : CORNER_RADIUS_MIN;
  return Math.max(CORNER_RADIUS_MIN, Math.min(CORNER_RADIUS_MAX, n));
}

export function setCornerRadius(v: number) {
  cornerRadius.set(clampCornerRadius(v));
  schedulePersistSettings();
}

/**
 * Pure form of [`uiRadius`]: Square is always 0; Rounded scales the design
 * radius `r` by `radius / CORNER_RADIUS_MIN` (pills, `r >= 999`, stay pills).
 */
export function scaledRadius(r: number, rounded: boolean, radius: number): number {
  if (!rounded) return 0;
  if (r >= 999 || r <= 0) return r;
  return Math.round((r * clampCornerRadius(radius)) / CORNER_RADIUS_MIN);
}

export function uiRadius(r: number): number {
  return scaledRadius(r, roundedCorners(), cornerRadius());
}

/** Light / dark card shadows: a crisp 1-2px bottom-right falloff, Rounded mode only. */
export const CARD_SHADOW_LIGHT = "1px 2px 3px rgba(15,23,42,0.08)";
export const CARD_SHADOW_DARK = "1px 2px 4px rgba(0,0,0,0.28)";

/** Shared card shadow (center panes, LeftDock cards, Preview cards, BottomDock); none in Square mode. */
export function studioCardShadow(): string | undefined {
  if (!roundedCorners()) return undefined;
  return tokens().dark ? CARD_SHADOW_DARK : CARD_SHADOW_LIGHT;
}

/** Shared card surface: 4-sided 1px border, unified `uiRadius(5)` corners, and `studioCardShadow()`. */
export function cardSurfaceStyle() {
  return {
    backgroundColor: tokens().bg,
    borderWidth: 1,
    borderColor: tokens().border,
    borderRadius: uiRadius(5),
    boxShadow: studioCardShadow(),
  };
}

/**
 * `radius|border|shadow` of the shared card surface, exposed as an accessibility description on
 * card-styled views (center panes, workspace tab pill) so tests can assert they match.
 */
export function cardStyleSignature(): string {
  const s = cardSurfaceStyle();
  return `${s.borderRadius}|${s.borderWidth}|${s.boxShadow ?? "none"}`;
}

/**
 * Breathing room around dock cards so the right border and the bottom-right shadow are not clipped
 * by the dock's `overflow: hidden` edge.
 */
export const DOCK_CARD_INSET = { left: 1, right: 2, bottom: 2 } as const;

/**
 * The appearance last handed to the host (`setColorScheme`), so NSH's Windows 11 caption
 * buttons (minimize / maximize / close) draw light glyphs on OwlCommander's dark chrome and dark
 * glyphs on its light chrome, whatever the OS theme is. `null` until first synced.
 */
export const nativeAppearance = signal<"light" | "dark" | null>(null);

/** OwlCommander's resolved theme → the host surface appearance. */
export function resolvedNativeAppearance(): "light" | "dark" {
  return tokens().dark ? "dark" : "light";
}

/** Outer padding around the dock/pane area — identical in Rounded and Square modes. */
export const DOCK_OUTER_PADDING = 6;

/**
 * Visible gap between two adjacent card borders (LeftDock card ↔ center pane, center pane ↔
 * Preview card, center pane ↔ BottomDock). Odd, so a 1px resize line can sit exactly centered.
 */
export const DOCK_VISIBLE_GAP = 9;

/**
 * Geometry of a dock resize handle whose neighbours already contribute `lead` px (before the
 * handle) and `trail` px (after it) of transparent inset to the visible gap: the handle fills
 * the rest of `DOCK_VISIBLE_GAP`, and its 1px line sits at its middle, so the space from each
 * card border to the line is identical (`(DOCK_VISIBLE_GAP - 1) / 2` on both sides).
 */
export function dockHandleGeometry(lead: number, trail: number) {
  const thickness = DOCK_VISIBLE_GAP - lead - trail;
  const lineOffset = (DOCK_VISIBLE_GAP - 1) / 2 - lead;
  return { thickness, lineOffset };
}
export const density = signal<Density>("default");
export const keymapProfile = signal<KeymapProfile>("windows");

// Typography & Icon Appearance settings
export const uiFontSize = signal<number>(12);
export const cjkFont = signal<string>("Microsoft YaHei UI");
export const latinFont = signal<string>("Segoe UI");
export const latinFollowCjk = signal<boolean>(false);
export const monoFont = signal<string>("HelixMono");
export const activeSansFont = computed(() =>
  buildSansFont(cjkFont(), latinFont(), latinFollowCjk()),
);
export const activeMonoFont = computed(() => buildMonoFont(monoFont()));

export function uiFs(base: number): number {
  return Math.max(10, Math.round(base + (uiFontSize() - 12)));
}

// ---- Compact metadata columns in multi-pane mode ----
/** Horizontal padding of Type / Size / Modified cells and headers when panes are split. */
export const COMPACT_COL_PAD = 1;
/** Standard horizontal padding of metadata cells and headers in single-pane mode. */
export const DEFAULT_COL_PAD = 8;

/** True while more than one file pane is visible (dual / split layouts). */
export function isCompactPaneColumns(): boolean {
  return paneMode() !== "single" && allPaneIds().length > 1;
}

function fitTextW(chars: number, fontSize: number): number {
  // ~0.62em per glyph covers HelixMono / Segoe UI semibold digits and caps.
  return Math.ceil(chars * fontSize * 0.62);
}

/** Header needs: label + 4px gap + 18px sort badge. */
function headerFitW(label: string): number {
  return fitTextW(label.length, uiFs(12)) + 4 + 18;
}

/**
 * Tight content-fitted width for a metadata column in multi-pane mode:
 * `FOLDER` badge (5px pad + 1px border each side), `123.4 KB`, `Nov 08 17:21`,
 * plus `COMPACT_COL_PAD` on both sides. Never narrower than its header.
 */
export function compactColumnWidth(col: "type" | "size" | "modified"): number {
  const fs = uiFs(12);
  const content =
    col === "type"
      ? fitTextW(6, 11) + 12
      : col === "size"
        ? fitTextW(8, fs)
        : fitTextW(12, fs);
  const header = headerFitW(col === "type" ? "Type" : col === "size" ? "Size" : "Modified");
  return Math.max(content, header) + 2 * COMPACT_COL_PAD;
}

export function bumpUiFontSize(delta: number) {
  uiFontSize.update((v) => Math.max(12, Math.min(22, Math.round(v + delta))));
  schedulePersistSettings();
}

export const iconScale = signal<"small" | "normal" | "large">("normal");
export const iconStroke = signal<IconStrokeWeight>("regular");
export const iconCap = signal<IconLineCap>("round");
export const folderIconStyle = signal<FolderIconStyle>("filled");
export const fileBadgeStyle = signal<FileBadgeStyle>("band");
export const showFileIcons = signal<boolean>(true);
export const rowStripes = signal<boolean>(false);
export const showPaneGridLines = signal<boolean>(false);

// Owl companion settings
export const showOwlCompanion = signal<boolean>(true);
export const owlHuffed = signal<boolean>(false);
export const owlFlyToTarget = signal<boolean>(true);
export const owlBubbleNotifications = signal<boolean>(true);
export const owlBubbleCountdown = signal<boolean>(true);

// Behavior settings (Mouse, Safety, Startup)
export const paneClickMode = signal<PaneClickMode>("select");
export const crossPaneDragMode = signal<CrossPaneDragMode>("copy");
export const middleClickFolder = signal<MiddleClickFolderMode>("new_tab");
export const deleteAskFirst = signal<boolean>(false);
export const confirmCloseBusy = signal<boolean>(true);
export const toastOnDone = signal<boolean>(true);
export const launchPrivileges = signal<LaunchPrivilegesMode>("standard");
export const restoreSession = signal<boolean>(true);
export const confirmDelete = signal<boolean>(true);

// Tooltip hover delay (temporary tuning control in Settings → Behavior).
export const DEFAULT_TOOLTIP_DELAY_MS = 500;
export const TOOLTIP_DELAY_MIN_MS = 100;
export const TOOLTIP_DELAY_MAX_MS = 1500;
export const tooltipDelayMs = signal<number>(DEFAULT_TOOLTIP_DELAY_MS);
export function clampTooltipDelayMs(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_TOOLTIP_DELAY_MS;
  return Math.max(TOOLTIP_DELAY_MIN_MS, Math.min(TOOLTIP_DELAY_MAX_MS, Math.round(v)));
}
export const foldersFirst = signal<boolean>(true);
export const doubleClickOpen = signal<boolean>(true);

// Menus settings (System menu gate + customizable context menu scheme)
export const showSystemShellMenu = signal<boolean>(false);
export const showRowQuickActions = signal<boolean>(true);
export const showContextSplitVerbs = signal<boolean>(true);
export const showContextArchiveVerbs = signal<boolean>(true);
export const contextMenuItems = signal<ContextMenuSchemeItem[]>(
  DEFAULT_CONTEXT_MENU_ITEMS.map((it) => ({ ...it })),
);

// Keybindings custom overrides
export const customKeybindings = signal<Record<string, string>>({});

// Advanced & yazi.toml [mgr] settings
export const yaziSortBy = signal<YaziSortBy>("natural");
export const yaziSortReverse = signal<boolean>(false);
export const yaziLinemode = signal<YaziLinemode>("size");
export const defaultPackFormat = signal<"ZIP" | "TAR.GZ" | "7Z">("ZIP");
export const defaultChecksumAlgo = signal<"SHA-256" | "MD5" | "CRC32">(
  "SHA-256",
);
export const defaultSplitChunkMb = signal<number>(10);
export const workerCount = signal<number>(4);
export const previewByteLimitKb = signal<number>(256);
export const showTelemetryBar = signal<boolean>(true);

// Window viewport size (updated by App.tsx root View onLayout)
export const windowViewport = signal<{ width: number; height: number }>({
  width: 1440,
  height: 900,
});

export function setWindowViewport(width: number, height: number) {
  const w = Math.max(320, Math.round(width));
  const h = Math.max(240, Math.round(height));
  const cur = windowViewport();
  if (Math.abs(cur.width - w) < 2 && Math.abs(cur.height - h) < 2) return;
  windowViewport.set({ width: w, height: h });
  followOwlPerch();
}

// 1:1 Owl Companion state machine (exact parity with owl_companion.rs & main.rs:18745-18960)
export const owlMode = signal<OwlMode>("home");
export const owlPerch = signal<OwlPerchId>("home");
export const owlMood = signal<OwlMood>("calm");
export const owlStreak = signal<number>(0);
export const owlBank = signal<number>(0);
export const owlPerchRects = signal<Partial<Record<OwlPerchId, OwlPerchRect>>>({});
export const owlFlight = signal<OwlFlight | null>(null);
export const owlBubble = signal<OwlBubbleData | null>(null);
export const owlBubbleLife = signal<number>(1);
export const owlPos = signal<OwlPoint | null>({ x: 1316, y: 899 });
export const owlPose = signal<OwlPose>(defaultOwlPose());

let owlLastClickAt: number | null = null;
let owlSaid: [boolean, boolean] = [false, false];
let owlLastMove = "";
let owlMoveAnim: { name: string; t0: number } | null = null;
let owlBlinkUntil: number | null = null;
let owlPupilTarget: [number, number] | null = null;
let owlLeaveAt: { at: number; edgeX: number } | null = null;
let owlPendingGreet: { text: string; pose: string; ttlMs: number } | null = null;
let owlOpeningBubble: {
  text: string;
  ttlMs: number;
  at: number;
} | null = null;
let owlTickTimer: number | undefined;
let owlIdleLoopTimer: number | undefined;
let owlBubbleSeq = 1;

function fallbackPerchPoint(perch: OwlPerchId): OwlPoint {
  const { width: vw, height: vh } = windowViewport();
  switch (perch) {
    case "titlebar":
      return { x: Math.max(120, vw - 310), y: 37 };
    case "drives":
      return { x: 190, y: Math.min(vh - 160, 420) };
    case "pane":
      return { x: Math.round(vw * 0.45), y: 108 };
    case "home":
    default:
      return { x: Math.max(120, vw - 92), y: vh - 1 };
  }
}

export function resolveOwlPerchPoint(perch: OwlPerchId): OwlPoint {
  const r = owlPerchRects()[perch];
  if (r && r.w > 0 && r.h > 0) {
    // Feet anchored horizontally centered, 1px above the bar's bottom edge (`owl_companion.rs:104-107`)
    return { x: r.x + r.w / 2, y: r.y + r.h - 1 };
  }
  return fallbackPerchPoint(perch);
}

function followOwlPerch() {
  const f = owlFlight();
  const here = resolveOwlPerchPoint(owlPerch());
  if (f && !f.exit) {
    owlFlight.set({ ...f, to: here });
    return;
  }
  const m = owlMode();
  if (!f && (m === "home" || m === "perched")) {
    const cur = owlPos();
    if (!cur || Math.abs(cur.x - here.x) > 0.5 || Math.abs(cur.y - here.y) > 0.5) {
      owlPos.set(here);
    }
  }
}

export function registerOwlPerch(perch: OwlPerchId, rect: OwlPerchRect) {
  if (rect.w <= 0 || rect.h <= 0) return;
  const prev = owlPerchRects()[perch];
  if (
    prev &&
    Math.abs(prev.x - rect.x) < 1 &&
    Math.abs(prev.y - rect.y) < 1 &&
    Math.abs(prev.w - rect.w) < 1 &&
    Math.abs(prev.h - rect.h) < 1
  ) {
    return;
  }
  owlPerchRects.update((m) => ({ ...m, [perch]: rect }));
  if (owlPerch() === perch) {
    followOwlPerch();
  }
}

export function unregisterOwlPerch(perch: OwlPerchId) {
  owlPerchRects.update((m) => {
    if (!m[perch]) return m;
    const next = { ...m };
    delete next[perch];
    return next;
  });
}

function playOwlMove(name: string, now: number = Date.now()) {
  owlMoveAnim = { name, t0: now };
  ensureOwlTickLoop();
}

export function owlSay(
  text: string,
  ttlMs = 1400,
  now: number = Date.now(),
) {
  const cur = owlBubble();
  if (cur && !cur.say) return;
  owlBubble.set({
    id: `owl-say-${owlBubbleSeq++}`,
    title: text,
    tone: "info",
    say: true,
    leftMs: ttlMs,
    openedAt: now,
    pausedSince: null,
    pausedTotal: 0,
  });
  owlBubbleLife.set(1);
  ensureOwlTickLoop();
}

export function dismissOwlBubble() {
  owlBubble.set(null);
  owlBubbleLife.set(0);
}

export function setOwlBubbleHovered(hovered: boolean, now: number = Date.now()) {
  const b = owlBubble();
  if (!b) return;
  if (hovered && b.pausedSince === null) {
    owlBubble.set({ ...b, pausedSince: now });
  } else if (!hovered && b.pausedSince !== null) {
    owlBubble.set({
      ...b,
      pausedTotal: b.pausedTotal + Math.max(0, now - b.pausedSince),
      pausedSince: null,
    });
  }
}

function setOwlPoseIfChanged(next: OwlPose): void {
  if (!owlPoseEqual(owlPose(), next)) {
    owlPose.set(next);
  }
}

function owlNeedsAnimation(): boolean {
  const b = owlBubble();
  const activeBubble =
    b !== null && Number.isFinite(b.leftMs) && b.pausedSince === null;
  if (
    owlFlight() !== null ||
    owlMoveAnim !== null ||
    owlBlinkUntil !== null ||
    owlLeaveAt !== null ||
    owlOpeningBubble !== null ||
    activeBubble
  ) {
    return true;
  }
  return !isOwlPoseIdle(owlPose()) && owlMood() === "calm" && owlPupilTarget === null;
}

function computeCurrentOwlPose(now: number): OwlPose {
  const p = defaultOwlPose();
  const mood = owlMood();
  if (mood === "annoyed") {
    p.brow = 0.55;
  } else if (mood === "angry") {
    p.brow = 1;
    p.eyeAngry = true;
    p.pupilScale = 0.8;
  }
  if (owlPupilTarget) {
    p.pupil = [owlPupilTarget[0], owlPupilTarget[1]];
  }
  if (owlBlinkUntil !== null) {
    const left = Math.max(0, owlBlinkUntil - now);
    const t = Math.max(0, Math.min(1, 1 - left / 150));
    const lid = Math.min(t * 2, 1, (1 - t) * 2);
    p.lidL = Math.max(p.lidL, lid);
    p.lidR = Math.max(p.lidR, lid);
  }
  if (owlMoveAnim) {
    const dur = moveDurMs(owlMoveAnim.name);
    const t = Math.max(0, Math.min(1, (now - owlMoveAnim.t0) / dur));
    applyMovePose(owlMoveAnim.name, t, p);
  }
  const f = owlFlight();
  if (f) {
    const ms = Math.max(0, now - f.t0);
    const r = flapDeg((ms / f.flapMs) % 1);
    p.wingL = r;
    p.wingR = r;
    p.wingScale = 1;
    p.wingOpacity = Math.max(0, Math.min(1, ms / 120));
    p.lidL = 0;
    p.lidR = 0;
  }
  const m = owlMode();
  if (m === "hidden" || (!showOwlCompanion() && m !== "leaving")) {
    p.opacity = 0;
  }
  return p;
}

export function beginOwlExitFlight(
  edgeX: number,
  angry: boolean,
  now: number = Date.now(),
) {
  if (!angry) {
    dismissOwlBubble();
  }
  const from = owlPos();
  if (!from) {
    owlMode.set("hidden");
    owlFlight.set(null);
    return;
  }
  const to: OwlPoint = { x: edgeX, y: Math.max(60, from.y - 90) };
  const { c1, c2 } = buildFlightArc(from, to);
  batch(() => {
    owlFlight.set({
      from,
      c1,
      c2,
      to,
      t0: now,
      durMs: angry ? 650 : 800,
      exit: true,
      accel: angry,
      flapMs: angry ? 180 : 260,
    });
    owlMode.set("leaving");
  });
  playOwlMove("takeoff", now);
  owlPose.set(computeCurrentOwlPose(now));
  ensureOwlTickLoop();
}

export function flyOwlTo(
  target: OwlPerchId,
  opts?: { instant?: boolean; fromPoint?: OwlPoint; now?: number },
) {
  const now = opts?.now ?? Date.now();
  const to = resolveOwlPerchPoint(target);
  if (opts?.instant || !showOwlCompanion()) {
    batch(() => {
      owlFlight.set(null);
      owlBank.set(0);
      owlPerch.set(target);
      owlPos.set(to);
      owlMode.set(target === "home" ? "home" : "perched");
    });
    owlPose.set(computeCurrentOwlPose(now));
    return;
  }
  const from = opts?.fromPoint ?? owlPos() ?? resolveOwlPerchPoint(owlPerch());
  const { c1, c2, dist } = buildFlightArc(from, to);
  if (dist < 2) {
    batch(() => {
      owlFlight.set(null);
      owlBank.set(0);
      owlPerch.set(target);
      owlPos.set(to);
      owlMode.set(target === "home" ? "home" : "perched");
    });
    playOwlMove("land", now);
    owlPose.set(computeCurrentOwlPose(now));
    return;
  }
  const flapMs = 240 + Math.floor(Math.random() * 120);
  batch(() => {
    owlPerch.set(target);
    owlPos.set(from);
    owlFlight.set({
      from,
      c1,
      c2,
      to,
      t0: now,
      durMs: flightDurMs(dist),
      exit: false,
      accel: false,
      flapMs,
    });
    owlMode.set("flying");
  });
  playOwlMove("takeoff", now);
  owlPose.set(computeCurrentOwlPose(now));
  ensureOwlTickLoop();
}

export function setOwlCompanionEnabled(
  enabled: boolean,
  now: number = Date.now(),
) {
  if (enabled) {
    const truce = owlHuffed();
    const home = resolveOwlPerchPoint("home");
    const vw = windowViewport().width;
    const spawn: OwlPoint = {
      x: Math.max(vw + 60, home.x + 120),
      y: Math.max(60, home.y - 140),
    };
    owlLeaveAt = null;
    owlOpeningBubble = null;
    owlLastClickAt = null;
    owlSaid = [false, false];
    owlPendingGreet = {
      text: truce
        ? t("…Fine. Truce.")
        : t("Hoo! I'll keep you posted."),
      pose: truce ? "bow" : "wave",
      ttlMs: 2200,
    };
    batch(() => {
      showOwlCompanion.set(true);
      owlHuffed.set(false);
      owlStreak.set(0);
      owlMood.set("calm");
    });
    flyOwlTo("home", { fromPoint: spawn, now });
    schedulePersistSettings();
  } else {
    owlPendingGreet = null;
    owlOpeningBubble = null;
    owlLeaveAt = null;
    showOwlCompanion.set(false);
    const cur = owlPos();
    const vw = windowViewport().width;
    const edgeX = cur && cur.x <= vw / 2 ? -80 : vw + 80;
    if (cur) {
      beginOwlExitFlight(edgeX, false, now);
    } else {
      owlMode.set("hidden");
    }
    schedulePersistSettings();
  }
}

export function clickOwl(now: number = Date.now()): boolean {
  if (!showOwlCompanion() || owlMode() === "leaving") return false;
  const quick = owlLastClickAt !== null && now - owlLastClickAt < 700;
  const nextStreak = quick ? owlStreak() + 1 : 1;
  owlLastClickAt = now;
  const nextMood = moodForStreak(nextStreak);
  batch(() => {
    owlStreak.set(nextStreak);
    owlMood.set(nextMood);
  });

  if (nextStreak >= 16) {
    // Huff exit: stomp + shout -> 700ms pause -> accelerated off-screen exit flight
    owlPendingGreet = null;
    owlOpeningBubble = null;
    const cur = owlPos();
    const vw = windowViewport().width;
    const edgeX = cur ? (cur.x > vw / 2 ? vw + 80 : -80) : vw + 80;
    batch(() => {
      owlMode.set("leaving");
      owlHuffed.set(true);
      showOwlCompanion.set(false);
    });
    playOwlMove("stomp", now);
    owlSay(t("That's it. I'm out!"), 2400, now);
    owlLeaveAt = { at: now + 700, edgeX };
    owlPose.set(computeCurrentOwlPose(now));
    schedulePersistSettings();
    ensureOwlTickLoop();
    return true;
  }

  const m = owlMode();
  if (m !== "home" && m !== "perched") {
    owlPose.set(computeCurrentOwlPose(now));
    return false;
  }

  if (nextMood === "angry") {
    if (!owlSaid[1]) {
      owlSaid[1] = true;
      owlSay(t("Stop it!"), 1400, now);
    }
    playOwlMove("stomp", now);
  } else if (nextMood === "annoyed") {
    if (!owlSaid[0]) {
      owlSaid[0] = true;
      owlSay(t("Hoo… easy."), 1400, now);
    }
    playOwlMove("huff", now);
  } else {
    const mv = pickMove(CLICK_MOVE_POOL, owlLastMove);
    owlLastMove = mv;
    playOwlMove(mv, now);
  }
  owlPose.set(computeCurrentOwlPose(now));
  ensureOwlTickLoop();
  return false;
}

export function coolDownOwl(now: number = Date.now()): boolean {
  if (owlStreak() === 0) return false;
  if (owlLastClickAt === null || now - owlLastClickAt >= 2500) {
    const was = owlMood();
    owlSaid = [false, false];
    batch(() => {
      owlStreak.set(0);
      owlMood.set("calm");
    });
    if (was !== "calm" && owlMode() !== "leaving" && owlMode() !== "hidden") {
      playOwlMove("phew", now);
    }
    owlPose.set(computeCurrentOwlPose(now));
    return true;
  }
  return false;
}

export function updateOwlPointer(x: number, y: number) {
  if (!showOwlCompanion() || owlMode() === "flying" || owlMode() === "leaving") {
    if (owlPupilTarget !== null) {
      owlPupilTarget = null;
      setOwlPoseIfChanged(computeCurrentOwlPose(Date.now()));
    }
    return;
  }
  const pos = owlPos();
  if (!pos) return;
  const hx = pos.x;
  const hy = pos.y - OWL_H * 0.62;
  const dx = x - hx;
  const dy = y - hy;
  const d = Math.hypot(dx, dy);
  if (d < 140) {
    const k = Math.min(1, d / 60) * 10;
    const nextPx = Math.round(((dx / Math.max(1, d)) * k) * 4) / 4;
    const nextPy = Math.round(((dy / Math.max(1, d)) * k * 0.8) * 4) / 4;
    if (
      owlPupilTarget &&
      owlPupilTarget[0] === nextPx &&
      owlPupilTarget[1] === nextPy
    ) {
      return;
    }
    owlPupilTarget = [nextPx, nextPy];
    setOwlPoseIfChanged(computeCurrentOwlPose(Date.now()));
  } else if (owlPupilTarget !== null) {
    owlPupilTarget = null;
    setOwlPoseIfChanged(computeCurrentOwlPose(Date.now()));
  }
}

export function stepOwl(now: number = Date.now()): boolean {
  followOwlPerch();

  // Angry exit: 700ms stomp finished -> take off!
  if (owlLeaveAt && now >= owlLeaveAt.at) {
    const edgeX = owlLeaveAt.edgeX;
    owlLeaveAt = null;
    beginOwlExitFlight(edgeX, true, now);
  }

  // 120ms settle after landing -> open greeting bubble
  if (owlOpeningBubble && now >= owlOpeningBubble.at) {
    const { text, ttlMs } = owlOpeningBubble;
    owlOpeningBubble = null;
    owlSay(text, ttlMs, now);
  }

  // Advance cubic Bézier flight
  const f = owlFlight();
  if (f) {
    const rawT = Math.max(0, Math.min(1, (now - f.t0) / f.durMs));
    const e = f.accel ? rawT * rawT : cosineEase(rawT);
    const x = cubicBezier(f.from.x, f.c1.x, f.c2.x, f.to.x, e);
    const y = cubicBezier(f.from.y, f.c1.y, f.c2.y, f.to.y, e);
    const prev = owlPos() ?? f.from;
    const vx = Math.max(-12, Math.min(12, (x - prev.x) * 1.6));
    const nextBank = owlBank() + (vx - owlBank()) * 0.2;

    if (rawT >= 1) {
      batch(() => {
        owlFlight.set(null);
        owlBank.set(0);
        if (f.exit) {
          owlPos.set(null);
          owlMode.set("hidden");
          dismissOwlBubble();
        } else {
          owlPos.set({ x: f.to.x, y: f.to.y });
          owlMode.set(owlPerch() === "home" ? "home" : "perched");
        }
      });
      if (!f.exit) {
        playOwlMove("land", now);
        if (owlPendingGreet) {
          const g = owlPendingGreet;
          owlPendingGreet = null;
          playOwlMove(g.pose, now);
          owlOpeningBubble = { text: g.text, ttlMs: g.ttlMs, at: now + 120 };
        }
      }
    } else {
      batch(() => {
        owlBank.set(nextBank);
        owlPos.set({ x, y });
      });
    }
  }

  if (owlBlinkUntil !== null && now >= owlBlinkUntil) {
    owlBlinkUntil = null;
  }
  if (owlMoveAnim && now - owlMoveAnim.t0 > moveDurMs(owlMoveAnim.name)) {
    owlMoveAnim = null;
  }

  const b = owlBubble();
  if (b) {
    if (bubbleExpired(b, now)) {
      dismissOwlBubble();
    } else {
      owlBubbleLife.set(bubbleLife(b, now));
    }
  }

  setOwlPoseIfChanged(computeCurrentOwlPose(now));
  return owlNeedsAnimation();
}

function ensureOwlTickLoop() {
  if (owlTickTimer !== undefined || !owlNeedsAnimation()) return;
  owlTickTimer = setInterval(() => {
    const busy = stepOwl(Date.now());
    if (!busy && owlTickTimer !== undefined) {
      clearInterval(owlTickTimer);
      owlTickTimer = undefined;
    }
  }, 16);
}

let owlNextBlinkAt = Date.now() + 3500;
let owlNextRestAt = Date.now() + 45000;

export function startOwlIdleLoop() {
  if (owlIdleLoopTimer !== undefined) return;
  owlIdleLoopTimer = setInterval(() => {
    const now = Date.now();
    coolDownOwl(now);
    if (!showOwlCompanion() || owlMode() === "hidden" || owlMode() === "leaving") {
      return;
    }
    if (now >= owlNextBlinkAt && owlFlight() === null) {
      owlBlinkUntil = now + 150;
      owlNextBlinkAt = now + 3000 + Math.floor(Math.random() * 4000);
      ensureOwlTickLoop();
    }
    if (
      now >= owlNextRestAt &&
      owlFlight() === null &&
      owlBubble() === null &&
      owlStreak() === 0
    ) {
      owlNextRestAt = now + 45000 + Math.floor(Math.random() * 45000);
      if (owlFlyToTarget() && Math.random() < 0.35) {
        const order: OwlPerchId[] = ["titlebar", "pane", "drives", "home"];
        const available = order.filter(
          (p) =>
            p !== owlPerch() &&
            (p === "home" || p === "titlebar" || Boolean(owlPerchRects()[p])),
        );
        if (available.length > 0) {
          const next = available[Math.floor(Math.random() * available.length)];
          flyOwlTo(next, { now });
          return;
        }
      }
      const restMoves = ["tilt", "look", "ruffle", "stretch"];
      const mv = pickMove(restMoves, owlLastMove);
      owlLastMove = mv;
      playOwlMove(mv, now);
    }
  }, 500);
}

export function resetOwlStateForTest() {
  if (owlTickTimer !== undefined) {
    clearInterval(owlTickTimer);
    owlTickTimer = undefined;
  }
  owlLastClickAt = null;
  owlSaid = [false, false];
  owlLastMove = "";
  owlMoveAnim = null;
  owlBlinkUntil = null;
  owlPupilTarget = null;
  owlLeaveAt = null;
  owlPendingGreet = null;
  owlOpeningBubble = null;
  batch(() => {
    showOwlCompanion.set(true);
    owlHuffed.set(false);
    owlMode.set("home");
    owlPerch.set("home");
    owlMood.set("calm");
    owlStreak.set(0);
    owlBank.set(0);
    owlFlight.set(null);
    owlBubble.set(null);
    owlBubbleLife.set(0);
    owlPos.set(resolveOwlPerchPoint("home"));
    owlPose.set(defaultOwlPose());
  });
}

export function currentVariantKey(): string {
  return `${themeFamilyId()}:${colorMode()}`;
}

export function setTokenOverride(key: string, hex: string): boolean {
  const clean = hex.trim();
  if (!isValidHexColor(clean)) return false;
  const vk = currentVariantKey();
  themeOverrides.update((prev) => ({
    ...prev,
    [vk]: { ...(prev[vk] ?? {}), [key]: clean.toLowerCase() },
  }));
  schedulePersistSettings();
  return true;
}

export function clearTokenOverride(key: string) {
  const vk = currentVariantKey();
  themeOverrides.update((prev) => {
    const existing = { ...(prev[vk] ?? {}) };
    delete existing[key];
    return { ...prev, [vk]: existing };
  });
  schedulePersistSettings();
}

export function clearAllVariantOverrides() {
  const vk = currentVariantKey();
  themeOverrides.update((prev) => {
    const next = { ...prev };
    delete next[vk];
    return next;
  });
  schedulePersistSettings();
  pushToast("Cleared token overrides", vk, "ok");
}

export function exportThemeJson(): string {
  const vk = currentVariantKey();
  return JSON.stringify(
    {
      schema: "owlcommander-theme-v1",
      familyId: themeFamilyId(),
      colorMode: colorMode(),
      overrides: themeOverrides()[vk] ?? {},
    },
    null,
    2,
  );
}

export function importThemeJson(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return false;
    batch(() => {
      if (typeof parsed.familyId === "string") themeFamilyId.set(parsed.familyId);
      if (parsed.colorMode === "light" || parsed.colorMode === "dark") {
        colorMode.set(parsed.colorMode);
      }
      if (parsed.overrides && typeof parsed.overrides === "object") {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed.overrides)) {
          if (typeof v === "string" && isValidHexColor(v)) {
            clean[k] = v.trim().toLowerCase();
          }
        }
        const vk = `${themeFamilyId()}:${colorMode()}`;
        themeOverrides.update((prev) => ({ ...prev, [vk]: clean }));
      }
    });
    schedulePersistSettings();
    return true;
  } catch {
    return false;
  }
}

export function toggleContextMenuItem(id: string) {
  contextMenuItems.update((items) =>
    items.map((it) => (it.id === id ? { ...it, enabled: !it.enabled } : it)),
  );
  schedulePersistSettings();
}

export function moveContextMenuItem(id: string, delta: -1 | 1) {
  contextMenuItems.update((items) => {
    const idx = items.findIndex((it) => it.id === id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= items.length) return items;
    const next = [...items];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    return next;
  });
  schedulePersistSettings();
}

let customSepSeq = 10;
export function insertContextMenuSeparatorAfter(id: string) {
  contextMenuItems.update((items) => {
    const idx = items.findIndex((it) => it.id === id);
    if (idx < 0) return items;
    const next = [...items];
    next.splice(idx + 1, 0, {
      id: `sep-user-${customSepSeq++}`,
      kind: "separator",
      label: "Separator",
      category: "Separator",
      scope: "all",
      enabled: true,
    });
    return next;
  });
  schedulePersistSettings();
}

export function deleteContextMenuItem(id: string) {
  contextMenuItems.update((items) => items.filter((it) => it.id !== id));
  schedulePersistSettings();
}

export function resetContextMenuItems() {
  contextMenuItems.set(DEFAULT_CONTEXT_MENU_ITEMS.map((it) => ({ ...it })));
  schedulePersistSettings();
  pushToast("Reset context menu scheme to defaults", undefined, "ok");
}

export function setCustomKeybinding(actionId: string, chord: string) {
  const clean = chord.trim();
  customKeybindings.update((prev) => {
    const next = { ...prev };
    if (!clean) {
      delete next[actionId];
    } else {
      next[actionId] = clean;
    }
    return next;
  });
  schedulePersistSettings();
}

export function resetCustomKeybindings() {
  customKeybindings.set({});
  schedulePersistSettings();
  pushToast("Reset custom keybindings", undefined, "ok");
}

export function applyYaziMgrToPanes() {
  const sortMap: Record<YaziSortBy, SortKey> = {
    alphabetical: "name",
    natural: "name",
    mtime: "modified",
    btime: "created",
    size: "size",
    extension: "ext",
  };
  const key = sortMap[yaziSortBy()] ?? "name";
  const dir: SortDir = yaziSortReverse() ? "desc" : "asc";
  batch(() => {
    for (const pid of allPaneIds()) {
      updatePane(pid, (p) => ({
        ...p,
        sortKey: key,
        sortDir: dir,
      }));
    }
  });
  if (backendLive()) {
    backend
      .saveYaziMgrConfig({
        showHidden: showHidden(),
        sortDirFirst: foldersFirst(),
        sortBy: yaziSortBy(),
        sortReverse: yaziSortReverse(),
        linemode: yaziLinemode(),
      })
      .catch(() => {});
  }
  schedulePersistSettings();
}

export async function reloadYaziConfiguration() {
  if (backendLive()) {
    try {
      const cfg = await backend.loadYaziMgrConfig();
      batch(() => {
        showHidden.set(Boolean(cfg.showHidden));
        foldersFirst.set(Boolean(cfg.sortDirFirst));
        if (
          ["alphabetical", "natural", "mtime", "btime", "size", "extension"].includes(
            cfg.sortBy,
          )
        ) {
          yaziSortBy.set(cfg.sortBy as YaziSortBy);
        }
        yaziSortReverse.set(Boolean(cfg.sortReverse));
        if (["size", "mtime", "none"].includes(cfg.linemode)) {
          yaziLinemode.set(cfg.linemode as YaziLinemode);
        }
      });
      applyYaziMgrToPanes();
      refreshAllVisiblePanes();
      pushToast("Reloaded yazi.toml & configuration", bridgeInfo()?.yaziTomlPath, "ok");
      addLog("[config] Reloaded yazi.toml [mgr] configuration");
      return;
    } catch (err) {
      pushToast(
        "Reload failed",
        err instanceof Error ? err.message : String(err),
        "danger",
      );
      return;
    }
  }
  pushToast("Reloaded configuration", "In-memory session settings applied", "ok");
}

export function openConfigDirectory() {
  if (backendLive()) {
    backend
      .openConfigDir()
      .then((res) => pushToast("Opened Data Folder", res.path, "ok"))
      .catch((err) => pushToast("Cannot open Data Folder", err.message, "danger"));
  } else {
    pushToast("Data Folder", "%APPDATA%\\OwlCommander (offline mode)", "info");
  }
}

export function openKeymapFile() {
  if (backendLive()) {
    backend
      .openKeymap(false)
      .then((res) => pushToast("Opened keymap.toml", res.path, "ok"))
      .catch((err) => pushToast("Cannot open keymap.toml", err.message, "danger"));
  } else {
    pushToast("keymap.toml", "%APPDATA%\\OwlCommander\\keymap.toml", "info");
  }
}

export function buildDiagnosticsText(): string {
  const info = bridgeInfo();
  const deps = dependenciesStatus();
  return [
    `OwlCommander ${APP_VERSION} (Installer track ${INSTALLER_TRACK})`,
    `Platform: Windows ${info?.arch ?? "x64"} · NSH Desktop + owl-bridge`,
    `Bridge: ${backendLive() ? `Connected (PID ${info?.pid ?? "?"}, v${info?.version ?? APP_VERSION})` : "Offline (Mock mode)"}`,
    `STA COM Broker: ${backendLive() ? (info?.staBroker ?? "active") : "inactive"}`,
    `Config Dir: ${info?.configDir ?? "%APPDATA%\\OwlCommander"}`,
    `Theme: ${themeFamilyId()} (${colorMode()})`,
    `Keymap Profile: ${keymapProfile()}`,
    `Dependencies: ${deps.length > 0 ? deps.map((d) => `${d.id}=${d.available ? "ok" : "missing"}`).join(", ") : "not probed"}`,
  ].join("\n");
}

export function pokeOwl(movePerch = false) {
  if (movePerch) {
    const order: OwlPerchId[] = ["home", "titlebar", "drives", "pane"];
    const cur = owlPerch();
    const idx = order.indexOf(cur);
    const next = order[(idx + 1) % order.length];
    flyOwlTo(next);
  } else {
    clickOwl();
  }
}

export function resetSettingsPage(page: SettingsPage) {
  if (page === "appearance") {
    themeFamilyId.set("pure");
    colorMode.set("light");
    followSystemColor.set(false);
    surfaceTone.set("default");
    accentColor.set(null);
    activePaletteId.set("executive");
    themeOverrides.set({});
    roundedCorners.set(false);
    cornerRadius.set(CORNER_RADIUS_MIN);
    density.set("default");
    uiFontSize.set(12);
    cjkFont.set("Microsoft YaHei UI");
    latinFont.set("Segoe UI");
    latinFollowCjk.set(false);
    monoFont.set("HelixMono");
    iconScale.set("normal");
    iconStroke.set("regular");
    iconCap.set("round");
    folderIconStyle.set("filled");
    fileBadgeStyle.set("band");
    showFileIcons.set(true);
    rowStripes.set(false);
    showPaneGridLines.set(false);
    showOwlCompanion.set(true);
    owlFlyToTarget.set(true);
    owlBubbleNotifications.set(true);
    owlBubbleCountdown.set(true);
  } else if (page === "behavior") {
    paneMode.set("dual");
    paneClickMode.set("select");
    doubleClickOpen.set(true);
    crossPaneDragMode.set("copy");
    middleClickFolder.set("new_tab");
    deleteAskFirst.set(false);
    confirmCloseBusy.set(true);
    toastOnDone.set(true);
    pinPreview.set(false);
    launchPrivileges.set("standard");
    restoreSession.set(true);
    showHidden.set(false);
    confirmDelete.set(true);
    foldersFirst.set(true);
    tooltipDelayMs.set(DEFAULT_TOOLTIP_DELAY_MS);
  } else if (page === "menus") {
    showSystemShellMenu.set(false);
    showRowQuickActions.set(true);
    showContextSplitVerbs.set(true);
    showContextArchiveVerbs.set(true);
    contextMenuItems.set(DEFAULT_CONTEXT_MENU_ITEMS.map((it) => ({ ...it })));
  } else if (page === "keybindings") {
    keymapProfile.set("windows");
    customKeybindings.set({});
  } else if (page === "advanced") {
    showHidden.set(false);
    foldersFirst.set(true);
    yaziSortBy.set("natural");
    yaziSortReverse.set(false);
    yaziLinemode.set("size");
    defaultPackFormat.set("ZIP");
    defaultChecksumAlgo.set("SHA-256");
    defaultSplitChunkMb.set(10);
    workerCount.set(4);
    previewByteLimitKb.set(256);
    showTelemetryBar.set(true);
    applyYaziMgrToPanes();
  }
  schedulePersistSettings();
  pushToast(tf("Reset {page} settings to defaults", { page: t(page) }), undefined, "ok");
}

export const tokens = computed(() =>
  resolveTheme(
    themeFamilyId(),
    colorMode(),
    themeOverrides()[`${themeFamilyId()}:${colorMode()}`],
    surfaceTone(),
    accentColor(),
  ),
);

export const showSidebar = signal<boolean>(true);
export const showPreview = signal<boolean>(true);
export const showBottomDock = signal<boolean>(false);
export const showHidden = signal<boolean>(false);
export const pinPreview = signal<boolean>(false);
export const paneMode = signal<PaneMode>("dual");
export const bottomDockTab = signal<BottomDockTab>("tasks");

export const sidebarWidth = signal<number>(DEFAULT_SIDEBAR_W);
export const previewWidth = signal<number>(DEFAULT_PREVIEW_W);
export const bottomDockHeight = signal<number>(DEFAULT_BOTTOM_H);
export const activeDrag = signal<ActiveDrag | null>(null);

export const commandPaletteOpen = signal<boolean>(false);
export const settingsOpen = signal<boolean>(false);
export const settingsPage = signal<SettingsPage>("appearance");
export const quickLookOpen = signal<boolean>(false);
export const keymapHelpOpen = signal<boolean>(false);
export const newItemModal = signal<NewItemModalState | null>(null);
export const inlineRename = signal<InlineRenameState | null>(null);
export const activeDialog = signal<ActiveDialog | null>(null);

export const dirs = signal<Record<string, FsEntry[]>>(INITIAL_DIRS);
const undoStack = signal<Record<string, FsEntry[]>[]>([]);
const redoStack = signal<Record<string, FsEntry[]>[]>([]);
const realCanUndo = signal<boolean>(false);
const realCanRedo = signal<boolean>(false);

export const canUndo = computed(() =>
  backendLive() ? realCanUndo() : undoStack().length > 0,
);
export const canRedo = computed(() =>
  backendLive() ? realCanRedo() : redoStack().length > 0,
);

function pushUndoSnapshot() {
  const snap: Record<string, FsEntry[]> = {};
  const curr = dirs();
  for (const k of Object.keys(curr)) {
    snap[k] = curr[k].map((e) => ({ ...e }));
  }
  undoStack.update((s) => [...s.slice(-19), snap]);
  redoStack.set([]);
}

export function undoEdit() {
  if (backendLive()) {
    backend
      .undo()
      .then((res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        pushToast("Undo completed", res.message, "ok");
        addLog(`[ops] undo: ${res.message}`);
        refreshAllVisiblePanes();
      })
      .catch((err) => {
        pushToast("Nothing to undo", err.message, "info");
      });
    return;
  }
  const stack = undoStack();
  if (stack.length === 0) {
    pushToast("Nothing to undo", undefined, "info");
    return;
  }
  const prev = stack[stack.length - 1];
  const curr = dirs();
  batch(() => {
    redoStack.update((r) => [...r, curr]);
    undoStack.set(stack.slice(0, -1));
    dirs.set(prev);
  });
  pushToast("Undid last file operation", undefined, "ok");
  addLog("[ops] undo");
}

export function redoEdit() {
  if (backendLive()) {
    backend
      .redo()
      .then((res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        pushToast("Redo completed", res.message, "ok");
        addLog(`[ops] redo: ${res.message}`);
        refreshAllVisiblePanes();
      })
      .catch((err) => {
        pushToast("Nothing to redo", err.message, "info");
      });
    return;
  }
  const stack = redoStack();
  if (stack.length === 0) {
    pushToast("Nothing to redo", undefined, "info");
    return;
  }
  const next = stack[stack.length - 1];
  const curr = dirs();
  batch(() => {
    undoStack.update((u) => [...u, curr]);
    redoStack.set(stack.slice(0, -1));
    dirs.set(next);
  });
  pushToast("Redid file operation", undefined, "ok");
  addLog("[ops] redo");
}

export const clipboard = signal<{
  mode: "copy" | "cut";
  items: FsEntry[];
  sourceDir?: string;
} | null>(null);
export const tasks = signal<TaskItem[]>(INITIAL_TASKS);
export const activityLogs = signal<string[]>([
  "21:20:12 [shell] NSH hot-reload connected",
  "21:20:14 [theme] Applied Pure Original (light)",
  "21:20:16 [vfs] Ready",
]);
export const toasts = signal<ToastNotice[]>([]);

export const workspaceTabs = signal<WorkspaceTab[]>([
  {
    id: "ws-1",
    title: "OwlCommander",
    leftPath: "D:\\Projects\\OwlCommander",
    rightPath: "D:\\Projects\\OwlCommander\\app-nsh",
    paneMode: "dual",
    accent: "#2563eb",
  },
  {
    id: "ws-2",
    title: "docs & assets",
    leftPath: "D:\\Projects\\OwlCommander\\docs",
    rightPath: "C:\\Users\\demo\\Downloads",
    paneMode: "dual",
    accent: "#0d9488",
  },
  {
    id: "ws-3",
    title: "prod-web SFTP",
    leftPath: "sftp://prod-web@10.0.4.18/var/www/owl",
    rightPath: "D:\\Projects\\OwlCommander",
    paneMode: "single",
    accent: "#7c3aed",
  },
]);
export const activeWorkspaceTabId = signal<string>("ws-1");

let paneSeq = 3;
let splitSeq = 2;

export const panesMap = signal<Record<string, PaneState>>({
  "pane-1": makePaneState("pane-1", "D:\\Projects\\OwlCommander", "AGENTS.md"),
  "pane-2": makePaneState(
    "pane-2",
    "D:\\Projects\\OwlCommander\\app-nsh",
    "App.tsx",
  ),
});

export const paneLayout = signal<PaneLayoutNode>({
  kind: "split",
  id: "split-1",
  dir: "h",
  ratio: 0.5,
  first: { kind: "leaf", paneId: "pane-1" },
  second: { kind: "leaf", paneId: "pane-2" },
});

export const activePaneId = signal<string>("pane-1");

export function leafIdsOf(node: PaneLayoutNode): string[] {
  if (node.kind === "leaf") return [node.paneId];
  return [...leafIdsOf(node.first), ...leafIdsOf(node.second)];
}

export const allPaneIds = computed(() => leafIdsOf(paneLayout()));
export const paneCount = computed(() => allPaneIds().length);

export function getPaneState(paneId: string): PaneState {
  const map = panesMap();
  return (
    map[paneId] ??
    map[activePaneId()] ??
    Object.values(map)[0] ??
    makePaneState(paneId, "D:\\Projects\\OwlCommander")
  );
}

export function updatePane(paneId: string, fn: (p: PaneState) => PaneState) {
  panesMap.update((m) => {
    const existing = m[paneId];
    if (!existing) return m;
    return { ...m, [paneId]: fn(existing) };
  });
}

export const activePaneState = computed<PaneState>(() =>
  getPaneState(activePaneId()),
);

export function currentPath(pane: PaneState): string {
  return pane.path || "D:\\Projects\\OwlCommander";
}

export function entryFullPath(dirPath: string, entry: FsEntry): string {
  if (entry.binPath && dirPath.startsWith("trash://")) {
    return `trash://${entry.binPath}`;
  }
  if (entry.targetPath && dirPath.startsWith("search://")) {
    return entry.targetPath;
  }
  if (entry.id && (dirPath.startsWith("archive://") || isRemoteUrl(dirPath))) {
    return entry.id;
  }
  return joinPath(dirPath, entry.name);
}

export const windowMaximized = signal<boolean>(false);
export const openWithCache = signal<Record<string, OpenWithAppDto[]>>({});

export function loadOpenWithApps(filePath: string): void {
  const key = filePath.trim().toLowerCase();
  if (!key) return;
  if (!backendLive()) {
    if (!openWithCache()[key]) {
      openWithCache.update((prev) => ({
        ...prev,
        [key]: [
          { name: "Visual Studio Code", progId: "VSCode.File", invokeName: "Code.exe", isDefault: true },
          { name: "Notepad", progId: "Applications\\notepad.exe", invokeName: "notepad.exe", isDefault: false },
          { name: "Windows Terminal", progId: "WindowsTerminal", invokeName: "wt.exe", isDefault: false },
        ],
      }));
    }
    return;
  }
  backend
    .openWithList(filePath)
    .then((apps) => {
      openWithCache.update((prev) => ({ ...prev, [key]: apps ?? [] }));
    })
    .catch(() => {});
}

export function invokeOpenWithApp(
  filePath: string,
  app: OpenWithAppDto | null,
  opts?: { systemDialog?: boolean; makeDefault?: boolean },
): void {
  if (!backendLive()) {
    pushToast(
      opts?.systemDialog
        ? "Choose another app..."
        : `Open with ${app?.name ?? "Default"}`,
      filePath,
      "info",
    );
    return;
  }
  backend
    .openWithInvoke(
      filePath,
      app?.invokeName ?? "",
      Boolean(opts?.systemDialog),
      app?.progId,
      Boolean(opts?.makeDefault),
    )
    .then(() => {
      if (!opts?.systemDialog && app) {
        pushToast(tf("Opened with {name}", { name: app.name }), leafName(filePath), "ok");
      }
    })
    .catch((err) => {
      pushToast(
        "Open With failed",
        err instanceof Error ? err.message : String(err),
        "danger",
      );
    });
}

export function openTerminalInDir(
  dirPath: string,
  kind: "powershell" | "terminal" = "powershell",
): void {
  if (!backendLive()) {
    pushToast(
      kind === "terminal" ? "Open in Terminal" : "Open PowerShell Here",
      dirPath,
      "info",
    );
    return;
  }
  backend
    .openTerminal(dirPath, kind)
    .then(() => {
      pushToast(
        kind === "terminal" ? "Opened Windows Terminal" : "Opened PowerShell",
        dirPath,
        "ok",
      );
    })
    .catch((err) =>
      pushToast(
        "Terminal launch failed",
        err instanceof Error ? err.message : String(err),
        "danger",
      ),
    );
}

export function ejectDriveByPath(drivePath: string, label: string): void {
  if (!backendLive()) {
    drives.update((prev) => prev.filter((d) => d.path !== drivePath));
    pushToast("Ejected drive", label, "ok");
    return;
  }
  backend
    .ejectDrive(drivePath)
    .then(() => {
      pushToast("Safe to remove hardware", label, "ok");
      backend
        .listDrives()
        .then((next) => {
          if (next.length > 0) drives.set(next);
        })
        .catch(() => {});
    })
    .catch((err) =>
      pushToast(
        "Eject failed",
        err instanceof Error ? err.message : String(err),
        "danger",
      ),
    );
}

export const statusMsg = signal<string>("");
let statusMsgTimer: number | undefined;
export function setStatusMessage(msg: string) {
  statusMsg.set(msg);
  clearTimeout(statusMsgTimer);
  if (msg) {
    statusMsgTimer = setTimeout(() => {
      if (statusMsg() === msg) statusMsg.set("");
    }, 6000);
  }
}

export function setAppLanguage(code: LangCode) {
  setLang(code);
  schedulePersistSettings();
}

export async function syncFollowSystemTheme(): Promise<void> {
  if (!followSystemColor()) return;
  if (!backendLive()) {
    const mode = bridgeInfo()?.systemColorMode;
    if (mode === "dark" || mode === "light") {
      colorMode.set(mode);
    }
    return;
  }
  try {
    const res = await backend.getSystemTheme();
    if (followSystemColor() && (res.mode === "dark" || res.mode === "light")) {
      colorMode.set(res.mode);
    }
  } catch {
    const fallback = bridgeInfo()?.systemColorMode;
    if (fallback === "dark" || fallback === "light") {
      colorMode.set(fallback);
    }
  }
}

// --- Background Folder & Selected Folder Size Computation ---
const DIR_SIZE_TTL_MS = 30_000;
export const dirSizeCache = signal<
  Record<string, { bytes: number; ts: number }>
>({});
const dirSizeInFlight = new Set<string>();
let lastFolderSizeReq = "";
let lastSelectionSizeReq = "";

function normalizeSizeKey(p: string): string {
  return p.trim().replace(/\\+$/, "").toLowerCase();
}

function mockDirSizeRecursive(
  dirPath: string,
  allDirs: Record<string, FsEntry[]>,
  visited = new Set<string>(),
): number {
  const key = normalizeSizeKey(dirPath);
  if (visited.has(key)) return 0;
  visited.add(key);
  const directKey =
    allDirs[dirPath] !== undefined
      ? dirPath
      : Object.keys(allDirs).find((k) => normalizeSizeKey(k) === key);
  const list = directKey ? allDirs[directKey] ?? [] : [];
  let sum = 0;
  for (const e of list) {
    if (e.kind === "file") {
      sum += e.sizeBytes;
    } else {
      const sub = e.targetPath ?? joinPath(dirPath, e.name);
      sum += mockDirSizeRecursive(sub, allDirs, visited);
    }
  }
  return sum;
}

export function ensureFolderSize(path: string): {
  bytes: number;
  computing: boolean;
} {
  const trimmed = path.trim();
  if (!trimmed) return { bytes: 0, computing: false };
  const allDirs = dirs();
  if (!backendLive() || detectProvider(trimmed) !== "local") {
    return { bytes: mockDirSizeRecursive(trimmed, allDirs), computing: false };
  }
  const key = `folder:${normalizeSizeKey(trimmed)}`;
  const cached = dirSizeCache()[key];
  const now = Date.now();
  if (cached && now - cached.ts < DIR_SIZE_TTL_MS) {
    return { bytes: cached.bytes, computing: false };
  }
  if (!dirSizeInFlight.has(key) && lastFolderSizeReq !== key) {
    lastFolderSizeReq = key;
    dirSizeInFlight.add(key);
    backend
      .dirSize([trimmed], "folder")
      .then((res) => {
        if (!res.cancelled) {
          dirSizeCache.update((prev) => ({
            ...prev,
            [key]: { bytes: res.bytes, ts: Date.now() },
          }));
        }
      })
      .catch(() => {})
      .finally(() => {
        dirSizeInFlight.delete(key);
        if (lastFolderSizeReq === key) lastFolderSizeReq = "";
      });
  }
  return {
    bytes: cached?.bytes ?? 0,
    computing: !cached || dirSizeInFlight.has(key),
  };
}

export function ensureSelectionSize(pane: PaneState): {
  count: number;
  bytes: number;
  computing: boolean;
} {
  const base = currentPath(pane);
  const allDirs = dirs();

  // In Tree View, support selection at any depth via treeSelectedPath.
  if (pane.viewMode === "tree") {
    const tPath = treeSelectedPath()[pane.id];
    if (tPath) {
      const tRow = treeRowsForPane(pane).find(
        (r) => normalizeSizeKey(r.fullPath) === normalizeSizeKey(tPath),
      );
      if (tRow) {
        if (tRow.entry.kind === "file") {
          return { count: 1, bytes: tRow.entry.sizeBytes, computing: false };
        }
        const dirRes = ensureSelectedFoldersSize([tRow.fullPath], 0, 1, allDirs);
        return dirRes;
      }
    }
  }

  const list = sortedEntries(pane);
  const selected = list.filter((e) => pane.selectedNames.includes(e.name));
  if (selected.length === 0) {
    return { count: 0, bytes: 0, computing: false };
  }

  let fileBytes = 0;
  const folderPaths: string[] = [];
  for (const e of selected) {
    if (e.kind === "file") {
      fileBytes += e.sizeBytes;
    } else {
      folderPaths.push(entryFullPath(base, e));
    }
  }

  if (folderPaths.length === 0) {
    return { count: selected.length, bytes: fileBytes, computing: false };
  }

  return ensureSelectedFoldersSize(folderPaths, fileBytes, selected.length, allDirs);
}

let selectionSizeDebounceTimer: number | undefined;
let selectionSizePendingKey = "";

function ensureSelectedFoldersSize(
  folderPaths: string[],
  baseFileBytes: number,
  count: number,
  allDirs: Record<string, FsEntry[]>,
): { count: number; bytes: number; computing: boolean } {
  const localFolders = folderPaths.filter((p) => detectProvider(p) === "local");
  if (!backendLive() || localFolders.length === 0) {
    let sum = baseFileBytes;
    for (const fp of folderPaths) {
      sum += mockDirSizeRecursive(fp, allDirs);
    }
    return { count, bytes: sum, computing: false };
  }

  const key = `sel:${localFolders.map(normalizeSizeKey).sort().join("|")}`;
  const cached = dirSizeCache()[key];
  const now = Date.now();
  if (cached && now - cached.ts < DIR_SIZE_TTL_MS) {
    return { count, bytes: baseFileBytes + cached.bytes, computing: false };
  }
  if (!dirSizeInFlight.has(key) && lastSelectionSizeReq !== key && selectionSizePendingKey !== key) {
    if (selectionSizeDebounceTimer !== undefined) {
      clearTimeout(selectionSizeDebounceTimer);
      selectionSizeDebounceTimer = undefined;
    }
    selectionSizePendingKey = key;
    const foldersSnapshot = [...localFolders];
    selectionSizeDebounceTimer = setTimeout(() => {
      selectionSizeDebounceTimer = undefined;
      if (selectionSizePendingKey !== key) return;
      selectionSizePendingKey = "";
      if (dirSizeInFlight.has(key) || lastSelectionSizeReq === key) return;
      lastSelectionSizeReq = key;
      dirSizeInFlight.add(key);
      backend
        .dirSize(foldersSnapshot, "selection")
        .then((res) => {
          if (!res.cancelled) {
            dirSizeCache.update((prev) => ({
              ...prev,
              [key]: { bytes: res.bytes, ts: Date.now() },
            }));
          }
        })
        .catch(() => {})
        .finally(() => {
          dirSizeInFlight.delete(key);
          if (lastSelectionSizeReq === key) lastSelectionSizeReq = "";
        });
    }, 150);
  }
  return {
    count,
    bytes: baseFileBytes + (cached?.bytes ?? 0),
    computing: !cached || dirSizeInFlight.has(key) || selectionSizePendingKey === key,
  };
}

// --- Real File Tree View State (Recursive DFS, Lazy Loading, Chevron & Arrow Keys) ---
export interface TreeRowItem {
  entry: FsEntry;
  depth: number;
  parentPath: string;
  fullPath: string;
  expanded: boolean;
  loading: boolean;
}

export const expandedTreePaths = signal<
  Record<string, Record<string, boolean>>
>({});
export const treeLoadingPaths = signal<Record<string, boolean>>({});
export const treeSelectedPath = signal<Record<string, string>>({});

export function isTreeDirExpanded(paneId: string, fullPath: string): boolean {
  const map = expandedTreePaths()[paneId];
  return Boolean(map?.[normalizeSizeKey(fullPath)]);
}

export function treeToggleDir(paneId: string, fullPath: string): void {
  const norm = normalizeSizeKey(fullPath);
  const currentlyExpanded = isTreeDirExpanded(paneId, fullPath);
  expandedTreePaths.update((prev) => {
    const paneMap = { ...(prev[paneId] ?? {}) };
    if (currentlyExpanded) {
      delete paneMap[norm];
    } else {
      paneMap[norm] = true;
    }
    return { ...prev, [paneId]: paneMap };
  });

  if (!currentlyExpanded && backendLive()) {
    const existing = dirs();
    const hasCached =
      existing[fullPath] !== undefined ||
      Object.keys(existing).some((k) => normalizeSizeKey(k) === norm);
    if (!hasCached && !treeLoadingPaths()[norm]) {
      treeLoadingPaths.update((prev) => ({ ...prev, [norm]: true }));
      backend
        .listDir(fullPath)
        .then((res) => {
          const mapped = res.entries.map(dtoToFsEntry);
          dirs.update((prev) => ({
            ...prev,
            [fullPath]: mapped,
            [res.path]: mapped,
          }));
          requestShellIcons(
            mapped.slice(0, 80).map((e) => ({
              path: entryFullPath(res.path, e),
              isDir: e.kind === "folder",
              size: 18,
            })),
          );
        })
        .catch(() => {})
        .finally(() => {
          treeLoadingPaths.update((prev) => {
            const next = { ...prev };
            delete next[norm];
            return next;
          });
        });
    }
  }
}

export function treeSelectRow(
  paneId: string,
  row: TreeRowItem,
): void {
  batch(() => {
    activePaneId.set(paneId);
    treeSelectedPath.update((prev) => ({ ...prev, [paneId]: row.fullPath }));
    if (row.depth === 0) {
      updatePane(paneId, (p) => ({
        ...p,
        selectedNames: [row.entry.name],
        anchorName: row.entry.name,
      }));
    }
  });
  refreshActivePreview();
}

export function sortEntriesForPane(
  raw: FsEntry[],
  pane: PaneState,
  applyFilter = true,
): FsEntry[] {
  const hiddenVisible = showHidden();
  const qRaw = applyFilter ? pane.filter.trim() : "";
  const caseSensitive = pane.filterSmartCase && /[A-Z]/.test(qRaw);
  let regex: RegExp | null = null;
  if (qRaw && pane.filterRegex) {
    try {
      regex = new RegExp(qRaw, caseSensitive ? "" : "i");
    } catch {
      regex = null;
    }
  }
  const qNorm = caseSensitive ? qRaw : qRaw.toLowerCase();

  const filtered = raw.filter((e) => {
    if (!hiddenVisible && e.hidden) return false;
    if (qRaw) {
      if (regex) {
        return regex.test(e.name) || regex.test(e.type) || regex.test(e.tag);
      }
      const nameCmp = caseSensitive ? e.name : e.name.toLowerCase();
      const typeCmp = caseSensitive ? e.type : e.type.toLowerCase();
      const tagCmp = caseSensitive ? e.tag : e.tag.toLowerCase();
      if (
        !nameCmp.includes(qNorm) &&
        !typeCmp.includes(qNorm) &&
        !tagCmp.includes(qNorm)
      ) {
        return false;
      }
    }
    return true;
  });

  const dir = pane.sortDir === "asc" ? 1 : -1;
  const keepFoldersFirst = foldersFirst();
  return [...filtered].sort((a, b) => {
    if (keepFoldersFirst && a.kind !== b.kind) {
      return a.kind === "folder" ? -1 : 1;
    }
    switch (pane.sortKey) {
      case "ext":
        return (a.ext ?? a.tag).localeCompare(b.ext ?? b.tag) * dir;
      case "size":
        return (a.sizeBytes - b.sizeBytes) * dir;
      case "modified":
        return (a.modifiedOrder - b.modifiedOrder) * dir;
      case "created":
        return ((a.createdOrder ?? 0) - (b.createdOrder ?? 0)) * dir;
      case "attributes":
        return (a.attributes ?? "").localeCompare(b.attributes ?? "") * dir;
      case "type":
        return a.type.localeCompare(b.type) * dir;
      default:
        return a.name.localeCompare(b.name) * dir;
    }
  });
}

export function treeRowsForPane(pane: PaneState): TreeRowItem[] {
  const MAX_DEPTH = 6;
  const MAX_ROWS = 2000;
  const base = currentPath(pane);
  const allDirs = dirs();
  const expandedMap = expandedTreePaths()[pane.id] ?? {};
  const loadingMap = treeLoadingPaths();

  const findDirEntries = (p: string): FsEntry[] => {
    if (allDirs[p]) return allDirs[p];
    const norm = normalizeSizeKey(p);
    const matchKey = Object.keys(allDirs).find(
      (k) => normalizeSizeKey(k) === norm,
    );
    return matchKey ? allDirs[matchKey] ?? [] : [];
  };

  const rows: TreeRowItem[] = [];
  const rootKids = sortEntriesForPane(findDirEntries(base), pane, true);
  const stack: {
    kids: FsEntry[];
    parentPath: string;
    depth: number;
    ix: number;
  }[] = [{ kids: rootKids, parentPath: base, depth: 0, ix: 0 }];

  while (stack.length > 0 && rows.length < MAX_ROWS) {
    const frame = stack[stack.length - 1];
    if (frame.ix >= frame.kids.length) {
      stack.pop();
      continue;
    }
    const entry = frame.kids[frame.ix++];
    const isDir = entry.kind === "folder";
    const fullPath =
      isDir && entry.targetPath
        ? entry.targetPath
        : entryFullPath(frame.parentPath, entry);
    const norm = normalizeSizeKey(fullPath);
    const expanded = isDir && Boolean(expandedMap[norm]);
    const loading = isDir && Boolean(loadingMap[norm]);

    rows.push({
      entry,
      depth: frame.depth,
      parentPath: frame.parentPath,
      fullPath,
      expanded,
      loading,
    });

    if (expanded && frame.depth < MAX_DEPTH) {
      const childRaw = findDirEntries(fullPath);
      if (childRaw.length > 0) {
        const childSorted = sortEntriesForPane(childRaw, pane, false);
        stack.push({
          kids: childSorted,
          parentPath: fullPath,
          depth: frame.depth + 1,
          ix: 0,
        });
      }
    }
  }
  return rows;
}

export function treeHandleArrow(direction: "left" | "right"): void {
  const pane = activePaneState();
  if (pane.viewMode !== "tree") return;
  const rows = treeRowsForPane(pane);
  if (rows.length === 0) return;

  const currentSelPath = treeSelectedPath()[pane.id];
  const idx = currentSelPath
    ? rows.findIndex(
        (r) => normalizeSizeKey(r.fullPath) === normalizeSizeKey(currentSelPath),
      )
    : rows.findIndex(
        (r) => r.depth === 0 && pane.selectedNames.includes(r.entry.name),
      );
  const curIdx = idx >= 0 ? idx : 0;
  const cur = rows[curIdx];
  if (!cur) return;

  if (direction === "right") {
    if (cur.entry.kind !== "folder") return;
    if (!cur.expanded) {
      treeToggleDir(pane.id, cur.fullPath);
      return;
    }
    const next = rows[curIdx + 1];
    if (next && next.depth === cur.depth + 1) {
      treeSelectRow(pane.id, next);
    }
    return;
  }

  // direction === "left"
  if (cur.entry.kind === "folder" && cur.expanded) {
    treeToggleDir(pane.id, cur.fullPath);
    return;
  }
  if (cur.depth > 0) {
    const parentRow = rows.find(
      (r) => normalizeSizeKey(r.fullPath) === normalizeSizeKey(cur.parentPath),
    );
    if (parentRow) {
      treeSelectRow(pane.id, parentRow);
    }
  }
}

interface SortedEntriesCacheEntry {
  raw: FsEntry[];
  path: string;
  sortKey: SortKey;
  sortDir: SortDir;
  filter: string;
  filterSmartCase: boolean;
  filterRegex: boolean;
  showHidden: boolean;
  foldersFirst: boolean;
  yaziSortBy: YaziSortBy;
  yaziSortReverse: boolean;
  result: FsEntry[];
}
const sortedEntriesCache = new Map<string, SortedEntriesCacheEntry>();

export function sortedEntries(pane: PaneState): FsEntry[] {
  const path = currentPath(pane);
  const raw = dirs()[path] ?? [];
  const hidden = showHidden();
  const fFirst = foldersFirst();
  const ySort = yaziSortBy();
  const yRev = yaziSortReverse();
  const prev = sortedEntriesCache.get(pane.id);
  if (
    prev &&
    prev.raw === raw &&
    prev.path === path &&
    prev.sortKey === pane.sortKey &&
    prev.sortDir === pane.sortDir &&
    prev.filter === pane.filter &&
    prev.filterSmartCase === pane.filterSmartCase &&
    prev.filterRegex === pane.filterRegex &&
    prev.showHidden === hidden &&
    prev.foldersFirst === fFirst &&
    prev.yaziSortBy === ySort &&
    prev.yaziSortReverse === yRev
  ) {
    return prev.result;
  }
  const result = sortEntriesForPane(raw, pane, true);
  sortedEntriesCache.set(pane.id, {
    raw,
    path,
    sortKey: pane.sortKey,
    sortDir: pane.sortDir,
    filter: pane.filter,
    filterSmartCase: pane.filterSmartCase,
    filterRegex: pane.filterRegex,
    showHidden: hidden,
    foldersFirst: fFirst,
    yaziSortBy: ySort,
    yaziSortReverse: yRev,
    result,
  });
  return result;
}

export const activeSelectedEntry = computed<FsEntry | undefined>(() => {
  const pane = activePaneState();
  if (pane.viewMode === "tree") {
    const tPath = treeSelectedPath()[pane.id];
    if (tPath) {
      const hit = treeRowsForPane(pane).find(
        (r) => normalizeSizeKey(r.fullPath) === normalizeSizeKey(tPath),
      );
      if (hit) return hit.entry;
    }
  }
  const list = sortedEntries(pane);
  const last = pane.selectedNames[pane.selectedNames.length - 1];
  return list.find((e) => e.name === last) ?? list[0];
});

export function addLog(msg: string) {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  activityLogs.update((prev) =>
    [`${hh}:${mm}:${ss} ${msg}`, ...prev].slice(0, 80),
  );
}

export function pushToast(
  title: string,
  detail?: string,
  tone: ToastNotice["tone"] = "info",
  _targetPerch?: OwlPerchId,
) {
  const localizedTitle = t(title);
  const localizedDetail = detail ? t(detail) : detail;
  const line = localizedDetail
    ? `${localizedTitle} — ${localizedDetail}`
    : localizedTitle;
  setStatusMessage(line);
  if (tone === "warn" || tone === "danger") {
    addLog(`[${tone}] ${line}`);
  }
}

// --- Settings & Session Persistence ---

export function applyListColumnsMaskToPanes(mask: number) {
  defaultListColumnsMask.set(mask);
  const showSize = (mask & 1) !== 0;
  const showMod = (mask & 2) !== 0;
  const showType = (mask & 4) !== 0;
  const showExt = (mask & 8) !== 0;
  const showCreated = (mask & 16) !== 0;
  const showAttrs = (mask & 32) !== 0;
  for (const pid of allPaneIds()) {
    updatePane(pid, (p) => ({
      ...p,
      showColSize: showSize,
      showColMod: showMod,
      showColType: showType,
      showColExt: showExt,
      showColCreated: showCreated,
      showColAttrs: showAttrs,
    }));
  }
}

export function applySettingsObject(s: Record<string, any>) {
  if (!s || typeof s !== "object") return;
  batch(() => {
    if (typeof s.language === "string") setLang(parseLangCode(s.language));
    if (typeof s.themeFamilyId === "string") themeFamilyId.set(s.themeFamilyId);
    if (s.colorMode === "light" || s.colorMode === "dark") colorMode.set(s.colorMode);
    if (typeof s.followSystemColor === "boolean") followSystemColor.set(s.followSystemColor);
    if (isSurfaceTone(s.surfaceTone)) surfaceTone.set(s.surfaceTone);
    if (s.accentColor === null) {
      accentColor.set(null);
    } else if (typeof s.accentColor === "string") {
      const parsed = parseColour(s.accentColor);
      if (parsed) accentColor.set(parsed);
    }
    if (isBuiltinPalette(s.activePaletteId)) activePaletteId.set(s.activePaletteId);
    if (Array.isArray(s.recentPaletteColors)) {
      const clean = s.recentPaletteColors
        .map((c: unknown) => (typeof c === "string" ? parseColour(c) : null))
        .filter((c: string | null): c is string => c !== null)
        .slice(0, 10);
      recentPaletteColors.set(clean);
    }
    if (s.themeOverrides && typeof s.themeOverrides === "object") {
      themeOverrides.set(s.themeOverrides);
    }
    if (s.cornerRadius !== undefined) cornerRadius.set(clampCornerRadius(s.cornerRadius));
    if (typeof s.roundedCorners === "boolean") {
      roundedCorners.set(s.roundedCorners);
    } else if (s.uiDesign === "studio" || s.uiDesign === "tactile") {
      roundedCorners.set(true);
    } else if (s.uiDesign === "standard") {
      roundedCorners.set(false);
    }
    if (s.density === "compact" || s.density === "default" || s.density === "comfy") {
      density.set(s.density);
    }
    if (typeof s.uiFontSize === "number") {
      uiFontSize.set(Math.max(12, Math.min(22, Math.round(s.uiFontSize))));
    }
    if (typeof s.cjkFont === "string") cjkFont.set(s.cjkFont);
    if (typeof s.latinFont === "string") latinFont.set(s.latinFont);
    if (typeof s.latinFollowCjk === "boolean") latinFollowCjk.set(s.latinFollowCjk);
    if (typeof s.monoFont === "string") monoFont.set(s.monoFont);
    if (s.keymapProfile === "windows" || s.keymapProfile === "yazi" || s.keymapProfile === "tc") {
      keymapProfile.set(s.keymapProfile);
    }
    if (s.customKeybindings && typeof s.customKeybindings === "object") {
      customKeybindings.set(s.customKeybindings);
    }
    if (s.iconScale) iconScale.set(s.iconScale);
    if (s.iconStroke) iconStroke.set(s.iconStroke);
    if (s.iconCap) iconCap.set(s.iconCap);
    if (s.folderIconStyle) folderIconStyle.set(s.folderIconStyle);
    if (s.fileBadgeStyle) fileBadgeStyle.set(s.fileBadgeStyle);
    if (typeof s.showFileIcons === "boolean") showFileIcons.set(s.showFileIcons);
    if (typeof s.rowStripes === "boolean") rowStripes.set(s.rowStripes);
    if (typeof s.showPaneGridLines === "boolean") showPaneGridLines.set(s.showPaneGridLines);
    if (typeof s.showOwlCompanion === "boolean") {
      showOwlCompanion.set(s.showOwlCompanion);
      owlMode.set(s.showOwlCompanion ? "home" : "hidden");
      if (!s.showOwlCompanion) owlPos.set(null);
    }
    if (typeof s.owlHuffed === "boolean") owlHuffed.set(s.owlHuffed);
    if (typeof s.owlFlyToTarget === "boolean") owlFlyToTarget.set(s.owlFlyToTarget);
    if (typeof s.owlBubbleNotifications === "boolean") owlBubbleNotifications.set(s.owlBubbleNotifications);
    if (typeof s.owlBubbleCountdown === "boolean") owlBubbleCountdown.set(s.owlBubbleCountdown);
    if (s.paneClickMode === "select" || s.paneClickMode === "open") {
      paneClickMode.set(s.paneClickMode);
      doubleClickOpen.set(s.paneClickMode === "select");
    } else if (typeof s.doubleClickOpen === "boolean") {
      doubleClickOpen.set(s.doubleClickOpen);
      paneClickMode.set(s.doubleClickOpen ? "select" : "open");
    }
    if (s.crossPaneDragMode === "copy" || s.crossPaneDragMode === "move") {
      crossPaneDragMode.set(s.crossPaneDragMode);
    }
    if (s.middleClickFolder === "new_tab" || s.middleClickFolder === "other_pane") {
      middleClickFolder.set(s.middleClickFolder);
    }
    if (typeof s.deleteAskFirst === "boolean") deleteAskFirst.set(s.deleteAskFirst);
    if (typeof s.confirmCloseBusy === "boolean") confirmCloseBusy.set(s.confirmCloseBusy);
    if (typeof s.toastOnDone === "boolean") toastOnDone.set(s.toastOnDone);
    if (s.launchPrivileges === "standard" || s.launchPrivileges === "administrator") {
      launchPrivileges.set(s.launchPrivileges);
    }
    if (typeof s.restoreSession === "boolean") restoreSession.set(s.restoreSession);
    if (typeof s.confirmDelete === "boolean") confirmDelete.set(s.confirmDelete);
    if (typeof s.tooltipDelayMs === "number") tooltipDelayMs.set(clampTooltipDelayMs(s.tooltipDelayMs));
    if (typeof s.foldersFirst === "boolean") foldersFirst.set(s.foldersFirst);
    if (typeof s.showSystemShellMenu === "boolean") showSystemShellMenu.set(s.showSystemShellMenu);
    if (typeof s.showRowQuickActions === "boolean") showRowQuickActions.set(s.showRowQuickActions);
    if (typeof s.showContextSplitVerbs === "boolean") showContextSplitVerbs.set(s.showContextSplitVerbs);
    if (typeof s.showContextArchiveVerbs === "boolean") showContextArchiveVerbs.set(s.showContextArchiveVerbs);
    if (Array.isArray(s.contextMenuItems) && s.contextMenuItems.length > 0) {
      contextMenuItems.set(ensureContextMenuCatalog(s.contextMenuItems));
    }
    if (s.yaziSortBy) yaziSortBy.set(s.yaziSortBy);
    if (typeof s.yaziSortReverse === "boolean") yaziSortReverse.set(s.yaziSortReverse);
    if (s.yaziLinemode) yaziLinemode.set(s.yaziLinemode);
    if (s.defaultPackFormat) defaultPackFormat.set(s.defaultPackFormat);
    if (s.defaultChecksumAlgo) defaultChecksumAlgo.set(s.defaultChecksumAlgo);
    if (typeof s.defaultSplitChunkMb === "number") defaultSplitChunkMb.set(s.defaultSplitChunkMb);
    if (typeof s.workerCount === "number") workerCount.set(s.workerCount);
    if (typeof s.previewByteLimitKb === "number") previewByteLimitKb.set(s.previewByteLimitKb);
    if (typeof s.showTelemetryBar === "boolean") showTelemetryBar.set(s.showTelemetryBar);
    if (typeof s.showSidebar === "boolean") showSidebar.set(s.showSidebar);
    if (typeof s.showPreview === "boolean") showPreview.set(s.showPreview);
    if (typeof s.showBottomDock === "boolean") showBottomDock.set(s.showBottomDock);
    if (typeof s.showHidden === "boolean") showHidden.set(s.showHidden);
    if (typeof s.pinPreview === "boolean") pinPreview.set(s.pinPreview);
    if (typeof s.sidebarWidth === "number") sidebarWidth.set(s.sidebarWidth);
    if (typeof s.previewWidth === "number") previewWidth.set(s.previewWidth);
    if (typeof s.bottomDockHeight === "number") bottomDockHeight.set(s.bottomDockHeight);
    if (s.dockSectionColors && typeof s.dockSectionColors === "object") {
      dockSectionColors.set(s.dockSectionColors);
    }
    if (Array.isArray(s.leftDockOrder)) {
      leftDockOrder.set(s.leftDockOrder.filter((x: unknown): x is string => typeof x === "string"));
    }
    if (s.collapsedDockSections && typeof s.collapsedDockSections === "object") {
      const clean: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(s.collapsedDockSections)) {
        if (v === true) clean[k] = true;
      }
      collapsedDockSections.set(clean);
    }
    if (typeof s.listColumns === "number") {
      applyListColumnsMaskToPanes(s.listColumns);
    }
    if (typeof s.legacyImported === "boolean") {
      legacyImported.set(s.legacyImported);
    }
    if (typeof s.legacySourceDir === "string") {
      legacySourceDir.set(s.legacySourceDir);
    }
  });
}

function paneLayoutEqual(a: PaneLayoutNode, b: PaneLayoutNode): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "leaf" && b.kind === "leaf") {
    return a.paneId === b.paneId;
  }
  if (a.kind === "split" && b.kind === "split") {
    return (
      a.id === b.id &&
      a.dir === b.dir &&
      Math.abs(a.ratio - b.ratio) < 0.0001 &&
      paneLayoutEqual(a.first, b.first) &&
      paneLayoutEqual(a.second, b.second)
    );
  }
  return false;
}

function entriesEqual(a: FsEntry[] | undefined, b: FsEntry[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.name !== y.name ||
      x.kind !== y.kind ||
      x.sizeBytes !== y.sizeBytes ||
      x.modified !== y.modified ||
      x.extCategory !== y.extCategory ||
      x.tag !== y.tag ||
      x.attributes !== y.attributes
    ) {
      return false;
    }
  }
  return true;
}

function resolveInitialSelectionForPath(path: string): string[] {
  const cached = dirs()[path] ?? INITIAL_DIRS[path];
  return cached && cached.length > 0 ? [cached[0].name] : [];
}

function updatePaneForTabSwitch(existing: PaneState | undefined, id: string, targetPath: string): PaneState {
  if (!existing) {
    const sel = resolveInitialSelectionForPath(targetPath);
    return makePaneState(id, targetPath, sel[0]);
  }
  if (existing.path === targetPath) {
    return existing;
  }
  const sel = resolveInitialSelectionForPath(targetPath);
  return {
    ...existing,
    path: targetPath,
    history: [targetPath],
    historyIndex: 0,
    selectedNames: sel,
    anchorName: sel[0] ?? null,
    editingAddress: false,
  };
}

function applyTabPanesAndLayout(tab: WorkspaceTab) {
  const prevMap = panesMap();
  if (tab.layout && Array.isArray(tab.panes) && tab.panes.length > 0) {
    const nextMap: Record<string, PaneState> = {};
    let mapChanged = false;
    for (const tp of tab.panes) {
      const prev = prevMap[tp.id];
      const next = updatePaneForTabSwitch(prev, tp.id, tp.path);
      nextMap[tp.id] = next;
      if (next !== prev) mapChanged = true;
    }
    const leaves = leafIdsOf(tab.layout);
    for (const lid of leaves) {
      if (!nextMap[lid]) {
        const prev = prevMap[lid];
        const next = updatePaneForTabSwitch(prev, lid, tab.leftPath);
        nextMap[lid] = next;
        if (next !== prev) mapChanged = true;
      }
    }
    const prevKeys = Object.keys(prevMap);
    const nextKeys = Object.keys(nextMap);
    if (
      mapChanged ||
      prevKeys.length !== nextKeys.length ||
      prevKeys.some((k) => !(k in nextMap))
    ) {
      panesMap.set(nextMap);
    }
    if (!paneLayoutEqual(paneLayout(), tab.layout)) {
      paneLayout.set(tab.layout);
    }
    const nextMode = leaves.length <= 1 ? "single" : "dual";
    if (paneMode() !== nextMode) {
      paneMode.set(nextMode);
    }
    const targetActive =
      tab.activePane && nextMap[tab.activePane]
        ? tab.activePane
        : leaves[0] ?? tab.panes[0].id;
    if (activePaneId() !== targetActive) {
      activePaneId.set(targetActive);
    }
    return;
  }

  const nextMode = tab.paneMode ?? "dual";
  if (paneMode() !== nextMode) {
    paneMode.set(nextMode);
  }
  const ids = allPaneIds();
  const firstId = ids[0] ?? "pane-1";
  const secondId = ids[1] ?? "pane-2";
  const prevFirst = prevMap[firstId];
  const nextFirst = updatePaneForTabSwitch(prevFirst, firstId, tab.leftPath);
  const prevSecond = prevMap[secondId];
  const nextSecond =
    prevSecond || nextMode === "dual"
      ? updatePaneForTabSwitch(prevSecond, secondId, tab.rightPath)
      : undefined;

  if (nextFirst !== prevFirst || (nextSecond && nextSecond !== prevSecond)) {
    panesMap.update((m) => ({
      ...m,
      [firstId]: nextFirst,
      ...(nextSecond ? { [secondId]: nextSecond } : {}),
    }));
  }
  if (activePaneId() !== firstId) {
    activePaneId.set(firstId);
  }
}

export function applySessionObject(v: Record<string, any>, allowRestoreTabs = true): boolean {
  if (!v || typeof v !== "object") return false;
  let restoredTabs = false;
  batch(() => {
    if (Array.isArray(v.pinnedPlaces) && v.pinnedPlaces.length > 0) {
      pinnedPlaces.set(v.pinnedPlaces);
    }
    if (Array.isArray(v.pinnedFileGroups) && v.pinnedFileGroups.length > 0) {
      pinnedFileGroups.set(v.pinnedFileGroups);
    }
    if (Array.isArray(v.appGroups) && v.appGroups.length > 0) {
      appGroups.set(v.appGroups);
    }
    if (v.dockSectionColors && typeof v.dockSectionColors === "object") {
      dockSectionColors.set(v.dockSectionColors);
    }
    if (
      allowRestoreTabs &&
      Array.isArray(v.workspaceTabs) &&
      v.workspaceTabs.length > 0
    ) {
      workspaceTabs.set(v.workspaceTabs);
      const activeId =
        typeof v.activeWorkspaceTabId === "string"
          ? v.activeWorkspaceTabId
          : v.workspaceTabs[0].id;
      activeWorkspaceTabId.set(activeId);
      const activeTab =
        v.workspaceTabs.find((t: WorkspaceTab) => t.id === activeId) ??
        v.workspaceTabs[0];
      applyTabPanesAndLayout(activeTab);
      restoredTabs = true;
    }
  });
  return restoredTabs;
}

export function hydrateLegacyPayload(payload: LegacyImportPayloadDto): boolean {
  if (!payload) return false;
  legacyImportSummary.set(payload.summary);
  if (payload.summary.sourceDir) {
    legacySourceDir.set(payload.summary.sourceDir);
  }
  if (!payload.summary.found) return false;
  if (payload.settings && typeof payload.settings === "object") {
    applySettingsObject(payload.settings);
  }
  if (payload.session && typeof payload.session === "object") {
    applySessionObject(payload.session, restoreSession());
  }
  if (payload.yaziMgr) {
    batch(() => {
      showHidden.set(Boolean(payload.yaziMgr!.showHidden));
      foldersFirst.set(Boolean(payload.yaziMgr!.sortDirFirst));
      if (
        ["alphabetical", "natural", "mtime", "btime", "size", "extension"].includes(
          payload.yaziMgr!.sortBy,
        )
      ) {
        yaziSortBy.set(payload.yaziMgr!.sortBy as YaziSortBy);
      }
      yaziSortReverse.set(Boolean(payload.yaziMgr!.sortReverse));
      if (["size", "mtime", "none"].includes(payload.yaziMgr!.linemode)) {
        yaziLinemode.set(payload.yaziMgr!.linemode as YaziLinemode);
      }
    });
  }
  if (Array.isArray(payload.searches) && payload.searches.length > 0) {
    searchHistory.set(
      payload.searches
        .filter((x) => typeof x?.q === "string" && x.q.trim().length > 0)
        .map((x) => ({
          q: x.q,
          mode: typeof x.mode === "number" ? x.mode : 0,
          scope: typeof x.scope === "string" ? x.scope : "",
          ts: typeof x.ts === "number" ? x.ts : 0,
        })),
    );
  }
  legacyImported.set(true);
  return true;
}

export async function runLegacyConfigImport(
  force = true,
  customPath?: string,
): Promise<LegacyImportSummaryDto | null> {
  if (!backendLive()) {
    pushToast(
      "Legacy Config Import",
      "Connect owl-bridge on Windows to scan legacy OwlCommander Data folders",
      "info",
    );
    return null;
  }
  legacyImportBusy.set(true);
  try {
    const payload = await backend.importLegacyConfig(customPath, force);
    const applied = hydrateLegacyPayload(payload);
    if (applied) {
      refreshAllVisiblePanes();
      const s = payload.summary;
      pushToast(
        "Imported legacy OwlCommander config",
        `${s.sourceDir ?? ""} · ${s.importedTabs} tabs, ${s.importedPlaces} places, ${s.importedAppGroups} app groups`,
        "ok",
      );
      addLog(`[legacy] Imported from ${s.sourceDir ?? "unknown"} (${s.importedTabs} tabs)`);
    } else {
      pushToast(
        "No legacy config found",
        "Checked %APPDATA%\\OwlCommander and OwlCommander\\Data",
        "warn",
      );
    }
    return payload.summary;
  } catch (err) {
    pushToast(
      "Legacy import failed",
      err instanceof Error ? err.message : String(err),
      "danger",
    );
    return null;
  } finally {
    legacyImportBusy.set(false);
  }
}

export function buildSettingsSnapshot() {
  return {
    language: lang(),
    themeFamilyId: themeFamilyId(),
    colorMode: colorMode(),
    followSystemColor: followSystemColor(),
    surfaceTone: surfaceTone(),
    accentColor: accentColor(),
    activePaletteId: activePaletteId(),
    recentPaletteColors: recentPaletteColors(),
    themeOverrides: themeOverrides(),
    roundedCorners: roundedCorners(),
    cornerRadius: cornerRadius(),
    density: density(),
    uiFontSize: uiFontSize(),
    cjkFont: cjkFont(),
    latinFont: latinFont(),
    latinFollowCjk: latinFollowCjk(),
    monoFont: monoFont(),
    keymapProfile: keymapProfile(),
    customKeybindings: customKeybindings(),
    iconScale: iconScale(),
    iconStroke: iconStroke(),
    iconCap: iconCap(),
    folderIconStyle: folderIconStyle(),
    fileBadgeStyle: fileBadgeStyle(),
    showFileIcons: showFileIcons(),
    rowStripes: rowStripes(),
    showPaneGridLines: showPaneGridLines(),
    showOwlCompanion: showOwlCompanion(),
    owlHuffed: owlHuffed(),
    owlFlyToTarget: owlFlyToTarget(),
    owlBubbleNotifications: owlBubbleNotifications(),
    owlBubbleCountdown: owlBubbleCountdown(),
    paneClickMode: paneClickMode(),
    crossPaneDragMode: crossPaneDragMode(),
    middleClickFolder: middleClickFolder(),
    deleteAskFirst: deleteAskFirst(),
    confirmCloseBusy: confirmCloseBusy(),
    toastOnDone: toastOnDone(),
    launchPrivileges: launchPrivileges(),
    restoreSession: restoreSession(),
    confirmDelete: confirmDelete(),
    tooltipDelayMs: tooltipDelayMs(),
    foldersFirst: foldersFirst(),
    doubleClickOpen: doubleClickOpen(),
    showSystemShellMenu: showSystemShellMenu(),
    showRowQuickActions: showRowQuickActions(),
    showContextSplitVerbs: showContextSplitVerbs(),
    showContextArchiveVerbs: showContextArchiveVerbs(),
    contextMenuItems: contextMenuItems(),
    yaziSortBy: yaziSortBy(),
    yaziSortReverse: yaziSortReverse(),
    yaziLinemode: yaziLinemode(),
    defaultPackFormat: defaultPackFormat(),
    defaultChecksumAlgo: defaultChecksumAlgo(),
    defaultSplitChunkMb: defaultSplitChunkMb(),
    workerCount: workerCount(),
    previewByteLimitKb: previewByteLimitKb(),
    showTelemetryBar: showTelemetryBar(),
    showSidebar: showSidebar(),
    showPreview: showPreview(),
    showBottomDock: showBottomDock(),
    showHidden: showHidden(),
    pinPreview: pinPreview(),
    sidebarWidth: sidebarWidth(),
    previewWidth: previewWidth(),
    bottomDockHeight: bottomDockHeight(),
    dockSectionColors: dockSectionColors(),
    collapsedDockSections: collapsedDockSections(),
    leftDockOrder: leftDockBlocks(),
    listColumns: defaultListColumnsMask(),
    legacyImported: legacyImported(),
    legacySourceDir: legacySourceDir(),
  };
}

let persistSettingsTimer: number | undefined;
export function flushPersistSettings() {
  if (!backendLive()) return;
  if (persistSettingsTimer !== undefined) {
    clearTimeout(persistSettingsTimer);
    persistSettingsTimer = undefined;
  }
  backend.saveStorage("settings", buildSettingsSnapshot()).catch(() => {});
}

export function schedulePersistSettings() {
  if (!backendLive()) return;
  clearTimeout(persistSettingsTimer);
  persistSettingsTimer = setTimeout(() => {
    persistSettingsTimer = undefined;
    backend.saveStorage("settings", buildSettingsSnapshot()).catch(() => {});
  }, 120);
}

let persistSessionTimer: number | undefined;
export function schedulePersistSession() {
  if (!backendLive()) return;
  clearTimeout(persistSessionTimer);
  persistSessionTimer = setTimeout(() => {
    backend
      .saveStorage("session", {
        workspaceTabs: workspaceTabs(),
        activeWorkspaceTabId: activeWorkspaceTabId(),
        pinnedPlaces: pinnedPlaces(),
        pinnedFileGroups: pinnedFileGroups(),
        appGroups: appGroups(),
        vfsLocations: vfsLocations(),
        dockSectionColors: dockSectionColors(),
      })
      .catch(() => {});
  }, 350);
}

// --- Backend Bootstrap & Real Directory Sync ---

let previewReqSeq = 0;
let previewDebounceTimer: number | undefined;

export function refreshActivePreview() {
  if (!backendLive() || pinPreview()) return;
  const pane = activePaneState();
  const entry = activeSelectedEntry();
  if (previewDebounceTimer !== undefined) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = undefined;
  }
  const seq = ++previewReqSeq;
  if (!entry) {
    activePreviewLoading.set(false);
    activePreview.set(null);
    return;
  }
  const dirPath = currentPath(pane);
  if (dirPath.startsWith("trash://")) {
    activePreviewLoading.set(false);
    activePreview.set(null);
    return;
  }
  const treeFull =
    pane.viewMode === "tree" ? treeSelectedPath()[pane.id] : undefined;
  const full = treeFull ?? entryFullPath(dirPath, entry);
  const byteLimit = previewByteLimitKb();
  previewDebounceTimer = setTimeout(() => {
    previewDebounceTimer = undefined;
    if (seq !== previewReqSeq) return;
    activePreviewLoading.set(true);
    backend
      .readPreview(full, byteLimit, false)
      .then((res) => {
        if (seq === previewReqSeq) {
          activePreview.set(res);
        }
      })
      .catch(() => {
        if (seq === previewReqSeq) {
          activePreview.set(null);
        }
      })
      .finally(() => {
        if (seq === previewReqSeq) {
          activePreviewLoading.set(false);
        }
      });
  }, 45);
}

export async function loadDirectoryFromBackend(
  path: string,
  paneId?: string,
  keyPath?: string,
): Promise<boolean> {
  if (!backendLive() || path.startsWith("search://")) return false;
  try {
    const res = await backend.listDir(path, keyPath);
    const mapped = res.entries.map(dtoToFsEntry);
    const prevDirs = dirs();
    const prevEntries = prevDirs[res.path];
    const sameEntries = entriesEqual(prevEntries, mapped);
    const needDirUpdate = !sameEntries || prevDirs[path] !== prevEntries;
    const prevCapMap = dirCapabilities();
    const prevCap = prevCapMap[res.path];
    const sameCap =
      prevCap?.deleteCapability === res.deleteCapability &&
      prevCap?.deleteReason === res.deleteReason;
    const needCapUpdate = !sameCap || prevCapMap[path] !== prevCap;

    let nextPanePatch: PaneState | null = null;
    if (paneId) {
      const p = panesMap()[paneId];
      if (p) {
        const validSel = p.selectedNames.filter((n) =>
          mapped.some((e) => e.name === n),
        );
        const nextSel =
          validSel.length > 0
            ? validSel
            : mapped[0]
              ? [mapped[0].name]
              : [];
        const nextAnchor = nextSel[0] ?? null;
        const selChanged =
          nextSel.length !== p.selectedNames.length ||
          nextSel.some((n, i) => n !== p.selectedNames[i]) ||
          p.anchorName !== nextAnchor;
        if (p.path !== res.path || selChanged) {
          nextPanePatch = {
            ...p,
            path: res.path,
            selectedNames: nextSel,
            anchorName: nextAnchor,
          };
        }
      }
    }

    if (needDirUpdate || needCapUpdate || nextPanePatch) {
      batch(() => {
        if (needDirUpdate) {
          const stableEntries = sameEntries && prevEntries ? prevEntries : mapped;
          dirs.update((prev) => ({
            ...prev,
            [res.path]: stableEntries,
            [path]: stableEntries,
          }));
        }
        if (needCapUpdate) {
          const cap = {
            deleteCapability: res.deleteCapability,
            deleteReason: res.deleteReason,
          };
          dirCapabilities.update((prev) => ({
            ...prev,
            [res.path]: cap,
            [path]: cap,
          }));
        }
        if (paneId && nextPanePatch) {
          const patch = nextPanePatch;
          updatePane(paneId, () => patch);
        }
      });
    }
    if (paneId && res.provider === "local") {
      backend.watchPane(paneId, res.path).catch(() => {});
    }
    // Warm real Windows Explorer shell icons matching default Details row size (20px)
    requestShellIcons(
      mapped.slice(0, 120).map((e) => ({
        path: entryFullPath(res.path, e),
        isDir: e.kind === "folder",
        size: iconScale() === "small" ? 16 : iconScale() === "large" ? 24 : 20,
      })),
    );
    if (!paneId || paneId === activePaneId()) {
      refreshActivePreview();
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    pushToast("Cannot open location", msg, "danger");
    addLog(`[fs] error listing ${path}: ${msg}`);
    return false;
  }
}

export function refreshPane(paneId: string) {
  const path = currentPath(getPaneState(paneId));
  if (backendLive()) {
    loadDirectoryFromBackend(path, paneId).then((ok) => {
      if (ok) addLog(`[fs] refreshed ${path}`);
    });
    backend
      .listDrives()
      .then((d) => drives.set(d))
      .catch(() => {});
  } else {
    pushToast("Refreshed", path, "info");
  }
}

export function refreshAllVisiblePanes() {
  if (!backendLive()) return;
  for (const id of allPaneIds()) {
    const p = currentPath(getPaneState(id));
    loadDirectoryFromBackend(p, id).catch(() => {});
  }
}

export function loadSubdirsForCrumb(segPath: string) {
  if (!backendLive() || detectProvider(segPath) !== "local") return;
  backend
    .listSubdirs(segPath)
    .then((res) => {
      const clean = segPath.endsWith(":\\")
        ? segPath
        : segPath.replace(/\\$/, "");
      subdirCache.update((prev) => ({
        ...prev,
        [clean]: res.items,
        [segPath]: res.items,
      }));
    })
    .catch(() => {});
}

export async function applyOfficialWindowIcon() {
  if (!backendLive()) return;
  for (const ico of candidateIconPaths()) {
    try {
      const res = await backend.applyWindowIcon(ico, "OwlCommander");
      if (res.matched > 0) {
        addLog(`[brand] Applied OwlCommander Win32 taskbar/titlebar icon (${ico})`);
        return;
      }
    } catch {}
  }
}

let bootstrapped = false;

/** Longest the desktop window waits for the backend before showing (it can never hang). */
export const STARTUP_READY_TIMEOUT_MS = 1500;

/**
 * Whether the main window may open. Desktop with a live backend: false until `bootstrapBackend()`
 * has applied the saved session (or the timeout passes), so the first frame never shows the MockFs
 * placeholder tabs. Tests, `OWL_MOCK=1` and the web demo: true at once.
 */
export const startupReady = signal<boolean>(true);

/**
 * Starts the backend bootstrap and gates `startupReady` on it. `live` defaults to whether the host
 * allows a live bridge; `bootstrap` and `timeoutMs` are injectable for tests.
 */
export function beginStartup(
  opts: { live?: boolean; timeoutMs?: number; bootstrap?: () => Promise<unknown> } = {},
): Promise<void> {
  const run = opts.bootstrap ?? bootstrapBackend;
  let live = false;
  try {
    live = opts.live ?? backend.hostAllowsBridge();
  } catch {
    live = false;
  }
  if (!live) {
    startupReady.set(true);
    run().catch(() => {});
    return Promise.resolve();
  }
  startupReady.set(false);
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      startupReady.set(true);
      resolve();
    };
    const timer = setTimeout(finish, opts.timeoutMs ?? STARTUP_READY_TIMEOUT_MS);
    let pending: Promise<unknown>;
    try {
      pending = run();
    } catch {
      pending = Promise.resolve();
    }
    pending
      .catch(() => {})
      .then(() => {
        clearTimeout(timer);
        finish();
      });
  });
}
export async function bootstrapBackend() {
  if (bootstrapped) return;
  bootstrapped = true;

  const ok = await backend.connect();
  if (!ok) {
    return;
  }

  backendLive.set(true);
  tasks.set([]);
  addLog(`[bridge] Connected to owl-bridge (${backend.resolvedPath()})`);

  // Apply official Win32 icon to the host window (and retry briefly after window creation).
  applyOfficialWindowIcon();
  setTimeout(() => applyOfficialWindowIcon(), 450);
  setTimeout(() => applyOfficialWindowIcon(), 1400);

  // Subscribe to real watcher & task events
  backend.on("watch.changed", (ev: WatchChangedEvent) => {
    const pane = getPaneState(ev.paneId);
    if (pane && pane.path.toLowerCase() === ev.path.toLowerCase()) {
      loadDirectoryFromBackend(pane.path, ev.paneId).catch(() => {});
    }
  });

  backend.on("task.update", (t: TaskUpdateDto) => {
    let wasDone = false;
    tasks.update((prev) => {
      const idx = prev.findIndex((x) => x.id === t.id);
      if (idx >= 0) {
        wasDone = prev[idx].status === "done";
        const next = [...prev];
        next[idx] = t;
        return next;
      }
      return [t, ...prev].slice(0, 40);
    });
    if (t.status === "done" && !wasDone && toastOnDone()) {
      pushToast(t.title, t.detail, "ok");
    }
  });

  backend.on("search.index_progress", (ev: SearchIndexProgressDto) => {
    searchIndexProgress.set(ev);
    searchIndexStatus.update((prev) => ({
      ...prev,
      state: "indexing",
      building: true,
      progress: ev,
    }));
  });

  backend.on("search.progress", (ev: SearchProgressDto) => {
    searchProgress.set(ev);
  });

  backend.on("search.index_status", (st: SearchIndexStatusDto) => {
    searchIndexStatus.set(st);
    if (!st.building) searchIndexProgress.set(null);
  });

  backend.on("sys.disk_scan_progress", (ev: DiskScanProgressDto) => {
    for (const [paneId, st] of Object.entries(diskScans())) {
      if (st.scanId === ev.scanId && st.loading) patchDiskScan(paneId, { progress: ev });
    }
  });
  startTelemetryPolling();

  backend.on("drives.changed", (ev: { drives?: DriveItem[] }) => {
    if (Array.isArray(ev?.drives) && ev.drives.length > 0) {
      drives.set(ev.drives);
      requestShellIcons(
        ev.drives.map((d) => ({ path: d.path, isDir: true, size: 16 })),
      );
      addLog(`[drives] hotplug updated (${ev.drives.length} mounted)`);
    }
  });

  // Load persisted settings (backend automatically runs one-time legacy GPUI config import if legacyImported !== true)
  try {
    const saved = await backend.loadStorage<Record<string, any>>("settings");
    const s = saved.value;
    if (s && typeof s === "object") {
      applySettingsObject(s);
    }
    if (!legacyImported()) {
      const legacyPayload = await backend.importLegacyConfig(undefined, false).catch(() => null);
      if (legacyPayload) {
        hydrateLegacyPayload(legacyPayload);
      }
    }
  } catch {}

  refreshElevationStatus().catch(() => {});
  resumeElevatedScan().catch(() => {});

  // Load persisted search history (including imported legacy searches.json)
  try {
    const savedSearches = await backend.loadStorage<SearchHistoryItem[]>("searches");
    if (Array.isArray(savedSearches.value) && savedSearches.value.length > 0) {
      searchHistory.set(savedSearches.value);
    }
  } catch {}

  // Start gentle Owl Companion blink & idle perch animation on live desktop
  startOwlIdleLoop();

  // Fetch real drives, places, and remote bookmarks
  const [pingInfo, realDrives, realPlaces, savedBookmarks] = await Promise.all([
    backend.ping().catch(() => null),
    backend.listDrives().catch(() => DRIVES),
    backend.listPlaces().catch(() => SYSTEM_LOCATIONS),
    backend.listRemoteBookmarks().catch(() => []),
  ]);

  if (pingInfo) {
    bridgeInfo.set(pingInfo);
    if (
      followSystemColor() &&
      (pingInfo.systemColorMode === "dark" || pingInfo.systemColorMode === "light")
    ) {
      colorMode.set(pingInfo.systemColorMode);
    }
  }
  // Run real environment dependency probe and silent self-update check in background
  probeDependencies().catch(() => {});
  checkForUpdates(false).catch(() => {});

  const homeDir = pingInfo?.home || "C:\\Users";
  const defaultLeft = pingInfo?.cwd || homeDir;
  const defaultRight = `${defaultLeft}\\app-nsh`;

  batch(() => {
    if (realDrives.length > 0) drives.set(realDrives);
    if (realPlaces.length > 0) systemPlaces.set(realPlaces);
    if (savedBookmarks.length > 0) {
      remoteBookmarks.set(savedBookmarks);
      vfsLocations.set(
        savedBookmarks.map((b) => ({
          id: b.id,
          label: b.label,
          path: buildRemoteUrl(b),
          icon: "remote",
          badge: remoteBadge(b.scheme),
          color: "#3fd0a8",
        })),
      );
    }
  });

  // Load persisted session (workspace tabs + pinned items)
  let restoredTabs = false;
  try {
    const sess = await backend.loadStorage<Record<string, any>>("session");
    if (sess.value && typeof sess.value === "object") {
      restoredTabs = applySessionObject(sess.value, restoreSession());
    }
  } catch {}

  if (!restoredTabs) {
    batch(() => {
      pinnedPlaces.set([
        {
          id: "pin-owl",
          label: leafName(defaultLeft),
          path: defaultLeft,
          icon: "folderFill",
          color: "#2563eb",
        },
        {
          id: "pin-nsh",
          label: "app-nsh",
          path: defaultRight,
          icon: "folderFill",
          color: "#059669",
        },
        {
          id: "pin-docs",
          label: "docs",
          path: `${defaultLeft}\\docs`,
          icon: "folderFill",
          color: "#7c3aed",
        },
      ]);
      workspaceTabs.set([
        {
          id: "ws-1",
          title: leafName(defaultLeft),
          leftPath: defaultLeft,
          rightPath: defaultRight,
          paneMode: "dual",
          accent: "#2563eb",
        },
        {
          id: "ws-2",
          title: "Home & Drives",
          leftPath: homeDir,
          rightPath: realDrives[0]?.path ?? "C:\\",
          paneMode: "dual",
          accent: "#0d9488",
        },
      ]);
      activeWorkspaceTabId.set("ws-1");
      updatePane("pane-1", (p) => ({
        ...p,
        path: defaultLeft,
        history: [defaultLeft],
        historyIndex: 0,
      }));
      updatePane("pane-2", (p) => ({
        ...p,
        path: defaultRight,
        history: [defaultRight],
        historyIndex: 0,
      }));
    });
  }

  // Warm real Windows shell icons for sidebar drives, system places, pinned folders, and apps
  requestShellIcons([
    ...drives().map((d) => ({ path: d.path, isDir: true })),
    ...systemPlaces().map((p) => ({ path: p.path, isDir: true })),
    ...pinnedPlaces().map((p) => ({ path: p.path, isDir: true })),
    ...vfsLocations().map((p) => ({ path: p.path, isDir: true })),
    ...appGroups().flatMap((g) =>
      g.items.map((it) => ({ path: it.target, isDir: false })),
    ),
  ]);

  // Load real directories for all visible panes & Recycle Bin count
  await Promise.all([
    ...allPaneIds().map((pid) =>
      loadDirectoryFromBackend(getPaneState(pid).path, pid),
    ),
    loadDirectoryFromBackend("trash://").catch(() => false),
  ]);
}

// --- Tree Operations (matching OwlCommander main.rs) ---

function widthUnits(node: PaneLayoutNode): number {
  if (node.kind === "leaf") return 1;
  if (node.dir === "h") return widthUnits(node.first) + widthUnits(node.second);
  return Math.max(1, widthUnits(node.first), widthUnits(node.second));
}

function heightUnits(node: PaneLayoutNode): number {
  if (node.kind === "leaf") return 1;
  if (node.dir === "v")
    return heightUnits(node.first) + heightUnits(node.second);
  return Math.max(1, heightUnits(node.first), heightUnits(node.second));
}

function equalizeNode(node: PaneLayoutNode): PaneLayoutNode {
  if (node.kind === "leaf") return node;
  const first = equalizeNode(node.first);
  const second = equalizeNode(node.second);
  const n1 = node.dir === "h" ? widthUnits(first) : heightUnits(first);
  const n2 = node.dir === "h" ? widthUnits(second) : heightUnits(second);
  const ratio = Math.max(0.15, Math.min(0.85, n1 / Math.max(1, n1 + n2)));
  return { ...node, first, second, ratio };
}

function replaceLeaf(
  node: PaneLayoutNode,
  targetId: string,
  replacement: PaneLayoutNode,
): PaneLayoutNode {
  if (node.kind === "leaf") {
    return node.paneId === targetId ? replacement : node;
  }
  return {
    ...node,
    first: replaceLeaf(node.first, targetId, replacement),
    second: replaceLeaf(node.second, targetId, replacement),
  };
}

function removeLeaf(
  node: PaneLayoutNode,
  targetId: string,
): PaneLayoutNode | null {
  if (node.kind === "leaf") {
    return node.paneId === targetId ? null : node;
  }
  if (node.first.kind === "leaf" && node.first.paneId === targetId) {
    return node.second;
  }
  if (node.second.kind === "leaf" && node.second.paneId === targetId) {
    return node.first;
  }
  const nextFirst = removeLeaf(node.first, targetId);
  if (nextFirst !== node.first && nextFirst) {
    return { ...node, first: nextFirst };
  }
  const nextSecond = removeLeaf(node.second, targetId);
  if (nextSecond !== node.second && nextSecond) {
    return { ...node, second: nextSecond };
  }
  return node;
}

function updateSplitRatioNode(
  node: PaneLayoutNode,
  splitId: string,
  nextRatio: number,
): PaneLayoutNode {
  if (node.kind === "leaf") return node;
  if (node.id === splitId) {
    return { ...node, ratio: Math.max(0.15, Math.min(0.85, nextRatio)) };
  }
  return {
    ...node,
    first: updateSplitRatioNode(node.first, splitId, nextRatio),
    second: updateSplitRatioNode(node.second, splitId, nextRatio),
  };
}

function resetSingleSplitNode(
  node: PaneLayoutNode,
  splitId: string,
): PaneLayoutNode {
  if (node.kind === "leaf") return node;
  if (node.id === splitId) {
    const n1 =
      node.dir === "h" ? widthUnits(node.first) : heightUnits(node.first);
    const n2 =
      node.dir === "h" ? widthUnits(node.second) : heightUnits(node.second);
    const ratio = Math.max(0.15, Math.min(0.85, n1 / Math.max(1, n1 + n2)));
    return { ...node, ratio };
  }
  return {
    ...node,
    first: resetSingleSplitNode(node.first, splitId),
    second: resetSingleSplitNode(node.second, splitId),
  };
}

export function addPaneRelative(
  side: PaneSplitSide,
  initialPath?: string,
  targetPaneId?: string,
) {
  const ids = allPaneIds();
  if (ids.length >= MAX_PANES) {
      pushToast(tf("Maximum of {n} panes reached", { n: MAX_PANES }), undefined, "warn");
    return;
  }
  const anchorId = targetPaneId ?? activePaneId();
  const anchorPane = getPaneState(anchorId);
  const newId = `pane-${paneSeq++}`;
  const newPath = initialPath ?? anchorPane.path;
  const dir: PaneSplitDir = side === "left" || side === "right" ? "h" : "v";
  const newLeaf: PaneLayoutNode = { kind: "leaf", paneId: newId };
  const anchorLeaf: PaneLayoutNode = { kind: "leaf", paneId: anchorId };
  const splitNode: PaneLayoutNode = {
    kind: "split",
    id: `split-${splitSeq++}`,
    dir,
    ratio: 0.5,
    first: side === "left" || side === "up" ? newLeaf : anchorLeaf,
    second: side === "left" || side === "up" ? anchorLeaf : newLeaf,
  };

  batch(() => {
    panesMap.update((m) => ({
      ...m,
      [newId]: makePaneState(newId, newPath),
    }));
    paneLayout.update((tree) => replaceLeaf(tree, anchorId, splitNode));
    activePaneId.set(newId);
    paneMode.set("dual");
    syncActiveWorkspaceTab();
  });
  if (backendLive()) {
    loadDirectoryFromBackend(newPath, newId).catch(() => {});
  }
  addLog(`[layout] added ${newId} (${side}) -> ${newPath}`);
  pushToast(tf("Added pane ({side})", { side: t(side) }), tf("{n} panes active", { n: ids.length + 1 }), "ok");
}

export function closePane(targetPaneId?: string) {
  const ids = allPaneIds();
  if (ids.length <= 1) {
    pushToast("Cannot close the last pane", undefined, "warn");
    return;
  }
  const id = targetPaneId ?? activePaneId();
  const nextTree = removeLeaf(paneLayout(), id);
  if (!nextTree) return;
  const remaining = leafIdsOf(nextTree);

  batch(() => {
    paneLayout.set(nextTree);
    panesMap.update((m) => {
      const next = { ...m };
      delete next[id];
      return next;
    });
    if (activePaneId() === id) {
      activePaneId.set(remaining[0]);
    }
    if (remaining.length === 1) {
      paneMode.set("single");
    }
    syncActiveWorkspaceTab();
  });
  addLog(`[layout] closed ${id}`);
  pushToast(
    "Closed pane",
    `${remaining.length} pane${remaining.length > 1 ? "s" : ""} remaining`,
    "info",
  );
}

export function equalizePanes() {
  paneLayout.update((tree) => equalizeNode(tree));
  addLog("[layout] equalized all pane splits");
  pushToast("Equalized pane splits", undefined, "ok");
}

export function setSplitRatio(splitId: string, ratio: number) {
  paneLayout.update((tree) => updateSplitRatioNode(tree, splitId, ratio));
}

export function resetSplitRatio(splitId: string) {
  paneLayout.update((tree) => resetSingleSplitNode(tree, splitId));
  addLog(`[layout] reset split ${splitId}`);
}

export function togglePaneMode() {
  const next: PaneMode = paneMode() === "dual" ? "single" : "dual";
  batch(() => {
    paneMode.set(next);
    if (next === "dual" && allPaneIds().length === 1) {
      addPaneRelative("right");
    }
    syncActiveWorkspaceTab();
  });
}

// --- Column Resize & Dock Reset ---

export function setPaneColumnWidth(
  paneId: string,
  col: "type" | "size" | "modified" | "ext" | "created" | "attributes",
  width: number,
) {
  const minW = minColumnWidth(col);
  const clamped = Math.round(Math.max(minW, Math.min(280, width)));
  updatePane(paneId, (p) => {
    if (col === "type") return { ...p, colTypeW: clamped };
    if (col === "size") return { ...p, colSizeW: clamped };
    if (col === "ext") return { ...p, colExtW: clamped };
    if (col === "created") return { ...p, colCreatedW: clamped };
    if (col === "attributes") return { ...p, colAttrsW: clamped };
    return { ...p, colModW: clamped };
  });
}

export function resetPaneColumns(
  paneId: string,
  col?: "type" | "size" | "modified" | "ext" | "created" | "attributes",
) {
  updatePane(paneId, (p) => {
    if (col === "type") return { ...p, colTypeW: DEFAULT_COL_TYPE_W };
    if (col === "size") return { ...p, colSizeW: DEFAULT_COL_SIZE_W };
    if (col === "modified") return { ...p, colModW: DEFAULT_COL_MOD_W };
    if (col === "ext") return { ...p, colExtW: DEFAULT_COL_EXT_W };
    if (col === "created") return { ...p, colCreatedW: DEFAULT_COL_CREATED_W };
    if (col === "attributes") return { ...p, colAttrsW: DEFAULT_COL_ATTRS_W };
    return {
      ...p,
      colTypeW: DEFAULT_COL_TYPE_W,
      colSizeW: DEFAULT_COL_SIZE_W,
      colModW: DEFAULT_COL_MOD_W,
      colExtW: DEFAULT_COL_EXT_W,
      colCreatedW: DEFAULT_COL_CREATED_W,
      colAttrsW: DEFAULT_COL_ATTRS_W,
    };
  });
}

export function resetSidebarWidth() {
  sidebarWidth.set(DEFAULT_SIDEBAR_W);
  schedulePersistSettings();
}

export function resetPreviewWidth() {
  previewWidth.set(DEFAULT_PREVIEW_W);
  schedulePersistSettings();
}

export function resetBottomDockHeight() {
  bottomDockHeight.set(DEFAULT_BOTTOM_H);
  schedulePersistSettings();
}

export const TAB_DRAG_THRESHOLD_PX = 5;

export function computeWorkspaceTabTargetIndex(
  drag: ActiveWorkspaceTabDrag,
): number {
  if (drag.slots.length <= 1) return drag.fromIndex;
  const maxLeft = Math.max(0, drag.stripWidth - drag.tabWidth);
  const rawLeft = drag.startLeft + drag.dx;
  const rawCenter = rawLeft + drag.tabWidth / 2;
  if (drag.dx < 0 && rawLeft <= 0) return 0;
  if (drag.dx > 0 && rawLeft >= maxLeft) return drag.slots.length - 1;
  let target = drag.fromIndex;
  if (drag.dx > 0) {
    for (let i = drag.fromIndex + 1; i < drag.slots.length; i++) {
      const s = drag.slots[i];
      if (rawCenter > s.left + s.width / 2) {
        target = i;
      }
    }
  } else if (drag.dx < 0) {
    for (let i = drag.fromIndex - 1; i >= 0; i--) {
      const s = drag.slots[i];
      if (rawCenter < s.left + s.width / 2) {
        target = i;
      }
    }
  }
  return target;
}

export function startDrag(drag: ActiveDrag) {
  activeDrag.set(drag);
}

export function updateDrag(pageX: number, pageY: number) {
  const d = activeDrag();
  if (!d) return;
  if (d.kind === "sidebar") {
    const next = Math.round(
      Math.max(176, Math.min(380, d.startSize + (pageX - d.startX))),
    );
    sidebarWidth.set(next);
  } else if (d.kind === "preview") {
    const next = Math.round(
      Math.max(220, Math.min(500, d.startSize - (pageX - d.startX))),
    );
    previewWidth.set(next);
  } else if (d.kind === "bottom") {
    const next = Math.round(
      Math.max(100, Math.min(360, d.startSize - (pageY - d.startY))),
    );
    bottomDockHeight.set(next);
  } else if (d.kind === "split") {
    const delta = d.dir === "h" ? pageX - d.startPos : pageY - d.startPos;
    const span = Math.max(160, d.containerSize);
    setSplitRatio(d.splitId, d.startRatio + delta / span);
  } else if (d.kind === "col") {
    const dx = pageX - d.startX;
    const nextW = d.startW + (d.invertDelta ? -dx : dx);
    setPaneColumnWidth(d.paneId, d.col, nextW);
  } else if (d.kind === "workspaceTab") {
    const dx = pageX - d.startX;
    const dragging = d.dragging || Math.abs(dx) >= TAB_DRAG_THRESHOLD_PX;
    if (!dragging) {
      activeDrag.set({ ...d, currentX: pageX, dx });
      return;
    }
    const nextDrag: ActiveWorkspaceTabDrag = {
      ...d,
      currentX: pageX,
      dx,
      dragging: true,
    };
    nextDrag.targetIndex = computeWorkspaceTabTargetIndex(nextDrag);
    activeDrag.set(nextDrag);
  }
}

export function endDrag() {
  const d = activeDrag();
  if (!d) return;
  if (d.kind === "workspaceTab") {
    batch(() => {
      if (d.dragging && d.targetIndex !== d.fromIndex) {
        moveWorkspaceTab(d.tabId, d.targetIndex);
      }
      activeDrag.set(null);
    });
    return;
  }
  activeDrag.set(null);
  schedulePersistSettings();
}

// --- Workspace Tabs & Tab Colors ---

function syncActiveWorkspaceTab() {
  const wsId = activeWorkspaceTabId();
  const ids = allPaneIds();
  const lp = getPaneState(ids[0] ?? activePaneId()).path;
  const rp = getPaneState(ids[1] ?? ids[0] ?? activePaneId()).path;
  const pm = paneMode();
  const title = leafName(activePaneState().path);
  const savedPanes = ids.map((pid) => ({ id: pid, path: getPaneState(pid).path }));
  const savedLayout = paneLayout();
  const savedActive = activePaneId();
  workspaceTabs.update((tabs) =>
    tabs.map((t) =>
      t.id === wsId
        ? {
            ...t,
            title: t.pinned ? t.title : title,
            leftPath: lp,
            rightPath: rp,
            paneMode: pm,
            panes: savedPanes,
            layout: savedLayout,
            activePane: savedActive,
          }
        : t,
    ),
  );
  schedulePersistSession();
}

export function selectWorkspaceTab(id: string) {
  if (activeWorkspaceTabId() === id) return;
  const target = workspaceTabs().find((t) => t.id === id);
  if (!target) return;
  batch(() => {
    syncActiveWorkspaceTab();
    applyTabPanesAndLayout(target);
    activeWorkspaceTabId.set(id);
  });
  if (backendLive()) {
    for (const pid of allPaneIds()) {
      loadDirectoryFromBackend(getPaneState(pid).path, pid).catch(() => {});
    }
  }
  schedulePersistSession();
}

export function togglePinWorkspaceTab(id: string) {
  let nextPinned = false;
  let tabTitle = "";
  workspaceTabs.update((tabs) =>
    tabs.map((t) => {
      if (t.id !== id) return t;
      nextPinned = !Boolean(t.pinned);
      tabTitle = t.title;
      return { ...t, pinned: nextPinned };
    }),
  );
  schedulePersistSession();
  pushToast(
    nextPinned ? "Pinned tab" : "Unpinned tab",
    tabTitle || id,
    "ok",
    "titlebar",
  );
}

let wsTabCounter = 0;

export function addWorkspaceTab(path?: string) {
  const lp = path ?? activePaneState().path;
  const ids = allPaneIds();
  const rp = getPaneState(ids[1] ?? ids[0]).path;
  const id = `ws-${Date.now().toString(36)}-${++wsTabCounter}`;
  batch(() => {
    syncActiveWorkspaceTab();
    workspaceTabs.update((tabs) => [
      ...tabs,
      {
        id,
        title: leafName(lp),
        leftPath: lp,
        rightPath: rp,
        paneMode: paneMode(),
      },
    ]);
    activeWorkspaceTabId.set(id);
    if (path) {
      navigatePane(activePaneId(), path);
    }
  });
  schedulePersistSession();
}

export function duplicateWorkspaceTab(id: string) {
  const src = workspaceTabs().find((t) => t.id === id);
  if (!src) return;
  const nextId = `ws-${Date.now().toString(36)}-${++wsTabCounter}`;
  batch(() => {
    syncActiveWorkspaceTab();
    workspaceTabs.update((tabs) => [
      ...tabs,
      { ...src, id: nextId, title: `${src.title} (2)` },
    ]);
    activeWorkspaceTabId.set(nextId);
  });
  schedulePersistSession();
  pushToast("Duplicated workspace tab", src.title, "ok");
}

export function closeWorkspaceTab(id: string, force = false) {
  const curr = workspaceTabs();
  if (curr.length <= 1) return;
  const target = curr.find((t) => t.id === id);
  if (target?.pinned) {
    pushToast("Tab is pinned", "Unpin tab before closing", "info", "titlebar");
    return;
  }
  if (!force && confirmCloseBusy()) {
    const runningCount = tasks().filter((t) => t.status === "running").length;
    if (runningCount > 0) {
      activeDialog.set({
        kind: "confirmCloseBusyTab",
        tabId: id,
        tabTitle: target?.title ?? "Workspace",
        runningCount,
      });
      return;
    }
  }
  const idx = curr.findIndex((t) => t.id === id);
  const next = curr.filter((t) => t.id !== id);
  if (next.length === 0) return;
  workspaceTabs.set(next);
  if (activeWorkspaceTabId() === id) {
    const fallback = next[Math.min(Math.max(0, idx - 1), next.length - 1)];
    if (fallback) {
      selectWorkspaceTab(fallback.id);
    }
  }
  schedulePersistSession();
}

export function closeOtherWorkspaceTabs(id: string) {
  const curr = workspaceTabs();
  const target = curr.find((t) => t.id === id);
  if (!target) return;
  const kept = curr.filter((t) => t.id === id || Boolean(t.pinned));
  if (kept.length === curr.length) {
    pushToast("No unpinned tabs to close", target.title, "info");
    return;
  }
  batch(() => {
    workspaceTabs.set(kept);
    if (activeWorkspaceTabId() !== id) {
      selectWorkspaceTab(id);
    }
  });
  schedulePersistSession();
  pushToast("Closed other unpinned tabs", target.title, "info");
}

export function moveWorkspaceTab(tabId: string, toIndex: number) {
  const curr = workspaceTabs();
  const fromIndex = curr.findIndex((t) => t.id === tabId);
  if (fromIndex < 0 || curr.length <= 1) return;
  const clampedTo = Math.max(0, Math.min(curr.length - 1, Math.round(toIndex)));
  if (fromIndex === clampedTo) return;
  const next = [...curr];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clampedTo, 0, moved);
  workspaceTabs.set(next);
  schedulePersistSession();
}

export const reorderWorkspaceTab = moveWorkspaceTab;

export function renameWorkspaceTab(id: string, nextTitle: string) {
  const clean = nextTitle.trim();
  if (!clean) return;
  workspaceTabs.update((tabs) =>
    tabs.map((t) => (t.id === id ? { ...t, title: clean } : t)),
  );
  schedulePersistSession();
  pushToast("Renamed workspace tab", clean, "ok");
}

export function setWorkspaceTabAccent(id: string, accent?: string) {
  workspaceTabs.update((tabs) =>
    tabs.map((t) => (t.id === id ? { ...t, accent } : t)),
  );
  schedulePersistSession();
  pushToast(
    accent ? "Updated tab color" : "Cleared tab color",
    accent ?? "Default theme tint",
    "ok",
  );
}

// --- LeftDock persistence: pin folders, add files / programs, new groups (ADR 0065) ---

export function pinFolderToPlaces(path: string, customLabel?: string) {
  const clean = path.trim();
  if (!clean) return;
  if (pinnedPlaces().some((p) => p.path.toLowerCase() === clean.toLowerCase())) {
    pushToast("Already pinned", leafName(clean), "info");
    return;
  }
  pinnedPlaces.update((prev) => [
    ...prev,
    {
      id: `pin-${Date.now()}`,
      label: customLabel || leafName(clean),
      path: clean,
      icon: "folderFill",
      color: "#2563eb",
    },
  ]);
  schedulePersistSession();
  pushToast("Pinned to Quick Access", leafName(clean), "ok");
}

export function unpinPlace(id: string) {
  pinnedPlaces.update((prev) => prev.filter((p) => p.id !== id));
  schedulePersistSession();
  pushToast("Removed pinned folder", undefined, "info");
}

/** Files that launch as programs and therefore belong in an app group. */
const LAUNCHABLE_EXT = /\.(exe|lnk|bat|cmd|com|msc|ps1|appref-ms|url)$/i;

export function isLaunchableEntryName(name: string): boolean {
  return LAUNCHABLE_EXT.test(name.trim());
}

/**
 * Where "Add to LeftDock" puts an entry: folders are pinned, programs and
 * shortcuts go to an app group, every other file to a file group.
 */
export function dockTargetKind(entry: Pick<FsEntry, "kind" | "name">): "pinned" | DockGroupKind {
  if (entry.kind === "folder") return "pinned";
  return isLaunchableEntryName(entry.name) ? "apps" : "file";
}

/** The topmost group of `kind` in the current LeftDock order (null if none). */
export function topDockGroupId(kind: DockGroupKind): string | null {
  const prefix = `${kind}:`;
  const block = leftDockBlocks().find((b) => b.startsWith(prefix));
  return block ? block.slice(prefix.length) : null;
}

function splitDockFilePath(full: string): { dir: string; leaf: string } {
  const cut = Math.max(full.lastIndexOf("\\"), full.lastIndexOf("/"));
  if (cut < 0) return { dir: "", leaf: full };
  const dir = full.slice(0, cut);
  return { dir: /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir, leaf: full.slice(cut + 1) };
}

/**
 * Add a file to a LeftDock group. `groupId` targets a specific group;
 * otherwise the topmost group of `kind` (as currently ordered) is used, or a
 * new "Pinned Files" / "Quick Launch" group is created. Returns the group id.
 */
export function addFileToDockGroup(
  kind: DockGroupKind,
  fullPath: string,
  entry: Pick<FsEntry, "name" | "extCategory" | "tag" | "sizeLabel">,
  groupId?: string,
): string | null {
  const clean = fullPath.trim();
  if (!clean) return null;
  const stamp = Date.now();
  const { dir, leaf } = splitDockFilePath(clean);
  const name = entry.name || leaf;
  const targetId = groupId ?? topDockGroupId(kind);
  let usedId = targetId ?? "";
  let groupLabel = "";
  let duplicate = false;
  if (kind === "file") {
    const item = {
      id: `pf-${stamp}`,
      label: name,
      dirPath: dir,
      extCategory: entry.extCategory,
      tag: entry.tag,
      sizeLabel: entry.sizeLabel,
    };
    pinnedFileGroups.update((groups) => {
      const g = targetId ? groups.find((x) => x.id === targetId) : undefined;
      if (!g) {
        usedId = `fg-${stamp}`;
        groupLabel = "Pinned Files";
        return [...groups, { id: usedId, label: groupLabel, items: [item] }];
      }
      groupLabel = g.label;
      if (g.items.some((it) => it.label === name && it.dirPath === dir)) {
        duplicate = true;
        return groups;
      }
      return groups.map((x) => (x.id === g.id ? { ...x, items: [item, ...x.items] } : x));
    });
  } else {
    const item = {
      id: `app-${stamp}`,
      label: name.replace(LAUNCHABLE_EXT, ""),
      target: clean,
      icon: "open" as const,
      color: "#2563eb",
    };
    appGroups.update((groups) => {
      const g = targetId ? groups.find((x) => x.id === targetId) : undefined;
      if (!g) {
        usedId = `grp-${stamp}`;
        groupLabel = "Quick Launch";
        return [...groups, { id: usedId, label: groupLabel, color: "#2563eb", items: [item] }];
      }
      groupLabel = g.label;
      if (g.items.some((it) => it.target.toLowerCase() === clean.toLowerCase())) {
        duplicate = true;
        return groups;
      }
      return groups.map((x) => (x.id === g.id ? { ...x, items: [item, ...x.items] } : x));
    });
  }
  if (duplicate) {
    pushToast(tf("Already in {group}", { group: groupLabel }), name, "info");
    return usedId;
  }
  schedulePersistSession();
  pushToast(tf("Added to Quick Access · {group}", { group: groupLabel }), name, "ok");
  return usedId;
}

/**
 * Context-menu "Add to LeftDock": route a folder / program / file entry to
 * the matching LeftDock block (see `dockTargetKind`). `kind` forces a group
 * kind for files (e.g. pin an `.exe` as a plain file).
 */
export function addEntryToLeftDock(
  fullPath: string,
  entry: FsEntry,
  kind?: DockGroupKind,
  groupId?: string,
): void {
  const target = kind ?? dockTargetKind(entry);
  if (target === "pinned") {
    pinFolderToPlaces(fullPath, entry.name);
    return;
  }
  addFileToDockGroup(target, fullPath, entry, groupId);
}

/** LeftDock group menu: add the active pane's selected file to this group. */
export function addSelectedToDockGroup(kind: DockGroupKind, groupId: string) {
  const entry = activeSelectedEntry();
  if (!entry || entry.kind !== "file") {
    pushToast("Select a file first", undefined, "warn");
    return;
  }
  addFileToDockGroup(kind, entryFullPath(currentPath(activePaneState()), entry), entry, groupId);
}

export function createDockGroup(kind: DockGroupKind, label: string, color?: string): string | null {
  const clean = label.trim();
  if (!clean) return null;
  const id = kind === "file" ? `fg-${Date.now()}` : `grp-${Date.now()}`;
  if (kind === "file") {
    pinnedFileGroups.update((prev) => [...prev, { id, label: clean, color, items: [] }]);
  } else {
    appGroups.update((prev) => [...prev, { id, label: clean, color, items: [] }]);
  }
  schedulePersistSession();
  pushToast(kind === "file" ? "Created file group" : "Created app group", clean, "ok");
  return id;
}

export function launchAppShortcut(target: string, label: string) {
  if (isRemoteUrl(target)) {
    activeDialog.set({ kind: "remoteSftp" });
    return;
  }
  if (backendLive()) {
    backend
      .shellOpen(target)
      .then(() => {
        pushToast(tf("Launched {label}", { label }), target, "ok");
        addLog(`[apps] launched ${target}`);
      })
      .catch((err) => {
        pushToast(tf("Cannot launch {label}", { label }), err.message, "danger");
      });
  } else {
    pushToast(tf("Launching {label}", { label }), target, "ok");
  }
}

/** Short sidebar badge for a bookmark's scheme. */
export function remoteBadge(scheme?: string): string {
  switch ((scheme || "sftp").toLowerCase()) {
    case "ftp":
    case "ftps":
    case "ftpes":
      return "FTP";
    case "webdav":
    case "webdavs":
      return "DAV";
    case "smb":
      return "SMB";
    default:
      return "SSH";
  }
}

export function saveRemoteBookmark(input: RemoteBookmarkDto & { password?: string }) {
  // Passwords are session-only (ADR 0063): never part of a saved bookmark.
  const { password: _dropped, ...bm } = input;
  remoteBookmarks.update((prev) => {
    const idx = prev.findIndex(
      (x) =>
        x.id === bm.id ||
        (x.host === bm.host && x.user === bm.user && (x.scheme || "sftp") === (bm.scheme || "sftp")),
    );
    const next = idx >= 0 ? prev.map((x, i) => (i === idx ? bm : x)) : [...prev, bm];
    if (backendLive()) {
      backend.saveRemoteBookmarks(next).catch(() => {});
    }
    return next;
  });
  const url = buildRemoteUrl(bm);
  vfsLocations.update((prev) => {
    if (prev.some((x) => x.path === url)) return prev;
    return [
      ...prev,
      {
        id: bm.id,
        label: bm.label,
        path: url,
        icon: "remote",
        badge: remoteBadge(bm.scheme),
        color: "#3fd0a8",
      },
    ];
  });
  schedulePersistSession();
}

/** The pane opposite `paneId` (itself when only one pane is visible). */
export function otherPaneId(paneId = activePaneId()): string {
  const ids = allPaneIds();
  if (ids.length <= 1) return paneId;
  const idx = ids.indexOf(paneId);
  return ids[(idx + 1) % ids.length];
}

/**
 * Connects to a remote server and opens it in `paneId`. Live mode calls
 * `remote.connect`, which keeps the password in the bridge's in-memory
 * session store only; it is never persisted or logged.
 */
export function connectRemote(params: RemoteConnectParams, paneId = activePaneId()): Promise<string> {
  const scheme = (params.scheme || "sftp").toLowerCase();
  const fallbackUrl = buildRemoteUrl(params);
  if (!backendLive()) {
    // Simulated server: seed a deterministic listing so the pane opens it.
    if (!dirs()[fallbackUrl]) {
      dirs.update((d) => ({ ...d, [fallbackUrl]: mockRemoteListing(fallbackUrl) }));
    }
    navigatePane(paneId, fallbackUrl);
    addLog(`[remote] mock connect ${scheme}://${params.host}`);
    return Promise.resolve(fallbackUrl);
  }
  // SFTP uses key auth through OpenSSH batch mode; navigate straight away.
  if (scheme === "sftp") {
    navigatePane(paneId, fallbackUrl);
    return Promise.resolve(fallbackUrl);
  }
  return backend.remoteConnect({ ...params, scheme }).then((res) => {
    navigatePane(paneId, res.url);
    addLog(`[remote] connected ${scheme}://${params.host}`);
    return res.url;
  });
}

// --- tailcat peer transfer (ADR 0054 / 0063) ---

export const tailcatAvailable = signal<boolean | null>(null);
export const tailcatPath = signal<string | null>(null);
export const peerShare = signal<TailcatShareDto | null>(null);
export const peerShareBusy = signal(false);
export const peerConnectBusy = signal(false);
export const peerConnections = signal<TailcatPeerDto[]>([]);
export const peerError = signal<string | null>(null);
let mockTailcatNextId = 1;

export function refreshTailcatStatus(): Promise<void> {
  if (!backendLive()) {
    tailcatAvailable.set(MOCK_TAILCAT.available);
    tailcatPath.set(MOCK_TAILCAT.path);
    return Promise.resolve();
  }
  return backend
    .tailcatStatus()
    .then((st) => {
      batch(() => {
        tailcatAvailable.set(st.available);
        tailcatPath.set(st.path);
        peerShare.set(st.sessions.shares[0] ?? null);
        peerConnections.set(st.sessions.peers);
      });
    })
    .catch(() => tailcatAvailable.set(false));
}

export function startPeerShare(dir: string, readWrite: boolean): Promise<void> {
  const clean = dir.trim();
  if (!clean || peerShareBusy() || peerShare()) return Promise.resolve();
  peerError.set(null);
  if (!backendLive()) {
    peerShare.set({
      id: mockTailcatNextId++,
      address: MOCK_TAILCAT.shareAddress,
      dir: clean,
      readWrite,
    });
    pushToast(t("Peer share started"), clean, "ok");
    return Promise.resolve();
  }
  peerShareBusy.set(true);
  return backend
    .tailcatShareStart(clean, readWrite)
    .then((share) => {
      peerShare.set(share);
      pushToast(t("Peer share started"), share.dir, "ok");
    })
    .catch((err) => {
      peerError.set(err.message);
      pushToast(t("Peer share failed"), err.message, "danger");
    })
    .finally(() => peerShareBusy.set(false));
}

export function stopPeerShare(): Promise<void> {
  const share = peerShare();
  if (!share) return Promise.resolve();
  peerShare.set(null);
  pushToast(t("Peer share stopped"), share.dir, "ok");
  if (!backendLive()) return Promise.resolve();
  return backend
    .tailcatShareStop(share.id)
    .then(() => undefined)
    .catch(() => undefined);
}

export function copyPeerAddress() {
  const share = peerShare();
  if (share) copyTextToClipboard(share.address, t("Copied peer address"));
}

/** Forwards a `tc…` address to a loopback SFTP port and opens it in the
 *  other pane for side-by-side transfer. */
export function connectToPeer(address: string): Promise<void> {
  const addr = address.trim();
  peerError.set(null);
  if (!isTailcatAddress(addr)) {
    peerError.set(t("Not a tailcat address (expected tc…)"));
    return Promise.resolve();
  }
  if (peerConnectBusy()) return Promise.resolve();
  const target = otherPaneId();
  const open = (peer: TailcatPeerDto) => {
    peerConnections.update((prev) => [...prev, peer]);
    navigatePane(target, peer.url);
    pushToast(t("Connected to peer"), peer.url, "ok");
    activeDialog.set(null);
  };
  if (!backendLive()) {
    open({
      id: mockTailcatNextId++,
      port: MOCK_TAILCAT.forwardPort,
      url: MOCK_TAILCAT.peerUrl,
    });
    return Promise.resolve();
  }
  peerConnectBusy.set(true);
  return backend
    .tailcatConnect(addr)
    .then(open)
    .catch((err) => {
      peerError.set(err.message);
      pushToast(t("Peer connection failed"), err.message, "danger");
    })
    .finally(() => peerConnectBusy.set(false));
}

export function disconnectPeer(id: number): Promise<void> {
  peerConnections.update((prev) => prev.filter((p) => p.id !== id));
  if (!backendLive()) return Promise.resolve();
  return backend
    .tailcatDisconnect(id)
    .then(() => undefined)
    .catch(() => undefined);
}

// --- Selection & Navigation ---

export function moveSelectionBy(delta: -1 | 1) {
  const id = activePaneId();
  const pane = getPaneState(id);
  if (pane.viewMode === "tree") {
    const rows = treeRowsForPane(pane);
    if (rows.length === 0) return;
    const tPath = treeSelectedPath()[pane.id];
    const idx = tPath
      ? rows.findIndex(
          (r) => normalizeSizeKey(r.fullPath) === normalizeSizeKey(tPath),
        )
      : rows.findIndex(
          (r) => r.depth === 0 && pane.selectedNames.includes(r.entry.name),
        );
    const nextIdx =
      idx < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, idx + delta));
    treeSelectRow(pane.id, rows[nextIdx]);
    return;
  }
  const list = sortedEntries(pane);
  if (list.length === 0) return;
  const current = pane.selectedNames[pane.selectedNames.length - 1];
  const idx = list.findIndex((e) => e.name === current);
  const nextIdx =
    idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
  selectEntry(id, list[nextIdx].name);
}

export function openActiveSelection() {
  const pane = activePaneState();
  if (pane.viewMode === "tree") {
    const tPath = treeSelectedPath()[pane.id];
    const rows = treeRowsForPane(pane);
    const cur = tPath
      ? rows.find((r) => normalizeSizeKey(r.fullPath) === normalizeSizeKey(tPath))
      : rows.find((r) => r.depth === 0 && pane.selectedNames.includes(r.entry.name));
    if (cur) {
      if (cur.entry.kind === "folder") {
        treeHandleArrow("right");
        return;
      }
      openEntry(pane.id, cur.entry, cur.parentPath);
      return;
    }
  }
  const entry = activeSelectedEntry();
  if (!entry) return;
  openEntry(activePaneId(), entry);
}

export function cycleActivePane() {
  const ids = allPaneIds();
  if (ids.length <= 1) return;
  const idx = ids.indexOf(activePaneId());
  const next = ids[(idx + 1) % ids.length];
  activePaneId.set(next);
  refreshActivePreview();
}

export function navigatePane(
  paneId: string,
  rawPath: string,
  pushHistory = true,
) {
  const path = rawPath.trim();
  if (!path) return;

  if (backendLive() && !path.startsWith("search://")) {
    batch(() => {
      activePaneId.set(paneId);
      updatePane(paneId, (p) => {
        const nextHist = pushHistory
          ? [...p.history.slice(0, p.historyIndex + 1), path]
          : p.history;
        const nextIdx = pushHistory ? nextHist.length - 1 : p.historyIndex;
        return {
          ...p,
          path,
          history: nextHist,
          historyIndex: nextIdx,
          editingAddress: false,
        };
      });
      syncActiveWorkspaceTab();
    });
    addLog(`[nav] ${paneId} -> ${path}`);
    loadDirectoryFromBackend(path, paneId).catch(() => {});
    return;
  }

  const target =
    dirs()[path] || path.startsWith("search://")
      ? path
      : "D:\\Projects\\OwlCommander";
  batch(() => {
    activePaneId.set(paneId);
    updatePane(paneId, (p) => {
      const nextHist = pushHistory
        ? [...p.history.slice(0, p.historyIndex + 1), target]
        : p.history;
      const nextIdx = pushHistory ? nextHist.length - 1 : p.historyIndex;
      const first = dirs()[target]?.[0]?.name;
      return {
        ...p,
        path: target,
        history: nextHist,
        historyIndex: nextIdx,
        selectedNames: first ? [first] : [],
        anchorName: first ?? null,
        editingAddress: false,
      };
    });
    syncActiveWorkspaceTab();
  });
  addLog(`[nav] ${paneId} -> ${target}`);
}

export function goBack(paneId: string) {
  const pane = getPaneState(paneId);
  if (pane.historyIndex <= 0) return;
  const nextIdx = pane.historyIndex - 1;
  const target = pane.history[nextIdx];
  batch(() => {
    updatePane(paneId, (p) => ({
      ...p,
      path: target,
      historyIndex: nextIdx,
      selectedNames: [],
    }));
    syncActiveWorkspaceTab();
  });
  if (backendLive()) {
    loadDirectoryFromBackend(target, paneId).catch(() => {});
  }
}

export function goForward(paneId: string) {
  const pane = getPaneState(paneId);
  if (pane.historyIndex >= pane.history.length - 1) return;
  const nextIdx = pane.historyIndex + 1;
  const target = pane.history[nextIdx];
  batch(() => {
    updatePane(paneId, (p) => ({
      ...p,
      path: target,
      historyIndex: nextIdx,
      selectedNames: [],
    }));
    syncActiveWorkspaceTab();
  });
  if (backendLive()) {
    loadDirectoryFromBackend(target, paneId).catch(() => {});
  }
}

export function goUp(paneId: string) {
  const path = currentPath(getPaneState(paneId));
  const parent = upPath(path, backendLive());
  if (parent) navigatePane(paneId, parent);
}

export function selectEntry(
  paneId: string,
  name: string,
  mods?: { ctrl?: boolean; shift?: boolean },
) {
  batch(() => {
    activePaneId.set(paneId);
    updatePane(paneId, (p) => {
      const entries = sortedEntries(p);
      if (mods?.shift && p.anchorName) {
        const a = entries.findIndex((e) => e.name === p.anchorName);
        const b = entries.findIndex((e) => e.name === name);
        if (a >= 0 && b >= 0) {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          return {
            ...p,
            selectedNames: entries.slice(lo, hi + 1).map((e) => e.name),
          };
        }
      }
      if (mods?.ctrl) {
        const exists = p.selectedNames.includes(name);
        const next = exists
          ? p.selectedNames.filter((n) => n !== name)
          : [...p.selectedNames, name];
        return { ...p, selectedNames: next, anchorName: name };
      }
      return { ...p, selectedNames: [name], anchorName: name };
    });
  });
  refreshActivePreview();
}

export function selectAllInActivePane() {
  const paneId = activePaneId();
  const list = sortedEntries(getPaneState(paneId));
  updatePane(paneId, (p) => ({
    ...p,
    selectedNames: list.map((e) => e.name),
    anchorName: list[0]?.name ?? null,
  }));
  pushToast(tf("Selected all {n} items", { n: list.length }), undefined, "info");
}

export function invertSelectionInActivePane() {
  const paneId = activePaneId();
  const pane = getPaneState(paneId);
  const curr = new Set(pane.selectedNames);
  const next = sortedEntries(pane)
    .filter((e) => !curr.has(e.name))
    .map((e) => e.name);
  updatePane(paneId, (p) => ({ ...p, selectedNames: next }));
  pushToast(tf("Inverted selection ({n} selected)", { n: next.length }), undefined, "info");
}

function wildcardToRegex(glob: string): RegExp {
  const escaped = glob
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

export function applyGroupSelection(pattern: string, select: boolean) {
  const paneId = activePaneId();
  const pane = getPaneState(paneId);
  const parts = pattern.split("|").map((s) => s.trim());
  const includes = (parts[0] ?? "*")
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(wildcardToRegex);
  const excludes = (parts[1] ?? "")
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(wildcardToRegex);

  const matches = sortedEntries(pane)
    .filter((e) => {
      const okInc =
        includes.length === 0 || includes.some((r) => r.test(e.name));
      const okExc = excludes.some((r) => r.test(e.name));
      return okInc && !okExc;
    })
    .map((e) => e.name);

  const matchSet = new Set(matches);
  updatePane(paneId, (p) => {
    if (select) {
      const merged = new Set([...p.selectedNames, ...matches]);
      return { ...p, selectedNames: [...merged] };
    }
    return {
      ...p,
      selectedNames: p.selectedNames.filter((n) => !matchSet.has(n)),
    };
  });
  pushToast(
    select
      ? `Selected ${matches.length} matching item(s)`
      : `Unselected ${matches.length} item(s)`,
    pattern,
    "ok",
  );
}

export function openEntry(
  paneId: string,
  entry: FsEntry,
  parentPathOverride?: string,
) {
  const base = parentPathOverride ?? currentPath(getPaneState(paneId));
  if (base.startsWith("search://") && entry.originalPath) {
    navigatePane(paneId, entry.originalPath);
    selectEntry(paneId, entry.name);
    return;
  }
  if (entry.targetPath) {
    navigatePane(paneId, entry.targetPath);
    return;
  }
  if (entry.kind === "folder") {
    const candidate = joinPath(base, entry.name);
    if (backendLive() || dirs()[candidate]) {
      navigatePane(paneId, candidate);
      return;
    }
    pushToast(tf("Opened folder \"{name}\"", { name: entry.name }), t("Mock directory preview"), "info");
    return;
  }
  if (backendLive() && detectProvider(base) === "local") {
    const full = entryFullPath(base, entry);
    backend
      .shellOpen(full)
      .then(() => {
        addLog(`[shell] open ${full}`);
      })
      .catch((err) => {
        pushToast("Cannot open file", err.message, "danger");
      });
    return;
  }
  quickLookOpen.set(true);
}

export function openPathInOtherPane(targetPath: string, fromPaneId?: string) {
  const ids = allPaneIds();
  const srcId = fromPaneId ?? activePaneId();
  const other = ids.find((id) => id !== srcId);
  if (other && paneMode() === "dual") {
    navigatePane(other, targetPath);
  } else {
    addPaneRelative("right", targetPath, srcId);
  }
}

export function toggleSort(paneId: string, key: SortKey) {
  updatePane(paneId, (p) => ({
    ...p,
    sortKey: key,
    sortDir: p.sortKey === key && p.sortDir === "asc" ? "desc" : "asc",
  }));
}

// --- Native Shell & OS Clipboard Helpers ---

export function copyTextToClipboard(text: string, label = "Copied path") {
  if (backendLive()) {
    backend.setClipboardText(text).catch(() => {});
  }
  pushToast(label, text, "ok");
}

export function revealEntryInExplorer(
  paneId: string,
  entry: FsEntry,
  parentPathOverride?: string,
) {
  const base = parentPathOverride ?? currentPath(getPaneState(paneId));
  const full = entryFullPath(base, entry);
  if (backendLive() && detectProvider(base) === "local") {
    backend
      .shellReveal(full)
      .then(() => addLog(`[shell] reveal ${full}`))
      .catch((err) => pushToast("Reveal failed", err.message, "danger"));
  } else {
    pushToast("Reveal in Explorer", full, "info");
  }
}

export async function checkForUpdates(
  interactive = false,
): Promise<UpdateCheckDto | null> {
  if (updateChecking()) return updateInfo();
  updateChecking.set(true);
  if (interactive) {
    updateStatusMessage.set("Checking for updates...");
  }
  try {
    if (!backendLive()) {
      const mockInfo: UpdateCheckDto = {
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        updateAvailable: false,
        installMode: "portable",
        assetKind: "portable-zip",
        assetUrl: "https://owlcommander.pages.dev/dl/OwlCommander-portable.zip",
        assetSize: 0,
        sha256Url:
          "https://owlcommander.pages.dev/dl/OwlCommander-portable.zip.sha256",
        installerUrl: "https://owlcommander.pages.dev/dl/OwlCommander-setup.exe",
        portableZipUrl:
          "https://owlcommander.pages.dev/dl/OwlCommander-portable.zip",
      };
      updateInfo.set(mockInfo);
      if (interactive) {
        const msg = `OwlCommander ${APP_VERSION} is up to date.`;
        updateStatusMessage.set(msg);
        pushToast("Update Check", msg, "ok");
      }
      return mockInfo;
    }

    const res = await backend.checkUpdate();
    updateInfo.set(res);
    if (res.updateAvailable) {
      const msg = `Update v${res.latestVersion} ready (${res.installMode})`;
      updateStatusMessage.set(msg);
      addLog(`[update] ${msg} -> ${res.assetUrl}`);
      pushToast(
        "Update available",
        `v${res.latestVersion} (${res.installMode})`,
        "ok",
        "titlebar",
      );
    } else {
      const msg = `OwlCommander ${res.currentVersion} is up to date.`;
      if (interactive) {
        updateStatusMessage.set(msg);
        pushToast("Update Check", msg, "ok");
      }
    }
    return res;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    addLog(`[update] check failed: ${errMsg}`);
    if (interactive) {
      updateStatusMessage.set(`Update check failed: ${errMsg}`);
      pushToast("Update check failed", errMsg, "danger");
    }
    return null;
  } finally {
    updateChecking.set(false);
  }
}

export async function installAvailableUpdate(): Promise<UpdateApplyDto | null> {
  const info = updateInfo();
  if (updateInstalling() || !info?.updateAvailable) return null;
  updateInstalling.set(true);
  updateStatusMessage.set("Installing update...");
  try {
    if (!backendLive()) {
      const mockRes: UpdateApplyDto = {
        started: true,
        restartRequired: false,
        installMode: info.installMode,
        version: info.latestVersion,
        assetPath: info.assetUrl,
      };
      updateStatusMessage.set(`Update v${info.latestVersion} ready (${info.installMode})`);
      pushToast("Update Check", `v${info.latestVersion} (${info.installMode})`, "ok");
      return mockRes;
    }
    const res = await backend.applyUpdate();
    addLog(`[update] applying v${res.version} (${res.installMode}) from ${res.assetPath}`);
    updateStatusMessage.set(`Installing v${res.version} (${res.installMode})...`);
    pushToast("Installing update...", `v${res.version} (${res.installMode})`, "ok");
    if (res.restartRequired) {
      flushPersistSettings();
      backend.shutdown();
      setTimeout(() => {
        try {
          Application.quit();
        } catch {}
      }, 250);
    }
    return res;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    addLog(`[update] install failed: ${errMsg}`);
    updateStatusMessage.set(`Update install failed: ${errMsg}`);
    pushToast("Update install failed", errMsg, "danger");
    return null;
  } finally {
    updateInstalling.set(false);
  }
}

export function openSystemShellMenu(
  paneId: string,
  entry?: FsEntry,
  parentPathOverride?: string,
  deferMs = 50,
) {
  const base = parentPathOverride ?? currentPath(getPaneState(paneId));
  const full = entry ? entryFullPath(base, entry) : base;
  if (backendLive() && detectProvider(base) === "local") {
    const invoke = () => {
      backend
        .shellContextMenu(full)
        .then(() => addLog(`[shell] context menu ${full}`))
        .catch((err) => pushToast("System menu failed", err.message, "danger"));
    };
    if (deferMs > 0) {
      setTimeout(invoke, deferMs);
    } else {
      invoke();
    }
  } else {
    pushToast("Open system menu...", full, "info");
    addLog(`[shell] context menu (mock) ${full}`);
  }
}

export function showEntryProperties(
  paneId: string,
  entry: FsEntry,
  parentPathOverride?: string,
) {
  const base = parentPathOverride ?? currentPath(getPaneState(paneId));
  const full = entryFullPath(base, entry);
  if (backendLive() && detectProvider(base) === "local") {
    backend
      .shellProperties(full)
      .then(() => addLog(`[shell] properties ${full}`))
      .catch((err) => pushToast("Properties failed", err.message, "danger"));
  } else {
    pushToast("Properties", `${entry.name} (${entry.sizeLabel})`, "info");
  }
}

export function openWithEntry(
  paneId: string,
  entry: FsEntry,
  parentPathOverride?: string,
) {
  const base = parentPathOverride ?? currentPath(getPaneState(paneId));
  const full = entryFullPath(base, entry);
  activeDialog.set({ kind: "openWith", path: full, name: entry.name });
}

// --- Dispatched File Operations ---

export function copyOrCutSelection(mode: "copy" | "cut") {
  const pane = activePaneState();
  const base = currentPath(pane);
  const items = sortedEntries(pane).filter((e) =>
    pane.selectedNames.includes(e.name),
  );
  if (items.length === 0) return;
  clipboard.set({ mode, items, sourceDir: base });
  if (backendLive() && detectProvider(base) === "local") {
    const paths = items.map((e) => entryFullPath(base, e));
    backend.setClipboardFiles(paths).catch(() => {});
  }
  pushToast(
    `${mode === "copy" ? "Copied" : "Cut"} ${items.length} item${items.length > 1 ? "s" : ""}`,
    items.map((i) => i.name).join(", "),
    "ok",
  );
  addLog(
    `[clipboard] ${mode} (${items.length}): ${items.map((i) => i.name).join(", ")}`,
  );
}

export function pasteToActivePane() {
  const paneId = activePaneId();
  const destDir = currentPath(getPaneState(paneId));
  const clip = clipboard();

  if (backendLive()) {
    if (detectProvider(destDir) === "archive" || detectProvider(destDir) === "trash") {
      pushToast("Destination is read-only", destDir, "warn");
      return;
    }
    const runWithSources = (isMove: boolean, sources: string[]) => {
      if (sources.length === 0) {
        pushToast("Clipboard is empty", "Copy or cut files first", "warn");
        return;
      }
      backend
        .checkConflicts(sources, destDir)
        .then((conflicts) => {
          if (conflicts.length > 0) {
            activeDialog.set({
              kind: "conflict",
              isMove,
              sources,
              destDir,
              conflicts,
            });
          } else {
            executeCopyOrMove(isMove, sources, destDir, "rename");
          }
        })
        .catch((err) => {
          pushToast("Paste preflight failed", err.message, "danger");
        });
    };

    if (clip && clip.items.length > 0 && clip.sourceDir) {
      const sources = clip.items.map((it) =>
        entryFullPath(clip.sourceDir!, it),
      );
      runWithSources(clip.mode === "cut", sources);
    } else {
      // Try OS CF_HDROP clipboard (copied from Windows Explorer!)
      backend
        .getClipboardFiles()
        .then((res) => runWithSources(false, res.paths))
        .catch(() =>
          pushToast("Clipboard is empty", "Copy or cut files first", "warn"),
        );
    }
    return;
  }

  // Mock fallback
  if (!clip || clip.items.length === 0) {
    pushToast("Clipboard is empty", "Copy or cut files first", "warn");
    return;
  }
  pushUndoSnapshot();
  dirs.update((prev) => {
    const existing = prev[destDir] ?? [];
    const existingNames = new Set(existing.map((e) => e.name));
    const added = clip.items.map((item, idx) => {
      const name = existingNames.has(item.name)
        ? `${item.name.replace(/(\.[^.]+)?$/, "")}_copy${idx || ""}${item.name.match(/\.[^.]+$/)?.[0] ?? ""}`
        : item.name;
      return {
        ...item,
        id: `${item.id}-paste-${Date.now()}-${idx}`,
        name,
        modified: "Just now",
        modifiedOrder: 120,
      };
    });
    return { ...prev, [destDir]: [...added, ...existing] };
  });
  pushToast(
    `Pasted ${clip.items.length} item${clip.items.length > 1 ? "s" : ""}`,
    `Into ${leafName(destDir)}`,
    "ok",
  );
  addLog(`[ops] paste ${clip.items.length} items -> ${destDir}`);
}

export function executeCopyOrMove(
  isMove: boolean,
  sources: string[],
  destDir: string,
  policy: "rename" | "replace" | "skip",
) {
  const call = isMove
    ? backend.moveItems(sources, destDir, policy)
    : backend.copyItems(sources, destDir, policy);
  call
    .then((res) => {
      realCanUndo.set(res.canUndo);
      realCanRedo.set(res.canRedo);
      if (isMove) clipboard.set(null);
      pushToast(
        `${isMove ? "Moved" : "Copied"} ${res.count} item(s)`,
        `Into ${leafName(destDir)}`,
        "ok",
      );
      addLog(
        `[ops] ${isMove ? "move" : "copy"} (${res.count}) -> ${destDir} [policy=${policy}]`,
      );
      refreshAllVisiblePanes();
    })
    .catch((err) => {
      pushToast(
        `${isMove ? "Move" : "Copy"} failed`,
        err.message,
        "danger",
      );
      addLog(`[ops] error: ${err.message}`);
    });
}

export function trashSelected(forcePermanent = false, skipAsk = false) {
  const paneId = activePaneId();
  const pane = getPaneState(paneId);
  const path = currentPath(pane);
  if (pane.selectedNames.length === 0) return;
  const names = new Set(pane.selectedNames);
  const removed = (dirs()[path] ?? []).filter((e) => names.has(e.name));
  if (removed.length === 0) return;

  const prov = detectProvider(path);
  const cap = dirCapabilities()[path]?.deleteCapability;
  const capReason = dirCapabilities()[path]?.deleteReason;

  if (prov === "archive" || cap === "unsupported") {
    pushToast(
      "Cannot delete in read-only location",
      capReason ?? "Archives are read-only containers.",
      "warn",
    );
    return;
  }

  const mustConfirmPermanent =
    forcePermanent || prov === "trash" || prov === "sftp" || cap === "permanent";

  if (mustConfirmPermanent) {
    const sources = removed.map((e) => entryFullPath(path, e));
    const binPaths = removed
      .map((e) => e.binPath)
      .filter((x): x is string => Boolean(x));
    activeDialog.set({
      kind: "permanentDeleteConfirm",
      sources,
      names: removed.map((e) => e.name),
      reason:
        prov === "trash"
          ? "Items removed from the Recycle Bin are permanently destroyed and cannot be recovered."
          : capReason ??
            "These items will be permanently deleted without going to the Recycle Bin.",
      isTrashPurge: prov === "trash",
      binPaths,
      isRecycleAsk: false,
    });
    return;
  }

  if (deleteAskFirst() && !skipAsk) {
    const sources = removed.map((e) => entryFullPath(path, e));
    activeDialog.set({
      kind: "permanentDeleteConfirm",
      sources,
      names: removed.map((e) => e.name),
      reason: "Move the selected item(s) to the Windows Recycle Bin?",
      isRecycleAsk: true,
    });
    return;
  }

  if (backendLive()) {
    const sources = removed.map((e) => entryFullPath(path, e));
    backend
      .deleteItems(sources, false, false)
      .then(() => {
        pushToast(
          `Moved ${removed.length} item(s) to Recycle Bin`,
          removed.map((r) => r.name).join(", "),
          "warn",
        );
        addLog(`[ops] recycle (${removed.length}) from ${path}`);
        refreshAllVisiblePanes();
        loadDirectoryFromBackend("trash://").catch(() => {});
      })
      .catch((err) => {
        if (String(err.message).includes("PERMANENT_DELETE_REQUIRES_CONFIRMATION")) {
          activeDialog.set({
            kind: "permanentDeleteConfirm",
            sources,
            names: removed.map((e) => e.name),
            reason:
              "This location has no Recycle Bin. Confirm to permanently delete these items.",
          });
        } else {
          pushToast("Delete failed", err.message, "danger");
        }
      });
    return;
  }

  // Mock fallback
  pushUndoSnapshot();
  batch(() => {
    dirs.update((prev) => {
      const nextCurr = (prev[path] ?? []).filter((e) => !names.has(e.name));
      const nextTrash =
        path === "trash://"
          ? nextCurr
          : [
              ...removed.map((item) => ({
                ...item,
                originalPath: `${path}\\${item.name}`,
                deletedAt: "Just now",
              })),
              ...(prev["trash://"] ?? []),
            ];
      return { ...prev, [path]: nextCurr, "trash://": nextTrash };
    });
    updatePane(paneId, (p) => ({ ...p, selectedNames: [] }));
  });

  pushToast(
    `Moved ${removed.length} item(s) to Recycle Bin`,
    removed.map((r) => r.name).join(", "),
    "warn",
  );
  addLog(`[ops] trash (${removed.length}) from ${path}`);
}

export function executeConfirmedPermanentDelete(
  sources: string[],
  names: string[],
  isTrashPurge?: boolean,
  binPaths?: string[],
) {
  if (backendLive()) {
    const promise =
      isTrashPurge && binPaths && binPaths.length > 0
        ? backend.purgeTrash(binPaths)
        : backend.deleteItems(sources, true, true);
    promise
      .then(() => {
        pushToast(
          `Permanently deleted ${names.length} item(s)`,
          names.join(", "),
          "danger",
        );
        addLog(`[ops] permanent delete (${names.length})`);
        refreshAllVisiblePanes();
        loadDirectoryFromBackend("trash://").catch(() => {});
      })
      .catch((err) => {
        pushToast("Permanent delete failed", err.message, "danger");
      });
    return;
  }

  // Mock mode
  const paneId = activePaneId();
  const path = currentPath(getPaneState(paneId));
  const set = new Set(names);
  pushUndoSnapshot();
  batch(() => {
    dirs.update((prev) => ({
      ...prev,
      [path]: (prev[path] ?? []).filter((e) => !set.has(e.name)),
    }));
    updatePane(paneId, (p) => ({ ...p, selectedNames: [] }));
  });
      pushToast(tf("Permanently deleted {n} item(s)", { n: names.length }), names.join(", "), "warn");
}

export function restoreSelectedFromTrash() {
  const pane = activePaneState();
  if (currentPath(pane) !== "trash://") return;
  const selected = sortedEntries(pane).filter((e) =>
    pane.selectedNames.includes(e.name),
  );
  if (selected.length === 0) {
    pushToast("Select recycled items to restore", undefined, "warn");
    return;
  }
  if (backendLive()) {
    const binPaths = selected
      .map((e) => e.binPath)
      .filter((x): x is string => Boolean(x));
    backend
      .restoreTrash(binPaths)
      .then((res) => {
        pushToast(tf("Restored {n} item(s)", { n: res.restored }), undefined, "ok");
        addLog(`[trash] restored ${res.restored} item(s)`);
        loadDirectoryFromBackend("trash://", activePaneId()).catch(() => {});
      })
      .catch((err) => pushToast("Restore failed", err.message, "danger"));
    return;
  }
  // Mock mode restore
  const names = new Set(selected.map((s) => s.name));
  pushUndoSnapshot();
  dirs.update((prev) => ({
    ...prev,
    "trash://": (prev["trash://"] ?? []).filter((e) => !names.has(e.name)),
  }));
  pushToast(tf("Restored {n} item(s)", { n: selected.length }), undefined, "ok");
}

export function emptyRecycleBin() {
  if (backendLive()) {
    backend
      .emptyTrash()
      .then(() => {
        pushToast("Emptied System Recycle Bin", undefined, "warn");
        addLog("[trash] emptied system recycle bin");
        loadDirectoryFromBackend("trash://").catch(() => {});
      })
      .catch((err) => pushToast("Empty Recycle Bin failed", err.message, "danger"));
    return;
  }
  const count = (dirs()["trash://"] ?? []).length;
  if (count === 0) {
    pushToast("Recycle Bin is already empty", undefined, "info");
    return;
  }
  pushUndoSnapshot();
  dirs.update((prev) => ({ ...prev, "trash://": [] }));
  pushToast(tf("Emptied Recycle Bin ({n} items)", { n: count }), undefined, "warn");
  addLog(`[ops] emptied recycle bin (${count})`);
}

function executeRenameItem(
  paneId: string,
  dirPath: string,
  oldName: string,
  fullPath: string,
  clean: string,
) {
  const pane = getPaneState(paneId);
  const paneRoot = currentPath(pane);
  const sameAsRoot =
    dirPath.toLowerCase().replace(/\\+$/, "") ===
    paneRoot.toLowerCase().replace(/\\+$/, "");

  if (backendLive()) {
    backend
      .renameItem(fullPath, clean)
      .then((res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        pushToast("Renamed item", `${oldName} -> ${clean}`, "ok");
        addLog(`[ops] rename ${oldName} -> ${clean}`);
        if (sameAsRoot) {
          loadDirectoryFromBackend(dirPath, paneId).then(() => {
            selectEntry(paneId, clean);
          });
        } else {
          loadDirectoryFromBackend(dirPath, paneId);
        }
      })
      .catch((err) => pushToast("Rename failed", err.message, "danger"));
    return;
  }

  // Mock fallback
  pushUndoSnapshot();
  dirs.update((prev) => ({
    ...prev,
    [dirPath]: (prev[dirPath] ?? []).map((e) =>
      e.name === oldName ? { ...e, name: clean, modified: "Just now" } : e,
    ),
  }));
  if (sameAsRoot) {
    updatePane(paneId, (p) => ({ ...p, selectedNames: [clean] }));
  }
  const renamedFull = joinPath(dirPath, clean);
  if (treeSelectedPath()[paneId] === fullPath) {
    treeSelectedPath.update((prev) => ({ ...prev, [paneId]: renamedFull }));
  }
  pushToast("Renamed item", `${oldName} -> ${clean}`, "ok");
  addLog(`[ops] rename ${oldName} -> ${clean}`);
}

export function startInlineRename(
  paneId: string,
  entryName?: string,
  overrideDir?: string,
) {
  const pane = getPaneState(paneId);
  const dirPath = overrideDir ?? currentPath(pane);
  let targetEntry: FsEntry | undefined;
  let targetDir = dirPath;

  if (entryName) {
    targetEntry = (dirs()[dirPath] ?? []).find((e) => e.name === entryName);
    if (!targetEntry) {
      targetEntry = sortedEntries(pane).find((e) => e.name === entryName);
    }
  } else if (pane.viewMode === "tree") {
    const selTreePath = treeSelectedPath()[paneId];
    if (selTreePath) {
      const row = treeRowsForPane(pane).find((r) => r.fullPath === selTreePath);
      if (row) {
        targetEntry = row.entry;
        targetDir = row.parentPath;
      }
    }
  }
  if (!targetEntry) {
    const first = pane.selectedNames[0];
    if (first) {
      targetEntry = sortedEntries(pane).find((e) => e.name === first);
    }
  }
  if (!targetEntry) return;

  activePaneId.set(paneId);
  const fullPath = entryFullPath(targetDir, targetEntry);
  inlineRename.set({
    paneId,
    dirPath: targetDir,
    name: targetEntry.name,
    fullPath,
    isFolder: targetEntry.kind === "folder",
    draft: targetEntry.name,
  });
}

export function updateInlineRenameDraft(value: string) {
  inlineRename.update((cur) => (cur ? { ...cur, draft: value } : null));
}

export function cancelInlineRename() {
  if (inlineRename() !== null) {
    inlineRename.set(null);
  }
}

export function commitInlineRename(rawText?: string) {
  const cur = inlineRename();
  if (!cur) return;
  inlineRename.set(null);
  const clean = (rawText ?? cur.draft).trim();
  if (!clean || clean === cur.name) return;
  executeRenameItem(cur.paneId, cur.dirPath, cur.name, cur.fullPath, clean);
}

export function applyNewOrRename(name: string) {
  const modal = newItemModal();
  const clean = name.trim();
  if (!modal || !clean) return;
  const paneId = activePaneId();
  const pane = getPaneState(paneId);
  const path = currentPath(pane);
  const isFolder = modal.kind === "folder";

  if (backendLive()) {
    backend
      .createItems(path, [clean], isFolder)
      .then((res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        pushToast(isFolder ? t("Created folder") : t("Created file"), clean, "ok");
        addLog(`[ops] create ${isFolder ? "dir" : "file"} ${clean}`);
        loadDirectoryFromBackend(path, paneId).then(() => {
          selectEntry(paneId, clean);
        });
      })
      .catch((err) => pushToast("Create failed", err.message, "danger"));
    newItemModal.set(null);
    return;
  }

  // Mock fallback
  pushUndoSnapshot();
  const ext = clean.includes(".")
    ? clean.split(".").pop()!.toUpperCase()
    : "FILE";
  const entry: FsEntry = {
    id: `new-${Date.now()}`,
    name: clean,
    kind: isFolder ? "folder" : "file",
    sizeBytes: isFolder ? 0 : 256,
    sizeLabel: isFolder ? "—" : "256 B",
    modified: "Just now",
    modifiedOrder: 120,
    type: isFolder ? "Folder" : `${ext} Document`,
    extCategory: isFolder
      ? "folder"
      : ext === "TS" || ext === "TSX" || ext === "RS"
        ? "code"
        : "doc",
    tag: isFolder ? "DIR" : ext.slice(0, 4),
    permissions: isFolder ? "drwxr-xr-x" : "-rw-r--r--",
  };
  dirs.update((prev) => ({
    ...prev,
    [path]: [entry, ...(prev[path] ?? [])],
  }));
  updatePane(paneId, (p) => ({ ...p, selectedNames: [clean] }));
  pushToast(`Created ${isFolder ? "folder" : "file"}`, clean, "ok");
  newItemModal.set(null);
}

export function bulkCreateItems(names: string[], isFolder: boolean) {
  const cleanNames = names.map((n) => n.trim()).filter(Boolean);
  if (cleanNames.length === 0) return;
  const paneId = activePaneId();
  const path = currentPath(getPaneState(paneId));

  if (backendLive()) {
    backend
      .createItems(path, cleanNames, isFolder)
      .then((res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        pushToast(
          `Created ${res.created.length} ${isFolder ? "folder" : "file"}(s)`,
          res.created.join(", "),
          "ok",
        );
        addLog(`[ops] bulk create (${res.created.length}) in ${path}`);
        loadDirectoryFromBackend(path, paneId).catch(() => {});
      })
      .catch((err) => pushToast("Bulk create failed", err.message, "danger"));
    return;
  }

  pushUndoSnapshot();
  const added: FsEntry[] = cleanNames.map((n, idx) => ({
    id: `bulk-${Date.now()}-${idx}`,
    name: n,
    kind: isFolder ? "folder" : "file",
    sizeBytes: isFolder ? 0 : 128,
    sizeLabel: isFolder ? "—" : "128 B",
    modified: "Just now",
    modifiedOrder: 120,
    type: isFolder ? "Folder" : "Text Document",
    extCategory: isFolder ? "folder" : "doc",
    tag: isFolder
      ? "DIR"
      : n.includes(".")
        ? n.split(".").pop()!.toUpperCase().slice(0, 4)
        : "FILE",
    permissions: isFolder ? "drwxr-xr-x" : "-rw-r--r--",
  }));
  dirs.update((prev) => ({
    ...prev,
    [path]: [...added, ...(prev[path] ?? [])],
  }));
  updatePane(paneId, (p) => ({ ...p, selectedNames: cleanNames }));
  pushToast(
    `Created ${added.length} ${isFolder ? "folder" : "file"}(s)`,
    cleanNames.join(", "),
    "ok",
  );
  addLog(`[ops] bulk create (${added.length}) in ${path}`);
}

export function applyBulkRename(
  pairs: { oldName: string; newName: string }[],
) {
  const changed = pairs.filter(
    (p) => p.oldName !== p.newName && p.newName.trim(),
  );
  if (changed.length === 0) return;
  const paneId = activePaneId();
  const path = currentPath(getPaneState(paneId));

  if (backendLive()) {
    const reqPairs = changed.map((c) => ({
      source: joinPath(path, c.oldName),
      newName: c.newName.trim(),
    }));
    backend
      .bulkRename(reqPairs)
      .then((res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        pushToast(tf("Bulk renamed {n} item(s)", { n: res.renamed }), undefined, "ok");
        addLog(`[ops] bulk rename (${res.renamed}) in ${path}`);
        loadDirectoryFromBackend(path, paneId).catch(() => {});
      })
      .catch((err) => pushToast("Bulk rename failed", err.message, "danger"));
    return;
  }

  const map = new Map(changed.map((c) => [c.oldName, c.newName.trim()]));
  pushUndoSnapshot();
  dirs.update((prev) => ({
    ...prev,
    [path]: (prev[path] ?? []).map((e) =>
      map.has(e.name)
        ? { ...e, name: map.get(e.name)!, modified: "Just now" }
        : e,
    ),
  }));
  updatePane(paneId, (p) => ({
    ...p,
    selectedNames: p.selectedNames.map((n) => map.get(n) ?? n),
  }));
  pushToast(tf("Bulk renamed {n} item(s)", { n: changed.length }), undefined, "ok");
  addLog(`[ops] bulk rename (${changed.length}) in ${path}`);
}

export function createLinkInActivePane(
  kind: "symlink" | "hardlink" | "relative",
) {
  const paneId = activePaneId();
  const entry = activeSelectedEntry();
  if (!entry) {
    pushToast("Select an item first", undefined, "warn");
    return;
  }
  const path = currentPath(getPaneState(paneId));
  const suffix =
    kind === "hardlink"
      ? ".hardlink"
      : kind === "relative"
        ? ".rel.symlink"
        : ".symlink";
  const linkName = `${entry.name}${suffix}`;

  if (backendLive()) {
    const source = entryFullPath(path, entry);
    backend
      .createLink(source, path, linkName, kind)
      .then((res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        pushToast(tf("Created {kind}", { kind: t(kind) }), linkName, "ok");
        addLog(`[ops] ${kind} ${linkName} -> ${source}`);
        loadDirectoryFromBackend(path, paneId).catch(() => {});
      })
      .catch((err) => pushToast(tf("Create {kind} failed", { kind: t(kind) }), err.message, "danger"));
    return;
  }

  pushUndoSnapshot();
  const linkEntry: FsEntry = {
    ...entry,
    id: `lnk-${Date.now()}`,
    name: linkName,
    type:
      kind === "hardlink"
        ? "Hard Link"
        : kind === "relative"
          ? "Relative Symlink"
          : "Symbolic Link",
    tag: "LNK",
    modified: "Just now",
    modifiedOrder: 120,
    permissions: "lrwxrwxrwx",
  };
  dirs.update((prev) => ({
    ...prev,
    [path]: [linkEntry, ...(prev[path] ?? [])],
  }));
  updatePane(paneId, (p) => ({ ...p, selectedNames: [linkName] }));
  pushToast(tf("Created {kind}", { kind: t(linkEntry.type) }), linkName, "ok");
}

export function createMockArchive(archiveName: string, format: string) {
  const paneId = activePaneId();
  const pane = getPaneState(paneId);
  const path = currentPath(pane);
  const clean = archiveName.trim() || `bundle.${format.toLowerCase()}`;

  if (backendLive()) {
    const selected = sortedEntries(pane).filter((e) =>
      pane.selectedNames.includes(e.name),
    );
    const sources = (selected.length > 0 ? selected : sortedEntries(pane).slice(0, 1)).map(
      (e) => entryFullPath(path, e),
    );
    const outPath = joinPath(path, clean);
    backend
      .packArchive(sources, outPath, format)
      .then((res) => {
        pushToast(tf("Packed {name}", { name: clean }), tf("{n} file(s) ({format})", { n: res.packed, format }), "ok");
        addLog(`[archive] packed ${outPath} (${res.packed} files)`);
        loadDirectoryFromBackend(path, paneId).catch(() => {});
      })
      .catch((err) => pushToast("Pack archive failed", err.message, "danger"));
    return;
  }

  pushUndoSnapshot();
  const entry: FsEntry = {
    id: `arc-${Date.now()}`,
    name: clean,
    kind: "file",
    sizeBytes: 3481600,
    sizeLabel: "3.3 MB",
    modified: "Just now",
    modifiedOrder: 120,
    type: `${format} Archive`,
    extCategory: "archive",
    tag: format.slice(0, 4).toUpperCase(),
    permissions: "-rw-r--r--",
    targetPath: "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip",
  };
  dirs.update((prev) => ({
    ...prev,
    [path]: [entry, ...(prev[path] ?? [])],
  }));
  updatePane(paneId, (p) => ({ ...p, selectedNames: [clean] }));
  pushToast(tf("Packed {name}", { name: clean }), tf("Format: {format}", { format }), "ok");
  addLog(`[archive] packed ${clean} (${format})`);
}

export function saveEditedSnippet(entryName: string, text: string) {
  const paneId = activePaneId();
  const path = currentPath(getPaneState(paneId));

  if (backendLive()) {
    const full = joinPath(path, entryName);
    backend
      .saveFile(full, text)
      .then((res) => {
        pushToast(tf("Saved {name}", { name: entryName }), tf("{n} bytes written", { n: res.bytes }), "ok");
        addLog(`[editor] saved ${full}`);
        loadDirectoryFromBackend(path, paneId).catch(() => {});
        refreshActivePreview();
      })
      .catch((err) => pushToast("Save failed", err.message, "danger"));
    return;
  }

  const lines = text.split("\n");
  pushUndoSnapshot();
  dirs.update((prev) => ({
    ...prev,
    [path]: (prev[path] ?? []).map((e) =>
      e.name === entryName
        ? {
            ...e,
            snippet: lines,
            sizeBytes: Math.max(16, text.length),
            sizeLabel: `${Math.max(16, text.length)} B`,
            modified: "Just now",
          }
        : e,
    ),
  }));
  pushToast(tf("Saved {name}", { name: entryName }), tf("{n} lines", { n: lines.length }), "ok");
  addLog(`[editor] saved ${entryName}`);
}

export function runGlobalSearch(
  query: string,
  mode: "name" | "content" | "dupes",
  useRegex: boolean,
  openAsPane = false,
) {
  const q = query.trim();
  const root = currentPath(activePaneState());
  globalSearchQuery.set(query);
  globalSearchMode.set(mode);
  globalSearchRegex.set(useRegex);

  if (backendLive() && detectProvider(root) === "local") {
    globalSearchLoading.set(true);
    const prom =
      mode === "dupes"
        ? backend.findDuplicates({
            root,
            byName: false,
            bySize: true,
            byContent: true,
          })
        : backend.runSearch({
            root,
            query: q || "*",
            searchContent: mode === "content",
            useRegex,
            maxHits: 200,
          });
    const t0 = Date.now();
    prom
      .then((res) => {
        if (mode === "name") {
          const r = res as { elapsedMs?: number; source?: "index" | "walk" };
          recordSearchLatency(r.elapsedMs ?? Date.now() - t0, r.source ?? "walk");
        }
        globalSearchResults.set(res.hits);
        addLog(`[search] ${mode} "${q}" in ${root} -> ${res.hits.length} hits`);
        if (openAsPane) {
          openSearchHitsInPane(q || mode, res.hits);
        }
      })
      .catch((err) => {
        pushToast("Search failed", err.message, "danger");
      })
      .finally(() => {
        globalSearchLoading.set(false);
      });
    return;
  }

  // Mock fallback search
  const qLow = q.toLowerCase();
  const hits: SearchHitDto[] = [];
  for (const [dirPath, entries] of Object.entries(dirs())) {
    for (const e of entries) {
      if (
        !qLow ||
        e.name.toLowerCase().includes(qLow) ||
        e.type.toLowerCase().includes(qLow)
      ) {
        hits.push({
          name: e.name,
          path: joinPath(dirPath, e.name),
          dirPath,
          isDir: e.kind === "folder",
          sizeBytes: e.sizeBytes,
          sizeLabel: e.sizeLabel,
          typeLabel: e.type,
        });
      }
    }
  }
  const sliced = hits.slice(0, 60);
  globalSearchResults.set(sliced);
  if (openAsPane) {
    openSearchHitsInPane(q || mode, sliced);
  }
}

export function openSearchHitsInPane(label: string, hits: SearchHitDto[]) {
  const virtualPath = `search://${label}`;
  const mapped: FsEntry[] = hits.map((h, i) => ({
    id: `sr-${i}-${h.path}`,
    name: h.name,
    kind: h.isDir ? "folder" : "file",
    sizeBytes: h.sizeBytes,
    sizeLabel: h.sizeLabel,
    modified: h.line ?? h.dirPath,
    modifiedOrder: 1000 - i,
    type: h.group ? `Group #${h.group}` : h.typeLabel,
    extCategory: h.isDir ? "folder" : "doc",
    tag: h.group ? `G${h.group}` : h.isDir ? "DIR" : "HIT",
    originalPath: h.dirPath,
    targetPath: h.isDir ? h.path : undefined,
  }));
  dirs.update((prev) => ({ ...prev, [virtualPath]: mapped }));
  navigatePane(activePaneId(), virtualPath);
}

export function toggleTaskPause(id: string) {
  tasks.update((prev) =>
    prev.map((t) =>
      t.id === id && (t.status === "running" || t.status === "paused")
        ? { ...t, status: t.status === "running" ? "paused" : "running" }
        : t,
    ),
  );
}

export function cancelTask(id: string) {
  if (backendLive()) {
    backend.cancelTask(id).catch(() => {});
  }
  tasks.update((prev) =>
    prev.map((t) =>
      t.id === id && (t.status === "running" || t.status === "paused")
        ? { ...t, status: "cancelled", speed: "Cancelled", eta: "—" }
        : t,
    ),
  );
  addLog(`[task] cancelled ${id}`);
  pushToast("Cancelled task", id, "warn");
}

export function swapPanes() {
  const ids = allPaneIds();
  if (ids.length < 2) return;
  const a = ids[0];
  const b = ids[1];
  batch(() => {
    panesMap.update((m) => {
      const pa = m[a];
      const pb = m[b];
      if (!pa || !pb) return m;
      return {
        ...m,
        [a]: { ...pb, id: a },
        [b]: { ...pa, id: b },
      };
    });
    syncActiveWorkspaceTab();
  });
  pushToast("Swapped panes", undefined, "info");
}

export function syncOtherPane() {
  const ids = allPaneIds();
  const srcId = activePaneId();
  const dstId = ids.find((id) => id !== srcId);
  const srcPath = currentPath(getPaneState(srcId));
  if (!dstId) {
    addPaneRelative("right", srcPath, srcId);
    return;
  }
  navigatePane(dstId, srcPath);
  pushToast("Synced pane location", srcPath, "ok");
}
