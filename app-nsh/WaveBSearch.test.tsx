import { expect, open, test } from "nsh/test";
import { dedupeSearchHistory, recordSearchHistory, searchHistory } from "./src/state";

test("Wave B: MultiSearchOverlay triggers 0ms immediate search and renders virtualized List", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.wait(150);

  // Open MultiSearchOverlay from the titlebar search box
  await app.press("Search files...");
  await app.wait(200);
  expect(app.shows("id:multi-search-input")).toBe(true);

  // Typing a single ASCII prefix triggers instant 0ms search (no 160ms debounce wait)
  await app.type("id:multi-search-input", "architecture");
  await app.wait(40);
  expect(app.shows("text:architecture-spec.pdf")).toBe(true);
  expect(app.shows("id:search-query-latency")).toBe(true);

  // Clear and search another filename immediately
  await app.clear("id:multi-search-input");
  await app.type("id:multi-search-input", "Cargo.lock");
  await app.wait(40);
  expect(app.shows("text:Cargo.lock")).toBe(true);
});

test("C-009: switching Scope to All Drives or toggling Aa immediately re-runs search without stale 0 hits", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 900, platform: "windows" });
  await app.wait(150);

  await app.press("Search files...");
  await app.wait(200);

  // Active pane starts in D:\Projects\OwlCommander (Current Folder): file on C: (Desktop) returns 0 hits
  await app.type("id:multi-search-input", "ui-redesign-checklist");
  await app.wait(40);
  expect(app.shows("text:ui-redesign-checklist.md")).toBe(false);
  expect(app.shows("text:No matching items found")).toBe(true);

  // Clicking "All Drives" MUST immediately re-run the active query and surface the C: match!
  await app.press("All Drives");
  await app.wait(40);
  expect(app.shows("text:ui-redesign-checklist.md")).toBe(true);
  expect(app.shows("text:No matching items found")).toBe(false);

  // Toggling Aa (case sensitive) with uppercase "UI-REDESIGN-CHECKLIST" immediately filters to 0, then back to match!
  await app.clear("id:multi-search-input");
  await app.type("id:multi-search-input", "UI-REDESIGN-CHECKLIST");
  await app.wait(40);
  expect(app.shows("text:ui-redesign-checklist.md")).toBe(true);
  await app.press("Aa");
  await app.wait(40);
  expect(app.shows("text:ui-redesign-checklist.md")).toBe(false);
  await app.press("Aa");
  await app.wait(40);
  expect(app.shows("text:ui-redesign-checklist.md")).toBe(true);
});

test("C-009: RECENT search history deduplicates across modes and casing (no duplicate 米米 / mimi)", () => {
  searchHistory.set([]);
  const legacy = dedupeSearchHistory([
    { mode: 0, q: "eta", scope: "C:\\", ts: 100 },
    { mode: 1, q: "米米", scope: "C:\\", ts: 99 },
    { mode: 0, q: "米米", scope: "C:\\", ts: 98 },
    { mode: 1, q: "mimi", scope: "C:\\", ts: 97 },
    { mode: 0, q: "MIMI", scope: "C:\\", ts: 96 },
    { mode: 0, q: "dumping ground", scope: "E:\\", ts: 95 },
  ]);
  expect(legacy.map((x) => x.q)).toEqual(["eta", "米米", "mimi", "dumping ground"]);

  recordSearchHistory("米米", "name", "C:\\");
  recordSearchHistory("米米", "content", "C:\\");
  recordSearchHistory("mimi", "name", "C:\\");
  recordSearchHistory("MIMI", "content", "C:\\");
  recordSearchHistory("ANNA", "name", "C:\\");
  recordSearchHistory("anna", "content", "D:\\");
  expect(searchHistory().map((x) => x.q)).toEqual(["anna", "MIMI", "米米"]);
  searchHistory.set([]);
});
