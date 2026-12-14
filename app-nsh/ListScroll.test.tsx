// File list scroll offset: a list never rests past its end (grown viewport,
// shorter listing) and a directory opens at its top. Before the fix a list
// scrolled to the end of a long folder kept that offset when the viewport grew
// or another folder opened, showing two rows over a blank pane.
import { expect, open, test } from "nsh/test";
import { clampScrollOffset, GRID_CARD_H, GRID_GAP, GRID_PAD, paneContentHeight } from "./src/fileDrag";

type App = Awaited<ReturnType<typeof open>>;

const names = (prefix: string, ext: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}-${String(i).padStart(3, "0")}.${ext}`);

/** Fills pane 1's folder through Create More -> Bulk Create (mock file system). */
async function bulkCreateFiles(app: App, list: string[]) {
  await app.press("Create More");
  await app.press("Bulk Create...");
  await app.press("Files");
  await app.clear("id:bulk-create-input");
  await app.paste("id:bulk-create-input", { text: list.join("\n") });
  await app.press(`Create ${list.length} Item(s)`);
  await app.wait(200);
}

test("clampScrollOffset keeps an offset inside the content, with slack at the end", () => {
  expect(clampScrollOffset(0, 1000, 400)).toBe(0);
  expect(clampScrollOffset(-5, 1000, 400)).toBe(0);
  expect(clampScrollOffset(300, 1000, 400)).toBe(300);
  expect(clampScrollOffset(600, 1000, 400)).toBe(600);
  // Viewport grew from 400 to 900: the old end (600) is stranded past the new end (100).
  expect(clampScrollOffset(600, 1000, 900)).toBe(100);
  // Content shorter than the viewport rests at the top.
  expect(clampScrollOffset(600, 300, 900)).toBe(0);
  // Within the slack of the end it is left alone; beyond it, clamped.
  expect(clampScrollOffset(120, 1000, 900, 28)).toBe(120);
  expect(clampScrollOffset(129, 1000, 900, 28)).toBe(100);
  // Not measured yet: leave it.
  expect(clampScrollOffset(600, 1000, 0)).toBe(600);
  expect(clampScrollOffset(600, Number.NaN, 900)).toBe(600);
});

test("paneContentHeight matches details rows + strip and grid card rows", () => {
  expect(paneContentHeight("details", { rowH: 28, width: 600, count: 10, footer: 40 })).toBe(320);
  expect(paneContentHeight("details", { rowH: 28, width: 600, count: 0, footer: 40 })).toBe(40);
  expect(paneContentHeight("tree", { rowH: 28, width: 600, count: 10, footer: 40 })).toBeNull();
  // 600 wide: 4 columns; 10 cards -> 3 rows.
  expect(paneContentHeight("grid", { rowH: 28, width: 600, count: 10, footer: 40 })).toBe(
    2 * GRID_PAD + 3 * GRID_CARD_H + 2 * GRID_GAP,
  );
  expect(paneContentHeight("grid", { rowH: 28, width: 600, count: 0, footer: 40 })).toBe(0);
});

test("a list scrolled to its end fills the pane again after the window grows", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await bulkCreateFiles(app, names("zz-fill", "txt", 160));
  await app.setViewport(1440, 420);
  await app.wait(200);
  await app.scroll("id:file-list-pane-1", 20000);
  await app.wait(200);
  await app.setViewport(1440, 1200);
  await app.wait(300);
  const list = app.layout("id:file-list-pane-1")!;
  const last = app.layout("id:file-list-pane-1 >> text:zz-fill-159.txt")!;
  expect(list.height).toBeGreaterThan(600);
  // The last row ends at the bottom (above the 40 px marquee strip), not
  // stranded near the top over blank space.
  expect(list.y + list.height - (last.y + last.height)).toBeLessThan(40 + 28 * 2 + 8);
  // The rows above it fill the viewport down from its top.
  const upper = app.layout("id:file-list-pane-1 >> text:zz-fill-145.txt")!;
  expect(upper.y).toBeGreaterThan(list.y - 1);
});

test("opening a folder from a list scrolled far down shows the folder from its top", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await bulkCreateFiles(app, names("zz-fill", "txt", 160));
  await app.press("id:file-list-pane-1 >> text:docs");
  await app.keyboard.press("enter");
  await app.wait(200);
  await bulkCreateFiles(app, names("doc-fill", "md", 45));
  // Leave with the folder's first file selected, so nothing below it asks to be revealed.
  await app.press("id:file-list-pane-1 >> text:doc-fill-000.md");
  await app.keyboard.press("backspace");
  await app.wait(200);
  await app.press("id:file-list-pane-1 >> text:docs");
  await app.scroll("id:file-list-pane-1", 20000);
  await app.wait(200);
  await app.keyboard.press("enter");
  await app.wait(300);
  const list = app.layout("id:file-list-pane-1")!;
  const first = app.layout("id:file-list-pane-1 >> text:doc-fill-000.md")!;
  // The folder opens at its top: its first file rows sit right under `..`.
  expect(first.y).toBeGreaterThan(list.y - 1);
  expect(first.y).toBeLessThan(list.y + 28 * 3);
});
