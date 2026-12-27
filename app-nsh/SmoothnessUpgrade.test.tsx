import { expect, open, test } from "nsh/test";
import { computed } from "nsh";
import { TextView } from "nsh/base";
import { backend } from "./src/backend";
import {
  pickFolderDialog,
  pickOpenFileDialog,
  pickSaveFileDialog,
  readPickedTextFile,
  setMockFileDialogHandler,
  writePickedTextFile,
} from "./src/filePickers";
import {
  activeDialog,
  activePaneId,
  activePreview,
  activePreviewLoading,
  backendLive,
  baseSortedEntries,
  dirs,
  dirsLowerIndex,
  ensureSelectionSize,
  findDirEntries,
  getPaneSelectionMeta,
  getPaneState,
  getShellIconCacheSize,
  paneSelectionMeta,
  rafCoalesce,
  refreshActivePreview,
  resolveShellIconUri,
  searchPopupOpen,
  selectEntry,
  setShellIconBatch,
  settingsOpen,
  settingsPage,
  SHELL_ICON_CACHE_MAX,
  shellIconKey,
  shellIconsCache,
  sidebarWidth,
  updatePane,
  visibleEntries,
} from "./src/state";
import { OSS_ATTRIBUTIONS } from "./src/components/Overlays";
import { peerShareRoot } from "./src/owlpeerState";
import {
  clearActiveTooltip,
  enterCursorTip,
  hasActiveOrPendingCursorTip,
  leaveCursorTip,
  moveCursorTip,
} from "./src/components/Tip";
import type { FsEntry } from "./src/fsTypes";

function makeSyntheticEntries(count: number): FsEntry[] {
  const out: FsEntry[] = [];
  for (let i = 0; i < count; i++) {
    const isFolder = i % 20 === 0;
    out.push({
      id: `syn-${i}`,
      name: isFolder ? `Folder_${String(i).padStart(5, "0")}` : `Item_${String(i).padStart(5, "0")}.ts`,
      kind: isFolder ? "folder" : "file",
      extCategory: isFolder ? "folder" : "code",
      ext: isFolder ? undefined : "ts",
      tag: isFolder ? "DIR" : "TS",
      type: isFolder ? "File folder" : "TypeScript",
      sizeLabel: isFolder ? "--" : `${(i % 900) + 1} B`,
      sizeBytes: isFolder ? 0 : (i % 900) + 1,
      modified: "2026-12-27 02:00",
      modifiedOrder: 1700000000 + i,
    });
  }
  return out;
}

