import { batch, effect, platform } from "nsh";
import owlLogoPng from "../assets/owl-logo.png";
import previewUiSvg from "./preview-ui.svg";
import type { PreviewResult } from "../src/backend";
import { INITIAL_DIRS, type DriveItem, type FsEntry, type PlaceItem } from "../src/mockFs";
import {
  activePaneId,
  activePreview,
  activePreviewLoading,
  activeSelectedEntry,
  activeWorkspaceTabId,
  backendLive,
  currentPath,
  dirs,
  drives,
  entryFullPath,
  panesMap,
  paneLayout,
  paneMode,
  pinnedFileGroups,
  pinnedPlaces,
  roundedCorners,
  setCornerRadius,
  systemPlaces,
  updatePane,
  workspaceTabs,
} from "../src/state";

export const ATTENTION_MD_LINES = [
  "# Attention Is All You Need — Study Notes",
  "",
  "> **Core insight**: Replace recurrence with parallelizable **Scaled Dot-Product Attention** across multiple representation subspaces.",
  "",
  "## 1. Scaled Dot-Product Attention",
  "- Inputs consist of queries `Q`, keys `K` of dimension `d_k`, and values `V` of dimension `d_v`.",
  "- Scaling by `1 / sqrt(d_k)` prevents softmax saturation when `d_k` is large.",
  "",
  "```python",
  "import math",
  "",
  "def scaled_dot_product(q, k, v, d_k):",
  "    scores = (q @ k.T) / math.sqrt(d_k)",
  "    weights = softmax(scores)",
  "    return weights @ v",
  "```",
  "",
  "## 2. Multi-Head Projection",
  "- Project `Q`, `K`, `V` through `h = 8` learned linear projections.",
  "- Concatenate head outputs and project with `W_O` for **global context**.",
];

export const ATTENTION_CODE_LINES = [
  "import math",
  "from typing import List",
  "",
  "class MultiHeadAttention:",
  "    def __init__(self, d_model: int = 512, num_heads: int = 8):",
  "        assert d_model % num_heads == 0",
  "        self.d_model = d_model",
  "        self.num_heads = num_heads",
  "        self.d_k = d_model // num_heads",
  "",
  "    def forward(self, q, k, v):",
  "        scale = 1.0 / math.sqrt(self.d_k)",
  "        attn = (q @ k.transpose(-2, -1)) * scale",
  "        return softmax(attn) @ v",
];

