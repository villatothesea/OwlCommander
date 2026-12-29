import { expect, open, test } from "nsh/test";
import { backend } from "./src/backend";
import {
  activeWorkspaceTabId,
  addPaneRelative,
  addWorkspaceTab,
  allPaneIds,
  applySessionObject,
  backendLive,
  closeOtherWorkspaceTabs,
  closeWorkspaceTab,
  dirs,
  duplicateWorkspaceTab,
  ensureMockFixtures,
  expandedTreePaths,
  getPaneState,
  goBack,
  goForward,
  inlineRename,
  navigatePane,
  paneLayout,
  paneMode,
  paneViewMode,
  refreshPane,
  selectWorkspaceTab,
  setPaneViewMode,
  setSplitRatio,
  startInlineRename,
  statusMsg,
  swapPanes,
  sysmonHooks,
  togglePaneMode,
  toggleSort,
  treeSelectedPath,
  treeToggleDir,
  updatePane,
  workspaceTabs,
} from "./src/state";
import {
  diskScans,
  isProcessPollingActive,
  processList,
  selectTaskProcess,
  startDiskScan,
  stopProcessPollingForTest,
  sysmonCachedTabIds,
  taskSelectedPids,
} from "./src/sysmonState";

function makeMockListDirRes(path: string) {
  return {
    path,
    provider: "local" as const,
    deleteCapability: "recycle" as const,
    entries: [
      {
        id: `id-${path}`,
        name: `item-in-${path.replace(/[^a-z0-9]/gi, "_")}.txt`,
        kind: "file" as const,
        extCategory: "text" as const,
        tag: "TXT",
        typeLabel: "Text Document",
        sizeLabel: "12 B",
        sizeBytes: 12,
        modified: "2026-12-29 12:00",
        modifiedOrder: 1,
      },
    ],
  };
}

test("3-pane cross-tab isolation: paths, history, viewMode, sort, filter, find, columns, paneViewMode, and tree state stay independent per tab", async () => {
  await ensureMockFixtures();
  const baseDirs = dirs();
  dirs.set({
    ...baseDirs,
    "C:\\": baseDirs["D:\\Projects\\OwlCommander"] ?? [],
    "D:\\Music": baseDirs["D:\\Projects\\OwlCommander\\docs"] ?? [],
    "D:\\Personal": baseDirs["C:\\Users\\demo\\Downloads"] ?? [],
    "E:\\Music\\Projects\\Hello Again": baseDirs["D:\\Projects\\OwlCommander\\app-nsh"] ?? [],
    "C:\\Users\\tx_vi\\Desktop\\PPT": baseDirs["D:\\Projects\\OwlCommander\\docs"] ?? [],
    "D:\\Work": baseDirs["D:\\Projects\\OwlCommander"] ?? [],
    "E:\\PersonalDocs": baseDirs["D:\\Projects\\OwlCommander\\docs"] ?? [],
  });

  // Two tabs with identical 3-pane layouts (pane-1 left, pane-2/pane-3 split right)
  applySessionObject(
    {
      activeWorkspaceTabId: "ws-music",
      workspaceTabs: [
        {
          id: "ws-music",
          title: "Music",
          pinned: true,
          leftPath: "D:\\Music",
          rightPath: "E:\\Music\\Projects\\Hello Again",
          paneMode: "dual",
          activePane: "pane-1",
          panes: [
            { id: "pane-1", path: "D:\\Music" },
            { id: "pane-2", path: "E:\\Music\\Projects\\Hello Again" },
            { id: "pane-3", path: "C:\\Users\\tx_vi\\Desktop\\PPT" },
          ],
          layout: {
            kind: "split",
            id: "split-1",
            dir: "h",
            ratio: 0.65,
            first: { kind: "leaf", paneId: "pane-1" },
            second: {
              kind: "split",
              id: "split-2",
              dir: "v",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-2" },
              second: { kind: "leaf", paneId: "pane-3" },
            },
          },
        },
        {
          id: "ws-personal",
          title: "Personal",
          pinned: true,
          leftPath: "D:\\Personal",
          rightPath: "D:\\Work",
          paneMode: "dual",
          activePane: "pane-1",
          panes: [
            { id: "pane-1", path: "D:\\Personal" },
            { id: "pane-2", path: "D:\\Work" },
            { id: "pane-3", path: "C:\\Users\\tx_vi\\Desktop\\PPT" },
          ],
          layout: {
            kind: "split",
            id: "split-1",
            dir: "h",
            ratio: 0.65,
            first: { kind: "leaf", paneId: "pane-1" },
            second: {
              kind: "split",
              id: "split-2",
              dir: "v",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-2" },
              second: { kind: "leaf", paneId: "pane-3" },
            },
          },
        },
      ],
    },
    true,
  );

  // Prime fine-grained pane signals
  expect(getPaneState("pane-1").path).toBe("D:\\Music");
  expect(getPaneState("pane-2").path).toBe("E:\\Music\\Projects\\Hello Again");
  expect(getPaneState("pane-3").path).toBe("C:\\Users\\tx_vi\\Desktop\\PPT");

  // Mutate all 3 panes in ws-music
  await navigatePane("pane-1", "C:\\");
  updatePane("pane-1", (p) => ({
    ...p,
    viewMode: "grid",
    filter: "abc",
    filterOpen: true,
    findOpen: true,
    findQuery: "sys",
    colSizeW: 160,
    showColExt: true,
  }));
  toggleSort("pane-1", "size");
  setPaneViewMode("pane-2", "tasks");
  selectTaskProcess("pane-2", 4242);
  updatePane("pane-3", (p) => ({ ...p, viewMode: "tree" }));
  treeToggleDir("pane-3", "C:\\Users\\tx_vi\\Desktop\\PPT\\sub");
  treeSelectedPath.update((prev) => ({
    ...prev,
    "pane-3": "C:\\Users\\tx_vi\\Desktop\\PPT\\sub",
  }));

  // Switch to ws-personal: ZERO state from ws-music may bleed
  selectWorkspaceTab("ws-personal");
  expect(activeWorkspaceTabId()).toBe("ws-personal");
  expect(getPaneState("pane-1").path).toBe("D:\\Personal");
  expect(getPaneState("pane-2").path).toBe("D:\\Work");
  expect(getPaneState("pane-3").path).toBe("C:\\Users\\tx_vi\\Desktop\\PPT");
  expect(getPaneState("pane-1").viewMode).toBe("details");
  expect(getPaneState("pane-1").sortKey).toBe("name");
  expect(getPaneState("pane-1").sortDir).toBe("asc");
  expect(getPaneState("pane-1").filter).toBe("");
  expect(getPaneState("pane-1").filterOpen).toBe(false);
  expect(getPaneState("pane-1").findOpen).toBe(false);
  expect(getPaneState("pane-1").findQuery).toBe("");
  expect(getPaneState("pane-1").showColExt).toBe(false);
  expect(paneViewMode("pane-2")).toBe("files");
  expect(taskSelectedPids()["pane-2"]).toBeUndefined();
  expect(getPaneState("pane-3").viewMode).toBe("details");
  expect(expandedTreePaths()["pane-3"] ?? {}).toEqual({});
  expect(treeSelectedPath()["pane-3"]).toBeUndefined();

  // Independently mutate ws-personal panes
  await navigatePane("pane-1", "E:\\PersonalDocs");
  updatePane("pane-1", (p) => ({ ...p, viewMode: "list" }));
  toggleSort("pane-1", "modified");
  toggleSort("pane-1", "modified"); // desc
  setPaneViewMode("pane-2", "diskscan");
  await startDiskScan("pane-2", "D:\\");
  expect(diskScans()["pane-2"]?.root).toBe("D:\\");

  // Switch back to ws-music: every ws-music mutation must be restored intact
  selectWorkspaceTab("ws-music");
  expect(getPaneState("pane-1").path).toBe("C:\\");
  expect(getPaneState("pane-1").history).toEqual(["D:\\Music", "C:\\"]);
  expect(getPaneState("pane-1").historyIndex).toBe(1);
  expect(getPaneState("pane-1").viewMode).toBe("grid");
  expect(getPaneState("pane-1").sortKey).toBe("size");
  expect(getPaneState("pane-1").sortDir).toBe("asc");
  expect(getPaneState("pane-1").filter).toBe("abc");
  expect(getPaneState("pane-1").filterOpen).toBe(true);
  expect(getPaneState("pane-1").findOpen).toBe(true);
  expect(getPaneState("pane-1").findQuery).toBe("sys");
  expect(getPaneState("pane-1").colSizeW).toBe(160);
  expect(getPaneState("pane-1").showColExt).toBe(true);
  expect(paneViewMode("pane-2")).toBe("tasks");
  expect(taskSelectedPids()["pane-2"]).toBe(4242);
  expect(diskScans()["pane-2"]).toBeUndefined();
  expect(getPaneState("pane-3").viewMode).toBe("tree");
  expect(treeSelectedPath()["pane-3"]).toBe("C:\\Users\\tx_vi\\Desktop\\PPT\\sub");

  // Switch back to ws-personal: its mutations remain intact too
  selectWorkspaceTab("ws-personal");
  expect(getPaneState("pane-1").path).toBe("E:\\PersonalDocs");
  expect(getPaneState("pane-1").history).toEqual(["D:\\Personal", "E:\\PersonalDocs"]);
  expect(getPaneState("pane-1").viewMode).toBe("list");
  expect(getPaneState("pane-1").sortKey).toBe("modified");
  expect(getPaneState("pane-1").sortDir).toBe("desc");
  expect(paneViewMode("pane-2")).toBe("diskscan");
  expect(diskScans()["pane-2"]?.root).toBe("D:\\");
});

