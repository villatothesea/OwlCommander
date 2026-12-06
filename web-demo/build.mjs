// Builds the real OwlCommander NSH WebAssembly demo into web-demo/dist/OwlCommander/
// and mirrors the packaged static bundle into Homepage/demo/ for local preview & publishing.
//
//   node web-demo/build.mjs            stage, check, package --target web, copy to Homepage/demo/
//   node web-demo/build.mjs --stage    stage only into web-demo/.stage/
//
// IMPORTANT: Never modifies app-nsh/ in place. All web-safe staging adaptations happen inside web-demo/.stage/.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const appNsh = join(root, "app-nsh");
const stage = join(here, ".stage");
const out = join(here, "dist");
const homepageDemo = join(root, "Homepage", "demo");
const stageOnly = process.argv.includes("--stage");
const nsh = process.env.NSH ?? "D:\\MyWords\\VibeCoding\\Assets\\nsh-qs\\target\\release\\nsh.exe";

const log = (s) => console.log(`[web-demo] ${s}`);

// 1. Clean & stage app-nsh/{App.tsx,src,assets} + web-demo/src into web-demo/.stage/
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

const keep = (src) => !/[\\/](target|\.nsh|bin|node_modules)([\\/]|$)/.test(src) && !/\.test\.tsx?$/.test(src);

cpSync(join(appNsh, "App.tsx"), join(stage, "App.tsx"));
cpSync(join(appNsh, "src"), join(stage, "src"), { recursive: true, filter: keep });
cpSync(join(appNsh, "assets"), join(stage, "assets"), { recursive: true, filter: keep });
cpSync(join(here, "src"), stage, { recursive: true });
log("staged app-nsh/{App.tsx,src,assets} and web-demo/src into .stage/");

// 2. Patch ONLY staged copies in web-demo/.stage/ so desktop-only APIs and dev paths are browser-safe:
//    - Export OwlCommanderApp from .stage/App.tsx and guard desktop-only Tray / Window / Application / mount(Root).
{
  const appPath = join(stage, "App.tsx");
  let src = readFileSync(appPath, "utf8");
  // Add `platform` to the app's `nsh` import, whatever else it imports.
  src = src.replace(/import \{([^}]*)\} from "nsh";/, (m, names) =>
    /\bplatform\b/.test(names) ? m : `import {${names.replace(/\s*$/, "")}, platform } from "nsh";`,
  );
  if (!/import \{[^}]*\bplatform\b[^}]*\} from "nsh";/.test(src)) {
    throw new Error("[web-demo] could not add `platform` to App.tsx's nsh import");
  }
  src = src.replace(
    "function setupDesktopIntegration() {\n  if (desktopWired) return;",
    'function setupDesktopIntegration() {\n  if (desktopWired) return;\n  if (platform.os === "web") { desktopWired = true; return; }',
  );
  src = src.replace(
    "function setupDesktopIntegration() {\r\n  if (desktopWired) return;",
    'function setupDesktopIntegration() {\r\n  if (desktopWired) return;\r\n  if (platform.os === "web") { desktopWired = true; return; }',
  );
  src = src.replace("function OwlCommanderApp()", "export function OwlCommanderApp()");
  src = src.replace(/\bmount\(Root\);/, "if (false) mount(Root);");
  writeFileSync(appPath, src);
}

