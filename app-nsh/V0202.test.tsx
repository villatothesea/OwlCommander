// v0.2.02 backlog (docs/plans/2026-12-03-v0.2.01-v0.3-roadmap.md, ADR 0075).
import { expect, open, test } from "nsh/test";
import {
  DOCK_BLOCK_GAP,
  DOCK_BLOCK_SLIDE_MS,
  dockBlockShiftTarget,
  dockDropSlot,
} from "./src/components/LeftDock";
import { OSS_ATTRIBUTIONS } from "./src/components/Overlays";
import {
  DOCK_GROUP_ICON_CHOICES,
  PINNED_GROUP_ID,
  dockItemPath,
  driveMediaPill,
  isRemovableDrive,
  mapLegacyDockBlockId,
  migrateLegacyPinnedPlaces,
  moveDockItem,
  sortDockItems,
} from "./src/dockGroups";
import {
  applyMarquee,
  autoScrollStep,
  chooseClipboardSource,
  dropRefusal,
  fileUrlToPath,
  gridCellsInBand,
  gridColumns,
  itemIndexAt,
  outsideWindow,
  resolveDropEffect,
  rowsInBand,
} from "./src/fileDrag";
import { INITIAL_DIRS } from "./src/mockFs";
import { moveDockBlock, resolveMockDirPath } from "./src/state";

test("item 9: pathbar rejects a nonexistent folder and keeps the pane where it was", async () => {
  // Pure resolver: exact, case-insensitive, trailing separators, URLs; null when absent.
  expect(resolveMockDirPath(INITIAL_DIRS, "D:\\Projects")).toBe("D:\\Projects");
  expect(resolveMockDirPath(INITIAL_DIRS, "d:\\projects\\")).toBe("D:\\Projects");
  expect(resolveMockDirPath(INITIAL_DIRS, "d:/projects/owlcommander")).toBe("D:\\Projects\\OwlCommander");
  expect(resolveMockDirPath(INITIAL_DIRS, "D:\\")).toBe("D:\\");
  expect(resolveMockDirPath(INITIAL_DIRS, "trash://")).toBe("trash://");
  expect(resolveMockDirPath(INITIAL_DIRS, "D:\\Projects\\DoesNotExist")).toBe(null);
  expect(resolveMockDirPath(INITIAL_DIRS, "sftp://nobody@10.9.9.9/x")).toBe(null);
  expect(resolveMockDirPath(INITIAL_DIRS, "archive://D:/nope.zip")).toBe(null);
  expect(resolveMockDirPath(INITIAL_DIRS, "   ")).toBe(null);

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  // (The app runs in its own module context: assert through the UI only.)
  const crumbs = () => [0, 1, 2, 3].filter((i) => app.shows(`id:pathbar-crumb-pane-1-${i}`)).length;
  expect(crumbs()).toBe(3); // D: › Projects › OwlCommander

  // Typed into the pathbar: rejected, the pane stays, the reason is shown.
  await app.press("id:pathbar-edit-pane-1");
  expect(app.shows("id:pathbar-input-pane-1")).toBe(true);
  await app.clear("id:pathbar-input-pane-1");
  await app.type("id:pathbar-input-pane-1", "D:\\Projects\\DoesNotExist");
  await app.submit("id:pathbar-input-pane-1");
  expect(app.shows("id:pathbar-error-pane-1")).toBe(true);
  expect(app.texts()).toContain("Not found: The folder does not exist");
  expect(crumbs()).toBe(3);
  expect(app.texts()).toContain("AGENTS.md");
  expect(app.texts().some((s: string) => s.includes("DoesNotExist") && s.startsWith("Location not found"))).toBe(true);

  // A fake remote is refused the same way.
  await app.press("id:pathbar-edit-pane-1");
  expect(app.shows("id:pathbar-error-pane-1")).toBe(false); // re-editing clears the error
  await app.clear("id:pathbar-input-pane-1");
  await app.type("id:pathbar-input-pane-1", "sftp://nobody@10.9.9.9/x");
  await app.submit("id:pathbar-input-pane-1");
  expect(app.shows("id:pathbar-error-pane-1")).toBe(true);
  expect(crumbs()).toBe(3);

  // Pressing the pill dismisses it; a valid (case-insensitive) path commits.
  await app.press("id:pathbar-error-pane-1");
  expect(app.shows("id:pathbar-error-pane-1")).toBe(false);
  await app.press("id:pathbar-edit-pane-1");
  await app.clear("id:pathbar-input-pane-1");
  await app.type("id:pathbar-input-pane-1", "d:\\projects\\");
  await app.submit("id:pathbar-input-pane-1");
  expect(app.shows("id:pathbar-error-pane-1")).toBe(false);
  expect(crumbs()).toBe(2); // D: › Projects
  expect(app.texts()).toContain("QuairMatrix");
});