test("split layouts, single-pane mode, addWorkspaceTab, duplicateWorkspaceTab, swapPanes, and seq monotonicity stay isolated across tabs", async () => {
  await ensureMockFixtures();
  applySessionObject(
    {
      activeWorkspaceTabId: "ws-3pane",
      workspaceTabs: [
        {
          id: "ws-3pane",
          title: "ThreePane",
          leftPath: "D:\\Projects\\OwlCommander",
          rightPath: "D:\\Projects\\OwlCommander\\app-nsh",
          paneMode: "dual",
          activePane: "pane-1",
          panes: [
            { id: "pane-1", path: "D:\\Projects\\OwlCommander" },
            { id: "pane-2", path: "D:\\Projects\\OwlCommander\\app-nsh" },
            { id: "pane-3", path: "D:\\Projects\\OwlCommander\\docs" },
          ],
          layout: {
            kind: "split",
            id: "split-1",
            dir: "h",
            ratio: 0.6,
            first: { kind: "leaf", paneId: "pane-1" },
            second: {
              kind: "split",
              id: "split-2",
              dir: "v",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-2" },
              second: { kind: "leaf", paneId: "pane-3" },
            },
          },
        },
        {
          // Tab without explicit layout/panes (legacy/default format)
          id: "ws-legacy-2pane",
          title: "LegacyDual",
          leftPath: "D:\\Projects\\OwlCommander\\docs",
          rightPath: "C:\\Users\\demo\\Downloads",
          paneMode: "dual",
        },
      ],
    },
    true,
  );

  // Adding a 4th pane in ws-3pane must NOT collide with existing pane-3 or split-2
  addPaneRelative("down", "C:\\Users\\demo\\Downloads", "pane-1");
  const idsAfterAdd = allPaneIds();
  expect(idsAfterAdd.length).toBe(4);
  expect(new Set(idsAfterAdd).size).toBe(4);

  // Switching to ws-legacy-2pane must NOT inherit ws-3pane's 4-pane layout!
  selectWorkspaceTab("ws-legacy-2pane");
  expect(allPaneIds()).toEqual(["pane-1", "pane-2"]);
  expect(getPaneState("pane-1").path).toBe("D:\\Projects\\OwlCommander\\docs");
  expect(getPaneState("pane-2").path).toBe("C:\\Users\\demo\\Downloads");

  // Swap panes in ws-legacy-2pane and verify synced tab keeps swapped paths
  swapPanes();
  expect(getPaneState("pane-1").path).toBe("C:\\Users\\demo\\Downloads");
  expect(getPaneState("pane-2").path).toBe("D:\\Projects\\OwlCommander\\docs");

  // Toggle single mode on ws-legacy-2pane, switch away & back: paneMode stays "single"
  togglePaneMode();
  expect(paneMode()).toBe("single");
  selectWorkspaceTab("ws-3pane");
  expect(paneMode()).toBe("dual");
  expect(allPaneIds().length).toBe(4);

  selectWorkspaceTab("ws-legacy-2pane");
  expect(paneMode()).toBe("single");
  expect(getPaneState("pane-1").path).toBe("C:\\Users\\demo\\Downloads");
  expect(getPaneState("pane-2").path).toBe("D:\\Projects\\OwlCommander\\docs");

  // addWorkspaceTab creates a clean isolated tab (no leaked viewMode/layout from ws-3pane)
  selectWorkspaceTab("ws-3pane");
  updatePane("pane-1", (p) => ({ ...p, viewMode: "grid", filter: "xyz", filterOpen: true }));
  setSplitRatio("split-1", 0.35);
  const layoutIn3Pane = paneLayout();
  expect(layoutIn3Pane.kind).toBe("split");
  const ratioIn3Pane = layoutIn3Pane.kind === "split" ? layoutIn3Pane.ratio : 0;

  addWorkspaceTab("D:\\Projects\\OwlCommander\\docs");
  const addedTabId = activeWorkspaceTabId();
  expect(allPaneIds()).toEqual(["pane-1", "pane-2"]);
  expect(getPaneState("pane-1").path).toBe("D:\\Projects\\OwlCommander\\docs");
  expect(getPaneState("pane-1").viewMode).toBe("details");
  expect(getPaneState("pane-1").filter).toBe("");

  // Duplicating an INACTIVE tab (ws-3pane) applies its panes/layout & deep-clones it
  duplicateWorkspaceTab("ws-3pane");
  const dupTabId = activeWorkspaceTabId();
  expect(dupTabId).not.toBe("ws-3pane");
  expect(dupTabId).not.toBe(addedTabId);
  expect(allPaneIds().length).toBe(4);
  expect(getPaneState("pane-1").viewMode).toBe("grid");
  expect(getPaneState("pane-1").filter).toBe("xyz");
  const dupLayout = paneLayout();
  expect(dupLayout.kind).toBe("split");
  if (dupLayout.kind === "split") {
    expect(dupLayout.ratio).toBeCloseTo(ratioIn3Pane, 4);
  }

  // Mutating the duplicated tab must NOT affect ws-3pane
  await navigatePane("pane-1", "C:\\Users\\demo\\Downloads");
  updatePane("pane-1", (p) => ({ ...p, viewMode: "list", filter: "" }));
  selectWorkspaceTab("ws-3pane");
  expect(getPaneState("pane-1").path).toBe("D:\\Projects\\OwlCommander");
  expect(getPaneState("pane-1").viewMode).toBe("grid");
  expect(getPaneState("pane-1").filter).toBe("xyz");
});