//    - Remove hardcoded D:\MyWords dev paths in staged .stage/src/backend.ts and .stage/src/state.ts.
{
  const backendPath = join(stage, "src", "backend.ts");
  let src = readFileSync(backendPath, "utf8");
  src = src.replace(/out\.push\("D:\\\\MyWords\\\\[^"]+"\);\r?\n/g, "");
  writeFileSync(backendPath, src);
}
{
  const statePath = join(stage, "src", "state.ts");
  let src = readFileSync(statePath, "utf8");
  src = src.replace(
    'const repoRoot = "D:\\\\MyWords\\\\VibeCoding\\\\DuckCommander";',
    'const repoRoot = "C:\\\\Users\\\\demo\\\\Projects\\\\OwlCommander";',
  );
  if (!/export\s+(const|let|function)\s+renameTabModal\b/.test(src)) {
    src += '\nexport const renameTabModal = signal<{ id: string; initialValue: string } | null>(null);\n';
  }
  writeFileSync(statePath, src);
}
{
  const overlaysPath = join(stage, "src", "components", "Overlays.tsx");
  let src = readFileSync(overlaysPath, "utf8");
  if (!/export\s+function\s+RenameTabOverlay\b/.test(src)) {
    src += "\nexport function RenameTabOverlay() { return null; }\n";
  }
  writeFileSync(overlaysPath, src);
}
//    - Stage-only ref & testID instrumentation for NSH ViewRef.measure() guide targets.
// Missing anchors are collected and reported together after staging, so one
// run lists every stale anchor instead of stopping at the first.
const missingAnchors = [];
function mustReplace(fileLabel, src, target, repl) {
  if (!src.includes(target)) {
    missingAnchors.push(`${fileLabel}: ${JSON.stringify(target.slice(0, 100))}`);
    return src;
  }
  return src.replace(target, repl);
}

{
  // App.tsx containers
  const appPath = join(stage, "App.tsx");
  let src = readFileSync(appPath, "utf8");
  src = mustReplace(
    "App.tsx(import)",
    src,
    'import type { PressEvent } from "nsh";',
    'import type { PressEvent, ViewRef } from "nsh";\nimport { registerGuideRef } from "./demo/guideRefs";',
  );
  for (const tid of [
    "left-dock-container",
    "center-panes-container",
    "right-dock-container",
    "bottom-dock-container",
  ]) {
    src = mustReplace(
      `App.tsx(${tid})`,
      src,
      `testID="${tid}"`,
      `testID="${tid}" ref={(r: ViewRef) => registerGuideRef("${tid}", r)}`,
    );
  }
  writeFileSync(appPath, src);
}

{
  // TitleBar.tsx: TitleActionBtn + header controls + tabs + window bar
  const titleBarPath = join(stage, "src", "components", "TitleBar.tsx");
  let src = readFileSync(titleBarPath, "utf8");
  let idx = src.indexOf("onDoubleClick={");
  while (idx >= 0) {
    let i = idx + "onDoubleClick={".length;
    let depth = 1;
    while (i < src.length && depth > 0) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") depth--;
      i++;
    }
    const expr = src.slice(idx + "onDoubleClick={".length, i - 1);
    src = src.slice(0, idx) + `{...({ onDoubleClick: ${expr} } as Record<string, unknown>)}` + src.slice(i);
    idx = src.indexOf("onDoubleClick={", idx + 40);
  }

  src = mustReplace(
    "TitleBar.tsx(import)",
    src,
    'import type { InputRef, ViewRef } from "nsh";',
    'import type { InputRef, ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "TitleBar.tsx(TitleActionBtn props)",
    src,
    "  onPress: () => void;\n}) {",
    "  guideId?: string;\n  onPress: () => void;\n}) {",
  );
  src = mustReplace(
    "TitleBar.tsx(TitleActionBtn View)",
    src,
    "    <View\n      testID={props.testID}\n      accessibilityValue={{ text: resolvedTint() }}\n      onPress={props.onPress}",
    '    <View\n      testID={props.testID ?? props.guideId}\n      ref={(r: ViewRef) => { if (props.guideId) registerGuideRef(props.guideId, r); }}\n      accessibilityValue={{ text: resolvedTint() }}\n      onPress={props.onPress}',
  );
  src = mustReplace(
    "TitleBar.tsx(root)",
    src,
    '      testID="app-title-bar"\n',
    '      testID="app-title-bar"\n      ref={(r: ViewRef) => registerGuideRef("titlebar-bar", r)}\n',
  );
  src = mustReplace(
    "TitleBar.tsx(workspace-tabs-track)",
    src,
    '        <View\n          testID="workspace-tabs-track"',
    '        <View\n          testID="workspace-tabs-track"\n          ref={(r: ViewRef) => registerGuideRef("workspace-tabs-track", r)}',
  );
  src = mustReplace(
    "TitleBar.tsx(tabRefs.set)",
    src,
    "                    tabRefs.set(tab().id, r);",
    "                    tabRefs.set(tab().id, r);\n                    registerGuideRef(`workspace-tab-${tab().id}`, r);",
  );
  src = mustReplace(
    "TitleBar.tsx(new-tab)",
    src,
    "        <View\n          onPress={() => addWorkspaceTab()}",
    '        <View\n          testID="titlebar-new-tab-btn"\n          ref={(r: ViewRef) => registerGuideRef("titlebar-new-tab-btn", r)}\n          onPress={() => addWorkspaceTab()}',
  );
  src = mustReplace(
    "TitleBar.tsx(titlePerchRef)",
    src,
    "        ref={(r) => {\n          titlePerchRef = r;",
    '        testID="titlebar-owl-perch"\n        ref={(r) => {\n          titlePerchRef = r;\n          registerGuideRef("titlebar-owl-perch", r);',
  );
  src = mustReplace(
    "TitleBar.tsx(owlLogo)",
    src,
    '        <TitleActionBtn\n          testID="titlebar-owl-button"\n          icon="owlLogo"',
    '        <TitleActionBtn\n          testID="titlebar-owl-button"\n          guideId="titlebar-owl-btn"\n          icon="owlLogo"',
  );
  src = mustReplace(
    "TitleBar.tsx(Theme Palette)",
    src,
    '            <View\n              role="button"\n              accessibilityLabel={t("Theme Palette")}',
    '            <View\n              testID="titlebar-theme-btn"\n              ref={(r: ViewRef) => registerGuideRef("titlebar-theme-btn", r)}\n              role="button"\n              accessibilityLabel={t("Theme Palette")}',
  );
  src = mustReplace(
    "TitleBar.tsx(sun)",
    src,
    '        <TitleActionBtn\n          icon="sun"',
    '        <TitleActionBtn\n          testID="titlebar-mode-btn"\n          guideId="titlebar-mode-btn"\n          icon="sun"',
  );
  src = mustReplace(
    "TitleBar.tsx(help)",
    src,
    '        <TitleActionBtn\n          icon="help"',
    '        <TitleActionBtn\n          testID="titlebar-help-btn"\n          guideId="titlebar-help-btn"\n          icon="help"',
  );
  src = mustReplace(
    "TitleBar.tsx(settings)",
    src,
    '        <TitleActionBtn\n          icon="settings"',
    '        <TitleActionBtn\n          testID="titlebar-settings-btn"\n          guideId="titlebar-settings-btn"\n          icon="settings"',
  );
  writeFileSync(titleBarPath, src);
}