test("U-03 & U-04: FileDialog mock hooks across 5 workflows and nsh 0.11.1 Markdown GFM table rendering", async () => {
  expect(OSS_ATTRIBUTIONS.some((x) => x.role.includes("nsh 0.11.1"))).toBe(true);

  const written: { path: string; content: string }[] = [];
  const calls: string[] = [];

  setMockFileDialogHandler({
    openFile: (opts) => {
      calls.push(`openFile:${opts?.title ?? ""}`);
      if (opts?.title?.includes("SSH")) return "C:\\Users\\demo\\.ssh\\id_ed25519";
      if (opts?.title?.includes("Theme")) return "C:\\Users\\demo\\nord-custom.json";
      return "C:\\Users\\demo\\checksums.sha256";
    },
    openFolder: (opts) => {
      calls.push(`openFolder:${opts?.title ?? ""}`);
      if (opts?.title?.includes("OwlPeer")) return "D:\\Shared\\OwlPeer";
      if (opts?.title?.includes("Legacy")) return "D:\\Legacy\\OwlCommander\\Data";
      return "D:\\Projects\\CustomRoot";
    },
    saveFile: (opts) => {
      calls.push(`saveFile:${opts?.fileName ?? ""}`);
      return `C:\\Users\\demo\\${opts?.fileName ?? "out.txt"}`;
    },
    readTextFile: () =>
      JSON.stringify({
        familyId: "nord",
        colorMode: "dark",
        overrides: { accent: "#88c0d0" },
      }),
    writeTextFile: (path, content) => {
      written.push({ path, content });
    },
  });

  try {
    // Direct wrapper + mock I/O check
    expect(await pickOpenFileDialog({ title: "Select SSH Identity Key" })).toBe(
      "C:\\Users\\demo\\.ssh\\id_ed25519",
    );
    expect(await pickFolderDialog({ title: "Select OwlPeer Shared Root Folder" })).toBe(
      "D:\\Shared\\OwlPeer",
    );
    expect(await pickSaveFileDialog({ defaultName: "checksums.sha256" })).toBe(
      "C:\\Users\\demo\\checksums.sha256",
    );
    await writePickedTextFile("C:\\Users\\demo\\checksums.sha256", "abc  file.txt\n");
    expect(written.length).toBe(1);
    expect(await readPickedTextFile("C:\\Users\\demo\\nord-custom.json")).toContain("#88c0d0");

    // 1. GFM Table parsed natively by nsh 0.11.1 TextView (table block + cell text, zero raw pipes)
    const gfmSource = [
      "# Native Markdown",
      "",
      "| Module | Status |",
      "| --- | --- |",
      "| TextView | Ready |",
    ].join("\n");
    const parsedDoc = TextView.parse(gfmSource);
    expect(parsedDoc.blocks.some((b) => b.type === "table")).toBe(true);
    const plain = TextView.plainText(parsedDoc);
    expect(plain).toContain("Native Markdown");
    expect(plain).toContain("TextView");
    expect(plain).toContain("Ready");
    expect(plain).not.toContain("| --- | --- |");

    // 2. Live App UI verification: native MarkdownPreview, 5 FileDialog triggers, and filter/find testIDs
    const app = await open("./App.tsx", {
      width: 1440,
      height: 900,
      platform: "windows",
    });

    expect(app.shows("id:markdown-rendered-body")).toBe(true);
    expect(app.texts()).toContain("OwlCommander repository discipline");
    expect(app.texts()).not.toContain("# OwlCommander repository discipline");

    // SFTP SSH key & OwlPeer Share Root browse buttons
    await app.press("label:Remote / SFTP");
    await app.wait(40);
    expect(app.shows("id:remote-key-browse")).toBe(true);
    await app.press("OwlPeer");
    await app.wait(30);
    expect(app.shows("id:owlpeer-share-root")).toBe(true);
    expect(app.shows("id:owlpeer-share-root-browse")).toBe(true);
    await app.keyboard.press("Escape");
    await app.wait(30);

    // MultiSearchOverlay Custom Root browse button
    await app.press("label:Search Files (Ctrl+F)");
    await app.wait(40);
    await app.press("Custom Root");
    await app.wait(30);
    expect(app.shows("id:multi-search-custom-root-input")).toBe(true);
    expect(app.shows("id:multi-search-custom-root-browse")).toBe(true);
    await app.keyboard.press("Escape");
    await app.wait(30);

    // Settings -> Advanced Choose Data Folder & About nsh 0.11.1
    await app.press("label:Settings");
    await app.wait(40);
    await app.press("Advanced");
    await app.wait(30);
    expect(app.shows("id:legacy-import-choose-folder")).toBe(true);
    await app.press("About");
    await app.wait(30);
    expect(app.texts().some((txt) => txt.includes("nsh 0.11.1"))).toBe(true);
    await app.keyboard.press("Escape");
  } finally {
    setMockFileDialogHandler(null);
  }
});

test("FE-03 & FE-04: O(1) selection metadata, dirsLowerIndex lookup, and two-stage sort/filter pipeline", () => {
  const prevDirs = dirs();
  const prevPane = getPaneState("pane-1");
  const testDir = "D:\\Bench\\LargeDir";
  const synthetic = makeSyntheticEntries(5000);

  try {
    dirs.set({ ...prevDirs, [testDir]: synthetic });

    // O(1) case-insensitive directory lookup via dirsLowerIndex
    expect(dirsLowerIndex().has("d:\\bench\\largedir")).toBe(true);
    expect(findDirEntries("d:\\bench\\LARGEDIR").length).toBe(5000);

    updatePane("pane-1", (p) => ({
      ...p,
      path: testDir,
      filter: "",
      selectedNames: synthetic.map((e) => e.name),
    }));

    const pane = getPaneState("pane-1");
    const stage1Before = baseSortedEntries(pane);
    expect(stage1Before.length).toBe(5000);

    // O(1) Set-backed selection metadata and ensureSelectionSize
    const meta = getPaneSelectionMeta(pane);
    expect(meta.selectedCount).toBe(5000);
    expect(meta.set.has("Item_04999.ts")).toBe(true);
    expect(paneSelectionMeta("pane-1").selectedCount).toBe(5000);

    const t0 = Date.now();
    const selSize = ensureSelectionSize(pane);
    const dt = Date.now() - t0;
    expect(selSize.count).toBe(5000);
    expect(selSize.bytes).toBeGreaterThan(0);
    expect(dt).toBeLessThan(200);

    // Filtering preserves stage-1 reference (zero re-sort)
    updatePane("pane-1", (p) => ({ ...p, filter: "Item_0499" }));
    const paneFiltered = getPaneState("pane-1");
    expect(baseSortedEntries(paneFiltered)).toBe(stage1Before);
    const vis = visibleEntries(paneFiltered);
    expect(vis.length).toBe(10);
    expect(vis[0].name).toBe("Item_04990.ts");
  } finally {
    dirs.set(prevDirs);
    updatePane("pane-1", () => prevPane);
  }
});