test("item 5: Task Manager and Disk Scanner panes have the right-click pane menu with Close Pane", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  expect(app.shows("id:file-pane-pathbar-pane-2")).toBe(true);

  await app.press("id:pane-mode-pane-2");
  await app.press("id:pane-mode-item-tasks-pane-2");
  expect(app.shows("id:task-manager-pane-2")).toBe(true);
  await app.rightClick("id:system-pane-menu-trigger-pane-2");
  expect(app.texts()).toContain("Close Pane");
  expect(app.texts()).toContain("Add Pane Right");
  // Mode actions live in the same menu: switch to Disk Scanner from it.
  await app.press("id:system-pane-menu-mode-diskscan-pane-2");
  expect(app.shows("id:disk-scan-pane-2")).toBe(true);
  expect(app.shows("id:task-manager-pane-2")).toBe(false);

  await app.rightClick("id:system-pane-menu-trigger-pane-2");
  expect(app.texts()).toContain("Close Pane");
  await app.press("id:system-pane-menu-close-pane-2");
  expect(app.shows("id:system-pane-pane-2")).toBe(false);
  expect(app.shows("id:file-pane-pathbar-pane-1")).toBe(true);
});

test("item 8: About lists the real v0.2.x stack, not the legacy GPUI runtime or bundled fd/rg", async () => {
  const names = OSS_ATTRIBUTIONS.map((r) => r.name);
  for (const want of [
    "Native Shell (nsh)",
    "Yazi",
    "HelixMono",
    "Solar Icons",
    "flate2 / crc32fast",
    "ignore / walkdir / regex",
    "RustCrypto sha2 / sha1 / md-5",
    "windows / serde / chrono / base64",
    "ring",
    "Windows Shell COM & $MFT",
  ]) {
    expect(names).toContain(want);
  }
  expect(names.some((n) => n.includes("gpui"))).toBe(false);
  expect(names.some((n) => /\bfd\b|ripgrep/.test(n))).toBe(false);
  expect(OSS_ATTRIBUTIONS.find((r) => r.name === "Solar Icons")?.license).toBe("CC BY 4.0");
  expect(OSS_ATTRIBUTIONS.find((r) => r.name === "HelixMono")?.license).toBe("OFL-1.1");

  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("Settings");
  await app.press("About");
  const texts = app.texts();
  expect(texts).toContain("Native Shell (nsh)");
  expect(texts).toContain("ring");
  expect(texts).not.toContain("tailcat");
  expect(texts).not.toContain("gpui-component");
});

test("item 7: PreviewPane surfaces the bridge's preview message under images and fallbacks", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.press("id:pathbar-edit-pane-1");
  await app.clear("id:pathbar-input-pane-1");
  await app.type("id:pathbar-input-pane-1", "C:\\Users\\demo\\Pictures");
  await app.submit("id:pathbar-input-pane-1");
  await app.press("id:center-panes-container >> text:andromeda-3392x5056.png");
  expect(app.shows("id:preview-message")).toBe(true);
  expect(app.texts()).toContain("3392 × 5056 px · PNG");
  expect(app.texts().some((s: string) => s.includes("1374×2048 preview of the 3392×5056 original"))).toBe(true);

  // Images without a reason show no message line.
  await app.press("id:center-panes-container >> text:solar-icon-sheet.png");
  expect(app.shows("id:preview-message")).toBe(false);
});

