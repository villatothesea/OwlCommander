// v0.2.1 live-desktop fixes (ADR 0076 addendum): folder drops move, New Folder
// renames inline, rename inputs keep the name selected, dock headers rename on
// double-click without collapsing, Settings → Menus keeps its header and
// preview pinned.
import { expect, open, test } from "nsh/test";
import { resolveDropEffect } from "./src/fileDrag";
import { DOUBLE_CLICK_WAIT_MS, SELECTION_RETRY_MS, scheduleSelection } from "./src/inputSelection";
import { measureView } from "./src/measureView";
import {
  registerPaneDropZone,
  registeredDropZoneIds,
  remeasureDropZones,
  unregisterPaneDropZone,
  type PaneDropZone,
} from "./src/components/FilePane";
import {
  createFileFromTemplate,
  DEFAULT_NEW_TEMPLATES,
  inlineRename,
} from "./src/state";

const center = (app: Awaited<ReturnType<typeof open>>, sel: string) => {
  const b = app.layout(sel)!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test("folder drops always move within a provider, even with the pane setting on Copy", () => {
  const fx = (
    sourceDir: string,
    destDir: string,
    mode: "auto" | "copy" | "move",
    intoFolder: boolean,
    m?: { control?: boolean; shift?: boolean },
  ) => resolveDropEffect({ sourceDir, destDir, mode, modifiers: m, intoFolder });
  // The user's settings.json: crossPaneDragMode = "copy".
  expect(fx("D:\\a", "D:\\a\\docs", "copy", true)).toBe("move");
  expect(fx("D:\\a", "C:\\b\\docs", "copy", true)).toBe("move");
  expect(fx("D:\\a", "C:\\b\\docs", "auto", true)).toBe("move");
  expect(fx("sftp://u@h/a", "sftp://u@h/a/docs", "copy", true)).toBe("move");
  // Blank-area drops still follow the setting.
  expect(fx("D:\\a", "D:\\b", "copy", false)).toBe("copy");
  expect(fx("D:\\a", "C:\\b", "auto", false)).toBe("copy");
  // Ctrl still forces a copy; read-only sources never move.
  expect(fx("D:\\a", "D:\\a\\docs", "copy", true, { control: true })).toBe("copy");
  expect(fx("archive://D:/x.zip", "D:\\a\\docs", "move", true)).toBe("copy");
  // Across providers (local ↔ remote) a folder drop follows the setting.
  expect(fx("D:\\a", "sftp://u@h/docs", "copy", true)).toBe("copy");
  expect(fx("sftp://u@h/a", "D:\\docs", "auto", true)).toBe("copy");
  expect(fx("sftp://u@h/a", "sftp://v@other/docs", "copy", true)).toBe("copy");
});

test("with Drag between panes = Copy, a row dropped on a folder row moves; on a blank pane it copies", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  await app.press("Settings");
  await app.press("Behavior");
  await app.press("id:settings-drag-mode-copy");
  expect(app.accessibility("id:settings-drag-mode")).toBeTruthy();
  await app.keyboard.press("Escape");
  expect(app.shows("id:settings-drag-mode")).toBe(false);

  // AGENTS.md → the "docs" folder row (real row geometry, same pane): move.
  const a = center(app, "id:file-list-pane-1 >> text:AGENTS.md");
  const docs = center(app, "id:file-list-pane-1 >> text:docs");
  await app.dragAndHold("id:file-list-pane-1 >> text:AGENTS.md", { x: 0, y: Math.round(docs.y - a.y) }, { hold: 20 });
  expect(app.texts()).toContain("Move 1 item(s) to docs");
  expect(app.accessibility("id:file-drag-ghost-effect")?.value).toBe("move");
  await app.drop();
  expect(app.shows("id:file-list-pane-1 >> text:AGENTS.md")).toBe(false);

  // Cargo.toml → blank area of pane 2: the "Copy" setting applies.
  const from = center(app, "id:center-panes-container >> text:Cargo.toml");
  const list2 = app.layout("id:file-list-pane-2")!;
  const to = { x: list2.x + list2.width / 2, y: list2.y + list2.height * 0.75 };
  await app.dragAndHold("id:center-panes-container >> text:Cargo.toml", { x: Math.round(to.x - from.x), y: Math.round(to.y - from.y) }, { hold: 20 });
  expect(app.texts()).toContain("Copy 1 item(s) to app-nsh");
  await app.drop();
  expect(app.shows("id:file-list-pane-2 >> text:Cargo.toml")).toBe(true);
  expect(app.shows("id:file-list-pane-1 >> text:Cargo.toml")).toBe(true);
});