test("live-backend async race: stale listDir from previous tab never overwrites target tab path or selection", async () => {
  await ensureMockFixtures();
  const origListDir = backend.listDir.bind(backend);
  const origWatchPane = backend.watchPane.bind(backend);
  const origSaveStorage = backend.saveStorage.bind(backend);
  const origGetIconsBatch = backend.getIconsBatch.bind(backend);
  const origWasLive = backendLive();

  const pendingByPath = new Map<string, (() => void)[]>();
  const watchedCalls: { paneId: string; path: string }[] = [];

  const backendStub = backend as unknown as {
    listDir: (path: string) => Promise<ReturnType<typeof makeMockListDirRes>>;
    watchPane: (paneId: string, path: string) => Promise<void>;
    saveStorage: (key: string, value: unknown) => Promise<void>;
    getIconsBatch: () => Promise<{ icons: Record<string, string>; accents: Record<string, string> }>;
  };

  backendStub.listDir = (path: string) =>
    new Promise((resolve) => {
      const finish = () => resolve(makeMockListDirRes(path));
      const list = pendingByPath.get(path) ?? [];
      list.push(finish);
      pendingByPath.set(path, list);
    });
  backendStub.watchPane = (paneId: string, path: string) => {
    watchedCalls.push({ paneId, path });
    return Promise.resolve();
  };
  backendStub.saveStorage = () => Promise.resolve();
  backendStub.getIconsBatch = () => Promise.resolve({ icons: {}, accents: {} });

  const flushPath = (path: string) => {
    const list = pendingByPath.get(path) ?? [];
    pendingByPath.delete(path);
    for (const fn of list) fn();
  };

  try {
    backendLive.set(true);
    applySessionObject(
      {
        activeWorkspaceTabId: "ws-a",
        workspaceTabs: [
          {
            id: "ws-a",
            title: "Music",
            leftPath: "D:\\Music",
            rightPath: "E:\\Music",
            paneMode: "dual",
            activePane: "pane-1",
            panes: [
              { id: "pane-1", path: "D:\\Music" },
              { id: "pane-2", path: "E:\\Music" },
            ],
            layout: {
              kind: "split",
              id: "split-1",
              dir: "h",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-1" },
              second: { kind: "leaf", paneId: "pane-2" },
            },
          },
          {
            id: "ws-b",
            title: "Personal",
            leftPath: "D:\\Personal",
            rightPath: "E:\\Personal",
            paneMode: "dual",
            activePane: "pane-1",
            panes: [
              { id: "pane-1", path: "D:\\Personal" },
              { id: "pane-2", path: "E:\\Personal" },
            ],
            layout: {
              kind: "split",
              id: "split-1",
              dir: "h",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-1" },
              second: { kind: "leaf", paneId: "pane-2" },
            },
          },
        ],
      },
      true,
    );

    // Start slow navigation in ws-a: pane-1 -> C:\
    const navPromise = navigatePane("pane-1", "C:\\");

    // Before C:\ finishes loading, switch to ws-b!
    selectWorkspaceTab("ws-b");
    expect(activeWorkspaceTabId()).toBe("ws-b");
    expect(getPaneState("pane-1").path).toBe("D:\\Personal");

    // ws-b's D:\Personal resolves first
    flushPath("D:\\Personal");
    flushPath("E:\\Personal");
    await new Promise((r) => setTimeout(r, 10));
    expect(getPaneState("pane-1").path).toBe("D:\\Personal");

    // NOW ws-a's slow C:\ resolves out-of-order!
    watchedCalls.length = 0;
    flushPath("C:\\");
    const navOk = await navPromise;
    await new Promise((r) => setTimeout(r, 10));

    // Stale ws-a response MUST be discarded: ws-b stays on D:\Personal and never watches C:\
    expect(navOk).toBe(false);
    expect(activeWorkspaceTabId()).toBe("ws-b");
    expect(getPaneState("pane-1").path).toBe("D:\\Personal");
    expect(getPaneState("pane-2").path).toBe("E:\\Personal");
    expect(watchedCalls.some((c) => c.path === "C:\\")).toBe(false);
    expect(workspaceTabs().find((t) => t.id === "ws-b")?.leftPath).toBe("D:\\Personal");
  } finally {
    backendLive.set(origWasLive);
    backendStub.listDir = origListDir as unknown as typeof backendStub.listDir;
    backendStub.watchPane = origWatchPane as unknown as typeof backendStub.watchPane;
    backendStub.saveStorage = origSaveStorage as unknown as typeof backendStub.saveStorage;
    backendStub.getIconsBatch = origGetIconsBatch as unknown as typeof backendStub.getIconsBatch;
  }
});