{
  // Toolbar.tsx: bar, buttons, search & command palette triggers
  const tbPath = join(stage, "src", "components", "Toolbar.tsx");
  let src = readFileSync(tbPath, "utf8");
  src = mustReplace(
    "Toolbar.tsx(import)",
    src,
    'import type { JSX } from "nsh";',
    'import type { JSX, ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "Toolbar.tsx(GroupBtn props)",
    src,
    "function GroupBtn(props: {\n  icon: IconName;",
    "function GroupBtn(props: {\n  guideId?: string;\n  icon: IconName;",
  );
  src = mustReplace(
    "Toolbar.tsx(GroupBtn View)",
    src,
    "  return (\n    <View\n      onPress={() => {\n        if (!isDisabled()) props.onPress();",
    "  return (\n    <View\n      testID={props.guideId}\n      ref={(r: ViewRef) => { if (props.guideId) registerGuideRef(props.guideId, r); }}\n      onPress={() => {\n        if (!isDisabled()) props.onPress();",
  );
  src = mustReplace(
    "Toolbar.tsx(root)",
    src,
    '      testID="app-toolbar"\n',
    '      testID="app-toolbar"\n      ref={(r: ViewRef) => registerGuideRef("toolbar-bar", r)}\n',
  );
  const btnMap = [
    ['icon="back"', "tb-back"],
    ['icon="forward"', "tb-fwd"],
    ['icon="up"', "tb-up"],
    ['icon="refresh"', "tb-refresh"],
    ['icon="cut"', "tb-cut"],
    ['icon="copy"', "tb-copy"],
    ['icon="paste"', "tb-paste"],
    ['icon="rename"', "tb-rename"],
    ['icon="del"', "tb-delete"],
    ['icon="undo"', "tb-undo"],
    ['icon="redo"', "tb-redo"],
    ['icon="newFolder"', "tb-new"],
    ['icon={showHidden() ? "eye" : "eyeOff"}', "tb-hidden"],
    ['icon="list"', "tb-vdetails"],
    ['icon="grid"', "tb-vgrid"],
    ['icon="folderTree"', "tb-vtree"],
    ['icon="sliders"', "tb-vlist"],
    ['icon="remote"', "tb-remote"],
    ['icon="quickLook"', "tb-ql"],
    ['icon="terminal"', "tb-shell"],
    ['icon="paneAdd"', "tb-addpane"],
  ];
  for (const [needle, gid] of btnMap) {
    src = mustReplace(`Toolbar.tsx(${gid})`, src, `        <GroupBtn\n          ${needle}`, `        <GroupBtn\n          guideId="${gid}"\n          ${needle}`);
  }
  const viewTriggers = [
    ['accessibilityLabel={t("Create More")}', "tb-more-create"],
    ['accessibilityLabel={t("Organize")}', "tb-organize"],
    ['accessibilityLabel={t("Sort")}', "tb-sort"],
    ['accessibilityLabel={t("Layout")}', "tb-layout"],
    ['accessibilityLabel={t("Search Files (Ctrl+F)")}', "tb-search"],
    ['tooltip={tip(t("Command Palette (Ctrl+K)"))}', "tb-palette"],
  ];
  for (const [needle, gid] of viewTriggers) {
    src = mustReplace(`Toolbar.tsx(${gid})`, src, needle, `testID="${gid}" ref={(r: ViewRef) => registerGuideRef("${gid}", r)} ${needle}`);
  }
  writeFileSync(tbPath, src);
}