export const WEB_DEMO_EXTRA_DIRS: Record<string, FsEntry[]> = {
  "C:\\Users\\demo": [
    {
      id: "demo-projects",
      name: "Projects",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 14:20",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "C:\\Users\\demo\\Projects",
    },
    {
      id: "demo-docs",
      name: "Documents",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 11:05",
      modifiedOrder: 94,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi\\Documents",
    },
    {
      id: "demo-dl",
      name: "Downloads",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Yesterday",
      modifiedOrder: 88,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi\\Downloads",
    },
    {
      id: "demo-pic",
      name: "Pictures",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Yesterday",
      modifiedOrder: 85,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi\\Pictures",
    },
  ],

  "C:\\Users\\demo\\Projects": [
    {
      id: "dp-owl",
      name: "OwlCommander",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 15:40",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander",
    },
    {
      id: "dp-attn",
      name: "AttentionLab",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 14:15",
      modifiedOrder: 98,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "C:\\Users\\demo\\Projects\\AttentionLab",
    },
    {
      id: "dp-readme",
      name: "README.md",
      kind: "file",
      sizeBytes: 4280,
      sizeLabel: "4.2 KB",
      modified: "Today 15:10",
      modifiedOrder: 96,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      permissions: "-rw-r--r--",
      snippet: [
        "# Workspace Projects",
        "",
        "GPU-rendered file operations and real-time multi-pane previews.",
        "",
        "- **OwlCommander**: Rust + GPUI / NSH file manager",
        "- **AttentionLab**: Transformer notes & Python benchmarks",
        "- Press `Space` on any file for **Quick Look**",
      ],
    },
    {
      id: "dp-main-rs",
      name: "dispatcher.rs",
      kind: "file",
      sizeBytes: 12840,
      sizeLabel: "12.5 KB",
      modified: "Today 13:50",
      modifiedOrder: 94,
      type: "Rust Source",
      extCategory: "code",
      tag: "RS",
      permissions: "-rw-r--r--",
      snippet: [
        "pub struct OperationDispatcher {",
        "    pub broker: StaComBroker,",
        "    pub undo_log: Vec<UndoEntry>,",
        "}",
        "",
        "impl OperationDispatcher {",
        "    pub fn dispatch(&mut self, plan: OperationPlan) -> Result<TaskId> {",
        "        self.validate_capabilities(&plan)?;",
        "        self.execute_atomic(plan)",
        "    }",
        "}",
      ],
    },
    {
      id: "dp-shot",
      name: "workspace-preview.png",
      kind: "file",
      sizeBytes: 1843200,
      sizeLabel: "1.8 MB",
      modified: "Today 12:30",
      modifiedOrder: 90,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      dims: "1920 × 1080 px · RGBA",
      permissions: "-rw-r--r--",
    },
    {
      id: "dp-zip",
      name: "owl-v0.1.0.zip",
      kind: "file",
      sizeBytes: 19293798,
      sizeLabel: "18.4 MB",
      modified: "Yesterday",
      modifiedOrder: 86,
      type: "ZIP Archive",
      extCategory: "archive",
      tag: "ZIP",
      permissions: "-rw-r--r--",
      targetPath: "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip",
    },
  ],

  "C:\\Users\\demo\\Projects\\AttentionLab": [
    {
      id: "al-md",
      name: "Attention.md",
      kind: "file",
      sizeBytes: 6840,
      sizeLabel: "6.7 KB",
      modified: "Today 14:15",
      modifiedOrder: 100,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      permissions: "-rw-r--r--",
      snippet: ATTENTION_MD_LINES,
    },
    {
      id: "al-py",
      name: "attention_head.py",
      kind: "file",
      sizeBytes: 3120,
      sizeLabel: "3.0 KB",
      modified: "Today 14:10",
      modifiedOrder: 98,
      type: "Python",
      extCategory: "code",
      tag: "PY",
      permissions: "-rw-r--r--",
      snippet: ATTENTION_CODE_LINES,
    },
    {
      id: "al-json",
      name: "eval_metrics.json",
      kind: "file",
      sizeBytes: 940,
      sizeLabel: "940 B",
      modified: "Yesterday",
      modifiedOrder: 92,
      type: "JSON",
      extCategory: "data",
      tag: "JSON",
      permissions: "-rw-r--r--",
      snippet: [
        "{",
        '  "model": "transformer-base-8h",',
        '  "bleu": 28.4,',
        '  "tokens_per_sec": 42800',
        "}",
      ],
    },
  ],

  "D:\\Courses": [
    {
      id: "crs-attn",
      name: "Attention.md",
      kind: "file",
      sizeBytes: 6840,
      sizeLabel: "6.7 KB",
      modified: "Today 15:20",
      modifiedOrder: 100,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      permissions: "-rw-r--r--",
      snippet: ATTENTION_MD_LINES,
    },
    {
      id: "crs-notes",
      name: "Transformer_Notes.md",
      kind: "file",
      sizeBytes: 4920,
      sizeLabel: "4.8 KB",
      modified: "Today 11:40",
      modifiedOrder: 96,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      permissions: "-rw-r--r--",
      snippet: [
        "# Positional Encoding & Residual Streams",
        "",
        "- Sinusoidal embeddings inject token order without learned parameters.",
        "- LayerNorm + residual connections stabilize deep stacks.",
      ],
    },
    {
      id: "crs-py",
      name: "attention_lab.py",
      kind: "file",
      sizeBytes: 3120,
      sizeLabel: "3.0 KB",
      modified: "Yesterday",
      modifiedOrder: 92,
      type: "Python",
      extCategory: "code",
      tag: "PY",
      permissions: "-rw-r--r--",
      snippet: ATTENTION_CODE_LINES,
    },
    {
      id: "crs-img",
      name: "owl-mascot.png",
      kind: "file",
      sizeBytes: 421888,
      sizeLabel: "412 KB",
      modified: "Yesterday",
      modifiedOrder: 88,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      dims: "1024 × 1024 px · RGBA",
      permissions: "-rw-r--r--",
    },
    {
      id: "crs-zip",
      name: "course-datasets.zip",
      kind: "file",
      sizeBytes: 14680064,
      sizeLabel: "14.0 MB",
      modified: "Nov 28",
      modifiedOrder: 82,
      type: "ZIP Archive",
      extCategory: "archive",
      tag: "ZIP",
      permissions: "-rw-r--r--",
      targetPath: "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip",
    },
    {
      id: "crs-pdf",
      name: "CS224N-Lecture08.pdf",
      kind: "file",
      sizeBytes: 3355443,
      sizeLabel: "3.2 MB",
      modified: "Nov 26",
      modifiedOrder: 78,
      type: "PDF Document",
      extCategory: "pdf",
      tag: "PDF",
      permissions: "-rw-r--r--",
    },
  ],
};

