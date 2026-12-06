import { expect, open, test } from "nsh/test";
test("probe win drag", async () => {
  const app = await open("./App.tsx", { width: 1440, height: 1000, platform: "windows" });
  const c = (s: string) => { const b = app.layout(s)!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const a = c("id:file-list-pane-1 >> text:AGENTS.md");
  const d = c("id:file-list-pane-1 >> text:docs");
  console.log("A", JSON.stringify(a), "D", JSON.stringify(d));
  await app.drag("id:file-list-pane-1 >> text:AGENTS.md", { x: 0, y: Math.round(d.y - a.y) });
  console.log("after shows AGENTS", app.shows("id:file-list-pane-1 >> text:AGENTS.md"));
  expect(app.shows("id:file-list-pane-1 >> text:AGENTS.md")).toBe(false);
});
