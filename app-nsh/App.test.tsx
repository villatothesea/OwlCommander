import { expect, open, test } from "nsh/test";
import { DOUBLE_CLICK_WAIT_MS } from "./src/inputSelection";
import {
  candidateBridgePaths,
  IN_PROCESS_BRIDGE_PATH,
  type NativeInProcessBridge,
  OwlBackendClient,
  type ProcessDto,
  resolveInProcessBridge,
} from "./src/backend";
import {
  isMarkdownFile,
  parseMarkdownBlocks,
  parseMarkdownInline,
} from "./src/components/MarkdownPreview";
import { DOCK_ROW_PAD_X, dockDropSlot } from "./src/components/LeftDock";
import {
  PALETTE_COMMAND_IDS,
  runPaletteCommand,
} from "./src/components/Overlays";
import {
  appDrawsCaptionButtons,
  FALLBACK_WINDOW_SIZE,
  initialWindowPlacement,
  MAIN_WINDOW_CHROME,
  systemCaptionButtonsWidth,
  tabPillFrame,
  TITLE_BAR_HEIGHT,
  WORKSPACE_TAB_SLIDE_MS,
} from "./src/components/TitleBar";
import {
  activeTipId,
  clearActiveTooltip,
  setActiveTooltip,
  TOOLTIP_DELAY_MS,
} from "./src/components/Tip";
import {
  buildRemoteUrl,
  defaultRemotePort,
  detectProvider,
  INITIAL_DIRS,
  isRemoteUrl,
  isTailcatAddress,
  joinPath,
  leafName,
  MOCK_TAILCAT,
  mockDiskScan,
  mockProcesses,
  mockSearchIndexStatus,
  pathSegments,
  remoteSchemeOf,
  upPath,
} from "./src/mockFs";
import {
  diskNodeBytes,
  diskTreeRows,
  filterSortProcesses,
  fmtBytes,
  layoutTreemap,
  PROC_COLS,
  procColBox,
} from "./src/components/SystemPanes";
import {
  aggregateProcessTree,
  buildProcessTree,
  processDescendants,
  processDir,
  processTreeRows,
  rankProcessColumns,
} from "./src/processTree";
import { OWL_FOOT, OWL_H, OWL_W } from "./src/owlCompanion";
import {
  DISK_HEAT_STOPS,
  driveTypeBadge,
  driveUsageInfo,
  diskHeat,
  diskHeatColor,
  diskTileColors,
  layoutTreemap as layoutTreemapFn,
  planTreemapTiles,
  TREEMAP_TILE_BUDGET,
  TREEMAP_ZOOM_MS,
  treemapZoomFrom,
} from "./src/components/SystemPanes";
import { HOME_PERCH_W } from "./src/components/StatusBar";
import {
  applyDiskScanRemovals,
  clampCornerRadius,
  CORNER_RADIUS_MAX,
  CORNER_RADIUS_MIN,
  cornerRadius as cornerRadiusSig,
  roundedCorners as roundedCornersSig,
  scaledRadius,
  diskScanFromIndex,
  diskScanTimingLine,
  elevationStatus as elevationStatusSig,
  shouldAutoElevate,
  shouldArmStartupGuard,
  activeDialog,
  graftDiskScanChildren,
  middleTruncatePath,
  searchProgressView,
} from "./src/state";
import {
  activePaneId,
  activePaneState,
  remoteBadge,
  activeWorkspaceTabId,
  addWorkspaceTab,
  APP_VERSION,
  appDisplayVersion,
  bridgeInfo,
  checkForUpdates,
  clickOwl,
  closeOtherWorkspaceTabs,
  clampTooltipDelayMs,
  closeWorkspaceTab,
  collapsedDockSections,
  colorMode,
  COMPACT_COL_PAD,
  compactColumnWidth,
  coolDownOwl,
  DEFAULT_COL_CREATED_W,
  DEFAULT_COL_MOD_W,
  DEFAULT_COL_SIZE_W,
  DEFAULT_COL_TYPE_W,
  DEFAULT_TOOLTIP_DELAY_MS,
  dockSectionColors,
  duplicateWorkspaceTab,
  entryRowKey,
  followSystemColor,
  getPaneState,
  hydrateLegacyPayload,
  MIN_COL_DATE_W,
  minColumnWidth,
  moveWorkspaceTab,
  owlBubble,
  owlFlight,
  owlHuffed,
  owlMode,
  owlMood,
  owlStreak,
  paneLayout,
  panesMap,
  pushToast,
  resolveShellIconUri,
  recordSearchHistory,
  removeSearchHistory,
  renameSelectionEnd,
  reorderWorkspaceTab,
  resetOwlStateForTest,
  roundedCorners,
  formatCount,
  formatLatencyMs,
  formatRate,
  rebuildSearchIndex,
  refreshSearchIndexStatus,
  searchIndexBadge,
  searchIndexStatus,
  beginStartup,
  CARD_SHADOW_DARK,
  CARD_SHADOW_LIGHT,
  cardSurfaceStyle,
  DOCK_CARD_INSET,
  STARTUP_READY_TIMEOUT_MS,
  startupReady,
  studioCardShadow,
  searchHistory,
  selectEntry,
  selectWorkspaceTab,
  setOwlCompanionEnabled,
  setPaneColumnWidth,
  planShellIconBatches,
  SHELL_ICON_BATCH_SIZE,
  shellIconBucket,
  shellIconKey,
  shellIconsCache,
  showBottomDock,
  showHidden,
  showOwlCompanion,
  showPaneGridLines,
  showPreview,
  showSidebar,
  sortedEntries,
  statusMsg,
  stepOwl,
  themeFamilyId,
  toasts,
  toggleDockSectionCollapsed,
  togglePinWorkspaceTab,
  tooltipDelayMs,
  shouldAnnounceUpdate,
  uiRadius,
  UPDATE_RECHECK_MS,
  updateInfo,
  updatePane,
  workspaceTabs,
  dockHandleGeometry,
  DOCK_VISIBLE_GAP,
} from "./src/state";
import {
  applySettingsObject,
  buildSettingsSnapshot,
  defaultDockOrder,
  dockTargetKind,
  ensureContextMenuCatalog,
  drives as dockDrives,
  isLaunchableEntryName,
  leftDockBlocks,
  leftDockOrder,
  moveDockBlock,
  reorderDockBlock,
  resolveDockOrder,
} from "./src/state";
import {
  badgePaletteForEntry,
  COLOR_PALETTES,
  CURATED_EXT_COLORS,
  FONT_SANS,
  paletteMatrix,
  parseColour,
  resolveTheme,
  tintShade,
  wantsDarkText,
} from "./src/theme";

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length < 6) return 0;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test("renders OwlCommander layout with the unified LeftDock (Places + file + app groups), Drives bottom bars, .. parent row, 2-tab Preview (no Parent/Disk), Owl mascot, and full 6-tab Settings", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  const texts = app.texts();
  expect(texts).toContain("OwlCommander");
  expect(texts).toContain("Preview");
  expect(texts).not.toContain("Details");
  expect(texts).toContain("Attributes");
  expect(texts).not.toContain("Parent");
  expect(texts).not.toContain("Disk");
  expect(texts).not.toContain("Disk Usage");
  expect(texts).toContain("..");
  expect(texts).toContain("AGENTS.md");
  expect(texts).toContain("items");
  expect(texts).toContain("Folder");
  expect(texts).toContain("24.9 MB");

  // Unified LeftDock (no Places | File | Apps tabs): Places sections and groups share one scroll,
  // Drives bottom bar (including USB removable badge, no fake MISSING apps)
  expect(texts).toContain("Quick Access");
  expect(texts).toContain("PINNED");
  expect(texts).toContain("PROJECT CONFIGS");
  expect(texts).toContain("UTILITIES");
  expect(texts).toContain("DRIVES");
  expect(texts).toContain("148/512 GB");
  expect(texts).toContain("43/512 GB");
  expect(texts).toContain("46/64 GB");
  expect(texts).not.toContain("364/512 GB");
  expect(texts).toContain("USB");

  await app.press("Recycle Bin");
  expect(app.texts()).toContain(
    "System Recycle Bin — Select items to restore or purge",
  );

  // File groups live in the same unified LeftDock scroll (ADR 0065: no tabs)
  expect(app.shows("id:left-dock-tab-strip")).toBe(false);
  const fileTabTexts = app.texts();
  expect(fileTabTexts).toContain("PROJECT CONFIGS");
  expect(fileTabTexts).toContain("KEY SOURCES");
  expect(fileTabTexts).toContain("New group");
  expect(fileTabTexts).not.toContain("FILE COLLECTIONS");

  // App groups too (real Windows apps only, no LAUNCH GROUPS label, no fabricated MISSING items)
  const appsTexts = app.texts();
  expect(appsTexts).toContain("Windows Terminal");
  expect(appsTexts).toContain("Notepad");
  expect(appsTexts).not.toContain("MISSING");
  expect(appsTexts).not.toContain("LAUNCH GROUPS");

  // Poke Owl Companion to trigger flight/perch bubble
  await app.press("Owl Companion");
  expect(app.texts().some((t) => t.includes("Owl"))).toBe(true);

  await app.press("Toggle Dark / Light Mode");
  await app.press("Toggle Dark / Light Mode");

  // PreviewPane always displays Attributes metadata without redundant Details tab
  expect(app.shows("id:preview-pane-header >> text:Preview")).toBe(true);
  expect(app.shows("id:preview-pane-header >> text:Details")).toBe(false);
  expect(app.texts()).toContain("Attributes");

  await app.press("Thumbnail Grid");
  expect(app.texts()).toContain("App.legacy.tsx");

  // Open enlarged Settings dialog and verify all 6 tabs + separated Base Surface & Accent controls
  await app.press("Settings");
  const settingsTexts = app.texts();
  expect(settingsTexts).toContain("OwlCommander Settings");
  expect(settingsTexts).toContain("Appearance");
  expect(settingsTexts).toContain("Behavior");
  expect(settingsTexts).toContain("Menus");
  expect(settingsTexts).toContain("Keybindings");
  expect(settingsTexts).toContain("Advanced");
  expect(settingsTexts).toContain("About");
  expect(settingsTexts).toContain("BASE SURFACE THEMES (18)");
  expect(settingsTexts).toContain("Surface tone");
  expect(settingsTexts).toContain("ACCENT COLOR");
  expect(settingsTexts).toContain("QuairOne");
  expect(settingsTexts).toContain("Naturalist Paper");
  expect(settingsTexts).toContain("Catppuccin");
  expect(settingsTexts).toContain("Tokyo Night");
  expect(settingsTexts).toContain("Rose Pine");
  expect(settingsTexts).toContain("GitHub");
  expect(settingsTexts).toContain("NSH Neon");
  expect(settingsTexts).toContain("Night Owl");
  expect(settingsTexts).toContain("Studio Paper");
  expect(settingsTexts).toContain("Silver Aluminum");
  expect(settingsTexts).toContain("Frosted Quartz");
  expect(settingsTexts).toContain("Monochrome");
  expect(settingsTexts).toContain("Corner style");
  expect(settingsTexts).toContain("Square");
  expect(settingsTexts).toContain("Rounded");
  expect(settingsTexts).not.toContain("UI Design");
  expect(settingsTexts).not.toContain("Studio Presets");
  expect(settingsTexts).toContain("English");
  expect(settingsTexts).toContain("Interface size");
  expect(settingsTexts).toContain("Stroke weight");
  expect(settingsTexts).toContain("Show grid lines");
  expect(settingsTexts).toContain("Bubble notifications");
  expect(settingsTexts).toContain("Fly to target perch");
  expect(settingsTexts).toContain("Settings saved automatically");

  // Appearance -> live Token Editor sub-view
  await app.press("Token Editor");
  expect(app.texts()).toContain("Export JSON");
  expect(app.texts()).toContain("Import JSON");
  await app.press("Themes");

  await app.press("Behavior");
  const behaviorTexts = app.texts();
  expect(behaviorTexts).toContain("Single click on an item");
  expect(behaviorTexts).toContain("Drag between panes");
  expect(behaviorTexts).toContain("Middle-click a folder");
  expect(behaviorTexts).toContain("Delete key");
  expect(behaviorTexts).toContain("Launch privileges");
  expect(behaviorTexts).toContain("Restore last session");

  await app.press("Menus");
  const menusTexts = app.texts();
  expect(menusTexts).toContain("Use Windows native shell menu");
  expect(menusTexts).toContain("LIVE MENU PREVIEW");
  expect(menusTexts).toContain("Reset Defaults");

  await app.press("Keybindings");
  const keysTexts = app.texts();
  expect(keysTexts).toContain("Windows + Yazi");
  expect(keysTexts).toContain("TotalCmd");
  expect(keysTexts).toContain("Edit keymap.toml");
  expect(keysTexts).toContain("Open Config Folder");

  await app.press("Advanced");
  const advTexts = app.texts();
  expect(advTexts).toContain("YAZI.TOML · [MGR]");
  expect(advTexts).toContain("Reload configuration");
  expect(advTexts).toContain("Default Pack Archive Format");
  expect(advTexts).toContain("LEGACY GPUI CONFIG IMPORT");
  expect(advTexts).toContain("DEPENDENCIES (LIVE PROBE)");

  await app.press("About");
  const aboutTexts = app.texts();
  expect(aboutTexts.some((t) => t.includes("Version 0.2.05"))).toBe(true);
  expect(aboutTexts).toContain("Open Data Folder");
  expect(aboutTexts).toContain("Copy Diagnostics");
  expect(aboutTexts).toContain("Import Legacy Config");
  expect(aboutTexts).toContain("Check for Updates");
  expect(aboutTexts.join(" ")).not.toContain("Prototype");

  await app.keyboard.press("Escape");

  // Command Palette uses real dynamic commands (no hardcoded mock entries)
  await app.press("Ctrl+K");
  const cmdTexts = app.texts();
  expect(cmdTexts).toContain("Search Files & Content...");
  expect(cmdTexts).toContain("Open OwlCommander Settings");
  expect(cmdTexts).not.toContain("Go to OwlCommander Root");
});

test("supports dynamic multi-pane add/close, per-pane Filter/More/breadcrumb menus, bottom telemetry, and centered tool dialogs", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  const texts = app.texts();
  expect(texts).toContain("PINNED");
  expect(texts).toContain("LOCATIONS");
  expect(texts).toContain("DRIVES");
  expect(texts).toContain("REMOTE");
  expect(texts).toContain("MARKDOWN PREVIEW");
  expect(texts).toContain("Rendered");
  expect(texts).toContain("Source");
  expect(texts).toContain("Organize");
  expect(texts).toContain("12");
  expect(texts).toContain("items");
  expect(texts).toContain("Folder");

  // Per-pane Filter button toggles inline 32px Filter Bar
  await app.press("Filter Pane 1");
  expect(app.texts()).toContain("Aa");
  expect(app.texts()).toContain(".*");
  await app.press("Filter Pane 1");

  // Per-pane More (...) menu shows View, Columns, Refresh, Select all, Invert selection
  await app.press("More Pane 1");
  const moreTexts = app.texts();
  expect(moreTexts).toContain("View");
  expect(moreTexts).toContain("Details");
  expect(moreTexts).toContain("Columns");
  expect(moreTexts).toContain("Select all");
  expect(moreTexts).toContain("Invert selection");
  await app.keyboard.press("Escape");

  // Breadcrumb chevron menu lists sibling directories and navigates cleanly
  await app.press("Folders in Projects >> nth=0");
  expect(app.texts()).toContain("QuairMatrix");
  await app.press("QuairMatrix");
  expect(app.texts()).toContain("QuairMatrix");
  expect(app.texts()).toContain("README.md");

  // Dynamic Add Pane -> 3 panes active (quiet status bar message, no floating ToastLayer cards)
  await app.press("Add Pane");
  expect(app.texts().some((x) => x.includes("3 panes active"))).toBe(true);
  expect(toasts().length).toBe(0);
  await app.press("More Pane 3");
  await app.press("Close Pane");
  expect(app.texts().some((x) => x.includes("Closed pane"))).toBe(true);
  expect(toasts().length).toBe(0);

  // Switch to File Tree View and back to Details View
  await app.press("File Tree View");
  expect(app.texts()).toContain("README.md");
  await app.press("Details View");
  expect(app.texts()).toContain("Modified");

  // Open Remote / SFTP dialog
  await app.press("Remote / SFTP");
  expect(app.texts()).toContain("Remote Connection");
  await app.keyboard.press("Escape");

  // Open Shell Command dialog
  await app.press("Shell Command");
  expect(app.texts()).toContain("Shell Command (:)");
  await app.keyboard.press("Escape");
});

test("supports UI parity features: custom columns, duplicate finder, permanent delete confirm, global search & task cancel, and dock groups", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 1. Permanent Delete Confirmation dialog via Shift+Delete
  await app.keyboard.press("Shift+Delete");
  expect(app.texts()).toContain("Confirm Permanent Deletion");
  await app.press("Cancel");

  // 2. Duplicate Finder dialog via Organize menu
  await app.press("Organize");
  expect(app.texts()).toContain("Find Duplicate Files...");
  await app.press("Find Duplicate Files...");
  expect(app.texts()).toContain("Find Duplicate Files");
  expect(app.texts()).toContain("[x] Same Content (MD5)");
  await app.press("Find Duplicates");
  expect(app.texts()).toContain("owl-v0.1.0.zip");
  await app.press("Close");

  // 3. Bottom Dock: Task Cancel button + Global Search (Names / Content / Dupes / To Pane)
  await app.press("2 tasks");
  expect(app.texts()).toContain("Task Queue (3)");
  expect(app.texts()).toContain("Cancel");
  await app.press("Global Search");
  expect(app.texts()).toContain("Names");
  expect(app.texts()).toContain("Content");
  expect(app.texts()).toContain("Dupes");
  expect(app.texts()).toContain("To Pane");

  // 4. LeftDock "+ New group" -> unified dialog (Files / Apps kind)
  expect(app.texts()).toContain("New group");
  await app.press("id:leftdock-new-group");
  expect(app.texts()).toContain("New Quick Access Group");
  expect(app.accessibility("id:dock-group-kind-file")?.value).toBe("selected");
  await app.press("Create Group");
  expect(app.texts()).toContain("MY GROUP");
});

test("keeps Settings -> Menus ON/OFF/+Sep/Del always clickable even when Windows native shell menu is ON", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await app.press("Settings");
  await app.press("Menus");

  // Enable Windows native shell menu via the real UI Switch
  await app.press("Toggle Windows native shell menu");
  expect(app.texts()).toContain("Use Custom Menu");
  expect(app.texts()).toContain("CUSTOM CONTEXT MENU SCHEME (33 ITEMS)");

  // Clicking Toggle Open / Preview, +Sep, and Del must STILL work while native shell menu is ON!
  await app.press("Toggle Open / Preview");
  expect(app.texts()).toContain("OFF");

  await app.press("Insert separator after Open / Preview");
  expect(app.texts()).toContain("CUSTOM CONTEXT MENU SCHEME (34 ITEMS)");

  await app.press("Del >> nth=0");
  expect(app.texts()).toContain("CUSTOM CONTEXT MENU SCHEME (33 ITEMS)");

  // Clicking "Use Custom Menu" notice button switches native shell menu back OFF
  await app.press("Use Custom Menu");
  expect(app.texts()).not.toContain("Use Custom Menu");
});

test("opens Multi-Function Search modal on Ctrl+F with Names/Content/Duplicate Files modes and scopes", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await app.keyboard.press("Control+f");
  const texts = app.texts();
  expect(texts).toContain("Multi-Function Search");
  expect(texts).toContain("Names");
  expect(texts).toContain("Content");
  expect(texts).toContain("Duplicate Files");
  expect(texts).toContain("Current Folder");
  expect(texts).toContain("All Drives");
  expect(texts).toContain("Feed to Pane");

  // Switch to Content search and execute
  await app.press("Content");
  await app.press("Search >> nth=0");
  await app.keyboard.press("Escape");
});

test("enforces Tab Pin protection, Tip singleton, legacy config hydration, and high-contrast dark theme text", async () => {
  // 1. High-contrast readable text tokens on dark themes (including Studio Paper, Silver Aluminum & Frosted Quartz)
  for (const family of ["nsh", "pure", "nord", "night-owl", "studio", "reagle", "quartz", "graphite"] as const) {
    const tk = resolveTheme(family, "dark");
    expect(hexLuminance(tk.text)).toBeGreaterThan(0.85);
    expect(hexLuminance(tk.muted)).toBeGreaterThan(0.7);
  }

  // 2. Tip singleton guarantees only one active tooltip at a time
  const a = Symbol("tip-a");
  const b = Symbol("tip-b");
  setActiveTooltip(a);
  expect(activeTipId()).toBe(a);
  setActiveTooltip(b);
  expect(activeTipId()).toBe(b);
  clearActiveTooltip();
  expect(activeTipId()).toBe(null);

  // 3. Tab Pin protects pinned tabs from closing and preserves them on closeOtherWorkspaceTabs
  const initialCount = workspaceTabs().length;
  addWorkspaceTab("Pinned Tab");
  addWorkspaceTab("Temp Tab");
  const tabsAfterAdd = workspaceTabs();
  const pinnedTab = tabsAfterAdd[tabsAfterAdd.length - 2]!;
  const tempTab = tabsAfterAdd[tabsAfterAdd.length - 1]!;
  expect(pinnedTab.id).not.toBe(tempTab.id);

  // Rapid burst of addWorkspaceTab + duplicateWorkspaceTab must always produce unique monotonic IDs
  const burstIds: string[] = [];
  for (let i = 0; i < 6; i++) {
    addWorkspaceTab(`Burst ${i}`);
    burstIds.push(workspaceTabs()[workspaceTabs().length - 1]!.id);
  }
  duplicateWorkspaceTab(tempTab.id);
  burstIds.push(workspaceTabs()[workspaceTabs().length - 1]!.id);
  duplicateWorkspaceTab(tempTab.id);
  burstIds.push(workspaceTabs()[workspaceTabs().length - 1]!.id);
  expect(new Set(burstIds).size).toBe(burstIds.length);
  for (const bid of burstIds) {
    closeWorkspaceTab(bid, true);
  }

  togglePinWorkspaceTab(pinnedTab.id);
  expect(workspaceTabs().find((t) => t.id === pinnedTab.id)?.pinned).toBe(true);

  // Attempting to close a pinned tab (even with force=true) must be refused
  closeWorkspaceTab(pinnedTab.id, true);
  expect(workspaceTabs().some((t) => t.id === pinnedTab.id)).toBe(true);

  // Closing other tabs relative to tempTab must preserve pinnedTab!
  closeOtherWorkspaceTabs(tempTab.id);
  expect(workspaceTabs().some((t) => t.id === pinnedTab.id)).toBe(true);
  expect(workspaceTabs().some((t) => t.id === tempTab.id)).toBe(true);

  // Unpinning allows closing again
  togglePinWorkspaceTab(pinnedTab.id);
  closeWorkspaceTab(pinnedTab.id, true);
  expect(workspaceTabs().some((t) => t.id === pinnedTab.id)).toBe(false);
  expect(workspaceTabs().length).toBeLessThanOrEqual(initialCount + 1);

  // 4. Legacy GPUI config hydration imports settings, pinned session tabs, group colors, and search history
  hydrateLegacyPayload({
    summary: {
      found: true,
      sourceDir: "C:\\Users\\demo\\OwlCommander\\Data",
      alreadyImported: false,
      hasAppSettings: true,
      hasSession: true,
      hasYaziToml: false,
      hasKeymapToml: false,
      hasSearches: true,
      importedTabs: 1,
      importedPlaces: 0,
      importedFileGroups: 0,
      importedAppGroups: 0,
      importedMenuItems: 0,
      importedSearches: 1,
      language: "en-US",
    },
    settings: {
      themeFamily: "pure",
      colorMode: "dark",
      dockSectionColors: { pinned: "#0284c7" },
    },
    session: {
      activeWorkspaceTabId: "legacy-pinned-1",
      workspaceTabs: [
        {
          id: "legacy-pinned-1",
          title: "Legacy Pinned",
          pinned: true,
          color: "#0284c7",
          leftPath: "D:\\Projects",
          rightPath: "D:\\Projects",
          paneMode: "dual",
        },
      ],
    },
    searches: [{ q: "dumping ground", mode: 0, scope: "E:\\", ts: 1794909343 }],
  });

  expect(dockSectionColors().pinned).toBe("#0284c7");
  expect(workspaceTabs().some((t) => t.title === "Legacy Pinned" && t.pinned)).toBe(true);
  expect(searchHistory().some((h) => h.q === "dumping ground")).toBe(true);

  // 5. Pane grid lines default OFF & pushToast writes quietly to statusMsg without spawning floating toasts
  expect(showPaneGridLines()).toBe(false);
  pushToast("Refreshed", "D:\\Projects", "ok");
  expect(toasts().length).toBe(0);
  expect(statusMsg()).toContain("Refreshed");

  // 6. Curated iconic file-type badge colors (APK/EXE/DOCX/MP4) + dynamic software accent calibration
  const lightTk = resolveTheme("pure", "light");
  const darkTk = resolveTheme("pure", "dark");
  expect(CURATED_EXT_COLORS.apk).toBe("#3DDC84");
  expect(CURATED_EXT_COLORS.exe).toBe("#3B82F6");
  expect(CURATED_EXT_COLORS.docx).toBe("#2563EB");
  expect(CURATED_EXT_COLORS.mp4).toBe("#EC4899");
  const apkBadge = badgePaletteForEntry("file", "app", darkTk, { ext: "apk", tag: "APK" });
  const exeDefault = badgePaletteForEntry("file", "app", lightTk, { ext: "exe", tag: "EXE" });
  const exeCustom = badgePaletteForEntry("file", "app", lightTk, {
    ext: "exe",
    tag: "EXE",
    iconAccent: "#16a34a",
  });
  const docxBadge = badgePaletteForEntry("file", "doc", darkTk, { ext: "docx", tag: "DOCX" });
  const mp4Badge = badgePaletteForEntry("file", "video", darkTk, { ext: "mp4", tag: "MP4" });
  expect(apkBadge.fg).not.toBe(mp4Badge.fg);
  expect(docxBadge.fg).not.toBe(mp4Badge.fg);
  expect(exeCustom.fg).not.toBe(exeDefault.fg);
  const longTailAccent = badgePaletteForEntry("file", "other", darkTk, {
    ext: "blend",
    tag: "BLEN",
    iconAccent: "#f97316",
  });
  expect(longTailAccent.fg).not.toBe(darkTk.muted);

  // 7. Owl Companion exact 46x29 geometry, click streak (8 annoyed / 12 angry / 16 off-screen huff), truce & cooldown
  expect(OWL_W).toBe(46);
  expect(OWL_H).toBe(29);
  expect(OWL_FOOT).toBe(0.977);
  resetOwlStateForTest();
  let t0 = 1_000_000;
  for (let i = 0; i < 7; i++) {
    expect(clickOwl(t0)).toBe(false);
    t0 += 250;
  }
  expect(owlMood()).toBe("calm");
  expect(clickOwl(t0)).toBe(false); // 8th click -> annoyed
  expect(owlStreak()).toBe(8);
  expect(owlMood()).toBe("annoyed");
  expect(owlBubble()?.title).toBe("Hoo… easy.");
  for (let i = 0; i < 4; i++) {
    t0 += 250;
    expect(clickOwl(t0)).toBe(false);
  }
  expect(owlStreak()).toBe(12);
  expect(owlMood()).toBe("angry");
  expect(owlBubble()?.title).toBe("Stop it!");
  let huffedOut = false;
  for (let i = 0; i < 4; i++) {
    t0 += 250;
    huffedOut = clickOwl(t0) || huffedOut;
  }
  expect(huffedOut).toBe(true);
  expect(owlStreak()).toBe(16);
  expect(owlHuffed()).toBe(true);
  expect(showOwlCompanion()).toBe(false);
  expect(owlMode()).toBe("leaving");
  expect(owlBubble()?.title).toBe("That's it. I'm out!");
  // After 700ms stomp wait -> accelerated exit flight starts
  stepOwl(t0 + 720);
  expect(owlFlight()?.exit).toBe(true);
  expect(owlFlight()?.accel).toBe(true);
  expect(owlFlight()?.durMs).toBe(650);
  expect(owlFlight()?.flapMs).toBe(180);
  // Exit flight completes -> owl hidden
  stepOwl(t0 + 720 + 700);
  expect(owlMode()).toBe("hidden");
  // Re-enabling after huff triggers truce entrance flight -> lands with "…Fine. Truce."
  setOwlCompanionEnabled(true, t0 + 2000);
  expect(showOwlCompanion()).toBe(true);
  expect(owlHuffed()).toBe(false);
  expect(owlFlight()?.exit).toBe(false);
  stepOwl(t0 + 2000 + 1300); // land
  stepOwl(t0 + 2000 + 1450); // 120ms settle opens truce bubble
  expect(owlBubble()?.title).toBe("…Fine. Truce.");
  // Cooldown resets streak after 2.5s without clicks
  clickOwl(t0 + 5000);
  expect(owlStreak()).toBe(1);
  expect(coolDownOwl(t0 + 8000)).toBe(true);
  expect(owlStreak()).toBe(0);
  resetOwlStateForTest();
});

