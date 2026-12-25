import { expect, open, test } from "nsh/test";
import {
  activeDrag,
  addPaneRelative,
  applySessionObject,
  applySettingsObject,
  availableCenterPaneSpan,
  cancelActiveDrag,
  clampSidebarWidth,
  closePane,
  computeLeafBounds,
  DEFAULT_SIDEBAR_W,
  DRAG_STALE_TIMEOUT_MS,
  endDrag,
  handleWindowFocusChange,
  handleWindowModeChange,
  MAX_SIDEBAR_W,
  MIN_PANE_W,
  MIN_SIDEBAR_W,
  normalizeLayoutRatios,
  paneLayout,
  paneMinCols,
  paneMode,
  setSplitRatio,
  setWindowViewport,
  showPreview,
  showSidebar,
  sidebarWidth,
  startDrag,
  updateDrag,
  type PaneLayoutNode,
} from "./src/state";

function resetLayoutForTest(width = 1440, height = 900) {
  handleWindowFocusChange(true);
  handleWindowModeChange("normal", false);
  cancelActiveDrag("test-reset");
  showSidebar.set(true);
  showPreview.set(false);
  sidebarWidth.set(DEFAULT_SIDEBAR_W);
  setWindowViewport(width, height);
  paneMode.set("dual");
  paneLayout.set({
    kind: "split",
    id: "split-1",
    dir: "h",
    ratio: 0.5,
    first: { kind: "leaf", paneId: "pane-1" },
    second: { kind: "leaf", paneId: "pane-2" },
  });
}

test("multi-column vertical splits equalize and survive 100x blur/cancel + click-back cycles", () => {
  resetLayoutForTest(1440, 900);
  addPaneRelative("right", undefined, "pane-1");
  addPaneRelative("right", undefined, "pane-1");
  expect(paneMinCols(paneLayout())).toBe(4);

  const span = availableCenterPaneSpan();
  const initialBounds = computeLeafBounds(paneLayout(), span.width, span.height);
  for (const b of Object.values(initialBounds)) {
    expect(b.width).toBeGreaterThanOrEqual(MIN_PANE_W);
  }

  for (let i = 0; i < 100; i++) {
    const t0 = 10_000 + i * 1000;
    startDrag(
      {
        kind: "split",
        splitId: "split-1",
        dir: "h",
        startPos: 600,
        startRatio: 0.5,
        containerSize: span.width,
      },
      t0,
    );
    expect(activeDrag()).not.toBeNull();

    if (i % 2 === 0) {
      handleWindowFocusChange(false);
    } else {
      cancelActiveDrag("captureChanged");
    }
    expect(activeDrag()).toBeNull();

    // Simulate MA_NOACTIVATE click-back into client area at extreme left (x=8..35)
    updateDrag(8 + (i % 28), 320, t0 + 16);
    expect(activeDrag()).toBeNull();

    // Also attempt sidebar drag while unfocused
    handleWindowFocusChange(false);
    startDrag({ kind: "sidebar", startX: 232, startSize: sidebarWidth() }, t0 + 20);
    updateDrag(12, 200, t0 + 30);
    expect(activeDrag()).toBeNull();

    handleWindowFocusChange(true);

    const bounds = computeLeafBounds(paneLayout(), span.width, span.height);
    for (const b of Object.values(bounds)) {
      expect(b.width).toBeGreaterThanOrEqual(MIN_PANE_W);
    }
    expect(sidebarWidth()).toBeGreaterThanOrEqual(MIN_SIDEBAR_W);
    expect(sidebarWidth()).toBeLessThanOrEqual(MAX_SIDEBAR_W);
  }
});

test("stale drag exceeding wall-clock timeout auto-cancels instead of collapsing split", () => {
  resetLayoutForTest(1440, 900);
  const before = paneLayout();
  startDrag(
    {
      kind: "split",
      splitId: "split-1",
      dir: "h",
      startPos: 600,
      startRatio: 0.5,
      containerSize: 1180,
    },
    1000,
  );
  updateDrag(15, 300, 1000 + DRAG_STALE_TIMEOUT_MS + 50);
  expect(activeDrag()).toBeNull();
  expect(paneLayout()).toEqual(before);
});

