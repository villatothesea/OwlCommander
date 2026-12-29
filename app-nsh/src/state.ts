import { batch, computed, effect, pixelRatio, reduceMotion, signal } from "nsh";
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
  type NewTemplateDto,
  type OpenWithAppDto,
  type PreviewResult,
  type RemoteBookmarkDto,
  type RemoteConnectParams,
  type PeerHostStatusDto,
  type PeerRelayProbeDto,
  type PeerRelayEntry,
  type PeerOfferDto,
  type PeerPairedHostDto,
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
  type DataLayoutDto,
  type DataMigrationReportDto,
  type LockReportDto,
} from "./backend";
import {
  buildRemoteUrl,
  detectProvider,
  isRemoteUrl,
  joinPath,
  leafName,
  owlPeerUrl,
  parseOwlPeerOffer,
  upPath,
  type AppGroup,
  type DriveItem,
  type FsEntry,
  type PinnedFileGroup,
  type PlaceItem,
  type TaskItem,
} from "./fsTypes";

type MockFsModule = typeof import("./mockFs");
let mockFsMod: MockFsModule | null = null;
export function mockFsLoaded(): MockFsModule | null { return mockFsMod; }
let mockFsPromise: Promise<MockFsModule> | null = null;
let mockFixturesHydrated = false;

function loadMockFs(): Promise<MockFsModule> {
  if (mockFsMod) return Promise.resolve(mockFsMod);
  if (!mockFsPromise) {
    mockFsPromise = import("./mockFs").then((m) => {
      mockFsMod = m;
      return m;
    });
  }
  return mockFsPromise;
}

export async function ensureMockFixtures(): Promise<MockFsModule> {
  const m = await loadMockFs();
  if (!mockFixturesHydrated && !backendLive()) {
    mockFixturesHydrated = true;
    batch(() => {
      if (Object.keys(dirs()).length === 0) dirs.set(m.INITIAL_DIRS);
      if (drives().length === 0) drives.set(m.DRIVES);
      if (systemPlaces().length === 0) systemPlaces.set(m.SYSTEM_LOCATIONS);
      if (vfsLocations().length === 0) vfsLocations.set(m.VFS_LOCATIONS);
      if (pinnedFileGroups().length === 0) pinnedFileGroups.set(m.PINNED_FILE_GROUPS);
      if (appGroups().length === 0) appGroups.set(m.APP_GROUPS);
      if (tasks().length === 0) tasks.set(m.INITIAL_TASKS);
      if (searchIndexStatus().entries === 0) {
        searchIndexStatus.set(m.mockSearchIndexStatus(dirs()));
      }
      sysTelemetry.set(m.MOCK_TELEMETRY);
      sysmonHooks.onHydrateMockProcesses?.(m.mockProcesses());
    });
  }
  return m;
}

export function collectProcessSubtreePids(list: ProcessDto[], rootPid: number): number[] {
  const childrenByParent = new Map<number, number[]>();
  for (const p of list) {
    const arr = childrenByParent.get(p.ppid);
    if (arr) arr.push(p.pid);
    else childrenByParent.set(p.ppid, [p.pid]);
  }
  const seen = new Set<number>([rootPid]);
  const stack = [rootPid];
  const out: number[] = [];
  while (stack.length > 0) {
    const pid = stack.pop()!;
    out.push(pid);
    const kids = childrenByParent.get(pid);
    if (!kids) continue;
    for (const k of kids) {
      if (!seen.has(k)) {
        seen.add(k);
        stack.push(k);
      }
    }
  }
  return out;
}
import type { IconName } from "./icons";
import {
  dockItemPath,
  isRemovableDrive,
  mapLegacyDockBlockId,
  migrateLegacyPinnedPlaces,
  moveDockItem,
  PINNED_GROUP_BLOCK,
  PINNED_GROUP_ID,
  sortDockItems,
  type DockItemSort,
} from "./dockGroups";
import {
  chooseClipboardSource,
  dropRefusal,
  fileUrlToPath,
  resolveDropEffect,
  type CrossPaneDragMode,
} from "./fileDrag";
import {
  buildMonoFont,
  buildSansFont,
  isBuiltinPalette,
  isSurfaceTone,
  isValidHexColor,
  parseColour,
  resolveTheme,
  formatBytes,
  type ColorMode,
  type PaletteId,
  type SurfaceTone,
} from "./theme";
import { lang, parseLangCode, setLang, t, tf, type LangCode } from "./lang";

export const APP_VERSION = "0.2.09";
export const INSTALLER_TRACK = "0.6.6";

/** Canonical display version: prefers the live Rust bridge's `APP_DISPLAY_VERSION`. */
export function appDisplayVersion(): string {
  return bridgeInfo()?.appVersion?.trim() || APP_VERSION;
}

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
export const MIN_SIDEBAR_W = 176;
export const MAX_SIDEBAR_W = 380;
export const MIN_PREVIEW_W = 220;
export const MAX_PREVIEW_W = 500;
export const MIN_BOTTOM_H = 100;
export const MAX_BOTTOM_H = 360;
export const MIN_PANE_W = 180;
export const MIN_PANE_H = 120;
export const DRAG_STALE_TIMEOUT_MS = 500;

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_W;
  return Math.round(Math.max(MIN_SIDEBAR_W, Math.min(MAX_SIDEBAR_W, width)));
}

export function clampPreviewWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_PREVIEW_W;
  return Math.round(Math.max(MIN_PREVIEW_W, Math.min(MAX_PREVIEW_W, width)));
}

export function clampBottomDockHeight(height: number): number {
  if (!Number.isFinite(height)) return DEFAULT_BOTTOM_H;
  return Math.round(Math.max(MIN_BOTTOM_H, Math.min(MAX_BOTTOM_H, height)));
}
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

export interface WorkspaceTabPaneSnapshot {
  id: string;
  path: string;
  history?: string[];
  historyIndex?: number;
  selectedNames?: string[];
  anchorName?: string | null;
  viewMode?: ViewMode;
  sortKey?: SortKey;
  sortDir?: SortDir;
  filter?: string;
  filterOpen?: boolean;
  filterSmartCase?: boolean;
  filterRegex?: boolean;
  findOpen?: boolean;
  findQuery?: string;
  findIndex?: number;
  colTypeW?: number;
  colSizeW?: number;
  colModW?: number;
  colExtW?: number;
  colCreatedW?: number;
  colAttrsW?: number;
  showColType?: boolean;
  showColSize?: boolean;
  showColMod?: boolean;
  showColExt?: boolean;
  showColCreated?: boolean;
  showColAttrs?: boolean;
  paneViewMode?: PaneViewMode;
  treeExpanded?: Record<string, boolean>;
  treeSelected?: string;
}