export const WEB_DEMO_DRIVES: DriveItem[] = [
  { id: "drv-c", label: "System (C:)", path: "C:\\Users\\demo\\Projects", usedGb: 364, totalGb: 512, freeLabel: "148 GB free", driveType: "fixed" },
  { id: "drv-d", label: "Projects (D:)", path: "D:\\Projects\\OwlCommander", usedGb: 448, totalGb: 512, freeLabel: "64 GB free", driveType: "fixed" },
  { id: "drv-e", label: "USB Drive (E:)", path: "D:\\Courses", usedGb: 18, totalGb: 64, freeLabel: "46 GB free", driveType: "removable" },
];

export const WEB_DEMO_PINNED: PlaceItem[] = [
  { id: "pin-demo-proj", label: "Projects", path: "C:\\Users\\demo\\Projects", icon: "folderFill", color: "#2563eb" },
  { id: "pin-courses", label: "Courses", path: "D:\\Courses", icon: "folderFill", color: "#7c3aed" },
  { id: "pin-owl", label: "OwlCommander", path: "D:\\Projects\\OwlCommander", icon: "folderFill", color: "#059669" },
];

export const WEB_DEMO_SYSTEM_PLACES: PlaceItem[] = [
  { id: "loc-desktop", label: "Desktop", path: "C:\\Users\\tx_vi\\Desktop", icon: "monitor", color: "#d97706" },
  { id: "loc-home", label: "Home", path: "C:\\Users\\demo", icon: "home", color: "#059669" },
  { id: "loc-downloads", label: "Downloads", path: "C:\\Users\\tx_vi\\Downloads", icon: "download", color: "#2563eb" },
  { id: "loc-documents", label: "Documents", path: "C:\\Users\\tx_vi\\Documents", icon: "fileText", color: "#7c3aed" },
  { id: "loc-pictures", label: "Pictures", path: "C:\\Users\\tx_vi\\Pictures", icon: "image", color: "#0d9488" },
  { id: "loc-music", label: "Music", path: "C:\\Users\\tx_vi\\Music", icon: "music", color: "#9333ea" },
  { id: "loc-trash", label: "Recycle Bin", path: "trash://", icon: "recycleBin", badge: "3", color: "#e11d48" },
];

export function buildWebDemoDirs(): Record<string, FsEntry[]> {
  const merged: Record<string, FsEntry[]> = {};
  for (const [k, v] of Object.entries(INITIAL_DIRS)) {
    merged[k] = v.map((item) => ({ ...item }));
  }
  for (const [k, v] of Object.entries(WEB_DEMO_EXTRA_DIRS)) {
    merged[k] = v.map((item) => ({ ...item }));
  }
  const dRoot = merged["D:\\"] ?? [];
  if (!dRoot.some((e) => e.name === "Courses")) {
    merged["D:\\"] = [
      ...dRoot,
      {
        id: "d-courses",
        name: "Courses",
        kind: "folder",
        sizeBytes: 0,
        sizeLabel: "—",
        modified: "Today 15:20",
        modifiedOrder: 98,
        type: "Folder",
        extCategory: "folder",
        tag: "DIR",
        permissions: "drwxr-xr-x",
        targetPath: "D:\\Courses",
      },
    ];
  }
  return merged;
}

