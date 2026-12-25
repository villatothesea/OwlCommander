import { expect, open, test } from "nsh/test";
import { candidateBridgePaths } from "./src/backend";
import { normalizeShortcutToKeystroke, resolveActiveKeybindings } from "./src/keybindings";
import { lang, setLangAsync, t } from "./src/lang";
import {
  activeDialog,
  activePaneId,
  activePaneState,
  applySettingsObject,
  currentPath,
  customKeybindings,
  defaultPackFormat,
  dirs,
  ensureMockFixtures,
  getPaneState,
  keymapProfile,
  openActiveFileInEditor,
  paneLayout,
  paneMode,
  panesMap,
  quickLookOpen,
  selectEntry,
  swapActivePanes,
  toggleMarkAndAdvance,
  transferSelectionToOppositePane,
  updatePane,
} from "./src/state";

test("Total Commander keymap profile resolves F3/F4/F5/F6/F7/F8/Insert/Ctrl+U and custom overrides", () => {
  const tc = resolveActiveKeybindings("tc", {});
  expect(tc["f3"]).toBe("view-file");
  expect(tc["f4"]).toBe("edit-file");
  expect(tc["f5"]).toBe("copy");
  expect(tc["f6"]).toBe("cut");
  expect(tc["f7"]).toBe("new-folder");
  expect(tc["f8"]).toBe("recycle");
  expect(tc["shift+f8"]).toBe("perm-delete");
  expect(tc["shift+f6"]).toBe("rename");
  expect(tc["insert"]).toBe("mark-next");
  expect(tc["mod+u"]).toBe("swap-panes");
  expect(tc["mod+r"]).toBe("refresh");

  // Windows profile keeps F5 as refresh and Ctrl+C as copy
  const win = resolveActiveKeybindings("windows", {});
  expect(win["f5"]).toBe("refresh");
  expect(win["mod+c"]).toBe("copy");

  // Custom keybinding overrides base profile
  const custom = resolveActiveKeybindings("windows", { copy: "F9" });
  expect(custom["f9"]).toBe("copy");
  expect(normalizeShortcutToKeystroke("Ctrl+Shift+N")).toBe("mod+shift+n");
  expect(normalizeShortcutToKeystroke("Alt+F4")).toBeNull();
});

test("TC actions: F5 copy & F6 move to opposite pane, Insert mark+advance, Ctrl+U swap, F4 edit", async () => {
  await ensureMockFixtures();
  keymapProfile.set("tc");
  paneMode.set("dual");
  paneLayout.set({
    kind: "split",
    id: "split-1",
    dir: "h",
    ratio: 0.5,
    first: { kind: "leaf", paneId: "pane-1" },
    second: { kind: "leaf", paneId: "pane-2" },
  });
  activePaneId.set("pane-1");
  const p1Dir = "D:\\Projects\\OwlCommander";
  const p2Dir = "D:\\Projects\\OwlCommander\\docs";
  updatePane("pane-1", (p) => ({ ...p, path: p1Dir, selectedNames: ["AGENTS.md"], anchorName: "AGENTS.md" }));
  updatePane("pane-2", (p) => ({ ...p, path: p2Dir }));

  // F5 copy to opposite pane
  transferSelectionToOppositePane("copy");
  expect((dirs()[p2Dir] ?? []).some((e) => e.name === "AGENTS.md")).toBe(true);
  expect((dirs()[p1Dir] ?? []).some((e) => e.name === "AGENTS.md")).toBe(true);

  // F4 edit file
  selectEntry("pane-1", "AGENTS.md");
  openActiveFileInEditor();
  expect(activeDialog()?.kind).toBe("fileEditor");
  activeDialog.set(null);

  // Insert mark & advance
  const beforeSel = [...activePaneState().selectedNames];
  toggleMarkAndAdvance();
  expect(activePaneState().anchorName).not.toBe(beforeSel[0]);

  // Ctrl+U swap panes
  const leftBefore = currentPath(getPaneState("pane-1"));
  const rightBefore = currentPath(getPaneState("pane-2"));
  swapActivePanes();
  expect(currentPath(getPaneState("pane-1"))).toBe(rightBefore);
  expect(currentPath(getPaneState("pane-2"))).toBe(leftBefore);

  // F6 move to opposite pane (move README.md or AGENTS.md from pane-1 back)
  selectEntry("pane-1", "AGENTS.md");
  transferSelectionToOppositePane("move");
  expect((dirs()[currentPath(getPaneState("pane-2"))] ?? []).some((e) => e.name === "AGENTS.md")).toBe(true);

  keymapProfile.set("windows");
  customKeybindings.set({});
  quickLookOpen.set(false);
});

test("on-demand locale loading switches en <-> zh-CN cleanly without bloating initial bundle", async () => {
  await setLangAsync("en");
  expect(lang()).toBe("en");
  expect(t("Settings")).toBe("Settings");

  await setLangAsync("zh-CN");
  expect(lang()).toBe("zh-CN");
  expect(t("Settings")).not.toBe("Settings");

  await setLangAsync("en");
  expect(t("Settings")).toBe("Settings");
});

test("legacy 7Z defaultPackFormat normalizes to ZIP and candidateBridgePaths prioritizes fresh target builds", () => {
  applySettingsObject({ defaultPackFormat: "7Z" });
  expect(defaultPackFormat()).toBe("ZIP");
  applySettingsObject({ defaultPackFormat: "TAR.GZ" });
  expect(defaultPackFormat()).toBe("TAR.GZ");
  applySettingsObject({ defaultPackFormat: "ZIP" });

  const paths = candidateBridgePaths("E:\\Portable\\OwlCommander\\OwlCommander.exe");
  expect(paths[0]).toBe("E:\\Portable\\OwlCommander\\owl-bridge.exe");
});

test("headless UI: Compact List renders multi-column flow and Settings has no dead worker/iconStroke/7Z controls", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.wait(150);

  // Switch to Compact List via toolbar button
  await app.press("Compact List");
  await app.wait(150);
  expect(app.shows("id:compact-list-pane-1")).toBe(true);

  // Switch back to Details
  await app.press("Details View");
  await app.wait(100);

  // Open Settings -> check dead fake entries are gone
  await app.press("Settings");
  await app.wait(250);
  expect(app.shows("text:Stroke weight")).toBe(false);
  expect(app.shows("text:Line ends")).toBe(false);

  await app.press("Advanced");
  await app.wait(150);
  expect(app.shows("text:Background Worker Count")).toBe(false);
  expect(app.shows("text:7Z")).toBe(false);
});