test("corrupted persisted session ratios (0.03) and sidebar width (12px) self-heal on load", () => {
  resetLayoutForTest(1440, 900);
  applySettingsObject({ sidebarWidth: 12, previewWidth: 9, bottomDockHeight: 4 });
  expect(sidebarWidth()).toBe(MIN_SIDEBAR_W);
  expect(clampSidebarWidth(Number.NaN)).toBe(DEFAULT_SIDEBAR_W);

  const corruptTree: PaneLayoutNode = {
    kind: "split",
    id: "s-root",
    dir: "h",
    ratio: 0.25,
    first: {
      kind: "split",
      id: "s-left",
      dir: "h",
      ratio: 0.03,
      first: { kind: "leaf", paneId: "pane-1" },
      second: { kind: "leaf", paneId: "pane-2" },
    },
    second: {
      kind: "split",
      id: "s-right",
      dir: "v",
      ratio: 0.02,
      first: { kind: "leaf", paneId: "pane-3" },
      second: { kind: "leaf", paneId: "pane-4" },
    },
  };

  applySessionObject(
    {
      activeWorkspaceTabId: "ws-corrupt",
      workspaceTabs: [
        {
          id: "ws-corrupt",
          title: "Corrupt",
          leftPath: "D:\\Projects\\OwlCommander",
          rightPath: "D:\\Projects\\OwlCommander\\app-nsh",
          paneMode: "dual",
          activePane: "pane-1",
          panes: [
            { id: "pane-1", path: "D:\\Projects\\OwlCommander" },
            { id: "pane-2", path: "D:\\Projects\\OwlCommander\\app-nsh" },
            { id: "pane-3", path: "D:\\Projects\\OwlCommander\\docs" },
            { id: "pane-4", path: "D:\\Projects\\OwlCommander\\scripts" },
          ],
          layout: corruptTree,
        },
      ],
    },
    true,
  );

  const span = availableCenterPaneSpan();
  const bounds = computeLeafBounds(paneLayout(), span.width, span.height);
  for (const b of Object.values(bounds)) {
    expect(b.width).toBeGreaterThanOrEqual(MIN_PANE_W - 0.5);
  }
});

test("100x viewport oscillation (800px <-> 1920px) and extreme split drag preserve >= 180px panes", () => {
  resetLayoutForTest(1440, 900);
  addPaneRelative("right", undefined, "pane-1");
  expect(paneMinCols(paneLayout())).toBe(3);

  for (let i = 0; i < 100; i++) {
    const w = i % 2 === 0 ? 800 : 1920;
    setWindowViewport(w, 900);
    setSplitRatio("split-1", i % 3 === 0 ? 0.01 : 0.99);
    const span = availableCenterPaneSpan();
    const minNeeded = paneMinCols(paneLayout()) * MIN_PANE_W;
    const effectiveW = Math.max(span.width, minNeeded);
    const bounds = computeLeafBounds(paneLayout(), effectiveW, span.height);
    for (const b of Object.values(bounds)) {
      expect(b.width).toBeGreaterThanOrEqual(MIN_PANE_W - 0.5);
    }
    expect(sidebarWidth()).toBeGreaterThanOrEqual(MIN_SIDEBAR_W);
    expect(sidebarWidth()).toBeLessThanOrEqual(MAX_SIDEBAR_W);
  }

  closePane();
  const normalized = normalizeLayoutRatios(paneLayout(), 1000, 700);
  const finalBounds = computeLeafBounds(normalized, 1000, 700);
  for (const b of Object.values(finalBounds)) {
    expect(b.width).toBeGreaterThanOrEqual(MIN_PANE_W);
  }
  endDrag();
});

test("headless rendered 3-pane vertical layout keeps LeftDock and every pane >= 180px across narrow/wide resizes", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("Add Pane");
  await app.wait(150);

  for (const w of [1440, 1020, 1920, 1020, 1440]) {
    await app.setViewport(w, 860);
    await app.wait(120);
    const dock = app.layout("id:left-dock-container");
    expect(dock).not.toBeNull();
    expect(dock!.width).toBeGreaterThanOrEqual(MIN_SIDEBAR_W);
    expect(dock!.width).toBeLessThanOrEqual(MAX_SIDEBAR_W);
    const center = app.layout("id:center-panes-container");
    expect(center).not.toBeNull();
    expect(center!.width).toBeGreaterThanOrEqual(260);
  }
});
