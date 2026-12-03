import type { IconName } from "./icons";

export type ExtCategory =
  | "folder"
  | "app"
  | "sys"
  | "link"
  | "code"
  | "script"
  | "doc"
  | "sheet"
  | "slide"
  | "text"
  | "data"
  | "pdf"
  | "image"
  | "design"
  | "video"
  | "audio"
  | "archive"
  | "disc"
  | "font"
  | "other";

export type ProviderKind = "local" | "trash" | "archive" | "sftp" | "search";

export interface FsEntry {
  id: string;
  name: string;
  kind: "folder" | "file";
  sizeBytes: number;
  sizeLabel: string;
  modified: string;
  modifiedOrder: number;
  created?: string;
  createdOrder?: number;
  ext?: string;
  attributes?: string;
  type: string;
  extCategory: ExtCategory;
  tag: string;
  hidden?: boolean;
  targetPath?: string;
  originalPath?: string;
  deletedAt?: string;
  binPath?: string;
  permissions?: string;
  snippet?: string[];
  dims?: string;
  isSymlink?: boolean;
}

export interface PlaceItem {
  id: string;
  label: string;
  path: string;
  icon: IconName;
  badge?: string;
  color?: string;
}

export interface DriveItem {
  id: string;
  label: string;
  path: string;
  usedGb: number;
  totalGb: number;
  freeLabel: string;
  driveType?: "fixed" | "removable" | "cdrom" | "remote" | "ramdisk";
}

export interface AppShortcut {
  id: string;
  label: string;
  target: string;
  icon: IconName;
  color: string;
  missing?: boolean;
}

export interface AppGroup {
  id: string;
  label: string;
  color?: string;
  items: AppShortcut[];
}

export interface TaskItem {
  id: string;
  title: string;
  detail: string;
  progress: number;
  speed: string;
  eta: string;
  status: "running" | "paused" | "done" | "cancelled" | "failed";
}