test("headless UI: changing pane path & viewMode in ws-1 never bleeds into ws-2 and restores when returning to ws-1", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // ws-1 starts with pane-1 on D:\Projects\OwlCommander in Details view (column header Name visible)
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:OwlCommander")).toBe(true);
  expect(app.shows("id:col-header-name-pane-1")).toBe(true);

  // Navigate pane-1 in ws-1 to Downloads via LeftDock, and switch pane-1 to Thumbnail Grid view
  await app.press("id:left-dock-container >> text:Downloads");
  await app.wait(60);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:Downloads")).toBe(true);

  await app.press("Thumbnail Grid");
  await app.wait(60);
  // Grid view hides Details column header
  expect(app.shows("id:col-header-name-pane-1")).toBe(false);

  // Switch to ws-2: must show ws-2's own path ("docs") AND Details view (column header visible)!
  await app.press("id:workspace-tab-ws-2");
  await app.wait(80);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:docs")).toBe(true);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:Downloads")).toBe(false);
  expect(app.shows("id:col-header-name-pane-1")).toBe(true);

  // Switch back to ws-1: must restore Downloads AND Thumbnail Grid view!
  await app.press("id:workspace-tab-ws-1");
  await app.wait(80);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:Downloads")).toBe(true);
  expect(app.shows("id:col-header-name-pane-1")).toBe(false);
});

test("P1 inlineRename cancels on tab switch, add, duplicate, and session restore; target tab keyboard actions stay unlocked", async () => {
  await ensureMockFixtures();
  applySessionObject(
    {
      activeWorkspaceTabId: "ws-ren-1",
      workspaceTabs: [
        {
          id: "ws-ren-1",
          title: "Tab1",
          leftPath: "D:\\Projects\\OwlCommander",
          rightPath: "D:\\Projects\\OwlCommander\\app-nsh",
          paneMode: "dual",
        },
        {
          id: "ws-ren-2",
          title: "Tab2",
          leftPath: "D:\\Projects\\OwlCommander",
          rightPath: "D:\\Projects\\OwlCommander\\docs",
          paneMode: "dual",
        },
      ],
    },
    true,
  );

  startInlineRename("pane-1");
  expect(inlineRename()).not.toBeNull();
  selectWorkspaceTab("ws-ren-2");
  expect(inlineRename()).toBeNull();

  startInlineRename("pane-1");
  expect(inlineRename()).not.toBeNull();
  addWorkspaceTab("D:\\Projects\\OwlCommander\\docs");
  expect(inlineRename()).toBeNull();

  startInlineRename("pane-1");
  expect(inlineRename()).not.toBeNull();
  duplicateWorkspaceTab(activeWorkspaceTabId());
  expect(inlineRename()).toBeNull();

  startInlineRename("pane-1");
  expect(inlineRename()).not.toBeNull();
  applySessionObject(
    {
      activeWorkspaceTabId: "ws-ren-1",
      workspaceTabs: [
        {
          id: "ws-ren-1",
          title: "Tab1",
          leftPath: "D:\\Projects\\OwlCommander",
          rightPath: "D:\\Projects\\OwlCommander\\app-nsh",
          paneMode: "dual",
        },
      ],
    },
    true,
  );
  expect(inlineRename()).toBeNull();

  // Headless UI: start F2 inline rename on ws-1, switch to ws-2, verify rename input gone and Space opens Quick Look
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:center-panes-container >> text:Cargo.toml");
  await app.press("Rename (F2)");
  await app.wait(40);
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(true);

  await app.press("id:workspace-tab-ws-2");
  await app.wait(60);
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(false);

  await app.keyboard.press("space");
  await app.wait(80);
  expect(app.shows("text:Copy Path") && app.shows("text:Edit File")).toBe(true);
});