test("FE-02 & FE-05 & FE-06: lazy cursor tip guard, fine-grained icon signal isolation + 4096 LRU, and rafCoalesce", () => {
  // FE-02: cursor tip fast guard
  clearActiveTooltip();
  expect(hasActiveOrPendingCursorTip()).toBe(false);
  moveCursorTip("k", "txt", 10, 10);
  expect(hasActiveOrPendingCursorTip()).toBe(false);
  enterCursorTip("k", "txt", 10, 10);
  expect(hasActiveOrPendingCursorTip()).toBe(true);
  leaveCursorTip("k");
  expect(hasActiveOrPendingCursorTip()).toBe(false);

  // FE-05: per-key signal isolation & LRU cap
  const prevCache = shellIconsCache();
  try {
    shellIconsCache.set({});
    const pathA = "C:\\Bench\\a.exe";
    const pathB = "C:\\Bench\\b.exe";
    let aRuns = 0;
    let bRuns = 0;
    const compA = computed(() => {
      aRuns++;
      return resolveShellIconUri(pathA, false, 32);
    });
    const compB = computed(() => {
      bRuns++;
      return resolveShellIconUri(pathB, false, 32);
    });
    expect(compA()).toBeUndefined();
    expect(compB()).toBeUndefined();
    expect(aRuns).toBe(1);
    expect(bRuns).toBe(1);

    // Writing key B must NOT invalidate A's computed!
    setShellIconBatch({ [shellIconKey(pathB, false, 32)]: "data:image/png;base64,BBB" });
    expect(compA()).toBeUndefined();
    expect(compB()).toBe("data:image/png;base64,BBB");
    expect(aRuns).toBe(1);
    expect(bRuns).toBe(2);

    // LRU cap stays bounded at SHELL_ICON_CACHE_MAX (4096)
    const bigBatch: Record<string, string> = {};
    for (let i = 0; i < SHELL_ICON_CACHE_MAX + 64; i++) {
      bigBatch[`ext:.t${i}:32`] = `data:i${i}`;
    }
    setShellIconBatch(bigBatch);
    expect(getShellIconCacheSize()).toBeLessThanOrEqual(SHELL_ICON_CACHE_MAX);
  } finally {
    shellIconsCache.set(prevCache);
  }

  // FE-06: rafCoalesce coalesces burst calls to 1 execution
  const calls: number[] = [];
  const fn = rafCoalesce((x: number) => calls.push(x));
  for (let i = 0; i < 120; i++) fn(i);
  fn.flush();
  expect(calls).toEqual([119]);
});

test("FE-07: refreshActivePreview debounces rapid navigation and drops stale out-of-order responses", async () => {
  const prevLive = backendLive();
  const prevOrigReadPreview = backend.readPreview.bind(backend);
  const prevPane = getPaneState("pane-1");
  const prevDirs = dirs();
  const testDir = "D:\\Bench\\PreviewDebounce";
  const entries = makeSyntheticEntries(25);

  const requestedPaths: string[] = [];
  const resolvers: Array<{ path: string; resolve: (val: any) => void }> = [];

  try {
    backendLive.set(true);
    dirs.set({ ...prevDirs, [testDir]: entries });
    activePaneId.set("pane-1");
    updatePane("pane-1", (p) => ({
      ...p,
      path: testDir,
      viewMode: "details",
      selectedNames: [entries[1].name],
    }));

    (backend as any).readPreview = (fullPath: string) => {
      requestedPaths.push(fullPath);
      return new Promise((resolve) => {
        resolvers.push({ path: fullPath, resolve });
      });
    };

    // Simulate 20 rapid arrow-down selections within one tick
    for (let i = 1; i <= 20; i++) {
      updatePane("pane-1", (p) => ({ ...p, selectedNames: [entries[i].name] }));
      refreshActivePreview();
    }

    // Wait past 60ms trailing debounce
    await new Promise((r) => setTimeout(r, 95));
    expect(requestedPaths.length).toBeLessThanOrEqual(2);
    expect(requestedPaths[requestedPaths.length - 1]).toContain(entries[20].name);

    // Loading state stays false until 120ms threshold elapses (no flicker on fast previews)
    expect(activePreviewLoading()).toBe(false);

    // Resolve last request first, then resolve stale earlier request (if any) out-of-order
    const last = resolvers[resolvers.length - 1];
    last.resolve({ kind: "text", path: last.path, lines: ["FINAL_CONTENT"], truncated: false });
    await new Promise((r) => setTimeout(r, 10));
    expect(activePreview()?.path).toBe(last.path);

    if (resolvers.length > 1) {
      const stale = resolvers[0];
      stale.resolve({ kind: "text", path: stale.path, lines: ["STALE_CONTENT"], truncated: false });
      await new Promise((r) => setTimeout(r, 10));
      // Stale response MUST be dropped!
      expect(activePreview()?.path).toBe(last.path);
    }
  } finally {
    (backend as any).readPreview = prevOrigReadPreview;
    backendLive.set(prevLive);
    dirs.set(prevDirs);
    updatePane("pane-1", () => prevPane);
    activePreview.set(null);
    activePreviewLoading.set(false);
  }
});