{
  // StatusBar.tsx: bar & toggles & owl perch
  const sbPath = join(stage, "src", "components", "StatusBar.tsx");
  let src = readFileSync(sbPath, "utf8");
  src = mustReplace(
    "StatusBar.tsx(import)",
    src,
    'import type { ViewRef } from "nsh";',
    'import type { ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "StatusBar.tsx(root)",
    src,
    "  return (\n    <View\n      style={{",
    '  return (\n    <View\n      testID="statusbar-bar"\n      ref={(r: ViewRef) => registerGuideRef("statusbar-bar", r)}\n      style={{',
  );
  src = mustReplace(
    "StatusBar.tsx(left-btn)",
    src,
    'onPress={() => showSidebar.update((v) => !v)}',
    'testID="statusbar-left-btn" ref={(r: ViewRef) => registerGuideRef("statusbar-left-btn", r)} onPress={() => showSidebar.update((v) => !v)}',
  );
  src = mustReplace(
    "StatusBar.tsx(tasks-btn)",
    src,
    '        testID="statusbar-tasks"\n',
    '        testID="statusbar-tasks"\n        ref={(r: ViewRef) => registerGuideRef("statusbar-tasks-btn", r)}\n',
  );
  src = mustReplace(
    "StatusBar.tsx(homePerchRef)",
    src,
    "        ref={(r) => {\n          homePerchRef = r;",
    '        ref={(r) => {\n          homePerchRef = r;\n          registerGuideRef("statusbar-owl-perch", r);',
  );
  src = mustReplace(
    "StatusBar.tsx(bottom-btn)",
    src,
    'accessibilityLabel={t("Toggle Bottom Dock")}',
    'testID="statusbar-bottom-btn" ref={(r: ViewRef) => registerGuideRef("statusbar-bottom-btn", r)} accessibilityLabel={t("Toggle Bottom Dock")}',
  );
  src = mustReplace(
    "StatusBar.tsx(preview-btn)",
    src,
    'accessibilityLabel={t("Toggle Preview Dock")}',
    'testID="statusbar-preview-btn" ref={(r: ViewRef) => registerGuideRef("statusbar-preview-btn", r)} accessibilityLabel={t("Toggle Preview Dock")}',
  );
  // v0.2.01: live CPU / RAM / disk / network telemetry strip.
  src = mustReplace(
    "StatusBar.tsx(telemetry)",
    src,
    '        testID="statusbar-telemetry"\n',
    '        testID="statusbar-telemetry"\n        ref={(r: ViewRef) => registerGuideRef("statusbar-telemetry", r)}\n',
  );
  writeFileSync(sbPath, src);
}