test("New Folder creates a non-colliding folder at once and renames it inline (no dialog)", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  // Toolbar button.
  await app.press("New Folder (Ctrl+Shift+N)");
  expect(app.texts()).not.toContain("Create New Folder");
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(true);
  expect(app.value("id:inline-rename-input-pane-1")).toBe("New folder");
  await app.clear("id:inline-rename-input-pane-1");
  await app.type("id:inline-rename-input-pane-1", "Specs");
  await app.submit("id:inline-rename-input-pane-1");
  expect(app.shows("id:inline-rename-input-pane-1")).toBe(false);
  expect(app.shows("id:file-list-pane-1 >> text:Specs")).toBe(true);

  // Ctrl+Shift+N twice: "New folder", then "New folder (2)".
  await app.keyboard.press("Control+Shift+N");
  expect(app.value("id:inline-rename-input-pane-1")).toBe("New folder");
  await app.submit("id:inline-rename-input-pane-1");
  await app.keyboard.press("Control+Shift+N");
  expect(app.value("id:inline-rename-input-pane-1")).toBe("New folder (2)");
  await app.back();
  expect(app.shows("id:file-list-pane-1 >> text:New folder (2)")).toBe(true);

  // Pane context menu → New Folder.
  await app.rightClick("id:file-list-pane-1"); // its blank middle
  await app.press("New Folder");
  expect(app.texts()).not.toContain("Create New Folder");
  expect(app.value("id:inline-rename-input-pane-1")).toBe("New folder (3)");
  await app.back();

  // New File (pane menu) keeps its dialog.
  await app.rightClick("id:file-list-pane-1");
  await app.press("New File");
  expect(app.texts()).toContain("Create New File");
});

test("the rename selection keeper re-applies until the user types, then never again", async () => {
  const calls: Array<[number, number]> = [];
  let edited = false;
  const target = { setSelection: (s: number, e: number) => calls.push([s, e]) };
  scheduleSelection(() => target, () => [0, 6], () => edited);
  await new Promise((r) => setTimeout(r, 40));
  const early = calls.length;
  expect(early).toBeGreaterThanOrEqual(2); // microtask + 0 ms (+ 30 ms)
  edited = true;
  await new Promise((r) => setTimeout(r, SELECTION_RETRY_MS[SELECTION_RETRY_MS.length - 1] + 40));
  expect(calls.length).toBe(early);
  expect(calls.every(([s, e]) => s === 0 && e === 6)).toBe(true);

  const cancelled: Array<[number, number]> = [];
  const stop = scheduleSelection(() => ({ setSelection: (s, e) => cancelled.push([s, e]) }), () => [0, 3], () => false);
  stop();
  await new Promise((r) => setTimeout(r, SELECTION_RETRY_MS[SELECTION_RETRY_MS.length - 1] + 40));
  expect(cancelled.length).toBe(0);
});

test("double-clicking a free-group header renames it without collapsing; a single click still collapses", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const hdr = "id:rail-header-PROJECT CONFIGS";
  expect(app.accessibility(hdr)?.value).toBe("expanded");
  await app.press(hdr);
  await app.press(hdr);
  expect(app.shows("id:dock-group-inline-input-file:fg-cfg")).toBe(true);
  await app.wait(DOUBLE_CLICK_WAIT_MS + 80);
  expect(app.accessibility(hdr)?.value).toBe("expanded");
  expect(app.shows("id:dock-group-inline-input-file:fg-cfg")).toBe(true);
  await app.submit("id:dock-group-inline-input-file:fg-cfg"); // unchanged name
  expect(app.shows("id:dock-group-inline-input-file:fg-cfg")).toBe(false);

  await app.wait(DOUBLE_CLICK_WAIT_MS + 80);
  await app.press(hdr);
  await app.wait(DOUBLE_CLICK_WAIT_MS + 80);
  expect(app.accessibility(hdr)?.value).toBe("collapsed");
});

test("Settings → Menus pins the page header, table header and live preview; only the rows scroll", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 640, platform: "windows" });
  await app.press("Settings");
  await app.press("Menus");
  const header = app.layout("id:settings-menus-header")!;
  const tableHeader = app.layout("id:settings-menus-table-header")!;
  const preview = app.layout("id:settings-menus-preview")!;
  const rows = app.layout("id:settings-menus-items-scroll")!;
  const page = app.layout("id:settings-menus-page")!;
  // The rows scroll inside the page; the page itself never outgrows its box.
  expect(rows.y).toBeGreaterThanOrEqual(tableHeader.y + tableHeader.height - 1);
  expect(rows.y + rows.height).toBeLessThanOrEqual(page.y + page.height + 1);
  expect(preview.y + preview.height).toBeLessThanOrEqual(page.y + page.height + 1);

  await app.scroll("id:settings-menus-items-scroll", 600);
  expect(app.layout("id:settings-menus-header")!.y).toBe(header.y);
  expect(app.layout("id:settings-menus-table-header")!.y).toBe(tableHeader.y);
  expect(app.layout("id:settings-menus-preview")!.y).toBe(preview.y);
  expect(app.shows("id:settings-menus-preview >> text:LIVE MENU PREVIEW")).toBe(true);
  expect(app.shows("id:settings-menus-table-header >> text:Order / On")).toBe(true);
});