test("Gate G2 10k Part A: 4-view switch and scroll", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  const names10k = Array.from(
    { length: 10000 },
    (_, i) => `bench-${String(i).padStart(5, "0")}.ts`,
  );
  await app.press("Create More");
  await app.press("Bulk Create...");
  await app.press("Files");
  await app.clear("id:bulk-create-input");
  await app.paste("id:bulk-create-input", { text: names10k.join("\n") });
  await app.press("Create 10000 Item(s)");
  await app.wait(60);

  // 1. Scroll 5x in Details
  for (let i = 0; i < 5; i++) {
    await app.scroll("id:file-list-pane-1", 400);
  }

  // 2. Switch to Compact List & scroll 5x
  await app.press("label:Compact List");
  await app.wait(80);
  for (let i = 0; i < 5; i++) {
    await app.scroll("id:compact-list-pane-1", 400);
  }

  // 3. Switch to Thumbnail Grid & scroll 5x
  await app.press("label:Thumbnail Grid");
  await app.wait(80);
  for (let i = 0; i < 5; i++) {
    await app.scroll("id:grid-list-pane-1", 400);
  }

  // 4. Switch to File Tree & scroll 5x
  await app.press("label:File Tree View");
  await app.wait(80);
  for (let i = 0; i < 5; i++) {
    await app.scroll("id:file-tree-pane-1", 400);
  }

  // 5. Switch back to Details
  await app.press("label:Details View");
  await app.wait(80);
});

test("Gate G2 10k Part B: Ctrl+A, filter+Esc, drag resize, 4-pane, and rapid ArrowDown", async () => {
  const app = await open("./App.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  const names10k = Array.from(
    { length: 10000 },
    (_, i) => `bench-${String(i).padStart(5, "0")}.ts`,
  );
  await app.press("Create More");
  await app.press("Bulk Create...");
  await app.press("Files");
  await app.clear("id:bulk-create-input");
  await app.paste("id:bulk-create-input", { text: names10k.join("\n") });
  await app.press("Create 10000 Item(s)");
  await app.wait(60);

  // 6. Ctrl+A select all 10,000+ items
  await app.keyboard.press("ctrl+a");
  await app.wait(20);

  // 7. Filter typing + Esc clear back to 10,000+ items
  await app.press("label:Filter Pane 1");
  await app.wait(20);
  await app.type("id:filter-input-pane-1", "bench-099");
  await app.wait(20);
  await app.keyboard.press("escape");
  await app.wait(20);

  // 8. Sidebar drag resize (zero center-pane reflow mid-drag, commits once on mouseUp)
  const dockBefore = app.layout("id:left-dock-container")!;
  await app.drag("id:sidebar-resize-handle", { x: 80, y: 0 });
  await app.wait(40);
  const dockAfter = app.layout("id:left-dock-container")!;
  expect(dockAfter.width).toBeGreaterThan(dockBefore.width + 20);

  // 9. Rapid ArrowDown 20x in 2-pane mode
  for (let i = 0; i < 20; i++) {
    await app.keyboard.press("down");
  }
  await app.wait(100);

  // 10. Add panes to 3 and 4 panes + rapid ArrowDown 20x in 4-pane mode
  await app.press("label:Add Pane");
  await app.wait(20);
  await app.press("label:Add Pane");
  await app.wait(20);
  for (let i = 0; i < 20; i++) {
    await app.keyboard.press("down");
  }
  await app.wait(100);
});