test("Quick Access block drag: neighbours slide aside to make room, like workspace tabs", async () => {
  // Pure make-room offsets: slot semantics match dockDropSlot / moveDockBlock.
  const order = ["a", "b", "c", "d", "e"];
  const boxes = new Map([
    ["a", { y: 0, h: 40 }],
    ["b", { y: 44, h: 120 }],
    ["c", { y: 168, h: 30 }],
    ["d", { y: 202, h: 30 }],
    ["e", { y: 236, h: 30 }],
  ]);
  const shifts = (dragged: string, slot: number) =>
    order.map((id) => dockBlockShiftTarget(order, boxes, dragged, slot, id));
  const stepA = 40 + DOCK_BLOCK_GAP;
  expect(shifts("a", 4)).toEqual([0, -stepA, -stepA, -stepA, 0]); // a moves below d
  expect(moveDockBlock(order, "a", 4)).toEqual(["b", "c", "d", "a", "e"]);
  expect(shifts("a", 0)).toEqual([0, 0, 0, 0, 0]); // no-op slots
  expect(shifts("a", 1)).toEqual([0, 0, 0, 0, 0]);
  const stepB = 120 + DOCK_BLOCK_GAP; // a tall block vacates its full footprint
  expect(shifts("b", 0)).toEqual([stepB, 0, 0, 0, 0]);
  expect(shifts("b", 5)).toEqual([0, 0, -stepB, -stepB, -stepB]);
  expect(shifts("e", 2)).toEqual([0, 0, 30 + DOCK_BLOCK_GAP, 30 + DOCK_BLOCK_GAP, 0]);
  // Invariant with dockDropSlot: the shifted blocks are exactly those the drop line passes.
  const slot = dockDropSlot(order, boxes, "a", 230);
  expect(slot).toBe(4);
  expect(shifts("a", slot).filter((v) => v !== 0).length).toBe(slot - 1);
  expect(DOCK_BLOCK_SLIDE_MS).toBe(165);

  // Rendered: mid-drag, the blocks between origin and slot report their shift; drop settles.
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const ids = () => String(app.accessibility("id:left-dock-blocks")?.value).split(",");
  const [first, second, third] = ids();
  if (app.accessibility(`id:leftdock-${third}-header`)?.value === "collapsed") {
    await app.press(`id:leftdock-${third}-header`);
  }
  const firstBox = app.layout(`id:leftdock-block-${first}`)!;
  const thirdBox = app.layout(`id:leftdock-block-${third}`)!;
  await app.dragAndHold(
    `id:leftdock-${third}-header`,
    { x: 0, y: -Math.round(thirdBox.y - firstBox.y + 10) },
    { hold: 20 },
  );
  expect(app.accessibility(`id:leftdock-block-${third}`)?.value).toBe("dragging");
  const step = Math.round(thirdBox.height) + DOCK_BLOCK_GAP;
  const shiftOf = (id: string) => {
    const v = String(app.accessibility(`id:leftdock-block-${id}`)?.value ?? "");
    return v.startsWith("shift:") ? Math.round(Number(v.slice(6))) : 0;
  };
  expect(Math.abs(shiftOf(first) - step)).toBeLessThanOrEqual(1);
  expect(Math.abs(shiftOf(second) - step)).toBeLessThanOrEqual(1);
  await app.drop();
  expect(ids().slice(0, 3)).toEqual([third, first, second]);
  expect(app.accessibility(`id:leftdock-block-${first}`)?.value).toBe("idle");
  expect(app.accessibility(`id:leftdock-block-${second}`)?.value).toBe("idle");
});

test("item 3: Quick Access free-group helpers — PINNED migration, A→Z order, manual reorder", () => {
  // Legacy PINNED folders fold into the "Pinned" free group, idempotently.
  const places = [
    { id: "p1", label: "Zeta", path: "D:\\Zeta", icon: "folder" as const },
    { id: "p2", label: "alpha", path: "D:\\alpha", icon: "folder" as const },
  ];
  const once = migrateLegacyPinnedPlaces(places, []);
  expect(once[0].id).toBe(PINNED_GROUP_ID);
  expect(once[0].items.map((i) => i.kind)).toEqual(["folder", "folder"]);
  expect(dockItemPath(once[0].items[0])).toBe("D:\\Zeta");
  const twice = migrateLegacyPinnedPlaces(
    [...places, { id: "p3", label: "dup", path: "d:\\zeta", icon: "folder" as const }],
    once,
  );
  expect(twice[0].items.length).toBe(2);
  expect(migrateLegacyPinnedPlaces([], once)).toEqual(once);
  expect(mapLegacyDockBlockId("pinned")).toBe("file:fg-pinned");
  expect(mapLegacyDockBlockId("drives")).toBe("drives");

  // Alphabetical ascending by default (case-insensitive, numeric-aware); manual keeps the drag order.
  const items = [
    { id: "a", label: "file10.txt" },
    { id: "b", label: "File2.txt" },
    { id: "c", label: "apple" },
  ];
  expect(sortDockItems(items, undefined).map((i) => i.id)).toEqual(["c", "b", "a"]);
  expect(sortDockItems(items, "manual").map((i) => i.id)).toEqual(["a", "b", "c"]);
  const shown = sortDockItems(items, "alpha");
  expect(moveDockItem(shown, "c", 3).map((i) => i.id)).toEqual(["b", "a", "c"]);
  expect(moveDockItem(shown, "a", 0).map((i) => i.id)).toEqual(["a", "c", "b"]);
  expect(dockItemPath({ dirPath: "C:\\", label: "x.exe" })).toBe("C:\\x.exe");
  expect(DOCK_GROUP_ICON_CHOICES.length).toBeGreaterThan(30);
  expect(new Set(DOCK_GROUP_ICON_CHOICES).size).toBe(DOCK_GROUP_ICON_CHOICES.length);
});