export const INITIAL_DIRS: Record<string, FsEntry[]> = {
  "D:\\": [
    {
      id: "d-projects",
      name: "Projects",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 21:40",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects",
    },
    {
      id: "d-backups",
      name: "Backups",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Yesterday",
      modifiedOrder: 88,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander\\docs",
    },
    {
      id: "d-tools",
      name: "Tools",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Nov 28",
      modifiedOrder: 70,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander\\scripts",
    },
  ],

  "D:\\Projects": [
    {
      id: "prj-owl",
      name: "OwlCommander",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 22:30",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander",
    },
    {
      id: "prj-qm",
      name: "QuairMatrix",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 18:10",
      modifiedOrder: 94,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\QuairMatrix",
    },
    {
      id: "prj-qa",
      name: "QuairAgent",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Yesterday",
      modifiedOrder: 86,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\QuairAgent",
    },
  ],

  "D:\\Projects\\QuairMatrix": [
    {
      id: "qm-readme",
      name: "README.md",
      kind: "file",
      sizeBytes: 5120,
      sizeLabel: "5.0 KB",
      modified: "Today 18:10",
      modifiedOrder: 95,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      snippet: ["# QuairMatrix", "", "Embedded HelixMono typography and workbench shell."],
    },
    {
      id: "qm-font",
      name: "HelixMono-Regular.ttf",
      kind: "file",
      sizeBytes: 139548,
      sizeLabel: "136 KB",
      modified: "Today 18:05",
      modifiedOrder: 94,
      type: "TrueType Font",
      extCategory: "other",
      tag: "TTF",
    },
  ],

  "D:\\Projects\\QuairAgent": [
    {
      id: "qa-main",
      name: "agent.ts",
      kind: "file",
      sizeBytes: 8420,
      sizeLabel: "8.2 KB",
      modified: "Yesterday",
      modifiedOrder: 86,
      type: "TypeScript",
      extCategory: "code",
      tag: "TS",
      snippet: ['export function runAgent() { return "ready"; }'],
    },
  ],

  "C:\\": [
    {
      id: "c-users",
      name: "Users",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 09:00",
      modifiedOrder: 95,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users",
    },
  ],

  "C:\\Users": [
    {
      id: "cu-txvi",
      name: "tx_vi",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 21:00",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi",
    },
  ],

  "D:\\Projects\\OwlCommander\\app-nsh\\assets": [
    {
      id: "ast-helix",
      name: "HelixMono-Regular.ttf",
      kind: "file",
      sizeBytes: 139548,
      sizeLabel: "136 KB",
      modified: "Today 22:25",
      modifiedOrder: 100,
      type: "TrueType Font",
      extCategory: "other",
      tag: "TTF",
    },
    {
      id: "ast-owl",
      name: "owl-body.svg",
      kind: "file",
      sizeBytes: 32707,
      sizeLabel: "32.0 KB",
      modified: "Today 22:25",
      modifiedOrder: 99,
      type: "SVG Vector",
      extCategory: "image",
      tag: "SVG",
    },
  ],

  "D:\\Projects\\OwlCommander": [
    {
      id: "owl-app-nsh",
      name: "app-nsh",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 20:10",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander\\app-nsh",
    },
    {
      id: "owl-docs",
      name: "docs",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 16:45",
      modifiedOrder: 96,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander\\docs",
    },
    {
      id: "owl-scripts",
      name: "scripts",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Yesterday",
      modifiedOrder: 88,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander\\scripts",
    },
    {
      id: "owl-src",
      name: "src",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Yesterday",
      modifiedOrder: 85,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
      targetPath: "D:\\Projects\\OwlCommander\\src",
    },
    {
      id: "owl-git",
      name: ".git",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 19:52",
      modifiedOrder: 97,
      type: "Hidden Folder",
      extCategory: "folder",
      tag: "GIT",
      hidden: true,
      permissions: "drwx------",
      targetPath: "D:\\Projects\\OwlCommander\\src",
    },
    {
      id: "owl-agents",
      name: "AGENTS.md",
      kind: "file",
      sizeBytes: 6348,
      sizeLabel: "6.2 KB",
      modified: "Today 11:20",
      modifiedOrder: 92,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      permissions: "-rw-r--r--",
      snippet: [
        "# OwlCommander repository discipline",
        "",
        "Treat `docs/` as the product contract.",
        "Dependencies flow downward only: GPUI/UI -> application -> bridge -> engine.",
        "All writes follow Intent -> OperationPlan -> OperationDispatcher.",
        "Preserve Location/provider capabilities end-to-end.",
      ],
    },
    {
      id: "owl-cargo-toml",
      name: "Cargo.toml",
      kind: "file",
      sizeBytes: 2867,
      sizeLabel: "2.8 KB",
      modified: "Today 09:15",
      modifiedOrder: 90,
      type: "TOML",
      extCategory: "data",
      tag: "TOML",
      permissions: "-rw-r--r--",
      snippet: [
        "[workspace]",
        'resolver = "2"',
        'members = ["app/crates/*"]',
        "",
        "[workspace.package]",
        'version = "0.1.0"',
        'edition = "2024"',
      ],
    },
    {
      id: "owl-cargo-lock",
      name: "Cargo.lock",
      kind: "file",
      sizeBytes: 188416,
      sizeLabel: "184 KB",
      modified: "Today 09:15",
      modifiedOrder: 89,
      type: "Lockfile",
      extCategory: "other",
      tag: "LOCK",
      permissions: "-rw-r--r--",
      snippet: [
        "# This file is automatically @generated by Cargo.",
        "version = 4",
        "",
        "[[package]]",
        'name = "yazi-gui-poc"',
        'version = "0.1.0"',
      ],
    },
    {
      id: "owl-zip",
      name: "owl-v0.1.0.zip",
      kind: "file",
      sizeBytes: 19293798,
      sizeLabel: "18.4 MB",
      modified: "Nov 30",
      modifiedOrder: 70,
      type: "ZIP Archive",
      extCategory: "archive",
      tag: "ZIP",
      permissions: "-rw-r--r--",
      targetPath: "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip",
    },
    {
      id: "owl-arch-pdf",
      name: "architecture-spec.pdf",
      kind: "file",
      sizeBytes: 2516582,
      sizeLabel: "2.4 MB",
      modified: "Nov 28",
      modifiedOrder: 64,
      type: "PDF Document",
      extCategory: "pdf",
      tag: "PDF",
      permissions: "-rw-r--r--",
    },
    {
      id: "owl-preview-png",
      name: "night-owl-shell.png",
      kind: "file",
      sizeBytes: 1887436,
      sizeLabel: "1.8 MB",
      modified: "Nov 27",
      modifiedOrder: 60,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      dims: "2880 × 1800 px · sRGB",
      permissions: "-rw-r--r--",
    },
    {
      id: "owl-chime-mp3",
      name: "notify-owl.mp3",
      kind: "file",
      sizeBytes: 421888,
      sizeLabel: "412 KB",
      modified: "Nov 24",
      modifiedOrder: 50,
      type: "MPEG Audio",
      extCategory: "audio",
      tag: "MP3",
      dims: "0:14 · 320 kbps · 48 kHz",
      permissions: "-rw-r--r--",
    },
    {
      id: "owl-upstream",
      name: "UPSTREAM_LOCK.json",
      kind: "file",
      sizeBytes: 1126,
      sizeLabel: "1.1 KB",
      modified: "Nov 23",
      modifiedOrder: 48,
      type: "JSON",
      extCategory: "data",
      tag: "JSON",
      permissions: "-rw-r--r--",
      snippet: [
        "{",
        '  "toolchain": "1.98.0-x86_64-pc-windows-msvc",',
        '  "yazi": "frozen-baseline",',
        '  "gpui_component": "owl-app@e5a9dc55"',
        "}",
      ],
    },
  ],

  "D:\\Projects\\OwlCommander\\app-nsh": [
    {
      id: "nsh-assets",
      name: "assets",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 20:11",
      modifiedOrder: 99,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "D:\\Projects\\OwlCommander\\app-nsh\\assets",
    },
    {
      id: "nsh-src",
      name: "src",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 20:12",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "D:\\Projects\\OwlCommander\\app-nsh\\src",
    },
    {
      id: "nsh-app-tsx",
      name: "App.tsx",
      kind: "file",
      sizeBytes: 16420,
      sizeLabel: "16.0 KB",
      modified: "Today 20:14",
      modifiedOrder: 101,
      type: "TypeScript JSX",
      extCategory: "code",
      tag: "TSX",
      permissions: "-rw-r--r--",
      snippet: [
        'import { mount } from "nsh";',
        'import { Window } from "nsh/desktop";',
        'import { ResizablePanel, ResizablePanelGroup } from "nsh/base";',
        "",
        "function OwlShell() {",
        "  return (",
        '    <ResizablePanelGroup axis="horizontal">',
        "      <LeftDock />",
        "      <WorkspacePanes />",
        "      <PreviewPane />",
        "    </ResizablePanelGroup>",
        "  );",
        "}",
      ],
    },
    {
      id: "nsh-json",
      name: "nsh.json",
      kind: "file",
      sizeBytes: 148,
      sizeLabel: "148 B",
      modified: "Today 14:28",
      modifiedOrder: 80,
      type: "JSON",
      extCategory: "data",
      tag: "JSON",
      snippet: [
        "{",
        '  "name": "OwlCommander NSH",',
        '  "id": "com.example.owlcommandernsh",',
        '  "version": "1.0.0",',
        '  "build": 1',
        "}",
      ],
    },
    {
      id: "nsh-tsconfig",
      name: "tsconfig.json",
      kind: "file",
      sizeBytes: 96,
      sizeLabel: "96 B",
      modified: "Today 14:28",
      modifiedOrder: 79,
      type: "JSON",
      extCategory: "data",
      tag: "JSON",
      snippet: [
        "{",
        '  "extends": "./.nsh/tsconfig.json",',
        '  "include": ["**/*.ts", "**/*.tsx"]',
        "}",
      ],
    },
    {
      id: "nsh-test",
      name: "App.test.tsx",
      kind: "file",
      sizeBytes: 420,
      sizeLabel: "420 B",
      modified: "Today 14:31",
      modifiedOrder: 78,
      type: "TypeScript JSX",
      extCategory: "code",
      tag: "TEST",
      snippet: [
        'import { expect, open, test } from "nsh/test";',
        "",
        'test("renders dual-pane workspace", async () => {',
        '  const app = await open("./App.tsx");',
        '  expect(app.texts()).toContain("OwlCommander");',
        "});",
      ],
    },
  ],

  "D:\\Projects\\OwlCommander\\app-nsh\\src": [
    {
      id: "src-theme",
      name: "theme.ts",
      kind: "file",
      sizeBytes: 9800,
      sizeLabel: "9.6 KB",
      modified: "Today 20:12",
      modifiedOrder: 100,
      type: "TypeScript",
      extCategory: "code",
      tag: "TS",
      snippet: [
        'export const FAMILIES: ThemeFamily[] = [',
        '  { id: "night-owl", name: "Night Owl", ... },',
        '  { id: "pure", name: "Pure Original", ... },',
        '  { id: "nord", name: "Nordic Frost", ... },',
        "];",
      ],
    },
    {
      id: "src-state",
      name: "state.ts",
      kind: "file",
      sizeBytes: 11200,
      sizeLabel: "10.9 KB",
      modified: "Today 20:13",
      modifiedOrder: 99,
      type: "TypeScript",
      extCategory: "code",
      tag: "TS",
    },
    {
      id: "src-icons",
      name: "icons.ts",
      kind: "file",
      sizeBytes: 4600,
      sizeLabel: "4.5 KB",
      modified: "Today 20:12",
      modifiedOrder: 98,
      type: "TypeScript",
      extCategory: "code",
      tag: "TS",
    },
  ],

  "D:\\Projects\\OwlCommander\\docs": [
    {
      id: "doc-arch",
      name: "architecture.md",
      kind: "file",
      sizeBytes: 29286,
      sizeLabel: "28.6 KB",
      modified: "Nov 25",
      modifiedOrder: 85,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      snippet: [
        "# Final architecture and product contract",
        "",
        "OwlCommander is a full graphical file manager, not a TUI skin.",
        "Supports local disks, UNC, Yazi VFS/remote, Recycle Bin, dual panes.",
      ],
    },
    {
      id: "doc-tokens",
      name: "OWLCOMMANDER_TOKENS.html",
      kind: "file",
      sizeBytes: 18432,
      sizeLabel: "18.0 KB",
      modified: "Nov 26",
      modifiedOrder: 84,
      type: "HTML",
      extCategory: "code",
      tag: "HTML",
    },
    {
      id: "doc-spec",
      name: "ui-interaction-spec.md",
      kind: "file",
      sizeBytes: 12900,
      sizeLabel: "12.6 KB",
      modified: "Nov 24",
      modifiedOrder: 82,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
    },
  ],

  "D:\\Projects\\OwlCommander\\scripts": [
    {
      id: "scr-boot",
      name: "bootstrap.ps1",
      kind: "file",
      sizeBytes: 8908,
      sizeLabel: "8.7 KB",
      modified: "Nov 27",
      modifiedOrder: 70,
      type: "PowerShell",
      extCategory: "code",
      tag: "PS1",
    },
    {
      id: "scr-verify",
      name: "verify.ps1",
      kind: "file",
      sizeBytes: 4403,
      sizeLabel: "4.3 KB",
      modified: "Nov 27",
      modifiedOrder: 69,
      type: "PowerShell",
      extCategory: "code",
      tag: "PS1",
    },
  ],

  "D:\\Projects\\OwlCommander\\src": [
    {
      id: "rs-main",
      name: "main.rs",
      kind: "file",
      sizeBytes: 1420000,
      sizeLabel: "1.35 MB",
      modified: "Yesterday",
      modifiedOrder: 95,
      type: "Rust Source",
      extCategory: "code",
      tag: "RS",
      snippet: [
        "fn main() {",
        "    let broker = win_com::ComBroker::spawn();",
        "    let engine = yazi_vfs::PaneProvider::local();",
        "    owl_theme::apply_family(\"night-owl\");",
        "}",
      ],
    },
    {
      id: "rs-theme",
      name: "owl_theme.rs",
      kind: "file",
      sizeBytes: 24500,
      sizeLabel: "23.9 KB",
      modified: "Yesterday",
      modifiedOrder: 94,
      type: "Rust Source",
      extCategory: "code",
      tag: "RS",
    },
    {
      id: "rs-vfs",
      name: "yazi_vfs.rs",
      kind: "file",
      sizeBytes: 31200,
      sizeLabel: "30.4 KB",
      modified: "Nov 29",
      modifiedOrder: 90,
      type: "Rust Source",
      extCategory: "code",
      tag: "RS",
    },
  ],

  "C:\\Users\\tx_vi\\Downloads": [
    {
      id: "dl-nsh",
      name: "nsh-0.8.0-x86_64-windows.msi",
      kind: "file",
      sizeBytes: 44250000,
      sizeLabel: "42.2 MB",
      modified: "Today 13:15",
      modifiedOrder: 100,
      type: "Windows Installer",
      extCategory: "other",
      tag: "MSI",
    },
    {
      id: "dl-pack",
      name: "owl-v0.1.0.zip",
      kind: "file",
      sizeBytes: 19293798,
      sizeLabel: "18.4 MB",
      modified: "Yesterday",
      modifiedOrder: 90,
      type: "ZIP Archive",
      extCategory: "archive",
      tag: "ZIP",
      targetPath: "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip",
    },
    {
      id: "dl-shot",
      name: "design-critique.png",
      kind: "file",
      sizeBytes: 2411724,
      sizeLabel: "2.3 MB",
      modified: "Nov 29",
      modifiedOrder: 80,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      dims: "1920 × 1080 px · RGBA",
    },
  ],

  "C:\\Users\\tx_vi\\Desktop": [
    {
      id: "dk-owl",
      name: "OwlCommander.lnk",
      kind: "file",
      sizeBytes: 2048,
      sizeLabel: "2.0 KB",
      modified: "Today 08:30",
      modifiedOrder: 90,
      type: "Shortcut",
      extCategory: "other",
      tag: "LNK",
    },
    {
      id: "dk-notes",
      name: "ui-redesign-checklist.md",
      kind: "file",
      sizeBytes: 3481,
      sizeLabel: "3.4 KB",
      modified: "Today 19:40",
      modifiedOrder: 95,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
      snippet: [
        "- [x] Hot-reload NSH preview shell",
        "- [x] Replace Unicode placeholders with Owl SVG icons",
        "- [x] Night Owl + 10 theme families",
        "- [x] Resizable splitters & Bottom Task Dock",
      ],
    },
  ],

  "C:\\Users\\tx_vi\\Documents": [
    {
      id: "docs-rfc",
      name: "nsh-migration-notes.md",
      kind: "file",
      sizeBytes: 8192,
      sizeLabel: "8.0 KB",
      modified: "Today 15:10",
      modifiedOrder: 92,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
    },
  ],

  "C:\\Users\\tx_vi": [
    {
      id: "hm-desktop",
      name: "Desktop",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 19:40",
      modifiedOrder: 98,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi\\Desktop",
    },
    {
      id: "hm-docs",
      name: "Documents",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 15:10",
      modifiedOrder: 95,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi\\Documents",
    },
    {
      id: "hm-dl",
      name: "Downloads",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 13:15",
      modifiedOrder: 94,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi\\Downloads",
    },
    {
      id: "hm-pic",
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
    {
      id: "hm-mus",
      name: "Music",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Nov 24",
      modifiedOrder: 80,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\tx_vi\\Music",
    },
  ],

  "C:\\Users\\tx_vi\\Pictures": [
    {
      id: "pic-1",
      name: "owl-workspace-shot.png",
      kind: "file",
      sizeBytes: 2840000,
      sizeLabel: "2.7 MB",
      modified: "Today 21:10",
      modifiedOrder: 100,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      dims: "2880 × 1800 px · sRGB",
    },
    {
      id: "pic-2",
      name: "solar-icon-sheet.png",
      kind: "file",
      sizeBytes: 1420000,
      sizeLabel: "1.4 MB",
      modified: "Yesterday",
      modifiedOrder: 90,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      dims: "1920 × 1080 px · RGBA",
    },
  ],

  "C:\\Users\\tx_vi\\Music": [
    {
      id: "mus-1",
      name: "notify-owl.mp3",
      kind: "file",
      sizeBytes: 421888,
      sizeLabel: "412 KB",
      modified: "Nov 24",
      modifiedOrder: 80,
      type: "MPEG Audio",
      extCategory: "audio",
      tag: "MP3",
      dims: "0:14 · 320 kbps · 48 kHz",
    },
  ],

  "trash://": [
    {
      id: "tr-1",
      name: "App.legacy.tsx",
      kind: "file",
      sizeBytes: 38912,
      sizeLabel: "38.0 KB",
      modified: "Today 20:05",
      modifiedOrder: 100,
      type: "TypeScript JSX",
      extCategory: "code",
      tag: "TSX",
      originalPath: "D:\\Projects\\OwlCommander\\app-nsh\\App.tsx",
      deletedAt: "Today 20:05",
    },
    {
      id: "tr-2",
      name: "old-builds-cache.zip",
      kind: "file",
      sizeBytes: 128974848,
      sizeLabel: "123 MB",
      modified: "Yesterday",
      modifiedOrder: 90,
      type: "ZIP Archive",
      extCategory: "archive",
      tag: "ZIP",
      originalPath: "D:\\Projects\\OwlCommander\\dist\\old-builds-cache.zip",
      deletedAt: "Yesterday 21:18",
    },
    {
      id: "tr-3",
      name: "splash-concept-v1.png",
      kind: "file",
      sizeBytes: 3250585,
      sizeLabel: "3.1 MB",
      modified: "Nov 28",
      modifiedOrder: 80,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      originalPath: "C:\\Users\\tx_vi\\Desktop\\splash-concept-v1.png",
      deletedAt: "Nov 28 17:44",
    },
  ],

  "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip": [
    {
      id: "ar-1",
      name: "bin",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Nov 30",
      modifiedOrder: 100,
      type: "Archive Dir",
      extCategory: "folder",
      tag: "DIR",
    },
    {
      id: "ar-2",
      name: "OwlCommander.exe",
      kind: "file",
      sizeBytes: 18454937,
      sizeLabel: "17.6 MB",
      modified: "Nov 30",
      modifiedOrder: 98,
      type: "Executable",
      extCategory: "other",
      tag: "EXE",
    },
    {
      id: "ar-3",
      name: "README.txt",
      kind: "file",
      sizeBytes: 4200,
      sizeLabel: "4.1 KB",
      modified: "Nov 30",
      modifiedOrder: 95,
      type: "Text",
      extCategory: "doc",
      tag: "TXT",
      snippet: [
        "OwlCommander v0.1.0 (Windows x64)",
        "Built with Rust + GPUI / NSH prototype",
        "SHA256 verified release package.",
      ],
    },
    {
      id: "ar-4",
      name: "THIRD_PARTY_NOTICES.md",
      kind: "file",
      sizeBytes: 12400,
      sizeLabel: "12.1 KB",
      modified: "Nov 30",
      modifiedOrder: 92,
      type: "Markdown",
      extCategory: "doc",
      tag: "MD",
    },
  ],

  "sftp://prod-web@10.0.4.18/var/www/owl": [
    {
      id: "sf-1",
      name: "releases",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 18:20",
      modifiedOrder: 100,
      type: "Remote Dir",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
    },
    {
      id: "sf-2",
      name: "latest.json",
      kind: "file",
      sizeBytes: 912,
      sizeLabel: "912 B",
      modified: "Today 18:20",
      modifiedOrder: 98,
      type: "JSON",
      extCategory: "data",
      tag: "JSON",
      permissions: "-rw-r--r--",
      snippet: [
        "{",
        '  "version": "0.1.0",',
        '  "channel": "stable",',
        '  "sha256": "1ee2510e37085b10..."',
        "}",
      ],
    },
    {
      id: "sf-3",
      name: "nginx.conf",
      kind: "file",
      sizeBytes: 3420,
      sizeLabel: "3.3 KB",
      modified: "Nov 29",
      modifiedOrder: 90,
      type: "Config",
      extCategory: "code",
      tag: "CONF",
      permissions: "-rw-r--r--",
    },
  ],
};

export interface PinnedFileItem {
  id: string;
  label: string;
  dirPath: string;
  extCategory: ExtCategory;
  tag: string;
  sizeLabel: string;
}

export interface PinnedFileGroup {
  id: string;
  label: string;
  color?: string;
  items: PinnedFileItem[];
}

export const PINNED_PLACES: PlaceItem[] = [
  { id: "pin-owl", label: "OwlCommander", path: "D:\\Projects\\OwlCommander", icon: "folderFill", color: "#2563eb" },
  { id: "pin-nsh", label: "App NSH", path: "D:\\Projects\\OwlCommander\\app-nsh", icon: "folderFill", color: "#059669" },
  { id: "pin-docs", label: "Docs & Specs", path: "D:\\Projects\\OwlCommander\\docs", icon: "folderFill", color: "#7c3aed" },
];

export const SYSTEM_LOCATIONS: PlaceItem[] = [
  { id: "loc-desktop", label: "Desktop", path: "C:\\Users\\tx_vi\\Desktop", icon: "monitor", color: "#d97706" },
  { id: "loc-home", label: "Home", path: "C:\\Users\\tx_vi", icon: "home", color: "#059669" },
  { id: "loc-downloads", label: "Downloads", path: "C:\\Users\\tx_vi\\Downloads", icon: "download", color: "#2563eb" },
  { id: "loc-documents", label: "Documents", path: "C:\\Users\\tx_vi\\Documents", icon: "fileText", color: "#7c3aed" },
  { id: "loc-pictures", label: "Pictures", path: "C:\\Users\\tx_vi\\Pictures", icon: "image", color: "#0d9488" },
  { id: "loc-music", label: "Music", path: "C:\\Users\\tx_vi\\Music", icon: "music", color: "#9333ea" },
  { id: "loc-trash", label: "Recycle Bin", path: "trash://", icon: "recycleBin", badge: "3", color: "#e11d48" },
];

export const PINNED_FILE_GROUPS: PinnedFileGroup[] = [
  {
    id: "fg-cfg",
    label: "Project Configs",
    items: [
      { id: "pf-agents", label: "AGENTS.md", dirPath: "D:\\Projects\\OwlCommander", extCategory: "doc", tag: "MD", sizeLabel: "6.2 KB" },
      { id: "pf-cargo", label: "Cargo.toml", dirPath: "D:\\Projects\\OwlCommander", extCategory: "data", tag: "TOML", sizeLabel: "2.8 KB" },
      { id: "pf-lock", label: "UPSTREAM_LOCK.json", dirPath: "D:\\Projects\\OwlCommander", extCategory: "data", tag: "JSON", sizeLabel: "1.1 KB" },
    ],
  },
  {
    id: "fg-src",
    label: "Key Sources",
    items: [
      { id: "pf-app", label: "App.tsx", dirPath: "D:\\Projects\\OwlCommander\\app-nsh", extCategory: "code", tag: "TSX", sizeLabel: "16.0 KB" },
      { id: "pf-theme", label: "theme.ts", dirPath: "D:\\Projects\\OwlCommander\\app-nsh\\src", extCategory: "code", tag: "TS", sizeLabel: "9.6 KB" },
      { id: "pf-main", label: "main.rs", dirPath: "D:\\Projects\\OwlCommander\\src", extCategory: "code", tag: "RS", sizeLabel: "1.35 MB" },
    ],
  },
  {
    id: "fg-rel",
    label: "Releases & Docs",
    items: [
      { id: "pf-arch", label: "architecture-spec.pdf", dirPath: "D:\\Projects\\OwlCommander", extCategory: "pdf", tag: "PDF", sizeLabel: "2.4 MB" },
      { id: "pf-zip", label: "owl-v0.1.0.zip", dirPath: "D:\\Projects\\OwlCommander", extCategory: "archive", tag: "ZIP", sizeLabel: "18.4 MB" },
    ],
  },
];

export const PLACES: PlaceItem[] = [...PINNED_PLACES, ...SYSTEM_LOCATIONS];

export const VFS_LOCATIONS: PlaceItem[] = [
  {
    id: "vfs-sftp",
    label: "prod-web (SFTP)",
    path: "sftp://prod-web@10.0.4.18/var/www/owl",
    icon: "remote",
    badge: "SSH",
    color: "#3fd0a8",
  },
  {
    id: "vfs-zip",
    label: "owl-v0.1.0.zip",
    path: "archive://D:/Projects/OwlCommander/owl-v0.1.0.zip",
    icon: "extract",
    badge: "ZIP",
    color: "#c49a77",
  },
];

export const DRIVES: DriveItem[] = [
  { id: "drv-c", label: "System (C:)", path: "C:\\Users\\tx_vi\\Desktop", usedGb: 364, totalGb: 512, freeLabel: "148/512 GB", driveType: "fixed" },
  { id: "drv-d", label: "Projects (D:)", path: "D:\\Projects\\OwlCommander", usedGb: 469, totalGb: 512, freeLabel: "43/512 GB", driveType: "fixed" },
  { id: "drv-e", label: "USB Drive (E:)", path: "D:\\Projects\\OwlCommander\\docs", usedGb: 18, totalGb: 64, freeLabel: "46/64 GB", driveType: "removable" },
];

export const APP_GROUPS: AppGroup[] = [
  {
    id: "grp-dev",
    label: "Utilities",
    items: [
      { id: "app-term", label: "Windows Terminal", target: "wt.exe", icon: "terminal", color: "#059669" },
      { id: "app-ps", label: "PowerShell", target: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", icon: "terminal", color: "#2563eb" },
      { id: "app-notepad", label: "Notepad", target: "C:\\Windows\\System32\\notepad.exe", icon: "fileText", color: "#0891b2" },
    ],
  },
  {
    id: "grp-sys",
    label: "System Tools",
    items: [
      { id: "app-explorer", label: "File Explorer", target: "C:\\Windows\\explorer.exe", icon: "folder", color: "#d97706" },
      { id: "app-cmd", label: "Command Prompt", target: "C:\\Windows\\System32\\cmd.exe", icon: "terminal", color: "#475569" },
    ],
  },
];

export const INITIAL_TASKS: TaskItem[] = [
  {
    id: "task-1",
    title: "Upload owl-v0.1.0.zip → prod-web:/var/www/owl/releases",
    detail: "SFTP · 12.6 MB / 18.4 MB",
    progress: 68,
    speed: "14.2 MB/s",
    eta: "0:01 left",
    status: "running",
  },
  {
    id: "task-2",
    title: "Index & hash D:\\Projects\\OwlCommander\\src",
    detail: "BLAKE3 · 148 / 179 files",
    progress: 83,
    speed: "420 files/s",
    eta: "0:01 left",
    status: "running",
  },
  {
    id: "task-3",
    title: "Extract docs/ui-compare-assets.zip",
    detail: "Completed · 61 SVG assets",
    progress: 100,
    speed: "Done",
    eta: "—",
    status: "done",
  },
];

export function detectProvider(path: string): ProviderKind {
  if (path.startsWith("trash://")) return "trash";
  if (path.startsWith("archive://")) return "archive";
  if (path.startsWith("sftp://") || path.startsWith("ssh://")) return "sftp";
  if (path.startsWith("search://")) return "search";
  return "local";
}

export function joinPath(base: string, name: string): string {
  if (base.startsWith("archive://")) {
    const hasBang = base.includes("!");
    const trimmed = base.replace(/\/+$/, "");
    return hasBang ? `${trimmed}/${name}` : `${trimmed}!/${name}`;
  }
  if (base.startsWith("sftp://") || base.startsWith("ssh://")) {
    return `${base.replace(/\/+$/, "")}/${name}`;
  }
  return `${base.replace(/\\+$/, "")}\\${name}`;
}

export function pathSegments(path: string): { label: string; path: string }[] {
  if (path.startsWith("trash://")) {
    return [{ label: "Recycle Bin", path: "trash://" }];
  }
  if (path.startsWith("search://")) {
    return [{ label: `Search: ${path.slice("search://".length) || "*"}`, path }];
  }
  if (path.startsWith("archive://")) {
    const clean = path.slice("archive://".length);
    const [zipPart, innerPart] = clean.split("!");
    const zipName = zipPart.split(/[\\/]/).filter(Boolean).pop() ?? "Archive";
    const zipRoot = `archive://${zipPart}!`;
    const segs = [{ label: zipName, path: zipRoot }];
    const innerSegs = (innerPart ?? "").split("/").filter(Boolean);
    let acc = "";
    for (const part of innerSegs) {
      acc = acc ? `${acc}/${part}` : part;
      segs.push({ label: part, path: `${zipRoot}/${acc}` });
    }
    return segs;
  }
  if (path.startsWith("sftp://")) {
    const rest = path.slice("sftp://".length);
    const slash = rest.indexOf("/");
    const host = slash >= 0 ? rest.slice(0, slash) : rest;
    const tail = slash >= 0 ? rest.slice(slash).split("/").filter(Boolean) : [];
    const base = `sftp://${host}`;
    const segs = [{ label: base, path: `${base}/` }];
    let acc = "";
    for (const part of tail) {
      acc = `${acc}/${part}`;
      segs.push({ label: part, path: `${base}${acc}` });
    }
    return segs;
  }
  const normalized = path.replace(/\//g, "\\");
  const isUnc = normalized.startsWith("\\\\");
  const parts = normalized.split("\\").filter(Boolean);
  const out: { label: string; path: string }[] = [];
  let acc = "";
  parts.forEach((p, idx) => {
    if (isUnc) {
      acc = idx === 0 ? `\\\\${p}` : `${acc}\\${p}`;
    } else {
      acc = idx === 0 ? `${p}\\` : `${acc.replace(/\\$/, "")}\\${p}`;
    }
    out.push({ label: p, path: acc });
  });
  return out;
}

export function listCrumbMenuDirs(
  segPath: string,
  allDirs: Record<string, FsEntry[]>,
  subdirCache?: Record<string, { name: string; path: string }[]>,
): { header: string; items: { name: string; path: string }[] } {
  const clean = segPath.endsWith(":\\") ? segPath : segPath.replace(/\\$/, "");
  const cached = subdirCache?.[clean] ?? subdirCache?.[segPath];
  if (cached && cached.length > 0) {
    return { header: leafName(clean), items: cached };
  }
  const children = (allDirs[clean] ?? allDirs[segPath] ?? [])
    .filter((e) => e.kind === "folder")
    .map((e) => ({
      name: e.name,
      path: e.targetPath ?? joinPath(clean, e.name),
    }));
  if (children.length > 0) {
    return { header: leafName(clean), items: children };
  }
  const parent = upPath(clean);
  if (parent) {
    const siblings = (allDirs[parent] ?? [])
      .filter((e) => e.kind === "folder")
      .map((e) => ({
        name: e.name,
        path: e.targetPath ?? joinPath(parent, e.name),
      }));
    return { header: leafName(parent), items: siblings };
  }
  return { header: leafName(clean), items: [] };
}

export function upPath(path: string, allowAnyLocal = false): string | null {
  if (path.startsWith("trash://") || path.startsWith("search://")) {
    return allowAnyLocal ? null : "D:\\Projects\\OwlCommander";
  }
  if (path.startsWith("archive://")) {
    const rest = path.slice("archive://".length);
    const [zipPart, innerPart] = rest.split("!");
    const inner = (innerPart ?? "").replace(/^\/+|\/+$/g, "");
    if (!inner) {
      const normZip = zipPart.replace(/\//g, "\\");
      const last = normZip.lastIndexOf("\\");
      if (last > 2) return normZip.slice(0, last);
      if (last === 2) return `${normZip.slice(0, 2)}\\`;
      return allowAnyLocal ? null : "D:\\Projects\\OwlCommander";
    }
    const idx = inner.lastIndexOf("/");
    return idx >= 0
      ? `archive://${zipPart}!/${inner.slice(0, idx)}`
      : `archive://${zipPart}!`;
  }
  if (path.startsWith("sftp://")) {
    const rest = path.slice("sftp://".length);
    const slash = rest.indexOf("/");
    if (slash < 0) return null;
    const host = rest.slice(0, slash);
    const p = rest.slice(slash).replace(/\/+$/, "");
    const last = p.lastIndexOf("/");
    if (last <= 0) return `sftp://${host}/`;
    return `sftp://${host}${p.slice(0, last)}`;
  }
  const normalized = path.replace(/\\+$/, "");
  const last = normalized.lastIndexOf("\\");
  if (last < 0) return null;
  if (last === 2 && normalized[1] === ":") return `${normalized.slice(0, 2)}\\`;
  const parent = normalized.slice(0, last);
  if (allowAnyLocal) return parent;
  return INITIAL_DIRS[parent] ? parent : "D:\\Projects\\OwlCommander";
}

export function leafName(path: string): string {
  if (path.startsWith("trash://")) return "Recycle Bin";
  if (path.startsWith("search://")) return `Search: ${path.slice("search://".length) || "*"}`;
  if (path.startsWith("archive://")) {
    const clean = path.slice("archive://".length).replace(/!\/?$/, "");
    return clean.split(/[\\/]/).filter(Boolean).pop() ?? "Archive";
  }
  if (path.startsWith("sftp://")) {
    const rest = path.slice("sftp://".length).replace(/\/+$/, "");
    const parts = rest.split("/").filter(Boolean);
    return parts.length > 1 ? parts[parts.length - 1] : rest;
  }
  const parts = path.replace(/\\+$/, "").split("\\");
  return parts[parts.length - 1] || path;
}
