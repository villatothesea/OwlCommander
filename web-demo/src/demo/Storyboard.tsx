import { batch, cleanup, computed, setColorScheme, signal, Text, UrlScheme, View } from "nsh";
import { parseLangCode } from "../src/lang";
import {
  clickOwl,
  flyOwlTo,
  setOwlCompanionEnabled,
} from "../src/owlCompanionState";
import {
  defaultDiskScanRoot,
  processList,
  selectTaskProcess,
  startDiskScan,
} from "../src/sysmonState";
import {
  activeDialog,
  activePaneId,
  addPaneRelative,
  addWorkspaceTab,
  bottomDockTab,
  collapsedDockSections,
  colorMode,
  commandPaletteOpen,
  drives,
  duplicateWorkspaceTab,
  followSystemColor,
  globalSearchMode,
  keymapHelpOpen,
  moveWorkspaceTab,
  navigatePane,
  openSearchPopup,
  paneMode,
  previewTab,
  setCornerRadius,
  setPaneViewMode,
  quickLookOpen,
  roundedCorners,
  searchPopupOpen,
  selectEntry,
  selectWorkspaceTab,
  setActivePaletteId,
  setAppLanguage,
  setCustomAccent,
  setSurfaceTone,
  settingsOpen,
  settingsPage,
  setWorkspaceTabAccent,
  showBottomDock,
  showHidden,
  showPreview,
  showSidebar,
  themeFamilyId,
  togglePinWorkspaceTab,
  tokens,
  trashSelected,
  undoEdit,
  updatePane,
} from "../src/state";
import { FAMILIES, FONT_MONO, FONT_SANS } from "../src/theme";
import { measureGuideRect, type MeasuredRect } from "./guideRefs";
import { resetWebDemoWorkspace } from "./mockFixtures";

type HudMode = "compact" | "minimal" | "none";

interface SceneStep {
  caption: string;
  waitMs: number;
  run: () => void;
}

interface SceneDef {
  id: string;
  num: number;
  title: string;
  setup: () => void;
  steps: SceneStep[];
}

const activeSceneIndex = signal<number>(0);
const activeStepIndex = signal<number>(0);
const playing = signal<boolean>(true);
const guideShown = signal<boolean>(true);
const hudMode = signal<HudMode>("compact");
const lockScene = signal<boolean>(true);

let runEpoch = 0;
let stepTimer: ReturnType<typeof setTimeout> | null = null;