export function resetWebDemoWorkspace() {
  batch(() => {
    // Demo default appearance: Rounded mode with a 7px corner radius, so the
    // hero, tour, and standalone web-demo all open on the rounded studio look
    // (the real app's persisted default stays square via app-nsh/src/state.ts).
    roundedCorners.set(true);
    setCornerRadius(7);
    dirs.set(buildWebDemoDirs());
    drives.set(WEB_DEMO_DRIVES.map((d) => ({ ...d })));
    pinnedPlaces.set(WEB_DEMO_PINNED.map((p) => ({ ...p })));
    systemPlaces.set(WEB_DEMO_SYSTEM_PLACES.map((p) => ({ ...p })));
    pinnedFileGroups.update((groups) =>
      groups.map((g) => ({
        ...g,
        items: g.items.map((it) => ({ ...it })),
      })),
    );
    workspaceTabs.set([
      {
        id: "ws-1",
        title: "Projects",
        pinned: true,
        leftPath: "C:\\Users\\demo\\Projects",
        rightPath: "D:\\Courses",
        paneMode: "dual",
        accent: "#2563eb",
      },
      {
        id: "ws-2",
        title: "OwlCommander",
        leftPath: "D:\\Projects\\OwlCommander",
        rightPath: "D:\\Projects\\OwlCommander\\app-nsh",
        paneMode: "dual",
        accent: "#0d9488",
      },
      {
        id: "ws-3",
        title: "prod-web SFTP",
        leftPath: "sftp://prod-web@10.0.4.18/var/www/owl",
        rightPath: "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip",
        paneMode: "dual",
        accent: "#7c3aed",
      },
    ]);
    activeWorkspaceTabId.set("ws-1");
    paneMode.set("dual");
    paneLayout.set({
      kind: "split",
      id: "split-1",
      dir: "h",
      ratio: 0.5,
      first: { kind: "leaf", paneId: "pane-1" },
      second: { kind: "leaf", paneId: "pane-2" },
    });
    panesMap.set({
      "pane-1": {
        id: "pane-1",
        path: "C:\\Users\\demo\\Projects",
        history: ["C:\\Users\\demo\\Projects"],
        historyIndex: 0,
        selectedNames: ["README.md"],
        anchorName: "README.md",
        viewMode: "details",
        sortKey: "name",
        sortDir: "asc",
        filter: "",
        filterOpen: false,
        filterSmartCase: true,
        filterRegex: false,
        findOpen: false,
        findQuery: "",
        findIndex: 0,
        editingAddress: false,
        colTypeW: 74,
        colSizeW: 92,
        colModW: 132,
        colExtW: 56,
        colCreatedW: 132,
        colAttrsW: 64,
        showColType: true,
        showColSize: true,
        showColMod: true,
        showColExt: false,
        showColCreated: false,
        showColAttrs: false,
      },
      "pane-2": {
        id: "pane-2",
        path: "D:\\Courses",
        history: ["D:\\Courses"],
        historyIndex: 0,
        selectedNames: ["Attention.md"],
        anchorName: "Attention.md",
        viewMode: "details",
        sortKey: "name",
        sortDir: "asc",
        filter: "",
        filterOpen: false,
        filterSmartCase: true,
        filterRegex: false,
        findOpen: false,
        findQuery: "",
        findIndex: 0,
        editingAddress: false,
        colTypeW: 74,
        colSizeW: 92,
        colModW: 132,
        colExtW: 56,
        colCreatedW: 132,
        colAttrsW: 64,
        showColType: true,
        showColSize: true,
        showColMod: true,
        showColExt: false,
        showColCreated: false,
        showColAttrs: false,
      },
    });
    activePaneId.set("pane-2");
    updatePane("pane-2", (p) => ({
      ...p,
      selectedNames: ["Attention.md"],
      anchorName: "Attention.md",
    }));
  });
}

function buildMockPreviewForEntry(dirPath: string, entry: FsEntry): PreviewResult | null {
  const full = entryFullPath(dirPath, entry);
  if (entry.extCategory === "image") {
    const useMascot = /mascot|owl-logo/i.test(entry.name);
    return {
      path: full,
      kind: "image",
      truncated: false,
      totalBytes: entry.sizeBytes,
      imageSrc: (useMascot ? owlLogoPng : previewUiSvg) as unknown as string,
      dims: entry.dims ?? "1920 × 1080 px · RGBA",
    };
  }
  if (entry.extCategory === "archive") {
    return {
      path: full,
      kind: "archive",
      truncated: false,
      totalBytes: entry.sizeBytes,
      lines: [
        "bin/",
        "OwlCommander.exe          17.6 MB",
        "README.txt                 4.1 KB",
        "THIRD_PARTY_NOTICES.md    12.1 KB",
        "tools/tailcat.exe          2.1 MB",
      ],
      archiveEntries: [
        "bin/",
        "OwlCommander.exe",
        "README.txt",
        "THIRD_PARTY_NOTICES.md",
        "tools/tailcat.exe",
      ],
    };
  }
  if (entry.snippet && entry.snippet.length > 0) {
    return {
      path: full,
      kind: "text",
      lines: entry.snippet,
      fullText: entry.snippet.join("\n"),
      truncated: false,
      totalBytes: entry.sizeBytes,
    };
  }
  return null;
}

let previewEffectInstalled = false;

export function initWebDemoFixtures() {
  if (platform.os === "web" || !backendLive()) {
    resetWebDemoWorkspace();
  }
  if (!previewEffectInstalled) {
    previewEffectInstalled = true;
    effect(() => {
      if (backendLive()) return;
      const entry = activeSelectedEntry();
      const dir = currentPath({
        id: activePaneId(),
        path: panesMap()[activePaneId()]?.path ?? "D:\\Courses",
      } as any);
      activePreviewLoading.set(false);
      if (!entry) {
        activePreview.set(null);
        return;
      }
      activePreview.set(buildMockPreviewForEntry(dir, entry));
    });
  }
}