test("item 3: free groups — click selects, right-click removes, headers rename/delete, LOCATIONS hide/restore", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const count = (hdr: string) => String(app.accessibility(`id:${hdr}-count`)?.value);
  const blocks = () => String(app.accessibility("id:left-dock-blocks")?.value).split(",");
  expect(app.texts()).not.toContain("PINNED BLOCK");

  // Pinned group items show A→Z (App NSH, Docs & Specs, OwlCommander).
  const ys = ["pin-nsh", "pin-docs", "pin-owl"].map((id) => app.layout(`id:leftdock-file-${id}`)!.y);
  expect(ys[0]).toBeLessThan(ys[1]);
  expect(ys[1]).toBeLessThan(ys[2]);

  // Single click selects in place (no navigation).
  const crumbs = () => [0, 1, 2, 3, 4].filter((i) => app.shows(`id:pathbar-crumb-pane-1-${i}`)).length;
  const before = crumbs();
  await app.press("id:leftdock-file-pin-docs");
  expect(app.accessibility("id:leftdock-file-pin-docs")?.value).toBe("selected");
  expect(crumbs()).toBe(before);

  // Right-click → Remove from Group drops the shortcut only.
  expect(count("leftdock-pinned-header")).toBe("3");
  await app.rightClick("id:leftdock-file-pin-docs");
  expect(app.texts()).toContain("Remove from Group");
  await app.press("id:leftdock-file-pin-docs-remove");
  expect(count("leftdock-pinned-header")).toBe("2");
  expect(app.shows("id:leftdock-file-pin-docs")).toBe(false);

  // Header right-click → Inline Rename.
  await app.rightClick("id:rail-header-PROJECT CONFIGS");
  expect(app.texts()).toContain("Rename Group");
  expect(app.texts()).toContain("Delete Group");
  expect(app.texts()).toContain("Group Icon");
  await app.press("id:leftdock-group-rename-file:fg-cfg");
  await app.clear("id:dock-group-inline-input-file:fg-cfg");
  await app.type("id:dock-group-inline-input-file:fg-cfg", "Configs");
  await app.submit("id:dock-group-inline-input-file:fg-cfg");
  expect(app.shows("id:rail-header-CONFIGS")).toBe(true);
  expect(app.shows("id:rail-header-PROJECT CONFIGS")).toBe(false);

  // Header right-click → Delete asks, then removes the block (files untouched).
  await app.rightClick("id:rail-header-CONFIGS");
  await app.press("id:leftdock-group-delete-file:fg-cfg");
  expect(app.texts().some((s: string) => s.includes("Files on disk are not touched"))).toBe(true);
  await app.press("id:dock-group-delete-ok");
  expect(blocks()).not.toContain("file:fg-cfg");
  expect(app.shows("id:rail-header-CONFIGS")).toBe(false);

  // Built-in LOCATIONS rows: Hide / Restore only, never Remove.
  await app.rightClick("id:leftdock-place-loc-music");
  expect(app.texts()).toContain("Hide");
  expect(app.texts()).not.toContain("Remove from Group");
  expect(app.texts()).not.toContain("Unpin / Remove");
  await app.press("id:leftdock-place-loc-music-hide");
  expect(app.shows("id:leftdock-place-loc-music")).toBe(false);
  expect(count("leftdock-locations-header")).toBe("6");
  await app.rightClick("id:leftdock-locations-header");
  await app.press("id:leftdock-locations-restore");
  expect(app.shows("id:leftdock-place-loc-music")).toBe(true);
  expect(count("leftdock-locations-header")).toBe("7");

  // "New group..." from the file menu creates the group and adds the item to it.
  await app.rightClick("id:center-panes-container >> text:Cargo.lock");
  await app.press("id:ctx-add-to-quick-access");
  await app.press("id:ctx-add-to-new-group");
  await app.clear("id:dock-group-name");
  await app.type("id:dock-group-name", "Locks");
  await app.press("id:dock-group-create");
  expect(count("rail-header-LOCKS")).toBe("1");
  expect(app.shows("id:rail-body-LOCKS >> text:Cargo.lock")).toBe(true);
});

