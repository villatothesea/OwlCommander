import { batch, computed, signal } from "nsh";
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
  type SearchHitDto,
  type TaskUpdateDto,
  type UpdateApplyDto,
  type UpdateCheckDto,
  type WatchChangedEvent,
} from "./backend";
import {
  APP_GROUPS,
  detectProvider,
  DRIVES,
  INITIAL_DIRS,
  INITIAL_TASKS,
  joinPath,
  leafName,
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

export const APP_VERSION = "0.2.00";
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
export type LeftDockTab = "places" | "file" | "apps";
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
  { id: "pin-places", kind: "verb", label: "Pin to Places", category: "Navigation", scope: "folders", enabled: true },
  { id: "send-file-dock", kind: "verb", label: "Send to File Dock", category: "Navigation", scope: "files", enabled: true },
  { id: "send-apps-dock", kind: "verb", label: "Send to Apps Dock", category: "Navigation", scope: "files", enabled: true },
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

export function ensureContextMenuCatalog(
  loaded: ContextMenuSchemeItem[],
): ContextMenuSchemeItem[] {
  const existingIds = new Set(loaded.map((it) => it.id));
  const merged = [...loaded];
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
  | { kind: "newDockGroup"; tab: "places" | "file" | "apps" }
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
  size = 18,
): string | undefined {
  if (!path || isDir) return undefined;
  const cache = shellIconAccentsCache();
  const primary = shellIconKey(path, isDir, shellIconBucket(size));
  if (cache[primary]) return cache[primary];
  const altBucket: 64 | 128 = shellIconBucket(size) === 64 ? 128 : 64;
  return cache[shellIconKey(path, isDir, altBucket)];
}

export function shellIconBucket(displaySize = 18): 64 | 128 {
  return displaySize <= 24 ? 64 : 128;
}

export function shellIconKey(
  path: string,
  isDir: boolean,
  bucket: 64 | 128 = 64,
): string {
  const trimmed = path.trim();
  if (trimmed.startsWith("trash://")) return `special:trash:${bucket}`;
  if (trimmed.startsWith("sftp://") || trimmed.startsWith("ssh://")) {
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

function flushShellIconsQueue(): void {
  shellIconsFlushTimer = undefined;
  if (!backendLive() || shellIconsQueued.size === 0) {
    shellIconsQueued.clear();
    return;
  }
  const batchReq = Array.from(shellIconsQueued.values());
  shellIconsQueued.clear();
  for (const req of batchReq) {
    shellIconsPending.add(req.key);
  }
  backend
    .getIconsBatch(batchReq)
    .then((res) => {
      if (res?.icons && Object.keys(res.icons).length > 0) {
        shellIconsCache.update((prev) => ({ ...prev, ...res.icons }));
      }
      if (res?.accents && Object.keys(res.accents).length > 0) {
        shellIconAccentsCache.update((prev) => ({ ...prev, ...res.accents }));
      }
      for (const req of batchReq) {
        shellIconsAttempted.add(req.key);
      }
    })
    .catch(() => {})
    .finally(() => {
      for (const req of batchReq) {
        shellIconsPending.delete(req.key);
      }
    });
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
export function uiRadius(r: number): number {
  return roundedCorners() ? r : 0;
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
export const leftDockTab = signal<LeftDockTab>("places");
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
    rightPath: "C:\\Users\\tx_vi\\Downloads",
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
  if (entry.id && (dirPath.startsWith("archive://") || dirPath.startsWith("sftp://"))) {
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

function buildSettingsSnapshot() {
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
    // Warm real Windows Explorer shell icons for loaded entries
    requestShellIcons(
      mapped.slice(0, 120).map((e) => ({
        path: entryFullPath(res.path, e),
        isDir: e.kind === "folder",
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

  backend.on("drives.changed", (ev: { drives?: DriveItem[] }) => {
    if (Array.isArray(ev?.drives) && ev.drives.length > 0) {
      drives.set(ev.drives);
      requestShellIcons(
        ev.drives.map((d) => ({ path: d.path, isDir: true, size: 18 })),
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

  const repoRoot = "D:\\MyWords\\VibeCoding\\DuckCommander";
  const defaultLeft = pingInfo?.cwd || repoRoot;
  const defaultRight = `${defaultLeft}\\app-nsh`;
  const homeDir = pingInfo?.home || "C:\\Users";

  batch(() => {
    if (realDrives.length > 0) drives.set(realDrives);
    if (realPlaces.length > 0) systemPlaces.set(realPlaces);
    if (savedBookmarks.length > 0) {
      remoteBookmarks.set(savedBookmarks);
      vfsLocations.set(
        savedBookmarks.map((b) => ({
          id: b.id,
          label: b.label,
          path: `sftp://${b.user}@${b.host}${b.port !== 22 ? `:${b.port}` : ""}${b.remotePath}`,
          icon: "remote",
          badge: "SSH",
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

// --- LeftDock Persistence: Pin Folder, Send to File/Apps, New Group ---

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
  pushToast("Pinned folder to Places", leafName(clean), "ok");
}

export function unpinPlace(id: string) {
  pinnedPlaces.update((prev) => prev.filter((p) => p.id !== id));
  schedulePersistSession();
  pushToast("Removed pinned folder", undefined, "info");
}

export function sendSelectedToFileDock() {
  const pane = activePaneState();
  const entry = activeSelectedEntry();
  if (!entry || entry.kind !== "file") {
    pushToast("Select a file to pin to File dock", undefined, "warn");
    return;
  }
  const dirPath = currentPath(pane);
  pinnedFileGroups.update((groups) => {
    if (groups.length === 0) {
      return [
        {
          id: `fg-${Date.now()}`,
          label: "Pinned Files",
          items: [
            {
              id: `pf-${Date.now()}`,
              label: entry.name,
              dirPath,
              extCategory: entry.extCategory,
              tag: entry.tag,
              sizeLabel: entry.sizeLabel,
            },
          ],
        },
      ];
    }
    const [first, ...rest] = groups;
    if (
      first.items.some(
        (it) => it.label === entry.name && it.dirPath === dirPath,
      )
    ) {
      return groups;
    }
    return [
      {
        ...first,
        items: [
          {
            id: `pf-${Date.now()}`,
            label: entry.name,
            dirPath,
            extCategory: entry.extCategory,
            tag: entry.tag,
            sizeLabel: entry.sizeLabel,
          },
          ...first.items,
        ],
      },
      ...rest,
    ];
  });
  schedulePersistSession();
  pushToast("Sent to LeftDock File tab", entry.name, "ok");
}

export function sendSelectedToAppsDock() {
  const pane = activePaneState();
  const entry = activeSelectedEntry();
  if (!entry) {
    pushToast("Select an app or shortcut first", undefined, "warn");
    return;
  }
  const full = entryFullPath(currentPath(pane), entry);
  appGroups.update((groups) => {
    const newItem = {
      id: `app-${Date.now()}`,
      label: entry.name.replace(/\.(exe|lnk)$/i, ""),
      target: full,
      icon: "open" as const,
      color: "#2563eb",
    };
    if (groups.length === 0) {
      return [
        {
          id: `grp-${Date.now()}`,
          label: "Quick Launch",
          color: "#2563eb",
          items: [newItem],
        },
      ];
    }
    const [first, ...rest] = groups;
    return [{ ...first, items: [newItem, ...first.items] }, ...rest];
  });
  schedulePersistSession();
  pushToast("Sent to LeftDock Apps tab", entry.name, "ok");
}

export function createDockGroup(
  tab: "places" | "file" | "apps",
  label: string,
  color?: string,
) {
  const clean = label.trim();
  if (!clean) return;
  if (tab === "file") {
    pinnedFileGroups.update((prev) => [
      ...prev,
      { id: `fg-${Date.now()}`, label: clean, color, items: [] },
    ]);
  } else if (tab === "apps") {
    appGroups.update((prev) => [
      ...prev,
      { id: `grp-${Date.now()}`, label: clean, color, items: [] },
    ]);
  } else {
    pinFolderToPlaces(currentPath(activePaneState()), clean);
    return;
  }
  schedulePersistSession();
  pushToast(tf("Created {tab} group", { tab: t(tab) }), clean, "ok");
}

export function launchAppShortcut(target: string, label: string) {
  if (target.startsWith("sftp://")) {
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

export function saveRemoteBookmark(bm: RemoteBookmarkDto) {
  remoteBookmarks.update((prev) => {
    const idx = prev.findIndex((x) => x.id === bm.id || (x.host === bm.host && x.user === bm.user));
    const next = idx >= 0 ? prev.map((x, i) => (i === idx ? bm : x)) : [...prev, bm];
    if (backendLive()) {
      backend.saveRemoteBookmarks(next).catch(() => {});
    }
    return next;
  });
  const url = `sftp://${bm.user}@${bm.host}${bm.port !== 22 ? `:${bm.port}` : ""}${bm.remotePath}`;
  vfsLocations.update((prev) => {
    if (prev.some((x) => x.path === url)) return prev;
    return [
      ...prev,
      {
        id: bm.id,
        label: bm.label,
        path: url,
        icon: "remote",
        badge: "SSH",
        color: "#3fd0a8",
      },
    ];
  });
  schedulePersistSession();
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
    prom
      .then((res) => {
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