test("P1/P2 sysmon: background Disk Scan writes back across tab switch, Task Manager polling/session restore/duplicate work, and close tab never leaks cache", async () => {
  await ensureMockFixtures();
  const origDiskScanStart = backend.diskScanStart.bind(backend);
  const origSysProcesses = backend.sysProcesses.bind(backend);
  const origListDir = backend.listDir.bind(backend);
  const origWatchPane = backend.watchPane.bind(backend);
  const origSaveStorage = backend.saveStorage.bind(backend);
  const origGetIconsBatch = backend.getIconsBatch.bind(backend);
  const origWasLive = backendLive();

  const deferredScans = new Map<
    string,
    { resolve: (res: unknown) => void; reject: (err: Error) => void }
  >();
  let scanCallCount = 0;
  let procCallCount = 0;

  const backendStub = backend as unknown as {
    diskScanStart: (req: { root: string; scanId: string }) => Promise<unknown>;
    sysProcesses: () => Promise<{ processes: unknown[]; cpuSampled: boolean }>;
    listDir: (path: string) => Promise<ReturnType<typeof makeMockListDirRes>>;
    watchPane: () => Promise<void>;
    saveStorage: () => Promise<void>;
    getIconsBatch: () => Promise<{ icons: Record<string, string>; accents: Record<string, string> }>;
  };

  backendStub.diskScanStart = (req) => {
    scanCallCount += 1;
    if (req.root === "C:\\" || req.root === "D:\\") {
      return new Promise((resolve, reject) => {
        deferredScans.set(req.root, { resolve, reject });
      });
    }
    return Promise.resolve({
      scanId: req.scanId,
      root: req.root,
      totalBytes: 1024,
      allocatedBytes: 1024,
      totalFiles: 1,
      totalDirs: 1,
      elapsedMs: 5,
      method: "fast-scan",
      fromCache: false,
      tree: { name: req.root, path: req.root, isDir: true, sizeBytes: 1024, allocatedBytes: 1024, files: 1, dirs: 1, children: [] },
    });
  };
  backendStub.sysProcesses = () => {
    procCallCount += 1;
    return Promise.resolve({
      processes: [{ pid: 9001, ppid: 0, name: "owl-test.exe", cpuPercent: 1.2, memBytes: 1024, exePath: "C:\\owl.exe", exeDir: "C:\\", critical: false }],
      cpuSampled: true,
    });
  };
  backendStub.listDir = (path) => Promise.resolve(makeMockListDirRes(path));
  backendStub.watchPane = () => Promise.resolve();
  backendStub.saveStorage = () => Promise.resolve();
  backendStub.getIconsBatch = () => Promise.resolve({ icons: {}, accents: {} });

  try {
    backendLive.set(true);
    applySessionObject(
      {
        activeWorkspaceTabId: "ws-sys-a",
        workspaceTabs: [
          {
            id: "ws-sys-a",
            title: "SysA",
            leftPath: "D:\\A",
            rightPath: "E:\\A",
            paneMode: "dual",
          },
          {
            id: "ws-sys-b",
            title: "SysB",
            leftPath: "D:\\B",
            rightPath: "E:\\B",
            paneMode: "dual",
          },
        ],
      },
      true,
    );

    // 1. Background Disk Scan completion + progress while switched away to ws-sys-b
    setPaneViewMode("pane-1", "diskscan");
    const scanPromiseA = startDiskScan("pane-1", "C:\\");
    const scanIdA = diskScans()["pane-1"]!.scanId;
    expect(diskScans()["pane-1"]?.loading).toBe(true);

    selectWorkspaceTab("ws-sys-b");
    expect(diskScans()["pane-1"]).toBeUndefined();

    sysmonHooks.onDiskProgress?.({
      scanId: scanIdA,
      files: 42,
      dirs: 7,
      bytes: 4096,
      elapsedMs: 12,
      current: "C:\\Windows",
    });
    expect(diskScans()["pane-1"]).toBeUndefined();

    deferredScans.get("C:\\")!.resolve({
      scanId: scanIdA,
      root: "C:\\",
      totalBytes: 4096,
      allocatedBytes: 4096,
      totalFiles: 42,
      totalDirs: 7,
      elapsedMs: 20,
      method: "fast-scan",
      fromCache: false,
      tree: { name: "C:\\", path: "C:\\", isDir: true, sizeBytes: 4096, allocatedBytes: 4096, files: 42, dirs: 7, children: [] },
    });
    await scanPromiseA;
    expect(diskScans()["pane-1"]).toBeUndefined();

    // Switching back to ws-sys-a must show completed result (loading: false), NOT stuck loading!
    selectWorkspaceTab("ws-sys-a");
    expect(diskScans()["pane-1"]?.loading).toBe(false);
    expect(diskScans()["pane-1"]?.result?.totalFiles).toBe(42);

    // 2. Background Disk Scan error path writes error back to originating tab without sticking loading
    const scanPromiseErr = startDiskScan("pane-1", "D:\\");
    selectWorkspaceTab("ws-sys-b");
    deferredScans.get("D:\\")!.reject(new Error("Access denied"));
    await scanPromiseErr;
    selectWorkspaceTab("ws-sys-a");
    expect(diskScans()["pane-1"]?.loading).toBe(false);
    expect(diskScans()["pane-1"]?.error).toBe("Access denied");

    // 3. Task Manager polling restarts on switching back after timer stopped
    setPaneViewMode("pane-2", "tasks");
    selectTaskProcess("pane-2", 9001);
    expect(isProcessPollingActive()).toBe(true);
    selectWorkspaceTab("ws-sys-b");
    stopProcessPollingForTest();
    expect(isProcessPollingActive()).toBe(false);
    const procCountBefore = procCallCount;
    selectWorkspaceTab("ws-sys-a");
    expect(isProcessPollingActive()).toBe(true);
    expect(procCallCount).toBeGreaterThan(procCountBefore);

    // 4. duplicateWorkspaceTab clones DiskScan & Task Manager state (non-empty!)
    await startDiskScan("pane-1", "E:\\");
    expect(diskScans()["pane-1"]?.result?.root).toBe("E:\\");
    duplicateWorkspaceTab("ws-sys-a");
    const dupId = activeWorkspaceTabId();
    expect(paneViewMode("pane-1")).toBe("diskscan");
    expect(diskScans()["pane-1"]?.result?.root).toBe("E:\\");
    expect(taskSelectedPids()["pane-2"]).toBe(9001);

    // 5. Closing active tab (and closeOtherWorkspaceTabs) never resurrects closed tab in sysmonByTab
    closeWorkspaceTab(dupId, true);
    expect(sysmonCachedTabIds()).not.toContain(dupId);
    selectWorkspaceTab("ws-sys-a");
    closeOtherWorkspaceTabs("ws-sys-b");
    expect(sysmonCachedTabIds()).not.toContain("ws-sys-a");

    // 6. Session restore with paneViewMode: "tasks" & "diskscan" activates both and resets old cache
    stopProcessPollingForTest();
    processList.set([]);
    const scansBeforeRestore = scanCallCount;
    const procsBeforeRestore = procCallCount;
    applySessionObject(
      {
        activeWorkspaceTabId: "ws-restored",
        workspaceTabs: [
          {
            id: "ws-restored",
            title: "RestoredSys",
            leftPath: "D:\\R",
            rightPath: "E:\\R",
            paneMode: "dual",
            activePane: "pane-1",
            panes: [
              { id: "pane-1", path: "D:\\R", paneViewMode: "diskscan" },
              { id: "pane-2", path: "E:\\R", paneViewMode: "tasks" },
            ],
            layout: {
              kind: "split",
              id: "split-1",
              dir: "h",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-1" },
              second: { kind: "leaf", paneId: "pane-2" },
            },
          },
        ],
      },
      true,
    );
    await new Promise((r) => setTimeout(r, 15));
    expect(sysmonCachedTabIds()).toEqual([]);
    expect(scanCallCount).toBeGreaterThan(scansBeforeRestore);
    expect(diskScans()["pane-1"]?.result?.root).toBe("D:\\R");
    expect(procCallCount).toBeGreaterThan(procsBeforeRestore);
    expect(processList().length).toBeGreaterThan(0);
    expect(isProcessPollingActive()).toBe(true);
  } finally {
    stopProcessPollingForTest();
    backendLive.set(origWasLive);
    backendStub.diskScanStart = origDiskScanStart as unknown as typeof backendStub.diskScanStart;
    backendStub.sysProcesses = origSysProcesses as unknown as typeof backendStub.sysProcesses;
    backendStub.listDir = origListDir as unknown as typeof backendStub.listDir;
    backendStub.watchPane = origWatchPane as unknown as typeof backendStub.watchPane;
    backendStub.saveStorage = origSaveStorage as unknown as typeof backendStub.saveStorage;
    backendStub.getIconsBatch = origGetIconsBatch as unknown as typeof backendStub.getIconsBatch;
  }
});