test("item 3: dragging a free-group item reorders it and switches the group to manual order", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const first = app.layout("id:leftdock-file-pin-nsh")!;
  const last = app.layout("id:leftdock-file-pin-owl")!;
  // Drag "App NSH" (first, A→Z) below "OwlCommander" (last).
  await app.dragAndHold("id:leftdock-file-pin-nsh", { x: 0, y: Math.round(last.y - first.y + 16) }, { hold: 20 });
  expect(app.accessibility("id:leftdock-file-pin-nsh")?.value).toBe("dragging");
  expect(String(app.accessibility("id:leftdock-file-pin-owl")?.value)).toMatch(/^shift:-/);
  await app.drop();
  const nsh = app.layout("id:leftdock-file-pin-nsh")!.y;
  const owl = app.layout("id:leftdock-file-pin-owl")!.y;
  expect(owl).toBeLessThan(nsh);
  // The header menu now offers going back to A→Z.
  await app.rightClick("id:leftdock-pinned-header");
  await app.press("id:leftdock-group-sort-file:fg-pinned");
  expect(app.layout("id:leftdock-file-pin-nsh")!.y).toBeLessThan(app.layout("id:leftdock-file-pin-owl")!.y);
});

test("item 4: removable media get their own auto-hiding block with media pills and lock-aware Safe Eject", async () => {
  // Pure classification: removable/optical drives, and USB/SD-bus disks Windows calls fixed.
  expect(isRemovableDrive({ driveType: "removable" })).toBe(true);
  expect(isRemovableDrive({ driveType: "cdrom" })).toBe(true);
  expect(isRemovableDrive({ driveType: "fixed", media: "hdd", removable: true })).toBe(true);
  expect(isRemovableDrive({ driveType: "fixed", media: "ssd" })).toBe(false);
  expect(isRemovableDrive({ driveType: "fixed", media: "usb" })).toBe(true);
  expect(driveMediaPill({ driveType: "removable", media: "usb" })).toBe("USB");
  expect(driveMediaPill({ driveType: "fixed", media: "hdd" })).toBe("HDD");
  expect(driveMediaPill({ driveType: "fixed", media: "ssd" })).toBe("SSD");
  expect(driveMediaPill({ driveType: "removable", media: "sd" })).toBe("SD");
  expect(driveMediaPill({ driveType: "cdrom" })).toBe("CD");

  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const count = (hdr: string) => String(app.accessibility(`id:${hdr}-count`)?.value);
  const blocks = () => String(app.accessibility("id:left-dock-blocks")?.value).split(",");
  // DRIVES keeps the fixed disks; REMOVABLE sits right below it with a USB pill.
  expect(blocks().indexOf("removable")).toBe(blocks().indexOf("drives") + 1);
  expect(count("leftdock-drives-header")).toBe("2");
  expect(count("leftdock-removable-header")).toBe("1");
  expect(app.shows("id:leftdock-removable-section >> id:leftdock-drive-drv-e")).toBe(true);
  expect(app.shows("id:leftdock-drives-section >> id:leftdock-drive-drv-e")).toBe(false);
  expect(app.accessibility("id:leftdock-drive-pill-drv-e")?.value).toBe("USB");
  const pill = app.layout("id:leftdock-drive-pill-drv-e")!;
  const row = app.layout("id:leftdock-drive-drv-e")!;
  expect(row.x + row.width - (pill.x + pill.width)).toBeLessThanOrEqual(12); // right-side pill

  // Safe Eject: the drive is in use -> the dialog lists who holds it.
  await app.rightClick("id:leftdock-drive-drv-e");
  await app.press("id:leftdock-drive-eject-drv-e");
  expect(app.shows("id:safe-eject-dialog")).toBe(true);
  expect(app.shows("id:safe-eject-locker-5012")).toBe(true);
  expect(app.texts()).toContain("notepad.exe (5012)");
  expect(app.texts()).toContain("E:\\notes\\todo.txt");
  // Ending processes needs a second, explicit confirmation.
  await app.press("id:safe-eject-force");
  expect(app.shows("id:safe-eject-force-warning")).toBe(true);
  await app.press("id:safe-eject-cancel");
  expect(app.shows("id:safe-eject-dialog")).toBe(false);
  expect(app.shows("id:leftdock-drive-drv-e")).toBe(true);

  // One click: close the apps, then eject; the empty block hides itself.
  await app.rightClick("id:leftdock-drive-drv-e");
  await app.press("id:leftdock-drive-eject-drv-e");
  await app.press("id:safe-eject-release");
  expect(app.shows("id:safe-eject-dialog")).toBe(false);
  expect(app.shows("id:leftdock-drive-drv-e")).toBe(false);
  expect(app.shows("id:leftdock-removable-section")).toBe(false);
  expect(app.shows("id:leftdock-drives-section")).toBe(true);
});

