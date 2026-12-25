import { expect, open, test } from "nsh/test";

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