test("P2 same-tab slow navigatePane preempted by refreshPane/goBack/goForward never triggers false Location not found error", async () => {
  await ensureMockFixtures();
  const origListDir = backend.listDir.bind(backend);
  const origWatchPane = backend.watchPane.bind(backend);
  const origSaveStorage = backend.saveStorage.bind(backend);
  const origGetIconsBatch = backend.getIconsBatch.bind(backend);
  const origWasLive = backendLive();

  const resolvers = new Map<string, ((v: ReturnType<typeof makeMockListDirRes>) => void)[]>();
  const backendStub = backend as unknown as {
    listDir: (path: string) => Promise<ReturnType<typeof makeMockListDirRes>>;
    watchPane: () => Promise<void>;
    saveStorage: () => Promise<void>;
    getIconsBatch: () => Promise<{ icons: Record<string, string>; accents: Record<string, string> }>;
  };

  backendStub.listDir = (path) =>
    new Promise((resolve) => {
      const list = resolvers.get(path) ?? [];
      list.push(resolve);
      resolvers.set(path, list);
    });
  backendStub.watchPane = () => Promise.resolve();
  backendStub.saveStorage = () => Promise.resolve();
  backendStub.getIconsBatch = () => Promise.resolve({ icons: {}, accents: {} });

  const flush = (path: string) => {
    const list = resolvers.get(path) ?? [];
    resolvers.delete(path);
    for (const r of list) r(makeMockListDirRes(path));
  };

  try {
    backendLive.set(true);
    applySessionObject(
      {
        activeWorkspaceTabId: "ws-nav",
        workspaceTabs: [
          {
            id: "ws-nav",
            title: "Nav",
            leftPath: "D:\\One",
            rightPath: "D:\\Two",
            paneMode: "dual",
            activePane: "pane-1",
            panes: [
              { id: "pane-1", path: "D:\\Two", history: ["D:\\One", "D:\\Two"], historyIndex: 1 },
              { id: "pane-2", path: "D:\\Two" },
            ],
            layout: {
              kind: "split",
              id: "split-1",
              dir: "h",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-1" },
              second: { kind: "leaf", paneId: "pane-2" },
            },
          },
        ],
      },
      true,
    );

    // 1. Preempt slow navigatePane with refreshPane
    const slow1 = navigatePane("pane-1", "D:\\SlowA");
    refreshPane("pane-1");
    flush("D:\\Two");
    flush("D:\\SlowA");
    expect(await slow1).toBe(false);
    expect(getPaneState("pane-1").path).toBe("D:\\Two");
    expect(getPaneState("pane-1").addressError ?? null).toBeNull();
    expect(statusMsg()).not.toContain("Location not found");

    // 2. Preempt slow navigatePane with goBack, then goForward
    const slow2 = navigatePane("pane-1", "D:\\SlowB");
    goBack("pane-1");
    flush("D:\\One");
    flush("D:\\SlowB");
    expect(await slow2).toBe(false);
    expect(getPaneState("pane-1").path).toBe("D:\\One");
    expect(getPaneState("pane-1").addressError ?? null).toBeNull();

    const slow3 = navigatePane("pane-1", "D:\\SlowC");
    goForward("pane-1");
    flush("D:\\Two");
    flush("D:\\SlowC");
    expect(await slow3).toBe(false);
    expect(getPaneState("pane-1").path).toBe("D:\\Two");
    expect(getPaneState("pane-1").addressError ?? null).toBeNull();
  } finally {
    backendLive.set(origWasLive);
    backendStub.listDir = origListDir as unknown as typeof backendStub.listDir;
    backendStub.watchPane = origWatchPane as unknown as typeof backendStub.watchPane;
    backendStub.saveStorage = origSaveStorage as unknown as typeof backendStub.saveStorage;
    backendStub.getIconsBatch = origGetIconsBatch as unknown as typeof backendStub.getIconsBatch;
  }
});

test("P1 same-directory tab switch resets scrollTop & keeps drag/hit coordinates aligned across details/grid/list/tree views", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 420, platform: "windows" });

  // Duplicate ws-1 so two tabs browse the exact same directory in pane-1 (D:\Projects\OwlCommander)
  await app.rightClick("id:workspace-tab-ws-1");
  await app.wait(60);
  await app.press("Duplicate tab");
  await app.wait(80);

  // Scroll pane-1 down in the duplicated tab so scrollTop > 0, then switch back to ws-1 (same directory)
  const listBox = app.layout("id:file-list-pane-1")!;
  expect(listBox).not.toBeNull();
  await app.wheel("id:file-list-pane-1", { y: 180 });
  await app.wait(60);

  await app.press("id:workspace-tab-ws-1");
  await app.wait(80);

  // Dragging AGENTS.md onto the "docs" folder row in ws-1 directly exercises hitDropTarget + scrollTop:
  // with scrollTop reset to 0, it must target "docs" (not a row shifted down by stale scrollTop).
  const srcBox = app.layout("id:file-list-pane-1 >> text:AGENTS.md")!;
  const dstBox = app.layout("id:file-list-pane-1 >> text:docs")!;
  expect(srcBox).not.toBeNull();
  expect(dstBox).not.toBeNull();
  await app.dragAndHold(
    "id:file-list-pane-1 >> text:AGENTS.md",
    {
      x: Math.round(dstBox.x + dstBox.width / 2 - (srcBox.x + srcBox.width / 2)),
      y: Math.round(dstBox.y + dstBox.height / 2 - (srcBox.y + srcBox.height / 2)),
    },
    { hold: 20 },
  );
  expect(app.shows("id:file-drag-ghost")).toBe(true);
  expect(app.texts()).toContain("Move 1 item(s) to docs");
  await app.drop();

  // Verify switching views (Grid / Compact List / File Tree) and scrolling across same-directory tabs
  await app.press("Thumbnail Grid");
  await app.wait(60);
  expect(app.shows("id:grid-list-pane-1")).toBe(true);
  await app.wheel("id:file-list-pane-1", { y: 200 });
  await app.wait(40);

  await app.press("Compact List");
  await app.wait(60);
  expect(app.shows("id:compact-list-pane-1")).toBe(true);

  await app.press("File Tree View");
  await app.wait(60);
  expect(app.shows("id:file-tree-pane-1")).toBe(true);
});