test("supports Square (default 0px) vs Rounded corners, symmetric docks, no empty PINNED strip, regular file fontWeight, and memoized sortedEntries", async () => {
  // 1. Verify exact palette tokens for Silver Aluminum (reagle), Frosted Quartz (quartz), and Studio Paper (studio)
  const reagleLight = resolveTheme("reagle", "light");
  expect(reagleLight.bg).toBe("#DDDCD9");
  expect(reagleLight.raised).toBe("#F2F2F0");
  expect(reagleLight.ok).toBe("#3A9B74");

  const reagleDark = resolveTheme("reagle", "dark");
  expect(reagleDark.bg).toBe("#16171A");
  expect(reagleDark.ok).toBe("#6ED3A5");

  const quartzLight = resolveTheme("quartz", "light");
  expect(quartzLight.bg).toBe("#EAEDF2");
  expect(quartzLight.accent).toBe("#628FD0");
  expect(quartzLight.primaryBtn).toBe("#6F99D6");

  const quartzDark = resolveTheme("quartz", "dark");
  expect(quartzDark.bg).toBe("#12151C");
  expect(quartzDark.accent).toBe("#88B2EE");

  const studioLight = resolveTheme("studio", "light");
  expect(studioLight.bg).toBe("#ffffff");
  expect(studioLight.surface).toBe("#f8f9fb");

  const studioDark = resolveTheme("studio", "dark");
  expect(studioDark.bg).toBe("#111215");
  expect(studioDark.surface).toBe("#0b0c0e");

  // 2. Render app in default Square (0px right-angle) corner style with both docks visible
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // Default roundedCorners is false (0px square corners) and TactileNavRail is completely removed
  expect(roundedCorners()).toBe(false);
  expect(uiRadius(12)).toBe(0);
  expect(app.shows("id:tactile-nav-rail")).toBe(false);

  // Verify non-bold fontWeight (400) on BOTH folder and file names in FilePane
  expect(app.spanStyle("id:center-panes-container >> text:AGENTS.md").fontWeight).toBe(400);
  expect(app.spanStyle("id:center-panes-container >> text:docs").fontWeight).toBe(400);

  // Symmetrical LeftDock & RightDock (PreviewPane) sibling containers flanking Center Panes Container
  const leftDockLayout = app.layout("id:left-dock-container");
  const centerLayout = app.layout("id:center-panes-container");
  const rightDockLayout = app.layout("id:right-dock-container");
  const leftHandleLayout = app.layout("id:sidebar-resize-handle");
  const rightHandleLayout = app.layout("id:preview-resize-handle");
  expect(leftDockLayout).not.toBeNull();
  expect(centerLayout).not.toBeNull();
  expect(rightDockLayout).not.toBeNull();
  expect(leftHandleLayout).not.toBeNull();
  expect(rightHandleLayout).not.toBeNull();
  // Exact vertical alignment & height symmetry across LeftDock, Center Panes, and RightDock
  expect(leftDockLayout!.y).toBe(centerLayout!.y);
  expect(rightDockLayout!.y).toBe(centerLayout!.y);
  expect(leftDockLayout!.height).toBe(rightDockLayout!.height);
  expect(leftHandleLayout!.width).toBe(7);
  expect(rightHandleLayout!.width).toBe(8);
  // Strict left-to-right ordering: LeftDock < LeftHandle < Center < RightHandle < RightDock
  expect(leftDockLayout!.x).toBeLessThan(centerLayout!.x);
  expect(centerLayout!.x + centerLayout!.width).toBeLessThanOrEqual(rightDockLayout!.x);

  // Verify empty LeftDock RailSection renders ONLY header bar with ZERO empty white strip underneath
  await app.press("id:leftdock-new-group");
  await app.press("Create Group");
  expect(app.shows("id:rail-section-MY GROUP")).toBe(true);
  expect(app.shows("id:rail-body-MY GROUP")).toBe(false);
  expect(app.layout("id:rail-section-MY GROUP")!.height).toBeLessThanOrEqual(30);

  // Toggle Corner style -> Rounded via Theme Popover (no redundant Studio Presets!)
  await app.press("label:Theme Palette");
  const popoverTexts = app.texts();
  // Toggle on the left (labelled "Corner style"), radius stepper on the right (ADR 0070)
  expect(app.accessibility("id:appearance-corner-style")?.label).toBe("Corner style");
  expect(app.layout("id:appearance-corner-radius")!.x).toBeGreaterThan(app.layout("id:appearance-corner-style")!.x);
  expect(popoverTexts).toContain("Square");
  expect(popoverTexts).toContain("Rounded");
  expect(popoverTexts).not.toContain("Studio Presets");
  await app.press("Rounded");

  // Rounded mode: symmetric 6px resize handles and exact LeftDock/RightDock symmetry preserved
  const leftRounded = app.layout("id:left-dock-container");
  const rightRounded = app.layout("id:right-dock-container");
  const leftHandleRounded = app.layout("id:sidebar-resize-handle");
  const rightHandleRounded = app.layout("id:preview-resize-handle");
  expect(leftRounded!.y).toBe(rightRounded!.y);
  expect(leftRounded!.height).toBe(rightRounded!.height);
  expect(leftHandleRounded!.width).toBe(7);
  expect(rightHandleRounded!.width).toBe(8);
  expect(app.texts()).toContain("AGENTS.md");

  // Toggle back to Square (0px)
  await app.press("Square");
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(7);
  expect(app.layout("id:preview-resize-handle")!.width).toBe(8);

  // Unit check: uiRadius helper & memoized sortedEntries reference stability on selection clicks
  roundedCorners.set(false);
  expect(uiRadius(12)).toBe(0);
  roundedCorners.set(true);
  expect(uiRadius(12)).toBe(12);
  roundedCorners.set(false);

  const pid = activePaneId();
  const listBefore = sortedEntries(activePaneState());
  expect(listBefore.length).toBeGreaterThan(1);
  selectEntry(pid, listBefore[1].name);
  const listAfter = sortedEntries(activePaneState());
  expect(listAfter).toBe(listBefore);

  // Restore defaults for cleanliness
  roundedCorners.set(false);
  themeFamilyId.set("pure");
  colorMode.set("light");
  expect(roundedCorners()).toBe(false);
});

test("displays remaining drive space, animates left/right/bottom docks smoothly, and renders Markdown with Rendered/Source toggle in PreviewPane & QuickLook", async () => {
  // 1. Unit tests for lightweight Markdown block & inline parsers
  expect(isMarkdownFile("AGENTS.md")).toBe(true);
  expect(isMarkdownFile("notes.MARKDOWN")).toBe(true);
  expect(isMarkdownFile("guide.mdx")).toBe(true);
  expect(isMarkdownFile("main.rs", "rs")).toBe(false);

  const mdLines = [
    "# Main Title",
    "## Section Two",
    "> **Duration**: 45m",
    "> Second quote line",
    "---",
    "0. First ordered item with **bold**, *italic*, `code`, [docs](https://example.com), and \\(x^2 + 1\\)",
    "- [x] Checked task",
    "- Bullet item",
    "```ts",
    "const x = 1;",
    "```",
    "Plain paragraph line.",
  ];
  const blocks = parseMarkdownBlocks(mdLines);
  expect(blocks.map((b) => b.kind)).toEqual([
    "heading",
    "heading",
    "blockquote",
    "hr",
    "listItem",
    "listItem",
    "listItem",
    "code",
    "paragraph",
  ]);
  expect(blocks[2]).toEqual({
    kind: "blockquote",
    lines: ["**Duration**: 45m", "Second quote line"],
  });
  expect(blocks[4]).toEqual({
    kind: "listItem",
    ordered: true,
    marker: "0.",
    indent: 0,
    text: "First ordered item with **bold**, *italic*, `code`, [docs](https://example.com), and \\(x^2 + 1\\)",
  });
  expect(blocks[5]).toEqual({
    kind: "listItem",
    ordered: false,
    marker: "☑",
    indent: 0,
    text: "Checked task",
  });
  expect(blocks[7]).toEqual({
    kind: "code",
    lang: "ts",
    lines: ["const x = 1;"],
  });

  const inlineTokens = parseMarkdownInline(
    "Hello **bold** *ital* `fn()` [site](https://nsh.dev) \\(a+b\\)",
  );
  expect(inlineTokens.map((tk) => tk.kind)).toEqual([
    "text",
    "bold",
    "text",
    "italic",
    "text",
    "code",
    "text",
    "link",
    "text",
    "math",
  ]);
  expect(inlineTokens[inlineTokens.length - 1]).toEqual({ kind: "math", text: "a+b" });

  // 2. Live UI test: Drive remaining space, Markdown Rendered/Source in Preview & QuickLook, and smooth dock open/close
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // Remaining drive space shown cleanly as free/total GB
  expect(app.texts()).toContain("148/512 GB");
  expect(app.texts()).toContain("43/512 GB");
  expect(app.texts()).toContain("46/64 GB");

  // Default selected AGENTS.md renders formatted Markdown in PreviewPane with Rendered | Source toggle
  expect(app.texts()).toContain("MARKDOWN PREVIEW");
  expect(app.shows("id:markdown-rendered-body")).toBe(true);
  expect(app.texts()).toContain("OwlCommander repository discipline");
  expect(app.texts()).not.toContain("# OwlCommander repository discipline");

  // Switch PreviewPane to Source mode -> raw `# ` heading returns
  await app.press("id:right-dock-container >> text:Source");
  expect(app.texts()).toContain("SOURCE PREVIEW");
  expect(app.texts()).toContain("# OwlCommander repository discipline");

  // Switch back to Rendered mode
  await app.press("id:right-dock-container >> text:Rendered");
  expect(app.texts()).toContain("MARKDOWN PREVIEW");
  expect(app.shows("id:markdown-rendered-body")).toBe(true);

  // PreviewPane clean bottom metadata table: no duplicate SIZE/MODIFIED bento cards, no bottom action footer, flush to bottom edge
  expect(app.shows("id:right-dock-container >> text:SIZE")).toBe(false);
  expect(app.shows("id:right-dock-container >> text:MODIFIED")).toBe(false);
  expect(app.shows("id:right-dock-container >> text:Quick Look")).toBe(false);
  expect(app.shows("id:right-dock-container >> text:Open")).toBe(false);
  const rightDockBounds = app.layout("id:right-dock-container")!;
  const metaBounds = app.layout("id:preview-metadata-table")!;
  // Metadata card docks at the bottom with a 2px inset (room for its bottom-right shadow)
  expect(rightDockBounds.y + rightDockBounds.height - (metaBounds.y + metaBounds.height)).toBe(2);

  // QuickLook on AGENTS.md (via Space shortcut) also defaults to rendered Markdown and toggles to Source
  await app.keyboard.press("Space");
  expect(app.texts()).toContain("Rendered");
  expect(app.texts()).toContain("Source");
  await app.press("label:Close Quick Look");

  // Smooth open/close animations for Left Sidebar, Right Sidebar, and Bottom Panel
  expect(app.shows("id:left-dock-container")).toBe(true);
  await app.press("label:Toggle Side Dock");
  await app.wait(340);
  expect(app.shows("id:left-dock-container")).toBe(false);
  await app.press("label:Toggle Side Dock");
  await app.wait(340);
  expect(app.shows("id:left-dock-container")).toBe(true);

  expect(app.shows("id:right-dock-container")).toBe(true);
  await app.press("label:Toggle Preview Dock");
  await app.wait(340);
  expect(app.shows("id:right-dock-container")).toBe(false);
  await app.press("label:Toggle Preview Dock");
  await app.wait(340);
  expect(app.shows("id:right-dock-container")).toBe(true);

  expect(app.shows("id:bottom-dock-container")).toBe(false);
  await app.press("label:Toggle Bottom Dock");
  await app.wait(340);
  expect(app.shows("id:bottom-dock-container")).toBe(true);
  await app.press("label:Toggle Bottom Dock");
  await app.wait(340);
  expect(app.shows("id:bottom-dock-container")).toBe(false);
});

test("fixes Settings Corner style toggle, widened date columns, right-click highlight, PathBar cleanup, inline tab rename, and scroll tooltip clear", async () => {
  // 1. Widened Modified & Created default & minimum column widths
  expect(DEFAULT_COL_MOD_W).toBe(152);
  expect(DEFAULT_COL_CREATED_W).toBe(152);
  expect(MIN_COL_DATE_W).toBe(132);
  expect(minColumnWidth("modified")).toBe(132);
  expect(minColumnWidth("created")).toBe(132);
  expect(minColumnWidth("size")).toBe(48);

  const pid = activePaneId();
  setPaneColumnWidth(pid, "modified", 64);
  expect(getPaneState(pid).colModW).toBe(132);
  setPaneColumnWidth(pid, "created", 50);
  expect(getPaneState(pid).colCreatedW).toBe(132);
  setPaneColumnWidth(pid, "modified", 168);
  expect(getPaneState(pid).colModW).toBe(168);
  setPaneColumnWidth(pid, "modified", DEFAULT_COL_MOD_W);
  setPaneColumnWidth(pid, "created", DEFAULT_COL_CREATED_W);

  // 2. Tooltip scroll suppression clears activeTipId cleanly
  const tipSym = Symbol("scroll-tip");
  setActiveTooltip(tipSym);
  expect(activeTipId()).toBe(tipSym);
  clearActiveTooltip(280);
  expect(activeTipId()).toBe(null);

  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 3. Settings -> Appearance -> Corner style toggles live borderRadius (0 <-> 12), aligned 36px headers, and centered 1px resize line
  expect(app.accessibility("id:left-dock-container")?.value).toBe("0");
  expect(app.accessibility("id:center-panes-container")?.value).toBe("0");
  expect(app.accessibility("id:right-dock-container")?.value).toBe("0");
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(7);

  // Item 10 (Square mode): LeftDock header, both FilePane pathbars, and PreviewPane header share exact 36px height & baseline
  const leftHdrSq = app.layout("id:left-dock-header")!;
  const pane1BarSq = app.layout("id:file-pane-pathbar-pane-1")!;
  const pane2BarSq = app.layout("id:file-pane-pathbar-pane-2")!;
  const prevHdrSq = app.layout("id:preview-pane-header")!;
  expect(leftHdrSq.height).toBe(36);
  expect(pane1BarSq.height).toBe(36);
  expect(pane2BarSq.height).toBe(36);
  expect(prevHdrSq.height).toBe(36);
  expect(pane1BarSq.y).toBe(leftHdrSq.y);
  expect(pane2BarSq.y).toBe(leftHdrSq.y);
  expect(prevHdrSq.y).toBe(leftHdrSq.y);
  expect(pane1BarSq.y + pane1BarSq.height).toBe(leftHdrSq.y + leftHdrSq.height);
  expect(prevHdrSq.y + prevHdrSq.height).toBe(leftHdrSq.y + leftHdrSq.height);
  // Active highlight bar in Square mode is anchored at the bottom of the pathbar (same as Rounded)
  const activeBarSq = app.layout("id:file-pane-active-bar-pane-1")!;
  expect(activeBarSq.height).toBe(2);
  expect(activeBarSq.y + activeBarSq.height).toBe(pane1BarSq.y + pane1BarSq.height - 1);

  await app.press("Settings");
  expect(app.shows("id:setting-corner-style-rounded")).toBe(true);
  await app.press("id:setting-corner-style-rounded");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("5");
  expect(app.accessibility("id:center-panes-container")?.value).toBe("5");
  expect(app.accessibility("id:right-dock-container")?.value).toBe("5");
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(7);
  expect(app.layout("id:preview-resize-handle")!.width).toBe(8);

  // Item 10 (Rounded mode): exact 36px height & horizontal bottom baseline preserved across all docks & panes
  const leftHdrRd = app.layout("id:left-dock-header")!;
  const pane1BarRd = app.layout("id:file-pane-pathbar-pane-1")!;
  const pane2BarRd = app.layout("id:file-pane-pathbar-pane-2")!;
  const prevHdrRd = app.layout("id:preview-pane-header")!;
  expect(leftHdrRd.height).toBe(36);
  expect(pane1BarRd.height).toBe(36);
  expect(pane2BarRd.height).toBe(36);
  expect(prevHdrRd.height).toBe(36);
  expect(pane1BarRd.y).toBe(leftHdrRd.y);
  expect(pane2BarRd.y).toBe(leftHdrRd.y);
  expect(prevHdrRd.y).toBe(leftHdrRd.y);
  expect(pane1BarRd.y + pane1BarRd.height).toBe(leftHdrRd.y + leftHdrRd.height);
  expect(prevHdrRd.y + prevHdrRd.height).toBe(leftHdrRd.y + leftHdrRd.height);
  // Active highlight bar in Rounded mode is anchored at bottom inside pathbar (flush above 1px bottom border)
  const activeBarRd = app.layout("id:file-pane-active-bar-pane-1")!;
  expect(activeBarRd.height).toBe(2);
  expect(activeBarRd.y + activeBarRd.height).toBe(pane1BarRd.y + pane1BarRd.height - 1);

  // Item 11 (Rounded mode): DockResizeHandle has transparent gap handle with a 1px highlight line centered between the card borders
  const handleRd = app.layout("id:sidebar-resize-handle")!;
  const lineRd = app.layout("id:sidebar-resize-handle-line")!;
  expect(handleRd.width).toBe(7);
  expect(lineRd.width).toBe(1);
  expect(lineRd.x).toBeGreaterThanOrEqual(handleRd.x + 2);
  expect(lineRd.x).toBeLessThanOrEqual(handleRd.x + 3);
  await app.keyboard.press("Escape");
  await app.hover("id:sidebar-resize-handle");
  expect(app.viewStyle("id:sidebar-resize-handle")?.backgroundColor ?? null).toBe(null);
  expect(app.viewStyle("id:sidebar-resize-handle-line")?.backgroundColor).toBeTruthy();

  await app.press("Settings");
  await app.press("id:setting-corner-style-square");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("0");
  expect(app.accessibility("id:center-panes-container")?.value).toBe("0");
  expect(app.accessibility("id:right-dock-container")?.value).toBe("0");
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(7);
  await app.keyboard.press("Escape");

  // 4. PathBar right-side cleanup: numeric count badge (no "P1 · "), no Sort or Close Pane buttons
  expect(app.shows("id:pane-count-pane-1")).toBe(true);
  expect(app.texts().some((txt) => txt.startsWith("P1 · ") || txt.startsWith("P2 · "))).toBe(false);
  expect(app.shows("label:Filter Pane 1")).toBe(true);
  expect(app.shows("label:More Pane 1")).toBe(true);
  expect(app.shows("label:Sort Pane 1")).toBe(false);
  expect(app.shows("label:Close Pane 1")).toBe(false);

  // 5. Right-click immediately highlights/selects the clicked file/folder row (Details & Grid views)
  await app.rightClick("id:center-panes-container >> text:docs");
  expect(app.texts()).toContain("Quick Look");
  await app.keyboard.press("Escape");
  // PreviewPane should now reflect "docs" (Folder) selected by right-click!
  expect(app.shows("id:right-dock-container >> text:docs")).toBe(true);

  await app.press("Thumbnail Grid");
  await app.rightClick("id:center-panes-container >> text:scripts");
  expect(app.texts()).toContain("Quick Look");
  await app.keyboard.press("Escape");
  expect(app.shows("id:right-dock-container >> text:scripts")).toBe(true);
  await app.press("Details View");

  // 6. Inline Tab Rename (no popup dialog) via right-click -> Rename tab
  await app.rightClick("id:workspace-tab-ws-1");
  await app.press("Rename tab");
  expect(app.shows("id:tab-rename-input-ws-1")).toBe(true);
  expect(app.texts()).not.toContain("Rename Workspace Tab");
  await app.clear("id:tab-rename-input-ws-1");
  await app.type("id:tab-rename-input-ws-1", "Workspace Alpha");
  await app.submit("id:tab-rename-input-ws-1");
  expect(app.shows("id:tab-rename-input-ws-1")).toBe(false);
  expect(app.texts()).toContain("Workspace Alpha");

  // Adding a new pane must not overwrite a manually renamed workspace tab title.
  await app.press("Add Pane");
  expect(app.shows("id:workspace-tab-ws-1 >> text:Workspace Alpha")).toBe(true);
});

