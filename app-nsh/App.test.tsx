import { expect, open, test } from "nsh/test";
import { candidateBridgePaths } from "./src/backend";
import {
  isMarkdownFile,
  parseMarkdownBlocks,
  parseMarkdownInline,
} from "./src/components/MarkdownPreview";
import {
  activeTipId,
  clearActiveTooltip,
  setActiveTooltip,
  TOOLTIP_DELAY_MS,
} from "./src/components/Tip";
import { OWL_FOOT, OWL_H, OWL_W } from "./src/owlCompanion";
import {
  activePaneId,
  activePaneState,
  activeWorkspaceTabId,
  addWorkspaceTab,
  APP_VERSION,
  checkForUpdates,
  clickOwl,
  closeOtherWorkspaceTabs,
  closeWorkspaceTab,
  colorMode,
  coolDownOwl,
  DEFAULT_COL_CREATED_W,
  DEFAULT_COL_MOD_W,
  dockSectionColors,
  duplicateWorkspaceTab,
  getPaneState,
  hydrateLegacyPayload,
  leftDockTab,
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
  recordSearchHistory,
  removeSearchHistory,
  renameSelectionEnd,
  reorderWorkspaceTab,
  resetOwlStateForTest,
  roundedCorners,
  searchHistory,
  selectEntry,
  selectWorkspaceTab,
  setOwlCompanionEnabled,
  setPaneColumnWidth,
  showOwlCompanion,
  showPaneGridLines,
  sortedEntries,
  statusMsg,
  stepOwl,
  themeFamilyId,
  toasts,
  togglePinWorkspaceTab,
  uiRadius,
  updateInfo,
  updatePane,
  workspaceTabs,
} from "./src/state";
import {
  badgePaletteForEntry,
  COLOR_PALETTES,
  CURATED_EXT_COLORS,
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

test("renders OwlCommander layout with Places/File/Apps dock, Drives bottom bars, .. parent row, 2-tab Preview (no Parent/Disk), Owl mascot, and full 6-tab Settings", async () => {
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

  // Original LeftDock 3 tabs: Places | File | Apps + Drives bottom bar (including USB removable badge, no fake MISSING apps)
  expect(texts).toContain("Places");
  expect(texts).toContain("File");
  expect(texts).toContain("Apps");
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

  // Switch to File tab in LeftDock (clean Add Group bar without header text)
  await app.press("File");
  const fileTabTexts = app.texts();
  expect(fileTabTexts).toContain("PROJECT CONFIGS");
  expect(fileTabTexts).toContain("KEY SOURCES");
  expect(fileTabTexts).toContain("New group");
  expect(fileTabTexts).not.toContain("FILE COLLECTIONS");

  // Switch to Apps tab in LeftDock (real Windows apps only, no LAUNCH GROUPS label, no fabricated MISSING items)
  await app.press("Apps");
  const appsTexts = app.texts();
  expect(appsTexts).toContain("Windows Terminal");
  expect(appsTexts).toContain("Notepad");
  expect(appsTexts).not.toContain("MISSING");
  expect(appsTexts).not.toContain("LAUNCH GROUPS");

  // Return to Places tab and poke Owl Companion to trigger flight/perch bubble
  await app.press("Places");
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
  expect(aboutTexts.some((t) => t.includes("Version 0.2.00"))).toBe(true);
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
  expect(app.texts()).toContain("Remote SFTP Connection");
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

  // 4. LeftDock File tab -> New group dialog
  await app.press("File");
  expect(app.texts()).toContain("New group");
  await app.press("New group");
  expect(app.texts()).toContain("New file Group");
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
  expect(app.texts()).toContain("CUSTOM CONTEXT MENU SCHEME (32 ITEMS)");

  // Clicking Toggle Open / Preview, +Sep, and Del must STILL work while native shell menu is ON!
  await app.press("Toggle Open / Preview");
  expect(app.texts()).toContain("OFF");

  await app.press("Insert separator after Open / Preview");
  expect(app.texts()).toContain("CUSTOM CONTEXT MENU SCHEME (33 ITEMS)");

  await app.press("Del >> nth=0");
  expect(app.texts()).toContain("CUSTOM CONTEXT MENU SCHEME (32 ITEMS)");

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
      sourceDir: "D:\\Programs\\OwlCommander\\Data",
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
  expect(leftHandleLayout!.width).toBe(1);
  expect(rightHandleLayout!.width).toBe(1);
  // Strict left-to-right ordering: LeftDock < LeftHandle < Center < RightHandle < RightDock
  expect(leftDockLayout!.x).toBeLessThan(centerLayout!.x);
  expect(centerLayout!.x + centerLayout!.width).toBeLessThanOrEqual(rightDockLayout!.x);

  // Verify empty LeftDock RailSection renders ONLY header bar with ZERO empty white strip underneath
  await app.press("File");
  await app.press("New group");
  await app.press("Create Group");
  expect(app.shows("id:rail-section-MY GROUP")).toBe(true);
  expect(app.shows("id:rail-body-MY GROUP")).toBe(false);
  expect(app.layout("id:rail-section-MY GROUP")!.height).toBeLessThanOrEqual(30);
  await app.press("Places");

  // Toggle Corner style -> Rounded via Theme Popover (no redundant Studio Presets!)
  await app.press("label:Theme Palette");
  const popoverTexts = app.texts();
  expect(popoverTexts).toContain("Corner style");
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
  expect(leftHandleRounded!.width).toBe(6);
  expect(rightHandleRounded!.width).toBe(6);
  expect(app.texts()).toContain("AGENTS.md");

  // Toggle back to Square (0px)
  await app.press("Square");
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(1);
  expect(app.layout("id:preview-resize-handle")!.width).toBe(1);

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
  leftDockTab.set("places");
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
  expect(metaBounds.y + metaBounds.height).toBe(rightDockBounds.y + rightDockBounds.height);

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
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(1);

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
  // Active highlight bar in Square mode is anchored at top inside pathbar
  const activeBarSq = app.layout("id:file-pane-active-bar-pane-1")!;
  expect(activeBarSq.height).toBe(2);
  expect(activeBarSq.y).toBe(pane1BarSq.y);

  await app.press("Settings");
  expect(app.shows("id:setting-corner-style-rounded")).toBe(true);
  await app.press("id:setting-corner-style-rounded");
  expect(app.accessibility("id:left-dock-container")?.value).toBe("12");
  expect(app.accessibility("id:center-panes-container")?.value).toBe("12");
  expect(app.accessibility("id:right-dock-container")?.value).toBe("12");
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(6);
  expect(app.layout("id:preview-resize-handle")!.width).toBe(6);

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

  // Item 11 (Rounded mode): DockResizeHandle has transparent 6px gap with centered 1px highlight line
  const handleRd = app.layout("id:sidebar-resize-handle")!;
  const lineRd = app.layout("id:sidebar-resize-handle-line")!;
  expect(handleRd.width).toBe(6);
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
  expect(app.layout("id:sidebar-resize-handle")!.width).toBe(1);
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
  expect(metaLayout.y + metaLayout.height).toBe(rdLayout.y + rdLayout.height);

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

test("simplifies LeftDock tabs, bordered 4px-padded section cards, untinted headers, and colored leading icons", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 1. LeftDock tab strip has no track fill; only the active tab is filled
  const isTransparent = (bg: string | null | undefined) =>
    !bg || bg === "transparent" || bg === "#00000000" || bg === "rgba(0, 0, 0, 0)";
  expect(isTransparent(app.viewStyle("id:left-dock-tab-strip")?.backgroundColor)).toBe(true);
  expect(isTransparent(app.viewStyle("id:left-dock-tab-places")?.backgroundColor)).toBe(false);
  expect(isTransparent(app.viewStyle("id:left-dock-tab-file")?.backgroundColor)).toBe(true);
  expect(isTransparent(app.viewStyle("id:left-dock-tab-apps")?.backgroundColor)).toBe(true);

  // 2. Section cards: 4-sided 1px border + 4px equal padding (5px inset all around), untinted headers, colored leading icons
  const scrollBox = app.layout("id:left-dock-scroll")!;
  const pinnedCard = app.layout("id:leftdock-pinned-section")!;
  const locationsCard = app.layout("id:leftdock-locations-section")!;
  const pinnedHdr = app.layout("id:leftdock-pinned-header")!;
  const pinnedBody = app.layout("id:leftdock-pinned-body")!;

  expect(pinnedCard.x - scrollBox.x).toBe(4);
  expect(scrollBox.x + scrollBox.width - (pinnedCard.x + pinnedCard.width)).toBe(4);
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

  // 3. Switch to File & Apps tabs: active fill follows active tab, groups have colored icons
  await app.press("id:left-dock-tab-file");
  expect(isTransparent(app.viewStyle("id:left-dock-tab-file")?.backgroundColor)).toBe(false);
  expect(isTransparent(app.viewStyle("id:left-dock-tab-places")?.backgroundColor)).toBe(true);
  expect(app.shows("id:rail-icon-PROJECT CONFIGS")).toBe(true);
  expect(app.accessibility("id:rail-icon-PROJECT CONFIGS")?.value).toBeDefined();

  await app.press("id:left-dock-tab-apps");
  expect(isTransparent(app.viewStyle("id:left-dock-tab-apps")?.backgroundColor)).toBe(false);
  expect(isTransparent(app.viewStyle("id:left-dock-tab-file")?.backgroundColor)).toBe(true);
  expect(app.shows("id:rail-icon-UTILITIES")).toBe(true);
  expect(app.accessibility("id:rail-icon-UTILITIES")?.value).toBeDefined();
  await app.press("id:left-dock-tab-places");

  // 4. Rounded mode switches card borderRadius from 0 -> 8 while keeping 4px geometry
  await app.press("Settings");
  await app.press("id:setting-corner-style-rounded");
  await app.keyboard.press("Escape");
  expect(app.accessibility("id:leftdock-pinned-section")?.value).toBe("8");
  expect(app.accessibility("id:leftdock-locations-section")?.value).toBe("8");
  const pinnedRounded = app.layout("id:leftdock-pinned-section")!;
  const scrollRounded = app.layout("id:left-dock-scroll")!;
  expect(pinnedRounded.x - scrollRounded.x).toBe(4);
  expect(pinnedRounded.y - scrollRounded.y).toBe(4);

  // Restore Square mode
  await app.press("Settings");
  await app.press("id:setting-corner-style-square");
  await app.keyboard.press("Escape");
  expect(app.accessibility("id:leftdock-pinned-section")?.value).toBe("0");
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

test("eliminates pane flash on active/switched tab click, centers PathBar pills/text within 1px, and sets tooltip delay to 100ms", async () => {
  // 1. Tooltip delay is 100ms
  expect(TOOLTIP_DELAY_MS).toBe(100);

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
});

test("lays out Theme Palette Surface Tone buttons in a non-overlapping 2x2 grid, bumps version to 0.2.00, and wires self-update UI", async () => {
  expect(APP_VERSION).toBe("0.2.00");
  const mockCheck = await checkForUpdates(false);
  expect(mockCheck).not.toBeNull();
  expect(mockCheck!.currentVersion).toBe("0.2.00");
  expect(mockCheck!.installerUrl).toContain("OwlCommander-setup.exe");
  expect(mockCheck!.portableZipUrl).toContain("OwlCommander-portable.zip");
  expect(updateInfo()?.latestVersion).toBe("0.2.00");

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

  // 2. Settings -> About displays 0.2.00 and real Check for Updates flow
  await app.press("id:titlebar-owl-button");
  expect(app.texts().some((txt) => txt.includes("Version 0.2.00"))).toBe(true);
  await app.press("id:settings-check-updates-btn");
  expect(app.shows("id:settings-update-status-text")).toBe(true);
  expect(app.texts().some((txt) => txt.includes("0.2.00 is up to date"))).toBe(true);
  await app.keyboard.press("Escape");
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