test("C-020 Bug 1: VILLA real 6-tab pinned session (shared mid-left) isolates LeftDock drive switch across 3 Personal <-> 2 Music <-> 5 PPT <-> 1 VideCoding", async () => {
  await ensureMockFixtures();
  const origListDir = backend.listDir.bind(backend);
  const origWatchPane = backend.watchPane.bind(backend);
  const origSaveStorage = backend.saveStorage.bind(backend);
  const origGetIconsBatch = backend.getIconsBatch.bind(backend);
  const origWasLive = backendLive();

  const backendStub = backend as unknown as {
    listDir: (path: string) => Promise<ReturnType<typeof makeMockListDirRes>>;
    watchPane: () => Promise<void>;
    saveStorage: () => Promise<void>;
    getIconsBatch: () => Promise<{ icons: Record<string, string>; accents: Record<string, string> }>;
  };
  backendStub.listDir = (path) => Promise.resolve(makeMockListDirRes(path));
  backendStub.watchPane = () => Promise.resolve();
  backendStub.saveStorage = () => Promise.resolve();
  backendStub.getIconsBatch = () => Promise.resolve({ icons: {}, accents: {} });

  try {
    backendLive.set(true);
    applySessionObject(
      {
        activeWorkspaceTabId: "legacy-tab-11",
        workspaceTabs: [
          {
            id: "legacy-tab-1",
            title: "VideCoding",
            pinned: true,
            accent: "#c23a74",
            activePane: "mid-10",
            leftPath: "D:\\",
            rightPath: "E:\\Villa\\VibeCoding\\ANNA",
            paneMode: "dual",
            panes: [
              { id: "mid-left", path: "D:\\" },
              { id: "mid-10", path: "E:\\Villa\\VibeCoding\\ANNA" },
              { id: "mid-right", path: "E:\\Music\\Projects\\Hello Again" },
              { id: "mid-4", path: "E:\\Villa\\VibeCoding\\QuairMatrix\\samples" },
            ],
            layout: {
              kind: "split",
              id: "legacy-split-3",
              dir: "h",
              ratio: 0.66,
              first: {
                kind: "split",
                id: "legacy-split-1",
                dir: "h",
                ratio: 0.5,
                first: { kind: "leaf", paneId: "mid-left" },
                second: { kind: "leaf", paneId: "mid-10" },
              },
              second: {
                kind: "split",
                id: "legacy-split-2",
                dir: "v",
                ratio: 0.5,
                first: { kind: "leaf", paneId: "mid-right" },
                second: { kind: "leaf", paneId: "mid-4" },
              },
            },
          },
          {
            id: "legacy-tab-10",
            title: "Music",
            pinned: true,
            accent: "#4fab78",
            activePane: "mid-left",
            leftPath: "C:\\",
            rightPath: "E:\\Music\\Projects\\Hello Again",
            paneMode: "dual",
            panes: [
              { id: "mid-left", path: "C:\\" },
              { id: "mid-right", path: "E:\\Music\\Projects\\Hello Again" },
              { id: "pane-3", path: "C:\\Users\\tx_vi\\Desktop\\PPT" },
            ],
            layout: {
              kind: "split",
              id: "legacy-split-4",
              dir: "h",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "mid-left" },
              second: {
                kind: "split",
                id: "split-2",
                dir: "v",
                ratio: 0.5,
                first: { kind: "leaf", paneId: "mid-right" },
                second: { kind: "leaf", paneId: "pane-3" },
              },
            },
          },
          {
            id: "legacy-tab-11",
            title: "Personal",
            pinned: true,
            accent: "#a0ab4f",
            activePane: "mid-left",
            leftPath: "C:\\",
            rightPath: "D:\\Programs\\CatCursor",
            paneMode: "dual",
            panes: [
              { id: "mid-left", path: "C:\\" },
              { id: "mid-6", path: "D:\\Programs\\CatCursor" },
              { id: "mid-right", path: "E:\\Music\\Projects\\Hello Again" },
              { id: "mid-7", path: "E:\\Villa\\Personal\\oTHETS" },
              { id: "mid-5", path: "E:\\Villa\\Personal\\Writing" },
              { id: "mid-8", path: "E:\\Villa\\Work\\2611" },
            ],
            layout: {
              kind: "split",
              id: "legacy-split-9",
              dir: "h",
              ratio: 0.33,
              first: {
                kind: "split",
                id: "legacy-split-5",
                dir: "v",
                ratio: 0.5,
                first: { kind: "leaf", paneId: "mid-left" },
                second: { kind: "leaf", paneId: "mid-6" },
              },
              second: {
                kind: "split",
                id: "legacy-split-8",
                dir: "v",
                ratio: 0.5,
                first: {
                  kind: "split",
                  id: "legacy-split-6",
                  dir: "h",
                  ratio: 0.5,
                  first: { kind: "leaf", paneId: "mid-right" },
                  second: { kind: "leaf", paneId: "mid-7" },
                },
                second: {
                  kind: "split",
                  id: "legacy-split-7",
                  dir: "h",
                  ratio: 0.5,
                  first: { kind: "leaf", paneId: "mid-5" },
                  second: { kind: "leaf", paneId: "mid-8" },
                },
              },
            },
          },
          {
            id: "ws-mx8e3ga4-1",
            title: "PPT",
            accent: "#6C5CE7",
            activePane: "pane-3",
            leftPath: "C:\\Users\\tx_vi\\Desktop\\PPT",
            rightPath: "C:\\Users\\tx_vi\\Desktop\\PPT",
            paneMode: "dual",
            panes: [
              { id: "pane-3", path: "C:\\Users\\tx_vi\\Desktop\\PPT" },
              { id: "pane-3", path: "C:\\Users\\tx_vi\\Desktop\\PPT" },
            ],
            layout: {
              kind: "split",
              id: "split-2",
              dir: "h",
              ratio: 0.5,
              first: { kind: "leaf", paneId: "pane-3" },
              second: { kind: "leaf", paneId: "pane-3" },
            },
          },
        ],
      },
      true,
    );

    // On 3 Personal (pinned), switch mid-left to E:\ (simulating clicking Composing (E:) in LeftDock)
    expect(getPaneState("mid-left").path).toBe("C:\\");
    await navigatePane("mid-left", "E:\\");
    expect(getPaneState("mid-left").path).toBe("E:\\");

    // Switch to 2 Music (pinned): mid-left MUST stay C:\, NOT E:\!
    selectWorkspaceTab("legacy-tab-10");
    await new Promise((r) => setTimeout(r, 15));
    expect(getPaneState("mid-left").path).toBe("C:\\");
    expect(getPaneState("mid-right").path).toBe("E:\\Music\\Projects\\Hello Again");

    // Switch to 1 VideCoding (pinned): mid-left MUST stay D:\!
    selectWorkspaceTab("legacy-tab-1");
    await new Promise((r) => setTimeout(r, 15));
    expect(getPaneState("mid-left").path).toBe("D:\\");

    // Switch through 5 PPT (which does NOT have mid-left!), then back to 3 Personal & 2 Music
    selectWorkspaceTab("ws-mx8e3ga4-1");
    await new Promise((r) => setTimeout(r, 15));
    selectWorkspaceTab("legacy-tab-11");
    await new Promise((r) => setTimeout(r, 15));
    expect(getPaneState("mid-left").path).toBe("E:\\");

    selectWorkspaceTab("legacy-tab-10");
    await new Promise((r) => setTimeout(r, 15));
    expect(getPaneState("mid-left").path).toBe("C:\\");
  } finally {
    backendLive.set(origWasLive);
    backendStub.listDir = origListDir as unknown as typeof backendStub.listDir;
    backendStub.watchPane = origWatchPane as unknown as typeof backendStub.watchPane;
    backendStub.saveStorage = origSaveStorage as unknown as typeof backendStub.saveStorage;
    backendStub.getIconsBatch = origGetIconsBatch as unknown as typeof backendStub.getIconsBatch;
  }

  // Headless UI: click LeftDock DRIVES on ws-1 -> switch to ws-2 -> switch through ws-3 -> back to ws-1 & ws-2
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:leftdock-drive-drv-c");
  await app.wait(60);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:C:")).toBe(true);

  await app.press("id:workspace-tab-ws-2");
  await app.wait(60);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:docs")).toBe(true);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:C:")).toBe(false);

  await app.press("id:workspace-tab-ws-3");
  await app.wait(60);
  await app.press("id:workspace-tab-ws-1");
  await app.wait(60);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:C:")).toBe(true);

  await app.press("id:workspace-tab-ws-2");
  await app.wait(60);
  expect(app.shows("id:file-pane-pathbar-pane-1 >> text:docs")).toBe(true);
});