test("supports single Preview header, inline file/folder stem rename, system menu wiring, and Base Surface vs Accent separation with QuairMatrix ColorPalette", async () => {
  // 1. Unit checks: stem-only renameSelectionEnd
  expect(renameSelectionEnd("report.pdf", false)).toBe(6);
  expect(renameSelectionEnd("archive.tar.gz", false)).toBe(11);
  expect(renameSelectionEnd(".gitignore", false)).toBe(10);
  expect(renameSelectionEnd("Makefile", false)).toBe(8);
  expect(renameSelectionEnd("notes.v1", true)).toBe(8);

  // 2. Unit checks: QuairMatrix color math, 7 palettes (6x10), and Base Surface vs Accent separation
  expect(parseColour("#4a90e2")).toBe("#4A90E2");
  expect(parseColour("#0af")).toBe("#00AAFF");
  expect(parseColour("rgb(233, 69, 96)")).toBe("#E94560");
  expect(parseColour("hsl(210, 100%, 50%)")).toBe("#007FFF");
  expect(parseColour("not-a-color")).toBe(null);
  expect(tintShade("#4A90E2", 0.8)).toBe("#DBE9F9");
  expect(tintShade("#4A90E2", -0.5)).toBe("#254871");
  expect(wantsDarkText("#FFFFFF")).toBe(true);
  expect(wantsDarkText("#111111")).toBe(false);

  expect(COLOR_PALETTES.length).toBe(7);
  for (const pal of COLOR_PALETTES) {
    const matrix = paletteMatrix(pal.id);
    expect(matrix.length).toBe(6);
    for (const row of matrix) {
      expect(row.length).toBe(10);
    }
  }

  // Switching base surface family or surface tone must NEVER overwrite a custom accent color
  const t1 = resolveTheme("pure", "light", undefined, "default", "#E94560");
  const t2 = resolveTheme("catppuccin", "light", undefined, "warm", "#E94560");
  const t3 = resolveTheme("quairone", "dark", undefined, "bright", "#E94560");
  expect(t1.accent).toBe("#E94560");
  expect(t2.accent).toBe("#E94560");
  expect(t3.accent).toBe("#E94560");
  expect(t2.bg).toBe("#f6f3ec");
  expect(t3.bg).toBe("#060606");
  expect(t2.bg).not.toBe(t1.bg);

  // High-contrast dark mode check on all new QuairMatrix themes
  for (const famId of ["quairone", "naturalist", "catppuccin", "tokyo-night", "rose-pine", "github"] as const) {
    const dt = resolveTheme(famId, "dark");
    expect(hexLuminance(dt.text)).toBeGreaterThan(0.8);
  }

  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 3. PreviewPane single Preview header (no redundant Details tab) + bottom-docked metadata flush
  expect(app.shows("id:preview-pane-header >> text:Preview")).toBe(true);
  expect(app.shows("id:preview-pane-header >> text:Details")).toBe(false);
  const rdLayout = app.layout("id:right-dock-container")!;
  const metaLayout = app.layout("id:preview-metadata-table")!;
  expect(rdLayout.y + rdLayout.height - (metaLayout.y + metaLayout.height)).toBe(2);

  // 4. In-place inline file rename via ContextMenu -> Rename (no popup modal)
  await app.rightClick("id:center-panes-container >> text:AGENTS.md");
  await app.press("Rename");
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(true);
  expect(app.texts()).not.toContain("Rename Selected Item");
  await app.clear("id:inline-rename-input-pane-1");
  await app.type("id:inline-rename-input-pane-1", "AGENTS_INLINE.md");
  await app.submit("id:inline-rename-input-pane-1");
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(false);
  expect(app.shows("id:center-panes-container >> text:AGENTS_INLINE.md")).toBe(true);

  // Inline rename in Thumbnail Grid view via F2 + Escape/Cancel dismissal
  await app.press("Thumbnail Grid");
  await app.keyboard.press("F2");
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(true);
  await app.back();
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(false);
  await app.press("Details View");

  // 5. "Open system menu..." context menu wiring
  await app.rightClick("id:center-panes-container >> text:AGENTS_INLINE.md");
  expect(app.texts()).toContain("Open system menu...");
  await app.press("Open system menu...");

  // 6. Settings -> Appearance: QuairMatrix ColorPalette accent selection survives base theme & surface tone switches
  await app.press("Settings");
  expect(app.shows("id:settings-accent-palette")).toBe(true);
  await app.press("id:settings-accent-palette-switcher");
  await app.press("id:settings-accent-palette-pal-swiss");
  // Row 0, Col 4 in Swiss Editorial is Editorial Cobalt #3B4FD2
  await app.press("id:settings-accent-palette-swatch-0-4");
  expect(app.texts()).toContain("#3B4FD2");

  // Switch Base Surface theme & Surface tone -> accent #3B4FD2 stays intact!
  await app.press("id:theme-family-card-catppuccin");
  await app.press("id:setting-surface-tone-warm");
  expect(app.texts()).toContain("#3B4FD2");

  // Reset accent back to Theme Default
  await app.press("id:settings-accent-palette-reset");
  expect(app.texts().some((txt) => txt.includes("Theme Default"))).toBe(true);
  await app.keyboard.press("Escape");

  // 7. TitleBar Theme Popover separates Base Surface & Accent Color tabs cleanly
  await app.press("label:Theme Palette");
  expect(app.shows("id:theme-popover-tab-base")).toBe(true);
  expect(app.shows("id:theme-popover-tab-accent")).toBe(true);
  await app.press("id:theme-popover-tab-accent");
  expect(app.shows("id:titlebar-accent-palette")).toBe(true);
  await app.keyboard.press("Escape");
});

test("unified LeftDock: 36px header without tabs, inset borderless-dock section cards, collapsible headers, and colored leading icons", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 1. No Places | File | Apps tabs (ADR 0065): a plain 36px header sits over one block scroll
  const isTransparent = (bg: string | null | undefined) =>
    !bg || bg === "transparent" || bg === "#00000000" || bg === "rgba(0, 0, 0, 0)";
  for (const id of ["left-dock-tab-strip", "left-dock-tab-indicator", "left-dock-tab-places", "left-dock-tab-file", "left-dock-tab-apps"]) {
    expect(app.shows(`id:${id}`)).toBe(false);
  }
  expect(app.layout("id:left-dock-header")!.height).toBe(36);
  expect(isTransparent(app.viewStyle("id:left-dock-header")?.backgroundColor)).toBe(false);

  // 2. Section cards run flush to the (borderless) dock edges, keep 1px border + 4px padding inside
  const scrollBox = app.layout("id:left-dock-scroll")!;
  const pinnedCard = app.layout("id:leftdock-pinned-section")!;
  const locationsCard = app.layout("id:leftdock-locations-section")!;
  const pinnedHdr = app.layout("id:leftdock-pinned-header")!;
  const pinnedBody = app.layout("id:leftdock-pinned-body")!;

  // 1px left / 2px right breathing room so the right border + bottom-right shadow stay crisp
  expect(pinnedCard.x - scrollBox.x).toBe(1);
  expect(scrollBox.x + scrollBox.width - (pinnedCard.x + pinnedCard.width)).toBe(2);
  expect(pinnedCard.y - scrollBox.y).toBe(4);
  expect(locationsCard.y - (pinnedCard.y + pinnedCard.height)).toBe(4);

  // Equal 4px padding inside each 1px bordered rectangle (border 1 + padding 4 = 5px inset on all 4 sides)
  expect(pinnedHdr.x - pinnedCard.x).toBe(5);
  expect(pinnedCard.x + pinnedCard.width - (pinnedHdr.x + pinnedHdr.width)).toBe(5);
  expect(pinnedHdr.y - pinnedCard.y).toBe(5);
  expect(pinnedBody.x - pinnedCard.x).toBe(5);
  expect(pinnedCard.x + pinnedCard.width - (pinnedBody.x + pinnedBody.width)).toBe(5);
  expect(pinnedBody.y - (pinnedHdr.y + pinnedHdr.height)).toBe(4);
  expect(pinnedCard.y + pinnedCard.height - (pinnedBody.y + pinnedBody.height)).toBe(5);

  expect(isTransparent(app.viewStyle("id:leftdock-pinned-section")?.backgroundColor)).toBe(false);
  expect(app.accessibility("id:leftdock-pinned-section")?.value).toBe("0");
  expect(isTransparent(app.viewStyle("id:leftdock-pinned-header")?.backgroundColor)).toBe(true);
  expect(isTransparent(app.viewStyle("id:leftdock-locations-header")?.backgroundColor)).toBe(true);
  expect(isTransparent(app.viewStyle("id:leftdock-drives-header")?.backgroundColor)).toBe(true);
  expect(isTransparent(app.viewStyle("id:leftdock-remote-header")?.backgroundColor)).toBe(true);

  // Colored leading icons on PINNED / LOCATIONS / DRIVES / REMOTE
  const pinColor = app.accessibility("id:leftdock-pinned-icon")?.value;
  const locColor = app.accessibility("id:leftdock-locations-icon")?.value;
  const drvColor = app.accessibility("id:leftdock-drives-icon")?.value;
  const remColor = app.accessibility("id:leftdock-remote-icon")?.value;
  expect(pinColor).toBeDefined();
  expect(locColor).toBeDefined();
  expect(drvColor).toBeDefined();
  expect(remColor).toBeDefined();
  expect(new Set([pinColor, locColor, drvColor, remColor]).size).toBe(4);

  // 2b. Every section header toggles collapse/expand (body leaves the layout, header stays)
  for (const sec of ["pinned", "locations", "drives", "remote"]) {
    expect(app.accessibility(`id:leftdock-${sec}-header`)?.value).toBe("expanded");
    await app.press(`id:leftdock-${sec}-header`);
    // Renamable (free-group) headers wait out the double-click window first.
    await app.wait(DOUBLE_CLICK_WAIT_MS + 40);
    expect(app.accessibility(`id:leftdock-${sec}-header`)?.value).toBe("collapsed");
  }
  expect(app.shows("id:leftdock-pinned-body")).toBe(false);
  expect(app.shows("id:leftdock-pinned-header")).toBe(true);
  const collapsedPinned = app.layout("id:leftdock-pinned-section")!;
  expect(collapsedPinned.height).toBeLessThan(pinnedCard.height);
  for (const sec of ["pinned", "locations", "drives", "remote"]) {
    await app.press(`id:leftdock-${sec}-header`);
    await app.wait(DOUBLE_CLICK_WAIT_MS + 40);
    expect(app.accessibility(`id:leftdock-${sec}-header`)?.value).toBe("expanded");
  }
  expect(app.shows("id:leftdock-pinned-body")).toBe(true);
  expect(app.layout("id:leftdock-pinned-section")!.height).toBe(pinnedCard.height);
  // Header-right "+" (pin folder) is its own button: pressing it must not collapse the section
  await app.press("id:leftdock-pin-current");
  expect(app.accessibility("id:leftdock-pinned-header")?.value).toBe("expanded");
  expect(app.shows("id:leftdock-pinned-body")).toBe(true);

  // 3. File & app groups are peer cards in the same scroll and collapse the same way
  expect(app.shows("id:rail-icon-PROJECT CONFIGS")).toBe(true);
  expect(app.accessibility("id:rail-icon-PROJECT CONFIGS")?.value).toBeDefined();
  expect(app.accessibility("id:rail-header-PROJECT CONFIGS")?.value).toBe("expanded");
  await app.press("id:rail-header-PROJECT CONFIGS");
  await app.wait(DOUBLE_CLICK_WAIT_MS + 40); // a renamable header waits out a possible double-click
  expect(app.accessibility("id:rail-header-PROJECT CONFIGS")?.value).toBe("collapsed");
  await app.wait(600); // past the double-click interval: the next press is a new single click
  await app.press("id:rail-header-PROJECT CONFIGS");
  await app.wait(DOUBLE_CLICK_WAIT_MS + 40);
  expect(app.accessibility("id:rail-header-PROJECT CONFIGS")?.value).toBe("expanded");

  expect(app.shows("id:rail-icon-UTILITIES")).toBe(true);
  expect(app.accessibility("id:rail-icon-UTILITIES")?.value).toBeDefined();
  await app.press("id:rail-header-UTILITIES");
  await app.wait(DOUBLE_CLICK_WAIT_MS + 40); // a renamable header waits out a possible double-click
  expect(app.accessibility("id:rail-header-UTILITIES")?.value).toBe("collapsed");
  await app.wait(600); // past the double-click interval: the next press is a new single click
  await app.press("id:rail-header-UTILITIES");
  await app.wait(DOUBLE_CLICK_WAIT_MS + 40);
  expect(app.accessibility("id:rail-header-UTILITIES")?.value).toBe("expanded");

  // 3b. Header "collapse all" folds every block (Places and groups) and restores them
  await app.press("id:leftdock-collapse-all");
  expect(app.accessibility("id:leftdock-collapse-all")?.value).toBe("collapsed");
  expect(app.accessibility("id:leftdock-drives-header")?.value).toBe("collapsed");
  expect(app.accessibility("id:rail-header-UTILITIES")?.value).toBe("collapsed");
  await app.press("id:leftdock-collapse-all");
  expect(app.accessibility("id:leftdock-collapse-all")?.value).toBe("expanded");
  expect(app.accessibility("id:leftdock-pinned-header")?.value).toBe("expanded");

  // 4. Rounded mode switches card borderRadius from 0 -> 5 while keeping flush geometry
  await app.press("Settings");
  await app.press("id:setting-corner-style-rounded");
  await app.keyboard.press("Escape");
  expect(app.accessibility("id:leftdock-pinned-section")?.value).toBe("5");
  expect(app.accessibility("id:leftdock-locations-section")?.value).toBe("5");
  const pinnedRounded = app.layout("id:leftdock-pinned-section")!;
  const scrollRounded = app.layout("id:left-dock-scroll")!;
  expect(pinnedRounded.x - scrollRounded.x).toBe(1);
  expect(pinnedRounded.y - scrollRounded.y).toBe(4);
  // Cards stay flush in Rounded mode too: the dock's 1px frame is transparent, so the card's own
  // border is the only visible edge (no nested double border).
  expect(scrollRounded.x + scrollRounded.width - (pinnedRounded.x + pinnedRounded.width)).toBe(2);

  // Restore Square mode
  await app.press("Settings");
  await app.press("id:setting-corner-style-square");
  await app.keyboard.press("Escape");
  expect(app.accessibility("id:leftdock-pinned-section")?.value).toBe("0");
});

test("LeftDock block order: default, migration of pre-0065 settings, move and drop-slot helpers", () => {
  // Default: Places sections, then file groups, then app groups.
  expect(defaultDockOrder(["a", "b"], ["x"])).toEqual([
    "locations", "drives", "removable", "remote", "file:a", "file:b", "apps:x",
  ]);
  // ADR 0075: the "Pinned" free group (the former PINNED block) keeps the top spot.
  expect(defaultDockOrder(["fg-pinned", "a"], ["x"])).toEqual([
    "file:fg-pinned", "locations", "drives", "removable", "remote", "file:a", "apps:x",
  ]);
  // Saved pre-0075 orders map the legacy "pinned" block onto that group.
  expect(resolveDockOrder(["drives", "pinned", "locations"], ["fg-pinned", "a"], [])).toEqual([
    "drives", "removable", "remote", "file:a", "file:fg-pinned", "locations",
  ]);
  // Pre-0065 settings have no order at all -> defaults.
  expect(resolveDockOrder(undefined, ["a"], ["x"])).toEqual(defaultDockOrder(["a"], ["x"]));
  // Saved order wins; unknown / duplicate ids drop; missing blocks follow their default predecessor.
  expect(resolveDockOrder(["apps:x", "drives", "ghost", "drives"], ["a", "b"], ["x"])).toEqual([
    "locations", "apps:x", "drives", "removable", "remote", "file:a", "file:b",
  ]);
  // A new file group lands right below the last file group, even after app groups were moved up.
  expect(resolveDockOrder(["apps:x", "file:a", "pinned", "locations", "drives", "remote"], ["a", "n"], ["x"])).toEqual([
    "apps:x", "file:a", "file:n", "locations", "drives", "removable", "remote",
  ]);

  // moveDockBlock: slots are counted with the block still in place (as the drop line shows them).
  const order = ["a", "b", "c", "d"];
  expect(moveDockBlock(order, "a", 3)).toEqual(["b", "c", "a", "d"]);
  expect(moveDockBlock(order, "d", 0)).toEqual(["d", "a", "b", "c"]);
  expect(moveDockBlock(order, "a", 4)).toEqual(["b", "c", "d", "a"]);
  expect(moveDockBlock(order, "b", 1)).toEqual(order);
  expect(moveDockBlock(order, "b", 2)).toEqual(order);
  expect(moveDockBlock(order, "zzz", 0)).toEqual(order);
  expect(moveDockBlock(order, "c", 99)).toEqual(["a", "b", "d", "c"]);

  // dockDropSlot: the dragged block's centre decides the slot.
  const boxes = new Map([
    ["a", { y: 0, h: 20 }],
    ["b", { y: 24, h: 20 }],
    ["c", { y: 48, h: 20 }],
  ]);
  const abc = ["a", "b", "c"];
  expect(dockDropSlot(abc, boxes, "a", 0)).toBe(0);
  expect(dockDropSlot(abc, boxes, "a", 3)).toBe(0);
  expect(dockDropSlot(abc, boxes, "a", 30)).toBe(2);
  expect(dockDropSlot(abc, boxes, "a", 60)).toBe(3);
  expect(dockDropSlot(abc, boxes, "c", -40)).toBe(1);
  expect(dockDropSlot(abc, boxes, "c", -60)).toBe(0);
  // Tall blocks probe at their header, not their centre: a 200px block whose header is
  // dragged 40px up, past a 40px block's centre, lands above it (its own centre never would).
  const tall = new Map([
    ["p", { y: 0, h: 40 }],
    ["d", { y: 44, h: 200 }],
  ]);
  expect(dockDropSlot(["p", "d"], tall, "d", -40)).toBe(0);
  expect(dockDropSlot(["p", "d"], tall, "d", -10)).toBe(1);

  // Persistence: the resolved order is saved with the settings and restored from them.
  leftDockOrder.set([]);
  const initial = leftDockBlocks();
  reorderDockBlock("drives", 0);
  expect(leftDockBlocks()[0]).toBe("drives");
  const snap = buildSettingsSnapshot() as Record<string, unknown>;
  expect(snap.leftDockOrder).toEqual(leftDockBlocks());
  leftDockOrder.set([]);
  expect(leftDockBlocks()).toEqual(initial);
  applySettingsObject({ leftDockOrder: snap.leftDockOrder });
  expect(leftDockBlocks()[0]).toBe("drives");
  // Older settings files (no leftDockOrder, or junk) keep the default order.
  leftDockOrder.set([]);
  applySettingsObject({ leftDockOrder: "places" });
  expect(leftDockBlocks()).toEqual(initial);

  // Context-menu routing: folders pin, programs/shortcuts -> app group, everything else -> file group.
  expect(dockTargetKind({ kind: "folder", name: "src" })).toBe("pinned");
  expect(dockTargetKind({ kind: "file", name: "OwlCommander.lnk" })).toBe("apps");
  expect(dockTargetKind({ kind: "file", name: "setup.EXE" })).toBe("apps");
  expect(dockTargetKind({ kind: "file", name: "build.ps1" })).toBe("apps");
  expect(dockTargetKind({ kind: "file", name: "Cargo.lock" })).toBe("file");
  expect(isLaunchableEntryName("notes.txt")).toBe(false);
  expect(isLaunchableEntryName("exe")).toBe(false);

  // Saved menu schemes from the tab era pick up the new labels but keep the user's choices.
  const legacy = ensureContextMenuCatalog([
    { id: "send-file-dock", kind: "verb", label: "Send to File Dock", category: "Navigation", scope: "files", enabled: false },
    { id: "pin-places", kind: "verb", label: "Pin to Places", category: "Navigation", scope: "folders", enabled: true },
    { id: "copy", kind: "verb", label: "My Copy", category: "Clipboard", scope: "all", enabled: true },
  ]);
  expect(legacy[0]).toMatchObject({ id: "send-file-dock", label: "Add to Quick Access Files", enabled: false });
  expect(legacy[1]).toMatchObject({ id: "pin-places", label: "Pin to Quick Access" });
  expect(legacy[2].label).toBe("My Copy");
  expect(legacy.find((it) => it.id === "send-apps-dock")?.label).toBe("Add to Quick Access Apps");
});

test("unified LeftDock shows Places, file and app groups together on one right-edge alignment line", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });

  // Places sections, file groups and app groups are all blocks of the same scroll.
  const blocks = String(app.accessibility("id:left-dock-blocks")?.value).split(",");
  expect(blocks.slice(0, 5)).toEqual(["file:fg-pinned", "locations", "drives", "removable", "remote"]);
  expect(blocks).toContain("file:fg-cfg");
  expect(blocks).toContain("apps:grp-dev");
  expect(blocks.indexOf("file:fg-cfg")).toBeLessThan(blocks.indexOf("apps:grp-dev"));
  for (const id of ["leftdock-pinned-section", "leftdock-drives-section", "rail-section-PROJECT CONFIGS", "rail-section-UTILITIES"]) {
    expect(app.shows(`id:${id}`)).toBe(true);
  }
  const scroll = app.layout("id:left-dock-scroll")!;
  for (const id of ["leftdock-pinned-section", "rail-section-PROJECT CONFIGS", "rail-section-UTILITIES"]) {
    expect(app.layout(`id:${id}`)!.x - scroll.x).toBe(1);
  }

  // The alignment line: DOCK_ROW_PAD_X inside the right edge of a row's highlight.
  const trashRow = app.layout("id:leftdock-place-loc-trash")!;
  const line = trashRow.x + trashRow.width - DOCK_ROW_PAD_X;
  const right = (id: string) => {
    const b = app.layout(`id:${id}`);
    expect(b).toBeDefined();
    return b!.x + b!.width;
  };
  // Row badges, drive free/total, file sizes.
  expect(Math.abs(right("leftdock-place-loc-trash-badge") - line)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(right("leftdock-remote-vfs-sftp-badge") - line)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(right("leftdock-file-pf-agents-size") - line)).toBeLessThanOrEqual(0.5);
  const drive = dockDrives()[0];
  if (drive) {
    expect(Math.abs(right(`leftdock-drive-size-${drive.id}`) - line)).toBeLessThanOrEqual(0.5);
    const driveRow = app.layout(`id:leftdock-drive-${drive.id}`)!;
    expect(driveRow.x + driveRow.width).toBe(trashRow.x + trashRow.width);
  }
  // Section-header counts (Places sections and groups alike).
  for (const hdr of ["leftdock-pinned-header", "leftdock-locations-header", "leftdock-drives-header", "leftdock-remote-header", "rail-header-PROJECT CONFIGS", "rail-header-UTILITIES"]) {
    expect(Math.abs(right(`${hdr}-count`) - line)).toBeLessThanOrEqual(0.5);
  }
  // Header "+" buttons sit just left of the count, never past the line.
  expect(right("leftdock-pin-current")).toBeLessThan(line);
  expect(right("leftdock-remote-add")).toBeLessThan(line);
});

test("LeftDock blocks drag up/down by their header with a drop line, and the order sticks", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const order = () => String(app.accessibility("id:left-dock-blocks")?.value).split(",");
  expect(order().slice(0, 4)).toEqual(["file:fg-pinned", "locations", "drives", "removable"]);

  // A < 4px wiggle stays a click (toggles collapse): no drag, no reorder.
  await app.drag("id:leftdock-drives-header", { x: 0, y: 2 }, { hold: 20 });
  expect(order().slice(0, 4)).toEqual(["file:fg-pinned", "locations", "drives", "removable"]);
  expect(app.shows("id:leftdock-drop-top-file:fg-pinned")).toBe(false);
  if (app.accessibility("id:leftdock-drives-header")?.value === "collapsed") {
    await app.press("id:leftdock-drives-header");
  }
  expect(app.accessibility("id:leftdock-drives-header")?.value).toBe("expanded");

  // Drag DRIVES above PINNED: the block follows the pointer and an accent line marks the slot.
  const pinnedBox = app.layout("id:leftdock-block-file:fg-pinned")!;
  const drivesBox = app.layout("id:leftdock-block-drives")!;
  const up = -Math.round(drivesBox.y - pinnedBox.y + 10);
  await app.dragAndHold("id:leftdock-drives-header", { x: 0, y: up }, { hold: 20 });
  expect(app.accessibility("id:leftdock-block-drives")?.value).toBe("dragging");
  expect(app.shows("id:leftdock-drop-top-file:fg-pinned")).toBe(true);
  await app.drop();
  expect(app.shows("id:leftdock-drop-top-file:fg-pinned")).toBe(false);
  expect(app.accessibility("id:leftdock-block-drives")?.value).toBe("idle");
  expect(order().slice(0, 4)).toEqual(["drives", "file:fg-pinned", "locations", "removable"]);
  expect(app.layout("id:leftdock-drives-section")!.y).toBeLessThan(app.layout("id:leftdock-pinned-section")!.y);
  // The drag release did not toggle the section.
  expect(app.accessibility("id:leftdock-drives-header")?.value).toBe("expanded");

  // Groups are blocks too: drag the UTILITIES app group to the very top.
  const topBox = app.layout("id:leftdock-block-drives")!;
  const utilBox = app.layout("id:leftdock-block-apps:grp-dev")!;
  await app.drag("id:rail-header-UTILITIES", { x: 0, y: -Math.round(utilBox.y - topBox.y + 10) }, { hold: 20 });
  expect(order()[0]).toBe("apps:grp-dev");
  expect(app.layout("id:rail-section-UTILITIES")!.y).toBeLessThan(app.layout("id:leftdock-drives-section")!.y);

  // And down: PINNED to the bottom (drop line under the last block).
  const lastId = order()[order().length - 1];
  const lastBox = app.layout(`id:leftdock-block-${lastId}`)!;
  const pinBox = app.layout("id:leftdock-block-file:fg-pinned")!;
  await app.dragAndHold("id:leftdock-pinned-header", { x: 0, y: Math.round(lastBox.y + lastBox.height - pinBox.y) }, { hold: 20 });
  expect(app.shows(`id:leftdock-drop-bottom-${lastId}`)).toBe(true);
  await app.drop();
  expect(order()[order().length - 1]).toBe("file:fg-pinned");
  // A plain click still collapses (the drag guard expired).
  await app.press("id:leftdock-remote-header");
  expect(app.accessibility("id:leftdock-remote-header")?.value).toBe("collapsed");
  await app.press("id:leftdock-remote-header");
});