test("item 6 (ADR 0076): drag, drop, marquee and clipboard-ownership helpers", () => {
  // file: URLs from NSH onFileDrop / PasteEvent → local paths.
  expect(fileUrlToPath("file:///C:/Users/me/report%20final.pdf")).toBe("C:\\Users\\me\\report final.pdf");
  expect(fileUrlToPath("file:///d:/")).toBe("D:\\");
  expect(fileUrlToPath("file://nas/share/a%23b.txt")).toBe("\\\\nas\\share\\a#b.txt");
  expect(fileUrlToPath("file://localhost/C:/x.txt")).toBe("C:\\x.txt");
  expect(fileUrlToPath("https://example.com/x")).toBe(null);
  expect(fileUrlToPath("file:///C:/bad%E0%A4%A")).toBe(null);

  // Rows / grid cards a band covers (content coordinates).
  expect(rowsInBand({ x: 0, y: 30, w: 10, h: 40 }, 28, 12)).toEqual([1, 2]);
  expect(rowsInBand({ x: 0, y: 300, w: 10, h: 200 }, 28, 12)).toEqual([10, 11]);
  expect(rowsInBand({ x: 0, y: 400, w: 10, h: 10 }, 28, 12)).toEqual([]);
  expect(gridColumns(12 * 2 + 136 * 3 + 10 * 2)).toBe(3);
  expect(gridCellsInBand({ x: 100, y: 100, w: 100, h: 60 }, 500, 7)).toEqual([0, 1, 3, 4]);
  expect(gridCellsInBand({ x: 0, y: 0, w: 11, h: 11 }, 500, 7)).toEqual([]); // padding only
  expect(itemIndexAt("details", 5, 57, { rowH: 28, width: 400, count: 12 })).toBe(2);
  expect(itemIndexAt("details", 5, 28 * 12 + 3, { rowH: 28, width: 400, count: 12 })).toBe(null);
  expect(itemIndexAt("grid", 12 + 146 + 5, 12 + 5, { rowH: 28, width: 500, count: 7 })).toBe(1);
  expect(itemIndexAt("grid", 12 + 140, 20, { rowH: 28, width: 500, count: 7 })).toBe(null); // gap

  // Plain band replaces the selection; Ctrl toggles against the starting one.
  expect(applyMarquee(["a", "b"], ["c", "d"], false)).toEqual(["c", "d"]);
  expect(applyMarquee(["a", "b"], ["b", "c"], true)).toEqual(["a", "c"]);
  expect(autoScrollStep(105, 100, 400)).toBeLessThan(0);
  expect(autoScrollStep(495, 100, 400)).toBeGreaterThan(0);
  expect(autoScrollStep(300, 100, 400)).toBe(0);

  // Copy vs move: Shift/Ctrl, then the setting; auto = Explorer's same-volume rule.
  const fx = (sourceDir: string, destDir: string, mode: "auto" | "copy" | "move", m?: { control?: boolean; shift?: boolean }) =>
    resolveDropEffect({ sourceDir, destDir, mode, modifiers: m });
  expect(fx("D:\\a", "D:\\b", "auto")).toBe("move");
  expect(fx("D:\\a", "C:\\b", "auto")).toBe("copy");
  expect(fx("D:\\a", "d:\\b", "auto", { control: true })).toBe("copy");
  expect(fx("D:\\a", "C:\\b", "auto", { shift: true })).toBe("move");
  expect(fx("D:\\a", "D:\\b", "copy")).toBe("copy");
  expect(fx("\\\\nas\\s\\a", "\\\\NAS\\s\\b", "auto")).toBe("move");
  expect(fx("archive://D:/x.zip", "D:\\b", "move", { shift: true })).toBe("copy");
  expect(fx("sftp://u@h/a", "sftp://u@h/b", "auto")).toBe("move");
  expect(fx("sftp://u@h/a", "D:\\b", "auto")).toBe("copy");

  // Refused before any intent is built.
  expect(dropRefusal(["D:\\p\\docs"], "D:\\p\\docs", false)).toBe("Cannot drop a folder onto itself");
  expect(dropRefusal(["D:\\p\\docs"], "D:\\p\\docs\\img", true)).toBe("Cannot drop a folder into its own subfolder");
  expect(dropRefusal(["D:\\p\\a.txt"], "D:\\p", true)).toBe("Items are already in this folder");
  expect(dropRefusal(["D:\\p\\a.txt"], "D:\\p", false)).toBe(null);
  expect(dropRefusal(["D:\\p\\docs"], "D:\\p\\docs2", true)).toBe(null);
  expect(outsideWindow(-1, 10, { width: 100, height: 100 })).toBe(true);
  expect(outsideWindow(50, 50, { width: 100, height: 100 })).toBe(false);

  // Sequence ownership (decision 0057): a newer system clipboard wins.
  const info = (sequence: number, paths: string[] = [], hasVirtual = false) => ({ sequence, paths, hasVirtual });
  expect(chooseClipboardSource({ inAppCount: 2, ownSequence: 7, info: info(7, ["C:\\x"]) })).toBe("inApp");
  expect(chooseClipboardSource({ inAppCount: 2, ownSequence: 7, info: info(9, ["C:\\x"]) })).toBe("system");
  expect(chooseClipboardSource({ inAppCount: 2, ownSequence: 7, info: info(9, [], true) })).toBe("virtual");
  expect(chooseClipboardSource({ inAppCount: 2, ownSequence: 7, info: info(9) })).toBe("inApp");
  expect(chooseClipboardSource({ inAppCount: 0, ownSequence: null, info: info(3, ["C:\\x"]) })).toBe("system");
  expect(chooseClipboardSource({ inAppCount: 0, ownSequence: null, info: info(3) })).toBe("empty");
  expect(chooseClipboardSource({ inAppCount: 1, ownSequence: null, info: info(3, ["C:\\x"]) })).toBe("inApp");
  expect(chooseClipboardSource({ inAppCount: 1, ownSequence: null, info: null })).toBe("inApp");
});