test("inline rename opens with the name highlighted: typing replaces it instead of appending", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  // A file: the platform selects the name as the field takes the focus
  // (selectTextOnFocus) and the keeper narrows it to the stem. The headless
  // agent applies the focus selection but not `setSelection`, so it shows
  // "Build"; on GPUI the stem selection gives "Build.toml". Never appended.
  await app.press("id:file-list-pane-1 >> text:Cargo.toml");
  await app.keyboard.press("F2");
  await app.wait(220);
  await app.type("id:inline-rename-input-pane-1", "Build");
  expect(["Build.toml", "Build"]).toContain(app.value("id:inline-rename-input-pane-1"));
  await app.back();

  // A new folder: its whole name is selected.
  await app.press("New Folder (Ctrl+Shift+N)");
  await app.wait(220);
  await app.type("id:inline-rename-input-pane-1", "Specs");
  expect(app.value("id:inline-rename-input-pane-1")).toBe("Specs");
  await app.submit("id:inline-rename-input-pane-1");
  expect(app.shows("id:file-list-pane-1 >> text:Specs")).toBe(true);

  // A renamed free group: its whole title is selected, like a workspace tab.
  await app.rightClick("id:rail-header-PROJECT CONFIGS");
  await app.press("id:leftdock-group-rename-file:fg-cfg");
  await app.wait(220);
  await app.type("id:dock-group-inline-input-file:fg-cfg", "Configs");
  expect(app.value("id:dock-group-inline-input-file:fg-cfg")).toBe("Configs");
});

test("measuring a disposed view resolves to null instead of throwing", async () => {
  // nsh-platform-windows throws synchronously from measure() on a view that is
  // gone, which used to abort a row drag's grant (no ghost, no drop).
  const disposed = {
    measure: (): never => {
      throw new Error("cannot read property 'first' of undefined");
    },
  };
  expect(await measureView(disposed as never)).toBe(null);
  expect(await measureView(null)).toBe(null);
  const rejecting = { measure: () => Promise.reject(new Error("gone")) };
  expect(await measureView(rejecting as never)).toBe(null);
});

test("a disposed pane's drop zone never stops a row drag from re-measuring the live ones", () => {
  const zone = (measure: () => void): PaneDropZone => ({
    box: { x: 1, y: 2, w: 3, h: 4 },
    measure,
    mode: () => "details",
    rowH: () => 28,
    scrollY: () => 0,
    entries: () => [],
  });
  let liveMeasured = 0;
  const live = zone(() => {
    liveMeasured += 1;
  });
  const stale = zone(() => {
    throw new Error("cannot read property 'first' of undefined");
  });
  registerPaneDropZone("pane-1", stale);
  registerPaneDropZone("pane-2", live);
  expect(() => remeasureDropZones()).not.toThrow();
  expect(stale.box).toBe(null);
  expect(liveMeasured).toBe(1);
  // A pane that goes away (other workspace tab) leaves the registry; one
  // zone shown under another pane id (single mode) keeps only the new key.
  unregisterPaneDropZone(stale);
  registerPaneDropZone("pane-3", live);
  expect(registeredDropZoneIds().sort()).toEqual(["pane-3"]);
  unregisterPaneDropZone(live);
  expect(registeredDropZoneIds()).toEqual([]);
});

test("after switching workspace tabs and back, a same-pane row dropped on a folder still moves", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  await app.press("id:workspace-tab-ws-2");
  await app.wait(100);
  await app.press("id:workspace-tab-ws-1");
  await app.wait(100);

  const a = center(app, "id:file-list-pane-1 >> text:AGENTS.md");
  const docs = center(app, "id:file-list-pane-1 >> text:docs");
  // app.drag (press, move, release; no custom hold) also runs on --target windows.
  await app.drag("id:file-list-pane-1 >> text:AGENTS.md", { x: 0, y: Math.round(docs.y - a.y) });
  await app.wait(50);
  expect(app.shows("id:file-drag-ghost-effect")).toBe(false);
  expect(app.shows("id:file-list-pane-1 >> text:AGENTS.md")).toBe(false);
  expect(app.shows("id:file-list-pane-1 >> text:docs")).toBe(true);
});

test("New template menu exposes Office formats and creates non-colliding files inline", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const exts = DEFAULT_NEW_TEMPLATES.map((t) => t.ext);
  expect(exts).toContain(".docx");
  expect(exts).toContain(".xlsx");
  expect(exts).toContain(".pptx");

  await app.rightClick("id:file-list-pane-1");
  expect(app.texts()).toContain("New");
  await app.keyboard.press("Escape");

  const docx = DEFAULT_NEW_TEMPLATES.find((t) => t.ext === ".docx")!;
  createFileFromTemplate("pane-1", docx);
  expect(inlineRename()?.name).toBe("New Microsoft Word Document.docx");

  createFileFromTemplate("pane-1", docx);
  expect(inlineRename()?.name).toBe("New Microsoft Word Document (2).docx");
});