test("context menus add files, programs and folders to the unified LeftDock groups", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const count = (hdr: string) => String(app.accessibility(`id:${hdr}-count`)?.value);

  // ADR 0075: one cascading "Add to Quick Access" submenu lists every free group.
  expect(count("rail-header-PROJECT CONFIGS")).toBe("3");
  await app.rightClick("id:center-panes-container >> text:Cargo.lock");
  expect(app.texts()).toContain("Add to Quick Access");
  expect(app.texts()).not.toContain("Send to File Dock");
  expect(app.texts()).not.toContain("Add to Quick Access Files");
  await app.press("id:ctx-add-to-quick-access");
  for (const g of ["file:fg-pinned", "file:fg-cfg", "file:fg-src", "apps:grp-dev"]) {
    expect(app.shows(`id:ctx-add-to-group-${g}`)).toBe(true);
  }
  await app.press("id:ctx-add-to-group-file:fg-cfg");
  expect(count("rail-header-PROJECT CONFIGS")).toBe("4");
  expect(app.shows("id:rail-body-PROJECT CONFIGS >> text:Cargo.lock")).toBe(true);
  // Adding it again is a no-op (toast only).
  await app.rightClick("id:center-panes-container >> text:Cargo.lock");
  await app.press("id:ctx-add-to-quick-access");
  await app.press("id:ctx-add-to-group-file:fg-cfg");
  expect(count("rail-header-PROJECT CONFIGS")).toBe("4");

  // The exact group is the user's pick, whatever the order: a file into KEY SOURCES.
  await app.rightClick("id:center-panes-container >> text:UPSTREAM_LOCK.json");
  await app.press("id:ctx-add-to-quick-access");
  await app.press("id:ctx-add-to-group-file:fg-src");
  expect(count("rail-header-KEY SOURCES")).toBe("4");

  // Group header menu: add the selected file to that specific group.
  expect(count("rail-header-RELEASES & DOCS")).toBe("2");
  await app.press("id:center-panes-container >> text:AGENTS.md");
  await app.rightClick("id:rail-header-RELEASES & DOCS");
  await app.press("Add Selected File Here");
  expect(count("rail-header-RELEASES & DOCS")).toBe("3");

  // A folder can go to any group too — here the Pinned group (the former PINNED block).
  const pinnedBefore = Number(count("leftdock-pinned-header"));
  await app.rightClick("id:center-panes-container >> text:scripts");
  expect(app.texts()).not.toContain("Pin to Places");
  await app.press("id:ctx-add-to-quick-access");
  await app.press("id:ctx-add-to-group-file:fg-pinned");
  expect(Number(count("leftdock-pinned-header"))).toBe(pinnedBefore + 1);

  // Program / shortcut -> an app group (UTILITIES).
  expect(count("rail-header-UTILITIES")).toBe("3");
  await app.press("id:leftdock-place-loc-desktop");
  await app.rightClick("id:center-panes-container >> text:OwlCommander.lnk");
  await app.press("id:ctx-add-to-quick-access");
  await app.press("id:ctx-add-to-group-apps:grp-dev");
  expect(count("rail-header-UTILITIES")).toBe("4");
  expect(app.shows("id:rail-body-UTILITIES >> text:OwlCommander")).toBe(true);
});

test("supports Workspace Tab drag-to-reorder with original ghost, smooth neighbor displacement, and <5px click guard", async () => {
  // 1. Unit checks: moveWorkspaceTab & reorderWorkspaceTab clamp and reorder cleanly
  while (workspaceTabs().length < 3) {
    addWorkspaceTab(`Unit Tab ${workspaceTabs().length + 1}`);
  }
  const savedOrder = workspaceTabs().map((t) => t.id);
  expect(savedOrder.length).toBeGreaterThanOrEqual(3);
  const [firstId, secondId, thirdId] = savedOrder;

  moveWorkspaceTab(firstId, 2);
  expect(workspaceTabs().slice(0, 3).map((t) => t.id)).toEqual([secondId, thirdId, firstId]);

  reorderWorkspaceTab(firstId, -10);
  expect(workspaceTabs().slice(0, 3).map((t) => t.id)).toEqual([firstId, secondId, thirdId]);

  moveWorkspaceTab(secondId, 999);
  expect(workspaceTabs()[workspaceTabs().length - 1]!.id).toBe(secondId);

  // Restore initial order
  moveWorkspaceTab(secondId, 1);
  expect(workspaceTabs().slice(0, 3).map((t) => t.id)).toEqual([firstId, secondId, thirdId]);

  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  const t1Box = app.layout("id:workspace-tab-ws-1")!;
  const t2Box = app.layout("id:workspace-tab-ws-2")!;
  const t3Box = app.layout("id:workspace-tab-ws-3")!;
  expect(t1Box.x).toBeLessThan(t2Box.x);
  expect(t2Box.x).toBeLessThan(t3Box.x);

  // 2. Small movement (< 5px threshold) must NOT trigger ghost or reorder
  await app.drag("id:workspace-tab-ws-1", { x: 3, y: 0 }, { hold: 20 });
  expect(app.shows("id:workspace-tab-drag-ghost")).toBe(false);
  expect(app.layout("id:workspace-tab-ws-1")!.x).toBeLessThan(app.layout("id:workspace-tab-ws-2")!.x);

  // 3. Drag ws-1 right past ws-2's midpoint and hold: verify original ghost + smooth neighbor displacement
  const dragForwardDx = Math.round(t2Box.x + t2Box.width / 2 - (t1Box.x + t1Box.width / 2) + 20);
  await app.dragAndHold("id:workspace-tab-ws-1", { x: dragForwardDx, y: 0 }, { hold: 20 });

  expect(app.shows("id:workspace-tab-drag-ghost")).toBe(true);
  const ghostBox = app.layout("id:workspace-tab-drag-ghost")!;
  expect(ghostBox.width).toBe(t1Box.width);
  expect(ghostBox.height).toBe(28);
  expect(app.accessibility("id:workspace-tab-drag-ghost")?.value).toBe("1");

  // Source slot stays hidden while ghost floats; ws-2 glides left to make room; ws-3 stays put
  expect(app.viewStyle("id:workspace-tab-slot-ws-1")?.opacity).toBe(0);
  expect(Number(app.accessibility("id:workspace-tab-slot-ws-2")?.value)).toBe(-Math.round(t1Box.width + 3));
  expect(Number(app.accessibility("id:workspace-tab-slot-ws-3")?.value)).toBe(0);

  // 4. Drop commits reordered tabs and clears ghost cleanly
  await app.drop();
  expect(app.shows("id:workspace-tab-drag-ghost")).toBe(false);
  expect(app.viewStyle("id:workspace-tab-slot-ws-1")?.opacity).toBe(1);
  expect(Number(app.accessibility("id:workspace-tab-slot-ws-2")?.value)).toBe(0);

  const afterForwardT2 = app.layout("id:workspace-tab-ws-2")!;
  const afterForwardT1 = app.layout("id:workspace-tab-ws-1")!;
  const afterForwardT3 = app.layout("id:workspace-tab-ws-3")!;
  expect(afterForwardT2.x).toBeLessThan(afterForwardT1.x);
  expect(afterForwardT1.x).toBeLessThan(afterForwardT3.x);
  // Index badges updated: ws-2 is now 1, ws-1 is now 2
  expect(app.shows("id:workspace-tab-ws-2 >> text:1")).toBe(true);
  expect(app.shows("id:workspace-tab-ws-1 >> text:2")).toBe(true);

  // 5. Drag ws-3 backward to slot 0 (left of ws-2)
  const dragBackDx = -Math.round(afterForwardT3.x - afterForwardT2.x + 20);
  await app.drag("id:workspace-tab-ws-3", { x: dragBackDx, y: 0 }, { hold: 20 });
  expect(app.shows("id:workspace-tab-drag-ghost")).toBe(false);
  expect(app.layout("id:workspace-tab-ws-3")!.x).toBeLessThan(app.layout("id:workspace-tab-ws-2")!.x);
  expect(app.shows("id:workspace-tab-ws-3 >> text:1")).toBe(true);
});

test("eliminates pane flash on active/switched tab click, centers PathBar pills/text within 1px, and defaults tooltip delay to a tunable 500ms", async () => {
  // 1. Tooltip delay defaults to 500ms and is driven by the live setting signal
  expect(TOOLTIP_DELAY_MS).toBe(500);
  expect(DEFAULT_TOOLTIP_DELAY_MS).toBe(500);
  expect(tooltipDelayMs()).toBe(500);

  // 2. Clicking already-active tab is a strict zero-mutation no-op
  while (workspaceTabs().length < 2) {
    addWorkspaceTab(`D:\\Projects\\OwlCommander\\docs`);
  }
  const curTabId = activeWorkspaceTabId();
  const otherTab = workspaceTabs().find((t) => t.id !== curTabId)!;
  const curPaneId = activePaneId();
  updatePane(curPaneId, (p) => ({
    ...p,
    selectedNames: ["AGENTS.md"],
    anchorName: "AGENTS.md",
    viewMode: "grid",
  }));
  const layoutBefore = paneLayout();
  const panesBefore = panesMap();
  selectWorkspaceTab(curTabId);
  expect(paneLayout()).toBe(layoutBefore);
  expect(panesMap()).toBe(panesBefore);
  expect(getPaneState(curPaneId).selectedNames).toEqual(["AGENTS.md"]);

  // Switching to another tab with a matching layout preserves paneLayout reference & pane viewMode
  selectWorkspaceTab(otherTab.id);
  expect(paneLayout()).toBe(layoutBefore);
  expect(getPaneState(curPaneId).viewMode).toBe("grid");
  // Restore details mode on module state
  updatePane(curPaneId, (p) => ({ ...p, viewMode: "details" }));

  // 3. UI verification: active tab click keeps selection intact + PathBar pills/text vertically centered <= 1px
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // Select Cargo.toml in pane-1, then click the already-active tab -> selection stays on Cargo.toml
  await app.press("id:center-panes-container >> text:Cargo.toml");
  expect(app.shows("id:right-dock-container >> text:Cargo.toml")).toBe(true);
  await app.press("id:workspace-tab-ws-1");
  expect(app.shows("id:right-dock-container >> text:Cargo.toml")).toBe(true);

  // Measure PathBar vertical centering for both active pane-1 and inactive pane-2
  for (const pid of ["pane-1", "pane-2"] as const) {
    const bar = app.layout(`id:file-pane-pathbar-${pid}`)!;
    const barInnerCenterY = bar.y + (bar.height - 1) / 2;
    const childIds = [
      `id:pathbar-drive-${pid}`,
      `id:pathbar-crumb-${pid}-0`,
      `id:pathbar-crumb-text-${pid}-0`,
      `id:pathbar-chevron-${pid}-0`,
      `id:pathbar-filter-${pid}`,
      `id:pathbar-more-${pid}`,
      `id:pane-count-${pid}`,
    ];
    for (const cid of childIds) {
      const box = app.layout(cid)!;
      expect(box).not.toBeNull();
      const childCenterY = box.y + box.height / 2;
      expect(Math.abs(childCenterY - barInnerCenterY)).toBeLessThanOrEqual(1);
    }
  }

  // 4. Settings -> Behavior tooltip delay presets update the live signal immediately
  await app.press("Settings");
  await app.press("Behavior");
  expect(app.texts()).toContain("Tooltip hover delay");
  expect(app.accessibility("id:settings-tooltip-delay")?.value).toBe("500");
  for (const ms of [100, 250, 400, 500, 700]) {
    expect(app.shows(`id:settings-tooltip-delay-${ms}`)).toBe(true);
  }
  await app.press("id:settings-tooltip-delay-250");
  expect(app.accessibility("id:settings-tooltip-delay")?.value).toBe("250");
  await app.press("id:settings-tooltip-delay-700");
  expect(app.accessibility("id:settings-tooltip-delay")?.value).toBe("700");
  await app.press("id:settings-tooltip-delay-500");
  expect(app.accessibility("id:settings-tooltip-delay")?.value).toBe("500");

  // Persisted values are clamped on load
  expect(clampTooltipDelayMs(20)).toBe(100);
  expect(clampTooltipDelayMs(9000)).toBe(1500);
  expect(clampTooltipDelayMs(Number.NaN)).toBe(500);
});

test("lays out Theme Palette Surface Tone buttons in a non-overlapping 2x2 grid, aligns APP_VERSION to 0.2.05, and wires self-update UI", async () => {
  expect(APP_VERSION).toBe("0.2.05");
  expect(appDisplayVersion()).toBe("0.2.05");
  const prevBridge = bridgeInfo();
  bridgeInfo.set({ version: "0.2.2", appVersion: "0.2.06", pid: 1, configDir: "C:\\tmp" });
  expect(appDisplayVersion()).toBe("0.2.06");
  bridgeInfo.set(prevBridge);
  const mockCheck = await checkForUpdates(false);
  expect(mockCheck).not.toBeNull();
  expect(mockCheck!.currentVersion).toBe("0.2.05");
  expect(mockCheck!.installerUrl).toContain("OwlCommander-setup.exe");
  expect(mockCheck!.portableZipUrl).toContain("OwlCommander-portable.zip");
  expect(updateInfo()?.latestVersion).toBe("0.2.05");

  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 1. TitleBar Theme Palette Surface Tone 2x2 grid: strict containment & zero overlap
  await app.press("label:Theme Palette");
  expect(app.shows("id:titlebar-surface-tone-grid")).toBe(true);

  const ids = ["default", "bright", "soft", "warm"] as const;
  const boxes = ids.map((id) => ({
    id,
    btn: app.layout(`id:titlebar-surface-tone-${id}`)!,
    swatch: app.layout(`id:titlebar-surface-tone-swatch-${id}`)!,
    text: app.layout(`id:titlebar-surface-tone-text-${id}`)!,
  }));

  for (const item of boxes) {
    expect(item.btn).not.toBeNull();
    expect(item.swatch).not.toBeNull();
    expect(item.text).not.toBeNull();
    expect(item.swatch.x).toBeGreaterThanOrEqual(item.btn.x);
    expect(item.swatch.x + item.swatch.width).toBeLessThanOrEqual(item.btn.x + item.btn.width);
    expect(item.text.x).toBeGreaterThanOrEqual(item.swatch.x + item.swatch.width);
    expect(item.text.x + item.text.width).toBeLessThanOrEqual(item.btn.x + item.btn.width);
  }

  // 2x2 non-overlapping layout: (default | bright) on row 1, (soft | warm) on row 2
  const [bDefault, bBright, bSoft, bWarm] = boxes.map((b) => b.btn);
  expect(bDefault.x + bDefault.width).toBeLessThan(bBright.x);
  expect(bSoft.x + bSoft.width).toBeLessThan(bWarm.x);
  expect(bDefault.y).toBe(bBright.y);
  expect(bSoft.y).toBe(bWarm.y);
  expect(bDefault.y + bDefault.height).toBeLessThan(bSoft.y);
  await app.keyboard.press("Escape");

  // 2. Settings -> About displays 0.2.05 and real Check for Updates flow
  await app.press("id:titlebar-owl-button");
  expect(app.texts().some((txt) => txt.includes("Version 0.2.05"))).toBe(true);
  await app.press("id:settings-check-updates-btn");
  expect(app.shows("id:settings-update-status-text")).toBe(true);
  expect(app.texts().some((txt) => txt.includes("0.2.05 is up to date"))).toBe(true);
  await app.keyboard.press("Escape");
});

test("re-checks for updates in the background and announces each new version once", () => {
  // The owl must turn green for a release published while the app runs.
  expect(UPDATE_RECHECK_MS).toBe(10 * 60 * 1000);
  const dto = (latestVersion: string, updateAvailable: boolean) => ({
    currentVersion: "0.2.04",
    latestVersion,
    updateAvailable,
    installMode: "portable",
    assetKind: "portable-zip",
    assetUrl: "https://owlcommander.pages.dev/dl/OwlCommander-portable.zip",
    assetSize: 0,
  });
  // First sighting after launch or after an up-to-date check: announce.
  expect(shouldAnnounceUpdate(null, dto("0.2.05", true))).toBe(true);
  expect(shouldAnnounceUpdate(dto("0.2.04", false), dto("0.2.05", true))).toBe(true);
  // A periodic re-check finding the same version stays quiet (owl stays green).
  expect(shouldAnnounceUpdate(dto("0.2.05", true), dto("0.2.05", true))).toBe(false);
  // A newer release while one is pending: announce again.
  expect(shouldAnnounceUpdate(dto("0.2.05", true), dto("0.2.06", true))).toBe(true);
  // Nothing to announce when up to date.
  expect(shouldAnnounceUpdate(dto("0.2.05", true), dto("0.2.05", false))).toBe(false);
});

test("deduplicates RECENT search history, deletes chips via hover x without re-running search, expands empty scope, and resolves execPath sibling bridge", async () => {
  // 1. candidateBridgePaths resolves sibling owl-bridge.exe from compiled execPath right after OWL_BRIDGE_PATH
  const paths = candidateBridgePaths("E:\\Portable\\OwlCommander\\OwlCommander.exe");
  expect(paths).toContain("E:\\Portable\\OwlCommander\\owl-bridge.exe");
  expect(paths).toContain("E:\\Portable\\OwlCommander\\bin\\owl-bridge.exe");
  expect(paths.indexOf("E:\\Portable\\OwlCommander\\owl-bridge.exe")).toBeLessThan(
    paths.indexOf("owl-bridge.exe"),
  );

  // 2. recordSearchHistory deduplicates case-insensitively across scopes; removeSearchHistory deletes cleanly
  searchHistory.set([]);
  recordSearchHistory("米米", "name", "D:\\Projects\\OwlCommander");
  recordSearchHistory("米米", "name", "E:\\Photos");
  recordSearchHistory("Mimi", "name", "D:\\Projects");
  recordSearchHistory("mimi", "name", "E:\\Docs");
  recordSearchHistory("dumping ground", "name", "D:\\Projects\\OwlCommander");
  expect(searchHistory().map((h) => h.q)).toEqual(["dumping ground", "mimi", "米米"]);

  removeSearchHistory({ q: "mimi", mode: 0, scope: "E:\\Docs" });
  expect(searchHistory().map((h) => h.q)).toEqual(["dumping ground", "米米"]);
  searchHistory.set([]);

  // 3. MultiSearchOverlay UI: RECENT chip hover shows top-right x delete that removes chip without re-running search
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  await app.keyboard.press("Control+f");
  expect(app.shows("id:multi-search-input")).toBe(true);

  // Submit two searches so RECENT chips populate cleanly (and 0-hit query reveals scope expansion controls)
  await app.type("id:multi-search-input", "米米");
  await app.submit("id:multi-search-input");
  expect(app.shows("id:search-expand-drive")).toBe(true);
  expect(app.shows("id:search-expand-all-drives")).toBe(true);

  await app.clear("id:multi-search-input");
  await app.type("id:multi-search-input", "AGENTS");
  await app.submit("id:multi-search-input");
  expect(app.shows("id:recent-search-chip-0")).toBe(true);
  expect(app.shows("id:recent-search-chip-1")).toBe(true);
  // Active query is "AGENTS", so AGENTS.md is in results
  expect(app.texts()).toContain("AGENTS.md");

  // Hover chip 1 ("米米") -> top-right delete button appears; clicking x removes "米米" WITHOUT switching query back to "米米"
  expect(app.shows("id:recent-search-delete-1")).toBe(false);
  await app.hover("id:recent-search-chip-1");
  expect(app.shows("id:recent-search-delete-1")).toBe(true);
  await app.press("id:recent-search-delete-1");
  expect(app.shows("id:recent-search-chip-1")).toBe(false);
  // AGENTS.md result stays intact -> proves clicking x did NOT re-run "米米"
  expect(app.texts()).toContain("AGENTS.md");

  await app.keyboard.press("Escape");
});

test("reliably toggles Quick Look via Space after pointer-clicking different file rows and respects notEditing / empty-selection guards", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 1. First Space press opens Quick Look cleanly, second Space closes it
  expect(app.shows("id:quick-look-dialog")).toBe(false);
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(true);
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(false);

  // 2. Pointer-click a different file row (gives pointer focus on Windows) -> Space MUST still open Quick Look!
  await app.press("id:center-panes-container >> text:Cargo.toml");
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(true);
  expect(app.shows("id:quick-look-dialog >> text:Cargo.toml")).toBe(true);
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(false);

  // 3. Pointer-click a third file row -> Space opens Quick Look on AGENTS.md cleanly
  await app.press("id:center-panes-container >> text:AGENTS.md");
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(true);
  expect(app.shows("id:quick-look-dialog >> text:AGENTS.md")).toBe(true);
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(false);

  // 4. Inline rename ("notEditing" guard): Space must NOT hijack text editing to open Quick Look
  await app.keyboard.press("F2");
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(true);
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(false);
  await app.back();
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(false);

  // 5. After cancelling rename, Space opens Quick Look again cleanly
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(true);
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(false);

  // 6. Empty selection guard: navigating to empty folder never leaves quickLookOpen stuck
  await app.press("id:pathbar-filter-pane-1");
  await app.keyboard.press("space");
  expect(app.shows("id:quick-look-dialog")).toBe(false);
});

test("v0.2.01 batch 1: unified 5px radius, invariant workspace tab widths, compact multi-pane columns, icon fallback, and command wiring matrix", async () => {
  // 1. Version
  expect(APP_VERSION).toBe("0.2.05");

  // 2. Unified radius helper: Rounded -> 5px everywhere, Square -> 0px
  roundedCorners.set(true);
  expect(uiRadius(5)).toBe(5);
  roundedCorners.set(false);
  expect(uiRadius(5)).toBe(0);

  // 3. Folder-switch icon stability: rows are keyed by full path, so same-named entries in two
  //    folders never share a row; uncached folders reuse the cached standard folder icon
  //    (no glyph -> icon flash) while files without a cached icon fall back to their glyph.
  const sameName = { id: "x", name: "src", kind: "folder" } as Parameters<typeof entryRowKey>[1];
  expect(entryRowKey("D:\\A", sameName)).not.toBe(entryRowKey("D:\\B", sameName));
  expect(entryRowKey("D:\\A", sameName)).toBe(entryRowKey("d:\\a", sameName));
  const prevCache = shellIconsCache();
  shellIconsCache.set({
    [shellIconKey("C:\\Users\\demo\\Desktop", true, 64)]: "data:special-desktop",
    [shellIconKey("D:\\Projects\\one", true, 64)]: "data:std-folder",
    [shellIconKey("D:\\Projects\\two", true, 64)]: "data:std-folder",
    [shellIconKey("D:\\Projects\\readme.md", false, 64)]: "data:md",
  });
  expect(resolveShellIconUri("D:\\Projects\\one", true, 64)).toBe("data:std-folder");
  expect(resolveShellIconUri("E:\\Fresh\\never-seen", true, 64)).toBe("data:std-folder");
  expect(resolveShellIconUri("E:\\Fresh\\notes.md", false, 64)).toBe("data:md");
  expect(resolveShellIconUri("E:\\Fresh\\tool.bin", false, 64)).toBeUndefined();
  expect(resolveShellIconUri("sftp://host/dir", true, 64)).toBeUndefined();
  expect(resolveShellIconUri("E:\\Fresh\\never-seen", true, 128)).toBeUndefined();
  shellIconsCache.set(prevCache);

  // 4. Collapsed dock sections toggle and persist as a clean key map
  collapsedDockSections.set({});
  toggleDockSectionCollapsed("drives");
  toggleDockSectionCollapsed("file:grp-1");
  expect(collapsedDockSections()).toEqual({ drives: true, "file:grp-1": true });
  toggleDockSectionCollapsed("drives");
  expect(collapsedDockSections()).toEqual({ "file:grp-1": true });
  collapsedDockSections.set({});

  // 5. Compact multi-pane metadata columns fit their content and are narrower than defaults
  expect(COMPACT_COL_PAD).toBe(1);
  expect(compactColumnWidth("type")).toBeLessThan(DEFAULT_COL_TYPE_W);
  expect(compactColumnWidth("size")).toBeLessThan(DEFAULT_COL_SIZE_W);
  expect(compactColumnWidth("modified")).toBeLessThan(DEFAULT_COL_MOD_W);
  for (const col of ["type", "size", "modified"] as const) {
    expect(Number.isInteger(compactColumnWidth(col))).toBe(true);
  }

  // 6. Command palette wiring matrix: every static command has a live handler; unknown ids are
  //    reported as dead. Toggles run twice so module state is restored.
  expect(runPaletteCommand("definitely-not-a-command")).toBe(false);
  const sidebar0 = showSidebar();
  const preview0 = showPreview();
  const dock0 = showBottomDock();
  const hidden0 = showHidden();
  const mode0 = colorMode();
  const safeToggles = ["toggle-sidebar", "toggle-preview", "toggle-dock", "toggle-hidden", "toggle-theme-mode"];
  for (const id of safeToggles) {
    expect(runPaletteCommand(id)).toBe(true);
    expect(runPaletteCommand(id)).toBe(true);
  }
  expect(showSidebar()).toBe(sidebar0);
  expect(showPreview()).toBe(preview0);
  expect(showBottomDock()).toBe(dock0);
  expect(showHidden()).toBe(hidden0);
  expect(colorMode()).toBe(mode0);
  // Palette theme toggle is an explicit choice: it stops following the system theme
  followSystemColor.set(true);
  runPaletteCommand("toggle-theme-mode");
  expect(followSystemColor()).toBe(false);
  runPaletteCommand("toggle-theme-mode");
  expect(colorMode()).toBe(mode0);
  for (const id of PALETTE_COMMAND_IDS) {
    if (safeToggles.includes(id)) continue;
    expect(runPaletteCommand(id)).toBe(true);
  }

  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 7. TitleBar workspace tabs keep identical width & position whichever tab is active
  const ids = ["ws-1", "ws-2", "ws-3"];
  const boxes = () => ids.map((id) => app.layout(`id:workspace-tab-${id}`)!);
  // Activating a tab auto-titles it from its folder; visit each once so titles settle first.
  for (const id of ["ws-2", "ws-3", "ws-1"]) await app.press(`id:workspace-tab-${id}`);
  const before = boxes();
  await app.press("id:workspace-tab-ws-2");
  const afterSwitch = boxes();
  await app.press("id:workspace-tab-ws-3");
  const afterSwitch2 = boxes();
  await app.press("id:workspace-tab-ws-1");
  const back = boxes();
  for (let i = 0; i < ids.length; i++) {
    for (const snap of [afterSwitch, afterSwitch2, back]) {
      expect(snap[i].width).toBe(before[i].width);
      expect(snap[i].x).toBe(before[i].x);
    }
  }
  // The active accent rides on the shared sliding pill; per-tab bars only hint custom accents
  expect(app.accessibility("id:workspace-tab-accent-ws-1")?.value).toBe("0");
  expect(app.shows("id:workspace-tab-indicator-accent")).toBe(true);

  // 8. Multi-pane (dual) mode: Type/Size/Modified are content-fitted with 1px side padding
  expect(app.shows("id:file-pane-pane-2")).toBe(true);
  const typeHdr = app.layout("id:col-header-type-pane-1")!;
  const sizeHdr = app.layout("id:col-header-size-pane-1")!;
  const modHdr = app.layout("id:col-header-modified-pane-1")!;
  expect(typeHdr.width).toBe(compactColumnWidth("type"));
  expect(sizeHdr.width).toBe(compactColumnWidth("size"));
  expect(modHdr.width).toBe(compactColumnWidth("modified"));
  const modCell = app.layout("id:cell-modified-pane-1-Cargo.toml")!;
  const modText = app.layout("id:cell-modified-pane-1-Cargo.toml >> text:Today 09:15")!;
  expect(modCell.width).toBe(compactColumnWidth("modified"));
  expect(modText.x - modCell.x).toBe(1);
  expect(modCell.x + modCell.width - (modText.x + modText.width)).toBe(1);
  // Every saved pixel goes to Name: Name header + compact columns + dividers fill the header row
  const nameHdr = app.layout("id:col-header-name-pane-1")!;
  const savings =
    DEFAULT_COL_TYPE_W - typeHdr.width +
    DEFAULT_COL_SIZE_W - sizeHdr.width +
    DEFAULT_COL_MOD_W - modHdr.width;
  expect(savings).toBeGreaterThan(80);
  expect(nameHdr.x + nameHdr.width).toBeLessThanOrEqual(typeHdr.x);
  expect(typeHdr.x - (nameHdr.x + nameHdr.width)).toBeLessThanOrEqual(8);

  // 9. Single-pane mode restores the standard 8px padding & default widths
  await app.press("Ctrl+K");
  await app.press("Switch to Single-Pane Mode");
  expect(app.shows("id:file-pane-pane-2")).toBe(false);
  const singleMod = app.layout("id:col-header-modified-pane-1")!;
  expect(singleMod.width).toBe(DEFAULT_COL_MOD_W);
  const singleCell = app.layout("id:cell-modified-pane-1-Cargo.toml")!;
  const singleText = app.layout("id:cell-modified-pane-1-Cargo.toml >> text:Today 09:15")!;
  expect(singleText.x - singleCell.x).toBe(8);
});