test("item 6: a band dragged from blank list space selects the rows it covers", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const list = app.layout("id:file-list-pane-1")!;
  const lastRow = app.layout("id:center-panes-container >> text:UPSTREAM_LOCK.json")!;
  expect(lastRow.y + lastRow.height).toBeLessThan(list.y + list.height / 2); // middle is blank
  // From the blank middle up to the top of "Cargo.toml"'s row.
  const cargo = app.layout("id:center-panes-container >> text:Cargo.toml")!;
  const startY = list.y + list.height / 2;
  await app.dragAndHold("id:file-list-pane-1", { x: 30, y: Math.round(cargo.y + 2 - startY) }, { hold: 20 });
  expect(app.shows("id:marquee-pane-1")).toBe(true);
  expect(app.accessibility("id:file-list-pane-1")?.value).toBe("marquee");
  await app.drop();
  expect(app.shows("id:marquee-pane-1")).toBe(false);
  // Case-insensitive natural sort places architecture-spec.pdf before Cargo.toml and UPSTREAM_LOCK.json last:
  // Cargo.toml, night-owl-shell.png, notify-owl.mp3, owl-v0.1.0.zip, UPSTREAM_LOCK.json (5 items)
  const texts = app.texts();
  expect(texts[texts.indexOf("Selected") + 1]).toBe("5");
});

test("item 6: dragging rows onto the other pane moves within a drive; onto a folder row targets that folder", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const center = (sel: string) => {
    const b = app.layout(sel)!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  // Cargo.toml (pane 1, D:\Projects\OwlCommander) → blank space of pane 2 (…\app-nsh), same drive: move.
  const from = center("id:center-panes-container >> text:Cargo.toml");
  const list2 = app.layout("id:file-list-pane-2")!;
  const to = { x: list2.x + list2.width / 2, y: list2.y + list2.height * 0.75 };
  await app.dragAndHold("id:center-panes-container >> text:Cargo.toml", { x: Math.round(to.x - from.x), y: Math.round(to.y - from.y) }, { hold: 20 });
  expect(app.shows("id:file-drop-target-pane-2")).toBe(true);
  expect(app.shows("id:file-drag-ghost")).toBe(true);
  expect(app.accessibility("id:file-drag-ghost-effect")?.value).toBe("move");
  expect(app.texts()).toContain("Move 1 item(s) to app-nsh");
  await app.drop();
  expect(app.shows("id:file-drag-ghost")).toBe(false);
  expect(app.shows("id:file-drop-target-pane-2")).toBe(false);
  expect(app.shows("id:file-list-pane-2 >> text:Cargo.toml")).toBe(true);
  expect(app.shows("id:file-list-pane-1 >> text:Cargo.toml")).toBe(false);

  // AGENTS.md → the "docs" folder row in the same pane.
  const a = center("id:file-list-pane-1 >> text:AGENTS.md");
  const docs = center("id:file-list-pane-1 >> text:docs");
  await app.dragAndHold("id:file-list-pane-1 >> text:AGENTS.md", { x: 0, y: Math.round(docs.y - a.y) }, { hold: 20 });
  expect(app.shows("id:file-drag-ghost")).toBe(true);
  expect(app.texts()).toContain("Move 1 item(s) to docs");
  expect(app.shows("id:file-drop-target-pane-1")).toBe(false); // the row, not the pane, is the target
  await app.drop();
  expect(app.shows("id:file-drag-ghost")).toBe(false);
  expect(app.shows("id:file-list-pane-1 >> text:AGENTS.md")).toBe(false);
});