test("C-020 Bug 2: duplicate paneId in persisted session.json self-heals AND single-pane Add Pane Left renders two live interactive panes", async () => {
  await ensureMockFixtures();

  // Part A: VILLA's exact corrupted 5 PPT tab with duplicate leaf paneId "pane-3" on both sides of split-2
  applySessionObject(
    {
      activeWorkspaceTabId: "ws-mx8e3ga4-1",
      workspaceTabs: [
        {
          id: "ws-mx8e3ga4-1",
          title: "PPT",
          accent: "#6C5CE7",
          activePane: "pane-3",
          leftPath: "C:\\Users\\tx_vi\\Desktop\\PPT",
          rightPath: "C:\\Users\\tx_vi\\Desktop\\PPT",
          paneMode: "dual",
          panes: [
            { id: "pane-3", path: "C:\\Users\\tx_vi\\Desktop\\PPT" },
            { id: "pane-3", path: "C:\\Users\\tx_vi\\Desktop\\PPT" },
          ],
          layout: {
            kind: "split",
            id: "split-2",
            dir: "h",
            ratio: 0.5,
            first: { kind: "leaf", paneId: "pane-3" },
            second: { kind: "leaf", paneId: "pane-3" },
          },
        },
      ],
    },
    true,
  );

  // Must self-heal into 2 distinct leaf paneIds so neither half renders as a dead black void
  const healedIds = allPaneIds();
  expect(healedIds.length).toBe(2);
  expect(new Set(healedIds).size).toBe(2);
  expect(getPaneState(healedIds[0]).path).toBe("C:\\Users\\tx_vi\\Desktop\\PPT");
  expect(getPaneState(healedIds[1]).path).toBe("C:\\Users\\tx_vi\\Desktop\\PPT");

  // Part B: Headless UI — start from a single-pane tab (ws-3) and Add Pane Left; both panes must render live with pathbars, files & context menu
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:workspace-tab-ws-3");
  await app.wait(60);
  expect(app.shows("id:file-pane-pathbar-pane-1")).toBe(true);

  await app.press("Layout");
  await app.wait(50);
  await app.press("Add Pane Left");
  await app.wait(80);

  // Both panes (newly added left pane + original right pane-1) must render live side-by-side
  const rightPaneBox = app.layout("id:file-pane-pane-1");
  expect(rightPaneBox).not.toBeNull();
  const centerBox = app.layout("id:center-panes-container")!;
  expect(rightPaneBox!.x).toBeGreaterThan(centerBox.x + centerBox.width * 0.35);

  // Find the newly added left pane (pane-3 or next seq) and verify it has pathbar, file list, and working context menu
  const leftId = ["pane-2", "pane-3", "pane-4", "pane-5", "pane-6"].find((pid) =>
    app.shows(`id:file-pane-${pid}`),
  );
  expect(leftId).toBeDefined();
  const leftPaneBox = app.layout(`id:file-pane-${leftId!}`)!;
  expect(leftPaneBox.width).toBeGreaterThan(200);
  expect(leftPaneBox.x).toBeLessThan(rightPaneBox!.x);
  expect(app.shows(`id:file-pane-pathbar-${leftId!}`)).toBe(true);
  expect(app.shows(`id:file-list-${leftId!}`)).toBe(true);

  await app.rightClick(`id:file-list-${leftId!}`);
  await app.wait(60);
  expect(app.shows("text:Refresh")).toBe(true);
});