test("v0.2.01 batch 2: hidden native title bar, guarded caption buttons, and a gliding shared workspace-tab pill", async () => {
  // 1. Window chrome: hidden title bar (keeps WS_CAPTION -> DWM fade / min-max transitions), never frame="none"
  expect(MAIN_WINDOW_CHROME.titleBar.style).toBe("hidden");
  expect(MAIN_WINDOW_CHROME.titleBar.height).toBe(TITLE_BAR_HEIGHT);
  expect("frame" in MAIN_WINDOW_CHROME).toBe(false);
  expect(WORKSPACE_TAB_SLIDE_MS).toBeGreaterThanOrEqual(120);
  expect(WORKSPACE_TAB_SLIDE_MS).toBeLessThanOrEqual(160);

  // 1b. Glide maths: integer frames strictly between the tabs, monotonic, landing at 140ms
  const from = { x: 0, w: 143 };
  const to = { x: 302, w: 112 };
  expect(tabPillFrame(from, to, 0)).toEqual({ x: 0, w: 143, done: false });
  let prevX = 0;
  for (const ms of [16, 33, 50, 66, 83, 100, 116, 133]) {
    const f = tabPillFrame(from, to, ms);
    expect(Number.isInteger(f.x) && Number.isInteger(f.w)).toBe(true);
    expect(f.x).toBeGreaterThan(prevX);
    expect(f.x).toBeLessThanOrEqual(to.x);
    expect(f.w).toBeLessThanOrEqual(from.w);
    expect(f.w).toBeGreaterThanOrEqual(to.w);
    expect(f.done).toBe(false);
    prevX = f.x;
  }
  // ease-out: more than half the distance is covered in the first third of the time
  expect(tabPillFrame(from, to, WORKSPACE_TAB_SLIDE_MS / 3).x).toBeGreaterThan(to.x / 2);
  expect(tabPillFrame(from, to, WORKSPACE_TAB_SLIDE_MS)).toEqual({ x: 302, w: 112, done: true });

  // 2. Headless there are no system caption buttons (titleBar().right === 0): the app's own stay
  expect(systemCaptionButtonsWidth()).toBe(0);
  expect(appDrawsCaptionButtons()).toBe(true);

  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
    clock: {},
  });
  const clock = app.clock!;

  const bar = app.layout("id:app-title-bar")!;
  expect(bar.height).toBe(TITLE_BAR_HEIGHT);
  expect(app.accessibility("id:app-title-bar")?.value).toBe("0");
  expect(app.shows("id:app-caption-buttons")).toBe(true);
  for (const label of ["Minimize", "Maximize", "Close"]) {
    expect(app.accessibility(`id:app-caption-buttons >> label:${label}`)).not.toBeNull();
  }
  // The caption buttons are the bar's last children, flush with its right edge
  const caps = app.layout("id:app-caption-buttons")!;
  expect(caps.x + caps.width).toBe(bar.x + bar.width);
  // Controls inside the native title bar still take their presses (tabs, Settings)
  await app.press("id:workspace-tab-ws-2");
  expect(app.accessibility("id:workspace-tab-accent-ws-2")?.value).toBe("0");
  await clock.runFor(400);

  // 3. One shared pill sits under the active tab and glides (x + width) to the next one
  for (const id of ["ws-3", "ws-1"]) {
    await app.press(`id:workspace-tab-${id}`);
    await clock.runFor(400);
  }
  const track = app.layout("id:workspace-tabs-track")!;
  const slot = (id: string) => app.layout(`id:workspace-tab-slot-${id}`)!;
  const pill = () => app.layout("id:workspace-tab-indicator")!;
  const widthsBefore = ["ws-1", "ws-2", "ws-3"].map((id) => slot(id).width);
  const xsBefore = ["ws-1", "ws-2", "ws-3"].map((id) => slot(id).x);

  expect(pill().x).toBe(slot("ws-1").x);
  expect(pill().width).toBe(slot("ws-1").width);
  expect(app.accessibility("id:workspace-tab-indicator")?.value).toBe(
    `${slot("ws-1").x - track.x},${slot("ws-1").width}`,
  );

  await app.press("id:workspace-tab-ws-3");
  // The target updates at once...
  expect(app.accessibility("id:workspace-tab-indicator")?.value).toBe(
    `${slot("ws-3").x - track.x},${slot("ws-3").width}`,
  );
  // ...and the pill (stepped by tabPillFrame; the harness runs the glide out before a press
  // resolves) lands exactly on the new tab
  await clock.runFor(WORKSPACE_TAB_SLIDE_MS * 2);
  expect(pill().x).toBe(slot("ws-3").x);
  expect(pill().width).toBe(slot("ws-3").width);
  expect(pill().y).toBe(slot("ws-3").y);
  expect(pill().height).toBe(slot("ws-3").height);

  // 4. Switching never changes any tab's width or position
  ["ws-1", "ws-2", "ws-3"].forEach((id, i) => {
    expect(slot(id).width).toBe(widthsBefore[i]);
    expect(slot(id).x).toBe(xsBefore[i]);
  });

  // 5. Custom caption buttons work headless: Maximize toggles to Restore and back
  await app.press("id:app-caption-buttons >> label:Maximize");
  await clock.runFor(50);
  expect(app.accessibility("id:app-caption-buttons >> label:Restore")).not.toBeNull();
  await app.press("id:app-caption-buttons >> label:Restore");
  await clock.runFor(50);
  expect(app.accessibility("id:app-caption-buttons >> label:Maximize")).not.toBeNull();
});

/** Scripted in-process owl-native bridge: answers on a later tick, as the native side would. */
const MOCK_INDEX_STATUS = {
  state: "ready",
  mode: "mft-usn",
  entries: 1234567,
  lastScanMs: 812,
  volumes: [
    { root: "C:\\", mode: "mft-usn", entries: 1234567, lastScanMs: 812, builtAt: 1, deniedDirs: 0 },
  ],
  indexDir: "C:\\Users\\demo\\AppData\\Local\\OwlCommander\\search-index-v1",
  building: false,
  progress: null,
  lastQueryMs: null,
  lastQuerySource: null,
};

function makeMockNativeBridge(opts: { startOk?: boolean; pingOk?: boolean; refuseSend?: boolean } = {}) {
  const log = { started: 0, sent: [] as any[], shutdowns: 0 };
  let onLine: ((line: string) => void) | null = null;
  const emit = (msg: unknown) => onLine?.(typeof msg === "string" ? msg : JSON.stringify(msg));
  const bridge: NativeInProcessBridge = {
    start(cb) {
      log.started++;
      if (opts.startOk === false) return false;
      onLine = cb;
      return true;
    },
    send(requestJson) {
      if (opts.refuseSend) return false;
      const req = JSON.parse(requestJson);
      log.sent.push(req);
      setTimeout(() => {
        if (req.method === "bridge.ping") {
          emit(
            opts.pingOk === false
              ? { id: req.id, ok: false, error: "not ready" }
              : { id: req.id, ok: true, result: { version: "0.2.02", pid: 1, cwd: "C:\Users\demo" } },
          );
        } else if (req.method === "fs.list") {
          emit({
            id: req.id,
            ok: true,
            result: { path: req.params.path, entries: [{ id: `${req.params.path}\a.txt`, name: "a.txt" }] },
          });
        } else if (req.method === "search.index_status") {
          emit({ id: req.id, ok: true, result: MOCK_INDEX_STATUS });
        } else if (req.method === "search.reindex") {
          emit({
            id: req.id,
            ok: true,
            result: {
              started: true,
              alreadyRunning: false,
              taskId: req.params.taskId ?? "search-index-1",
              status: { ...MOCK_INDEX_STATUS, state: "indexing", building: true },
            },
          });
        } else if (req.method === "search.run") {
          emit({
            id: req.id,
            ok: true,
            result: {
              hits: [],
              truncated: false,
              source: "index",
              indexMode: "mft-usn",
              elapsedMs: 3.42,
            },
          });
        } else {
          emit({ id: req.id, ok: false, error: `unknown method ${req.method}` });
        }
      }, 0);
      return true;
    },
    shutdown() {
      log.shutdowns++;
      onLine = null;
    },
  };
  return { bridge, log, emit };
}

test("in-process owl-native transport: connects before spawning, round-trips calls, pushes events, and fails over cleanly", async () => {
  // 1. Discovery on globalThis.__owlNative: module export or direct methods; junk / throwing -> null
  const { bridge: direct } = makeMockNativeBridge();
  expect(resolveInProcessBridge({ OwlNativeBridge: direct })).toBe(direct);
  expect(resolveInProcessBridge(direct)).toBe(direct);
  expect(resolveInProcessBridge({ OwlNativeBridge: { start: 1 } })).toBeNull();
  expect(resolveInProcessBridge(undefined)).toBeNull();
  const throwing = {};
  Object.defineProperty(throwing, "OwlNativeBridge", {
    get() {
      throw new Error("boom");
    },
  });
  expect(resolveInProcessBridge(throwing)).toBeNull();
  expect(resolveInProcessBridge()).toBeNull(); // headless: no __owlNative installed

  // 2. Host gates still win without the test hook (nsh test: NSH_TEST / null dataDir -> mock)
  const gated = makeMockNativeBridge();
  const gatedClient = new OwlBackendClient({ inProcessBridge: () => gated.bridge, allowSpawn: false });
  expect(await gatedClient.connect()).toBe(false);
  expect(gated.log.started).toBe(0);
  expect(gatedClient.transport()).toBe("mock");

  // 3. Live in-process connection: ping round trip, typed calls, pushed events
  const mock = makeMockNativeBridge();
  const client = new OwlBackendClient({
    inProcessBridge: () => mock.bridge,
    bypassHostChecks: true,
    allowSpawn: false,
  });
  expect(await client.connect()).toBe(true);
  expect(client.isLive()).toBe(true);
  expect(client.transport()).toBe("in-process");
  expect(client.resolvedPath()).toBe(IN_PROCESS_BRIDGE_PATH);
  expect(mock.log.started).toBe(1);
  expect(mock.log.sent[0].method).toBe("bridge.ping");
  expect(typeof mock.log.sent[0].id).toBe("number");

  const pong = await client.ping();
  expect(pong.version).toBe("0.2.02");
  const listing = await client.listDir("C:\Users\demo");
  expect(listing.path).toBe("C:\Users\demo");
  expect(listing.entries.map((e: { name: string }) => e.name)).toEqual(["a.txt"]);
  const fsReq = mock.log.sent.find((r) => r.method === "fs.list");
  expect(fsReq.params).toEqual({ path: "C:\Users\demo" });

  const watched: unknown[] = [];
  const tasks: unknown[] = [];
  const offWatch = client.on("watch.changed", (d) => watched.push(d));
  client.on("task.update", (d) => tasks.push(d));
  mock.emit({ event: "watch.changed", data: { paneId: "pane-1", path: "C:\Users\demo" } });
  mock.emit({ event: "task.update", data: { id: "t1", state: "running", progress: 0.5 } });
  mock.emit("   ");
  mock.emit("{not json");
  mock.emit({ id: 99999, ok: true, result: "orphan" });
  expect(watched).toEqual([{ paneId: "pane-1", path: "C:\Users\demo" }]);
  expect(tasks).toEqual([{ id: "t1", state: "running", progress: 0.5 }]);
  offWatch();
  mock.emit({ event: "watch.changed", data: { paneId: "pane-2", path: "D:\\" } });
  expect(watched.length).toBe(1);

  // 4. Error handling: backend error responses reject the call; the transport stays live
  let err = "";
  await client.call("does.not.exist").catch((e: Error) => {
    err = e.message;
  });
  expect(err).toBe("unknown method does.not.exist");
  expect(client.isLive()).toBe(true);

  // 5. Shutdown releases the native bridge and rejects new calls
  client.shutdown();
  expect(mock.log.shutdowns).toBe(1);
  expect(client.isLive()).toBe(false);
  expect(client.transport()).toBe("mock");
  let offline = "";
  await client.call("bridge.ping").catch((e: Error) => {
    offline = e.message;
  });
  expect(offline).toBe("owl-bridge offline");

  // 6. Native declines start / fails ping / refuses send -> no in-process transport (mock here,
  //    owl-bridge.exe candidates in `nsh run`), bridge released when it had started
  for (const variant of [{ startOk: false }, { pingOk: false }, { refuseSend: true }]) {
    const bad = makeMockNativeBridge(variant);
    const c = new OwlBackendClient({
      inProcessBridge: () => bad.bridge,
      bypassHostChecks: true,
      allowSpawn: false,
      pingTimeoutMs: 200,
    });
    expect(await c.connect()).toBe(false);
    expect(c.isLive()).toBe(false);
    expect(c.transport()).toBe("mock");
    expect(bad.log.shutdowns).toBe(variant.startOk === false ? 0 : 1);
  }

  // 7. A lookup hook that throws is treated as "no native bridge"
  const throwingHook = new OwlBackendClient({
    inProcessBridge: () => {
      throw new Error("native module failed to load");
    },
    bypassHostChecks: true,
    allowSpawn: false,
  });
  expect(await throwingHook.connect()).toBe(false);
});

test("v0.2.01 polish: clean LeftDock tabs, bottom-centered New group, crisp Segoe UI & 1:1 icon buckets, and 500ms cursor-following pane tooltips", async () => {
  // 1. Typography puts Segoe UI before Microsoft YaHei UI for crisp Latin glyphs on 96 DPI Windows
  expect(FONT_SANS.indexOf("Segoe UI")).toBeGreaterThanOrEqual(0);
  expect(FONT_SANS.indexOf("Segoe UI")).toBeLessThan(FONT_SANS.indexOf("Microsoft YaHei UI"));

  // 2. Shell icon buckets map 16/20/24/32 natively instead of downscaling 64px to 15-18px
  expect(shellIconBucket(16)).toBe(16);
  expect(shellIconBucket(20)).toBe(20);
  expect(shellIconBucket(24)).toBe(24);
  expect(shellIconBucket(32)).toBe(32);

  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
    clock: {},
  });
  const clock = app.clock!;
  clearActiveTooltip();

  // 3. LeftDock header keeps the shared 36px baseline (no tab strip, no divider)
  const dockScroll = app.layout("id:left-dock-scroll")!;
  const dockHeader = app.layout("id:left-dock-header")!;
  expect(dockHeader.height).toBe(36);

  // 4. One borderless "+ New group" at the bottom-center, below every block
  const btn = app.layout("id:leftdock-new-group")!;
  expect(btn.y).toBeGreaterThan(dockScroll.y + 80);
  const blocksBox = app.layout("id:left-dock-blocks")!;
  expect(btn.y).toBeGreaterThanOrEqual(blocksBox.y + blocksBox.height);
  const btnCenter = btn.x + btn.width / 2;
  const dockCenter = dockScroll.x + dockScroll.width / 2;
  expect(Math.abs(btnCenter - dockCenter)).toBeLessThanOrEqual(4);

  // 5. Pane cursor-following tooltip via real app.hover(): waits 500ms on 1st AND 2nd hover, follows cursor
  const rowA = app.layout("id:center-panes-container >> text:AGENTS.md")!;
  await app.hover("id:center-panes-container >> text:AGENTS.md");
  await clock.runFor(450);
  expect(app.shows("id:pane-cursor-tooltip")).toBe(false);
  await clock.runFor(80);
  expect(app.shows("id:pane-cursor-tooltip")).toBe(true);
  expect(app.shows("id:pane-cursor-tooltip >> text:AGENTS.md")).toBe(true);
  const tipA = app.layout("id:pane-cursor-tooltip")!;
  expect(tipA.y).toBeGreaterThanOrEqual(rowA.y + rowA.height / 2);

  // Move pointer directly onto a second row: hides first tip and STILL waits full 500ms (no 300ms warm-up skip)
  const rowB = app.layout("id:center-panes-container >> text:Cargo.toml")!;
  await app.hover("id:center-panes-container >> text:Cargo.toml");
  expect(app.shows("id:pane-cursor-tooltip")).toBe(false);
  await clock.runFor(450);
  expect(app.shows("id:pane-cursor-tooltip")).toBe(false);
  await clock.runFor(80);
  expect(app.shows("id:pane-cursor-tooltip")).toBe(true);
  expect(app.shows("id:pane-cursor-tooltip >> text:Cargo.toml")).toBe(true);
  const tipB = app.layout("id:pane-cursor-tooltip")!;
  expect(tipB.y).toBeGreaterThan(tipA.y);
  expect(tipB.y).toBeGreaterThanOrEqual(rowB.y + rowB.height / 2);
});

test("cards & startup: shared 5px card surface with 1-2px bottom-right shadow, stripe-free Preview cards, and bootstrap-gated window opening", async () => {
  // 1. Shared card surface: Rounded -> 5px + shadow, Square -> 0px + no shadow; always 1px border
  const prevRounded = roundedCorners();
  const prevMode = colorMode();
  roundedCorners.set(true);
  colorMode.set("light");
  expect(studioCardShadow()).toBe(CARD_SHADOW_LIGHT);
  expect(cardSurfaceStyle()).toMatchObject({ borderWidth: 1, borderRadius: 5, boxShadow: CARD_SHADOW_LIGHT });
  colorMode.set("dark");
  expect(studioCardShadow()).toBe(CARD_SHADOW_DARK);
  expect(CARD_SHADOW_LIGHT).toBe("1px 2px 3px rgba(15,23,42,0.08)");
  expect(CARD_SHADOW_DARK).toBe("1px 2px 4px rgba(0,0,0,0.28)");
  roundedCorners.set(false);
  expect(studioCardShadow()).toBeUndefined();
  expect(cardSurfaceStyle()).toMatchObject({ borderWidth: 1, borderRadius: 0 });
  expect(cardSurfaceStyle().boxShadow).toBeUndefined();
  roundedCorners.set(prevRounded);
  colorMode.set(prevMode);
  expect(DOCK_CARD_INSET).toEqual({ left: 1, right: 2, bottom: 2 });

  // 2. Window placement: the primary display's work area (whole points), else centered 1440x900
  const fakeDisplay = (primary: boolean, x: number, y: number, w: number, h: number) =>
    ({
      id: `d${x}`,
      primary,
      name: "",
      scaleFactor: 1,
      cutouts: [],
      bounds: { origin: { x, y }, size: { width: w, height: h + 48 } },
      visibleBounds: { origin: { x, y }, size: { width: w, height: h } },
    }) as Parameters<typeof initialWindowPlacement>[0] extends readonly (infer D)[] | null | undefined ? D : never;
  expect(
    initialWindowPlacement([fakeDisplay(false, -1920, 0, 1920, 1032), fakeDisplay(true, 0, 0, 2560.5, 1392.4)]),
  ).toEqual({ size: { width: 2560, height: 1392 }, position: { x: 0, y: 0 } });
  expect(initialWindowPlacement([])).toEqual({ size: { ...FALLBACK_WINDOW_SIZE }, position: "center" });
  expect(initialWindowPlacement(null).position).toBe("center");

  // 3. Startup gate: synchronous in tests / mock; desktop waits for bootstrap, bounded by a timeout
  let mockRuns = 0;
  await beginStartup({ live: false, bootstrap: async () => void mockRuns++ });
  expect(startupReady()).toBe(true);
  expect(mockRuns).toBe(1);
  // Default host check in `nsh test` (NSH_TEST / null dataDir) is not live: opens at once
  const defaultGate = beginStartup({ bootstrap: async () => {} });
  expect(startupReady()).toBe(true);
  await defaultGate;

  let release: () => void = () => {};
  const gate = beginStartup({ live: true, bootstrap: () => new Promise<void>((r) => (release = r)) });
  expect(startupReady()).toBe(false);
  release();
  await gate;
  expect(startupReady()).toBe(true);

  const hung = beginStartup({ live: true, timeoutMs: 30, bootstrap: () => new Promise<void>(() => {}) });
  expect(startupReady()).toBe(false);
  await hung;
  expect(startupReady()).toBe(true);

  const failing = beginStartup({ live: true, bootstrap: () => Promise.reject(new Error("bridge down")) });
  await failing;
  expect(startupReady()).toBe(true);
  expect(STARTUP_READY_TIMEOUT_MS).toBeLessThanOrEqual(2000);

  // 4. In the app (headless => window open immediately): Preview cards, no stripe, radius per mode
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  expect(app.shows("id:center-panes-container")).toBe(true);
  await app.press("id:center-panes-container >> text:Cargo.toml");
  const rd = app.layout("id:right-dock-container")!;
  const cardsBox = app.layout("id:preview-cards")!;
  const hero = app.layout("id:preview-hero-card")!;
  const heroRow = app.layout("id:preview-hero-row")!;
  const content = app.layout("id:preview-content-card")!;
  const meta = app.layout("id:preview-metadata-table")!;
  // No colored vertical stripe: the hero content starts right after the card's 1px border
  expect(heroRow.x - hero.x).toBe(1);
  expect(hero.x + hero.width - (heroRow.x + heroRow.width)).toBe(1);
  // Cards share the same 1px-left / 2px-right inset and are 4px apart
  for (const card of [hero, content, meta]) {
    expect(card.x - cardsBox.x).toBe(DOCK_CARD_INSET.left);
    expect(cardsBox.x + cardsBox.width - (card.x + card.width)).toBe(DOCK_CARD_INSET.right);
  }
  expect(content.y - (hero.y + hero.height)).toBe(4);
  expect(rd.y + rd.height - (meta.y + meta.height)).toBe(DOCK_CARD_INSET.bottom);
  for (const id of ["preview-hero-card", "preview-content-card", "preview-metadata-table", "leftdock-pinned-section"]) {
    expect(app.accessibility(`id:${id}`)?.value).toBe("0");
  }
  await app.press("Settings");
  await app.press("id:setting-corner-style-rounded");
  await app.keyboard.press("Escape");
  for (const id of ["preview-hero-card", "preview-content-card", "preview-metadata-table", "leftdock-pinned-section"]) {
    expect(app.accessibility(`id:${id}`)?.value).toBe("5");
  }
  await app.press("Settings");
  await app.press("id:setting-corner-style-square");
  await app.keyboard.press("Escape");
  expect(app.accessibility("id:preview-hero-card")?.value).toBe("0");
});