{
  // SystemPanes.tsx (v0.2.01): pane-mode switcher, Task Manager, Process
  // Inspector, Disk Scanner, its treemap and its drive menu.
  const spPath = join(stage, "src", "components", "SystemPanes.tsx");
  let src = readFileSync(spPath, "utf8");
  src = mustReplace(
    "SystemPanes.tsx(import)",
    src,
    'import { ContextMenu, Input, Menu, MenuItem, MenuSeparator } from "nsh/base";',
    'import { ContextMenu, Input, Menu, MenuItem, MenuSeparator } from "nsh/base";\nimport type { ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  for (const [label, anchor, guide] of [
    ["pane-mode", "            testID={`pane-mode-${props.paneId()}`}\n", "`pane-mode-${props.paneId()}`"],
    ["task-manager", "<View testID={`task-manager-${props.paneId()}`}", "`task-manager-${props.paneId()}`"],
    ["process-inspector", '      testID="process-inspector"\n', '"process-inspector"'],
    ["disk-scan", "<View testID={`disk-scan-${props.paneId()}`}", "`disk-scan-${props.paneId()}`"],
    ["treemap", "      testID={`treemap-${props.paneId()}`}\n", "`treemap-${props.paneId()}`"],
    ["disk-scan-root", "                  testID={`disk-scan-root-${props.paneId()}`}\n", "`disk-scan-root-${props.paneId()}`"],
  ]) {
    const repl = anchor.endsWith("\n")
      ? `${anchor}${anchor.match(/^\s*/)[0]}ref={(r: ViewRef) => registerGuideRef(${guide}, r)}\n`
      : `${anchor} ref={(r: ViewRef) => registerGuideRef(${guide}, r)}`;
    src = mustReplace(`SystemPanes.tsx(${label})`, src, anchor, repl);
  }
  writeFileSync(spPath, src);
}

{
  // CornerRadiusStepper.tsx (v0.2.01): Settings / Appearance radius stepper.
  const crPath = join(stage, "src", "components", "CornerRadiusStepper.tsx");
  let src = readFileSync(crPath, "utf8");
  src = mustReplace(
    "CornerRadiusStepper.tsx(import)",
    src,
    'import { Text, View } from "nsh";',
    'import { Text, View } from "nsh";\nimport type { ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "CornerRadiusStepper.tsx(root)",
    src,
    "      testID={props.testID}\n      accessibilityLabel={t(\"Corner radius\")}",
    "      testID={props.testID}\n      ref={(r: ViewRef) => registerGuideRef(props.testID, r)}\n      accessibilityLabel={t(\"Corner radius\")}",
  );
  writeFileSync(crPath, src);
}