function readRawHash(): string {
  let hash = "";
  try {
    hash = new URL(UrlScheme.url() ?? "", "http://x/").hash.slice(1);
  } catch {
    // ignore
  }
  if (!hash) {
    try {
      const h = (globalThis as { location?: { hash?: string } }).location?.hash;
      if (h) hash = String(h).replace(/^#/, "");
    } catch {
      // ignore
    }
  }
  if (!hash) {
    try {
      const ph = (globalThis as { parent?: { location?: { hash?: string } } }).parent?.location?.hash;
      if (ph) hash = String(ph).replace(/^#/, "");
    } catch {
      // cross-origin parent
    }
  }
  return hash;
}

function syncOuterDomTheme(mode: "dark" | "light") {
  try {
    const d = (globalThis as { document?: { documentElement?: { setAttribute: (k: string, v: string) => void } } }).document;
    d?.documentElement?.setAttribute("data-demo-theme", mode);
  } catch {
    // ignore
  }
}

export function applyThemeSpec(raw?: string | null) {
  if (!raw) return;
  const spec = raw.trim().toLowerCase();
  if (!spec) return;

  if (spec === "light" || spec === "dark") {
    followSystemColor.set(false);
    colorMode.set(spec);
    syncOuterDomTheme(spec);
    try {
      setColorScheme(spec);
    } catch {}
    return;
  }

  if (spec.includes(":")) {
    const [famRaw, modeRaw] = spec.split(":");
    const fam = FAMILIES.find((f) => f.id === famRaw);
    const mode = modeRaw === "dark" ? "dark" : modeRaw === "light" ? "light" : null;
    batch(() => {
      if (fam) themeFamilyId.set(fam.id);
      if (mode) {
        followSystemColor.set(false);
        colorMode.set(mode);
      }
    });
    if (mode) {
      syncOuterDomTheme(mode);
      try {
        setColorScheme(mode);
      } catch {}
    }
    return;
  }

  const fam = FAMILIES.find((f) => f.id === spec);
  if (fam) {
    themeFamilyId.set(fam.id);
  }
}

const hostIdSignal = signal<string>("");

export function applyInitialOptionsFromHash() {
  const params = new URLSearchParams(readRawHash());
  const h = params.get("host");
  if (h) hostIdSignal.set(h);
  const theme = params.get("theme");
  if (theme) {
    applyThemeSpec(theme);
  } else {
    syncOuterDomTheme(colorMode());
  }
  const langParam = params.get("lang");
  if (langParam) {
    setAppLanguage(parseLangCode(langParam));
  }
  const hudParam = params.get("hud");
  if (hudParam === "none" || hudParam === "minimal" || hudParam === "compact") {
    hudMode.set(hudParam);
  }
  if (params.has("explore")) {
    guideShown.set(false);
    playing.set(false);
  }
  const autoParam = params.get("autoplay");
  if (autoParam === "0") {
    playing.set(false);
  } else if (autoParam === "1") {
    playing.set(true);
  }
  if (params.get("lock") === "0") {
    lockScene.set(false);
  }
  const sceneParam = params.get("scene");
  if (sceneParam) {
    activeSceneIndex.set(resolveSceneIndex(sceneParam));
  }
}

function closeOverlaysAndResetWorkspace() {
  batch(() => {
    settingsOpen.set(false);
    searchPopupOpen.set(false);
    quickLookOpen.set(false);
    commandPaletteOpen.set(false);
    keymapHelpOpen.set(false);
    activeDialog.set(null);
    showBottomDock.set(false);
    showSidebar.set(true);
    showPreview.set(true);
    previewTab.set("preview");
    collapsedDockSections.set({});
    bottomDockTab.set("tasks");
    globalSearchMode.set("name");
  });
  // Panes back to Files (a chapter may have switched one to Task Manager / Disk Scanner).
  setPaneViewMode("pane-1", "files");
  setPaneViewMode("pane-2", "files");
  resetWebDemoWorkspace();
}

/** A mock process with children, so the Inspector has a tree to show. */
function demoProcessPid(): number | null {
  const list = processList();
  const parents = new Set(list.map((p) => p.ppid));
  const withKids = list.find((p) => parents.has(p.pid) && /^code\.exe$/i.test(p.name));
  return (withKids ?? list.find((p) => parents.has(p.pid)) ?? list[0])?.pid ?? null;
}

/** Opens the Disk Scanner in `paneId` and scans `root` (mock data in the browser). */
function demoDiskScan(paneId: string, root?: string) {
  setPaneViewMode(paneId, "diskscan");
  activePaneId.set(paneId);
  startDiskScan(paneId, root ?? defaultDiskScanRoot(paneId)).catch(() => {});
}

const SCENES: SceneDef[] = [
  {
    id: "panes",
    num: 1,
    title: "Tabs & panes",
    setup: () => {
      closeOverlaysAndResetWorkspace();
      selectWorkspaceTab("ws-1");
    },
    steps: [
      {
        caption: "Dual-pane workspace open: C:\\Users\\demo\\Projects & D:\\Courses.",
        waitMs: 1800,
        run: () => {
          selectWorkspaceTab("ws-1");
          activePaneId.set("pane-2");
          selectEntry("pane-2", "Attention.md");
        },
      },
      {
        caption: "Split another pane below — up to 6 panes per tab with independent paths.",
        waitMs: 2200,
        run: () => {
          addPaneRelative("down", "D:\\Projects\\OwlCommander", "pane-2");
        },
      },
      {
        caption: "Switch to the OwlCommander tab — each tab preserves its own pane grid.",
        waitMs: 2200,
        run: () => {
          selectWorkspaceTab("ws-2");
        },
      },
    ],
  },
  {
    id: "sidebar",
    num: 2,
    title: "Quick Access",
    setup: () => {
      closeOverlaysAndResetWorkspace();
    },
    steps: [
      {
        caption: "Quick Access: pinned folders, places, drives and servers in one sidebar.",
        waitMs: 2000,
        run: () => {
          navigatePane("pane-1", "C:\\Users\\demo\\Projects");
          selectEntry("pane-1", "AttentionLab");
        },
      },
      {
        caption: "Every drive shows its icon, a usage bar and free / total space.",
        waitMs: 2200,
        run: () => {
          collapsedDockSections.set({ pinned: true, locations: true });
        },
      },
      {
        caption: "Collapse any section, or all of them, and Quick Access remembers it.",
        waitMs: 2000,
        run: () => {
          collapsedDockSections.set({ pinned: true, locations: true, drives: true, remote: true });
        },
      },
      {
        caption: "Expand again. Click a drive to open it in the active pane.",
        waitMs: 2000,
        run: () => {
          collapsedDockSections.set({});
          navigatePane("pane-1", "D:\\");
        },
      },
    ],
  },
  {
    id: "search",
    num: 3,
    title: "Instant search",
    setup: () => {
      closeOverlaysAndResetWorkspace();
    },
    steps: [
      {
        caption: "Ctrl+F: instant file names across every NTFS drive, read from the $MFT.",
        waitMs: 2400,
        run: () => {
          openSearchPopup();
        },
      },
      {
        caption: "Switch to content search: matching lines from text, Office and PDF files.",
        waitMs: 2200,
        run: () => {
          searchPopupOpen.set(false);
          globalSearchMode.set("content");
          bottomDockTab.set("search");
          showBottomDock.set(true);
        },
      },
      {
        caption: "Jump to D:\\Courses\\Attention.md directly from results.",
        waitMs: 2000,
        run: () => {
          showBottomDock.set(false);
          navigatePane("pane-2", "D:\\Courses");
          activePaneId.set("pane-2");
          selectEntry("pane-2", "Attention.md");
        },
      },
    ],
  },
  {
    id: "system",
    num: 4,
    title: "System tools in a pane",
    setup: () => {
      closeOverlaysAndResetWorkspace();
      selectWorkspaceTab("ws-1");
    },
    steps: [
      {
        caption: "Switch a pane to Task Manager: processes as a tree with live CPU and memory.",
        waitMs: 2400,
        run: () => {
          setPaneViewMode("pane-1", "tasks");
          activePaneId.set("pane-1");
        },
      },
      {
        caption: "Select a process. The Inspector shows its children, tree totals and details.",
        waitMs: 2400,
        run: () => {
          selectTaskProcess("pane-1", demoProcessPid());
        },
      },
      {
        caption: "Switch the other pane to Disk Scanner: a treemap of where the space went.",
        waitMs: 2600,
        run: () => {
          demoDiskScan("pane-2");
        },
      },
      {
        caption: "Pick a drive from the menu (icon, usage bar, free space) to scan it whole.",
        waitMs: 2600,
        run: () => {
          const d = drives()[1] ?? drives()[0];
          demoDiskScan("pane-2", d?.path);
        },
      },
      {
        caption: "The status bar keeps live CPU, memory, disk and network readings in view.",
        waitMs: 2200,
        run: () => {
          activePaneId.set("pane-1");
        },
      },
    ],
  },
  {
    id: "power",
    num: 5,
    title: "Power tools in the box",
    setup: () => {
      closeOverlaysAndResetWorkspace();
      navigatePane("pane-1", "C:\\Users\\demo\\Projects");
      activePaneId.set("pane-1");
      selectEntry("pane-1", "dispatcher.rs");
    },
    steps: [
      {
        caption: "Open Bulk Rename — live pattern preview with find, replace & counters.",
        waitMs: 2500,
        run: () => {
          activeDialog.set({ kind: "bulkRename" });
        },
      },
      {
        caption: "Verify SHA-256 / BLAKE3 Checksums right inside the built-in tool dialog.",
        waitMs: 2400,
        run: () => {
          activeDialog.set({ kind: "checksums", mode: "create" });
        },
      },
      {
        caption: "Close dialog and inspect live background tasks in the Bottom Dock.",
        waitMs: 2000,
        run: () => {
          activeDialog.set(null);
          bottomDockTab.set("tasks");
          showBottomDock.set(true);
        },
      },
    ],
  },
  {
    id: "remote",
    num: 6,
    title: "Servers, archives & peers",
    setup: () => {
      closeOverlaysAndResetWorkspace();
    },
    steps: [
      {
        caption: "Open prod-web SFTP tab — remote servers browse just like local drives.",
        waitMs: 2200,
        run: () => {
          selectWorkspaceTab("ws-3");
          activePaneId.set("pane-1");
          selectEntry("pane-1", "latest.json");
        },
      },
      {
        caption: "Click into owl-v0.1.0.zip on the right pane — browse & preview without extracting.",
        waitMs: 2400,
        run: () => {
          activePaneId.set("pane-2");
          selectEntry("pane-2", "README.txt");
        },
      },
      {
        caption: "Peer Transfer: share a folder with another OwlCommander through tailcat.",
        waitMs: 2600,
        run: () => {
          activeDialog.set({ kind: "remoteSftp", tab: "peer" });
        },
      },
    ],
  },
  {
    id: "preview",
    num: 7,
    title: "See it before you open it",
    setup: () => {
      closeOverlaysAndResetWorkspace();
      navigatePane("pane-2", "D:\\Courses");
      activePaneId.set("pane-2");
    },
    steps: [
      {
        caption: "Select D:\\Courses\\Attention.md — rendered Markdown preview with code blocks.",
        waitMs: 2200,
        run: () => {
          selectEntry("pane-2", "Attention.md");
        },
      },
      {
        caption: "Select workspace-preview.png — crisp image & metadata inspection.",
        waitMs: 2000,
        run: () => {
          activePaneId.set("pane-1");
          selectEntry("pane-1", "workspace-preview.png");
        },
      },
      {
        caption: "Press Space for Quick Look — full-size modal preview across files.",
        waitMs: 2400,
        run: () => {
          activePaneId.set("pane-2");
          selectEntry("pane-2", "Attention.md");
          quickLookOpen.set(true);
        },
      },
    ],
  },
  {
    id: "safe",
    num: 8,
    title: "Fearless file operations",
    setup: () => {
      closeOverlaysAndResetWorkspace();
      navigatePane("pane-1", "C:\\Users\\demo\\Projects");
      activePaneId.set("pane-1");
      selectEntry("pane-1", "README.md");
    },
    steps: [
      {
        caption: "Move README.md to Recycle Bin — non-destructive delete with full undo.",
        waitMs: 2000,
        run: () => {
          trashSelected(false, true);
        },
      },
      {
        caption: "Press Ctrl+Z (Undo) — README.md is restored cleanly in place.",
        waitMs: 2000,
        run: () => {
          undoEdit();
        },
      },
      {
        caption: "Browse System Recycle Bin directly inside OwlCommander.",
        waitMs: 2200,
        run: () => {
          navigatePane("pane-1", "trash://");
        },
      },
    ],
  },
  {
    id: "themes",
    num: 9,
    title: "Make it yours",
    setup: () => {
      closeOverlaysAndResetWorkspace();
    },
    steps: [
      {
        caption: "Open Settings → Appearance — 18 themes in Light & Dark, 4 surface tones & 7 accent palettes.",
        waitMs: 2000,
        run: () => {
          settingsPage.set("appearance");
          settingsOpen.set(true);
          applyThemeSpec("nsh:dark");
          setActivePaletteId("executive");
        },
      },
      {
        caption: "Switch live to Frosted Quartz & Rounded corners — zero restart needed.",
        waitMs: 2000,
        run: () => {
          applyThemeSpec("quartz:light");
          roundedCorners.set(true);
          setCustomAccent("#0097A7");
        },
      },
      {
        caption: "Rounded mode: the − N px + stepper sets the corner radius everywhere, live.",
        waitMs: 2200,
        run: () => {
          setCornerRadius(9);
        },
      },
      {
        caption: "Reset accent & corners, switch to Studio Paper & click the Owl Companion.",
        waitMs: 2200,
        run: () => {
          settingsOpen.set(false);
          setCustomAccent(null);
          applyThemeSpec("studio:dark");
          roundedCorners.set(false);
          setCornerRadius(5);
          clickOwl();
        },
      },
    ],
  },
];

function resolveSceneIndex(raw: string | number | undefined | null): number {
  if (raw === undefined || raw === null) return 0;
  const s = String(raw).trim().toLowerCase();
  if (!s) return 0;
  const byId = SCENES.findIndex((sc) => sc.id === s || `ch-${sc.num}` === s || `ch-0${sc.num}` === s);
  if (byId >= 0) return byId;
  const num = Number(s);
  if (Number.isFinite(num) && num >= 1) {
    return Math.max(0, Math.min(SCENES.length - 1, Math.floor(num) - 1));
  }
  return 0;
}

function clearTimers() {
  if (stepTimer !== null) {
    clearTimeout(stepTimer);
    stepTimer = null;
  }
}

function scheduleNextStep(epoch: number) {
  clearTimers();
  if (!playing() || !guideShown()) return;
  const sc = SCENES[activeSceneIndex()] ?? SCENES[0];
  const st = sc.steps[activeStepIndex()];
  const delay = st?.waitMs ?? 2000;
  stepTimer = setTimeout(() => {
    if (epoch !== runEpoch || !playing() || !guideShown()) return;
    const nextStep = activeStepIndex() + 1;
    if (nextStep < sc.steps.length) {
      runSceneAt(activeSceneIndex(), nextStep, false);
    } else if (!lockScene()) {
      const nextScene = (activeSceneIndex() + 1) % SCENES.length;
      runSceneAt(nextScene, 0, true);
    } else {
      runSceneAt(activeSceneIndex(), 0, true);
    }
  }, delay);
}

function runSceneAt(sceneIdx: number, stepIdx: number, runSetup: boolean) {
  runEpoch++;
  const epoch = runEpoch;
  clearTimers();
  const clampedScene = Math.max(0, Math.min(SCENES.length - 1, sceneIdx));
  const sc = SCENES[clampedScene];
  const clampedStep = Math.max(0, Math.min(sc.steps.length - 1, stepIdx));

  batch(() => {
    activeSceneIndex.set(clampedScene);
    activeStepIndex.set(clampedStep);
  });

  if (runSetup || clampedStep === 0) {
    try {
      sc.setup();
    } catch {}
  }
  try {
    sc.steps[clampedStep]?.run();
  } catch {}

  if (playing() && guideShown()) {
    scheduleNextStep(epoch);
  }
}

function jumpStep(delta: number) {
  const sc = SCENES[activeSceneIndex()] ?? SCENES[0];
  const next = (activeStepIndex() + delta + sc.steps.length) % sc.steps.length;
  playing.set(false);
  if (next === 0) {
    runSceneAt(activeSceneIndex(), 0, true);
  } else {
    // Replay from 0..next cleanly so state matches step
    try {
      sc.setup();
      for (let i = 0; i <= next; i++) sc.steps[i]?.run();
    } catch {}
    runEpoch++;
    clearTimers();
    activeStepIndex.set(next);
  }
}

let lastGuideStepId = "welcome";
let choreoEpoch = 0;
let guideChoreoTimers: ReturnType<typeof setTimeout>[] = [];

function clearGuideChoreo() {
  choreoEpoch++;
  for (const t of guideChoreoTimers) clearTimeout(t);
  guideChoreoTimers = [];
}

function scheduleGuideChoreo(ms: number, fn: () => void, epoch = choreoEpoch) {
  guideChoreoTimers.push(
    setTimeout(() => {
      if (epoch !== choreoEpoch) return;
      try {
        fn();
      } catch {}
    }, ms),
  );
}

function postToHost(payload: unknown) {
  try {
    const p = (globalThis as { parent?: { postMessage?: Function; parent?: { postMessage?: Function } } }).parent;
    p?.parent?.postMessage?.(payload, "*");
    if (p && p !== p.parent) p.postMessage?.(payload, "*");
  } catch {}
}

type GuideEmitOpts = {
  stepId?: string;
  beat?: number;
  ringRefs?: string | string[];
  ptrRefs?: string | string[];
  overview?: boolean;
  noRing?: boolean;
  tapNow?: boolean;
  drag?: boolean;
  tap?: boolean;
  ptrOffset?: { x: number; y: number };
};

let lastRingRefs: string | string[] = [];
let lastPtrRefs: string | string[] = [];

async function emitGuideFrame(opts: GuideEmitOpts = {}, epoch = choreoEpoch) {
  const stepId = opts.stepId || lastGuideStepId;
  const ringIds = opts.ringRefs ?? lastRingRefs;
  const ptrIds = opts.ptrRefs ?? lastPtrRefs;
  if (opts.ringRefs) lastRingRefs = opts.ringRefs;
  if (opts.ptrRefs) lastPtrRefs = opts.ptrRefs;

  if (opts.overview) {
    if (epoch !== choreoEpoch) return;
    postToHost({
      type: "owl-demo-target",
      hostId: hostIdSignal() || undefined,
      stepId,
      beat: opts.beat ?? 0,
      overview: true,
      noRing: true,
    });
    return;
  }

  const [ringRect, ptrRect] = await Promise.all([
    measureGuideRect(ringIds),
    measureGuideRect(ptrIds),
  ]);
  if (epoch !== choreoEpoch) return;

  const r: MeasuredRect | null = ringRect ?? ptrRect;
  const pr: MeasuredRect | null = ptrRect ?? ringRect;
  const pointer = pr
    ? {
        x: Math.round(pr.x + Math.min(pr.w * 0.52, Math.max(12, pr.w * 0.5)) + (opts.ptrOffset?.x ?? 0)),
        y: Math.round(pr.y + Math.min(pr.h * 0.58, Math.max(12, pr.h * 0.5)) + (opts.ptrOffset?.y ?? 0)),
      }
    : undefined;

  postToHost({
    type: "owl-demo-target",
    hostId: hostIdSignal() || undefined,
    stepId,
    beat: opts.beat ?? 0,
    rect: r ? { x: r.x, y: r.y, w: r.w, h: r.h, id: r.id } : undefined,
    pointer,
    tap: opts.tap ?? Boolean(opts.tapNow),
    tapNow: Boolean(opts.tapNow),
    drag: Boolean(opts.drag),
    overview: Boolean(opts.overview),
    noRing: Boolean(opts.noRing),
  });
}

function measureAndReportGuideTarget(stepId: string) {
  void emitGuideFrame({ stepId }, choreoEpoch);
}

function applyGuideStep(stepId: string, _replay = false) {
  runEpoch++;
  clearTimers();
  clearGuideChoreo();
  const epoch = choreoEpoch;
  playing.set(false);
  guideShown.set(false);
  closeOverlaysAndResetWorkspace();

  const id = (stepId || "welcome").trim().toLowerCase();
  lastGuideStepId = id;
  lastRingRefs = [];
  lastPtrRefs = [];

  const at = (
    ms: number,
    opts: Omit<GuideEmitOpts, "stepId">,
    action?: () => void,
  ) => {
    scheduleGuideChoreo(
      ms,
      () => {
        if (action) {
          try {
            action();
          } catch {}
        }
        // Delay measurement slightly when a state action alters layout
        if (action) {
          scheduleGuideChoreo(55, () => { void emitGuideFrame({ ...opts, stepId: id }, epoch); }, epoch);
        } else {
          void emitGuideFrame({ ...opts, stepId: id }, epoch);
        }
      },
      epoch,
    );
  };

  // 1. Overview (Start)
  if (!id || id === "welcome" || id === "start" || id.startsWith("start-")) {
    selectWorkspaceTab("ws-1");
    activePaneId.set("pane-2");
    selectEntry("pane-2", "Attention.md");
    at(70, { beat: 0, overview: true, noRing: true });
    return;
  }

  if (id === "titlebar") {
    selectWorkspaceTab("ws-1");
    at(80, { beat: 0, ringRefs: "titlebar-bar", ptrRefs: "workspace-tab-ws-2" });
    at(640, { beat: 1, ringRefs: "titlebar-bar", ptrRefs: "workspace-tab-ws-2", tapNow: true }, () =>
      selectWorkspaceTab("ws-2"),
    );
    at(1320, { beat: 2, ringRefs: "titlebar-bar", ptrRefs: "workspace-tab-ws-1" });
    at(1860, { beat: 3, ringRefs: "titlebar-bar", ptrRefs: "workspace-tab-ws-1", tapNow: true }, () =>
      selectWorkspaceTab("ws-1"),
    );
    at(2460, { beat: 4, ringRefs: "titlebar-bar", ptrRefs: "titlebar-mode-btn" });
    at(3060, { beat: 5, ringRefs: "titlebar-bar", ptrRefs: "titlebar-settings-btn" });
    return;
  }

  if (id === "toolbar") {
    selectWorkspaceTab("ws-1");
    activePaneId.set("pane-2");
    selectEntry("pane-2", "Attention.md");
    at(80, { beat: 0, ringRefs: "toolbar-bar", ptrRefs: "tb-back" });
    at(680, { beat: 1, ringRefs: "toolbar-bar", ptrRefs: "tb-vgrid", tapNow: true }, () =>
      updatePane("pane-2", (p) => ({ ...p, viewMode: "grid" })),
    );
    at(1420, { beat: 2, ringRefs: "toolbar-bar", ptrRefs: "tb-vdetails", tapNow: true }, () =>
      updatePane("pane-2", (p) => ({ ...p, viewMode: "details" })),
    );
    at(2060, { beat: 3, ringRefs: "toolbar-bar", ptrRefs: "tb-layout" });
    at(2660, { beat: 4, ringRefs: "toolbar-bar", ptrRefs: "tb-search" });
    return;
  }

  if (id === "side" || id === "left" || id === "left-what") {
    selectWorkspaceTab("ws-1");
    // Quick Access (v0.2.01): one sidebar; its sections fold and unfold.
    at(80, { beat: 0, ringRefs: "left-dock-container", ptrRefs: "left-dock-header" });
    at(660, { beat: 1, ringRefs: "left-dock-container", ptrRefs: "leftdock-block-pinned", tapNow: true }, () =>
      collapsedDockSections.set({ pinned: true, locations: true }),
    );
    at(1340, { beat: 2, ringRefs: "left-dock-container", ptrRefs: "leftdock-block-drives" });
    at(1920, { beat: 3, ringRefs: "left-dock-container", ptrRefs: "left-dock-header", tapNow: true }, () =>
      collapsedDockSections.set({}),
    );
    return;
  }

  if (id === "panes" || id === "panes-what") {
    selectWorkspaceTab("ws-1");
    activePaneId.set("pane-2");
    at(80, { beat: 0, ringRefs: "center-panes-container", ptrRefs: "file-pane-pathbar-pane-1" });
    at(680, { beat: 1, ringRefs: "center-panes-container", ptrRefs: "file-pane-pathbar-pane-1", tapNow: true }, () => {
      activePaneId.set("pane-1");
      selectEntry("pane-1", "dispatcher.rs");
    });
    at(1420, { beat: 2, ringRefs: "center-panes-container", ptrRefs: "file-pane-pathbar-pane-2" });
    at(1980, { beat: 3, ringRefs: "center-panes-container", ptrRefs: "file-pane-pathbar-pane-2", tapNow: true }, () => {
      activePaneId.set("pane-2");
      selectEntry("pane-2", "Attention.md");
    });
    return;
  }

  if (id === "status") {
    selectWorkspaceTab("ws-1");
    at(80, { beat: 0, ringRefs: "statusbar-bar", ptrRefs: "statusbar-tasks-btn" });
    at(680, { beat: 1, ringRefs: "statusbar-bar", ptrRefs: "statusbar-tasks-btn", tapNow: true }, () => {
      bottomDockTab.set("tasks");
      showBottomDock.set(true);
    });
    at(1450, { beat: 2, ringRefs: "statusbar-bar", ptrRefs: "statusbar-preview-btn" });
    at(2100, { beat: 3, ringRefs: "statusbar-bar", ptrRefs: "statusbar-bottom-btn", tapNow: true }, () =>
      showBottomDock.set(false),
    );
    return;
  }

  if (id === "owlbtn") {
    at(80, { beat: 0, ringRefs: "titlebar-owl-btn", ptrRefs: "titlebar-owl-btn" });
    at(720, { beat: 1, ringRefs: "titlebar-owl-btn", ptrRefs: "titlebar-owl-btn", tapNow: true }, () => {
      settingsPage.set("about");
      settingsOpen.set(true);
    });
    at(1800, { beat: 2, ringRefs: "titlebar-owl-btn", ptrRefs: "titlebar-owl-btn" }, () => {
      settingsOpen.set(false);
    });
    return;
  }

  if (id === "themebtn") {
    const startMode = colorMode();
    const toggledMode = startMode === "dark" ? "light" : "dark";
    at(80, { beat: 0, ringRefs: "titlebar-mode-btn", ptrRefs: "titlebar-mode-btn" });
    at(680, { beat: 1, ringRefs: "titlebar-mode-btn", ptrRefs: "titlebar-mode-btn", tapNow: true }, () =>
      applyThemeSpec(toggledMode),
    );
    at(1620, { beat: 2, ringRefs: "titlebar-mode-btn", ptrRefs: "titlebar-mode-btn", tapNow: true }, () =>
      applyThemeSpec(startMode),
    );
    at(2380, { beat: 3, ringRefs: "titlebar-mode-btn", ptrRefs: "titlebar-mode-btn", tapNow: true }, () =>
      applyThemeSpec(toggledMode),
    );
    return;
  }

  // 2. Owl companion chapter
  if (id.startsWith("owl")) {
    setOwlCompanionEnabled(true);
    at(100, { beat: 0, ringRefs: ["owl-companion-sprite", "statusbar-owl-perch"], ptrRefs: ["owl-companion-sprite", "statusbar-owl-perch"] });
    at(740, { beat: 1, ringRefs: ["owl-companion-sprite", "statusbar-owl-perch"], ptrRefs: ["owl-companion-sprite", "statusbar-owl-perch"], tapNow: true }, () =>
      clickOwl(),
    );
    at(1540, { beat: 2, ringRefs: "titlebar-owl-perch", ptrRefs: "titlebar-owl-perch", tapNow: true }, () =>
      flyOwlTo("titlebar"),
    );
    return;
  }

  // 3. Workspace Tabs chapter
  if (id === "tabs" || id.startsWith("tabs-")) {
    selectWorkspaceTab("ws-1");
    if (id === "tabs-new") {
      at(80, { beat: 0, ringRefs: "titlebar-new-tab-btn", ptrRefs: "titlebar-new-tab-btn" });
      at(660, { beat: 1, ringRefs: "titlebar-new-tab-btn", ptrRefs: "titlebar-new-tab-btn", tapNow: true }, () =>
        addWorkspaceTab("D:\\Courses"),
      );
      at(1440, { beat: 2, ringRefs: ["workspace-tab-ws-3", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-3", "workspace-tabs-track"] });
    } else if (id === "tabs-drag") {
      at(80, { beat: 0, ringRefs: "workspace-tabs-track", ptrRefs: ["workspace-tab-ws-3", "workspace-tabs-track"] });
      at(680, { beat: 1, ringRefs: "workspace-tabs-track", ptrRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], drag: true, tapNow: true }, () =>
        moveWorkspaceTab("ws-3", 1),
      );
      at(1380, { beat: 2, ringRefs: ["workspace-tab-ws-3", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-3", "workspace-tabs-track"] });
    } else if (id === "tabs-pin" || id === "tabs-pinned") {
      at(80, { beat: 0, ringRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-1", "workspace-tabs-track"] });
      at(680, { beat: 1, ringRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], tapNow: true }, () =>
        togglePinWorkspaceTab("ws-1"),
      );
    } else if (id === "tabs-tint") {
      at(80, { beat: 0, ringRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-2", "workspace-tabs-track"] });
      at(680, { beat: 1, ringRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], tapNow: true }, () => {
        selectWorkspaceTab("ws-2");
        setWorkspaceTabAccent("ws-2", "#2563eb");
      });
    } else if (id === "tabs-dup") {
      at(80, { beat: 0, ringRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-1", "workspace-tabs-track"] });
      at(680, { beat: 1, ringRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], tapNow: true }, () =>
        duplicateWorkspaceTab("ws-1"),
      );
    } else if (id === "tabs-close") {
      addWorkspaceTab("D:\\Courses");
      at(80, { beat: 0, ringRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-2", "workspace-tabs-track"] });
      at(680, { beat: 1, ringRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], tapNow: true }, () =>
        selectWorkspaceTab("ws-2"),
      );
    } else {
      at(80, { beat: 0, ringRefs: "workspace-tabs-track", ptrRefs: ["workspace-tab-ws-2", "workspace-tabs-track"] });
      at(660, { beat: 1, ringRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-2", "workspace-tabs-track"], tapNow: true }, () =>
        selectWorkspaceTab("ws-2"),
      );
      at(1420, { beat: 2, ringRefs: ["workspace-tab-ws-3", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-3", "workspace-tabs-track"], tapNow: true }, () =>
        selectWorkspaceTab("ws-3"),
      );
      at(2140, { beat: 3, ringRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], ptrRefs: ["workspace-tab-ws-1", "workspace-tabs-track"], tapNow: true }, () =>
        selectWorkspaceTab("ws-1"),
      );
    }
    return;
  }

  // 4. Panes chapter
  if (id.startsWith("panes-")) {
    selectWorkspaceTab("ws-1");
    if (id === "panes-active") {
      activePaneId.set("pane-1");
      at(80, { beat: 0, ringRefs: ["file-pane-pathbar-pane-2", "file-pane-pane-2"], ptrRefs: ["file-pane-pathbar-pane-2", "file-pane-pane-2"] });
      at(680, { beat: 1, ringRefs: ["file-pane-pane-2", "center-panes-container"], ptrRefs: ["file-pane-pathbar-pane-2", "file-pane-pane-2"], tapNow: true }, () => {
        activePaneId.set("pane-2");
        selectEntry("pane-2", "Attention.md");
      });
    } else if (id === "panes-crumb" || id === "panes-pathbar" || id === "panes-sib" || id === "panes-type" || id === "panes-filter") {
      activePaneId.set("pane-2");
      at(80, { beat: 0, ringRefs: "file-pane-pathbar-pane-2", ptrRefs: "file-pane-pathbar-pane-2", ptrOffset: { x: -40, y: 0 } });
      at(700, { beat: 1, ringRefs: "file-pane-pathbar-pane-2", ptrRefs: "file-pane-pathbar-pane-2", tapNow: true }, () => {
        if (id === "panes-crumb") navigatePane("pane-2", "D:\\Projects\\OwlCommander");
      });
    } else if (id === "panes-add" || id === "panes-eq" || id === "panes-layout" || id === "panes-close") {
      at(80, { beat: 0, ringRefs: "tb-layout", ptrRefs: "tb-layout" });
      at(680, { beat: 1, ringRefs: "center-panes-container", ptrRefs: "tb-addpane", tapNow: true }, () =>
        addPaneRelative("down", "D:\\Projects\\OwlCommander", "pane-2"),
      );
      if (id === "panes-eq") {
        at(1460, { beat: 2, ringRefs: "center-panes-container", ptrRefs: "tb-layout", tapNow: true });
      }
    } else if (id === "panes-views" || id === "panes-tree") {
      const refId = id === "panes-tree" ? "tb-vtree" : "tb-vgrid";
      const nextView = id === "panes-tree" ? "tree" : "grid";
      at(80, { beat: 0, ringRefs: refId, ptrRefs: refId });
      at(680, { beat: 1, ringRefs: "center-panes-container", ptrRefs: refId, tapNow: true }, () =>
        updatePane("pane-2", (p) => ({ ...p, viewMode: nextView })),
      );
      at(1540, { beat: 2, ringRefs: "center-panes-container", ptrRefs: "tb-vdetails", tapNow: true }, () =>
        updatePane("pane-2", (p) => ({ ...p, viewMode: "details" })),
      );
    } else {
      at(80, { beat: 0, ringRefs: ["file-pane-pane-1", "center-panes-container"], ptrRefs: ["file-pane-pathbar-pane-1", "center-panes-container"] });
      at(680, { beat: 1, ringRefs: ["file-pane-pane-2", "center-panes-container"], ptrRefs: ["file-pane-pathbar-pane-2", "center-panes-container"], tapNow: true }, () =>
        activePaneId.set("pane-2"),
      );
    }
    return;
  }

  // 5. Left panel chapter
  if (id.startsWith("left-")) {
    selectWorkspaceTab("ws-1");
    if (id === "left-tabs" || id === "left-sections") {
      // v0.2.01 has no dock tabs: Quick Access sections collapse instead.
      at(80, { beat: 0, ringRefs: "left-dock-header", ptrRefs: "left-dock-header" });
      at(660, { beat: 1, ringRefs: "left-dock-container", ptrRefs: "leftdock-block-pinned", tapNow: true }, () =>
        collapsedDockSections.set({ pinned: true }),
      );
      at(1340, { beat: 2, ringRefs: "left-dock-container", ptrRefs: "leftdock-block-locations", tapNow: true }, () =>
        collapsedDockSections.set({ pinned: true, locations: true }),
      );
      at(2020, { beat: 3, ringRefs: "left-dock-container", ptrRefs: "left-dock-header", tapNow: true }, () =>
        collapsedDockSections.set({}),
      );
    } else if (id === "left-collapse") {
      at(80, { beat: 0, ringRefs: "statusbar-left-btn", ptrRefs: "statusbar-left-btn" });
      at(680, { beat: 1, ringRefs: "statusbar-left-btn", ptrRefs: "statusbar-left-btn", tapNow: true }, () => showSidebar.set(false));
      at(1540, { beat: 2, ringRefs: "statusbar-left-btn", ptrRefs: "statusbar-left-btn", tapNow: true }, () => showSidebar.set(true));
    } else if (id.includes("apps") || id.includes("openwith")) {
      // App groups are Quick Access blocks now (no Apps tab).
      at(80, { beat: 0, ringRefs: "left-dock-container", ptrRefs: "left-dock-container" });
      at(620, { beat: 1, ringRefs: "left-dock-container", ptrRefs: "left-dock-container", tapNow: true }, () =>
        collapsedDockSections.set({ pinned: true, locations: true, drives: true, remote: true }),
      );
    } else if (id.includes("tree") || id === "left-files") {
      // File groups are Quick Access blocks now (no File tab).
      at(80, { beat: 0, ringRefs: "left-dock-container", ptrRefs: "left-dock-container" });
      at(620, { beat: 1, ringRefs: "left-dock-container", ptrRefs: "left-dock-container", tapNow: true }, () =>
        collapsedDockSections.set({ pinned: true, locations: true, drives: true, remote: true }),
      );
    } else if (id === "left-drives") {
      at(80, { beat: 0, ringRefs: "leftdock-drives-section", ptrRefs: "leftdock-drives-section" });
      at(700, { beat: 1, ringRefs: "leftdock-drives-section", ptrRefs: "leftdock-drives-section", tapNow: true }, () => navigatePane("pane-1", "D:\\"));
    } else if (id === "left-remote") {
      at(80, { beat: 0, ringRefs: ["leftdock-remote-section", "left-dock-container"], ptrRefs: ["leftdock-remote-section", "left-dock-container"] });
      at(700, { beat: 1, ringRefs: ["leftdock-remote-section", "left-dock-container"], ptrRefs: ["leftdock-remote-section", "left-dock-container"], tapNow: true }, () => selectWorkspaceTab("ws-3"));
    } else if (id === "left-loc") {
      at(80, { beat: 0, ringRefs: ["leftdock-locations-section", "left-dock-container"], ptrRefs: ["leftdock-locations-section", "left-dock-container"] });
      at(700, { beat: 1, ringRefs: ["leftdock-locations-section", "left-dock-container"], ptrRefs: ["leftdock-locations-section", "left-dock-container"], tapNow: true }, () => navigatePane("pane-1", "C:\\Users\\demo\\Downloads"));
    } else {
      at(80, { beat: 0, ringRefs: ["leftdock-pinned-section", "left-dock-container"], ptrRefs: ["leftdock-pinned-section", "left-dock-container"] });
      at(700, { beat: 1, ringRefs: ["leftdock-pinned-section", "left-dock-container"], ptrRefs: ["leftdock-pinned-section", "left-dock-container"], tapNow: true }, () => {
        navigatePane("pane-1", "C:\\Users\\demo\\Projects");
        selectEntry("pane-1", "AttentionLab");
      });
    }
    return;
  }

  // 6. Right panel & docks
  if (id.startsWith("right-")) {
    selectWorkspaceTab("ws-1");
    navigatePane("pane-2", "D:\\Courses");
    activePaneId.set("pane-2");
    selectEntry("pane-2", "Attention.md");
    if (id === "right-open") {
      showPreview.set(false);
      at(80, { beat: 0, ringRefs: "statusbar-preview-btn", ptrRefs: "statusbar-preview-btn" });
      at(680, { beat: 1, ringRefs: "right-dock-container", ptrRefs: "statusbar-preview-btn", tapNow: true }, () => showPreview.set(true));
    } else if (id === "right-pin") {
      at(80, { beat: 0, ringRefs: "preview-pin-btn", ptrRefs: "preview-pin-btn" });
      at(680, { beat: 1, ringRefs: "preview-pin-btn", ptrRefs: "preview-pin-btn", tapNow: true });
    } else if (id === "right-tabs") {
      at(80, { beat: 0, ringRefs: "right-dock-container", ptrRefs: "preview-pane-header" });
      at(680, { beat: 1, ringRefs: ["preview-metadata-table", "right-dock-container"], ptrRefs: ["preview-metadata-table", "right-dock-container"], tapNow: true }, () =>
        previewTab.set("details"),
      );
    } else if (id === "right-ql") {
      at(80, { beat: 0, ringRefs: "tb-ql", ptrRefs: "tb-ql" });
      at(660, { beat: 1, ringRefs: ["centered-dialog", "right-dock-container"], ptrRefs: ["centered-dialog", "tb-ql"], tapNow: true }, () =>
        quickLookOpen.set(true),
      );
    } else if (id === "right-bottom" || id === "right-activity") {
      const btnRef = id === "right-activity" ? "statusbar-tasks-btn" : "statusbar-bottom-btn";
      bottomDockTab.set(id === "right-activity" ? "log" : "tasks");
      at(80, { beat: 0, ringRefs: btnRef, ptrRefs: btnRef });
      at(660, { beat: 1, ringRefs: ["bottom-dock-container", btnRef], ptrRefs: ["bottom-dock-container", btnRef], tapNow: true }, () =>
        showBottomDock.set(true),
      );
    } else {
      at(80, { beat: 0, ringRefs: "right-dock-container", ptrRefs: "preview-pane-header" });
      at(700, { beat: 1, ringRefs: "right-dock-container", ptrRefs: ["preview-metadata-table", "right-dock-container"], tapNow: true }, () =>
        selectEntry("pane-2", "Attention.md"),
      );
    }
    return;
  }

  // 7. Toolbar step-by-step chapter
  if (id.startsWith("tb-")) {
    selectWorkspaceTab("ws-1");
    activePaneId.set("pane-1");
    selectEntry("pane-1", "dispatcher.rs");
    const targetRef =
      id === "tb-back" || id === "tb-fwd" || id === "tb-up" || id === "tb-refresh" ||
      id === "tb-cut" || id === "tb-copy" || id === "tb-paste" || id === "tb-rename" || id === "tb-delete" ||
      id === "tb-undo" || id === "tb-redo" || id === "tb-new" || id === "tb-organize" ||
      id === "tb-hidden" || id === "tb-sort" || id === "tb-layout" ||
      id === "tb-remote" || id === "tb-ql" || id === "tb-shell" || id === "tb-search" || id === "tb-palette"
        ? id
        : "toolbar-bar";
    at(80, { beat: 0, ringRefs: [targetRef, "toolbar-bar"], ptrRefs: [targetRef, "toolbar-bar"] });
    at(680, { beat: 1, ringRefs: [targetRef, "toolbar-bar"], ptrRefs: [targetRef, "toolbar-bar"], tapNow: true }, () => {
      if (id === "tb-hidden") showHidden.set(true);
      else if (id === "tb-ql") quickLookOpen.set(true);
      else if (id === "tb-remote") activeDialog.set({ kind: "remoteSftp" });
      else if (id === "tb-shell") activeDialog.set({ kind: "shellCommand" });
      else if (id === "tb-search") searchPopupOpen.set(true);
      else if (id === "tb-layout") addPaneRelative("down", "D:\\Projects\\OwlCommander", "pane-2");
    });
    return;
  }

  // 8. Files chapter
  if (id.startsWith("files-")) {
    navigatePane("pane-1", "C:\\Users\\demo\\Projects");
    activePaneId.set("pane-1");
    selectEntry("pane-1", "README.md");
    if (id === "files-hidden") {
      at(80, { beat: 0, ringRefs: "tb-hidden", ptrRefs: "tb-hidden" });
      at(660, { beat: 1, ringRefs: "tb-hidden", ptrRefs: "tb-hidden", tapNow: true }, () => showHidden.set(true));
    } else if (id === "files-delete") {
      at(80, { beat: 0, ringRefs: "tb-delete", ptrRefs: "tb-delete" });
      at(660, { beat: 1, ringRefs: "tb-delete", ptrRefs: "tb-delete", tapNow: true }, () => trashSelected(false, true));
    } else if (id === "files-undo") {
      trashSelected(false, true);
      at(80, { beat: 0, ringRefs: "tb-undo", ptrRefs: "tb-undo" });
      at(680, { beat: 1, ringRefs: "tb-undo", ptrRefs: "tb-undo", tapNow: true }, () => undoEdit());
    } else if (id === "files-zip") {
      at(80, { beat: 0, ringRefs: "file-pane-pane-1", ptrRefs: "file-pane-pane-1" });
      at(660, { beat: 1, ringRefs: ["modal-frame", "file-pane-pane-1"], ptrRefs: ["modal-frame", "file-pane-pane-1"], tapNow: true }, () =>
        activeDialog.set({ kind: "packFiles" }),
      );
    } else if (id === "files-create" || id === "files-newfolder") {
      const btn = id === "files-create" ? "tb-more-create" : "tb-new";
      at(80, { beat: 0, ringRefs: btn, ptrRefs: btn });
      at(660, { beat: 1, ringRefs: ["modal-frame", btn], ptrRefs: ["modal-frame", btn], tapNow: true }, () => {
        if (id === "files-create") activeDialog.set({ kind: "bulkCreate" });
      });
    } else if (id === "files-copy" || id === "files-rename" || id === "files-paste") {
      const btn = id === "files-copy" ? "tb-copy" : id === "files-rename" ? "tb-rename" : "tb-paste";
      at(80, { beat: 0, ringRefs: btn, ptrRefs: btn });
      at(680, { beat: 1, ringRefs: btn, ptrRefs: btn, tapNow: true });
    } else if (id === "files-pane") {
      at(80, { beat: 0, ringRefs: "file-pane-pathbar-pane-2", ptrRefs: "file-pane-pathbar-pane-2" });
      at(680, { beat: 1, ringRefs: "file-pane-pane-2", ptrRefs: "file-pane-pathbar-pane-2", tapNow: true }, () => activePaneId.set("pane-2"));
    } else {
      at(80, { beat: 0, ringRefs: "file-pane-pane-1", ptrRefs: "file-pane-pane-1", ptrOffset: { x: -80, y: -30 } });
      at(700, { beat: 1, ringRefs: "file-pane-pane-1", ptrRefs: "file-pane-pane-1", ptrOffset: { x: -80, y: 10 }, tapNow: true }, () =>
        selectEntry("pane-1", "dispatcher.rs"),
      );
    }
    return;
  }

  // 9. Search chapter
  if (id.startsWith("find-") || id.startsWith("search-")) {
    if (id.includes("palette")) {
      at(80, { beat: 0, ringRefs: "tb-palette", ptrRefs: "tb-palette" });
      at(640, { beat: 1, ringRefs: ["centered-dialog", "tb-palette"], ptrRefs: ["centered-dialog", "tb-palette"], tapNow: true }, () =>
        commandPaletteOpen.set(true),
      );
    } else if (id === "find-shell") {
      at(80, { beat: 0, ringRefs: "tb-shell", ptrRefs: "tb-shell" });
      at(640, { beat: 1, ringRefs: ["modal-frame", "tb-shell"], ptrRefs: ["modal-frame", "tb-shell"], tapNow: true }, () =>
        activeDialog.set({ kind: "shellCommand" }),
      );
    } else if (id === "find-help") {
      at(80, { beat: 0, ringRefs: "titlebar-help-btn", ptrRefs: "titlebar-help-btn" });
      at(640, { beat: 1, ringRefs: ["centered-dialog", "titlebar-help-btn"], ptrRefs: ["centered-dialog", "titlebar-help-btn"], tapNow: true }, () =>
        keymapHelpOpen.set(true),
      );
    } else if (id.includes("bottom") || id.includes("global")) {
      bottomDockTab.set("search");
      at(80, { beat: 0, ringRefs: "statusbar-bottom-btn", ptrRefs: "statusbar-bottom-btn" });
      at(640, { beat: 1, ringRefs: ["bottom-dock-container", "statusbar-bottom-btn"], ptrRefs: ["bottom-dock-container", "statusbar-bottom-btn"], tapNow: true }, () =>
        showBottomDock.set(true),
      );
    } else if (id === "find-type") {
      at(80, { beat: 0, ringRefs: "file-pane-pane-1", ptrRefs: "file-pane-pane-1" });
      at(680, { beat: 1, ringRefs: "file-pane-pane-1", ptrRefs: "file-pane-pane-1", tapNow: true }, () => selectEntry("pane-1", "dispatcher.rs"));
    } else {
      at(80, { beat: 0, ringRefs: "tb-search", ptrRefs: "tb-search" });
      at(640, { beat: 1, ringRefs: ["centered-dialog", "tb-search"], ptrRefs: ["centered-dialog", "tb-search"], tapNow: true }, () =>
        searchPopupOpen.set(true),
      );
    }
    return;
  }

  // 10. Power tools chapter
  if (id.startsWith("power-") || id.startsWith("tools-")) {
    navigatePane("pane-1", "C:\\Users\\demo\\Projects");
    activePaneId.set("pane-1");
    selectEntry("pane-1", "dispatcher.rs");
    if (id.includes("palette")) {
      at(80, { beat: 0, ringRefs: "tb-palette", ptrRefs: "tb-palette" });
      at(640, { beat: 1, ringRefs: ["centered-dialog", "tb-palette"], ptrRefs: ["centered-dialog", "tb-palette"], tapNow: true }, () =>
        commandPaletteOpen.set(true),
      );
    } else {
      at(80, { beat: 0, ringRefs: "tb-organize", ptrRefs: "tb-organize" });
      at(660, { beat: 1, ringRefs: ["modal-frame", "centered-dialog", "tb-organize"], ptrRefs: ["modal-frame", "centered-dialog", "tb-organize"], tapNow: true }, () => {
        if (id.includes("create")) activeDialog.set({ kind: "bulkCreate" });
        else if (id.includes("check")) activeDialog.set({ kind: "checksums", mode: "create" });
        else if (id.includes("sync")) activeDialog.set({ kind: "syncDirs" });
        else if (id.includes("diff")) activeDialog.set({ kind: "compareContents" });
        else if (id.includes("split")) activeDialog.set({ kind: "splitFile" });
        else if (id.includes("shell")) activeDialog.set({ kind: "shellCommand" });
        else activeDialog.set({ kind: "bulkRename" });
      });
    }
    return;
  }

  // 10b. System tools in a pane (v0.2.01): Task Manager, Inspector, Disk Scanner, telemetry
  if (id === "system" || id.startsWith("sys-")) {
    selectWorkspaceTab("ws-1");
    if (id === "sys-inspector") {
      setPaneViewMode("pane-1", "tasks");
      activePaneId.set("pane-1");
      at(80, { beat: 0, ringRefs: ["task-manager-pane-1", "center-panes-container"], ptrRefs: ["task-manager-pane-1"] });
      at(700, { beat: 1, ringRefs: ["process-inspector", "right-dock-container"], ptrRefs: ["process-inspector", "right-dock-container"], tapNow: true }, () =>
        selectTaskProcess("pane-1", demoProcessPid()),
      );
    } else if (id === "sys-diskscan" || id === "sys-treemap") {
      at(80, { beat: 0, ringRefs: "pane-mode-pane-2", ptrRefs: "pane-mode-pane-2" });
      at(700, { beat: 1, ringRefs: ["treemap-pane-2", "disk-scan-pane-2"], ptrRefs: ["treemap-pane-2", "disk-scan-pane-2"], tapNow: true }, () =>
        demoDiskScan("pane-2"),
      );
    } else if (id === "sys-drives") {
      demoDiskScan("pane-2");
      at(120, { beat: 0, ringRefs: ["disk-scan-root-pane-2", "disk-scan-pane-2"], ptrRefs: ["disk-scan-root-pane-2"] });
      at(760, { beat: 1, ringRefs: ["treemap-pane-2", "disk-scan-pane-2"], ptrRefs: ["disk-scan-root-pane-2"], tapNow: true }, () => {
        const d = drives()[1] ?? drives()[0];
        demoDiskScan("pane-2", d?.path);
      });
    } else if (id === "sys-telemetry") {
      at(80, { beat: 0, ringRefs: ["statusbar-telemetry", "statusbar-bar"], ptrRefs: ["statusbar-telemetry", "statusbar-bar"] });
    } else {
      at(80, { beat: 0, ringRefs: "pane-mode-pane-1", ptrRefs: "pane-mode-pane-1" });
      at(700, { beat: 1, ringRefs: ["task-manager-pane-1", "center-panes-container"], ptrRefs: ["pane-mode-pane-1"], tapNow: true }, () => {
        setPaneViewMode("pane-1", "tasks");
        activePaneId.set("pane-1");
      });
    }
    return;
  }

  // 11. Remote & archives chapter
  if (id.startsWith("remote-")) {
    selectWorkspaceTab("ws-3");
    if (id.includes("peer") || id.includes("tailcat")) {
      at(80, { beat: 0, ringRefs: "tb-remote", ptrRefs: "tb-remote" });
      at(660, { beat: 1, ringRefs: ["modal-frame", "tb-remote"], ptrRefs: ["modal-frame", "tb-remote"], tapNow: true }, () =>
        activeDialog.set({ kind: "remoteSftp", tab: "peer" }),
      );
    } else if (id.includes("pack")) {
      at(80, { beat: 0, ringRefs: "file-pane-pane-1", ptrRefs: "file-pane-pane-1" });
      at(660, { beat: 1, ringRefs: ["modal-frame", "file-pane-pane-1"], ptrRefs: ["modal-frame", "file-pane-pane-1"], tapNow: true }, () =>
        activeDialog.set({ kind: "packFiles" }),
      );
    } else if (id.includes("sftp") || id.includes("connect")) {
      at(80, { beat: 0, ringRefs: "tb-remote", ptrRefs: "tb-remote" });
      at(660, { beat: 1, ringRefs: ["modal-frame", "tb-remote"], ptrRefs: ["modal-frame", "tb-remote"], tapNow: true }, () =>
        activeDialog.set({ kind: "remoteSftp" }),
      );
    } else if (id.includes("zip")) {
      at(80, { beat: 0, ringRefs: ["file-pane-pane-2", "center-panes-container"], ptrRefs: ["file-pane-pane-2", "center-panes-container"] });
      at(680, { beat: 1, ringRefs: ["file-pane-pane-2", "center-panes-container"], ptrRefs: ["file-pane-pane-2", "center-panes-container"], tapNow: true }, () => {
        activePaneId.set("pane-2");
        selectEntry("pane-2", "README.txt");
      });
    } else if (id.includes("addr")) {
      at(80, { beat: 0, ringRefs: ["file-pane-pathbar-pane-1", "center-panes-container"], ptrRefs: ["file-pane-pathbar-pane-1", "center-panes-container"] });
      at(680, { beat: 1, ringRefs: ["file-pane-pathbar-pane-1", "center-panes-container"], ptrRefs: ["file-pane-pathbar-pane-1", "center-panes-container"], tapNow: true });
    } else {
      at(80, { beat: 0, ringRefs: ["leftdock-remote-section", "left-dock-container"], ptrRefs: ["leftdock-remote-section", "left-dock-container"] });
      at(680, { beat: 1, ringRefs: ["file-pane-pane-1", "leftdock-remote-section"], ptrRefs: ["leftdock-remote-section", "file-pane-pane-1"], tapNow: true }, () => {
        activePaneId.set("pane-1");
        selectEntry("pane-1", "latest.json");
      });
    }
    return;
  }

  // 12. Preview chapter
  if (id.startsWith("pv-") || id.startsWith("preview-")) {
    navigatePane("pane-2", "D:\\Courses");
    activePaneId.set("pane-2");
    selectEntry("pane-2", "Attention.md");
    at(80, { beat: 0, ringRefs: "right-dock-container", ptrRefs: "preview-pane-header" });
    at(680, { beat: 1, ringRefs: ["centered-dialog", "preview-metadata-table", "right-dock-container"], ptrRefs: ["preview-metadata-table", "right-dock-container"], tapNow: true }, () => {
      if (id.includes("details")) previewTab.set("details");
      else if (id.includes("image")) {
        activePaneId.set("pane-1");
        selectEntry("pane-1", "workspace-preview.png");
      } else if (id.includes("quick")) quickLookOpen.set(true);
      else if (id.includes("view") || id.includes("edit")) activeDialog.set({ kind: "fileEditor", editable: false });
    });
    return;
  }

  // 13. Safe file operations chapter
  if (id.startsWith("safe-")) {
    navigatePane("pane-1", "C:\\Users\\demo\\Projects");
    activePaneId.set("pane-1");
    selectEntry("pane-1", "README.md");
    if (id.includes("bin") || id.includes("recycle")) {
      at(80, { beat: 0, ringRefs: ["leftdock-locations-section", "left-dock-container"], ptrRefs: ["leftdock-locations-section", "left-dock-container"] });
      at(680, { beat: 1, ringRefs: "file-pane-pane-1", ptrRefs: "file-pane-pane-1", tapNow: true }, () => navigatePane("pane-1", "trash://"));
    } else if (id.includes("task")) {
      bottomDockTab.set("tasks");
      at(80, { beat: 0, ringRefs: "statusbar-tasks-btn", ptrRefs: "statusbar-tasks-btn" });
      at(680, { beat: 1, ringRefs: ["bottom-dock-container", "statusbar-tasks-btn"], ptrRefs: ["bottom-dock-container", "statusbar-tasks-btn"], tapNow: true }, () =>
        showBottomDock.set(true),
      );
    } else if (id.includes("undo")) {
      trashSelected(false, true);
      at(80, { beat: 0, ringRefs: "tb-undo", ptrRefs: "tb-undo" });
      at(680, { beat: 1, ringRefs: "tb-undo", ptrRefs: "tb-undo", tapNow: true }, () => undoEdit());
    } else {
      at(80, { beat: 0, ringRefs: "tb-delete", ptrRefs: "tb-delete" });
      at(680, { beat: 1, ringRefs: "tb-delete", ptrRefs: "tb-delete", tapNow: true }, () => trashSelected(false, true));
    }
    return;
  }

  // 14. Settings chapter
  if (
    id.startsWith("set-") ||
    id.startsWith("a-") ||
    id.startsWith("b-") ||
    id.startsWith("m-") ||
    id.startsWith("k-") ||
    id.startsWith("thm-") ||
    id.startsWith("beh-") ||
    id.startsWith("ab-") ||
    id.startsWith("adv-")
  ) {
    if (id.startsWith("b-") || id.startsWith("beh-")) settingsPage.set("behavior");
    else if (id.startsWith("m-") || id.startsWith("set-menu")) settingsPage.set("menus");
    else if (id.startsWith("k-") || id.startsWith("set-key")) settingsPage.set("keybindings");
    else if (id.startsWith("adv-")) settingsPage.set("advanced");
    else if (id.startsWith("ab-")) settingsPage.set("about");
    else settingsPage.set("appearance");

    if (id === "set-open") {
      at(80, { beat: 0, ringRefs: "titlebar-settings-btn", ptrRefs: "titlebar-settings-btn" });
      at(680, { beat: 1, ringRefs: ["centered-dialog", "titlebar-settings-btn"], ptrRefs: "titlebar-settings-btn", tapNow: true }, () =>
        settingsOpen.set(true),
      );
      return;
    }

    settingsOpen.set(true);
    const targetRef =
      id === "a-theme" || id === "a-edit"
        ? ["theme-family-card-nsh", "centered-dialog"]
        : id === "a-accent" || id.includes("corner")
          ? ["setting-corner-style", "settings-accent-palette", "centered-dialog"]
          : id === "a-radius"
            ? ["setting-corner-radius", "setting-corner-style", "centered-dialog"]
            : ["centered-dialog"];
    at(90, { beat: 0, ringRefs: targetRef, ptrRefs: targetRef });
    if (id === "a-accent") {
      at(700, { beat: 1, ringRefs: targetRef, ptrRefs: ["settings-accent-palette", "setting-corner-style"], tapNow: true }, () => {
        setActivePaletteId("coastal");
        setCustomAccent("#0097A7");
        roundedCorners.set(true);
      });
    } else if (id.includes("corner")) {
      at(700, { beat: 1, ringRefs: "setting-corner-style", ptrRefs: "setting-corner-style", tapNow: true }, () => roundedCorners.set(true));
    } else if (id === "a-radius") {
      // Rounded first (the stepper is off in Square), then − N px + grows every radius live.
      at(700, { beat: 1, ringRefs: "setting-corner-radius", ptrRefs: "setting-corner-radius", tapNow: true }, () => {
        roundedCorners.set(true);
        setCornerRadius(8);
      });
      at(1500, { beat: 2, ringRefs: "setting-corner-radius", ptrRefs: "setting-corner-radius", tapNow: true }, () =>
        setCornerRadius(11),
      );
    } else if (id === "a-theme") {
      at(700, { beat: 1, ringRefs: ["theme-family-card-nsh", "centered-dialog"], ptrRefs: ["theme-family-card-nsh", "centered-dialog"], tapNow: true }, () =>
        applyThemeSpec("nsh:" + colorMode()),
      );
    } else if (id === "a-mode") {
      const m = colorMode();
      at(700, { beat: 1, ringRefs: ["centered-dialog"], ptrRefs: ["centered-dialog"], tapNow: true }, () =>
        applyThemeSpec(m === "dark" ? "light" : "dark"),
      );
    } else if (id.includes("surface") || id.includes("tone")) {
      at(700, { beat: 1, ringRefs: ["centered-dialog"], ptrRefs: ["centered-dialog"], tapNow: true }, () => setSurfaceTone("soft"));
    }
    return;
  }

  // 15. Keyboard shortcuts
  if (id.startsWith("keys")) {
    at(80, { beat: 0, ringRefs: "titlebar-help-btn", ptrRefs: "titlebar-help-btn" });
    at(660, { beat: 1, ringRefs: ["centered-dialog", "titlebar-help-btn"], ptrRefs: ["centered-dialog", "titlebar-help-btn"], tapNow: true }, () =>
      keymapHelpOpen.set(true),
    );
    return;
  }

  // Default fallback
  at(80, { beat: 0, overview: true, noRing: true });
}

type HostMsg = {
  type?: string;
  scene?: string | number;
  stepId?: string;
  action?: string;
  theme?: string;
  lang?: string;
  autoplay?: boolean;
  explore?: boolean;
  replay?: boolean;
  hud?: HudMode;
  step?: number;
  lockScene?: boolean;
};

function handleHostMessage(ev: { data?: unknown }) {
  const msg = ev?.data as HostMsg | null | undefined;
  if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;

  if (msg.type === "owl-demo-reset") {
    runEpoch++;
    clearTimers();
    clearGuideChoreo();
    playing.set(false);
    setCustomAccent(null);
    setSurfaceTone("default");
    roundedCorners.set(false);
    closeOverlaysAndResetWorkspace();
    scheduleGuideChoreo(90, () => measureAndReportGuideTarget(lastGuideStepId));
    return;
  }
  if (msg.type === "owl-demo-interrupt") {
    clearGuideChoreo();
    return;
  }
  if (msg.type === "owl-demo-measure") {
    measureAndReportGuideTarget(msg.stepId || lastGuideStepId);
    return;
  }
  if (msg.type === "owl-demo-guide") {
    if (msg.theme) applyThemeSpec(msg.theme);
    if (msg.lang) setAppLanguage(parseLangCode(msg.lang));
    applyGuideStep(msg.action || msg.stepId || "welcome", Boolean(msg.replay));
    return;
  }

  if (msg.type === "owl-demo-theme") {
    applyThemeSpec(msg.theme);
    return;
  }
  if (msg.type === "owl-demo-lang" && msg.lang) {
    setAppLanguage(parseLangCode(msg.lang));
    return;
  }
  if (msg.type === "owl-demo-scene") {
    const idx = resolveSceneIndex(msg.scene);
    if (typeof msg.autoplay === "boolean") playing.set(msg.autoplay);
    if (msg.explore === true) {
      guideShown.set(false);
      playing.set(false);
      runEpoch++;
      clearTimers();
      closeOverlaysAndResetWorkspace();
      return;
    }
    guideShown.set(true);
    runSceneAt(idx, 0, true);
    return;
  }
  if (msg.type === "owl-demo-set") {
    if (msg.theme) applyThemeSpec(msg.theme);
    if (msg.lang) setAppLanguage(parseLangCode(msg.lang));
    if (typeof msg.lockScene === "boolean") lockScene.set(msg.lockScene);
    if (msg.hud === "compact" || msg.hud === "minimal" || msg.hud === "none") {
      hudMode.set(msg.hud);
    }
    if (typeof msg.autoplay === "boolean") playing.set(msg.autoplay);
    if (msg.stepId) {
      applyGuideStep(msg.stepId);
      return;
    }
    if (msg.explore) {
      guideShown.set(false);
      playing.set(false);
      runEpoch++;
      clearTimers();
      closeOverlaysAndResetWorkspace();
      return;
    }
    if (msg.scene !== undefined) {
      guideShown.set(true);
      const idx = resolveSceneIndex(msg.scene);
      const stepIdx = typeof msg.step === "number" ? msg.step : 0;
      runSceneAt(idx, stepIdx, true);
    }
  }
}

function PillBtn(props: {
  label: string;
  active?: () => boolean;
  onPress: () => void;
  testID?: string;
}) {
  const isOn = () => props.active?.() ?? false;
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      role="button"
      hoverStyle={{ backgroundColor: isOn() ? tokens().accent : tokens().hover }}
      style={{
        height: 24,
        paddingLeft: 9,
        paddingRight: 9,
        borderRadius: 999,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: isOn() ? tokens().accent : tokens().surface,
        borderWidth: 1,
        borderColor: isOn() ? tokens().accent : tokens().border,
        cursor: "pointer",
      }}
    >
      <Text
        style={{
          color: isOn() ? tokens().accentFg : tokens().text,
          fontFamily: FONT_SANS,
          fontSize: 11,
          fontWeight: 600,
          textAlignVertical: "center",
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function Storyboard() {
  const currentScene = computed(() => SCENES[activeSceneIndex()] ?? SCENES[0]);
  const currentStep = computed(() => currentScene().steps[activeStepIndex()] ?? currentScene().steps[0]);

  const startTimer = setTimeout(() => {
    if (guideShown()) {
      runSceneAt(activeSceneIndex(), 0, true);
    }
  }, 240);

  const targets: { addEventListener: Function; removeEventListener: Function }[] = [];
  const register = (win: unknown) => {
    try {
      const w = win as { addEventListener?: Function; removeEventListener?: Function } | null | undefined;
      if (w && typeof w.addEventListener === "function" && !targets.includes(w as any)) {
        w.addEventListener("message", handleHostMessage);
        targets.push(w as any);
      }
    } catch {
      // cross-origin
    }
  };
  register(globalThis);
  register((globalThis as { parent?: unknown }).parent);

  const readyTimer = setTimeout(() => {
    const payload = {
      type: "owl-demo-ready",
      hostId: hostIdSignal() || undefined,
      scene: currentScene().id,
      num: currentScene().num,
    };
    try {
      const p = (globalThis as { parent?: { postMessage?: Function; parent?: { postMessage?: Function } } }).parent;
      p?.parent?.postMessage?.(payload, "*");
      if (p && p !== p.parent) p.postMessage?.(payload, "*");
    } catch {}
  }, 120);

  cleanup(() => {
    clearTimeout(startTimer);
    clearTimeout(readyTimer);
    runEpoch++;
    clearTimers();
    clearGuideChoreo();
    for (const w of targets) {
      try {
        w.removeEventListener("message", handleHostMessage);
      } catch {}
    }
  });

  return (
    <View
      testID="storyboard"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        pointerEvents: "box-none",
      }}
    >
      <If
        when={hudMode() !== "none"}
      >
        <If
          when={guideShown()}
          else={
            <View
              style={{
                position: "absolute",
                right: 312,
                bottom: 2,
                flexDirection: "row",
                gap: 6,
                pointerEvents: "box-none",
              }}
            >
              <PillBtn
                testID="storyboard-guide"
                label="Guide"
                active={() => true}
                onPress={() => {
                  guideShown.set(true);
                  playing.set(true);
                  runSceneAt(activeSceneIndex(), 0, true);
                }}
              />
            </View>
          }
        >
          <View
            testID="storyboard-caption"
            style={{
              position: "absolute",
              left: 244,
              right: 312,
              bottom: 34,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingLeft: 12,
              paddingRight: 10,
              paddingTop: 8,
              paddingBottom: 8,
              borderRadius: 10,
              backgroundColor: tokens().raised,
              borderWidth: 1,
              borderColor: tokens().borderStrong,
              boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text
                style={{
                  color: tokens().muted,
                  fontFamily: FONT_MONO,
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                {`${String(currentScene().num).padStart(2, "0")}/${String(SCENES.length).padStart(2, "0")} · ${currentScene().title} · Step ${activeStepIndex() + 1}/${currentScene().steps.length}`}
              </Text>
              <Text
                style={{
                  numberOfLines: 1,
                  color: tokens().text,
                  fontFamily: FONT_SANS,
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                {currentStep()?.caption ?? ""}
              </Text>
            </View>

            <If when={hudMode() === "compact"}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 0 }}>
                <PillBtn testID="storyboard-prev" label="Back" onPress={() => jumpStep(-1)} />
                <PillBtn
                  testID="storyboard-play"
                  label={playing() ? "Pause" : "Play"}
                  active={() => playing()}
                  onPress={() => {
                    const next = !playing();
                    playing.set(next);
                    if (next) {
                      scheduleNextStep(runEpoch);
                    } else {
                      clearTimers();
                    }
                  }}
                />
                <PillBtn testID="storyboard-next" label="Next" onPress={() => jumpStep(1)} />
                <PillBtn
                  testID="storyboard-explore"
                  label="Explore"
                  onPress={() => {
                    playing.set(false);
                    guideShown.set(false);
                    runEpoch++;
                    clearTimers();
                    closeOverlaysAndResetWorkspace();
                  }}
                />
              </View>
            </If>
          </View>
        </If>
      </If>
    </View>
  );
}