test("instant search index: index_status / reindex wiring, badge + count + latency strip, Rebuild Index, and 5px/0px strip layout", async () => {
  // 1. Pure helpers: badge per source/state, locale-free counts, integer-or-1dp latency
  const base = mockSearchIndexStatus({});
  expect(base.state).toBe("empty");
  expect(searchIndexBadge(base).label).toBe("Not indexed");
  expect(searchIndexBadge({ ...base, state: "ready", mode: "mft-usn" }).label).toBe("MFT+USN");
  expect(searchIndexBadge({ ...base, state: "ready", mode: "fast-scan" }).label).toBe("Fast Scan");
  expect(searchIndexBadge({ ...base, state: "ready", mode: "mixed" }).label).toBe("MFT+USN + Fast Scan");
  expect(searchIndexBadge({ ...base, state: "indexing", building: true, mode: "fast-scan" }).label).toBe("Indexing...");
  expect(formatCount(1234567)).toBe("1,234,567");
  expect(formatCount(999)).toBe("999");
  expect(formatLatencyMs(3.42)).toBe("3.4 ms");
  expect(formatLatencyMs(128.6)).toBe("129 ms");

  // 2. MockFs parity: deterministic non-elevated Fast Scan status counting every mock entry
  const mockStatus = mockSearchIndexStatus(INITIAL_DIRS);
  // Only drive-letter trees are indexed; trash:// sftp:// archive:// virtual trees are not.
  const total = Object.entries(INITIAL_DIRS)
    .filter(([dir]) => /^[A-Za-z]:/.test(dir))
    .reduce((n, [, list]) => n + list.length, 0);
  expect(Object.keys(INITIAL_DIRS).some((dir) => !/^[A-Za-z]:/.test(dir))).toBe(true);
  expect(mockStatus.state).toBe("ready");
  expect(mockStatus.mode).toBe("fast-scan");
  expect(mockStatus.entries).toBe(total);
  expect(mockStatus.volumes.every((v) => /^[A-Z]:\\$/.test(v.root))).toBe(true);
  expect(mockStatus.volumes.every((v) => v.fallbackReason?.includes("not elevated"))).toBe(true);
  expect(mockStatus.volumes.map((v) => v.root)).toEqual([...mockStatus.volumes.map((v) => v.root)].sort());

  // 3. Typed client wiring over the in-process transport
  const mock = makeMockNativeBridge();
  const client = new OwlBackendClient({
    inProcessBridge: () => mock.bridge,
    bypassHostChecks: true,
    allowSpawn: false,
  });
  expect(await client.connect()).toBe(true);
  const st = await client.searchIndexStatus();
  expect(st.mode).toBe("mft-usn");
  expect(st.entries).toBe(1234567);
  expect(mock.log.sent.find((r) => r.method === "search.index_status").params).toEqual({});
  const re = await client.searchReindex(["C:\\", "D:\\"], "idx-1");
  expect(re.started).toBe(true);
  expect(re.status.building).toBe(true);
  expect(mock.log.sent.find((r) => r.method === "search.reindex").params).toEqual({
    roots: ["C:\\", "D:\\"],
    taskId: "idx-1",
  });
  await client.searchReindex();
  expect(mock.log.sent.filter((r) => r.method === "search.reindex")[1].params).toEqual({ roots: [] });
  const run = await client.runSearch({ roots: ["C:\\"], query: "report", useIndex: true });
  expect(run.source).toBe("index");
  expect(run.elapsedMs).toBe(3.42);
  expect(mock.log.sent.find((r) => r.method === "search.run").params.useIndex).toBe(true);
  const progress: unknown[] = [];
  client.on("search.index_progress", (d) => progress.push(d));
  mock.emit({ event: "search.index_progress", data: { root: "C:\\", indexed: 50000, elapsedMs: 250 } });
  expect(progress).toEqual([{ root: "C:\\", indexed: 50000, elapsedMs: 250 }]);
  client.shutdown();

  // 4. Mock-mode state actions keep the strip deterministic
  await refreshSearchIndexStatus();
  expect(searchIndexStatus().mode).toBe("fast-scan");
  expect(await rebuildSearchIndex()).toBe(true);
  expect(searchIndexStatus().state).toBe("ready");
  expect(searchIndexStatus().building).toBe(false);

  // 5. Search overlay renders the index strip and a real latency readout
  //    (the app runs in its own module context, so assert through the UI only)
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.keyboard.press("Control+f");
  expect(app.shows("id:multi-search-input")).toBe(true);
  expect(app.shows("id:search-index-strip")).toBe(true);
  expect(app.shows("id:search-index-badge")).toBe(true);
  expect(app.texts()).toContain("Fast Scan");
  expect(app.texts()).toContain(`${formatCount(searchIndexStatus().entries)} indexed`);
  expect(app.texts()).toContain("Query — ms");

  await app.type("id:multi-search-input", "AGENTS");
  await app.submit("id:multi-search-input");
  expect(app.texts()).toContain("AGENTS.md");
  expect(app.texts().some((tx: string) => /^Query \d+(\.\d)? ms · Index$/.test(tx))).toBe(true);

  await app.press("id:search-rebuild-index");
  expect(app.texts()).toContain("Fast Scan");
  expect(app.shows("id:search-index-scan")).toBe(true);
  // Elevate / MFT Index is offered while no indexed volume reads the $MFT
  // (mock mirrors a non-elevated Fast Scan); it is never pressed implicitly.
  expect(app.shows("id:search-elevate-index")).toBe(true);
  expect(app.texts()).toContain("Elevate / MFT Index");

  // 6. Layout invariants: integer 30px strip, no overlap with the query area or results header,
  //    badge/button vertically inside the strip, 0px (Square) vs 5px (Rounded) badge radius.
  const strip = app.layout("id:search-index-strip")!;
  const input = app.layout("id:multi-search-input")!;
  const badge = app.layout("id:search-index-badge")!;
  const rebuild = app.layout("id:search-rebuild-index")!;
  const latency = app.layout("id:search-query-latency")!;
  expect(strip.height).toBe(30);
  for (const v of [strip.x, strip.y, strip.width, badge.x, badge.y, badge.height, rebuild.y, rebuild.height]) {
    expect(Number.isInteger(v)).toBe(true);
  }
  expect(input.y + input.height).toBeLessThanOrEqual(strip.y);
  expect(badge.y).toBeGreaterThanOrEqual(strip.y);
  expect(badge.y + badge.height).toBeLessThanOrEqual(strip.y + strip.height);
  expect(rebuild.y + rebuild.height).toBeLessThanOrEqual(strip.y + strip.height);
  const elevate = app.layout("id:search-elevate-index")!;
  expect(latency.x + latency.width).toBeLessThanOrEqual(elevate.x);
  expect(elevate.x + elevate.width).toBeLessThanOrEqual(rebuild.x);
  expect(elevate.y + elevate.height).toBeLessThanOrEqual(strip.y + strip.height);
  expect(latency.x + latency.width).toBeLessThanOrEqual(rebuild.x);
  expect(rebuild.x + rebuild.width).toBeLessThanOrEqual(strip.x + strip.width);

  expect(app.accessibility("id:search-index-badge")?.value).toBe("0");
  await app.keyboard.press("Escape");
  expect(app.shows("id:search-index-strip")).toBe(false);

  await app.press("Settings");
  await app.press("id:setting-corner-style-rounded");
  await app.keyboard.press("Escape");
  await app.keyboard.press("Control+f");
  expect(app.accessibility("id:search-index-badge")?.value).toBe("5");
  const roundedStrip = app.layout("id:search-index-strip")!;
  expect(roundedStrip.height).toBe(30);
  expect(app.layout("id:search-index-badge")!.y + app.layout("id:search-index-badge")!.height).toBeLessThanOrEqual(
    roundedStrip.y + roundedStrip.height,
  );
  await app.keyboard.press("Escape");
  await app.press("Settings");
  await app.press("id:setting-corner-style-square");
  await app.keyboard.press("Escape");
});

test("system modules: Files / Task Manager / Disk Scanner pane modes, End Task confirmation, treemap drill-down + delete, and StatusBar telemetry", async () => {
  // 1. Squarified treemap: integer, in-bounds, non-overlapping, area-preserving
  const rects = layoutTreemap([50, 30, 0, 20], 200, 100);
  expect(rects.map((r) => r.index).sort()).toEqual([0, 1, 3]);
  let area = 0;
  for (const r of rects) {
    for (const v of [r.x, r.y, r.w, r.h]) expect(Number.isInteger(v)).toBe(true);
    expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= 200 && r.y + r.h <= 100).toBe(true);
    area += r.w * r.h;
  }
  expect(area).toBe(200 * 100);
  for (const a of rects) {
    for (const b of rects) {
      if (a === b) continue;
      const overlap =
        a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap).toBe(false);
    }
  }
  const big = rects.find((r) => r.index === 0)!;
  expect(Math.abs(big.w * big.h - 10000)).toBeLessThanOrEqual(200);
  expect(layoutTreemap([0, 0], 100, 100)).toEqual([]);
  expect(layoutTreemap([5], 0, 10)).toEqual([]);

  // 2. Process filter/sort + rate formatting + mock disk scan shape
  const procs = mockProcesses();
  expect(filterSortProcesses(procs, "", "mem", true)[0].name).toBe("Code.exe");
  expect(filterSortProcesses(procs, "", "name", false)[0].name).toBe("cargo.exe");
  expect(filterSortProcesses(procs, "4400", "cpu", true).map((p) => p.name)).toEqual(["cargo.exe"]);
  expect(filterSortProcesses(procs, "windows system32", "cpu", true).map((p) => p.name)).toEqual(["notepad.exe"]);
  expect(procs.filter((p) => p.critical).map((p) => p.pid)).toEqual([4, 812]);
  expect(formatRate(null)).toBe("—");
  expect(formatRate(512)).toBe("512 B/s");
  expect(formatRate(1536)).toBe("1.5 KB/s");
  expect(formatRate(2 * 1024 * 1024)).toBe("2.0 MB/s");
  const scan = mockDiskScan(INITIAL_DIRS, "D:\\Projects\\OwlCommander", "s1");
  const kids = scan.tree.children!;
  expect(scan.totalBytes).toBe(kids.reduce((n, c) => n + c.sizeBytes, 0));
  expect(kids.map((c) => c.sizeBytes)).toEqual([...kids.map((c) => c.sizeBytes)].sort((a, b) => b - a));
  const appNsh = kids.find((c) => c.name === "app-nsh")!;
  expect(appNsh.isDir).toBe(true);
  expect(Array.isArray(appNsh.children)).toBe(true);

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });

  // 3. StatusBar telemetry: deterministic mock values, no polling timers in nsh test
  expect(app.shows("id:statusbar-telemetry")).toBe(true);
  expect(app.texts()).toContain("CPU 12.5%");
  expect(app.texts()).toContain("RAM 6.0/16.0 GB");
  expect(app.texts()).toContain("Disk ↓2.0 MB/s ↑512.0 KB/s");
  expect(app.texts()).toContain("Net ↓128.0 KB/s ↑32.0 KB/s");
  const tele = app.layout("id:statusbar-telemetry")!;
  expect(Number.isInteger(tele.x) && Number.isInteger(tele.width)).toBe(true);

  // 4. Files -> Task Manager through the pathbar mode menu; the other pane stays Files
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-tasks-pane-1");
  expect(app.shows("id:task-manager-pane-1")).toBe(true);
  expect(app.shows("id:file-pane-pathbar-pane-1")).toBe(false);
  expect(app.shows("id:file-pane-pathbar-pane-2")).toBe(true);
  expect(app.accessibility("id:pane-mode-seg-tasks-pane-1")?.value).toBe("active");
  expect(app.texts()).toContain("cargo.exe");
  expect(app.texts()).toContain("11 processes");

  // Sortable columns
  expect(app.accessibility("id:task-sort-cpu-pane-1")?.value).toBe("desc");
  await app.press("id:task-sort-name-pane-1");
  expect(app.accessibility("id:task-sort-name-pane-1")?.value).toBe("asc");
  await app.press("id:task-sort-name-pane-1");
  expect(app.accessibility("id:task-sort-name-pane-1")?.value).toBe("desc");

  // Protected processes cannot be ended (no confirmation appears)
  await app.press("id:task-row-4");
  await app.press("id:task-end-pane-1");
  expect(app.shows("id:task-end-confirm")).toBe(false);

  // End Task asks first: Cancel keeps it, confirm ends it
  await app.type("id:task-filter-pane-1", "note");
  expect(app.texts()).toContain("1 processes");
  await app.press("id:task-row-5012");
  await app.press("id:task-end-pane-1");
  expect(app.shows("id:task-end-confirm")).toBe(true);
  expect(app.texts()).toContain("End notepad.exe (5012)? Unsaved data in it will be lost.");
  await app.press("id:task-end-confirm-no");
  expect(app.shows("id:task-end-confirm")).toBe(false);
  expect(app.shows("id:task-row-5012")).toBe(true);
  await app.press("id:task-end-pane-1");
  await app.press("id:task-end-confirm-yes");
  expect(app.shows("id:task-row-5012")).toBe(false);
  expect(app.texts()).toContain("0 processes");
  await app.clear("id:task-filter-pane-1");

  // 5. Task Manager -> Disk Scanner via the segmented switcher
  await app.press("id:pane-mode-seg-diskscan-pane-1");
  expect(app.shows("id:disk-scan-pane-1")).toBe(true);
  expect(app.shows("id:task-manager-pane-1")).toBe(false);
  expect(app.texts()).toContain("D:\\Projects\\OwlCommander");
  expect(app.shows("id:treemap-tile-owl-v0.1.0.zip")).toBe(true);
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(true);
  const canvas = app.layout("id:treemap-pane-1")!;
  const tile = app.accessibility("id:treemap-tile-owl-v0.1.0.zip")!.value!.split(",").map(Number);
  for (const v of tile) expect(Number.isInteger(v)).toBe(true);
  expect(tile[0] + tile[2]).toBeLessThanOrEqual(Math.ceil(canvas.width));
  expect(tile[1] + tile[3]).toBeLessThanOrEqual(Math.ceil(canvas.height));

  // Selecting a tile shows stats; permanent delete asks, then routes through the delete path
  await app.press("id:treemap-tile-owl-v0.1.0.zip");
  expect(app.texts().some((tx: string) => tx.startsWith("owl-v0.1.0.zip · "))).toBe(true);
  await app.press("id:treemap-delete-pane-1");
  expect(app.shows("id:treemap-delete-confirm")).toBe(true);
  await app.press("id:treemap-delete-confirm-no");
  expect(app.shows("id:treemap-tile-owl-v0.1.0.zip")).toBe(true);
  await app.press("id:treemap-delete-pane-1");
  await app.press("id:treemap-delete-confirm-yes");
  expect(app.shows("id:treemap-delete-confirm")).toBe(false);
  expect(app.shows("id:treemap-tile-owl-v0.1.0.zip")).toBe(false);

  // Drill into a folder, then back up
  await app.press("id:treemap-tile-app-nsh");
  await app.press("id:treemap-drill-pane-1");
  expect(app.texts()).toContain("D:\\Projects\\OwlCommander\\app-nsh");
  expect(app.shows("id:treemap-tile-App.tsx")).toBe(true);
  await app.press("id:disk-scan-up-pane-1");
  expect(app.texts()).toContain("D:\\Projects\\OwlCommander");
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(true);

  // 6. Back to Files restores the listing (mode never changed the path)
  await app.press("id:pane-mode-seg-files-pane-1");
  expect(app.shows("id:file-pane-pathbar-pane-1")).toBe(true);
  expect(app.shows("id:disk-scan-pane-1")).toBe(false);
  expect(app.texts()).toContain("AGENTS.md");
});

test("remote providers & peer transfer: scheme URLs, default-port switching, scheme-appropriate auth, password-free bookmarks, and tailcat share/connect", async () => {
  // 1. Scheme detection, URL building and remote path helpers
  expect(remoteSchemeOf("ftpes://h/")).toBe("ftpes");
  expect(remoteSchemeOf("dav://h/")).toBe("webdav");
  expect(remoteSchemeOf("ssh://u@h/")).toBe("sftp");
  expect(remoteSchemeOf("\\\\nas\\media")).toBe("smb");
  expect(remoteSchemeOf("\\\\?\\C:\\x")).toBe(null);
  expect(remoteSchemeOf("https://example.com")).toBe(null);
  expect(isRemoteUrl("webdavs://h/x")).toBe(true);
  expect(isRemoteUrl("smb://nas/share")).toBe(false);
  expect(detectProvider("ftp://mirror.example.org/pub")).toBe("sftp");
  expect(detectProvider("\\\\nas\\media")).toBe("local");
  expect(buildRemoteUrl({ scheme: "ftps", user: "bob", host: "h", port: 990, remotePath: "/pub" })).toBe("ftps://bob@h/pub");
  expect(buildRemoteUrl({ scheme: "ftp", user: "", host: "h", port: 2121, remotePath: "pub" })).toBe("ftp://h:2121/pub");
  expect(buildRemoteUrl({ scheme: "smb", user: "", host: "nas", port: 445, remotePath: "/media/Movies" })).toBe("\\\\nas\\media\\Movies");
  expect(buildRemoteUrl({ user: "u", host: "h", port: 22, remotePath: "/" })).toBe("sftp://u@h/");
  expect(defaultRemotePort("webdavs")).toBe(443);
  expect(defaultRemotePort("ftps")).toBe(990);
  expect(joinPath("webdav://h/dav", "a b.txt")).toBe("webdav://h/dav/a b.txt");
  expect(upPath("ftp://u@h/pub/x")).toBe("ftp://u@h/pub");
  expect(upPath("ftp://u@h/pub")).toBe("ftp://u@h/");
  expect(leafName("ftp://u@h/pub/x/")).toBe("x");
  expect(pathSegments("webdavs://h:8443/a/b").map((sg) => sg.label)).toEqual(["webdavs://h:8443", "a", "b"]);
  expect(remoteBadge("ftpes")).toBe("FTP");
  expect(remoteBadge("webdavs")).toBe("DAV");
  expect(remoteBadge(undefined)).toBe("SSH");
  expect(isTailcatAddress(MOCK_TAILCAT.shareAddress)).toBe(true);
  expect(isTailcatAddress("tcp")).toBe(false);
  expect(isTailcatAddress("--bind=0.0.0.0")).toBe(false);

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });

  // 2. Server tab: SFTP default shows key auth, no password field
  await app.press("Remote / SFTP");
  expect(app.texts()).toContain("Remote Connection");
  expect(app.accessibility("id:remote-tab-server")?.value).toBe("active");
  expect(app.accessibility("id:remote-scheme-sftp")?.value).toBe("active");
  expect(app.shows("id:remote-key")).toBe(true);
  expect(app.shows("id:remote-password")).toBe(false);
  expect(app.value("id:remote-port")).toBe("22");
  for (const sc of ["sftp", "ftp", "ftps", "ftpes", "webdav", "webdavs", "smb"]) {
    const l = app.layout(`id:remote-scheme-${sc}`)!;
    expect(Number.isInteger(l.x) && Number.isInteger(l.width) && Number.isInteger(l.height)).toBe(true);
  }

  // Default-port switching: 22 -> 990 -> 21; a custom port is kept
  await app.press("id:remote-scheme-ftps");
  expect(app.accessibility("id:remote-scheme-ftps")?.value).toBe("active");
  expect(app.accessibility("id:remote-scheme-sftp")?.value).toBe("inactive");
  expect(app.value("id:remote-port")).toBe("990");
  expect(app.shows("id:remote-password")).toBe(true);
  expect(app.shows("id:remote-key")).toBe(false);
  await app.press("id:remote-scheme-ftpes");
  expect(app.value("id:remote-port")).toBe("21");
  await app.clear("id:remote-port");
  await app.type("id:remote-port", "2121");
  await app.press("id:remote-scheme-webdavs");
  expect(app.value("id:remote-port")).toBe("2121");
  await app.clear("id:remote-port");
  await app.type("id:remote-port", "21");
  await app.press("id:remote-scheme-webdavs");
  await app.press("id:remote-scheme-ftp");
  expect(app.value("id:remote-port")).toBe("21");

  // SMB: anonymous allowed, share path required, opens as UNC
  await app.press("id:remote-scheme-smb");
  expect(app.value("id:remote-port")).toBe("445");
  expect(app.texts()).toContain(
    "Leave user empty for guest / current Windows credentials. Opens as a UNC path.",
  );

  // FTPS: password field is masked, kept session-only, never written to storage
  await app.press("id:remote-scheme-ftps");
  expect(app.value("id:remote-port")).toBe("990");
  expect(app.texts()).toContain("Passwords stay in memory for this session only and are never saved.");
  await app.clear("id:remote-host");
  await app.type("id:remote-host", "files.example.com");
  await app.clear("id:remote-user");
  await app.type("id:remote-user", "bob");
  await app.clear("id:remote-path");
  await app.type("id:remote-path", "/pub");
  await app.type("id:remote-password", "S3cret-Pa55");
  await app.press("id:remote-test");
  expect(app.texts()).toContain("FTPS handshake OK (files.example.com:990)");
  await app.press("id:remote-save-bookmark");
  expect(app.texts()).toContain("FTPS · bob@files.example.com:990");
  await app.press("id:remote-connect");
  expect(app.texts()).not.toContain("Remote Connection");
  expect(app.texts()).toContain("FTPS Remote Session — ftps://bob@files.example.com/pub");
  const stored = JSON.stringify(app.storage());
  expect(stored.includes("S3cret-Pa55")).toBe(false);

  // 3. Peer Transfer tab: share (RO default, RW toggle), copy, stop
  await app.press("Remote / SFTP");
  await app.press("id:remote-tab-peer");
  expect(app.shows("id:peer-transfer")).toBe(true);
  expect(app.accessibility("id:remote-tab-peer")?.value).toBe("active");
  expect(app.texts()).not.toContain("tailcat.exe not found. Place it in the tools folder next to OwlCommander.");
  expect((app.value("id:peer-share-dir") ?? "").length).toBeGreaterThan(0);
  await app.clear("id:peer-share-dir");
  await app.type("id:peer-share-dir", "D:\\Projects\\OwlCommander");
  expect(app.accessibility("id:peer-share-ro")?.value).toBe("active");
  await app.press("id:peer-share-rw");
  expect(app.accessibility("id:peer-share-rw")?.value).toBe("active");
  await app.press("id:peer-share-start");
  expect(app.shows("id:peer-share-address")).toBe(true);
  expect(app.texts()).toContain(MOCK_TAILCAT.shareAddress);
  expect(app.texts()).toContain(
    "Sharing D:\\Projects\\OwlCommander (read-write). Treat the address like a password.",
  );
  expect(app.shows("id:peer-share-start")).toBe(false);
  await app.press("id:peer-share-copy");
  await app.press("id:peer-share-stop");
  expect(app.shows("id:peer-share-address")).toBe(false);
  expect(app.shows("id:peer-share-start")).toBe(true);

  // Connect: invalid address is rejected inline; a tc… address opens the peer in the other pane
  await app.type("id:peer-address", "not-an-address");
  await app.press("id:peer-connect");
  expect(app.shows("id:peer-error")).toBe(true);
  expect(app.texts()).toContain("Not a tailcat address (expected tc…)");
  await app.clear("id:peer-address");
  await app.type("id:peer-address", MOCK_TAILCAT.shareAddress);
  await app.press("id:peer-connect");
  expect(app.shows("id:peer-transfer")).toBe(false);
  expect(app.texts()).toContain("peer-notes.txt");
  expect(app.texts()).toContain("Holiday Photos");
});

test("v0.2.01 polish 2: card-style workspace tabs, mode-invariant dock spacing, centered resize lines, aligned card bottoms, borderless Preview header, and host appearance sync", async () => {
  // 1. Handle geometry: the 1px line splits every visible card-to-card gap evenly
  expect(DOCK_VISIBLE_GAP % 2).toBe(1);
  const half = (DOCK_VISIBLE_GAP - 1) / 2;
  for (const [lead, trail] of [[2, 0], [0, 1], [0, 0], [1, 2]]) {
    const g = dockHandleGeometry(lead, trail);
    expect(lead + g.lineOffset).toBe(half);
    expect(g.thickness - g.lineOffset - 1 + trail).toBe(half);
  }

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.keyboard.press("alt+f7"); // show the BottomDock so its handle is measured too

  type Snapshot = Record<string, { x: number; y: number; width: number; height: number }>;
  const snap = (): Snapshot => {
    const out: Snapshot = {};
    for (const id of [
      "left-dock-container",
      "center-panes-container",
      "right-dock-container",
      "bottom-dock-container",
      "sidebar-resize-handle",
      "preview-resize-handle",
      "bottom-resize-handle",
    ]) {
      out[id] = app.layout(`id:${id}`)!;
    }
    return out;
  };

  const checkMode = (radius: number) => {
    // Workspace tab pill = the pane card surface: same radius, 1px border, same shadow
    // (`radius|border|shadow` signature of the shared card surface)
    const pill = app.accessibility("id:workspace-tab-indicator")!.description!;
    const center = app.accessibility("id:center-panes-container")!.description!;
    expect(pill).toBe(center);
    const [r, b, shadow] = pill.split("|");
    expect(Number(r)).toBe(radius);
    expect(Number(b)).toBe(1);
    expect(shadow !== "none").toBe(radius > 0);
    const pillBox = app.layout("id:workspace-tab-indicator")!;
    const bar = app.layout("id:app-title-bar")!;
    expect(pillBox.height).toBe(28);
    expect(pillBox.y).toBeGreaterThanOrEqual(bar.y + 4);
    expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(bar.y + bar.height - 4);

    // Preview header has no bottom divider
    expect(app.accessibility("id:preview-pane-header")?.description).toBe("no-divider");

    // LeftDock card | line | center pane: equal space on both sides of the 1px line
    const leftCard = app.layout("id:leftdock-remote-section")!;
    const centerBox = app.layout("id:center-panes-container")!;
    const lLine = app.layout("id:sidebar-resize-handle-line")!;
    expect(lLine.width).toBe(1);
    expect(lLine.x - (leftCard.x + leftCard.width)).toBe(half);
    expect(centerBox.x - (lLine.x + 1)).toBe(half);

    // center pane | line | Preview card
    const heroCard = app.layout("id:preview-hero-card")!;
    const rLine = app.layout("id:preview-resize-handle-line")!;
    expect(rLine.x - (centerBox.x + centerBox.width)).toBe(half);
    expect(heroCard.x - (rLine.x + 1)).toBe(half);

    // center pane / BottomDock: line centered in the vertical gap
    const bLine = app.layout("id:bottom-resize-handle-line")!;
    const bottomDock = app.layout("id:bottom-dock-container")!;
    expect(bLine.height).toBe(1);
    expect(bLine.y - (centerBox.y + centerBox.height)).toBe(half);
    expect(bottomDock.y - (bLine.y + 1)).toBe(half);

    // Split center panes: a 1px divider that is the whole gap (trivially centered)
    const split = app.layout("id:split-resize-handle-split-1")!;
    const splitLine = app.layout("id:split-resize-handle-split-1-line")!;
    const bar1 = app.layout("id:file-pane-pathbar-pane-1")!;
    const bar2 = app.layout("id:file-pane-pathbar-pane-2")!;
    expect(split.width).toBe(1);
    expect(splitLine.x).toBe(split.x);
    expect(bar1.x + bar1.width).toBe(split.x);
    expect(bar2.x).toBe(split.x + 1);

    // Bottom edges: center pane, Preview's docked Location card and the dock scroll
    // (minus its 2px shadow inset) share one baseline
    const meta = app.layout("id:preview-metadata-table")!;
    const leftScroll = app.layout("id:left-dock-scroll")!;
    const baseline = centerBox.y + centerBox.height;
    expect(meta.y + meta.height).toBe(baseline);
    expect(leftScroll.y + leftScroll.height - 2).toBe(baseline);
    const leftDock = app.layout("id:left-dock-container")!;
    const rightDock = app.layout("id:right-dock-container")!;
    expect(leftDock.y + leftDock.height).toBe(rightDock.y + rightDock.height);
  };

  // 2. Square mode (default)
  checkMode(0);
  const square = snap();

  // 3. Rounded mode: only radius + shadow change — every box keeps its exact geometry
  await app.press("label:Theme Palette");
  await app.press("Rounded");
  await app.keyboard.press("Escape");
  checkMode(5);
  expect(snap()).toEqual(square);
  await app.press("label:Theme Palette");
  await app.press("Square");
  await app.keyboard.press("Escape");

  // 4. Host appearance follows OwlCommander's theme (caption buttons readable on dark chrome),
  //    and is not reverted when the OS theme changes underneath it
  expect(app.accessibility("id:owl-app-root")?.value).toBe("light");
  await app.press("Toggle Dark / Light Mode");
  expect(app.accessibility("id:owl-app-root")?.value).toBe("dark");
  await app.setColorScheme("light");
  expect(app.accessibility("id:owl-app-root")?.value).toBe("dark");
  await app.press("Toggle Dark / Light Mode");
  expect(app.accessibility("id:owl-app-root")?.value).toBe("light");
});