{
  // LeftDock.tsx: strip, tabs, sections
  const ldPath = join(stage, "src", "components", "LeftDock.tsx");
  let src = readFileSync(ldPath, "utf8");
  src = mustReplace(
    "LeftDock.tsx(import)",
    src,
    'import type { InputRef, JSX, TouchProps, ViewRef } from "nsh";',
    'import type { InputRef, JSX, TouchProps, ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  // Quick Access (v0.2.01): one collapsible sidebar, no tab strip. The guide
  // targets its header (collapse-all / new group) and each block.
  src = mustReplace(
    "LeftDock.tsx(header)",
    src,
    'testID="left-dock-header"',
    'testID="left-dock-header" ref={(r: ViewRef) => registerGuideRef("left-dock-header", r)}',
  );
  src = mustReplace(
    "LeftDock.tsx(block)",
    src,
    "testID={`leftdock-block-${id()}`}",
    "testID={`leftdock-block-${id()}`} ref={(r: ViewRef) => registerGuideRef(`leftdock-block-${id()}`, r)}",
  );
  src = mustReplace(
    "LeftDock.tsx(section)",
    src,
    'testID={props.sectionTestID ?? `rail-section-${props.label}`}',
    'testID={props.sectionTestID ?? `rail-section-${props.label}`} ref={(r: ViewRef) => { if (props.sectionTestID) registerGuideRef(props.sectionTestID, r); }}',
  );
  writeFileSync(ldPath, src);
}

{
  // FilePane.tsx: pane & pathbar refs
  const fpPath = join(stage, "src", "components", "FilePane.tsx");
  let src = readFileSync(fpPath, "utf8");
  src = mustReplace(
    "FilePane.tsx(import)",
    src,
    'import type { InputRef, JSX, ViewRef } from "nsh";',
    'import type { InputRef, JSX, ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "FilePane.tsx(pane)",
    src,
    "testID={`file-pane-${props.paneId()}`}",
    "testID={`file-pane-${props.paneId()}`} ref={(r: ViewRef) => registerGuideRef(`file-pane-${props.paneId()}`, r)}",
  );
  src = mustReplace(
    "FilePane.tsx(pathbar)",
    src,
    "testID={`file-pane-pathbar-${props.paneId()}`}",
    "testID={`file-pane-pathbar-${props.paneId()}`} ref={(r: ViewRef) => registerGuideRef(`file-pane-pathbar-${props.paneId()}`, r)}",
  );
  writeFileSync(fpPath, src);
}

{
  // PreviewPane.tsx: header, pin button, metadata table
  const pvPath = join(stage, "src", "components", "PreviewPane.tsx");
  let src = readFileSync(pvPath, "utf8");
  src = mustReplace(
    "PreviewPane.tsx(import)",
    src,
    'import { Image, Scroll, signal, Text, View } from "nsh";',
    'import { Image, Scroll, signal, Text, View } from "nsh";\nimport type { ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "PreviewPane.tsx(header)",
    src,
    'testID="preview-pane-header"',
    'testID="preview-pane-header" ref={(r: ViewRef) => registerGuideRef("preview-pane-header", r)}',
  );
  src = mustReplace(
    "PreviewPane.tsx(pin)",
    src,
    'tooltip={tip(t("Pin Preview"))}',
    'testID="preview-pin-btn" ref={(r: ViewRef) => registerGuideRef("preview-pin-btn", r)} tooltip={tip(t("Pin Preview"))}',
  );
  src = mustReplace(
    "PreviewPane.tsx(metadata)",
    src,
    'testID="preview-metadata-table"',
    'testID="preview-metadata-table" ref={(r: ViewRef) => registerGuideRef("preview-metadata-table", r)}',
  );
  writeFileSync(pvPath, src);
}

{
  // Overlays.tsx: centered dialog, owl companion sprite, appearance controls
  const ovPath = join(stage, "src", "components", "Overlays.tsx");
  let src = readFileSync(ovPath, "utf8");
  src = mustReplace(
    "Overlays.tsx(import)",
    src,
    'import type { JSX } from "nsh";',
    'import type { JSX, ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "Overlays.tsx(CenteredDialog)",
    src,
    '      <View\n        onPressDown={() => clearActiveTooltip()}',
    '      <View\n        testID="centered-dialog"\n        ref={(r: ViewRef) => registerGuideRef("centered-dialog", r)}\n        onPressDown={() => clearActiveTooltip()}',
  );
  src = mustReplace(
    "Overlays.tsx(OptionPillGroup)",
    src,
    "      testID={props.testID}",
    "      testID={props.testID}\n      ref={(r: ViewRef) => { if (props.testID) registerGuideRef(props.testID, r); }}",
  );
  src = mustReplace(
    "Overlays.tsx(theme-family-card)",
    src,
    "testID={`theme-family-card-${fam().id}`}",
    "testID={`theme-family-card-${fam().id}`} ref={(r: ViewRef) => registerGuideRef(`theme-family-card-${fam().id}`, r)}",
  );
  src = mustReplace(
    "Overlays.tsx(OwlCompanionOverlay)",
    src,
    "      <If when={visible()}>\n        <View\n          style={{",
    '      <If when={visible()}>\n        <View\n          testID="owl-companion-sprite"\n          ref={(r: ViewRef) => registerGuideRef("owl-companion-sprite", r)}\n          style={{',
  );
  writeFileSync(ovPath, src);
}

{
  // ColorPalette.tsx: register testID ref
  const cpPath = join(stage, "src", "components", "ColorPalette.tsx");
  let src = readFileSync(cpPath, "utf8");
  src = mustReplace(
    "ColorPalette.tsx(import)",
    src,
    'import type { ViewRef } from "nsh";',
    'import type { ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "ColorPalette.tsx(View)",
    src,
    "    <View testID={tid} style={{",
    "    <View testID={tid} ref={(r: ViewRef) => registerGuideRef(tid, r)} style={{",
  );
  writeFileSync(cpPath, src);
}

{
  // ToolDialogs.tsx: ModalFrame
  const tdPath = join(stage, "src", "components", "ToolDialogs.tsx");
  let src = readFileSync(tdPath, "utf8");
  src = mustReplace(
    "ToolDialogs.tsx(import)",
    src,
    'import type { JSX } from "nsh";',
    'import type { JSX, ViewRef } from "nsh";\nimport { registerGuideRef } from "../../demo/guideRefs";',
  );
  src = mustReplace(
    "ToolDialogs.tsx(ModalFrame)",
    src,
    '      <View\n        onPressDown={() => clearActiveTooltip()}',
    '      <View\n        testID="modal-frame"\n        ref={(r: ViewRef) => registerGuideRef("modal-frame", r)}\n        onPressDown={() => clearActiveTooltip()}',
  );
  writeFileSync(tdPath, src);
}
if (missingAnchors.length > 0) {
  throw new Error(
    `[web-demo] ${missingAnchors.length} stage anchor(s) not found:\n  ${missingAnchors.join("\n  ")}`,
  );
}

// 3. Write clean web-target .stage/nsh.json (without desktop process capabilities or .exe lists).
const appJson = JSON.parse(readFileSync(join(appNsh, "nsh.json"), "utf8"));
const demoJson = {
  name: "OwlCommander",
  id: "com.owlcommander.webdemo",
  version: appJson.version ?? "0.1.19",
  build: appJson.build ?? 1,
  entry: "demo/Main.tsx",
  icon: "assets/owl-logo.png",
  web: { history: false },
};
writeFileSync(join(stage, "nsh.json"), JSON.stringify(demoJson, null, 2));
writeFileSync(
  join(stage, "tsconfig.json"),
  JSON.stringify({ extends: "./.nsh/tsconfig.json", include: ["**/*.ts", "**/*.tsx"] }, null, 2),
);
writeFileSync(
  join(stage, "demo", "tsconfig.json"),
  JSON.stringify({ extends: "../.nsh/tsconfig.json", include: ["../**/*.ts", "../**/*.tsx"] }, null, 2),
);
log("wrote .stage/nsh.json and tsconfig.json");

if (stageOnly) process.exit(0);

// 4. Verify types & package for web.
log("running nsh check...");
execFileSync(nsh, ["check", "App.tsx"], { cwd: stage, stdio: "inherit" });
execFileSync(nsh, ["check"], { cwd: stage, stdio: "inherit" });

rmSync(out, { recursive: true, force: true });
const nshRoot = resolve(dirname(nsh), "..", "..");
const prebuiltWasmDir = join(nshRoot, "target", "wasm32-unknown-unknown", "web");
const webAssetsDir = join(nshRoot, "crates", "nsh-platform-web", "web");
const runtimeEnv = { ...process.env };
if (
  !runtimeEnv.NSH_RUNTIME &&
  existsSync(join(prebuiltWasmDir, "nsh-browser.wasm")) &&
  existsSync(join(webAssetsDir, "nsh.js"))
) {
  const rtRoot = join(stage, ".nsh-runtime");
  const rtWeb = join(rtRoot, "web");
  mkdirSync(rtWeb, { recursive: true });
  cpSync(join(prebuiltWasmDir, "nsh-browser.wasm"), join(rtWeb, "nsh-browser.wasm"));
  if (existsSync(join(prebuiltWasmDir, "nsh-syntaxes.bin"))) {
    cpSync(join(prebuiltWasmDir, "nsh-syntaxes.bin"), join(rtWeb, "nsh-syntaxes.bin"));
  }
  cpSync(join(webAssetsDir, "nsh.js"), join(rtWeb, "nsh.js"));
  cpSync(join(webAssetsDir, "browser"), join(rtWeb, "browser"), { recursive: true });
  runtimeEnv.NSH_RUNTIME = rtRoot;
  log(`using prebuilt NSH web runtime from ${prebuiltWasmDir}`);
}
log("running nsh package demo/Main.tsx --target web...");
execFileSync(nsh, ["package", "demo/Main.tsx", "--target", "web", "--out", out], {
  cwd: stage,
  env: runtimeEnv,
  stdio: "inherit",
});

// 5. Post-process packaged HTML/CSS for instant pre-paint theme surface sync (zero flash in dark/light iframes).
const pkgDir = join(out, "OwlCommander");
const pkgFiles = readdirSync(pkgDir);
const pageCss = pkgFiles.find((f) => /^nsh-page\.[0-9a-f]+\.css$/.test(f));
if (pageCss) {
  const cssPath = join(pkgDir, pageCss);
  const css = readFileSync(cssPath, "utf8");
  const extraCss = [
    "",
    "/* Web-demo theme surface sync (zero white edge flash on dark hero). */",
    'html[data-demo-theme="dark"], html[data-demo-theme="dark"] body { background: #0f1014 !important; color: #f8fafc !important; color-scheme: dark; }',
    'html[data-demo-theme="light"], html[data-demo-theme="light"] body { background: #ffffff !important; color: #0d1117 !important; color-scheme: light; }',
    "html, body, #app { margin: 0; padding: 0; border: 0; width: 100%; height: 100%; overflow: hidden; }",
    "",
  ].join("\n");
  writeFileSync(cssPath, css + extraCss);
}

const themeScriptName = "demo-theme.js";
const themeScript = [
  "// Synchronous pre-paint theme surface detector (reads #theme=... and handles postMessage).",
  "(function () {",
  "  function applyTheme(t) {",
  '    if (!t || typeof t !== "string") return;',
  '    var mode = t.indexOf("dark") >= 0 ? "dark" : t.indexOf("light") >= 0 ? "light" : null;',
  '    if (mode) document.documentElement.setAttribute("data-demo-theme", mode);',
  "  }",
  "  try {",
  '    var h = (location.hash || "").replace(/^#/, "");',
  "    var p = new URLSearchParams(h);",
  '    applyTheme(p.get("theme"));',
  "  } catch (e) {}",
  '  window.addEventListener("message", function (ev) {',
  "    var d = ev && ev.data;",
  '    if (!d || typeof d !== "object") return;',
  '    if (d.type === "owl-demo-theme" || d.type === "owl-demo-set") applyTheme(d.theme);',
  "  });",
  "})();",
  "",
].join("\n");
writeFileSync(join(pkgDir, themeScriptName), themeScript);

const indexPath = join(pkgDir, "index.html");
const indexHtml = readFileSync(indexPath, "utf8");
if (!indexHtml.includes(themeScriptName)) {
  const patched = indexHtml.replace(
    /<link rel="stylesheet" href="nsh-page\.[^"]+">/,
    (match) => `<script src="${themeScriptName}"></script>\n${match}`,
  );
  writeFileSync(indexPath, patched);
}

// 6. Copy built package cleanly into Homepage/demo/
rmSync(homepageDemo, { recursive: true, force: true });
cpSync(pkgDir, homepageDemo, { recursive: true });

function dirStats(dir) {
  let bytes = 0;
  let files = 0;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      const sub = dirStats(p);
      bytes += sub.bytes;
      files += sub.files;
    } else {
      bytes += st.size;
      files += 1;
    }
  }
  return { bytes, files };
}
const stats = dirStats(homepageDemo);
log(`packaged into ${pkgDir} and synced to ${homepageDemo} (${stats.files} files, ${(stats.bytes / 1048576).toFixed(2)} MiB)`);