export interface WorkspaceTab {
  id: string;
  title: string;
  customTitle?: boolean;
  pinned?: boolean;
  leftPath: string;
  rightPath: string;
  paneMode: PaneMode;
  accent?: string;
  panes?: WorkspaceTabPaneSnapshot[];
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
  /** Pathbar validation error (roadmap v0.2.02 item 9); null when clean. */
  addressError?: string | null;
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
export type { CrossPaneDragMode } from "./fileDrag";
export type MiddleClickFolderMode = "new_tab" | "other_pane";
export type LaunchPrivilegesMode = "standard" | "administrator";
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

export type ContextMenuScene = "all" | "files" | "folders" | "programs" | "background";

export interface ContextMenuSchemeItem {
  id: string;
  kind: "verb" | "separator";
  label: string;
  category: string;
  scope: ContextMenuScene;
  enabled: boolean;
  shortcut?: string;
}

const PROGRAM_EXT_RE = /\.(exe|msi|bat|cmd|ps1|lnk|com|msc)$/i;

export function isProgramEntryName(name: string): boolean {
  return PROGRAM_EXT_RE.test(name.trim());
}

/** Verbs that apply when right-clicking empty pane background space. */
export const BACKGROUND_CONTEXT_VERB_IDS = new Set([
  "refresh",
  "paste",
  "new-folder",
  "open-powershell",
  "open-terminal",
  "open-system-menu",
  "bg-splits",
]);

/** Single source of truth for whether a menu verb belongs to a given scene. */
export function menuItemAppliesToScene(
  item: ContextMenuSchemeItem,
  scene: ContextMenuScene,
): boolean {
  if (item.kind === "separator") return true;
  if (scene === "all") return true;
  if (scene === "background") {
    return item.scope === "background" || BACKGROUND_CONTEXT_VERB_IDS.has(item.id);
  }
  if (item.scope === "background") return false;
  if (scene === "folders") {
    return item.scope === "all" || item.scope === "folders";
  }
  if (scene === "programs") {
    if (item.id === "edit-file" || item.id === "extract-here") return false;
    return item.scope === "all" || item.scope === "files" || item.scope === "programs";
  }
  // scene === "files" (documents / regular files)
  return item.scope === "all" || item.scope === "files";
}

export const DEFAULT_CONTEXT_MENU_ITEMS: ContextMenuSchemeItem[] = [
  { id: "open", kind: "verb", label: "Open / Preview", category: "Open", scope: "all", enabled: true, shortcut: "Enter" },
  { id: "run-as-admin", kind: "verb", label: "Run as Administrator", category: "Open", scope: "programs", enabled: true },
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

const LEGACY_MENU_VERB_ALIASES: Record<string, string> = {
  compress: "pack-files",
  extract: "extract-here",
  edit: "edit-file",
  preview: "quick-look",
  "open-in-terminal": "open-terminal",
  "open-file-location": "reveal",
  "open-opposite": "open-other-pane",
  "pin-quick-access": "pin-places",
  "send-to-files": "send-file-dock",
  "send-to-apps": "send-apps-dock",
};

export function ensureContextMenuCatalog(
  loaded: ContextMenuSchemeItem[],
): ContextMenuSchemeItem[] {
  const defaultById = new Map(DEFAULT_CONTEXT_MENU_ITEMS.map((d) => [d.id, d]));
  const seen = new Set<string>();
  const merged: ContextMenuSchemeItem[] = [];

  for (const raw of loaded) {
    if (raw.kind === "separator") {
      if (!seen.has(raw.id)) {
        seen.add(raw.id);
        merged.push({ ...raw });
      }
      continue;
    }
    const canonicalId = LEGACY_MENU_VERB_ALIASES[raw.id] ?? raw.id;
    const def = defaultById.get(canonicalId);
    // Drop dead v0.1.x verbs that have no v0.2 handler so Settings → Menus
    // and its live preview always match the real right-click menu 1:1.
    if (!def) continue;
    if (seen.has(canonicalId)) continue;
    seen.add(canonicalId);
    merged.push({
      ...def,
      enabled: raw.enabled,
      label: RENAMED_MENU_VERBS.has(canonicalId) || raw.id !== canonicalId ? def.label : (raw.label || def.label),
      shortcut: raw.shortcut ?? def.shortcut,
    });
  }

  for (const def of DEFAULT_CONTEXT_MENU_ITEMS) {
    if (!seen.has(def.id)) {
      seen.add(def.id);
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
  | { kind: "remoteSftp"; tab?: "server" | "peer" }
  /** Rename a paired OwlPeer host (ADR 0079). */
  | { kind: "renamePairedHost"; hostId: string; name: string }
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
  | {
      kind: "newDockGroup";
      groupKind: DockGroupKind;
      /** "New group…" from the Add-to-Quick-Access submenu: add this path once created. */
      addPath?: string;
      addEntry?: Pick<FsEntry, "name" | "kind" | "extCategory" | "tag" | "sizeLabel">;
    }
  | { kind: "renameDockGroup"; blockId: string; label: string }
  | { kind: "deleteDockGroup"; blockId: string; label: string; count: number }
  | {
      kind: "safeEject";
      drivePath: string;
      label: string;
      report: LockReportDto | null;
      busy: boolean;
      error?: string;
      /** Second step of "End processes & eject": the user must confirm. */
      confirmForce?: boolean;
    }
  | {
      kind: "dataMigration";
      info: DataLayoutDto;
      includeCaches: boolean;
      busy: boolean;
      report: DataMigrationReportDto | null;
      error?: string;
    }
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
  const first = initialSelected ?? mockFsMod?.INITIAL_DIRS[path]?.[0]?.name ?? null;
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
/**
 * Silent re-check cadence (ADR 0037): a file manager stays open for days, so
 * the title-bar owl must turn green for a release published after launch,
 * and a failed startup check (network not up yet) must not stay final.
 */
export const UPDATE_RECHECK_MS = 10 * 60 * 1000;
export const dependenciesLoading = signal<boolean>(false);
export type PreviewTab = "preview" | "details";
export const previewTab = signal<PreviewTab>("preview");
export const SHELL_ICON_CACHE_MAX = 4096;

const shellIconValues = new Map<string, string>();
const shellIconSignals = new Map<string, ReturnType<typeof signal<string | undefined>>>();
const shellIconAccentValues = new Map<string, string>();
const shellIconAccentSignals = new Map<string, ReturnType<typeof signal<string | undefined>>>();
const dirBucketCounts = new Map<string, Map<string, number>>();
const dirBucketBest = new Map<string, string | undefined>();
const dirBucketSignals = new Map<string, ReturnType<typeof signal<string | undefined>>>();
const shellIconsPending = new Set<string>();

function getOrCreateIconSignal(key: string) {
  let sig = shellIconSignals.get(key);
  if (!sig) {
    sig = signal<string | undefined>(shellIconValues.get(key));
    shellIconSignals.set(key, sig);
  }
  return sig;
}

function getOrCreateAccentSignal(key: string) {
  let sig = shellIconAccentSignals.get(key);
  if (!sig) {
    sig = signal<string | undefined>(shellIconAccentValues.get(key));
    shellIconAccentSignals.set(key, sig);
  }
  return sig;
}

function getOrCreateDirBucketSignal(bucket: string) {
  let sig = dirBucketSignals.get(bucket);
  if (!sig) {
    sig = signal<string | undefined>(dirBucketBest.get(bucket));
    dirBucketSignals.set(bucket, sig);
  }
  return sig;
}

function dirKeyBucket(key: string): string | null {
  if (!key.startsWith("dir:")) return null;
  const second = key.indexOf(":", 4);
  return second > 4 ? key.slice(4, second) : null;
}

function recomputeDirBucketBest(bucket: string): void {
  const byUri = dirBucketCounts.get(bucket);
  let best: string | undefined;
  let bestN = 0;
  if (byUri) {
    for (const [uri, n] of byUri) {
      if (n > bestN) {
        best = uri;
        bestN = n;
      }
    }
  }
  if (dirBucketBest.get(bucket) !== best) {
    dirBucketBest.set(bucket, best);
    const sig = dirBucketSignals.get(bucket);
    if (sig) sig.set(best);
  }
}

function adjustDirBucketCount(key: string, uri: string | undefined, delta: 1 | -1): void {
  if (!uri) return;
  const bucket = dirKeyBucket(key);
  if (!bucket) return;
  let byUri = dirBucketCounts.get(bucket);
  if (!byUri) {
    if (delta < 0) return;
    byUri = new Map<string, number>();
    dirBucketCounts.set(bucket, byUri);
  }
  const next = (byUri.get(uri) ?? 0) + delta;
  if (next <= 0) byUri.delete(uri);
  else byUri.set(uri, next);
  recomputeDirBucketBest(bucket);
}

function setSingleIconEntry(key: string, uri: string): void {
  const prev = shellIconValues.get(key);
  if (prev === uri) {
    // Refresh LRU recency without firing any signal.
    shellIconValues.delete(key);
    shellIconValues.set(key, uri);
    return;
  }
  if (prev !== undefined) {
    adjustDirBucketCount(key, prev, -1);
    shellIconValues.delete(key);
  }
  shellIconValues.set(key, uri);
  adjustDirBucketCount(key, uri, 1);
  const sig = shellIconSignals.get(key);
  if (sig) sig.set(uri);

  while (shellIconValues.size > SHELL_ICON_CACHE_MAX) {
    const oldestKey = shellIconValues.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    const evictedUri = shellIconValues.get(oldestKey);
    shellIconValues.delete(oldestKey);
    adjustDirBucketCount(oldestKey, evictedUri, -1);
    shellIconsAttempted.delete(oldestKey);
    const evictedSig = shellIconSignals.get(oldestKey);
    if (evictedSig) evictedSig.set(undefined);
  }
}

function setSingleAccentEntry(key: string, accent: string): void {
  const prev = shellIconAccentValues.get(key);
  if (prev === accent) {
    shellIconAccentValues.delete(key);
    shellIconAccentValues.set(key, accent);
    return;
  }
  if (prev !== undefined) shellIconAccentValues.delete(key);
  shellIconAccentValues.set(key, accent);
  const sig = shellIconAccentSignals.get(key);
  if (sig) sig.set(accent);

  while (shellIconAccentValues.size > SHELL_ICON_CACHE_MAX) {
    const oldestKey = shellIconAccentValues.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    shellIconAccentValues.delete(oldestKey);
    const evictedSig = shellIconAccentSignals.get(oldestKey);
    if (evictedSig) evictedSig.set(undefined);
  }
}

/** O(1) non-reactive cache check for request deduplication. */
export function hasShellIconCached(key: string): boolean {
  return shellIconValues.has(key);
}

export function getShellIconCacheSize(): number {
  return shellIconValues.size;
}

/** Fine-grained batch write: wakes ONLY the `<ShellIcon>` signals whose keys arrived. */
export function setShellIconBatch(
  icons?: Record<string, string>,
  accents?: Record<string, string>,
): void {
  const hasIcons = Boolean(icons && Object.keys(icons).length > 0);
  const hasAccents = Boolean(accents && Object.keys(accents).length > 0);
  if (!hasIcons && !hasAccents) return;
  batch(() => {
    if (icons) {
      for (const [key, uri] of Object.entries(icons)) {
        if (uri) setSingleIconEntry(key, uri);
      }
    }
    if (accents) {
      for (const [key, accent] of Object.entries(accents)) {
        if (accent) setSingleAccentEntry(key, accent);
      }
    }
  });
}

function replaceIconCacheSnapshot(next: Record<string, string>): void {
  batch(() => {
    const nextKeys = new Set(Object.keys(next));
    for (const [k, prevUri] of Array.from(shellIconValues.entries())) {
      if (!nextKeys.has(k)) {
        shellIconValues.delete(k);
        adjustDirBucketCount(k, prevUri, -1);
        const sig = shellIconSignals.get(k);
        if (sig) sig.set(undefined);
      }
    }
    for (const [k, uri] of Object.entries(next)) {
      if (uri) setSingleIconEntry(k, uri);
    }
  });
}

function replaceAccentCacheSnapshot(next: Record<string, string>): void {
  batch(() => {
    const nextKeys = new Set(Object.keys(next));
    for (const k of Array.from(shellIconAccentValues.keys())) {
      if (!nextKeys.has(k)) {
        shellIconAccentValues.delete(k);
        const sig = shellIconAccentSignals.get(k);
        if (sig) sig.set(undefined);
      }
    }
    for (const [k, accent] of Object.entries(next)) {
      if (accent) setSingleAccentEntry(k, accent);
    }
  });
}

function snapshotMap(map: Map<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of map) out[k] = v;
  return out;
}

/**
 * Compatibility façade over the fine-grained per-key LRU icon signal map (FE-05).
 * Reads return a plain snapshot; writes diff and notify ONLY affected per-key signals.
 */
export const shellIconsCache = Object.assign(
  (): Record<string, string> => snapshotMap(shellIconValues),
  {
    set(next: Record<string, string>): void {
      replaceIconCacheSnapshot(next);
    },
    update(fn: (prev: Record<string, string>) => Record<string, string>): void {
      replaceIconCacheSnapshot(fn(snapshotMap(shellIconValues)));
    },
  },
);

export const shellIconAccentsCache = Object.assign(
  (): Record<string, string> => snapshotMap(shellIconAccentValues),
  {
    set(next: Record<string, string>): void {
      replaceAccentCacheSnapshot(next);
    },
    update(fn: (prev: Record<string, string>) => Record<string, string>): void {
      replaceAccentCacheSnapshot(fn(snapshotMap(shellIconAccentValues)));
    },
  },
);

export function getShellIconAccent(
  path: string,
  isDir: boolean,
  size = 16,
): string | undefined {
  if (!path || isDir) return undefined;
  const bucket = shellIconBucket(size);
  const primary = shellIconKey(path, isDir, bucket);
  const hit = getOrCreateAccentSignal(primary)();
  if (hit) return hit;
  for (const fallback of [16, 20, 24, 32, 48, 64, 128] as const) {
    if (fallback === bucket) continue;
    const val = shellIconAccentValues.get(shellIconKey(path, isDir, fallback));
    if (val) return val;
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
        setShellIconBatch(res?.icons, res?.accents);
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
 * Incremental per-bucket generic folder shell icon cache (FE-05).
 */
export function genericDirIconByBucket(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [bucket, uri] of dirBucketBest) {
    if (uri) out[bucket] = uri;
  }
  return out;
}

/**
 * Synchronous fine-grained icon lookup for a row: subscribes ONLY to this exact key's signal
 * (and, while an uncached local directory is in flight, its size bucket's generic dir signal).
 */
export function resolveShellIconUri(
  path: string,
  isDir: boolean,
  bucket: ShellIconBucket,
): string | undefined {
  if (!path) return undefined;
  const exact = getOrCreateIconSignal(shellIconKey(path, isDir, bucket))();
  if (exact) return exact;
  if (isDir && !path.includes("://")) {
    return getOrCreateDirBucketSignal(String(bucket))();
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
  let added = 0;
  for (const it of items) {
    if (!it.path) continue;
    const bucket = shellIconBucket(it.size ?? 18);
    const key = shellIconKey(it.path, it.isDir, bucket);
    if (
      shellIconValues.has(key) ||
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

export const drives = signal<DriveItem[]>([]);
export const systemPlaces = signal<PlaceItem[]>([]);
export const pinnedPlaces = signal<PlaceItem[]>([]);
export const vfsLocations = signal<PlaceItem[]>([]);
export const pinnedFileGroups = signal<PinnedFileGroup[]>([]);
export const appGroups = signal<AppGroup[]>([]);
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
export const searchIndexStatus = signal<SearchIndexStatusDto>({
  state: "empty",
  mode: "none",
  building: false,
  entries: 0,
  lastScanMs: 0,
  volumes: [],
  indexDir: "",
});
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
    const m = await ensureMockFixtures();
    const prev = searchIndexStatus();
    if (!prev.building) {
      searchIndexStatus.set(m.mockSearchIndexStatus(dirs(), { lastScanMs: prev.lastScanMs }));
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
    const m = await ensureMockFixtures();
    const t0 = Date.now();
    searchIndexStatus.set(m.mockSearchIndexStatus(dirs(), { state: "indexing" }));
    const next = m.mockSearchIndexStatus(dirs(), { lastScanMs: Math.max(1, Date.now() - t0) });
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
  schedulePersistSession();
  if (mode === "tasks") {
    if (sysmonHooks.onEnterTasks) sysmonHooks.onEnterTasks();
    else void import("./sysmonState").then((m) => m.sysmonHooksOnTasks());
  } else if (mode === "diskscan") {
    if (sysmonHooks.onEnterDiskScan) sysmonHooks.onEnterDiskScan(paneId);
    else void import("./sysmonState").then((m) => m.startDiskScan(paneId, m.defaultDiskScanRoot(paneId)).catch(() => {}));
  }
}

/** Fixed mock values until the bridge's first `sys.telemetry` arrives. */
export const sysTelemetry = signal<SysTelemetryDto>({
  cpuPercent: 0,
  cpuCount: 0,
  memUsedBytes: 0,
  memTotalBytes: 0,
  memPercent: 0,
  diskReadBps: null,
  diskWriteBps: null,
  netRxBps: 0,
  netTxBps: 0,
  sampleMs: 0,
});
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

export const sysmonHooks: {
  onEnterTasks?: () => void;
  onEnterDiskScan?: (paneId: string) => void;
  onDiskProgress?: (ev: DiskScanProgressDto) => void;
  onHydrateMockProcesses?: (procs: ProcessDto[]) => void;
  onSwapWorkspaceTab?: (prevTabId: string | null, nextTabId: string) => void;
  onCloneWorkspaceTab?: (srcTabId: string, dstTabId: string) => void;
  onResetWorkspaceTabs?: () => void;
  onCloseWorkspaceTab?: (tabId: string) => void;
} = {};

export interface SearchHistoryItem {
  q: string;
  mode: number; // 0 = name, 1 = content, 2 = dupes
  scope: string;
  ts: number;
}
export const searchHistory = signal<SearchHistoryItem[]>([]);

/** Case-insensitive deduplication across all search modes (keeps newest occurrence, max 16). */
export function dedupeSearchHistory(
  items: ReadonlyArray<{ q: string; mode?: number; scope?: string; ts?: number }>,
): SearchHistoryItem[] {
  const seen = new Set<string>();
  const out: SearchHistoryItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw.q !== "string") continue;
    const clean = raw.q.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      q: clean,
      mode: typeof raw.mode === "number" ? raw.mode : 0,
      scope: typeof raw.scope === "string" ? raw.scope : "",
      ts: typeof raw.ts === "number" ? raw.ts : 0,
    });
    if (out.length >= 16) break;
  }
  return out;
}

export function recordSearchHistory(q: string, mode: "name" | "content" | "dupes", scope: string) {
  const clean = q.trim();
  if (!clean) return;
  const modeNum = mode === "content" ? 1 : mode === "dupes" ? 2 : 0;
  const entry: SearchHistoryItem = {
    q: clean,
    mode: modeNum,
    scope,
    ts: Math.floor(Date.now() / 1000),
  };
  searchHistory.update((prev) => {
    const next = dedupeSearchHistory([entry, ...prev]);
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
    const next = prev.filter((item) => item.q.trim().toLowerCase() !== key);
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
export const DOCK_PLACES_BLOCKS = ["locations", "drives", "removable", "remote"] as const;

/** Stable LeftDock block id of a user group ("file:<id>" / "apps:<id>"). */
export function dockGroupBlockId(kind: DockGroupKind, id: string): string {
  return `${kind}:${id}`;
}

/** Default block order: Places sections, then file groups, then app groups. */
export function defaultDockOrder(
  fileGroupIds: readonly string[],
  appGroupIds: readonly string[],
): string[] {
  // The "Pinned" free group (the former PINNED block) keeps its top spot.
  const pinnedFirst = fileGroupIds.includes(PINNED_GROUP_ID) ? [PINNED_GROUP_BLOCK] : [];
  return [
    ...pinnedFirst,
    ...DOCK_PLACES_BLOCKS,
    ...fileGroupIds
      .filter((id) => id !== PINNED_GROUP_ID)
      .map((id) => dockGroupBlockId("file", id)),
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
  for (const raw of saved ?? []) {
    if (typeof raw !== "string") continue;
    const id = mapLegacyDockBlockId(raw);
    if (known.has(id) && !out.includes(id)) out.push(id);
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
// Owl Companion 2.0 (ADR 0080) — persisted personality & appearance choices
/** Rich emotions, reactions to file activity, idle life and floating marks. */
export const owlMoodEnabled = signal<boolean>(true);
/** Chosen plumage colourway; `"theme"` is the classic adaptive ink. */
export const owlPlumage = signal<OwlPlumageId>("theme");
/** Master switch for colourful plumage (off draws Theme Ink, keeping the choice). */
export const owlColorful = signal<boolean>(true);
/** Spectrum shift shimmer: hues drift while the owl moves (never at rest). */
export const owlRainbowMode = signal<boolean>(true);
/** Short, rate-limited context quips in the speech bubble. */
export const owlQuips = signal<boolean>(true);
/** Lifetime bond points (pets, shared wins). */
export const owlBond = signal<number>(0);

// Behavior settings (Mouse, Safety, Startup)
export const paneClickMode = signal<PaneClickMode>("select");
export const crossPaneDragMode = signal<CrossPaneDragMode>("auto");
export const middleClickFolder = signal<MiddleClickFolderMode>("new_tab");
export const deleteAskFirst = signal<boolean>(false);
export const confirmCloseBusy = signal<boolean>(true);
export const toastOnDone = signal<boolean>(true);
export const launchPrivileges = signal<LaunchPrivilegesMode>("standard");
/** OwlPeer (ADR 0079): start this PC's host when OwlCommander launches (default off). */
export const peerHostAutoStart = signal<boolean>(false);
/**
 * OwlPeer relays this PC uses, in failover order (ADR 0079 addendum B).
 * None is built in: empty means "Relay · Not configured". Each token is a
 * local secret for that relay; it is never put in a pairing offer.
 */
export const peerRelays = signal<PeerRelayEntry[]>([]);
/** Reach the relay through the Windows / HTTPS_PROXY proxy when one is set (default on). */
export const peerRelayUseSystemProxy = signal<boolean>(true);
export const peerForceRelay = signal<boolean>(false);
/** Every relay URL this PC uses, in order. */
export function peerRelayUrls(): string[] {
  return peerRelays().map((r) => r.url);
}
export function normalizePeerRelayUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}
/** Same rule as the bridge: 1-512 printable ASCII characters, no spaces. */
export function isValidPeerRelayToken(token: string): boolean {
  return /^[\x21-\x7e]{1,512}$/.test(token);
}
/**
 * Settings → relay list: valid and de-duplicated. The legacy single
 * `peerRelayUrl` key is ignored: older versions always saved their former
 * built-in endpoint there, so it never meant a user's choice.
 */
export function parsePeerRelaySettings(s: Record<string, unknown>): PeerRelayEntry[] {
  const out: PeerRelayEntry[] = [];
  const push = (rawUrl: unknown, rawToken: unknown) => {
    if (typeof rawUrl !== "string") return;
    const url = normalizePeerRelayUrl(rawUrl);
    if (!/^wss?:\/\/[^\s/?#]+/i.test(url) || out.some((e) => e.url === url)) return;
    const token = typeof rawToken === "string" ? rawToken.trim() : "";
    out.push({ url, token: isValidPeerRelayToken(token) ? token : "" });
  };
  if (Array.isArray(s.peerRelays)) {
    for (const e of s.peerRelays) {
      if (typeof e === "string") push(e, "");
      else if (e && typeof e === "object") {
        const o = e as Record<string, unknown>;
        push(o.url, o.token);
      }
    }
  }
  return out;
}
/** Last "Test relays" result, one row per endpoint. */
export const peerRelayProbeResults = signal<PeerRelayProbeDto[]>([]);
export const peerRelayProbeBusy = signal(false);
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
export const contextMenuItems = signal<ContextMenuSchemeItem[]>(
  DEFAULT_CONTEXT_MENU_ITEMS.map((it) => ({ ...it })),
);

// Keybindings custom overrides
export const customKeybindings = signal<Record<string, string>>({});

// Advanced & yazi.toml [mgr] settings
export const yaziSortBy = signal<YaziSortBy>("natural");
export const yaziSortReverse = signal<boolean>(false);
export const yaziLinemode = signal<YaziLinemode>("size");
export const defaultPackFormat = signal<"ZIP" | "TAR.GZ">("ZIP");
export const defaultChecksumAlgo = signal<"SHA-256" | "MD5" | "CRC32">(
  "SHA-256",
);
export const defaultSplitChunkMb = signal<number>(10);
export const previewByteLimitKb = signal<number>(256);
export const showTelemetryBar = signal<boolean>(true);

// Window viewport size (updated by App.tsx root View onLayout)
export const windowViewport = signal<{ width: number; height: number }>({
  width: 1440,
  height: 900,
});
export const windowFocused = signal<boolean>(true);
export const windowMinimized = signal<boolean>(false);

export function setWindowViewport(width: number, height: number) {
  const w = Math.max(320, Math.round(width));
  const h = Math.max(240, Math.round(height));
  const cur = windowViewport();
  if (Math.abs(cur.width - w) < 2 && Math.abs(cur.height - h) < 2) return;
  windowViewport.set({ width: w, height: h });
  if (paneMode() !== "single") {
    const span = availableCenterPaneSpan();
    const current = paneLayout();
    const healed = normalizeLayoutRatios(current, span.width, span.height);
    if (!paneLayoutEqual(current, healed)) {
      paneLayout.set(healed);
    }
  }
  followOwlPerch();
}

import type { OwlMode, OwlMood, OwlPerchId, OwlPerchRect, OwlPlumageId } from "./owlCompanion";
export type { OwlMode, OwlMood, OwlPerchId, OwlPerchRect, OwlPlumageId };
const OWL_PLUMAGE_IDS = new Set<string>(["theme", "aurora", "sakura", "cobalt", "emerald", "amber", "rainbow"]);
function isOwlPlumage(v: unknown): v is OwlPlumageId {
  return typeof v === "string" && OWL_PLUMAGE_IDS.has(v);
}

export const owlMode = signal<OwlMode>("home");
export const owlPerch = signal<OwlPerchId>("home");
export const owlMood = signal<OwlMood>("calm");
export const owlStreak = signal<number>(0);
export const owlBank = signal<number>(0);
export const owlPerchRects = signal<Partial<Record<OwlPerchId, OwlPerchRect>>>({});

export const owlHooks: {
  followPerch?: () => void;
  onPointer?: (x: number, y: number) => void;
  onNotice?: (title: string, tone: "info" | "ok" | "warn" | "danger") => void;
  onStartIdleLoop?: () => void;
  onHide?: () => void;
} = {};

export function followOwlPerch() {
  owlHooks.followPerch?.();
}

export function registerOwlPerch(perch: OwlPerchId, rect: OwlPerchRect) {
  const prev = owlPerchRects()[perch];
  if (
    prev &&
    Math.abs(prev.x - rect.x) < 0.5 &&
    Math.abs(prev.y - rect.y) < 0.5 &&
    Math.abs(prev.w - rect.w) < 0.5 &&
    Math.abs(prev.h - rect.h) < 0.5
  ) {
    return;
  }
  owlPerchRects.update((m) => ({ ...m, [perch]: rect }));
  owlHooks.followPerch?.();
}

export function unregisterOwlPerch(perch: OwlPerchId) {
  owlPerchRects.update((m) => {
    if (!(perch in m)) return m;
    const next = { ...m };
    delete next[perch];
    return next;
  });
}

export function updateOwlPointer(x: number, y: number) {
  owlHooks.onPointer?.(x, y);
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

// --- Portable data & one-click migration (ADR 0078) ------------------------

/** Mock layout: a portable folder next to v0.2.01 per-user data. */
const MOCK_DATA_LAYOUT: DataLayoutDto = {
  mode: "portable",
  reason: "marker",
  configDir: "D:\\Programs\\OwlCommander\\Data",
  cacheDir: "D:\\Programs\\OwlCommander\\Data",
  exeDir: "D:\\Programs\\OwlCommander",
  legacyConfigDir: "C:\\Users\\owl\\AppData\\Roaming\\OwlCommander",
  legacyCacheDir: "C:\\Users\\owl\\AppData\\Local\\OwlCommander",
  legacyExists: true,
  migration: { offered: false, completed: false, dismissed: false },
  offerMigration: false,
};

/** Where settings and caches live (`null` until the bridge answers). */
export const dataLayout = signal<DataLayoutDto | null>(backendLive() ? null : MOCK_DATA_LAYOUT);

export function openDataMigration() {
  const info = dataLayout();
  if (!info) return;
  if (info.mode !== "portable") {
    pushToast("Per-user data", "Migration only applies to the portable edition", "info");
    return;
  }
  activeDialog.set({ kind: "dataMigration", info, includeCaches: true, busy: false, report: null });
}

export function setDataMigrationCaches(includeCaches: boolean) {
  const d = activeDialog();
  if (d?.kind === "dataMigration" && !d.busy) activeDialog.set({ ...d, includeCaches });
}

/** Run the bridge's copy-first migration, then re-read settings and session from `Data\`. */
export function runDataMigration() {
  const d = activeDialog();
  if (d?.kind !== "dataMigration" || d.busy) return;
  activeDialog.set({ ...d, busy: true, error: undefined });
  const done = (report: DataMigrationReportDto) => {
    const cur = activeDialog();
    if (cur?.kind === "dataMigration") activeDialog.set({ ...cur, busy: false, report });
    const info = dataLayout();
    if (info) {
      dataLayout.set({
        ...info,
        offerMigration: !report.completed,
        migration: { ...info.migration, offered: true, completed: info.migration.completed || report.completed },
      });
    }
    pushToast(
      report.completed ? "Data copied to portable folder" : "Data copy finished with errors",
      tf("{copied} copied · {skipped} kept · {failed} failed", {
        copied: report.copied.length,
        skipped: report.skipped.length,
        failed: report.failed.length,
      }),
      report.completed ? "ok" : "warn",
    );
    addLog(`[data] migrate -> ${report.target}: ${report.copied.length} copied, ${report.failed.length} failed`);
    if (report.copied.length > 0) reloadPersistedState().catch(() => {});
  };
  if (!backendLive()) {
    done({
      copied: [
        { rel: "config\\settings.json", bytes: 2150 },
        { rel: "config\\session.json", bytes: 8420 },
        { rel: "config\\remote-bookmarks.json", bytes: 610 },
        ...(d.includeCaches ? [{ rel: "cache\\search-index-v1\\d.idx", bytes: 41_943_040 }] : []),
      ],
      skipped: d.includeCaches ? [] : [{ rel: "cache\\search-index-v1", reason: "cache-excluded" }],
      failed: [],
      replaced: ["config\\settings.json"],
      bytes: 11_180 + (d.includeCaches ? 41_943_040 : 0),
      sources: [d.info.legacyConfigDir, d.info.legacyCacheDir],
      target: d.info.configDir,
      completed: true,
    });
    return;
  }
  backend
    .migrateData(d.includeCaches)
    .then(done)
    .catch((err) => {
      const cur = activeDialog();
      if (cur?.kind === "dataMigration") activeDialog.set({ ...cur, busy: false, error: err.message });
    });
}

/** "Not now": close and never offer again (Settings still has the action). */
export function dismissDataMigrationOffer() {
  const d = activeDialog();
  activeDialog.set(null);
  if (d?.kind !== "dataMigration" || d.report) return;
  const info = dataLayout();
  if (info) dataLayout.set({ ...info, offerMigration: false, migration: { ...info.migration, offered: true, dismissed: true } });
  if (backendLive()) backend.dismissDataMigration().catch(() => {});
}

/** Re-read settings, session and bookmarks from the bridge (after a migration switched data over). */
export async function reloadPersistedState() {
  if (!backendLive()) return;
  try {
    const saved = await backend.loadStorage<Record<string, any>>("settings");
    if (saved.value && typeof saved.value === "object") applySettingsObject(saved.value);
    const sess = await backend.loadStorage<Record<string, any>>("session");
    if (sess.value && typeof sess.value === "object") applySessionObject(sess.value, restoreSession());
    const bookmarks = await backend.listRemoteBookmarks().catch(() => null);
    if (bookmarks && bookmarks.length > 0) remoteBookmarks.set(bookmarks);
  } catch (err) {
    pushToast("Reload settings failed", err instanceof Error ? err.message : String(err), "danger");
  }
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
    `OwlCommander ${appDisplayVersion()} (Installer track ${INSTALLER_TRACK})`,
    `Platform: Windows ${info?.arch ?? "x64"} · NSH Desktop + owl-bridge`,
    `Bridge: ${backendLive() ? `Connected (PID ${info?.pid ?? "?"}, v${info?.version ?? appDisplayVersion()})` : "Offline (Mock mode)"}`,
    `STA COM Broker: ${backendLive() ? (info?.staBroker ?? "active") : "inactive"}`,
    `Config Dir: ${info?.configDir ?? "%APPDATA%\\OwlCommander"}`,
    `Theme: ${themeFamilyId()} (${colorMode()})`,
    `Keymap Profile: ${keymapProfile()}`,
    `Dependencies: ${deps.length > 0 ? deps.map((d) => `${d.id}=${d.available ? "ok" : "missing"}`).join(", ") : "not probed"}`,
  ].join("\n");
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
    folderIconStyle.set("filled");
    fileBadgeStyle.set("band");
    showFileIcons.set(true);
    rowStripes.set(false);
    showPaneGridLines.set(false);
    showOwlCompanion.set(true);
    owlFlyToTarget.set(true);
    owlBubbleNotifications.set(true);
    owlBubbleCountdown.set(true);
    owlMoodEnabled.set(true);
    owlPlumage.set("theme");
    owlColorful.set(true);
    owlRainbowMode.set(true);
    owlQuips.set(true);
  } else if (page === "behavior") {
    paneMode.set("dual");
    paneClickMode.set("select");
    doubleClickOpen.set(true);
    crossPaneDragMode.set("auto");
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

export const dirs = signal<Record<string, FsEntry[]>>({});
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
export const tasks = signal<TaskItem[]>([]);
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

// Per-pane fine-grained signal isolation: updating pane-1 (e.g. moving selection
// with ArrowDown) never wakes pane-2/3/4 subscribers in multi-pane mode.
type PaneSignal = { (): PaneState; set(v: PaneState): void };
const paneSignalMap = new Map<string, PaneSignal>();
let latestPanesSnapshot: Record<string, PaneState> = {};

function syncPaneSignals(nextMap: Record<string, PaneState>): void {
  latestPanesSnapshot = nextMap;
  for (const [id, sig] of paneSignalMap) {
    const v = nextMap[id];
    if (v && sig() !== v) {
      sig.set(v);
    }
  }
}

function setPanesMap(nextMap: Record<string, PaneState>): void {
  batch(() => {
    syncPaneSignals(nextMap);
    panesMap.set(nextMap);
  });
}

function updatePanesMap(
  fn: (m: Record<string, PaneState>) => Record<string, PaneState>,
): void {
  batch(() => {
    panesMap.update((m) => {
      const next = fn(m);
      if (next !== m) syncPaneSignals(next);
      return next;
    });
  });
}

effect(() => {
  syncPaneSignals(panesMap());
});

export function getPaneState(paneId: string): PaneState {
  const existing = paneSignalMap.get(paneId);
  if (
    existing &&
    (paneId in latestPanesSnapshot || Object.keys(latestPanesSnapshot).length === 0)
  ) {
    return existing();
  }
  const hit = latestPanesSnapshot[paneId];
  if (hit) {
    const created = signal(hit) as PaneSignal;
    paneSignalMap.set(paneId, created);
    return created();
  }
  const map = panesMap();
  latestPanesSnapshot = map;
  const fromMap = map[paneId];
  if (fromMap) {
    const created = signal(fromMap) as PaneSignal;
    paneSignalMap.set(paneId, created);
    return created();
  }
  return (
    map[activePaneId()] ??
    Object.values(map)[0] ??
    makePaneState(paneId, "D:\\Projects\\OwlCommander")
  );
}

export function updatePane(paneId: string, fn: (p: PaneState) => PaneState) {
  let viewOrColsChanged = false;
  batch(() => {
    panesMap.update((m) => {
      const existing = m[paneId];
      if (!existing) return m;
      const next = fn(existing);
      if (next === existing) return m;
      viewOrColsChanged =
        next.viewMode !== existing.viewMode ||
        next.sortKey !== existing.sortKey ||
        next.sortDir !== existing.sortDir ||
        next.colTypeW !== existing.colTypeW ||
        next.colSizeW !== existing.colSizeW ||
        next.colModW !== existing.colModW ||
        next.colExtW !== existing.colExtW ||
        next.colCreatedW !== existing.colCreatedW ||
        next.colAttrsW !== existing.colAttrsW ||
        next.showColType !== existing.showColType ||
        next.showColSize !== existing.showColSize ||
        next.showColMod !== existing.showColMod ||
        next.showColExt !== existing.showColExt ||
        next.showColCreated !== existing.showColCreated ||
        next.showColAttrs !== existing.showColAttrs;
      const nextMap = { ...m, [paneId]: next };
      latestPanesSnapshot = nextMap;
      const sig = paneSignalMap.get(paneId);
      if (sig) sig.set(next);
      return nextMap;
    });
  });
  if (viewOrColsChanged) {
    schedulePersistSession();
  }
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

/**
 * Mock-mode stand-in for volume locks (ADR 0075 §7): the USB stick starts with
 * one app holding a file, so the lock-aware eject flow is visible and testable.
 */
const MOCK_VOLUME_LOCKS: Record<string, LockReportDto> = {
  "drv-e": {
    root: "E:\\",
    lockers: [
      {
        pid: 5012,
        name: "notepad.exe",
        exePath: "C:\\Windows\\System32\\notepad.exe",
        files: ["E:\\notes\\todo.txt"],
        fileCount: 1,
        runsFromVolume: false,
        protected: false,
      },
    ],
    uninspected: 0,
  },
};
const mockReleasedVolumes = new Set<string>();

function mockDriveId(drivePath: string): string | undefined {
  return drives().find((d) => d.path === drivePath)?.id;
}

function finishEjected(drivePath: string, label: string, message?: string) {
  activeDialog.set(null);
  pushToast("Safe to remove hardware", message ?? label, "ok");
  if (!backendLive()) {
    drives.update((prev) => prev.filter((d) => d.path !== drivePath));
    return;
  }
  backend
    .listDrives()
    .then((next) => {
      if (next.length > 0) drives.set(next);
    })
    .catch(() => {});
}

function showLockers(drivePath: string, label: string, report: LockReportDto | null, error?: string) {
  activeDialog.set({ kind: "safeEject", drivePath, label, report, busy: false, error });
}

/**
 * Lock-aware Safe Eject (roadmap v0.2.02 item 4): the bridge locks and
 * dismounts the volume only when nothing holds it; otherwise the Safe Eject
 * dialog lists the processes and files that keep it busy.
 */
export function ejectDriveByPath(drivePath: string, label: string): void {
  if (!backendLive()) {
    const id = mockDriveId(drivePath);
    const lock = id ? MOCK_VOLUME_LOCKS[id] : undefined;
    if (lock && !mockReleasedVolumes.has(id!)) {
      showLockers(drivePath, label, lock);
      return;
    }
    finishEjected(drivePath, label);
    return;
  }
  backend
    .ejectDrive(drivePath)
    .then((out) => {
      if (out.ejected) finishEjected(drivePath, label, out.message);
      else showLockers(drivePath, label, out.lockers ?? null, out.message);
    })
    .catch((err) =>
      pushToast("Eject failed", err instanceof Error ? err.message : String(err), "danger"),
    );
}

/** Re-scan who holds the volume (Safe Eject dialog → Refresh). */
export function rescanDriveLockers() {
  const d = activeDialog();
  if (d?.kind !== "safeEject") return;
  if (!backendLive()) {
    const id = mockDriveId(d.drivePath);
    const lock = id && !mockReleasedVolumes.has(id) ? MOCK_VOLUME_LOCKS[id] : undefined;
    activeDialog.set({ ...d, report: lock ?? { root: d.drivePath, lockers: [], uninspected: 0 } });
    return;
  }
  activeDialog.set({ ...d, busy: true });
  backend
    .driveLockers(d.drivePath)
    .then((report) => activeDialog.set({ ...d, report, busy: false, error: undefined }))
    .catch((err) =>
      activeDialog.set({ ...d, busy: false, error: err instanceof Error ? err.message : String(err) }),
    );
}

/**
 * One-click release, then eject. `force=false` asks the apps to close
 * (Restart Manager, they may save or refuse); `force=true` ends them and is
 * only sent after the dialog's explicit second confirmation. Protected
 * processes are never targeted.
 */
export function releaseLockersAndEject(force: boolean) {
  const d = activeDialog();
  if (d?.kind !== "safeEject") return;
  if (force && !d.confirmForce) {
    activeDialog.set({ ...d, confirmForce: true });
    return;
  }
  const pids = (d.report?.lockers ?? []).filter((l) => !l.protected).map((l) => l.pid);
  if (!backendLive()) {
    const id = mockDriveId(d.drivePath);
    if (id) mockReleasedVolumes.add(id);
    finishEjected(d.drivePath, d.label);
    return;
  }
  activeDialog.set({ ...d, busy: true, confirmForce: false });
  backend
    .releaseDriveLockers(pids, force, force)
    .then(() => backend.ejectDrive(d.drivePath))
    .then((out) => {
      if (out.ejected) finishEjected(d.drivePath, d.label, out.message);
      else showLockers(d.drivePath, d.label, out.lockers ?? null, out.message);
    })
    .catch((err) =>
      activeDialog.set({ ...d, busy: false, error: err instanceof Error ? err.message : String(err) }),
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

export interface PaneSelectionMeta {
  readonly set: ReadonlySet<string>;
  readonly totalBytes: number;
  readonly fileCount: number;
  readonly folderCount: number;
  readonly selectedCount: number;
  readonly folderPaths: readonly string[];
}

const EMPTY_SELECTION_SET: ReadonlySet<string> = new Set<string>();
const EMPTY_SELECTION_META: PaneSelectionMeta = {
  set: EMPTY_SELECTION_SET,
  totalBytes: 0,
  fileCount: 0,
  folderCount: 0,
  selectedCount: 0,
  folderPaths: [],
};

interface PaneSelectionMetaCacheEntry {
  list: FsEntry[];
  selectedNames: string[];
  base: string;
  meta: PaneSelectionMeta;
}
const paneSelectionMetaCache = new Map<string, PaneSelectionMetaCacheEntry>();

/** O(N) memoized selection metadata with O(1) Set.has lookup (eliminates O(N×S) .includes scans). */
export function getPaneSelectionMeta(pane: PaneState): PaneSelectionMeta {
  if (pane.selectedNames.length === 0) {
    return EMPTY_SELECTION_META;
  }
  const base = currentPath(pane);
  const list = sortedEntries(pane);
  const prev = paneSelectionMetaCache.get(pane.id);
  if (
    prev &&
    prev.list === list &&
    prev.selectedNames === pane.selectedNames &&
    prev.base === base
  ) {
    return prev.meta;
  }
  const set = new Set<string>(pane.selectedNames);
  let totalBytes = 0;
  let fileCount = 0;
  let folderCount = 0;
  const folderPaths: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!set.has(e.name)) continue;
    if (e.kind === "file") {
      fileCount++;
      totalBytes += e.sizeBytes;
    } else {
      folderCount++;
      folderPaths.push(entryFullPath(base, e));
    }
  }
  const meta: PaneSelectionMeta = {
    set,
    totalBytes,
    fileCount,
    folderCount,
    selectedCount: fileCount + folderCount,
    folderPaths,
  };
  paneSelectionMetaCache.set(pane.id, {
    list,
    selectedNames: pane.selectedNames,
    base,
    meta,
  });
  return meta;
}

/** Reactive accessor for a pane's O(1) selection metadata. */
export function paneSelectionMeta(paneId: string): PaneSelectionMeta {
  return getPaneSelectionMeta(getPaneState(paneId));
}

export function ensureSelectionSize(pane: PaneState): {
  count: number;
  bytes: number;
  computing: boolean;
} {
  const allDirs = dirs();

  // In Tree View, support selection at any depth via treeSelectedPath.
  if (pane.viewMode === "tree") {
    const tPath = treeSelectedPath()[pane.id];
    if (tPath) {
      const normT = normalizeSizeKey(tPath);
      const tRow = treeRowsForPane(pane).find(
        (r) => normalizeSizeKey(r.fullPath) === normT,
      );
      if (tRow) {
        if (tRow.entry.kind === "file") {
          return { count: 1, bytes: tRow.entry.sizeBytes, computing: false };
        }
        return ensureSelectedFoldersSize([tRow.fullPath], 0, 1, allDirs);
      }
    }
  }

  const meta = getPaneSelectionMeta(pane);
  if (meta.selectedCount === 0) {
    return { count: 0, bytes: 0, computing: false };
  }
  if (meta.folderPaths.length === 0) {
    return { count: meta.selectedCount, bytes: meta.totalBytes, computing: false };
  }
  return ensureSelectedFoldersSize(
    meta.folderPaths as string[],
    meta.totalBytes,
    meta.selectedCount,
    allDirs,
  );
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
  key: string;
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
      existing[fullPath] !== undefined || dirsLowerIndex().has(norm);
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

/**
 * Case-insensitive natural comparison matching Windows Explorer:
 * treats uppercase and lowercase letters equally (`disktree` next to `Doubao`,
 * `geek` next to `GrokBot`) and compares embedded digit runs numerically
 * (`file2` < `file10`), falling back to raw code-unit order only on exact ties.
 */
export function compareNamesNatural(a: string, b: string): number {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  let ia = 0;
  let ib = 0;
  const na = al.length;
  const nb = bl.length;
  while (ia < na && ib < nb) {
    const ca = al.charCodeAt(ia);
    const cb = bl.charCodeAt(ib);
    const da = ca >= 48 && ca <= 57;
    const db = cb >= 48 && cb <= 57;
    if (da && db) {
      let ja = ia;
      while (ja < na && al.charCodeAt(ja) >= 48 && al.charCodeAt(ja) <= 57) ja++;
      let jb = ib;
      while (jb < nb && bl.charCodeAt(jb) >= 48 && bl.charCodeAt(jb) <= 57) jb++;
      let za = ia;
      while (za < ja - 1 && al.charCodeAt(za) === 48) za++;
      let zb = ib;
      while (zb < jb - 1 && bl.charCodeAt(zb) === 48) zb++;
      const lenDiff = (ja - za) - (jb - zb);
      if (lenDiff !== 0) return lenDiff;
      for (let k = 0; k < ja - za; k++) {
        const d = al.charCodeAt(za + k) - bl.charCodeAt(zb + k);
        if (d !== 0) return d;
      }
      if (ja - ia !== jb - ib) return (ja - ia) - (jb - ib);
      ia = ja;
      ib = jb;
      continue;
    }
    if (ca !== cb) return ca < cb ? -1 : 1;
    ia++;
    ib++;
  }
  if (na !== nb) return na < nb ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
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
        return compareNamesNatural(a.ext ?? a.tag, b.ext ?? b.tag) * dir;
      case "size":
        return (a.sizeBytes - b.sizeBytes) * dir;
      case "modified":
        return (a.modifiedOrder - b.modifiedOrder) * dir;
      case "created":
        return ((a.createdOrder ?? 0) - (b.createdOrder ?? 0)) * dir;
      case "attributes":
        return compareNamesNatural(a.attributes ?? "", b.attributes ?? "") * dir;
      case "type":
        return compareNamesNatural(a.type, b.type) * dir;
      default:
        return compareNamesNatural(a.name, b.name) * dir;
    }
  });
}

/** O(1) lowercase-normalized directory map rebuilt only when `dirs` reference updates. */
export const dirsLowerIndex = computed<ReadonlyMap<string, FsEntry[]>>(() => {
  const map = new Map<string, FsEntry[]>();
  const all = dirs();
  for (const [k, v] of Object.entries(all)) {
    map.set(normalizeSizeKey(k), v);
  }
  return map;
});

/** O(1) case-insensitive directory entries lookup. */
export function findDirEntries(p: string, allDirs?: Record<string, FsEntry[]>): FsEntry[] {
  const current = dirs();
  const source = allDirs ?? current;
  const exact = source[p];
  if (exact) return exact;
  const norm = normalizeSizeKey(p);
  if (source === current) {
    return dirsLowerIndex().get(norm) ?? [];
  }
  for (const [k, v] of Object.entries(source)) {
    if (normalizeSizeKey(k) === norm) return v;
  }
  return [];
}

interface TreeRowsCacheEntry {
  rootKids: FsEntry[];
  base: string;
  expandedMap: Record<string, boolean> | undefined;
  loadingMap: Record<string, boolean>;
  hasExpanded: boolean;
  dirsRef: Record<string, FsEntry[]> | null;
  sortKey: SortKey;
  sortDir: SortDir;
  showHidden: boolean;
  foldersFirst: boolean;
  rows: TreeRowItem[];
}
const treeRowsCache = new Map<string, TreeRowsCacheEntry>();

export function treeRowsForPane(pane: PaneState): TreeRowItem[] {
  const MAX_DEPTH = 6;
  const MAX_ROWS = 2000;
  const base = currentPath(pane);
  const expandedMap = expandedTreePaths()[pane.id];
  const loadingMap = treeLoadingPaths();
  const rootKids = sortedEntries(pane);
  const hidden = showHidden();
  const fFirst = foldersFirst();
  const hasExpanded =
    expandedMap !== undefined && Object.keys(expandedMap).length > 0;
  const dirsRef = hasExpanded ? dirs() : null;

  const prev = treeRowsCache.get(pane.id);
  if (
    prev &&
    prev.rootKids === rootKids &&
    prev.base === base &&
    prev.expandedMap === expandedMap &&
    prev.loadingMap === loadingMap &&
    prev.hasExpanded === hasExpanded &&
    (!hasExpanded || prev.dirsRef === dirsRef) &&
    prev.sortKey === pane.sortKey &&
    prev.sortDir === pane.sortDir &&
    prev.showHidden === hidden &&
    prev.foldersFirst === fFirst
  ) {
    return prev.rows;
  }

  const rows: TreeRowItem[] = [];
  if (!hasExpanded) {
    // Fast path for flat root tree (no expanded subfolders): O(min(N, MAX_ROWS)) without stack/sort overhead.
    const limit = Math.min(rootKids.length, MAX_ROWS);
    for (let i = 0; i < limit; i++) {
      const entry = rootKids[i];
      const isDir = entry.kind === "folder";
      const fullPath =
        isDir && entry.targetPath
          ? entry.targetPath
          : entryFullPath(base, entry);
      rows.push({
        key: `0:${fullPath}`,
        entry,
        depth: 0,
        parentPath: base,
        fullPath,
        expanded: false,
        loading: false,
      });
    }
  } else {
    const exp = expandedMap!;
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
      const expanded = isDir && Boolean(exp[norm]);
      const loading = isDir && Boolean(loadingMap[norm]);

      rows.push({
        key: `${frame.depth}:${fullPath}`,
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
  }

  treeRowsCache.set(pane.id, {
    rootKids,
    base,
    expandedMap,
    loadingMap,
    hasExpanded,
    dirsRef,
    sortKey: pane.sortKey,
    sortDir: pane.sortDir,
    showHidden: hidden,
    foldersFirst: fFirst,
    rows,
  });
  return rows;
}

export function treeHandleArrow(direction: "left" | "right"): void {
  const pane = activePaneState();
  if (pane.viewMode !== "tree") return;
  const rows = treeRowsForPane(pane);
  if (rows.length === 0) return;

  const currentSelPath = treeSelectedPath()[pane.id];
  const selSet = currentSelPath ? null : getPaneSelectionMeta(pane).set;
  const normSelPath = currentSelPath ? normalizeSizeKey(currentSelPath) : "";
  const idx = currentSelPath
    ? rows.findIndex((r) => normalizeSizeKey(r.fullPath) === normSelPath)
    : rows.findIndex((r) => r.depth === 0 && selSet!.has(r.entry.name));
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

interface BaseSortedCacheEntry {
  raw: FsEntry[];
  sortKey: SortKey;
  sortDir: SortDir;
  showHidden: boolean;
  foldersFirst: boolean;
  yaziSortBy: YaziSortBy;
  yaziSortReverse: boolean;
  items: FsEntry[];
  nameLower: string[];
  typeLower: string[];
  tagLower: string[];
}
// WeakMap keyed by raw directory array reference so panes 2/3/4 viewing the same
// directory hit the pre-sorted stage in 0ms without duplicating O(N log N) sort work.
const baseSortedByRaw = new WeakMap<FsEntry[], Map<string, BaseSortedCacheEntry>>();

function getBaseSortedStage(pane: PaneState): BaseSortedCacheEntry {
  const path = currentPath(pane);
  const raw = findDirEntries(path);
  const hidden = showHidden();
  const fFirst = foldersFirst();
  const ySort = yaziSortBy();
  const yRev = yaziSortReverse();
  const cfgKey = `${pane.sortKey}|${pane.sortDir}|${hidden ? 1 : 0}|${fFirst ? 1 : 0}|${ySort}|${yRev ? 1 : 0}`;
  let variants = baseSortedByRaw.get(raw);
  const cached = variants?.get(cfgKey);
  if (cached) {
    return cached;
  }
  const items = sortEntriesForPane(raw, pane, false);
  const len = items.length;
  const nameLower = new Array<string>(len);
  const typeLower = new Array<string>(len);
  const tagLower = new Array<string>(len);
  for (let i = 0; i < len; i++) {
    const e = items[i];
    nameLower[i] = e.name.toLowerCase();
    typeLower[i] = e.type.toLowerCase();
    tagLower[i] = e.tag.toLowerCase();
  }
  const entry: BaseSortedCacheEntry = {
    raw,
    sortKey: pane.sortKey,
    sortDir: pane.sortDir,
    showHidden: hidden,
    foldersFirst: fFirst,
    yaziSortBy: ySort,
    yaziSortReverse: yRev,
    items,
    nameLower,
    typeLower,
    tagLower,
  };
  if (!variants) {
    variants = new Map<string, BaseSortedCacheEntry>();
    baseSortedByRaw.set(raw, variants);
  }
  variants.set(cfgKey, entry);
  return entry;
}

/** Stage 1: sorted & hidden-filtered directory entries (independent of filter keystrokes). */
export function baseSortedEntries(pane: PaneState): FsEntry[] {
  return getBaseSortedStage(pane).items;
}

interface VisibleEntriesCacheEntry {
  stage: BaseSortedCacheEntry;
  filter: string;
  filterSmartCase: boolean;
  filterRegex: boolean;
  result: FsEntry[];
}
const visibleEntriesCache = new Map<string, VisibleEntriesCacheEntry>();

/** Stage 2: single-pass O(N) filter over `baseSortedEntries` (zero re-sort on keystrokes). */
export function visibleEntries(pane: PaneState): FsEntry[] {
  const stage = getBaseSortedStage(pane);
  const qRaw = pane.filter.trim();
  if (!qRaw) {
    return stage.items;
  }
  const prev = visibleEntriesCache.get(pane.id);
  if (
    prev &&
    prev.stage === stage &&
    prev.filter === pane.filter &&
    prev.filterSmartCase === pane.filterSmartCase &&
    prev.filterRegex === pane.filterRegex
  ) {
    return prev.result;
  }

  const caseSensitive = pane.filterSmartCase && /[A-Z]/.test(qRaw);
  let regex: RegExp | null = null;
  if (pane.filterRegex) {
    try {
      regex = new RegExp(qRaw, caseSensitive ? "" : "i");
    } catch {
      regex = null;
    }
  }
  const qNorm = caseSensitive ? qRaw : qRaw.toLowerCase();
  const { items, nameLower, typeLower, tagLower } = stage;
  const result: FsEntry[] = [];

  if (regex) {
    for (let i = 0; i < items.length; i++) {
      const e = items[i];
      if (regex.test(e.name) || regex.test(e.type) || regex.test(e.tag)) {
        result.push(e);
      }
    }
  } else if (caseSensitive) {
    for (let i = 0; i < items.length; i++) {
      const e = items[i];
      if (
        e.name.includes(qNorm) ||
        e.type.includes(qNorm) ||
        e.tag.includes(qNorm)
      ) {
        result.push(e);
      }
    }
  } else {
    for (let i = 0; i < items.length; i++) {
      if (
        nameLower[i].includes(qNorm) ||
        typeLower[i].includes(qNorm) ||
        tagLower[i].includes(qNorm)
      ) {
        result.push(items[i]);
      }
    }
  }

  visibleEntriesCache.set(pane.id, {
    stage,
    filter: pane.filter,
    filterSmartCase: pane.filterSmartCase,
    filterRegex: pane.filterRegex,
    result,
  });
  return result;
}

export function sortedEntries(pane: PaneState): FsEntry[] {
  return visibleEntries(pane);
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
  // Owl Companion 2.0: the owl feels the result (pride, a gasp, a curious glance).
  owlHooks.onNotice?.(title, tone);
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
    if (s.folderIconStyle) folderIconStyle.set(s.folderIconStyle);
    if (s.fileBadgeStyle) fileBadgeStyle.set(s.fileBadgeStyle);
    if (typeof s.showFileIcons === "boolean") showFileIcons.set(s.showFileIcons);
    if (typeof s.rowStripes === "boolean") rowStripes.set(s.rowStripes);
    if (typeof s.showPaneGridLines === "boolean") showPaneGridLines.set(s.showPaneGridLines);
    if (typeof s.showOwlCompanion === "boolean") {
      showOwlCompanion.set(s.showOwlCompanion);
      owlMode.set(s.showOwlCompanion ? "home" : "hidden");
      if (!s.showOwlCompanion) owlHooks.onHide?.();
    }
    if (typeof s.owlHuffed === "boolean") owlHuffed.set(s.owlHuffed);
    if (typeof s.owlFlyToTarget === "boolean") owlFlyToTarget.set(s.owlFlyToTarget);
    if (typeof s.owlBubbleNotifications === "boolean") owlBubbleNotifications.set(s.owlBubbleNotifications);
    if (typeof s.owlBubbleCountdown === "boolean") owlBubbleCountdown.set(s.owlBubbleCountdown);
    if (typeof s.owlMoodEnabled === "boolean") owlMoodEnabled.set(s.owlMoodEnabled);
    if (isOwlPlumage(s.owlPlumage)) owlPlumage.set(s.owlPlumage);
    if (typeof s.owlColorful === "boolean") owlColorful.set(s.owlColorful);
    if (typeof s.owlRainbowMode === "boolean") owlRainbowMode.set(s.owlRainbowMode);
    if (typeof s.owlQuips === "boolean") owlQuips.set(s.owlQuips);
    if (typeof s.owlBond === "number" && Number.isFinite(s.owlBond)) {
      owlBond.set(Math.max(0, Math.floor(s.owlBond)));
    }
    if (s.paneClickMode === "select" || s.paneClickMode === "open") {
      paneClickMode.set(s.paneClickMode);
      doubleClickOpen.set(s.paneClickMode === "select");
    } else if (typeof s.doubleClickOpen === "boolean") {
      doubleClickOpen.set(s.doubleClickOpen);
      paneClickMode.set(s.doubleClickOpen ? "select" : "open");
    }
    if (s.crossPaneDragMode === "auto" || s.crossPaneDragMode === "copy" || s.crossPaneDragMode === "move") {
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
    if (typeof s.peerHostAutoStart === "boolean") peerHostAutoStart.set(s.peerHostAutoStart);
    if ("peerRelays" in s) {
      peerRelays.set(parsePeerRelaySettings(s as Record<string, unknown>));
    }
    if (typeof s.peerRelayUseSystemProxy === "boolean") {
      peerRelayUseSystemProxy.set(s.peerRelayUseSystemProxy);
    }
    if (typeof s.peerForceRelay === "boolean") {
      peerForceRelay.set(s.peerForceRelay);
    }
    if (typeof s.restoreSession === "boolean") restoreSession.set(s.restoreSession);
    if (typeof s.confirmDelete === "boolean") confirmDelete.set(s.confirmDelete);
    if (typeof s.tooltipDelayMs === "number") tooltipDelayMs.set(clampTooltipDelayMs(s.tooltipDelayMs));
    if (typeof s.foldersFirst === "boolean") foldersFirst.set(s.foldersFirst);
    if (typeof s.showSystemShellMenu === "boolean") showSystemShellMenu.set(s.showSystemShellMenu);
    if (Array.isArray(s.contextMenuItems) && s.contextMenuItems.length > 0) {
      contextMenuItems.set(ensureContextMenuCatalog(s.contextMenuItems));
    }
    if (s.yaziSortBy) yaziSortBy.set(s.yaziSortBy);
    if (typeof s.yaziSortReverse === "boolean") yaziSortReverse.set(s.yaziSortReverse);
    if (s.yaziLinemode) yaziLinemode.set(s.yaziLinemode);
    if (s.defaultPackFormat === "ZIP" || s.defaultPackFormat === "TAR.GZ") {
      defaultPackFormat.set(s.defaultPackFormat);
    } else if (s.defaultPackFormat) {
      defaultPackFormat.set("ZIP");
    }
    if (s.defaultChecksumAlgo) defaultChecksumAlgo.set(s.defaultChecksumAlgo);
    if (typeof s.defaultSplitChunkMb === "number") defaultSplitChunkMb.set(s.defaultSplitChunkMb);
    if (typeof s.previewByteLimitKb === "number") previewByteLimitKb.set(s.previewByteLimitKb);
    if (typeof s.showTelemetryBar === "boolean") showTelemetryBar.set(s.showTelemetryBar);
    if (typeof s.showSidebar === "boolean") showSidebar.set(s.showSidebar);
    if (typeof s.showPreview === "boolean") showPreview.set(s.showPreview);
    if (typeof s.showBottomDock === "boolean") showBottomDock.set(s.showBottomDock);
    if (typeof s.showHidden === "boolean") showHidden.set(s.showHidden);
    if (typeof s.pinPreview === "boolean") pinPreview.set(s.pinPreview);
    if (typeof s.sidebarWidth === "number") sidebarWidth.set(clampSidebarWidth(s.sidebarWidth));
    if (typeof s.previewWidth === "number") previewWidth.set(clampPreviewWidth(s.previewWidth));
    if (typeof s.bottomDockHeight === "number") {
      bottomDockHeight.set(clampBottomDockHeight(s.bottomDockHeight));
    }
    if (s.dockSectionColors && typeof s.dockSectionColors === "object") {
      dockSectionColors.set(s.dockSectionColors);
    }
    if (Array.isArray(s.hiddenSystemPlaces)) {
      hiddenSystemPlaces.set(
        s.hiddenSystemPlaces.filter((x: unknown): x is string => typeof x === "string"),
      );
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
  const cached = dirs()[path] ?? mockFsMod?.INITIAL_DIRS[path];
  return cached && cached.length > 0 ? [cached[0].name] : [];
}

const VALID_VIEW_MODES: ReadonlySet<ViewMode> = new Set(["details", "list", "grid", "tree"]);
const VALID_SORT_KEYS: ReadonlySet<SortKey> = new Set([
  "name",
  "ext",
  "size",
  "modified",
  "created",
  "attributes",
  "type",
]);
const VALID_PANE_VIEW_MODES: ReadonlySet<PaneViewMode> = new Set(["files", "tasks", "diskscan"]);

function clonePaneLayout(node: PaneLayoutNode): PaneLayoutNode {
  if (node.kind === "leaf") {
    return { kind: "leaf", paneId: node.paneId };
  }
  return {
    kind: "split",
    id: node.id,
    dir: node.dir,
    ratio: node.ratio,
    first: clonePaneLayout(node.first),
    second: clonePaneLayout(node.second),
  };
}

function cloneTabPaneSnapshot(tp: WorkspaceTabPaneSnapshot): WorkspaceTabPaneSnapshot {
  return {
    ...tp,
    ...(tp.history ? { history: [...tp.history] } : {}),
    ...(tp.selectedNames ? { selectedNames: [...tp.selectedNames] } : {}),
    ...(tp.treeExpanded ? { treeExpanded: { ...tp.treeExpanded } } : {}),
  };
}

function scanLayoutSeqs(node: PaneLayoutNode) {
  if (node.kind === "leaf") {
    const m = /^pane-(\d+)$/.exec(node.paneId);
    if (m) paneSeq = Math.max(paneSeq, Number(m[1]) + 1);
    return;
  }
  const sm = /^split-(\d+)$/.exec(node.id);
  if (sm) splitSeq = Math.max(splitSeq, Number(sm[1]) + 1);
  scanLayoutSeqs(node.first);
  scanLayoutSeqs(node.second);
}

function advancePaneAndSplitSeqs(tabs: readonly WorkspaceTab[]) {
  for (const tab of tabs) {
    if (tab.layout) scanLayoutSeqs(tab.layout);
    if (Array.isArray(tab.panes)) {
      for (const tp of tab.panes) {
        const m = /^pane-(\d+)$/.exec(tp.id);
        if (m) paneSeq = Math.max(paneSeq, Number(m[1]) + 1);
      }
    }
  }
}

function snapshotPaneState(pid: string, pane: PaneState): WorkspaceTabPaneSnapshot {
  const mode = paneViewModes()[pid];
  const expanded = expandedTreePaths()[pid];
  const hasExpanded = expanded && Object.keys(expanded).length > 0;
  const treeSel = treeSelectedPath()[pid];
  return {
    id: pid,
    path: pane.path,
    history: [...pane.history],
    historyIndex: pane.historyIndex,
    selectedNames: [...pane.selectedNames],
    anchorName: pane.anchorName,
    viewMode: pane.viewMode,
    sortKey: pane.sortKey,
    sortDir: pane.sortDir,
    filter: pane.filter,
    filterOpen: pane.filterOpen,
    filterSmartCase: pane.filterSmartCase,
    filterRegex: pane.filterRegex,
    findOpen: pane.findOpen,
    findQuery: pane.findQuery,
    findIndex: pane.findIndex,
    colTypeW: pane.colTypeW,
    colSizeW: pane.colSizeW,
    colModW: pane.colModW,
    colExtW: pane.colExtW,
    colCreatedW: pane.colCreatedW,
    colAttrsW: pane.colAttrsW,
    showColType: pane.showColType,
    showColSize: pane.showColSize,
    showColMod: pane.showColMod,
    showColExt: pane.showColExt,
    showColCreated: pane.showColCreated,
    showColAttrs: pane.showColAttrs,
    ...(mode && mode !== "files" ? { paneViewMode: mode } : {}),
    ...(hasExpanded ? { treeExpanded: { ...expanded } } : {}),
    ...(treeSel ? { treeSelected: treeSel } : {}),
  };
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function paneStateEqual(a: PaneState | undefined, b: PaneState): boolean {
  if (!a) return false;
  return (
    a.id === b.id &&
    a.path === b.path &&
    a.historyIndex === b.historyIndex &&
    a.anchorName === b.anchorName &&
    a.viewMode === b.viewMode &&
    a.sortKey === b.sortKey &&
    a.sortDir === b.sortDir &&
    a.filter === b.filter &&
    a.filterOpen === b.filterOpen &&
    a.filterSmartCase === b.filterSmartCase &&
    a.filterRegex === b.filterRegex &&
    a.findOpen === b.findOpen &&
    a.findQuery === b.findQuery &&
    a.findIndex === b.findIndex &&
    a.editingAddress === b.editingAddress &&
    (a.addressError ?? null) === (b.addressError ?? null) &&
    a.colTypeW === b.colTypeW &&
    a.colSizeW === b.colSizeW &&
    a.colModW === b.colModW &&
    a.colExtW === b.colExtW &&
    a.colCreatedW === b.colCreatedW &&
    a.colAttrsW === b.colAttrsW &&
    a.showColType === b.showColType &&
    a.showColSize === b.showColSize &&
    a.showColMod === b.showColMod &&
    a.showColExt === b.showColExt &&
    a.showColCreated === b.showColCreated &&
    a.showColAttrs === b.showColAttrs &&
    stringArraysEqual(a.history, b.history) &&
    stringArraysEqual(a.selectedNames, b.selectedNames)
  );
}

function restorePaneFromSnapshot(
  existing: PaneState | undefined,
  id: string,
  snap: WorkspaceTabPaneSnapshot | undefined,
  fallbackPath: string,
): PaneState {
  const targetPath = snap?.path || fallbackPath;
  const mask = defaultListColumnsMask();
  const base = makePaneState(id, targetPath);
  const rawHistory =
    Array.isArray(snap?.history) && snap.history.length > 0
      ? snap.history.filter((h): h is string => typeof h === "string" && h.length > 0)
      : [];
  const history = rawHistory.length > 0 ? rawHistory : [targetPath];
  const rawHistoryIndex =
    typeof snap?.historyIndex === "number" && Number.isFinite(snap.historyIndex)
      ? Math.trunc(snap.historyIndex)
      : history.length - 1;
  const historyIndex = Math.max(0, Math.min(history.length - 1, rawHistoryIndex));
  const selectedNames = Array.isArray(snap?.selectedNames)
    ? snap.selectedNames.filter((n): n is string => typeof n === "string")
    : resolveInitialSelectionForPath(targetPath);
  const anchorName =
    snap && snap.anchorName !== undefined
      ? snap.anchorName
      : (selectedNames[0] ?? null);

  const next: PaneState = {
    ...base,
    path: targetPath,
    history,
    historyIndex,
    selectedNames,
    anchorName,
    viewMode:
      snap?.viewMode && VALID_VIEW_MODES.has(snap.viewMode)
        ? snap.viewMode
        : base.viewMode,
    sortKey:
      snap?.sortKey && VALID_SORT_KEYS.has(snap.sortKey)
        ? snap.sortKey
        : base.sortKey,
    sortDir:
      snap?.sortDir === "asc" || snap?.sortDir === "desc"
        ? snap.sortDir
        : base.sortDir,
    filter: typeof snap?.filter === "string" ? snap.filter : "",
    filterOpen: Boolean(snap?.filterOpen),
    filterSmartCase:
      typeof snap?.filterSmartCase === "boolean" ? snap.filterSmartCase : true,
    filterRegex: Boolean(snap?.filterRegex),
    findOpen: Boolean(snap?.findOpen),
    findQuery: typeof snap?.findQuery === "string" ? snap.findQuery : "",
    findIndex:
      typeof snap?.findIndex === "number" && Number.isFinite(snap.findIndex)
        ? Math.max(0, Math.trunc(snap.findIndex))
        : 0,
    editingAddress: false,
    addressError: null,
    colTypeW:
      typeof snap?.colTypeW === "number" && Number.isFinite(snap.colTypeW)
        ? snap.colTypeW
        : base.colTypeW,
    colSizeW:
      typeof snap?.colSizeW === "number" && Number.isFinite(snap.colSizeW)
        ? snap.colSizeW
        : base.colSizeW,
    colModW:
      typeof snap?.colModW === "number" && Number.isFinite(snap.colModW)
        ? snap.colModW
        : base.colModW,
    colExtW:
      typeof snap?.colExtW === "number" && Number.isFinite(snap.colExtW)
        ? snap.colExtW
        : base.colExtW,
    colCreatedW:
      typeof snap?.colCreatedW === "number" && Number.isFinite(snap.colCreatedW)
        ? snap.colCreatedW
        : base.colCreatedW,
    colAttrsW:
      typeof snap?.colAttrsW === "number" && Number.isFinite(snap.colAttrsW)
        ? snap.colAttrsW
        : base.colAttrsW,
    showColType:
      typeof snap?.showColType === "boolean" ? snap.showColType : (mask & 4) !== 0,
    showColSize:
      typeof snap?.showColSize === "boolean" ? snap.showColSize : (mask & 1) !== 0,
    showColMod:
      typeof snap?.showColMod === "boolean" ? snap.showColMod : (mask & 2) !== 0,
    showColExt:
      typeof snap?.showColExt === "boolean" ? snap.showColExt : (mask & 8) !== 0,
    showColCreated:
      typeof snap?.showColCreated === "boolean" ? snap.showColCreated : (mask & 16) !== 0,
    showColAttrs:
      typeof snap?.showColAttrs === "boolean" ? snap.showColAttrs : (mask & 32) !== 0,
  };
  return paneStateEqual(existing, next) ? existing! : next;
}

function defaultTabLayoutAndPanes(tab: WorkspaceTab): {
  layout: PaneLayoutNode;
  panes: WorkspaceTabPaneSnapshot[];
  paneMode: PaneMode;
  activePane: string;
} {
  const mode: PaneMode = tab.paneMode ?? "dual";
  const rightPath = tab.rightPath || tab.leftPath;
  if (mode === "single") {
    return {
      layout: { kind: "leaf", paneId: "pane-1" },
      panes: [{ id: "pane-1", path: tab.leftPath }],
      paneMode: "single",
      activePane: "pane-1",
    };
  }
  return {
    layout: {
      kind: "split",
      id: "split-1",
      dir: "h",
      ratio: 0.5,
      first: { kind: "leaf", paneId: "pane-1" },
      second: { kind: "leaf", paneId: "pane-2" },
    },
    panes: [
      { id: "pane-1", path: tab.leftPath },
      { id: "pane-2", path: rightPath },
    ],
    paneMode: "dual",
    activePane: "pane-1",
  };
}

function activateRestoredPaneViewModes(modes: Record<string, PaneViewMode>) {
  let hasTasks = false;
  const diskScanPanes: string[] = [];
  for (const [pid, mode] of Object.entries(modes)) {
    if (mode === "tasks") hasTasks = true;
    else if (mode === "diskscan") diskScanPanes.push(pid);
  }
  const expectedTabId = activeWorkspaceTabId();
  const expectedEpoch = workspaceTabEpoch;
  const stillSameTab = () =>
    activeWorkspaceTabId() === expectedTabId && workspaceTabEpoch === expectedEpoch;
  if (hasTasks) {
    if (sysmonHooks.onEnterTasks) sysmonHooks.onEnterTasks();
    else {
      void import("./sysmonState").then((m) => {
        if (stillSameTab()) m.sysmonHooksOnTasks();
      });
    }
  }
  for (const pid of diskScanPanes) {
    if (sysmonHooks.onEnterDiskScan) sysmonHooks.onEnterDiskScan(pid);
    else {
      void import("./sysmonState").then((m) => {
        if (stillSameTab()) m.sysmonHooksOnEnterDiskScan(pid);
      });
    }
  }
}

function collectSplitIds(node: PaneLayoutNode, out = new Set<string>()): Set<string> {
  if (node.kind === "leaf") return out;
  out.add(node.id);
  collectSplitIds(node.first, out);
  collectSplitIds(node.second, out);
  return out;
}

function collectAllUsedPaneIds(): Set<string> {
  const used = new Set<string>([...allPaneIds(), ...Object.keys(panesMap())]);
  for (const tab of workspaceTabs()) {
    if (tab.layout) {
      for (const lid of leafIdsOf(tab.layout)) used.add(lid);
    }
    if (Array.isArray(tab.panes)) {
      for (const tp of tab.panes) used.add(tp.id);
    }
  }
  return used;
}

function collectAllUsedSplitIds(): Set<string> {
  const used = collectSplitIds(paneLayout());
  for (const tab of workspaceTabs()) {
    if (tab.layout) collectSplitIds(tab.layout, used);
  }
  return used;
}

function nextUniquePaneId(used: Set<string>): string {
  let candidate = `pane-${paneSeq++}`;
  while (used.has(candidate)) {
    candidate = `pane-${paneSeq++}`;
  }
  used.add(candidate);
  return candidate;
}

function nextUniqueSplitId(used: Set<string>): string {
  let candidate = `split-${splitSeq++}`;
  while (used.has(candidate)) {
    candidate = `split-${splitSeq++}`;
  }
  used.add(candidate);
  return candidate;
}

function sanitizeTabLayoutAndPanes(
  tab: WorkspaceTab,
  span: { width: number; height: number },
): { tab: WorkspaceTab; healed: boolean } {
  if (!tab.layout) return { tab, healed: false };
  const normalized = normalizeLayoutRatios(tab.layout, span.width, span.height);
  const sourcePanes = Array.isArray(tab.panes) ? tab.panes : [];
  const consumed = new Array<boolean>(sourcePanes.length).fill(false);
  const seenLeaves = new Set<string>();
  const seenSplits = new Set<string>();
  const healedPanes: WorkspaceTabPaneSnapshot[] = [];
  let healed = false;
  let leafCursor = 0;

  const takeSnapshot = (origId: string, leafIdx: number): WorkspaceTabPaneSnapshot | undefined => {
    if (origId) {
      for (let i = 0; i < sourcePanes.length; i++) {
        if (!consumed[i] && sourcePanes[i]?.id === origId) {
          consumed[i] = true;
          return sourcePanes[i];
        }
      }
    }
    if (leafIdx < sourcePanes.length && !consumed[leafIdx] && sourcePanes[leafIdx]) {
      consumed[leafIdx] = true;
      return sourcePanes[leafIdx];
    }
    for (let i = 0; i < sourcePanes.length; i++) {
      if (!consumed[i] && sourcePanes[i]) {
        consumed[i] = true;
        return sourcePanes[i];
      }
    }
    return undefined;
  };

  const fallbackPath =
    tab.leftPath?.trim() ||
    tab.rightPath?.trim() ||
    sourcePanes[0]?.path?.trim() ||
    "D:\\Projects\\OwlCommander";

  const walk = (node: PaneLayoutNode): PaneLayoutNode => {
    if (node.kind === "leaf") {
      const origId = typeof node.paneId === "string" ? node.paneId.trim() : "";
      const leafIdx = leafCursor++;
      let leafId = origId;
      if (!leafId || seenLeaves.has(leafId)) {
        leafId = nextUniquePaneId(seenLeaves);
        healed = true;
      } else {
        seenLeaves.add(leafId);
      }
      const rawSnap = takeSnapshot(origId, leafIdx);
      const path =
        rawSnap?.path?.trim() ||
        (leafIdx === 1 && tab.rightPath?.trim() ? tab.rightPath.trim() : fallbackPath);
      healedPanes.push(
        rawSnap
          ? { ...cloneTabPaneSnapshot(rawSnap), id: leafId, path }
          : { id: leafId, path },
      );
      return { kind: "leaf", paneId: leafId };
    }
    const origSplitId = typeof node.id === "string" ? node.id.trim() : "";
    let splitId = origSplitId;
    if (!splitId || seenSplits.has(splitId)) {
      splitId = nextUniqueSplitId(seenSplits);
      healed = true;
    } else {
      seenSplits.add(splitId);
    }
    return {
      kind: "split",
      id: splitId,
      dir: node.dir,
      ratio: node.ratio,
      first: walk(node.first),
      second: walk(node.second),
    };
  };

  const healedLayout = walk(normalized);
  if (sourcePanes.length !== healedPanes.length) healed = true;
  let activePane = tab.activePane;
  if (!activePane || !seenLeaves.has(activePane)) {
    activePane = healedPanes[0]?.id;
    healed = true;
  }
  const nextTab: WorkspaceTab = {
    ...tab,
    layout: healedLayout,
    panes: healedPanes,
    activePane,
    leftPath: healedPanes[0]?.path ?? tab.leftPath,
    rightPath: healedPanes[1]?.path ?? healedPanes[0]?.path ?? tab.rightPath,
  };
  return { tab: nextTab, healed };
}

function applyTabPanesAndLayout(tab: WorkspaceTab, prevTabId?: string | null) {
  if (inlineRename() !== null) {
    inlineRename.set(null);
  }
  const prevMap = panesMap();
  const span = availableCenterPaneSpan();
  const sanitized = tab.layout ? sanitizeTabLayoutAndPanes(tab, span).tab : tab;
  const hasExplicit = Boolean(
    sanitized.layout && Array.isArray(sanitized.panes) && sanitized.panes.length > 0,
  );
  const resolved = hasExplicit
    ? {
        layout: sanitized.layout!,
        panes: sanitized.panes!,
        paneMode: sanitized.paneMode,
        activePane: sanitized.activePane,
      }
    : defaultTabLayoutAndPanes(sanitized);

  const snapById = new Map<string, WorkspaceTabPaneSnapshot>();
  for (const tp of resolved.panes) {
    snapById.set(tp.id, tp);
  }

  const leaves = leafIdsOf(resolved.layout);
  const nextMap: Record<string, PaneState> = {};
  const nextPaneViewModes: Record<string, PaneViewMode> = {};
  const nextExpandedTree: Record<string, Record<string, boolean>> = {};
  const nextTreeSelected: Record<string, string> = {};
  let mapChanged = false;

  for (const lid of leaves) {
    const snap = snapById.get(lid);
    const prev = prevMap[lid];
    const next = restorePaneFromSnapshot(prev, lid, snap, sanitized.leftPath);
    nextMap[lid] = next;
    if (next !== prev) mapChanged = true;

    if (snap?.paneViewMode && VALID_PANE_VIEW_MODES.has(snap.paneViewMode) && snap.paneViewMode !== "files") {
      nextPaneViewModes[lid] = snap.paneViewMode;
    }
    if (snap?.treeExpanded && Object.keys(snap.treeExpanded).length > 0) {
      nextExpandedTree[lid] = { ...snap.treeExpanded };
    }
    if (typeof snap?.treeSelected === "string" && snap.treeSelected.length > 0) {
      nextTreeSelected[lid] = snap.treeSelected;
    }
  }

  const prevKeys = Object.keys(prevMap);
  const nextKeys = Object.keys(nextMap);
  if (
    mapChanged ||
    prevKeys.length !== nextKeys.length ||
    prevKeys.some((k) => !(k in nextMap))
  ) {
    setPanesMap(nextMap);
  }

  paneViewModes.set(nextPaneViewModes);
  expandedTreePaths.set(nextExpandedTree);
  treeSelectedPath.set(nextTreeSelected);

  if (prevTabId !== undefined && prevTabId !== tab.id) {
    sysmonHooks.onSwapWorkspaceTab?.(prevTabId, tab.id);
  }

  const safeLayout = normalizeLayoutRatios(resolved.layout, span.width, span.height);
  if (!paneLayoutEqual(paneLayout(), safeLayout)) {
    paneLayout.set(clonePaneLayout(safeLayout));
  }
  const nextMode: PaneMode =
    leaves.length <= 1 ? "single" : (resolved.paneMode ?? "dual");
  if (paneMode() !== nextMode) {
    paneMode.set(nextMode);
  }
  const targetActive =
    resolved.activePane && nextMap[resolved.activePane]
      ? resolved.activePane
      : (leaves[0] ?? resolved.panes[0]?.id ?? "pane-1");
  if (activePaneId() !== targetActive) {
    activePaneId.set(targetActive);
  }
  scanLayoutSeqs(safeLayout);
  activateRestoredPaneViewModes(nextPaneViewModes);
}

export function applySessionObject(v: Record<string, any>, allowRestoreTabs = true): boolean {
  if (!v || typeof v !== "object") return false;
  let restoredTabs = false;
  let healedAnyTab = false;
  batch(() => {
    if (Array.isArray(v.pinnedFileGroups) && v.pinnedFileGroups.length > 0) {
      pinnedFileGroups.set(v.pinnedFileGroups);
    }
    // Pre-0075 sessions: fold the fixed PINNED folders into the "Pinned" free group.
    if (Array.isArray(v.pinnedPlaces) && v.pinnedPlaces.length > 0) {
      pinnedFileGroups.update((groups) => migrateLegacyPinnedPlaces(v.pinnedPlaces, groups));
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
      const span = availableCenterPaneSpan();
      advancePaneAndSplitSeqs(v.workspaceTabs);
      const sanitizedTabs: WorkspaceTab[] = v.workspaceTabs.map((tab: WorkspaceTab) => {
        if (!tab || !tab.layout) return tab;
        const res = sanitizeTabLayoutAndPanes(tab, span);
        if (res.healed) healedAnyTab = true;
        return res.tab;
      });
      advancePaneAndSplitSeqs(sanitizedTabs);
      workspaceTabs.set(sanitizedTabs);
      const activeId =
        typeof v.activeWorkspaceTabId === "string"
          ? v.activeWorkspaceTabId
          : sanitizedTabs[0].id;
      workspaceTabEpoch += 1;
      activeWorkspaceTabId.set(activeId);
      sysmonHooks.onResetWorkspaceTabs?.();
      const activeTab =
        sanitizedTabs.find((t: WorkspaceTab) => t.id === activeId) ??
        sanitizedTabs[0];
      applyTabPanesAndLayout(activeTab);
      restoredTabs = true;
    }
  });
  if (healedAnyTab) {
    schedulePersistSession();
  }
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
    searchHistory.set(dedupeSearchHistory(payload.searches));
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
    owlMoodEnabled: owlMoodEnabled(),
    owlPlumage: owlPlumage(),
    owlColorful: owlColorful(),
    owlRainbowMode: owlRainbowMode(),
    owlQuips: owlQuips(),
    owlBond: owlBond(),
    paneClickMode: paneClickMode(),
    crossPaneDragMode: crossPaneDragMode(),
    middleClickFolder: middleClickFolder(),
    deleteAskFirst: deleteAskFirst(),
    confirmCloseBusy: confirmCloseBusy(),
    toastOnDone: toastOnDone(),
    launchPrivileges: launchPrivileges(),
    peerHostAutoStart: peerHostAutoStart(),
    // Local only (settings.json in the app data dir); tokens never go into offers.
    peerRelays: peerRelays().map((r) => (r.token ? { url: r.url, token: r.token } : { url: r.url })),
    peerRelayUseSystemProxy: peerRelayUseSystemProxy(),
    peerForceRelay: peerForceRelay(),
    restoreSession: restoreSession(),
    confirmDelete: confirmDelete(),
    tooltipDelayMs: tooltipDelayMs(),
    foldersFirst: foldersFirst(),
    doubleClickOpen: doubleClickOpen(),
    showSystemShellMenu: showSystemShellMenu(),
    contextMenuItems: contextMenuItems(),
    yaziSortBy: yaziSortBy(),
    yaziSortReverse: yaziSortReverse(),
    yaziLinemode: yaziLinemode(),
    defaultPackFormat: defaultPackFormat(),
    defaultChecksumAlgo: defaultChecksumAlgo(),
    defaultSplitChunkMb: defaultSplitChunkMb(),
    previewByteLimitKb: previewByteLimitKb(),
    showTelemetryBar: showTelemetryBar(),
    showSidebar: showSidebar(),
    showPreview: showPreview(),
    showBottomDock: showBottomDock(),
    showHidden: showHidden(),
    pinPreview: pinPreview(),
    sidebarWidth: clampSidebarWidth(sidebarWidth()),
    previewWidth: clampPreviewWidth(previewWidth()),
    bottomDockHeight: clampBottomDockHeight(bottomDockHeight()),
    dockSectionColors: dockSectionColors(),
    collapsedDockSections: collapsedDockSections(),
    leftDockOrder: leftDockBlocks(),
    hiddenSystemPlaces: hiddenSystemPlaces(),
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

/** Saves settings now and resolves when written (the bridge reads them next). */
export function persistSettingsNow(): Promise<void> {
  if (!backendLive()) return Promise.resolve();
  if (persistSettingsTimer !== undefined) {
    clearTimeout(persistSettingsTimer);
    persistSettingsTimer = undefined;
  }
  return backend.saveStorage("settings", buildSettingsSnapshot()).then(() => undefined);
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
        workspaceTabs: buildSyncedWorkspaceTabs(),
        activeWorkspaceTabId: activeWorkspaceTabId(),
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
let previewLoadingTimer: number | undefined;
let lastPreviewDispatchAt = 0;
const PREVIEW_DEBOUNCE_MS = 60;
const PREVIEW_LEADING_GAP_MS = 250;
const PREVIEW_LOADING_DELAY_MS = 120;

function clearPreviewTimers(): void {
  if (previewDebounceTimer !== undefined) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = undefined;
  }
  if (previewLoadingTimer !== undefined) {
    clearTimeout(previewLoadingTimer);
    previewLoadingTimer = undefined;
  }
}

export function refreshActivePreview() {
  if (!backendLive() || pinPreview()) return;
  const pane = activePaneState();
  const entry = activeSelectedEntry();
  clearPreviewTimers();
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

  const dispatchRead = () => {
    previewDebounceTimer = undefined;
    if (seq !== previewReqSeq) return;
    lastPreviewDispatchAt = Date.now();
    // Keep the previous stable preview visible for 120ms before flashing a loading state (FE-07).
    previewLoadingTimer = setTimeout(() => {
      previewLoadingTimer = undefined;
      if (seq === previewReqSeq) {
        activePreviewLoading.set(true);
      }
    }, PREVIEW_LOADING_DELAY_MS);
    backend
      .readPreview(full, byteLimit, false)
      .then((res) => {
        if (seq === previewReqSeq) {
          if (previewLoadingTimer !== undefined) {
            clearTimeout(previewLoadingTimer);
            previewLoadingTimer = undefined;
          }
          activePreview.set(res);
          activePreviewLoading.set(false);
        }
      })
      .catch(() => {
        if (seq === previewReqSeq) {
          if (previewLoadingTimer !== undefined) {
            clearTimeout(previewLoadingTimer);
            previewLoadingTimer = undefined;
          }
          activePreview.set(null);
          activePreviewLoading.set(false);
        }
      });
  };

  const now = Date.now();
  if (now - lastPreviewDispatchAt > PREVIEW_LEADING_GAP_MS) {
    dispatchRead();
  } else {
    previewDebounceTimer = setTimeout(dispatchRead, PREVIEW_DEBOUNCE_MS);
  }
}

let workspaceTabEpoch = 0;
const paneLoadSeq = new Map<string, number>();

export async function loadDirectoryFromBackend(
  path: string,
  paneId?: string,
  keyPath?: string,
  opts: { quiet?: boolean; onError?: (msg: string) => void } = {},
): Promise<boolean> {
  if (!backendLive() || path.startsWith("search://")) return false;
  const startTabId = activeWorkspaceTabId();
  const startTabEpoch = workspaceTabEpoch;
  const loadSeq = paneId ? (paneLoadSeq.get(paneId) ?? 0) + 1 : 0;
  if (paneId) paneLoadSeq.set(paneId, loadSeq);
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

    const isStalePaneLoad = Boolean(
      paneId &&
        (activeWorkspaceTabId() !== startTabId ||
          workspaceTabEpoch !== startTabEpoch ||
          paneLoadSeq.get(paneId) !== loadSeq),
    );

    let nextPanePatch: PaneState | null = null;
    if (paneId && !isStalePaneLoad) {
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
    if (isStalePaneLoad) {
      return false;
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
    const isStalePaneLoad = Boolean(
      paneId &&
        (activeWorkspaceTabId() !== startTabId ||
          workspaceTabEpoch !== startTabEpoch ||
          paneLoadSeq.get(paneId) !== loadSeq),
    );
    const msg = err instanceof Error ? err.message : String(err);
    if (!isStalePaneLoad) {
      if (!opts.quiet) pushToast("Cannot open location", msg, "danger");
      opts.onError?.(msg);
      addLog(`[fs] error listing ${path}: ${msg}`);
    }
    return false;
  }
}

export function refreshPane(paneId: string) {
  const path = currentPath(getPaneState(paneId));
  navSeq.set(paneId, (navSeq.get(paneId) ?? 0) + 1);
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

/**
 * Whether to arm the startup transition guard (ADR 0073): only for the in-process bridge of the
 * single exe, which lives in the window's own process (a sidecar cannot hook NSH's UI thread).
 */
export function shouldArmStartupGuard(transport: "in-process" | "subprocess" | "mock"): boolean {
  return transport === "in-process";
}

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
    return Promise.all([
      ensureMockFixtures().catch(() => {}),
      Promise.resolve().then(() => run()).catch(() => {}),
    ]).then(() => {});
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
    await ensureMockFixtures().catch(() => {});
    return;
  }

  // Before the window opens (it waits for this bootstrap): one launch transition, not two.
  if (shouldArmStartupGuard(backend.transport())) {
    try {
      const armed = await backend.armStartupWindowGuard();
      addLog(`[startup] transition guard: ${armed.status}`);
    } catch {}
  }

  backendLive.set(true);
  tasks.set([]);
  addLog(`[bridge] Connected to owl-bridge (${backend.resolvedPath()})`);

  // Apply official Win32 icon to the host window (and retry briefly after window creation).
  applyOfficialWindowIcon();
  setTimeout(() => applyOfficialWindowIcon(), 450);
  setTimeout(() => applyOfficialWindowIcon(), 1400);

  // Subscribe to real watcher & task events (debounced + single-flight per pane
  // so copy/paste bursts never trigger overlapping fs.list storms).
  const watchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const watchInFlight = new Set<string>();
  const watchDirty = new Map<string, string>();
  const flushWatchRefresh = (paneId: string, expectedPath: string) => {
    const pane = getPaneState(paneId);
    if (!pane || pane.path.toLowerCase() !== expectedPath.toLowerCase()) return;
    if (watchInFlight.has(paneId)) {
      watchDirty.set(paneId, expectedPath);
      return;
    }
    watchInFlight.add(paneId);
    loadDirectoryFromBackend(pane.path, paneId)
      .catch(() => {})
      .finally(() => {
        watchInFlight.delete(paneId);
        const pendingPath = watchDirty.get(paneId);
        if (pendingPath) {
          watchDirty.delete(paneId);
          const cur = getPaneState(paneId);
          if (cur && cur.path.toLowerCase() === pendingPath.toLowerCase()) {
            flushWatchRefresh(paneId, pendingPath);
          }
        }
      });
  };
  backend.on("window.deactivated", () => {
    handleWindowFocusChange(false);
  });
  backend.on("window.activated", () => {
    handleWindowFocusChange(true);
  });
  backend.on("watch.changed", (ev: WatchChangedEvent) => {
    const pane = getPaneState(ev.paneId);
    if (!pane || pane.path.toLowerCase() !== ev.path.toLowerCase()) return;
    const prev = watchTimers.get(ev.paneId);
    if (prev !== undefined) clearTimeout(prev);
    watchTimers.set(
      ev.paneId,
      setTimeout(() => {
        watchTimers.delete(ev.paneId);
        flushWatchRefresh(ev.paneId, ev.path);
      }, 150),
    );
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
    sysmonHooks.onDiskProgress?.(ev);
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

  // Portable vs per-user data (ADR 0078): a pending migration is offered
  // before anything seeds Data\ from older sources.
  const layoutInfo = await backend.dataLayout().catch(() => null);
  if (layoutInfo) dataLayout.set(layoutInfo);

  // Load persisted settings (backend automatically runs one-time legacy GPUI config import if legacyImported !== true)
  try {
    const saved = await backend.loadStorage<Record<string, any>>("settings");
    const s = saved.value;
    if (s && typeof s === "object") {
      applySettingsObject(s);
    }
    if (layoutInfo?.offerMigration) {
      openDataMigration();
    } else if (!legacyImported()) {
      const legacyPayload = await backend.importLegacyConfig(undefined, false).catch(() => null);
      if (legacyPayload) {
        hydrateLegacyPayload(legacyPayload);
      }
    }
  } catch {}

  void import("./sysmonState").then((m) => { m.refreshElevationStatus().catch(() => {}); m.resumeElevatedScan().catch(() => {}); }).catch(() => {});

  // Load persisted search history (including imported legacy searches.json)
  try {
    const savedSearches = await backend.loadStorage<SearchHistoryItem[]>("searches");
    if (Array.isArray(savedSearches.value) && savedSearches.value.length > 0) {
      const cleaned = dedupeSearchHistory(savedSearches.value);
      searchHistory.set(cleaned);
      if (cleaned.length !== savedSearches.value.length && backendLive()) {
        backend.saveStorage("searches", cleaned).catch(() => {});
      }
    }
  } catch {}

  // Start gentle Owl Companion blink & idle perch animation on live desktop
  if (showOwlCompanion()) owlHooks.onStartIdleLoop?.();

  // Fetch real drives, places, and remote bookmarks
  const [pingInfo, realDrives, realPlaces, savedBookmarks] = await Promise.all([
    backend.ping().catch(() => null),
    backend.listDrives().catch(() => []),
    backend.listPlaces().catch(() => []),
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
  // Run real environment dependency probe, silent self-update check, and ShellNew template discovery
  probeDependencies().catch(() => {});
  checkForUpdates(false).catch(() => {});
  startUpdateRecheckLoop();
  refreshNewTemplates().catch(() => {});
  // OwlPeer (ADR 0079): load host/paired state; auto-start the host if enabled.
  void import("./owlpeerState").then((m) => m.initOwlPeer().catch(() => {})).catch(() => {});

  const homeDir = pingInfo?.home || "C:\\Users";
  const defaultLeft = pingInfo?.cwd || homeDir;
  const defaultRight = `${defaultLeft}\\app-nsh`;

  batch(() => {
    if (realDrives.length > 0) drives.set(realDrives);
    if (realPlaces.length > 0) systemPlaces.set(realPlaces);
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
      const defaultPins: PlaceItem[] = [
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
      ];
      // First live run: the "Pinned" group starts with the real defaults (not mock paths).
      pinnedFileGroups.update((groups) =>
        migrateLegacyPinnedPlaces(
          defaultPins,
          groups.map((g) => (g.id === PINNED_GROUP_ID ? { ...g, items: [] } : g)),
        ),
      );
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
    ...dockFolderShortcuts().map((p) => ({ path: p.path, isDir: true })),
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

export function paneMinCols(node: PaneLayoutNode): number {
  if (node.kind === "leaf") return 1;
  if (node.dir === "h") return paneMinCols(node.first) + paneMinCols(node.second);
  return Math.max(1, paneMinCols(node.first), paneMinCols(node.second));
}

export function paneMinRows(node: PaneLayoutNode): number {
  if (node.kind === "leaf") return 1;
  if (node.dir === "v") return paneMinRows(node.first) + paneMinRows(node.second);
  return Math.max(1, paneMinRows(node.first), paneMinRows(node.second));
}

function widthUnits(node: PaneLayoutNode): number {
  return paneMinCols(node);
}

function heightUnits(node: PaneLayoutNode): number {
  return paneMinRows(node);
}

export function availableCenterPaneSpan(): { width: number; height: number } {
  const vp = windowViewport();
  const leftW = showSidebar() ? clampSidebarWidth(sidebarWidth()) + 12 : 0;
  const rightW = showPreview() ? clampPreviewWidth(previewWidth()) + 12 : 0;
  const bottomH = showBottomDock() ? clampBottomDockHeight(bottomDockHeight()) + 12 : 0;
  return {
    width: Math.max(MIN_PANE_W, vp.width - leftW - rightW - DOCK_OUTER_PADDING * 2),
    height: Math.max(MIN_PANE_H, vp.height - bottomH - 110),
  };
}

export function minSplitRatioFor(
  node: Extract<PaneLayoutNode, { kind: "split" }>,
  availableSpanPx: number,
): [number, number] {
  const isHoriz = node.dir === "h";
  const c1 = isHoriz ? paneMinCols(node.first) : paneMinRows(node.first);
  const c2 = isHoriz ? paneMinCols(node.second) : paneMinRows(node.second);
  const unitMin = isHoriz ? MIN_PANE_W : MIN_PANE_H;
  const span = Math.max(unitMin, availableSpanPx);
  const minFirstPx = c1 * unitMin;
  const minSecondPx = c2 * unitMin;
  if (minFirstPx + minSecondPx >= span) {
    const equal = c1 / Math.max(1, c1 + c2);
    return [equal, equal];
  }
  const minR = Math.max(0.15, minFirstPx / span);
  const maxR = Math.min(0.85, 1 - minSecondPx / span);
  if (minR >= maxR) {
    const equal = c1 / Math.max(1, c1 + c2);
    return [equal, equal];
  }
  return [minR, maxR];
}

export function normalizeLayoutRatios(
  node: PaneLayoutNode,
  availableW: number,
  availableH: number,
): PaneLayoutNode {
  if (node.kind === "leaf") return node;
  const isHoriz = node.dir === "h";
  const span = isHoriz ? availableW : availableH;
  const [minR, maxR] = minSplitRatioFor(node, span);
  const c1 = isHoriz ? paneMinCols(node.first) : paneMinRows(node.first);
  const c2 = isHoriz ? paneMinCols(node.second) : paneMinRows(node.second);
  const fallback = c1 / Math.max(1, c1 + c2);
  const raw = Number.isFinite(node.ratio) ? node.ratio : fallback;
  const ratio = Math.max(minR, Math.min(maxR, raw));
  const firstW = isHoriz ? availableW * ratio : availableW;
  const secondW = isHoriz ? availableW * (1 - ratio) : availableW;
  const firstH = isHoriz ? availableH : availableH * ratio;
  const secondH = isHoriz ? availableH : availableH * (1 - ratio);
  const first = normalizeLayoutRatios(node.first, firstW, firstH);
  const second = normalizeLayoutRatios(node.second, secondW, secondH);
  if (first === node.first && second === node.second && Math.abs(ratio - node.ratio) < 0.0001) {
    return node;
  }
  return { ...node, ratio, first, second };
}

export function computeLeafBounds(
  node: PaneLayoutNode,
  totalW: number,
  totalH: number,
): Record<string, { width: number; height: number }> {
  if (node.kind === "leaf") {
    return { [node.paneId]: { width: totalW, height: totalH } };
  }
  const isHoriz = node.dir === "h";
  const firstW = isHoriz ? totalW * node.ratio : totalW;
  const secondW = isHoriz ? totalW * (1 - node.ratio) : totalW;
  const firstH = isHoriz ? totalH : totalH * node.ratio;
  const secondH = isHoriz ? totalH : totalH * (1 - node.ratio);
  return {
    ...computeLeafBounds(node.first, firstW, firstH),
    ...computeLeafBounds(node.second, secondW, secondH),
  };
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
  availableW: number,
  availableH: number,
): PaneLayoutNode {
  if (node.kind === "leaf") return node;
  const isHoriz = node.dir === "h";
  if (node.id === splitId) {
    const span = isHoriz ? availableW : availableH;
    const [minR, maxR] = minSplitRatioFor(node, span);
    const ratio = Number.isFinite(nextRatio)
      ? Math.max(minR, Math.min(maxR, nextRatio))
      : (minR + maxR) / 2;
    return normalizeLayoutRatios({ ...node, ratio }, availableW, availableH);
  }
  const firstW = isHoriz ? availableW * node.ratio : availableW;
  const secondW = isHoriz ? availableW * (1 - node.ratio) : availableW;
  const firstH = isHoriz ? availableH : availableH * node.ratio;
  const secondH = isHoriz ? availableH : availableH * (1 - node.ratio);
  return {
    ...node,
    first: updateSplitRatioNode(node.first, splitId, nextRatio, firstW, firstH),
    second: updateSplitRatioNode(node.second, splitId, nextRatio, secondW, secondH),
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
  const anchorId =
    targetPaneId && ids.includes(targetPaneId)
      ? targetPaneId
      : ids.includes(activePaneId())
        ? activePaneId()
        : ids[0];
  if (!anchorId) return;
  const anchorPane = getPaneState(anchorId);
  const newId = nextUniquePaneId(collectAllUsedPaneIds());
  const splitId = nextUniqueSplitId(collectAllUsedSplitIds());
  const newPath = (initialPath && initialPath.trim()) || currentPath(anchorPane);
  const dir: PaneSplitDir = side === "left" || side === "right" ? "h" : "v";
  const newLeaf: PaneLayoutNode = { kind: "leaf", paneId: newId };
  const anchorLeaf: PaneLayoutNode = { kind: "leaf", paneId: anchorId };
  const splitNode: PaneLayoutNode = {
    kind: "split",
    id: splitId,
    dir,
    ratio: 0.5,
    first: side === "left" || side === "up" ? newLeaf : anchorLeaf,
    second: side === "left" || side === "up" ? anchorLeaf : newLeaf,
  };

  batch(() => {
    updatePanesMap((m) => ({
      ...m,
      [newId]: makePaneState(newId, newPath),
    }));
    paneLayout.update((tree) => equalizeNode(replaceLeaf(tree, anchorId, splitNode)));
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

  const balancedTree = equalizeNode(nextTree);
  batch(() => {
    paneLayout.set(balancedTree);
    updatePanesMap((m) => {
      const next = { ...m };
      delete next[id];
      return next;
    });
    paneViewModes.update((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    expandedTreePaths.update((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    treeSelectedPath.update((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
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
  batch(() => {
    paneLayout.update((tree) => equalizeNode(tree));
    syncActiveWorkspaceTab();
  });
  addLog("[layout] equalized all pane splits");
  pushToast("Equalized pane splits", undefined, "ok");
}

export function setSplitRatio(splitId: string, ratio: number) {
  const span = availableCenterPaneSpan();
  batch(() => {
    paneLayout.update((tree) =>
      updateSplitRatioNode(tree, splitId, ratio, span.width, span.height),
    );
    syncActiveWorkspaceTab();
  });
}

export function resetSplitRatio(splitId: string) {
  batch(() => {
    paneLayout.update((tree) => resetSingleSplitNode(tree, splitId));
    syncActiveWorkspaceTab();
  });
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

export interface RafCoalesced<Args extends unknown[]> {
  (...args: Args): void;
  flush(): void;
  cancel(): void;
}

/**
 * Coalesces high-frequency pointer/drag events (250–1000Hz) to at most one
 * `requestAnimationFrame` callback per frame, keeping only the latest coordinates (FE-06).
 */
export function rafCoalesce<Args extends unknown[]>(
  fn: (...args: Args) => void,
): RafCoalesced<Args> {
  let pendingArgs: Args | null = null;
  let rafId: number | undefined;
  const run = () => {
    rafId = undefined;
    const args = pendingArgs;
    pendingArgs = null;
    if (args) fn(...args);
  };
  const scheduled = ((...args: Args) => {
    pendingArgs = args;
    if (rafId !== undefined) return;
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(run);
    } else {
      run();
    }
  }) as RafCoalesced<Args>;
  scheduled.flush = () => {
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = undefined;
    const args = pendingArgs;
    pendingArgs = null;
    if (args) fn(...args);
  };
  scheduled.cancel = () => {
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = undefined;
    pendingArgs = null;
  };
  return scheduled;
}

export interface DragPreviewGuide {
  kind: "sidebar" | "preview" | "bottom" | "split" | "col";
  axis: "v" | "h";
  pos: number;
  targetSize?: number;
  splitId?: string;
  targetRatio?: number;
  paneId?: string;
  col?: "type" | "size" | "modified" | "ext" | "created" | "attributes";
  targetColW?: number;
}

/**
 * Lightweight drag guide line rendered in an `<Overlay>` while dragging dock /
 * split / column handles. Center-pane layout stays frozen during pointer moves
 * (zero mid-drag reflow) and commits once on `endDrag()` (`pointerup`).
 */
export const dragPreview = signal<DragPreviewGuide | null>(null);

let dragEpoch = 0;
let dragLastMoveTs = 0;

const coalescedDragMove = rafCoalesce((pageX: number, pageY: number) => {
  batch(() => updateDrag(pageX, pageY));
});

/** Coalesced RAF entry point for live mouse-move drag events (splitter, sidebar, preview, column resize). */
export function scheduleDragUpdate(pageX: number, pageY: number) {
  coalescedDragMove(pageX, pageY);
}

export function getDragEpoch(): number {
  return dragEpoch;
}

export function cancelActiveDrag(_reason?: string) {
  coalescedDragMove.cancel();
  dragEpoch++;
  dragLastMoveTs = 0;
  batch(() => {
    if (dragPreview() !== null) dragPreview.set(null);
    if (activeDrag() !== null) activeDrag.set(null);
  });
}

export function handleWindowFocusChange(focused: boolean) {
  windowFocused.set(focused);
  if (!focused) {
    cancelActiveDrag("blur");
  }
}

export function handleWindowModeChange(mode: string, minimized: boolean) {
  windowMaximized.set(mode === "maximized");
  windowMinimized.set(minimized);
  if (minimized) {
    cancelActiveDrag("minimized");
  }
}

export function startDrag(drag: ActiveDrag, nowMs?: number) {
  if (!windowFocused()) return;
  if (drag.kind === "split" && drag.containerSize < MIN_PANE_W) return;
  dragEpoch++;
  dragLastMoveTs = nowMs ?? Date.now();
  batch(() => {
    dragPreview.set(null);
    activeDrag.set(drag);
  });
}

export function updateDrag(pageX: number, pageY: number, nowMs?: number) {
  const d = activeDrag();
  if (!d) return;
  if (!windowFocused()) {
    cancelActiveDrag("unfocused");
    return;
  }
  const now = nowMs ?? Date.now();
  if (dragLastMoveTs > 0 && now - dragLastMoveTs > DRAG_STALE_TIMEOUT_MS) {
    cancelActiveDrag("stale");
    return;
  }
  dragLastMoveTs = now;
  const prev = dragPreview();
  if (d.kind === "sidebar") {
    const targetSize = clampSidebarWidth(d.startSize + (pageX - d.startX));
    const pos = Math.round(DOCK_OUTER_PADDING + targetSize);
    if (prev && prev.kind === "sidebar" && prev.pos === pos && prev.targetSize === targetSize) return;
    dragPreview.set({ kind: "sidebar", axis: "v", pos, targetSize });
  } else if (d.kind === "preview") {
    const targetSize = clampPreviewWidth(d.startSize - (pageX - d.startX));
    const pos = Math.round(windowViewport().width - DOCK_OUTER_PADDING - targetSize);
    if (prev && prev.kind === "preview" && prev.pos === pos && prev.targetSize === targetSize) return;
    dragPreview.set({ kind: "preview", axis: "v", pos, targetSize });
  } else if (d.kind === "bottom") {
    const targetSize = clampBottomDockHeight(d.startSize - (pageY - d.startY));
    const pos = Math.round(windowViewport().height - 26 - DOCK_OUTER_PADDING - targetSize);
    if (prev && prev.kind === "bottom" && prev.pos === pos && prev.targetSize === targetSize) return;
    dragPreview.set({ kind: "bottom", axis: "h", pos, targetSize });
  } else if (d.kind === "split") {
    const delta = d.dir === "h" ? pageX - d.startPos : pageY - d.startPos;
    const span = Math.max(MIN_PANE_W, d.containerSize);
    const targetRatio = d.startRatio + delta / span;
    const axis = d.dir === "h" ? "v" : "h";
    const pos = Math.round(d.dir === "h" ? pageX : pageY);
    if (prev && prev.kind === "split" && prev.pos === pos && prev.targetRatio === targetRatio) return;
    dragPreview.set({ kind: "split", axis, pos, splitId: d.splitId, targetRatio });
  } else if (d.kind === "col") {
    const dx = pageX - d.startX;
    const targetColW = d.startW + (d.invertDelta ? -dx : dx);
    const pos = Math.round(pageX);
    if (prev && prev.kind === "col" && prev.pos === pos && prev.targetColW === targetColW) return;
    dragPreview.set({ kind: "col", axis: "v", pos, paneId: d.paneId, col: d.col, targetColW });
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
  coalescedDragMove.flush();
  const d = activeDrag();
  const guide = dragPreview();
  dragLastMoveTs = 0;
  if (!d) {
    if (guide !== null) dragPreview.set(null);
    return;
  }
  if (d.kind === "workspaceTab") {
    batch(() => {
      if (d.dragging && d.targetIndex !== d.fromIndex) {
        moveWorkspaceTab(d.tabId, d.targetIndex);
      }
      dragPreview.set(null);
      activeDrag.set(null);
    });
    return;
  }
  batch(() => {
    if (guide) {
      if (guide.kind === "sidebar" && guide.targetSize !== undefined) {
        sidebarWidth.set(guide.targetSize);
      } else if (guide.kind === "preview" && guide.targetSize !== undefined) {
        previewWidth.set(guide.targetSize);
      } else if (guide.kind === "bottom" && guide.targetSize !== undefined) {
        bottomDockHeight.set(guide.targetSize);
      } else if (guide.kind === "split" && guide.splitId && guide.targetRatio !== undefined) {
        setSplitRatio(guide.splitId, guide.targetRatio);
      } else if (guide.kind === "col" && guide.paneId && guide.col && guide.targetColW !== undefined) {
        setPaneColumnWidth(guide.paneId, guide.col, guide.targetColW);
      }
    }
    dragPreview.set(null);
    activeDrag.set(null);
  });
  syncActiveWorkspaceTab();
  schedulePersistSettings();
}

// --- Workspace Tabs & Tab Colors ---

function buildSyncedWorkspaceTabs(): WorkspaceTab[] {
  const wsId = activeWorkspaceTabId();
  const ids = allPaneIds();
  const lp = getPaneState(ids[0] ?? activePaneId()).path;
  const rp = getPaneState(ids[1] ?? ids[0] ?? activePaneId()).path;
  const pm = paneMode();
  const title = leafName(activePaneState().path);
  const savedPanes = ids.map((pid) => snapshotPaneState(pid, getPaneState(pid)));
  const savedLayout = clonePaneLayout(paneLayout());
  const savedActive = activePaneId();
  return workspaceTabs().map((t) =>
    t.id === wsId
      ? {
          ...t,
          title: t.pinned || t.customTitle ? t.title : title,
          leftPath: lp,
          rightPath: rp,
          paneMode: pm,
          panes: savedPanes,
          layout: savedLayout,
          activePane: savedActive,
        }
      : t,
  );
}

function syncActiveWorkspaceTab() {
  workspaceTabs.set(buildSyncedWorkspaceTabs());
  schedulePersistSession();
}

export function selectWorkspaceTab(id: string) {
  const prevTabId = activeWorkspaceTabId();
  if (prevTabId === id) return;
  const target = workspaceTabs().find((t) => t.id === id);
  if (!target) return;
  const prevStillOpen = workspaceTabs().some((t) => t.id === prevTabId);
  batch(() => {
    if (prevStillOpen) syncActiveWorkspaceTab();
    workspaceTabEpoch += 1;
    activeWorkspaceTabId.set(id);
    applyTabPanesAndLayout(target, prevStillOpen ? prevTabId : null);
  });
  if (backendLive()) {
    const map = panesMap();
    for (const pid of allPaneIds()) {
      const targetPath = map[pid]?.path ?? getPaneState(pid).path;
      loadDirectoryFromBackend(targetPath, pid).catch(() => {});
    }
  }
  refreshActivePreview();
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
  const prevTabId = activeWorkspaceTabId();
  const lp = path ?? activePaneState().path;
  const ids = allPaneIds();
  const rp = getPaneState(ids[1] ?? ids[0]).path;
  const pm = paneMode();
  const id = `ws-${Date.now().toString(36)}-${++wsTabCounter}`;
  const baseTab: WorkspaceTab = {
    id,
    title: leafName(lp),
    leftPath: lp,
    rightPath: rp,
    paneMode: pm,
  };
  const fresh = defaultTabLayoutAndPanes(baseTab);
  const newTab: WorkspaceTab = {
    ...baseTab,
    panes: fresh.panes,
    layout: fresh.layout,
    activePane: fresh.activePane,
  };
  batch(() => {
    syncActiveWorkspaceTab();
    workspaceTabs.update((tabs) => [...tabs, newTab]);
    workspaceTabEpoch += 1;
    activeWorkspaceTabId.set(id);
    applyTabPanesAndLayout(newTab, prevTabId);
  });
  if (backendLive()) {
    const map = panesMap();
    for (const pid of allPaneIds()) {
      const targetPath = map[pid]?.path ?? getPaneState(pid).path;
      loadDirectoryFromBackend(targetPath, pid).catch(() => {});
    }
  }
  schedulePersistSession();
}

export function duplicateWorkspaceTab(id: string) {
  const prevTabId = activeWorkspaceTabId();
  const nextId = `ws-${Date.now().toString(36)}-${++wsTabCounter}`;
  let duplicatedTitle = "";
  batch(() => {
    syncActiveWorkspaceTab();
    const src = workspaceTabs().find((t) => t.id === id);
    if (!src) return;
    duplicatedTitle = src.title;
    const cloned: WorkspaceTab = {
      ...src,
      id: nextId,
      title: `${src.title} (2)`,
      panes: src.panes ? src.panes.map(cloneTabPaneSnapshot) : undefined,
      layout: src.layout ? clonePaneLayout(src.layout) : undefined,
    };
    workspaceTabs.update((tabs) => [...tabs, cloned]);
    sysmonHooks.onCloneWorkspaceTab?.(id, nextId);
    workspaceTabEpoch += 1;
    activeWorkspaceTabId.set(nextId);
    applyTabPanesAndLayout(cloned, prevTabId);
  });
  if (!duplicatedTitle) return;
  if (backendLive()) {
    const map = panesMap();
    for (const pid of allPaneIds()) {
      const targetPath = map[pid]?.path ?? getPaneState(pid).path;
      loadDirectoryFromBackend(targetPath, pid).catch(() => {});
    }
  }
  schedulePersistSession();
  pushToast("Duplicated workspace tab", duplicatedTitle, "ok");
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
  sysmonHooks.onCloseWorkspaceTab?.(id);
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
  const keptIds = new Set(kept.map((t) => t.id));
  batch(() => {
    workspaceTabs.set(kept);
    for (const tab of curr) {
      if (!keptIds.has(tab.id)) sysmonHooks.onCloseWorkspaceTab?.(tab.id);
    }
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
    tabs.map((t) => (t.id === id ? { ...t, title: clean, customTitle: true } : t)),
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

/** Every folder shortcut in the free groups (command palette, icon warm-up). */
export function dockFolderShortcuts(): { label: string; path: string }[] {
  const out: { label: string; path: string }[] = [];
  for (const g of pinnedFileGroups()) {
    for (const it of g.items) {
      if (it.kind === "folder") out.push({ label: it.label, path: dockItemPath(it) });
    }
  }
  for (const g of appGroups()) {
    for (const it of g.items) {
      if (it.isDir) out.push({ label: it.label, path: it.target });
    }
  }
  return out;
}

/**
 * Pin a folder: it lands in the "Pinned" free group (created at the top when
 * the user deleted it). The fixed PINNED block is gone (ADR 0075 §6).
 */
export function pinFolderToPlaces(path: string, customLabel?: string) {
  const clean = path.trim();
  if (!clean) return;
  if (!pinnedFileGroups().some((g) => g.id === PINNED_GROUP_ID)) {
    pinnedFileGroups.update((prev) => [
      { id: PINNED_GROUP_ID, label: "Pinned", icon: "pin", items: [] },
      ...prev,
    ]);
    leftDockOrder.update((prev) =>
      prev.length > 0 && !prev.includes(PINNED_GROUP_BLOCK) ? [PINNED_GROUP_BLOCK, ...prev] : prev,
    );
  }
  addPathToDockBlock(PINNED_GROUP_BLOCK, clean, {
    name: customLabel || leafName(clean),
    kind: "folder",
  });
}

/** Legacy entry point: remove a pinned folder by item id from the "Pinned" group. */
export function unpinPlace(id: string) {
  removeDockItem(PINNED_GROUP_BLOCK, id);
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
  // "pinned" = the Pinned free group (a file group since ADR 0075).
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

// --- Quick Access free groups (roadmap v0.2.02 item 3, ADR 0075 §6) ---------

export interface FreeDockGroupRef {
  blockId: string;
  kind: DockGroupKind;
  id: string;
  label: string;
  icon?: IconName;
  color?: string;
}

/** Every user-managed group, in Quick Access order (the "Add to Quick Access" submenu). */
export function freeDockGroups(): FreeDockGroupRef[] {
  const out: FreeDockGroupRef[] = [];
  for (const blockId of leftDockBlocks()) {
    if (blockId.startsWith("file:")) {
      const g = pinnedFileGroups().find((x) => x.id === blockId.slice(5));
      if (g) out.push({ blockId, kind: "file", id: g.id, label: g.label, icon: g.icon, color: g.color });
    } else if (blockId.startsWith("apps:")) {
      const g = appGroups().find((x) => x.id === blockId.slice(5));
      if (g) out.push({ blockId, kind: "apps", id: g.id, label: g.label, icon: g.icon, color: g.color });
    }
  }
  return out;
}

/** Display order of a group's items (alphabetical unless the user dragged them). */
export function dockGroupItems(blockId: string): { id: string; label: string }[] {
  if (blockId.startsWith("file:")) {
    const g = pinnedFileGroups().find((x) => x.id === blockId.slice(5));
    return g ? sortDockItems(g.items, g.sort) : [];
  }
  const g = appGroups().find((x) => x.id === blockId.slice(5));
  return g ? sortDockItems(g.items, g.sort) : [];
}

/**
 * Add any path (file, folder or program) to a specific free group. File groups
 * keep the item kind so double-click opens, enters or launches it; app groups
 * launch programs and navigate into folders. Duplicates are reported, not added.
 */
export function addPathToDockBlock(
  blockId: string,
  fullPath: string,
  entry: Partial<Pick<FsEntry, "name" | "kind" | "extCategory" | "tag" | "sizeLabel">>,
): boolean {
  const clean = fullPath.trim();
  if (!clean) return false;
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const { dir, leaf } = splitDockFilePath(clean);
  const name = entry.name || leaf || clean;
  const isFolder = entry.kind === "folder";
  const isApp = !isFolder && isLaunchableEntryName(name);
  let groupLabel = "";
  let duplicate = false;
  let found = false;
  if (blockId.startsWith("file:")) {
    const gid = blockId.slice(5);
    pinnedFileGroups.update((groups) =>
      groups.map((g) => {
        if (g.id !== gid) return g;
        found = true;
        groupLabel = g.label;
        if (g.items.some((it) => dockItemPath(it).toLowerCase() === clean.toLowerCase())) {
          duplicate = true;
          return g;
        }
        const item = {
          id: `pf-${stamp}`,
          label: name,
          dirPath: isFolder ? clean : dir,
          path: clean,
          kind: isFolder ? ("folder" as const) : isApp ? ("app" as const) : ("file" as const),
          extCategory: isFolder ? ("folder" as const) : (entry.extCategory ?? (isApp ? "app" : "doc")),
          tag: isFolder ? "DIR" : (entry.tag ?? (name.split(".").pop() ?? "").toUpperCase()),
          sizeLabel: isFolder ? "" : (entry.sizeLabel ?? ""),
        };
        return { ...g, items: [...g.items, item] };
      }),
    );
  } else if (blockId.startsWith("apps:")) {
    const gid = blockId.slice(5);
    appGroups.update((groups) =>
      groups.map((g) => {
        if (g.id !== gid) return g;
        found = true;
        groupLabel = g.label;
        if (g.items.some((it) => it.target.toLowerCase() === clean.toLowerCase())) {
          duplicate = true;
          return g;
        }
        const item = {
          id: `app-${stamp}`,
          label: isFolder ? name : name.replace(LAUNCHABLE_EXT, ""),
          target: clean,
          icon: isFolder ? ("folder" as const) : ("open" as const),
          color: "#2563eb",
          ...(isFolder ? { isDir: true } : {}),
        };
        return { ...g, items: [...g.items, item] };
      }),
    );
  }
  if (!found) {
    pushToast("Group not found", blockId, "warn");
    return false;
  }
  if (duplicate) {
    pushToast(tf("Already in {group}", { group: groupLabel }), name, "info");
    return false;
  }
  schedulePersistSession();
  pushToast(tf("Added to Quick Access · {group}", { group: groupLabel }), name, "ok");
  return true;
}

/** Right-click → Remove on a free-group item (only the shortcut; never the file). */
export function removeDockItem(blockId: string, itemId: string) {
  if (blockId.startsWith("file:")) {
    const gid = blockId.slice(5);
    pinnedFileGroups.update((groups) =>
      groups.map((g) => (g.id === gid ? { ...g, items: g.items.filter((it) => it.id !== itemId) } : g)),
    );
  } else {
    const gid = blockId.slice(5);
    appGroups.update((groups) =>
      groups.map((g) => (g.id === gid ? { ...g, items: g.items.filter((it) => it.id !== itemId) } : g)),
    );
  }
  if (dockSelectedItem() === `${blockId}/${itemId}`) dockSelectedItem.set(null);
  schedulePersistSession();
  pushToast("Removed from Quick Access", undefined, "info");
}

/** Drag-reorder an item inside its group; the group switches to manual order. */
export function reorderDockItem(blockId: string, itemId: string, slot: number) {
  const apply = <T extends { id: string; label: string }>(g: {
    items: T[];
    sort?: DockItemSort;
  }) => {
    const displayed = sortDockItems(g.items, g.sort);
    const next = moveDockItem(displayed, itemId, slot);
    return { items: next, sort: "manual" as const };
  };
  if (blockId.startsWith("file:")) {
    const gid = blockId.slice(5);
    pinnedFileGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, ...apply(g) } : g)));
  } else {
    const gid = blockId.slice(5);
    appGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, ...apply(g) } : g)));
  }
  schedulePersistSession();
}

/** Back to alphabetical ascending order. */
export function sortDockGroupAlphabetically(blockId: string) {
  const gid = blockId.slice(5);
  if (blockId.startsWith("file:")) {
    pinnedFileGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, sort: "alpha" as const } : g)));
  } else {
    appGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, sort: "alpha" as const } : g)));
  }
  schedulePersistSession();
}

export function renameDockGroup(blockId: string, label: string): boolean {
  const clean = label.trim();
  if (!clean) return false;
  const gid = blockId.slice(5);
  if (blockId.startsWith("file:")) {
    pinnedFileGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, label: clean } : g)));
  } else {
    appGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, label: clean } : g)));
  }
  schedulePersistSession();
  pushToast("Renamed group", clean, "ok");
  return true;
}

/** Delete a free group (its shortcuts only — files on disk are untouched). */
export function deleteDockGroup(blockId: string) {
  const gid = blockId.slice(5);
  let label = "";
  if (blockId.startsWith("file:")) {
    label = pinnedFileGroups().find((g) => g.id === gid)?.label ?? "";
    pinnedFileGroups.update((groups) => groups.filter((g) => g.id !== gid));
  } else if (blockId.startsWith("apps:")) {
    label = appGroups().find((g) => g.id === gid)?.label ?? "";
    appGroups.update((groups) => groups.filter((g) => g.id !== gid));
  } else {
    return;
  }
  leftDockOrder.update((prev) => prev.filter((id) => id !== blockId));
  collapsedDockSections.update((prev) => {
    const next = { ...prev };
    delete next[blockId];
    return next;
  });
  schedulePersistSession();
  schedulePersistSettings();
  pushToast("Deleted group", label, "info");
}

export function setDockGroupIcon(blockId: string, icon: IconName | undefined) {
  const gid = blockId.slice(5);
  if (blockId.startsWith("file:")) {
    pinnedFileGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, icon } : g)));
  } else {
    appGroups.update((groups) => groups.map((g) => (g.id === gid ? { ...g, icon } : g)));
  }
  schedulePersistSession();
}

/** Single-click selection inside Quick Access free groups: `<blockId>/<itemId>`. */
export const dockSelectedItem = signal<string | null>(null);

// --- Built-in LOCATIONS: hide / restore only (never deletable) ---------------

export const hiddenSystemPlaces = signal<string[]>([]);

export function hideSystemPlace(id: string) {
  if (hiddenSystemPlaces().includes(id)) return;
  hiddenSystemPlaces.update((prev) => [...prev, id]);
  schedulePersistSettings();
}

export function restoreSystemPlaces() {
  hiddenSystemPlaces.set([]);
  schedulePersistSettings();
}

export function visibleSystemPlaces(): PlaceItem[] {
  const hidden = new Set(hiddenSystemPlaces());
  return systemPlaces().filter((p) => !hidden.has(p.id));
}

// --- Removable drives block (roadmap v0.2.02 item 4) --------------------------

export function fixedDrives(): DriveItem[] {
  return drives().filter((d) => !isRemovableDrive(d));
}

export function removableDrives(): DriveItem[] {
  return drives().filter((d) => isRemovableDrive(d));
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

export function removeVfsLocation(id: string) {
  vfsLocations.update((prev) => prev.filter((x) => x.id !== id));
  const existed = remoteBookmarks().some((b) => b.id === id);
  if (existed) {
    remoteBookmarks.update((prev) => prev.filter((b) => b.id !== id));
    if (backendLive()) {
      backend.saveStorage("remote-bookmarks", remoteBookmarks()).catch(() => {});
    }
  }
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
    return ensureMockFixtures().then((m) => {
      if (!dirs()[fallbackUrl]) {
        dirs.update((d) => ({ ...d, [fallbackUrl]: m.mockRemoteListing(fallbackUrl) }));
      }
      navigatePane(paneId, fallbackUrl);
      addLog(`[remote] mock connect ${scheme}://${params.host}`);
      return fallbackUrl;
    });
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

export const peerHostStatus = signal<PeerHostStatusDto | null>(null);
export const peerPairedHosts = signal<PeerPairedHostDto[]>([]);
export function owlPeerStatusLabel(status: PeerPairedHostDto["status"]): string {
  return status === "direct"
    ? "DIRECT"
    : status === "holepunch"
      ? "P2P NAT"
      : status === "relay"
        ? "E2EE RELAY"
        : "OFFLINE";
}
export function owlPeerStatusTone(status: PeerPairedHostDto["status"]): {
  bg: string;
  border: string;
  fg: string;
} {
  const tk = tokens();
  if (status === "direct") {
    return { bg: "rgba(34,197,94,0.14)", border: "rgba(34,197,94,0.45)", fg: "#16a34a" };
  }
  if (status === "holepunch") {
    return { bg: "rgba(14,165,233,0.14)", border: "rgba(14,165,233,0.45)", fg: "#0284c7" };
  }
  if (status === "relay") {
    return { bg: "rgba(139,92,246,0.14)", border: "rgba(139,92,246,0.45)", fg: "#7c3aed" };
  }
  return { bg: tk.surface, border: tk.border, fg: tk.muted };
}

// --- Selection & Navigation ---

export function moveSelectionBy(delta: -1 | 1) {
  const id = activePaneId();
  const pane = getPaneState(id);
  if (pane.viewMode === "tree") {
    const rows = treeRowsForPane(pane);
    if (rows.length === 0) return;
    const tPath = treeSelectedPath()[pane.id];
    const selSet = tPath ? null : getPaneSelectionMeta(pane).set;
    const normT = tPath ? normalizeSizeKey(tPath) : "";
    const idx = tPath
      ? rows.findIndex((r) => normalizeSizeKey(r.fullPath) === normT)
      : rows.findIndex((r) => r.depth === 0 && selSet!.has(r.entry.name));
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
    const selSet = tPath ? null : getPaneSelectionMeta(pane).set;
    const normT = tPath ? normalizeSizeKey(tPath) : "";
    const cur = tPath
      ? rows.find((r) => normalizeSizeKey(r.fullPath) === normT)
      : rows.find((r) => r.depth === 0 && selSet!.has(r.entry.name));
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

/** Per-pane navigation sequence: a slower, older validation never wins. */
const navSeq = new Map<string, number>();

/**
 * Resolve a typed path against the mock tree: exact key first, then a
 * case-insensitive match that also ignores a trailing separator. `null` when
 * the directory does not exist (roadmap v0.2.02 item 9).
 */
export function resolveMockDirPath(
  tree: Record<string, unknown>,
  raw: string,
): string | null {
  const path = raw.trim();
  if (!path) return null;
  if (path.startsWith("search://")) return path;
  if (tree[path]) return path;
  const norm = (p: string) => {
    const lower = p.replace(/\//g, "\\").toLowerCase();
    return /^[a-z]:\\$/.test(lower) ? lower : lower.replace(/\\+$/, "");
  };
  const want = norm(path);
  const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(path);
  for (const key of Object.keys(tree)) {
    if (key === path) return key;
    if (isUrl ? key.replace(/\/+$/, "") === path.replace(/\/+$/, "") : norm(key) === want) {
      return key;
    }
  }
  return null;
}

function commitPaneNavigation(paneId: string, target: string, pushHistory: boolean) {
  batch(() => {
    activePaneId.set(paneId);
    updatePane(paneId, (p) => {
      const nextHist = pushHistory
        ? [...p.history.slice(0, p.historyIndex + 1), target]
        : p.history;
      const nextIdx = pushHistory ? nextHist.length - 1 : p.historyIndex;
      const changedDir = p.path !== target;
      const first = dirs()[target]?.[0]?.name;
      return {
        ...p,
        path: target,
        history: nextHist,
        historyIndex: nextIdx,
        ...(changedDir || !backendLive()
          ? { selectedNames: first ? [first] : [], anchorName: first ?? null }
          : {}),
        editingAddress: false,
        addressError: null,
      };
    });
    syncActiveWorkspaceTab();
  });
}

/** Reject a navigation: the pane stays where it was; the pathbar says why. */
function rejectPaneNavigation(paneId: string, path: string, reason: string) {
  updatePane(paneId, (p) => ({ ...p, addressError: reason }));
  pushToast(t("Location not found"), `${path} — ${reason}`, "danger");
  addLog(`[nav] ${paneId} rejected ${path}: ${reason}`);
}

export function clearAddressError(paneId: string) {
  if (getPaneState(paneId).addressError) {
    updatePane(paneId, (p) => ({ ...p, addressError: null }));
  }
}

/**
 * Navigate a pane. The target is validated against its provider *before* the
 * pane commits to it: a nonexistent or inaccessible location leaves the pane
 * on its previous directory and surfaces the reason (roadmap v0.2.02 item 9).
 */
export const pendingScrollReveal = signal<{
  paneId: string;
  dirPath: string;
  name: string;
  seq: number;
} | null>(null);
let scrollRevealSeq = 0;

/**
 * Navigate a pane to `dirPath` (if needed), then select `name` and scroll it
 * into view once the directory listing has settled.
 */
export async function revealEntryInPane(
  paneId: string,
  dirPath: string,
  name: string,
): Promise<boolean> {
  const targetDir = dirPath.trim();
  const targetName = name.trim();
  if (!targetDir) return false;
  const cur = getPaneState(paneId);
  const alreadyHere =
    cur.path.replace(/[\\/]+$/, "").toLowerCase() ===
    targetDir.replace(/[\\/]+$/, "").toLowerCase();
  const ok = alreadyHere ? true : await navigatePane(paneId, targetDir);
  if (!ok) return false;
  if (targetName) {
    selectEntry(paneId, targetName);
    scrollRevealSeq += 1;
    pendingScrollReveal.set({
      paneId,
      dirPath: getPaneState(paneId).path || targetDir,
      name: targetName,
      seq: scrollRevealSeq,
    });
  }
  return true;
}

export function navigatePane(
  paneId: string,
  rawPath: string,
  pushHistory = true,
): Promise<boolean> {
  const path = rawPath.trim();
  if (!path) return Promise.resolve(false);
  const startTabId = activeWorkspaceTabId();
  const startTabEpoch = workspaceTabEpoch;
  const seq = (navSeq.get(paneId) ?? 0) + 1;
  navSeq.set(paneId, seq);

  if (backendLive() && !path.startsWith("search://")) {
    activePaneId.set(paneId);
    addLog(`[nav] ${paneId} -> ${path}`);
    let failure = "";
    const loadPromise = loadDirectoryFromBackend(path, paneId, undefined, {
      quiet: true,
      onError: (msg) => (failure = msg),
    });
    const loadSeq = paneLoadSeq.get(paneId) ?? 0;
    return loadPromise.then((ok) => {
      if (
        activeWorkspaceTabId() !== startTabId ||
        workspaceTabEpoch !== startTabEpoch ||
        navSeq.get(paneId) !== seq ||
        paneLoadSeq.get(paneId) !== loadSeq
      ) {
        return false;
      }
      if (!ok) {
        rejectPaneNavigation(paneId, path, failure || t("Cannot open location"));
        return false;
      }
      // loadDirectoryFromBackend already moved the pane to the resolved path.
      commitPaneNavigation(paneId, getPaneState(paneId).path || path, pushHistory);
      return true;
    });
  }

  const target = resolveMockDirPath(dirs(), path);
  if (!target) {
    rejectPaneNavigation(paneId, path, t("The folder does not exist"));
    return Promise.resolve(false);
  }
  commitPaneNavigation(paneId, target, pushHistory);
  addLog(`[nav] ${paneId} -> ${target}`);
  return Promise.resolve(true);
}

export function goBack(paneId: string) {
  const pane = getPaneState(paneId);
  if (pane.historyIndex <= 0) return;
  const nextIdx = pane.historyIndex - 1;
  const target = pane.history[nextIdx];
  navSeq.set(paneId, (navSeq.get(paneId) ?? 0) + 1);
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
  navSeq.set(paneId, (navSeq.get(paneId) ?? 0) + 1);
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

export function runEntryAsAdmin(
  paneId: string,
  entry: FsEntry,
  parentPathOverride?: string,
) {
  const base = parentPathOverride ?? currentPath(getPaneState(paneId));
  const full = entryFullPath(base, entry);
  if (backendLive() && detectProvider(base) === "local") {
    backend
      .shellRunAdmin(full)
      .then(() => addLog(`[shell] runas ${full}`))
      .catch((err) => pushToast("Run as Administrator failed", err.message, "danger"));
  } else {
    pushToast("Run as Administrator", full, "info");
  }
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
      const ver = appDisplayVersion();
      const mockInfo: UpdateCheckDto = {
        currentVersion: ver,
        latestVersion: ver,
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
        const msg = `OwlCommander ${ver} is up to date.`;
        updateStatusMessage.set(msg);
        pushToast("Update Check", msg, "ok");
      }
      return mockInfo;
    }

    const prev = updateInfo();
    const res = await backend.checkUpdate();
    updateInfo.set(res);
    if (res.updateAvailable) {
      const msg = `Update v${res.latestVersion} ready (${res.installMode})`;
      updateStatusMessage.set(msg);
      if (interactive || shouldAnnounceUpdate(prev, res)) {
        addLog(`[update] ${msg} -> ${res.assetUrl}`);
        pushToast(
          "Update available",
          `v${res.latestVersion} (${res.installMode})`,
          "ok",
          "titlebar",
        );
      }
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

/** A silent check toasts only for a version it has not announced yet. */
export function shouldAnnounceUpdate(
  prev: UpdateCheckDto | null,
  next: UpdateCheckDto,
): boolean {
  if (!next.updateAvailable) return false;
  return !prev?.updateAvailable || prev.latestVersion !== next.latestVersion;
}

let updateRecheckTimer: ReturnType<typeof setInterval> | undefined;

/**
 * Re-runs the silent update check every `UPDATE_RECHECK_MS` while the live
 * bridge is up, so the title-bar owl turns green without a restart.
 * Idempotent; skipped while an install is running.
 */
export function startUpdateRecheckLoop(intervalMs = UPDATE_RECHECK_MS) {
  if (updateRecheckTimer !== undefined) return;
  updateRecheckTimer = setInterval(() => {
    if (!backendLive() || updateInstalling()) return;
    checkForUpdates(false).catch(() => {});
  }, intervalMs);
}

export function stopUpdateRecheckLoop() {
  if (updateRecheckTimer === undefined) return;
  clearInterval(updateRecheckTimer);
  updateRecheckTimer = undefined;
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
      stopUpdateRecheckLoop();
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
  const isBackground = !entry;
  if (backendLive() && detectProvider(base) === "local") {
    const invoke = () => {
      backend
        .shellContextMenu(full, isBackground)
        .then(() => addLog(`[shell] context menu (${isBackground ? "bg" : "item"}) ${full}`))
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
  const selSet = getPaneSelectionMeta(pane).set;
  const items = sortedEntries(pane).filter((e) => selSet.has(e.name));
  if (items.length === 0) return;
  clipboard.set({ mode, items, sourceDir: base });
  if (backendLive()) {
    if (detectProvider(base) === "local") {
      const paths = items.map((e) => entryFullPath(base, e));
      ownClipboardSequence = null;
      backend
        .setClipboardFiles(paths, mode === "cut" ? "move" : "copy")
        .then((r) => {
          ownClipboardSequence = typeof r?.sequence === "number" ? r.sequence : null;
        })
        .catch(() => {});
    } else {
      // Not mirrored to the system clipboard: remember its sequence now, so a
      // later external copy still takes over (ADR 0076 §5).
      backend
        .clipboardInfo()
        .then((i) => {
          ownClipboardSequence = i.sequence;
        })
        .catch(() => {
          ownClipboardSequence = null;
        });
    }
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

export function oppositePaneIdOf(sourceId = activePaneId()): string | null {
  const ids = allPaneIds();
  if (paneMode() === "single" || ids.length < 2) return null;
  const idx = ids.indexOf(sourceId);
  return ids[(idx + 1) % ids.length] ?? null;
}

export function transferSelectionToOppositePane(mode: "copy" | "move") {
  const srcId = activePaneId();
  const dstId = oppositePaneIdOf(srcId);
  if (!dstId) {
    copyOrCutSelection(mode === "move" ? "cut" : "copy");
    return;
  }
  const srcPane = getPaneState(srcId);
  const srcBase = currentPath(srcPane);
  const dstDir = currentPath(getPaneState(dstId));
  const selSet = getPaneSelectionMeta(srcPane).set;
  const items = sortedEntries(srcPane).filter((e) => selSet.has(e.name));
  if (items.length === 0) return;
  if (backendLive()) {
    if (detectProvider(dstDir) === "archive" || detectProvider(dstDir) === "trash") {
      pushToast("Destination is read-only", dstDir, "warn");
      return;
    }
    const sources = items.map((it) => entryFullPath(srcBase, it));
    const isMove = mode === "move";
    backend
      .checkConflicts(sources, dstDir)
      .then((conflicts) => {
        if (conflicts.length > 0) {
          activeDialog.set({ kind: "conflict", isMove, sources, destDir: dstDir, conflicts });
        } else {
          executeCopyOrMove(isMove, sources, dstDir, "rename");
        }
      })
      .catch((err) => {
        pushToast("Transfer preflight failed", err.message, "danger");
      });
    return;
  }
  copyOrCutSelection(mode === "move" ? "cut" : "copy");
  activePaneId.set(dstId);
  pasteToActivePane();
  activePaneId.set(srcId);
}

export function swapActivePanes() {
  const ids = allPaneIds();
  if (paneMode() === "single" || ids.length < 2) return;
  const aId = ids[0];
  const bId = ids[1];
  const aPath = currentPath(getPaneState(aId));
  const bPath = currentPath(getPaneState(bId));
  if (aPath === bPath) return;
  batch(() => {
    navigatePane(aId, bPath);
    navigatePane(bId, aPath);
  });
  addLog(`[layout] swapped panes ${aId} <-> ${bId}`);
}

export function toggleMarkAndAdvance() {
  const id = activePaneId();
  const pane = getPaneState(id);
  const list = sortedEntries(pane);
  if (list.length === 0) return;
  const curName = pane.anchorName ?? pane.selectedNames[pane.selectedNames.length - 1] ?? list[0].name;
  const idx = Math.max(0, list.findIndex((e) => e.name === curName));
  const nextIdx = Math.min(list.length - 1, idx + 1);
  const nextName = list[nextIdx].name;
  updatePane(id, (p) => {
    const exists = p.selectedNames.includes(curName);
    const nextSel = exists
      ? p.selectedNames.length > 1
        ? p.selectedNames.filter((n) => n !== curName)
        : [nextName]
      : [...p.selectedNames, curName];
    return {
      ...p,
      selectedNames: nextSel,
      anchorName: nextName,
    };
  });
}

export function openActiveFileInEditor() {
  const entry = activeSelectedEntry();
  if (!entry || entry.kind !== "file") {
    pushToast("Select a file to edit", undefined, "info");
    return;
  }
  activeDialog.set({ kind: "fileEditor", editable: true });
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

    const inApp = clip && clip.items.length > 0 && clip.sourceDir ? clip : null;
    const pasteInApp = () => {
      if (!inApp) return;
      runWithSources(
        inApp.mode === "cut",
        inApp.items.map((it) => entryFullPath(inApp.sourceDir!, it)),
      );
    };
    // ADR 0076 §5: the system clipboard wins when it is newer than our own
    // Copy/Cut (sequence ownership); an external Cut pastes as a move; virtual
    // files (a zip opened in Explorer) are staged by the bridge, then copied.
    backend
      .clipboardInfo()
      .then((info) => {
        const source = chooseClipboardSource({
          inAppCount: inApp ? inApp.items.length : 0,
          ownSequence: ownClipboardSequence,
          info,
        });
        if (source === "inApp") return pasteInApp();
        if (source === "empty") {
          pushToast("Clipboard is empty", "Copy or cut files first", "warn");
          return;
        }
        if (inApp) clipboard.set(null); // stale in-app staging gives way
        if (source === "system") {
          runWithSources(info.effect === "move", info.paths);
          return;
        }
        backend
          .materializeVirtualClipboard()
          .then((rep) => {
            if (rep.skipped.length > 0) {
              pushToast(
                tf("Skipped {n} unsafe name(s)", { n: rep.skipped.length }),
                rep.skipped.slice(0, 3).join(", "),
                "warn",
              );
            }
            runWithSources(false, rep.paths);
          })
          .catch((err) => pushToast("Paste failed", err.message, "danger"));
      })
      .catch(() => {
        // Older bridge without clipboard.info: previous behaviour.
        if (inApp) return pasteInApp();
        backend
          .getClipboardFiles()
          .then((res) => runWithSources(false, res.paths))
          .catch(() =>
            pushToast("Clipboard is empty", "Copy or cut files first", "warn"),
          );
      });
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
  const selSet = getPaneSelectionMeta(pane).set;
  const selected = sortedEntries(pane).filter((e) => selSet.has(e.name));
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

export function nextUniqueFolderName(
  existingNames: readonly string[],
  baseName: string = t("New folder"),
): string {
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  if (!taken.has(baseName.toLowerCase())) return baseName;
  let i = 2;
  while (true) {
    const candidate =
      baseName === t("New folder")
        ? tf("New folder ({i})", { i })
        : `${baseName} (${i})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
    i++;
  }
}

export const DEFAULT_NEW_TEMPLATES: NewTemplateDto[] = [
  {
    id: "docx",
    ext: ".docx",
    label: "Microsoft Word Document",
    defaultName: "New Microsoft Word Document.docx",
    source: "ooxml-fallback",
    category: "office",
  },
  {
    id: "xlsx",
    ext: ".xlsx",
    label: "Microsoft Excel Worksheet",
    defaultName: "New Microsoft Excel Worksheet.xlsx",
    source: "ooxml-fallback",
    category: "office",
  },
  {
    id: "pptx",
    ext: ".pptx",
    label: "Microsoft PowerPoint Presentation",
    defaultName: "New Microsoft PowerPoint Presentation.pptx",
    source: "ooxml-fallback",
    category: "office",
  },
  {
    id: "txt",
    ext: ".txt",
    label: "Text Document",
    defaultName: "New Text Document.txt",
    source: "builtin",
    category: "document",
  },
  {
    id: "md",
    ext: ".md",
    label: "Markdown Document",
    defaultName: "New Markdown Document.md",
    source: "builtin",
    category: "document",
  },
  {
    id: "rtf",
    ext: ".rtf",
    label: "Rich Text Document",
    defaultName: "New Rich Text Document.rtf",
    source: "builtin",
    category: "document",
  },
  {
    id: "zip",
    ext: ".zip",
    label: "Compressed (zipped) Folder",
    defaultName: "New Compressed (zipped) Folder.zip",
    source: "builtin",
    category: "archive",
  },
];

export const newTemplates = signal<NewTemplateDto[]>(DEFAULT_NEW_TEMPLATES);
let newTemplatesLoadedFromBridge = false;

export async function refreshNewTemplates(force = false): Promise<NewTemplateDto[]> {
  if (!backendLive()) return newTemplates();
  if (newTemplatesLoadedFromBridge && !force) return newTemplates();
  try {
    const list = await backend.shellNewTemplates();
    if (Array.isArray(list) && list.length > 0) {
      newTemplates.set(list);
      newTemplatesLoadedFromBridge = true;
    }
  } catch {}
  return newTemplates();
}

function nextUniqueTemplateName(existingNames: string[], defaultName: string, ext: string): string {
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  if (!taken.has(defaultName.toLowerCase())) return defaultName;
  const stem = defaultName.toLowerCase().endsWith(ext.toLowerCase())
    ? defaultName.slice(0, defaultName.length - ext.length)
    : defaultName;
  let i = 2;
  while (true) {
    const candidate = `${stem} (${i})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
    i++;
  }
}

export function createFileFromTemplate(
  paneId: string = activePaneId(),
  template: Pick<NewTemplateDto, "ext" | "label" | "defaultName">,
) {
  const pane = getPaneState(paneId);
  const path = currentPath(pane);
  const prov = detectProvider(path);
  if (prov === "archive" || prov === "trash" || prov === "search" || prov === "sftp") {
    pushToast(t("Destination is read-only"), path, "warn");
    return;
  }

  if (backendLive()) {
    backend
      .createFromTemplate(path, template.ext)
      .then(async (res) => {
        realCanUndo.set(res.canUndo);
        realCanRedo.set(res.canRedo);
        await loadDirectoryFromBackend(path, paneId).catch(() => {});
        addLog(`[ops] create template (${res.source}) ${res.name}`);
        selectEntry(paneId, res.name);
        startInlineRename(paneId, res.name, path);
      })
      .catch((err) => pushToast("Create failed", err.message, "danger"));
    return;
  }

  pushUndoSnapshot();
  const existing = (dirs()[path] ?? []).map((e) => e.name);
  const name = nextUniqueTemplateName(existing, template.defaultName, template.ext);
  const extKey = template.ext.replace(/^\./, "").toLowerCase();
  const extCat: FsEntry["extCategory"] =
    extKey === "docx" || extKey === "rtf"
      ? "doc"
      : extKey === "xlsx"
        ? "sheet"
        : extKey === "pptx"
          ? "slide"
          : extKey === "zip"
            ? "archive"
            : "text";
  const entry: FsEntry = {
    id: `new-tpl-${Date.now()}`,
    name,
    kind: "file",
    sizeBytes: extKey === "docx" || extKey === "xlsx" || extKey === "pptx" ? 2048 : 0,
    sizeLabel: extKey === "docx" || extKey === "xlsx" || extKey === "pptx" ? "2.0 KB" : "0 B",
    modified: "Just now",
    modifiedOrder: 120,
    ext: extKey,
    type: template.label,
    extCategory: extCat,
    tag: extKey.toUpperCase(),
    permissions: "-rw-r--r--",
  };
  dirs.update((prev) => ({
    ...prev,
    [path]: [entry, ...(prev[path] ?? [])],
  }));
  updatePane(paneId, (p) => ({ ...p, selectedNames: [name] }));
  startInlineRename(paneId, name, path);
  addLog(`[ops] create template (mock) ${name}`);
}

export function createFolderInline(paneId: string = activePaneId()) {
  const pane = getPaneState(paneId);
  const path = currentPath(pane);
  const prov = detectProvider(path);
  if (prov === "archive" || prov === "trash" || prov === "search") {
    pushToast(t("Destination is read-only"), path, "warn");
    return;
  }
  const existing = (dirs()[path] ?? []).map((e) => e.name);
  const clean = nextUniqueFolderName(existing);

  if (backendLive()) {
    // The bridge never reports a folder that already existed (one hidden from
    // the listing, or made meanwhile) as created; then the listing is
    // refreshed and the next free name is tried once.
    const attempt = (name: string, retry: boolean) => {
      backend
        .createItems(path, [name], true)
        .then(async (res) => {
          realCanUndo.set(res.canUndo);
          realCanRedo.set(res.canRedo);
          await loadDirectoryFromBackend(path, paneId).catch(() => {});
          const made = res.created[0];
          if (!made) {
            if (retry) {
              attempt(nextUniqueFolderName([...(dirs()[path] ?? []).map((e) => e.name), name]), false);
            } else {
              pushToast("Create failed", tf("{name} already exists", { name }), "warn");
            }
            return;
          }
          addLog(`[ops] create dir ${made}`);
          selectEntry(paneId, made);
          startInlineRename(paneId, made, path);
        })
        .catch((err) => pushToast("Create failed", err.message, "danger"));
    };
    attempt(clean, true);
    return;
  }

  pushUndoSnapshot();
  const entry: FsEntry = {
    id: `new-${Date.now()}`,
    name: clean,
    kind: "folder",
    sizeBytes: 0,
    sizeLabel: "—",
    modified: "Just now",
    modifiedOrder: 120,
    type: "Folder",
    extCategory: "folder",
    tag: "DIR",
    permissions: "drwxr-xr-x",
  };
  dirs.update((prev) => ({
    ...prev,
    [path]: [entry, ...(prev[path] ?? [])],
  }));
  updatePane(paneId, (p) => ({ ...p, selectedNames: [clean] }));
  startInlineRename(paneId, clean, path);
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
    const selSet = getPaneSelectionMeta(pane).set;
    const selected = sortedEntries(pane).filter((e) => selSet.has(e.name));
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
    updatePanesMap((m) => {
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

// --- File drag-drop, external drops, clipboard ownership (ADR 0076) -------

/** Clipboard sequence our own Copy/Cut left on the system clipboard; `null` when unknown. */
let ownClipboardSequence: number | null = null;

/** An in-app file drag in flight (rows of one pane → a pane or a folder row). */
export type FileDragState = {
  sourcePaneId: string;
  sourceDir: string;
  names: string[];
  /** Pointer in window coordinates. */
  x: number;
  y: number;
  modifiers: { control: boolean; shift: boolean };
  /** Drop target under the pointer: a pane's folder, or one of its folder rows. */
  target: { paneId: string; dir: string; folderName?: string } | null;
  effect: "copy" | "move";
  /** The pointer left the window: Windows owns the drag now (`dnd.dragOut`). */
  outbound: boolean;
};

export const fileDrag = signal<FileDragState | null>(null);

/** A folder a pane shows (or one of its folder rows) as a drop destination. */
export function dropDestination(paneId: string, folderName?: string): string {
  const dir = currentPath(getPaneState(paneId));
  if (!folderName) return dir;
  const entry = (dirs()[dir] ?? []).find((e) => e.name === folderName);
  return entry ? entryFullPath(dir, entry) : joinPath(dir, folderName);
}

/** Effect an in-app drag would have onto `destDir` (Shift/Ctrl, then the setting). */
export function fileDragEffect(
  sourceDir: string,
  destDir: string,
  modifiers: { control: boolean; shift: boolean },
  intoFolder = false,
): "copy" | "move" {
  return resolveDropEffect({ sourceDir, destDir, modifiers, mode: crossPaneDragMode(), intoFolder });
}

/**
 * Copy or move `sources` into `destDir` as one transfer intent: the bridge's
 * conflict preflight, then `fs.copy` / `fs.move` through the dispatcher
 * (live), or the mock tree. Refused drops (onto itself, into its own subtree,
 * a move into the same folder) build no intent. Returns whether it started.
 */
export function transferIntoDir(isMove: boolean, sources: string[], destDir: string): boolean {
  const refusal = dropRefusal(sources, destDir, isMove);
  if (refusal) {
    if (refusal !== "Items are already in this folder") pushToast(t(refusal), destDir, "warn");
    return false;
  }
  const prov = detectProvider(destDir);
  if (prov === "archive" || prov === "trash" || prov === "search") {
    pushToast("Destination is read-only", destDir, "warn");
    return false;
  }
  if (backendLive()) {
    backend
      .checkConflicts(sources, destDir)
      .then((conflicts) => {
        if (conflicts.length > 0) {
          activeDialog.set({ kind: "conflict", isMove, sources, destDir, conflicts });
        } else {
          executeCopyOrMove(isMove, sources, destDir, "rename");
        }
      })
      .catch((err) => pushToast(isMove ? "Move failed" : "Copy failed", err.message, "danger"));
    return true;
  }
  return mockTransfer(isMove, sources, destDir);
}

/** Mock-mode stand-in for the dispatcher: copies/moves entries (and folder subtrees) in `dirs`. */
function mockTransfer(isMove: boolean, sources: string[], destDir: string): boolean {
  pushUndoSnapshot();
  let count = 0;
  dirs.update((prev) => {
    const next: Record<string, FsEntry[]> = { ...prev };
    const target = [...(next[destDir] ?? [])];
    const taken = new Set(target.map((e) => e.name.toLowerCase()));
    sources.forEach((src, idx) => {
      const parent = upPath(src, true) ?? "";
      const leaf = leafName(src);
      const found = (next[parent] ?? []).find((e) => e.name === leaf);
      const entry: FsEntry =
        found ??
        ({
          id: `drop-${Date.now()}-${idx}`,
          name: leaf,
          kind: /\.[A-Za-z0-9]{1,8}$/.test(leaf) ? "file" : "folder",
          sizeBytes: 0,
          sizeLabel: "—",
          modified: "Just now",
          modifiedOrder: 120,
          type: "File",
          extCategory: "doc",
          tag: (leaf.split(".").pop() ?? "").toUpperCase().slice(0, 4) || "FILE",
        } as FsEntry);
      let name = entry.name;
      if (taken.has(name.toLowerCase())) {
        const ext = /\.[^.]+$/.exec(name)?.[0] ?? "";
        const stem = ext ? name.slice(0, -ext.length) : name;
        let n = 2;
        while (taken.has(`${stem} (${n})${ext}`.toLowerCase())) n++;
        name = `${stem} (${n})${ext}`;
      }
      taken.add(name.toLowerCase());
      target.unshift({
        ...entry,
        id: `${entry.id}-xfer-${Date.now()}-${idx}`,
        name,
        modified: "Just now",
        modifiedOrder: 120,
      });
      // Folder subtrees travel with their folder.
      if (entry.kind === "folder") {
        const oldRoot = src.replace(/[\\/]+$/, "");
        const newRoot = joinPath(destDir, name);
        for (const key of Object.keys(prev)) {
          const lower = key.toLowerCase();
          const o = oldRoot.toLowerCase();
          if (lower === o || lower.startsWith(`${o}\\`) || lower.startsWith(`${o}/`)) {
            next[newRoot + key.slice(oldRoot.length)] = prev[key];
            if (isMove) delete next[key];
          }
        }
      }
      if (isMove && found) {
        next[parent] = (next[parent] ?? []).filter((e) => e.name !== leaf);
      }
      count++;
    });
    next[destDir] = target;
    return next;
  });
  if (isMove) clipboard.set(null);
  pushToast(
    `${isMove ? "Moved" : "Copied"} ${count} item(s)`,
    `Into ${leafName(destDir)}`,
    "ok",
  );
  addLog(`[ops] ${isMove ? "move" : "copy"} (${count}) -> ${destDir} [mock drag]`);
  return true;
}

/** Finish an in-app drag: drop onto its target, or nothing when it has none / went outbound. */
export function finishFileDrag(commit: boolean) {
  const d = fileDrag();
  fileDrag.set(null);
  if (!commit || !d || d.outbound || !d.target) return;
  const destDir = dropDestination(d.target.paneId, d.target.folderName);
  const entries = dirs()[d.sourceDir] ?? [];
  const sources = d.names
    .map((n) => entries.find((e) => e.name === n))
    .filter((e): e is FsEntry => Boolean(e))
    .map((e) => entryFullPath(d.sourceDir, e));
  if (sources.length === 0) return;
  const isMove =
    fileDragEffect(d.sourceDir, destDir, d.modifiers, Boolean(d.target.folderName)) === "move";
  if (transferIntoDir(isMove, sources, destDir)) activePaneId.set(d.target.paneId);
}

/**
 * The drag left the window: hand it to Windows (`DoDragDrop` on the bridge's
 * OLE STA broker, COPY|LINK only, so no target can move our files away).
 * Local sources only; the drag ends when Windows' does.
 */
export function startOutboundDrag() {
  const d = fileDrag();
  if (!d || d.outbound) return;
  fileDrag.set({ ...d, outbound: true, target: null });
  if (!backendLive()) return;
  if (detectProvider(d.sourceDir) !== "local") {
    pushToast("Drag out needs local files", "Extract or download them first", "info");
    return;
  }
  const entries = dirs()[d.sourceDir] ?? [];
  const paths = d.names
    .map((n) => entries.find((e) => e.name === n))
    .filter((e): e is FsEntry => Boolean(e))
    .map((e) => entryFullPath(d.sourceDir, e));
  backend
    .dragOut(paths)
    .then((res) => {
      addLog(`[dnd] drag out (${paths.length}) -> ${res.effect}${res.started ? "" : " (not started)"}`);
    })
    .catch((err) => pushToast("Drag out failed", err.message, "danger"))
    .finally(() => {
      if (fileDrag()?.outbound) fileDrag.set(null);
    });
}

/**
 * Files dropped from another app (NSH `onFileDrop` `file:` URLs) onto a pane
 * or one of its folder rows: always a copy, through the same transfer intent
 * as paste (ADR 0076 §3).
 */
export function dropExternalFiles(paneId: string, uris: readonly string[], folderName?: string): boolean {
  const paths = uris.map((u) => fileUrlToPath(u)).filter((p): p is string => Boolean(p));
  if (paths.length === 0) {
    pushToast("Nothing to drop", "Only local files and folders can be dropped here", "warn");
    return false;
  }
  const destDir = dropDestination(paneId, folderName);
  activePaneId.set(paneId);
  return transferIntoDir(false, paths, destDir);
}