test("v0.2.01 WizTree $MFT disk scan & Task Manager tree: tree rules, subtree totals, heat ranks, End Process Tree, Tree/Treemap/Split, metrics, filter and explicit elevation", async () => {
  // 1. Process tree rules (decision 0064 §4) on the deterministic mock tree
  const procs = mockProcesses();
  const tree = buildProcessTree(procs);
  expect(tree.roots).toEqual([4, 1024, 2048, 3120, 5012, 6000]);
  expect(tree.children.get(4)).toEqual([812]);
  expect(tree.children.get(3120)).toEqual([3300]);
  expect(tree.parentOf.get(4410)).toBe(4400);
  expect(tree.parentOf.get(2048)).toBe(null); // explorer.exe children stand as roots
  expect(tree.parentOf.get(1024)).toBe(null); // parent gone
  expect(tree.parentOf.get(6000)).toBe(null); // stale PPID: parent started after it
  const agg = aggregateProcessTree(procs, tree);
  expect(agg.get(3120)!.cpu).toBe(63.8);
  expect(agg.get(3120)!.threads).toBe(58 + 24 + 12 + 18 + 9);
  expect(agg.get(4410)!.cpu).toBe(31.7);
  expect(agg.get(3120)!.mem).toBeGreaterThan(procs.find((p) => p.pid === 3120)!.workingSetBytes);
  expect(processDescendants(tree, 3120)).toBe(4);
  expect(processDescendants(tree, 5012)).toBe(0);

  // Cycles and self-parents never hang and never nest forever
  const mk = (pid: number, ppid: number, startedMs: number | null = null): ProcessDto => ({
    pid,
    ppid,
    name: `p${pid}.exe`,
    threads: 1,
    workingSetBytes: pid,
    workingSetLabel: "",
    cpuPercent: 0,
    accessible: true,
    critical: false,
    startedMs,
  });
  const cyc = [mk(10, 11), mk(11, 10), mk(12, 12)];
  const cycTree = buildProcessTree(cyc);
  expect(cycTree.roots).toEqual([10, 12]);
  expect(processTreeRows(cyc, "", "pid", false, new Set()).map((r) => [r.p.pid, r.depth])).toEqual([
    [10, 0],
    [11, 1],
    [12, 0],
  ]);
  expect(buildProcessTree([mk(1, 2, 500), mk(2, 0, 900)]).parentOf.get(1)).toBe(null);
  expect(buildProcessTree([mk(1, 2, 900), mk(2, 0, 500)]).parentOf.get(1)).toBe(2);

  // Filter keeps matches + ancestor chain, auto-expanded; collapse hides children
  expect(
    processTreeRows(procs, "rustc", "cpu", true, new Set()).map((r) => [r.p.pid, r.depth, r.expanded]),
  ).toEqual([
    [3120, 0, true],
    [3300, 1, true],
    [3310, 2, true],
    [4400, 3, true],
    [4410, 4, false],
  ]);
  const all = processTreeRows(procs, "", "cpu", true, new Set());
  expect(all.length).toBe(11);
  expect(all[0].p.pid).toBe(3120); // largest subtree CPU first
  const collapsed = processTreeRows(procs, "", "cpu", true, new Set([3120]));
  expect(collapsed.some((r) => r.p.pid === 3300)).toBe(false);
  expect(collapsed.find((r) => r.p.pid === 3120)!.expanded).toBe(false);
  const ranks = rankProcessColumns(all, 2);
  expect([...ranks.cpu].sort()).toEqual([3120, 3300]);
  expect(rankProcessColumns(all).cpu.has(5012)).toBe(false); // zero never ranks
  expect(filterSortProcesses(procs, "", "private", true)[0].name).toBe("Code.exe");
  expect(filterSortProcesses(procs, "", "dir", false)[0].pid).toBe(4);
  expect(processDir("C:\\Windows\\System32\\notepad.exe")).toBe("C:\\Windows\\System32");
  expect(processDir("C:\\boot.exe")).toBe("C:\\");
  expect(processDir(null)).toBe("");
  expect(fmtBytes(1536)).toBe("1.5 KB");
  expect(fmtBytes(null)).toBe("—");

  // 2. Disk scan metadata, metrics and tree rows (mock mirrors the bridge shape)
  const folder = mockDiskScan(INITIAL_DIRS, "D:\\Projects\\OwlCommander", "m1");
  expect(folder.method).toBe("fast-scan");
  expect(folder.fallbackReason!.startsWith("Folder scan")).toBe(true);
  expect(folder.allocatedEstimated).toBe(true);
  expect(folder.allocatedBytes!).toBeGreaterThanOrEqual(folder.logicalBytes!);
  const denied = mockDiskScan(INITIAL_DIRS, "D:\\", "m2");
  expect(denied.method).toBe("fast-scan");
  expect(denied.fallbackReason).toContain("Access denied");
  const mft = mockDiskScan(INITIAL_DIRS, "D:\\", "m3", 4, { elevated: true });
  expect(mft.method).toBe("ntfs-mft");
  expect(mft.fallbackReason).toBe(null);
  expect(mft.elevated).toBe(true);
  const top = diskTreeRows(folder.tree, "size", "", new Set());
  expect(top.every((r) => r.depth === 0)).toBe(true);
  expect(top.map((r) => r.node.sizeBytes)).toEqual([...top.map((r) => r.node.sizeBytes)].sort((a, b) => b - a));
  const filtered = diskTreeRows(folder.tree, "size", "app.tsx", new Set());
  expect(filtered.map((r) => [r.node.name, r.depth])).toEqual([
    ["app-nsh", 0],
    ["App.tsx", 1],
  ]);
  const appNsh = folder.tree.children!.find((c) => c.name === "app-nsh")!;
  expect(diskNodeBytes(appNsh, "alloc")).toBeGreaterThanOrEqual(diskNodeBytes(appNsh, "size"));
  const opened = diskTreeRows(folder.tree, "size", "", new Set([appNsh.path]));
  expect(opened.some((r) => r.node.name === "App.tsx" && r.depth === 1)).toBe(true);

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });

  // Toolbar icons render at the exact 16 px NSH raster bucket inside unchanged 28x26 buttons
  const backIcon = app.layout("id:toolbar-icon-Back (Alt+Left)")!;
  expect(backIcon.width).toBe(16);
  expect(backIcon.height).toBe(16);
  const backBtn = app.layout("label:Back (Alt+Left)")!;
  expect(backBtn.width).toBe(28);
  expect(backBtn.height).toBe(26);

  // 3. Task Manager: Tree view by default, indentation, chevrons, heat ranks
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-tasks-pane-1");
  expect(app.texts()).toContain("11 processes");
  expect(app.accessibility("id:task-view-pane-1-tree")?.value).toBe("active");
  expect(app.accessibility("id:task-row-4410")?.value).toBe("depth:4");
  expect(app.accessibility("id:task-toggle-3120")?.value).toBe("expanded");
  expect(app.accessibility("id:task-toggle-5012")?.value).toBe("leaf");
  expect(app.accessibility("id:task-cell-cpu-3120")?.value).toBe("top");
  expect(app.accessibility("id:task-cell-cpu-5012")?.value).toBe("none");
  expect(app.texts()).toContain("63.8%"); // Code.exe subtree CPU
  const row4410 = app.layout("id:task-row-4410")!;
  expect(row4410.height).toBe(26);
  // Virtualized rows (<List>), and fixed columns: from PID on nothing shifts
  // with tree depth; numbers right-align with their headers, paths left-align.
  expect(app.shows("id:task-list-pane-1")).toBe(true);
  const depthPids = [1024, 3120, 3300, 3310, 4400, 4410]; // explorer -> rustc chain
  const depths = depthPids.map((pid) => Number(app.accessibility(`id:task-row-${pid}`)!.value!.split(":")[1]));
  expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThanOrEqual(4);
  for (const key of ["pid", "cpu", "mem", "private", "threads"]) {
    const head = app.layout(`id:task-sort-${key}-pane-1`)!;
    for (const pid of depthPids) {
      const c = app.layout(`id:task-cell-${key}-${pid}`)!;
      expect(c.x).toBe(head.x);
      expect(c.width).toBe(head.width);
    }
  }
  const nameHead = app.layout("id:task-sort-name-pane-1")!;
  const dirHead = app.layout("id:task-sort-dir-pane-1")!;
  const threadsHead = app.layout("id:task-sort-threads-pane-1")!;
  expect(dirHead.x).toBeGreaterThanOrEqual(threadsHead.x + threadsHead.width);
  for (const pid of depthPids) {
    const nameCell = app.layout(`id:task-name-cell-${pid}`)!;
    expect(nameCell.x).toBe(nameHead.x); // indentation stays inside the Process cell
    expect(nameCell.width).toBe(nameHead.width);
    expect(app.layout(`id:task-cell-dir-${pid}`)!.x).toBe(dirHead.x);
  }
  // Native .exe icons: rows render through ShellIcon (glyph until the shell icon is cached;
  // mock mode never asks the bridge). The cached -> Image path is checked in the
  // "task manager perf helpers" test with the real component.
  expect(app.shows("id:task-icon-5012-fallback")).toBe(true);
  await app.press("id:task-toggle-3120");
  expect(app.shows("id:task-row-3300")).toBe(false);
  expect(app.accessibility("id:task-toggle-3120")?.value).toBe("collapsed");
  await app.press("id:task-toggle-3120");
  expect(app.shows("id:task-row-3300")).toBe(true);

  // Filter keeps the ancestor chain
  await app.type("id:task-filter-pane-1", "rustc");
  expect(app.texts()).toContain("1 processes");
  expect(app.shows("id:task-row-3120")).toBe(true);
  expect(app.shows("id:task-row-4410")).toBe(true);
  expect(app.shows("id:task-row-5012")).toBe(false);
  await app.clear("id:task-filter-pane-1");

  // List view flattens; columns keep their geometry
  const pidX = app.layout("id:task-cell-pid-4410")!.x;
  await app.press("id:task-view-pane-1-list");
  expect(app.accessibility("id:task-view-pane-1-list")?.value).toBe("active");
  expect(app.accessibility("id:task-row-4410")?.value).toBe("depth:0");
  expect(app.shows("id:task-toggle-3120")).toBe(false);
  expect(app.layout("id:task-cell-pid-4410")!.x).toBe(pidX);
  await app.press("id:task-view-pane-1-tree");

  // End Process Tree: disabled for leaves, confirms with the descendant count
  await app.press("id:task-row-5012");
  await app.press("id:task-end-tree-pane-1");
  expect(app.shows("id:task-end-confirm")).toBe(false);
  await app.press("id:task-row-3300");
  await app.press("id:task-end-tree-pane-1");
  expect(app.shows("id:task-end-confirm")).toBe(true);
  expect(app.texts()).toContain(
    "End Code.exe (3300) and its 3 child processes? Unsaved data in them will be lost.",
  );
  await app.press("id:task-end-confirm-no");
  expect(app.shows("id:task-row-4410")).toBe(true);
  await app.press("id:task-end-tree-pane-1");
  await app.press("id:task-end-confirm-yes");
  for (const pid of [3300, 3310, 4400, 4410]) expect(app.shows(`id:task-row-${pid}`)).toBe(false);
  expect(app.shows("id:task-row-3120")).toBe(true);
  expect(app.texts()).toContain("7 processes");
  // Protected processes still refuse both actions
  await app.press("id:task-row-812");
  await app.press("id:task-end-tree-pane-1");
  expect(app.shows("id:task-end-confirm")).toBe(false);

  // 4. Disk Scanner: Split by default, method badge, Tree/Treemap views, metric, filter
  await app.press("id:pane-mode-seg-diskscan-pane-1");
  expect(app.accessibility("id:disk-scan-view-pane-1-split")?.value).toBe("active");
  expect(app.shows("id:disk-tree-pane-1")).toBe(true);
  expect(app.shows("id:treemap-pane-1")).toBe(true);
  expect(app.accessibility("id:disk-scan-method-pane-1")?.value).toBe("fast-scan");
  expect(app.texts().some((tx: string) => tx.startsWith("Fast scan · "))).toBe(true);
  expect(app.shows("id:disk-scan-elevate-pane-1")).toBe(false); // folders never offer $MFT
  const treeBox = app.layout("id:disk-tree-pane-1")!;
  const mapBox = app.layout("id:treemap-pane-1")!;
  expect(treeBox.x + treeBox.width).toBeLessThanOrEqual(mapBox.x);
  await app.press("id:disk-scan-view-pane-1-tree");
  expect(app.shows("id:treemap-pane-1")).toBe(false);
  expect(app.shows("id:disk-tree-row-app-nsh")).toBe(true);
  expect(app.accessibility("id:disk-tree-toggle-app-nsh")?.value).toBe("collapsed");
  await app.press("id:disk-tree-toggle-app-nsh");
  expect(app.accessibility("id:disk-tree-toggle-app-nsh")?.value).toBe("expanded");
  expect(app.accessibility("id:disk-tree-row-App.tsx")?.value).toBe("depth:1");
  await app.press("id:disk-tree-toggle-app-nsh");
  expect(app.shows("id:disk-tree-row-App.tsx")).toBe(false);
  await app.type("id:disk-scan-filter-pane-1", "app.tsx");
  expect(app.shows("id:disk-tree-row-App.tsx")).toBe(true);
  expect(app.shows("id:disk-tree-row-docs")).toBe(false);
  await app.clear("id:disk-scan-filter-pane-1");
  expect(app.accessibility("id:disk-scan-metric-pane-1-alloc")?.value).toBe("active");
  await app.press("id:disk-scan-metric-pane-1-size");
  expect(app.accessibility("id:disk-scan-metric-pane-1-size")?.value).toBe("active");
  await app.press("id:disk-scan-view-pane-1-treemap");
  expect(app.shows("id:disk-tree-pane-1")).toBe(false);
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(true);

  // 5. Drive root, not elevated → DumpingGround-style auto elevation (ADR 0069): the scan
  // itself asks for UAC once (accepted in mock) and reads the $MFT, no walk first
  // One Up = one folder up, also when it has to scan the parent (ADR 0072)
  await app.press("id:disk-scan-up-pane-1"); // scan + focus D:\Projects
  await app.press("id:disk-scan-up-pane-1"); // scan + focus D:\
  expect(app.accessibility("id:disk-scan-method-pane-1")?.value).toBe("ntfs-mft");
  expect(app.texts().some((tx: string) => tx.startsWith("NTFS $MFT · "))).toBe(true);
  expect(app.shows("id:disk-scan-elevate-pane-1")).toBe(false);

  // Deletes still go through the confirmed ops.delete path; a folder tile is
  // selected with a right-click (a left click drills in, ADR 0067)
  await app.rightClick("id:treemap-tile-Projects");
  await app.press("id:treemap-delete-pane-1");
  expect(app.shows("id:treemap-delete-confirm")).toBe(true);
  await app.press("id:treemap-delete-confirm-no");
  expect(app.shows("id:treemap-tile-Projects")).toBe(true);
});

test("task manager perf helpers: chunked icon batches, native exe icon lookup and fixed column boxes", () => {
  // icon.batch requests are chunked (first chunk = first rows on screen) and de-duplicated
  const reqs = Array.from({ length: 70 }, (_, i) => ({ key: `path:16:c:\\p${i % 60}.exe`, i }));
  const batches = planShellIconBatches(reqs);
  expect(SHELL_ICON_BATCH_SIZE).toBe(24);
  expect(batches.map((b) => b.length)).toEqual([24, 24, 12]);
  expect(batches[0][0].i).toBe(0);
  expect(new Set(batches.flat().map((r) => r.key)).size).toBe(60);
  expect(planShellIconBatches([], 8)).toEqual([]);
  expect(planShellIconBatches(reqs.slice(0, 5), 2).map((b) => b.length)).toEqual([2, 2, 1]);

  // A cached native .exe icon is what ShellIcon renders (Image); uncached / protected keep the glyph
  const prevIcons = shellIconsCache();
  const notepad = "C:\\Windows\\System32\\notepad.exe";
  shellIconsCache.set({ [shellIconKey(notepad, false, shellIconBucket(16))]: "data:image/png;base64,AA==" });
  expect(resolveShellIconUri(notepad, false, shellIconBucket(16))).toBe("data:image/png;base64,AA==");
  expect(resolveShellIconUri("c:\\windows\\system32\\NOTEPAD.EXE", false, shellIconBucket(16))).toBe(
    "data:image/png;base64,AA==",
  ); // keyed per exe path: every notepad.exe process shares one icon
  expect(resolveShellIconUri("C:\\Tools\\stale.exe", false, shellIconBucket(16))).toBeUndefined();
  expect(resolveShellIconUri("", false, shellIconBucket(16))).toBeUndefined();
  shellIconsCache.set(prevIcons);

  // PID..Threads: fixed, non-shrinking, right-aligned; Process / Directory share the rest, clipped
  for (const col of PROC_COLS) {
    const box = procColBox(col) as Record<string, unknown>;
    if (["pid", "cpu", "mem", "private", "threads"].includes(col.key)) {
      expect(box.width).toBe(col.width);
      expect(box.flexShrink).toBe(0);
      expect(box.flexGrow).toBe(0);
      expect(box.justifyContent).toBe("flex-end");
    } else {
      expect(box.flexBasis).toBe(0);
      expect(box.minWidth).toBe(0);
      expect(box.overflow).toBe("hidden");
      expect(box.justifyContent).toBe("flex-start");
    }
  }
  expect((procColBox(PROC_COLS.find((c) => c.key === "dir")!) as { paddingLeft: number }).paddingLeft).toBe(10);
});

test("module toolbars are one row: Task Manager confirm + fold-all, Disk Scanner up icon + inline delete confirm, process Inspector", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-tasks-pane-1");
  const bar = app.layout("id:task-toolbar-pane-1")!;
  expect(bar.height).toBe(36);
  // Short filter, actions in the same row
  expect(app.layout("id:task-filter-box-pane-1")!.width).toBeLessThanOrEqual(180);
  for (const id of ["task-reveal-pane-1", "task-end-pane-1", "task-end-tree-pane-1", "task-refresh-pane-1", "task-collapse-all-pane-1"]) {
    const b = app.layout(`id:${id}`)!;
    expect(b.y).toBeGreaterThanOrEqual(bar.y);
    expect(b.y + b.height).toBeLessThanOrEqual(bar.y + bar.height);
  }
  // One-click collapse / expand all
  expect(app.accessibility("id:task-collapse-all-pane-1")?.label).toBe("Collapse All");
  await app.press("id:task-collapse-all-pane-1");
  expect(app.accessibility("id:task-toggle-3120")?.value).toBe("collapsed");
  expect(app.shows("id:task-row-3300")).toBe(false);
  expect(app.accessibility("id:task-collapse-all-pane-1")?.label).toBe("Expand All");
  await app.press("id:task-collapse-all-pane-1");
  expect(app.accessibility("id:task-toggle-3120")?.value).toBe("expanded");
  expect(app.shows("id:task-row-3300")).toBe(true);

  // Selecting a process fills the right-hand Inspector
  await app.press("id:task-row-5012");
  expect(app.shows("id:process-inspector-hero")).toBe(true);
  expect(app.texts()).toContain("notepad.exe");
  expect(app.shows("id:process-inspector-metrics")).toBe(true);
  expect(app.shows("id:process-inspector-row-Executable")).toBe(true);
  await app.press("id:task-row-3120");
  expect(app.shows("id:process-inspector-tree")).toBe(true);
  // End Task confirmation takes over the toolbar row (no bottom bar)
  await app.press("id:task-row-5012");
  await app.press("id:task-end-pane-1");
  const confirm = app.layout("id:task-end-confirm")!;
  expect(confirm.y).toBeGreaterThanOrEqual(bar.y);
  expect(confirm.y + confirm.height).toBeLessThanOrEqual(bar.y + bar.height);
  await app.press("id:task-end-confirm-no");
  expect(app.shows("id:task-end-confirm")).toBe(false);

  // Disk Scanner: single toolbar, Up is an icon, delete confirm inline
  await app.press("id:pane-mode-seg-diskscan-pane-1");
  expect(app.shows("id:process-inspector-hero")).toBe(false); // Inspector follows the mode
  const dbar = app.layout("id:disk-scan-toolbar-pane-1")!;
  expect(dbar.height).toBe(36);
  expect(app.accessibility("id:disk-scan-up-pane-1")?.label).toBe("Up");
  expect(app.accessibility("id:disk-scan-up-pane-1")?.value).toBe("icon");
  for (const id of ["disk-scan-up-pane-1", "treemap-drill-pane-1", "treemap-delete-pane-1", "disk-scan-rescan-pane-1"]) {
    const b = app.layout(`id:${id}`)!;
    expect(b.y).toBeGreaterThanOrEqual(dbar.y);
    expect(b.y + b.height).toBeLessThanOrEqual(dbar.y + dbar.height);
  }
  await app.press("id:treemap-tile-owl-v0.1.0.zip");
  await app.press("id:treemap-delete-pane-1");
  const dconfirm = app.layout("id:treemap-delete-confirm")!;
  expect(dconfirm.y).toBeGreaterThanOrEqual(dbar.y);
  expect(dconfirm.y + dconfirm.height).toBeLessThanOrEqual(dbar.y + dbar.height);
  await app.press("id:treemap-delete-confirm-no");
  expect(app.shows("id:treemap-tile-owl-v0.1.0.zip")).toBe(true);
  // Heat colours: big and small tiles do not share a colour
  const big = app.accessibility("id:treemap-tile-app-nsh")?.description;
  const small = app.accessibility("id:treemap-tile-owl-v0.1.0.zip")?.description;
  expect(big).toBeTruthy();
  expect(big).not.toBe(small);
});