test("item 6: a drag that leaves the window is handed to Windows and drops nothing in-app", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  const b = app.layout("id:file-list-pane-1 >> text:Cargo.lock")!;
  await app.dragAndHold("id:file-list-pane-1 >> text:Cargo.lock", { x: -Math.round(b.x + 200), y: 0 }, { hold: 20 });
  expect(app.texts().some((s: string) => s.startsWith("Move ") || s.startsWith("Copy "))).toBe(false);
  await app.drop();
  expect(app.shows("id:file-drag-ghost")).toBe(false);
  expect(app.shows("id:file-list-pane-1 >> text:Cargo.lock")).toBe(true);
  expect(app.shows("id:file-list-pane-2 >> text:Cargo.lock")).toBe(false);
});

test("item 6: files dropped from another app are copied into the pane", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1200, platform: "windows" });
  expect(app.shows("id:file-list-pane-2 >> text:report final.pdf")).toBe(false);
  await app.dropFiles("id:file-list-pane-2", ["file:///C:/Users/me/Downloads/report%20final.pdf"]);
  expect(app.shows("id:file-list-pane-2 >> text:report final.pdf")).toBe(true);
  expect(app.texts().some((s: string) => s.startsWith("Copied 1 item"))).toBe(true);
  // Non-file URLs never become a transfer.
  await app.dropFiles("id:file-list-pane-2", ["https://example.com/a.png"]);
  expect(app.shows("id:file-list-pane-2 >> text:a.png")).toBe(false);
});

test("item 2 (ADR 0078): portable edition offers a copy-first migration and reports what it did", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1000, platform: "windows" });
  // Mock layout: portable, per-user data present, not offered at startup in tests.
  expect(app.shows("id:data-migration-dialog")).toBe(false);
  await app.press("Settings");
  await app.press("About");
  await app.press("id:settings-data-migrate");
  expect(app.shows("id:data-migration-dialog")).toBe(true);
  expect(app.texts()).toContain("Move your data next to OwlCommander.exe?");
  expect(app.texts()).toContain("D:\\Programs\\OwlCommander\\Data");
  expect(app.accessibility("id:data-migration-caches")?.value).toBe("on");
  await app.press("id:data-migration-caches");
  expect(app.accessibility("id:data-migration-caches")?.value).toBe("off");
  await app.press("id:data-migration-run");
  // Report: copied / kept (cache excluded) / failed, backups, originals left in place.
  expect(app.texts()).toContain("Data migration report");
  expect(app.texts()).toContain("3 copied · 1 kept · 0 failed");
  expect(app.texts()).toContain("1 default file(s) were backed up to Data\\pre-migration\\ and replaced.");
  expect(app.texts()).toContain("C:\\Users\\owl\\AppData\\Roaming\\OwlCommander");
  await app.press("id:data-migration-done");
  expect(app.shows("id:data-migration-dialog")).toBe(false);
});

test("item 1: copy into and out of a remote (SFTP) pane goes through the same paste path", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1000, platform: "windows" });
  // Local → remote: copy Cargo.toml, switch to the prod-web SFTP workspace, paste.
  await app.press("id:file-list-pane-1 >> text:Cargo.toml");
  await app.press("Copy (Ctrl+C)");
  await app.press("id:workspace-tab-ws-3");
  expect(app.shows("id:center-panes-container >> text:nginx.conf")).toBe(true);
  expect(app.shows("id:center-panes-container >> text:Cargo.toml")).toBe(false);
  await app.press("Paste (Ctrl+V)");
  expect(app.shows("id:center-panes-container >> text:Cargo.toml")).toBe(true);

  // Remote → local: copy nginx.conf, back to the first workspace, paste into pane 1.
  await app.press("id:center-panes-container >> text:nginx.conf");
  await app.press("Copy (Ctrl+C)");
  await app.press("id:workspace-tab-ws-1");
  await app.press("id:file-list-pane-1 >> text:AGENTS.md");
  await app.press("Paste (Ctrl+V)");
  expect(app.shows("id:file-list-pane-1 >> text:nginx.conf")).toBe(true);
});