test("disk heat palette, tree grafting, search progress model and the tight status bar", async () => {
  // Log-scale heat: whole focus = red, 1/10000 or less = green
  expect(diskHeat(1)).toBe(1);
  expect(diskHeat(0)).toBe(0);
  expect(diskHeat(0.0001)).toBe(0);
  expect(Math.abs(diskHeat(0.01) - 0.5)).toBeLessThan(1e-9);
  expect(diskHeatColor(1)).toBe(DISK_HEAT_STOPS[4]);
  expect(diskHeatColor(0)).toBe(DISK_HEAT_STOPS[0]);
  const tk = { raised: "#333333", borderStrong: "#444444", muted: "#888888", bg: "#1e1e1e" };
  const hot = diskTileColors({ isDir: true, aggregate: false }, 0.5, true, tk);
  const cold = diskTileColors({ isDir: true, aggregate: false }, 0.0002, true, tk);
  expect(hot.bg).not.toBe(cold.bg);
  expect(hot.heat).toBeGreaterThan(cold.heat);
  const hr = parseInt(hot.bg.slice(1, 3), 16);
  const hg = parseInt(hot.bg.slice(3, 5), 16);
  expect(hr).toBeGreaterThan(hg); // red-ish
  const cr = parseInt(cold.bg.slice(1, 3), 16);
  const cg = parseInt(cold.bg.slice(3, 5), 16);
  expect(cg).toBeGreaterThan(cr); // green-ish
  expect(diskTileColors({ isDir: false, aggregate: true }, 0.9, true, tk).bg).toBe(tk.raised);

  // In-place expansion beyond the inlined depth keeps every other node identical
  const leaf = { name: "deep", path: "C:\\a\\deep", isDir: true, sizeBytes: 1, children: null, hasChildren: true };
  const a = { name: "a", path: "C:\\a", isDir: true, sizeBytes: 1, children: [leaf] };
  const other = { name: "b", path: "C:\\b", isDir: true, sizeBytes: 1, children: [] };
  const root = { name: "C:", path: "C:\\", isDir: true, sizeBytes: 2, children: [a, other] } as never;
  const kid = { name: "x.bin", path: "C:\\a\\deep\\x.bin", isDir: false, sizeBytes: 1 };
  const next = graftDiskScanChildren(root, "c:\\a\\deep\\", [kid as never]) as unknown as typeof a & { children: unknown[] };
  expect(next).not.toBe(root);
  expect((next.children[1] as unknown)).toBe(other);
  expect(((next.children[0] as unknown as { children: unknown[] }).children[0] as { children: unknown[] }).children).toEqual([kid]);
  expect(graftDiskScanChildren(root, "C:\\missing", [])).toBe(root);

  // Search progress: indeterminate walk, determinate content check, stable path width
  const walk = searchProgressView({
    taskId: "t", phase: "walk", dirs: 1200, files: 34567, hits: 9, current: "C:\\Users\\me\\x.txt", elapsedMs: 2400, done: false,
  });
  expect(walk.fraction).toBeNull();
  expect(walk.summary).toBe("1,200 folders · 34,567 files · 9 hits · 2.4 s");
  expect(Math.abs(walk.pulse - 0.5)).toBeLessThan(1e-9);
  const content = searchProgressView({
    taskId: "t", phase: "content", dirs: 0, files: 50, hits: 2, total: 200, current: "", elapsedMs: 100, done: false,
  });
  expect(content.fraction).toBe(0.25);
  expect(content.summary.startsWith("Checked 50 / 200 files")).toBe(true);
  expect(searchProgressView(null).summary).toBe("Starting search…");
  const long = "C:\\" + "very-long-folder\\".repeat(10) + "file.txt";
  const cut = middleTruncatePath(long, 40);
  expect(cut.length).toBe(40);
  expect(cut.endsWith("file.txt")).toBe(true);
  expect(cut.includes("…")).toBe(true);
  expect(middleTruncatePath("C:\\short", 40)).toBe("C:\\short");

  // Status bar: the owl perch reserves exactly its width and the right edge stays tight
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  const perch = app.layout("id:statusbar-owl-perch")!;
  expect(perch.width).toBe(HOME_PERCH_W);
  const tasks = app.layout("id:statusbar-tasks")!;
  const toggles = app.layout("id:statusbar-dock-toggles")!;
  expect(perch.x - (tasks.x + tasks.width)).toBeLessThanOrEqual(8);
  expect(toggles.x - (perch.x + perch.width)).toBeLessThanOrEqual(8);
  expect(toggles.x - (tasks.x + tasks.width)).toBeLessThanOrEqual(HOME_PERCH_W + 16);
});

test("sidebar is titled Quick Access (no developer 'LeftDock' wording) in every visible string", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  const texts = app.texts();
  expect(texts).toContain("Quick Access");
  expect(texts.some((tx: string) => tx.includes("LeftDock"))).toBe(false);
  await app.rightClick("id:center-panes-container >> text:docs");
  expect(app.texts()).toContain("Add to Quick Access");
  expect(app.texts().some((tx: string) => tx.includes("LeftDock"))).toBe(false);
});

test("treemap: one click drills into a folder with a zoom, Up zooms back out, files select, right-click selects folders", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-diskscan-pane-1");
  await app.press("id:disk-scan-view-pane-1-treemap");
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(true);
  expect(app.accessibility("id:treemap-camera-pane-1")?.value).toBe("idle");
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("none");

  // A file tile only selects (no drill, no delete)
  await app.press("id:treemap-tile-owl-v0.1.0.zip");
  expect(app.texts()).toContain("D:\\Projects\\OwlCommander");
  expect(app.shows("id:treemap-delete-confirm")).toBe(false);

  // Right-click selects a folder without drilling; actions then apply to it
  await app.rightClick("id:treemap-tile-app-nsh");
  expect(app.texts()).toContain("D:\\Projects\\OwlCommander");
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(true);
  await app.press("id:treemap-delete-pane-1");
  expect(app.shows("id:treemap-delete-confirm")).toBe(true);
  await app.press("id:treemap-delete-confirm-no");

  // Single click on a folder drills in with the enter zoom, which settles
  await app.press("id:treemap-tile-app-nsh");
  expect(app.texts()).toContain("D:\\Projects\\OwlCommander\\app-nsh");
  expect(app.shows("id:treemap-tile-App.tsx")).toBe(true);
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("enter:app-nsh");
  await app.wait(TREEMAP_ZOOM_MS + 120);
  expect(app.accessibility("id:treemap-camera-pane-1")?.value).toBe("idle");

  // Up zooms back out to the parent
  await app.press("id:disk-scan-up-pane-1");
  expect(app.texts()).toContain("D:\\Projects\\OwlCommander");
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(true);
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("exit:app-nsh");
  await app.wait(TREEMAP_ZOOM_MS + 120);
  expect(app.accessibility("id:treemap-camera-pane-1")?.value).toBe("idle");
});

test("disktree-style browse model: zoom transforms, tile budget, index detection and in-place delete pruning", () => {
  // enter: the new map starts inside the clicked tile; exit: the old folder starts filling the canvas
  const box = { w: 400, h: 200 };
  const enter = treemapZoomFrom({ x: 0, y: 0, w: 100, h: 50 }, box, "enter");
  expect(enter).toEqual({ dir: "enter", sx: 0.25, sy: 0.25, tx: -150, ty: -75 });
  const exit = treemapZoomFrom({ x: 300, y: 150, w: 100, h: 50 }, box, "exit");
  expect(exit).toEqual({ dir: "exit", sx: 4, sy: 4, tx: -600, ty: -300 });
  // a sliver never produces a runaway scale
  expect(treemapZoomFrom({ x: 0, y: 0, w: 1, h: 1 }, box, "exit").sx).toBe(12);
  expect(treemapZoomFrom({ x: 0, y: 0, w: 1, h: 1 }, box, "enter").sx).toBeGreaterThanOrEqual(0.02);

  // At most TREEMAP_TILE_BUDGET tiles per frame, nested ones included
  const leaf = (i: number, j: number) => ({ name: `f${j}`, path: `C:\\d${i}\\f${j}`, isDir: false, sizeBytes: 100 + j, sizeLabel: "" });
  const kids = Array.from({ length: 40 }, (_, i) => ({
    name: `d${i}`, path: `C:\\d${i}`, isDir: true, sizeBytes: 100_000, sizeLabel: "",
    children: Array.from({ length: 40 }, (_, j) => leaf(i, j)),
  }));
  const rects = layoutTreemapFn(kids.map((k) => k.sizeBytes), 1600, 1000);
  const plan = planTreemapTiles(kids, rects, (n) => n.sizeBytes);
  const drawn = plan.length + plan.reduce((a, tl) => a + tl.inner.length, 0);
  expect(plan.length).toBe(40);
  expect(drawn).toBeLessThanOrEqual(TREEMAP_TILE_BUDGET);
  expect(plan[0].inner.length).toBeGreaterThan(0); // biggest folders keep their detail

  expect(diskScanFromIndex({ method: "ntfs-mft" } as never)).toBe(true);
  expect(diskScanFromIndex({ method: "fast-scan" } as never)).toBe(false);
  expect(diskScanFromIndex(null)).toBe(false);

  // Deleting from an $MFT result prunes the item and fixes every loaded ancestor
  const tree = {
    name: "C:\\", path: "C:\\", isDir: true, sizeBytes: 1000, allocatedBytes: 1200, files: 10, dirs: 3, sizeLabel: "x",
    children: [
      {
        name: "a", path: "C:\\a", isDir: true, sizeBytes: 600, allocatedBytes: 700, files: 6, dirs: 1, sizeLabel: "x",
        children: [
          { name: "big.bin", path: "C:\\a\\big.bin", isDir: false, sizeBytes: 400, allocatedBytes: 450, sizeLabel: "x" },
          { name: "deep", path: "C:\\a\\deep", isDir: true, sizeBytes: 200, allocatedBytes: 250, files: 5, dirs: 0, sizeLabel: "x", children: null, hasChildren: true },
        ],
      },
      { name: "b.txt", path: "C:\\b.txt", isDir: false, sizeBytes: 400, allocatedBytes: 500, sizeLabel: "x" },
    ],
  } as never;
  const pruned = applyDiskScanRemovals(tree, [
    { path: "C:\\a\\big.bin", sizeBytes: 400, allocatedBytes: 450, files: 1, dirs: 0 },
  ]) as unknown as { sizeBytes: number; allocatedBytes: number; files: number; children: { name: string; sizeBytes: number; files: number; children: { name: string }[] }[] };
  expect(pruned.sizeBytes).toBe(600);
  expect(pruned.allocatedBytes).toBe(750);
  expect(pruned.files).toBe(9);
  expect(pruned.children[0].sizeBytes).toBe(200);
  expect(pruned.children[0].children.map((c) => c.name)).toEqual(["deep"]);
  expect(pruned.children[1].name).toBe("b.txt");
  // A removal deeper than the loaded tree still fixes the loaded ancestors
  const deeper = applyDiskScanRemovals(tree, [
    { path: "C:\\a\\deep\\x\\y.log", sizeBytes: 50, allocatedBytes: 60, files: 1, dirs: 0 },
  ]) as unknown as { sizeBytes: number; children: { sizeBytes: number; children: { name: string; sizeBytes: number }[] }[] };
  expect(deeper.sizeBytes).toBe(950);
  expect(deeper.children[0].sizeBytes).toBe(550);
  expect(deeper.children[0].children[1].sizeBytes).toBe(150);
  // Unrelated removals leave the tree untouched
  expect(applyDiskScanRemovals(tree, [{ path: "D:\\x", sizeBytes: 1, allocatedBytes: 1, files: 1, dirs: 0 }])).toBe(tree);
});

test("Square and Rounded corner styles share one TitleBar / Toolbar colour scheme (only radius and shadows differ)", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  const chrome = () => ({
    title: app.viewStyle("id:app-title-bar")?.backgroundColor,
    toolbar: app.viewStyle("id:app-toolbar")?.backgroundColor,
  });
  await app.press("Settings");
  await app.press("id:setting-corner-style-square");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("0");
  const square = chrome();
  await app.press("id:setting-corner-style-rounded");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("5");
  const rounded = chrome();
  expect(square.title).toBeTruthy();
  expect(square.toolbar).toBeTruthy();
  expect(square).toEqual(rounded);
  expect(square.title).toBe(square.toolbar); // both sit on the shared surface
});

test("disk scan stage timers: breakdown line, DumpingGround auto-elevation rule and the on-screen readout", async () => {
  // $MFT path: UAC wait shown apart from the volume open; IPC = RPC time outside the handler
  const mft = diskScanTimingLine(
    {
      elevateMs: 2100, openVolumeMs: 2103, mftReadIoMs: 1400, mftDecodeCpuMs: 380, treeBuildMs: 210,
      replyMs: 3, ipcSerializeMs: 2, totalMs: 4100,
    },
    { rpcMs: 4140, applyMs: 6, layoutMs: 1 },
  );
  expect(mft).toBe("UAC 2.10 s · open 3 ms · read 1.40 s · decode 380 ms · tree 210 ms · reply 3 ms · JSON 2 ms · IPC 38 ms · UI 6 ms · layout 1 ms · total 4.15 s");
  // Walk path (what an unelevated C:\ used to cost: ~32-45 s measured)
  expect(diskScanTimingLine({ openVolumeMs: 0, walkMs: 31985, treeBuildMs: 63, totalMs: 32049 }, undefined)).toBe(
    "walk 32.0 s · tree 63 ms · total 32.0 s",
  );
  // Index (cache) replies say so
  expect(diskScanTimingLine({ cacheHit: true, replyMs: 2, totalMs: 2 }, { rpcMs: 9, applyMs: 1 })).toBe(
    "index · reply 2 ms · IPC 7 ms · UI 1 ms · total 10 ms",
  );

  // Auto-elevate only for a fresh drive-root scan that is not elevated and not declined
  const prev = elevationStatusSig();
  elevationStatusSig.set({ elevated: false, workerAvailable: true, workerConnected: false, declined: false });
  expect(shouldAutoElevate("C:\\")).toBe(true);
  expect(shouldAutoElevate("e:")).toBe(true);
  expect(shouldAutoElevate("C:\Users")).toBe(false);
  expect(shouldAutoElevate("C:\\", { useCache: true })).toBe(false);
  elevationStatusSig.set({ elevated: false, workerAvailable: true, workerConnected: false, declined: true });
  expect(shouldAutoElevate("C:\\")).toBe(false);
  elevationStatusSig.set({ elevated: true, workerAvailable: true, workerConnected: false, declined: false });
  expect(shouldAutoElevate("C:\\")).toBe(false);
  elevationStatusSig.set(prev);

  // The Disk Scanner shows where the time went
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-diskscan-pane-1");
  const line = app.accessibility("id:disk-scan-timings-pane-1")?.value ?? "";
  expect(line.includes("IPC 0 ms · UI 0 ms")).toBe(true);
  expect(line.endsWith("total 0 ms")).toBe(true);
});

test("disk scanner UI timing bench: C:-sized reply parse, layout + tile plan, tree rows, and mode switch / drill / Up commits", async () => {
  // A reply shaped like the measured unelevated C:\ one (1.46 MB, 40 x 40 nodes, depth 2)
  const node = (path: string, depth: number): Record<string, unknown> => ({
    name: path.split("\\").pop(), path, isDir: depth < 3, sizeBytes: 1e9 / (depth + 1), sizeLabel: "1 GB",
    allocatedBytes: 1e9 / (depth + 1), allocatedLabel: "1 GB", files: 1000, dirs: 10, hasChildren: true,
    children: depth < 2 ? Array.from({ length: 40 }, (_, i) => node(`${path}\dir-${i}-with-a-longish-name`, depth + 1)) : null,
  });
  const reply = JSON.stringify({ root: "C:\\", method: "fast-scan", tree: node("C:", 0) });
  let t = Date.now();
  const parsed = JSON.parse(reply) as { tree: { children: { sizeBytes: number; children: unknown[] }[] } };
  const parseMs = Date.now() - t;
  t = Date.now();
  const kids = parsed.tree.children as never[];
  const rects = layoutTreemapFn(kids.map((k: { sizeBytes: number }) => k.sizeBytes), 1100, 700);
  const plan = planTreemapTiles(kids, rects, (n) => n.sizeBytes);
  const layoutMs = Date.now() - t;
  t = Date.now();
  const rows = diskTreeRows(parsed.tree as never, "alloc", "", new Set());
  const rowsMs = Date.now() - t;
  console.log(`[ui-bench] reply ${(reply.length / 1024).toFixed(0)} KiB parse ${parseMs} ms · layout+plan ${layoutMs} ms (${plan.length} tiles) · tree rows ${rowsMs} ms (${rows.length})`);
  expect(parseMs).toBeLessThan(500);
  expect(layoutMs).toBeLessThan(200);

  // Real NSH commits in the app (mock backend): mode switch, drill, Up
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  t = Date.now();
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-diskscan-pane-1");
  const switchMs = Date.now() - t;
  await app.press("id:disk-scan-view-pane-1-treemap");
  t = Date.now();
  await app.press("id:treemap-tile-app-nsh");
  const drillMs = Date.now() - t;
  t = Date.now();
  await app.press("id:disk-scan-up-pane-1");
  const upMs = Date.now() - t;
  console.log(`[ui-bench] NSH commits: open Disk Scanner ${switchMs} ms · drill ${drillMs} ms · Up ${upMs} ms`);
  expect(drillMs).toBeLessThan(1500);
});

test("corner radius: toggle on the left, Rounded-only radius stepper on the right with the default as minimum, Square stays 0, persisted", async () => {
  // Pure rules: the default 5 px is the floor; Square is always 0; radii scale proportionally
  expect(CORNER_RADIUS_MIN).toBe(5);
  expect(clampCornerRadius(2)).toBe(5);
  expect(clampCornerRadius(99)).toBe(CORNER_RADIUS_MAX);
  expect(clampCornerRadius("x")).toBe(5);
  expect(scaledRadius(5, true, 5)).toBe(5);
  expect(scaledRadius(5, true, 8)).toBe(8);
  expect(scaledRadius(2, true, 10)).toBe(4);
  expect(scaledRadius(999, true, 10)).toBe(999); // pills stay pills
  expect(scaledRadius(5, false, 10)).toBe(0);

  // Persistence: snapshot carries the radius; hydration clamps to the minimum
  const prevR = cornerRadiusSig();
  const prevRounded = roundedCornersSig();
  applySettingsObject({ roundedCorners: true, cornerRadius: 9 });
  expect(cornerRadiusSig()).toBe(9);
  expect(buildSettingsSnapshot().cornerRadius).toBe(9);
  applySettingsObject({ cornerRadius: 1 });
  expect(cornerRadiusSig()).toBe(CORNER_RADIUS_MIN);
  cornerRadiusSig.set(prevR);
  roundedCornersSig.set(prevRounded);

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("Settings");
  await app.press("id:setting-corner-style-rounded");
  // Toggle on the left, stepper on the right of the same row
  const toggle = app.layout("id:setting-corner-style")!;
  const stepper = app.layout("id:setting-corner-radius")!;
  expect(stepper.x).toBeGreaterThanOrEqual(toggle.x + toggle.width);
  expect(Math.abs(stepper.y + stepper.height / 2 - (toggle.y + toggle.height / 2))).toBeLessThanOrEqual(2);
  // Default radius is the minimum: "−" is disabled
  expect(app.accessibility("id:setting-corner-radius")?.value).toBe("5");
  expect(app.accessibility("id:setting-corner-radius-dec")?.disabled).toBe(true);
  expect(app.accessibility("id:left-dock-container")?.value).toBe("5");
  // Increasing applies live to uiRadius everywhere
  for (let i = 0; i < 3; i++) await app.press("id:setting-corner-radius-inc");
  expect(app.accessibility("id:setting-corner-radius")?.value).toBe("8");
  expect(app.texts()).toContain("8 px");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("8");
  await app.press("id:setting-corner-radius-dec");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("7");
  // Square: 0 px everywhere, stepper disabled; the chosen radius comes back with Rounded
  await app.press("id:setting-corner-style-square");
  expect(app.accessibility("id:setting-corner-radius")?.value).toBe("0");
  expect(app.accessibility("id:setting-corner-radius")?.disabled).toBe(true);
  expect(app.accessibility("id:setting-corner-radius-inc")?.disabled).toBe(true);
  expect(app.accessibility("id:left-dock-container")?.value).toBe("0");
  await app.press("id:setting-corner-style-rounded");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("7");
  while (!app.accessibility("id:setting-corner-radius-inc")?.disabled) await app.press("id:setting-corner-radius-inc");
  expect(app.accessibility("id:setting-corner-radius")?.value).toBe(String(CORNER_RADIUS_MAX));
});

test("Disk Scanner drive menu uses the Quick Access drive rows: icon, label, free/total GB and usage bar, active target highlighted", async () => {
  // Same numbers as the Quick Access DRIVES rows
  expect(driveUsageInfo({ usedGb: 364, totalGb: 512 })).toEqual({ free: 148, pct: 71, hot: false, text: "148/512 GB" });
  expect(driveUsageInfo({ usedGb: 469, totalGb: 512 }).hot).toBe(true); // >= 85 % turns the bar red
  expect(driveUsageInfo({ usedGb: 10, totalGb: 0 }).pct).toBe(100);
  expect(driveTypeBadge("removable")).toBe("USB");
  expect(driveTypeBadge("fixed")).toBeNull();

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-diskscan-pane-1");
  await app.press("id:disk-scan-root-pane-1");
  // Current Folder on top, highlighted while the scan target is a folder
  expect(app.shows("id:disk-scan-root-current-pane-1")).toBe(true);
  expect(app.accessibility("id:disk-scan-root-current-pane-1")?.checked).toBe("true");
  const current = app.layout("id:disk-scan-root-current-pane-1")!;
  for (const id of ["drv-c", "drv-d", "drv-e"]) {
    const row = app.layout(`id:disk-scan-root-drive-${id}`)!;
    expect(row.height).toBe(42); // same height as the Quick Access rows
    expect(row.y).toBeGreaterThan(current.y);
    // free/total GB matches the sidebar text exactly
    expect(app.texts()).toContain(app.accessibility(`id:disk-scan-root-drive-${id}`)!.description!.split(" · ")[0]);
    expect(app.accessibility(`id:disk-scan-root-drive-${id}`)?.checked).toBe("false");
    expect(app.layout(`id:disk-scan-root-drive-bar-${id}`)!.height).toBe(3);
  }
  expect(app.accessibility("id:disk-scan-root-drive-drv-c")?.description).toBe("148/512 GB · 71%");
  expect(app.accessibility("id:disk-scan-root-drive-drv-e")?.description).toBe("46/64 GB · 28%");
  expect(app.texts()).toContain("System (C:)");
  expect(app.texts()).toContain("USB");
  expect(app.layout("id:disk-scan-root-drive-size-drv-c")!.x).toBeGreaterThan(app.layout("id:disk-scan-root-drive-drv-c")!.x + 100);

  // Choosing a drive scans it and moves the highlight
  await app.press("id:disk-scan-root-drive-drv-c");
  await app.press("id:disk-scan-root-pane-1");
  expect(app.accessibility("id:disk-scan-root-drive-drv-c")?.checked).toBe("true");
  expect(app.accessibility("id:disk-scan-root-drive-drv-d")?.checked).toBe("false");
  expect(app.accessibility("id:disk-scan-root-current-pane-1")?.checked).toBe("false");

  // The menu choice decides even when a drive path equals the pane folder
  // (mock D: is the pane's own folder): D: lights up, not Current Folder.
  await app.press("id:disk-scan-root-drive-drv-d");
  await app.press("id:disk-scan-root-pane-1");
  expect(app.accessibility("id:disk-scan-root-drive-drv-d")?.checked).toBe("true");
  expect(app.accessibility("id:disk-scan-root-current-pane-1")?.checked).toBe("false");
  expect(app.accessibility("id:disk-scan-root-drive-drv-c")?.checked).toBe("false");
  await app.press("id:disk-scan-root-current-pane-1");
  await app.press("id:disk-scan-root-pane-1");
  expect(app.accessibility("id:disk-scan-root-current-pane-1")?.checked).toBe("true");
  expect(app.accessibility("id:disk-scan-root-drive-drv-d")?.checked).toBe("false");
});

test("Disk Scanner Up from the scanned root moves one folder up in one click and plays the exit zoom out of the folder we left", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:pane-mode-pane-1");
  await app.press("id:pane-mode-item-diskscan-pane-1");
  await app.press("id:disk-scan-view-pane-1-treemap");
  const path = () => app.accessibility("id:disk-scan-path-pane-1")?.value;
  // The scan is rooted at the pane folder, so Up has to scan the parent
  expect(path()).toBe("D:\\Projects\\OwlCommander");
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("none");
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(true);

  await app.press("id:disk-scan-up-pane-1");
  // Same click: the parent is shown, not the folder we came from again…
  expect(path()).toBe("D:\\Projects");
  expect(app.shows("id:treemap-tile-OwlCommander")).toBe(true);
  expect(app.shows("id:treemap-tile-app-nsh")).toBe(false);
  // …and the exit zoom runs, anchored on the tile of the folder we left
  // (before ADR 0072 the target was the old folder: "exit:centre", same map).
  // The test runner completes animations at once, so the camera is idle again.
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("exit:OwlCommander");
  await app.wait(TREEMAP_ZOOM_MS + 120);
  expect(app.accessibility("id:treemap-camera-pane-1")?.value).toBe("idle");

  // Drill back in (enter zoom from its tile), then Up again inside the tree
  await app.press("id:treemap-tile-OwlCommander");
  expect(path()).toBe("D:\\Projects\\OwlCommander");
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("enter:OwlCommander");
  await app.wait(TREEMAP_ZOOM_MS + 120);
  await app.press("id:disk-scan-up-pane-1");
  expect(path()).toBe("D:\\Projects");
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("exit:OwlCommander");
  await app.wait(TREEMAP_ZOOM_MS + 120);

  // Up from D:\Projects scans the drive root ($MFT in mock) and zooms out of Projects
  await app.press("id:disk-scan-up-pane-1");
  expect(path()).toBe("D:\\");
  expect(app.shows("id:treemap-tile-Projects")).toBe(true);
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("exit:Projects");
  await app.wait(TREEMAP_ZOOM_MS + 120);
  expect(app.accessibility("id:treemap-camera-pane-1")?.value).toBe("idle");

  // A drive root has no parent: Up changes nothing and plays nothing
  await app.press("id:disk-scan-up-pane-1");
  expect(path()).toBe("D:\\");
  expect(app.shows("id:treemap-tile-Projects")).toBe(true);
  expect(app.accessibility("id:treemap-camera-pane-1")?.description).toBe("exit:Projects");
  // No re-scan left running behind the kept map
  expect(app.shows("id:disk-scan-loading-overlay-pane-1")).toBe(false);
});

test("startup transition guard (ADR 0073) is armed only for the in-process single-exe bridge", () => {
  // The guard hooks NSH's UI thread, so it must share the window's process.
  expect(shouldArmStartupGuard("in-process")).toBe(true);
  expect(shouldArmStartupGuard("subprocess")).toBe(false);
  expect(shouldArmStartupGuard("mock")).toBe(false);
});

test("command palette: Peer Transfer (tailcat) opens the remote dialog on its Peer tab", () => {
  expect(PALETTE_COMMAND_IDS).toContain("peer-transfer");
  expect(runPaletteCommand("peer-transfer")).toBe(true);
  expect(activeDialog()).toEqual({ kind: "remoteSftp", tab: "peer" });
  expect(runPaletteCommand("remote-sftp")).toBe(true);
  expect(activeDialog()).toEqual({ kind: "remoteSftp" });
  activeDialog.set(null);
});
