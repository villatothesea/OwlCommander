import type {
  DiskScanNodeDto,
  DiskScanResultDto,
  ProcessDto,
  SearchIndexStatusDto,
  SearchIndexVolumeDto,
  SysTelemetryDto,
} from "./backend";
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
  /** Mock stand-in for the bridge's `PreviewResult.message` (no bridge in mock mode). */
  previewMessage?: string;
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
  /** Physical media from the bus probe (ADR 0075 §7): drives the Removable block pill. */
  media?: "usb" | "hdd" | "ssd" | "sd" | "cd" | null;
  /** True for removable media, including USB/SD-bus disks Windows reports as fixed. */
  removable?: boolean;
}

export interface AppShortcut {
  id: string;
  label: string;
  target: string;
  icon: IconName;
  color: string;
  missing?: boolean;
  /** A folder added to an app group: opening navigates instead of launching. */
  isDir?: boolean;
}

export interface AppGroup {
  id: string;
  label: string;
  color?: string;
  /** Header icon (Solar glyph name); default per kind. */
  icon?: IconName;
  /** Item order: alphabetical (default) or the user's drag order. */
  sort?: "alpha" | "manual";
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
      id: "cu-demo",
      name: "demo",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 21:00",
      modifiedOrder: 100,
      type: "Folder",
      extCategory: "folder",
      tag: "DIR",
      targetPath: "C:\\Users\\demo",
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

  "C:\\Users\\demo\\Downloads": [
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

  "C:\\Users\\demo\\Desktop": [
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

  "C:\\Users\\demo\\Documents": [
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

  "C:\\Users\\demo": [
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
      targetPath: "C:\\Users\\demo\\Desktop",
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
      targetPath: "C:\\Users\\demo\\Documents",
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
      targetPath: "C:\\Users\\demo\\Downloads",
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
      targetPath: "C:\\Users\\demo\\Pictures",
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
      targetPath: "C:\\Users\\demo\\Music",
    },
  ],

  "C:\\Users\\demo\\Pictures": [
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
    {
      id: "pic-3",
      name: "andromeda-3392x5056.png",
      kind: "file",
      sizeBytes: 9856000,
      sizeLabel: "9.4 MB",
      modified: "Nov 12",
      modifiedOrder: 80,
      type: "PNG Image",
      extCategory: "image",
      tag: "PNG",
      dims: "3392 × 5056 px · PNG",
      previewMessage:
        "Image exceeds the 6.0 MB inline preview cap — showing a 1374×2048 preview of the 3392×5056 original",
    },
  ],

  "C:\\Users\\demo\\Music": [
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
      originalPath: "C:\\Users\\demo\\Desktop\\splash-concept-v1.png",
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

  // Deterministic tailcat peer share (MOCK_TAILCAT.peerUrl, ADR 0063).
  "sftp://tailcat@127.0.0.1:50123/": [
    {
      id: "sftp://tailcat@127.0.0.1:50123/Holiday Photos",
      name: "Holiday Photos",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 09:12",
      modifiedOrder: 100,
      type: "Remote Dir",
      extCategory: "folder",
      tag: "DIR",
      permissions: "drwxr-xr-x",
    },
    {
      id: "sftp://tailcat@127.0.0.1:50123/peer-notes.txt",
      name: "peer-notes.txt",
      kind: "file",
      sizeBytes: 1536,
      sizeLabel: "1.5 KB",
      modified: "Today 09:10",
      modifiedOrder: 98,
      type: "Text",
      extCategory: "doc",
      tag: "TXT",
      permissions: "-rw-r--r--",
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
  /** Containing folder (files) or the folder itself (legacy pinned folders). */
  dirPath: string;
  /** Explicit full target path; wins over `dirPath\label` when set. */
  path?: string;
  /** What double-click does: open the file, enter the folder or launch the program. */
  kind?: "file" | "folder" | "app";
  extCategory: ExtCategory;
  tag: string;
  sizeLabel: string;
}

export interface PinnedFileGroup {
  id: string;
  label: string;
  color?: string;
  /** Header icon (Solar glyph name); default per kind. */
  icon?: IconName;
  /** Item order: alphabetical (default) or the user's drag order. */
  sort?: "alpha" | "manual";
  items: PinnedFileItem[];
}

export const PINNED_PLACES: PlaceItem[] = [
  { id: "pin-owl", label: "OwlCommander", path: "D:\\Projects\\OwlCommander", icon: "folderFill", color: "#2563eb" },
  { id: "pin-nsh", label: "App NSH", path: "D:\\Projects\\OwlCommander\\app-nsh", icon: "folderFill", color: "#059669" },
  { id: "pin-docs", label: "Docs & Specs", path: "D:\\Projects\\OwlCommander\\docs", icon: "folderFill", color: "#7c3aed" },
];

export const SYSTEM_LOCATIONS: PlaceItem[] = [
  { id: "loc-desktop", label: "Desktop", path: "C:\\Users\\demo\\Desktop", icon: "monitor", color: "#d97706" },
  { id: "loc-home", label: "Home", path: "C:\\Users\\demo", icon: "home", color: "#059669" },
  { id: "loc-downloads", label: "Downloads", path: "C:\\Users\\demo\\Downloads", icon: "download", color: "#2563eb" },
  { id: "loc-documents", label: "Documents", path: "C:\\Users\\demo\\Documents", icon: "fileText", color: "#7c3aed" },
  { id: "loc-pictures", label: "Pictures", path: "C:\\Users\\demo\\Pictures", icon: "image", color: "#0d9488" },
  { id: "loc-music", label: "Music", path: "C:\\Users\\demo\\Music", icon: "music", color: "#9333ea" },
  { id: "loc-trash", label: "Recycle Bin", path: "trash://", icon: "recycleBin", badge: "3", color: "#e11d48" },
];

export const PINNED_FILE_GROUPS: PinnedFileGroup[] = [
  {
    // The former fixed PINNED block, now an ordinary free group (ADR 0075 §6).
    id: "fg-pinned",
    label: "Pinned",
    icon: "pin",
    items: PINNED_PLACES.map((p) => ({
      id: p.id,
      label: p.label,
      dirPath: p.path,
      path: p.path,
      kind: "folder" as const,
      extCategory: "folder" as const,
      tag: "DIR",
      sizeLabel: "",
    })),
  },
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
  { id: "drv-c", label: "System (C:)", path: "C:\\Users\\demo\\Desktop", usedGb: 364, totalGb: 512, freeLabel: "148/512 GB", driveType: "fixed" },
  { id: "drv-d", label: "Projects (D:)", path: "D:\\Projects\\OwlCommander", usedGb: 469, totalGb: 512, freeLabel: "43/512 GB", driveType: "fixed" },
  { id: "drv-e", label: "USB Drive (E:)", path: "D:\\Projects\\OwlCommander\\docs", usedGb: 18, totalGb: 64, freeLabel: "46/64 GB", driveType: "removable", media: "usb", removable: true },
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
  // "sftp" is the pane provider kind for every remote VFS scheme (ADR 0063).
  if (isRemoteUrl(path)) return "sftp";
  if (path.startsWith("search://")) return "search";
  return "local";
}

// --- Remote schemes (ADR 0063) ---

/** `owlpeer` (ADR 0079) is browsed like any remote URL but is not offered in
 *  the server dialog's protocol list (`REMOTE_SCHEMES`): hosts are paired. */
export type RemoteScheme =
  | "sftp"
  | "ftp"
  | "ftps"
  | "ftpes"
  | "webdav"
  | "webdavs"
  | "smb"
  | "owlpeer";

export const REMOTE_SCHEMES: { scheme: RemoteScheme; label: string; defaultPort: number }[] = [
  { scheme: "sftp", label: "SFTP", defaultPort: 22 },
  { scheme: "ftp", label: "FTP", defaultPort: 21 },
  { scheme: "ftps", label: "FTPS", defaultPort: 990 },
  { scheme: "ftpes", label: "FTPES", defaultPort: 21 },
  { scheme: "webdav", label: "WebDAV", defaultPort: 80 },
  { scheme: "webdavs", label: "WebDAVS", defaultPort: 443 },
  { scheme: "smb", label: "SMB", defaultPort: 445 },
];

const SCHEME_ALIASES: Record<string, RemoteScheme> = {
  sftp: "sftp",
  ssh: "sftp",
  ftp: "ftp",
  ftps: "ftps",
  ftpes: "ftpes",
  webdav: "webdav",
  dav: "webdav",
  webdavs: "webdavs",
  davs: "webdavs",
  smb: "smb",
  cifs: "smb",
  owlpeer: "owlpeer",
};

export function defaultRemotePort(scheme: RemoteScheme): number {
  return REMOTE_SCHEMES.find((s) => s.scheme === scheme)?.defaultPort ?? 22;
}

/** Remote scheme of a location (`\\server\share` UNC → smb), else null. */
export function remoteSchemeOf(path: string): RemoteScheme | null {
  const t = path.trim();
  if (t.startsWith("\\\\") && !t.startsWith("\\\\?\\") && !t.startsWith("\\\\.\\")) return "smb";
  const m = /^([a-zA-Z]+):\/\//.exec(t);
  return m ? (SCHEME_ALIASES[m[1].toLowerCase()] ?? null) : null;
}

/** True for locations served by the remote VFS (SMB is browsed as UNC). */
export function isRemoteUrl(path: string): boolean {
  const s = remoteSchemeOf(path);
  return s !== null && s !== "smb";
}

/** Display label of a location's remote scheme ("SFTP", "FTPES", "WebDAV", …). */
export function remoteSchemeLabel(path: string): string {
  const s = remoteSchemeOf(path);
  if (s === "owlpeer") return "OwlPeer";
  return REMOTE_SCHEMES.find((x) => x.scheme === s)?.label ?? "SFTP";
}

/** `scheme://authority` prefix of a remote URL. */
function remoteBase(path: string): { base: string; tail: string } {
  const idx = path.indexOf("://");
  const rest = path.slice(idx + 3);
  const slash = rest.indexOf("/");
  const authority = slash >= 0 ? rest.slice(0, slash) : rest;
  return {
    base: `${path.slice(0, idx)}://${authority}`,
    tail: slash >= 0 ? rest.slice(slash) : "",
  };
}

/** Pane URL for a connection; default ports are omitted, SMB becomes UNC. */
export function buildRemoteUrl(p: {
  scheme?: string;
  user: string;
  host: string;
  port: number;
  remotePath: string;
}): string {
  const scheme = (SCHEME_ALIASES[(p.scheme || "sftp").toLowerCase()] ?? "sftp") as RemoteScheme;
  const rp = p.remotePath.trim() || "/";
  const path = rp.startsWith("/") ? rp : `/${rp}`;
  const host = p.host.trim();
  if (scheme === "smb") {
    const parts = path.split("/").filter(Boolean);
    return `\\\\${host}${parts.length ? `\\${parts.join("\\")}` : ""}`;
  }
  const port = p.port && p.port !== defaultRemotePort(scheme) ? `:${p.port}` : "";
  const user = p.user.trim() ? `${p.user.trim()}@` : "";
  return `${scheme}://${user}${host}${port}${path}`;
}

/** Deterministic listing for a simulated remote server in mock mode. */
export function mockRemoteListing(url: string): FsEntry[] {
  const remote = isRemoteUrl(url);
  const child = (name: string) =>
    remote ? `${url.replace(/\/+$/, "")}/${name}` : `${url.replace(/\\+$/, "")}\\${name}`;
  return [
    {
      id: child("incoming"),
      name: "incoming",
      kind: "folder",
      sizeBytes: 0,
      sizeLabel: "—",
      modified: "Today 08:00",
      modifiedOrder: 100,
      type: remote ? "Remote Dir" : "File folder",
      extCategory: "folder",
      tag: "DIR",
      permissions: remote ? "drwxr-xr-x" : undefined,
    },
    {
      id: child("README.txt"),
      name: "README.txt",
      kind: "file",
      sizeBytes: 2048,
      sizeLabel: "2.0 KB",
      modified: "Today 07:45",
      modifiedOrder: 95,
      type: "Text",
      extCategory: "doc",
      tag: "TXT",
      permissions: remote ? "-rw-r--r--" : undefined,
    },
  ];
}

/** Deterministic stand-in for `tailcat` in mock mode (ADR 0063). */
export const MOCK_TAILCAT = {
  available: true,
  path: "D:\\Programs\\OwlCommander\\tools\\tailcat.exe",
  shareAddress: "tc7Kq2mVx9PzR4sLw8NbT3yHf6Ju1Dc5Ea0Gk",
  forwardPort: 50123,
  peerUrl: "sftp://tailcat@127.0.0.1:50123/",
  /** This PC's client key (public part) in mock mode. */
  clientKey: "nodekey:5e1f00d7c0ffee0123456789abcdef0123456789abcdef0123456789abcdef",
  /** The app's key folder (a share root may not contain it). */
  keyDir: "D:\\Programs\\OwlCommander\\Data\\tailcat",
  /** Mock key-like files per (lower-case) share root. */
  keyFiles: {
    "d:\\projects\\keys": [".ssh\\id_ed25519", "deploy.private.json"],
  } as Record<string, string[]>,
  /** Mock forwards go through DERP Tokyo after a cold 15 s dial. */
  transport: { kind: "derp" as const, region: { code: "tok", name: "Tokyo" }, path: null },
  dialMs: 15_400,
  diagnostics: { proxyEnv: [] as string[], tunProxy: false },
  /** What the mock "Choose Folder" dialog returns. */
  pickedFolder: "D:\\Projects\\OwlCommander\\docs",
};

// --- OwlPeer (ADR 0079) ---

/** `owl_` + 12..24 URL-safe chars (the bridge uses 16). */
export const OWLPEER_HOST_ID_RE = /^owl_[A-Za-z0-9_-]{12,24}$/;

export function isOwlPeerHostId(raw: string): boolean {
  return OWLPEER_HOST_ID_RE.test(raw.trim());
}

/** Pane URL of a paired host's root (its drives). */
export function owlPeerUrl(hostId: string): string {
  return `owlpeer://${hostId}/`;
}

/** Host id of an `owlpeer://<id>/...` location, else null (offers excluded). */
export function owlPeerHostOf(path: string): string | null {
  const m = /^owlpeer:\/\/([^/?#]+)/i.exec(path.trim());
  if (!m || !isOwlPeerHostId(m[1])) return null;
  return m[1];
}

export interface OwlPeerOffer {
  id: string;
  pub: string;
  direct: string[];
  relay: string;
  token: string;
  name: string;
}

function decodeQueryPart(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

/**
 * Parses a pairing invite
 * `owlpeer://offer?v=1&id=..&pub=..&direct=ip:port,..&relay=..&token=..&name=..`.
 * Returns null unless it names a valid host id, a public key and a token.
 */
export function parseOwlPeerOffer(raw: string): OwlPeerOffer | null {
  const m = /^owlpeer:\/\/offer\/?\?(.*)$/i.exec(raw.trim());
  if (!m) return null;
  const q: Record<string, string> = {};
  for (const part of m[1].split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const k = eq >= 0 ? part.slice(0, eq) : part;
    q[decodeQueryPart(k)] = eq >= 0 ? decodeQueryPart(part.slice(eq + 1)) : "";
  }
  const id = q.id ?? "";
  if (!isOwlPeerHostId(id) || !q.pub || !q.token) return null;
  return {
    id,
    pub: q.pub,
    direct: (q.direct ?? "").split(",").map((d) => d.trim()).filter(Boolean),
    relay: q.relay ?? "",
    token: q.token,
    name: q.name || id,
  };
}

/** Deterministic stand-ins for OwlPeer in mock mode (`nsh test`, web demo). */
export const MOCK_OWLPEER = {
  /** This PC's host identity. */
  hostId: "owl_ThisPcMock0001",
  publicKey: "m0ckThisPcEd25519PublicKeyBase64urlAAAAAAAA",
  hostName: "This PC",
  port: 19427,
  directAddrs: ["192.168.1.5:19427", "100.64.0.2:19427"],
  offerToken: "m0ckOneTimeToken7f3a",
  /** A second machine whose offer pairs in mock mode and whose drives browse. */
  remoteHostId: "owl_MockHost0Peer",
  remoteName: "Studio PC",
  remoteOffer:
    "owlpeer://offer?v=1&id=owl_MockHost0Peer&pub=m0ckStudioEd25519PublicKeyBase64urlBBBBBBBB" +
    "&direct=192.168.1.20:19427,100.64.0.9:19427&relay=wss%3A%2F%2Frelay.example.net" +
    "&token=m0ckStudioToken55&name=Studio%20PC",
};

/** Mock offer URI for this PC's host: relay URLs only, never a relay token. */
export function mockOwlPeerOffer(relayUrls: string[] = [], name = MOCK_OWLPEER.hostName): string {
  const relay = relayUrls.length > 0 ? `&relay=${encodeURIComponent(relayUrls[0])}` : "";
  return (
    `owlpeer://offer?v=1&id=${MOCK_OWLPEER.hostId}&pub=${MOCK_OWLPEER.publicKey}` +
    `&direct=${MOCK_OWLPEER.directAddrs.join(",")}${relay}` +
    `&token=${MOCK_OWLPEER.offerToken}&name=${encodeURIComponent(name)}`
  );
}

/** Mock listing of a paired host: drives at `/`, a small tree under `D:`. */
export function mockOwlPeerListings(hostId: string): Record<string, FsEntry[]> {
  const root = owlPeerUrl(hostId);
  const dir = (parent: string, name: string, modifiedOrder: number): FsEntry => ({
    id: `${parent.replace(/\/+$/, "")}/${name}`,
    name,
    kind: "folder",
    sizeBytes: 0,
    sizeLabel: "—",
    modified: "Today 09:30",
    modifiedOrder,
    type: "Remote Dir",
    extCategory: "folder",
    tag: "DIR",
  });
  const file = (
    parent: string,
    name: string,
    sizeBytes: number,
    sizeLabel: string,
    type: string,
    extCategory: FsEntry["extCategory"],
    tag: string,
  ): FsEntry => ({
    id: `${parent.replace(/\/+$/, "")}/${name}`,
    name,
    kind: "file",
    sizeBytes,
    sizeLabel,
    modified: "Today 09:24",
    modifiedOrder: 96,
    type,
    extCategory,
    tag,
  });
  const c = `${root}C:`;
  const d = `${root}D:`;
  const work = `${d}/Work`;
  return {
    [root]: [dir(root, "C:", 100), dir(root, "D:", 99)],
    [c]: [dir(c, "Users", 100)],
    [d]: [
      dir(d, "Work", 100),
      file(d, "studio-notes.txt", 2048, "2.0 KB", "Text", "doc", "TXT"),
    ],
    [work]: [file(work, "render-plan.md", 4096, "4.0 KB", "Markdown", "doc", "MD")],
  };
}

export function isTailcatAddress(raw: string): boolean {
  return /^tc[A-Za-z0-9._~+/=-]{16,4094}$/.test(raw.trim());
}

export function joinPath(base: string, name: string): string {
  if (base.startsWith("archive://")) {
    const hasBang = base.includes("!");
    const trimmed = base.replace(/\/+$/, "");
    return hasBang ? `${trimmed}/${name}` : `${trimmed}!/${name}`;
  }
  if (isRemoteUrl(base)) {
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
  if (isRemoteUrl(path)) {
    const { base, tail: rawTail } = remoteBase(path);
    const tail = rawTail.split("/").filter(Boolean);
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
  if (isRemoteUrl(path)) {
    const { base, tail } = remoteBase(path);
    const p = tail.replace(/\/+$/, "");
    if (!p) return null;
    const last = p.lastIndexOf("/");
    if (last <= 0) return `${base}/`;
    return `${base}${p.slice(0, last)}`;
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
  if (isRemoteUrl(path)) {
    const rest = path.slice(path.indexOf("://") + 3).replace(/\/+$/, "");
    const parts = rest.split("/").filter(Boolean);
    return parts.length > 1 ? parts[parts.length - 1] : rest;
  }
  const parts = path.replace(/\\+$/, "").split("\\");
  return parts[parts.length - 1] || path;
}

/**
 * Deterministic `search.index_status` for mock mode (`nsh test`, web demo),
 * mirroring the bridge's non-elevated Fast Scan index (decision 0061): one
 * volume per drive letter found in the mock tree, counting every entry.
 */
export function mockSearchIndexStatus(
  tree: Record<string, FsEntry[]>,
  opts: { state?: SearchIndexStatusDto["state"]; lastScanMs?: number } = {},
): SearchIndexStatusDto {
  const perRoot = new Map<string, number>();
  for (const [dirPath, entries] of Object.entries(tree)) {
    const m = dirPath.match(/^([A-Za-z]):/);
    if (!m) continue;
    const root = `${m[1].toUpperCase()}:\\`;
    perRoot.set(root, (perRoot.get(root) ?? 0) + entries.length);
  }
  const lastScanMs = opts.lastScanMs ?? 42;
  const volumes: SearchIndexVolumeDto[] = [...perRoot.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([root, entries]) => ({
      root,
      mode: "fast-scan",
      entries,
      lastScanMs,
      builtAt: 0,
      deniedDirs: 0,
      fallbackReason: "volume handle denied (not elevated)",
    }));
  const state = opts.state ?? (volumes.length > 0 ? "ready" : "empty");
  return {
    state,
    mode: volumes.length > 0 ? "fast-scan" : "none",
    entries: volumes.reduce((n, v) => n + v.entries, 0),
    lastScanMs,
    volumes,
    indexDir: "%LOCALAPPDATA%\\OwlCommander\\search-index-v1",
    building: state === "indexing",
    progress: null,
    lastQueryMs: null,
    lastQuerySource: null,
    lastError: null,
  };
}

// --- System modules (decision 0062): deterministic mock data ---

/** Fixed telemetry for mock mode / `nsh test` (no polling timers). */
export const MOCK_TELEMETRY: SysTelemetryDto = {
  cpuPercent: 12.5,
  cpuCount: 8,
  memUsedBytes: 6 * 1024 ** 3,
  memTotalBytes: 16 * 1024 ** 3,
  memPercent: 37.5,
  diskReadBps: 2 * 1024 ** 2,
  diskWriteBps: 512 * 1024,
  netRxBps: 128 * 1024,
  netTxBps: 32 * 1024,
  sampleMs: 2000,
};

const MOCK_BOOT_MS = 1_780_000_000_000;

function mockProc(
  pid: number,
  ppid: number,
  name: string,
  cpuPercent: number,
  mb: number,
  privateMb: number,
  threads: number,
  exeDir: string | null,
  startedSec: number,
  critical = false,
): ProcessDto {
  const bytes = Math.round(mb * 1024 * 1024);
  return {
    pid,
    ppid,
    name,
    exePath: exeDir ? `${exeDir}\\${name}` : null,
    exeDir,
    threads,
    workingSetBytes: bytes,
    workingSetLabel: `${mb.toFixed(1)} MB`,
    privateBytes: exeDir ? Math.round(privateMb * 1024 * 1024) : null,
    startedMs: MOCK_BOOT_MS + startedSec * 1000,
    cpuPercent,
    accessible: exeDir !== null,
    critical,
  };
}

/**
 * Deterministic process tree for mock mode (decision 0064):
 *
 * ```
 * System (4) ─ csrss.exe (812)            explorer.exe (1024, parent gone)
 * OwlCommander.exe (2048)   ← explorer child, stands as a root
 * Code.exe (3120)           ← explorer child, stands as a root
 *   └ Code.exe (3300) ─ node.exe (3310) ─ cargo.exe (4400) ─ rustc.exe (4410)
 * notepad.exe (5012)        ← explorer child, stands as a root
 * stale.exe (6000)          ← claims Code.exe as parent but started earlier → root
 * ```
 */
export function mockProcesses(): ProcessDto[] {
  const vsc = "C:\\Users\\demo\\AppData\\Local\\Programs\\Microsoft VS Code";
  return [
    mockProc(4, 0, "System", 0.4, 0.1, 0, 210, null, 0, true),
    mockProc(812, 4, "csrss.exe", 0.1, 5.2, 0, 14, null, 2, true),
    mockProc(1024, 900, "explorer.exe", 1.8, 182.4, 120.5, 96, "C:\\Windows", 20),
    mockProc(2048, 1024, "OwlCommander.exe", 3.2, 148.6, 96.2, 42, "D:\\Programs\\OwlCommander", 90),
    mockProc(3120, 1024, "Code.exe", 6.5, 612.3, 540.8, 58, vsc, 60),
    mockProc(3300, 3120, "Code.exe", 2.4, 210.2, 180.4, 24, vsc, 61),
    mockProc(3310, 3300, "node.exe", 1.1, 64.0, 58.3, 12, "C:\\Program Files\\nodejs", 62),
    mockProc(4400, 3310, "cargo.exe", 22.1, 96.0, 80.1, 18, "C:\\Users\\demo\\.cargo\\bin", 100),
    mockProc(4410, 4400, "rustc.exe", 31.7, 420.5, 400.2, 9, "C:\\Users\\demo\\.rustup\\toolchains\\1.98.0\\bin", 101),
    mockProc(5012, 1024, "notepad.exe", 0.0, 14.7, 3.1, 7, "C:\\Windows\\System32", 120),
    mockProc(6000, 3120, "stale.exe", 0.0, 3.0, 1.0, 2, "C:\\Tools", 30),
  ];
}

function mockNodeSize(tree: Record<string, FsEntry[]>, path: string, e: FsEntry): number {
  if (e.kind !== "folder") return e.sizeBytes;
  const child = joinPath(path, e.name);
  const list = tree[child];
  if (!list) return e.sizeBytes;
  return list.reduce((n, c) => n + mockNodeSize(tree, child, c), 0);
}

function mockSizeLabel(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/** Cluster-rounded (4 KiB) allocation estimate. */
function mockAlloc(bytes: number): number {
  return bytes <= 0 ? 0 : Math.ceil(bytes / 4096) * 4096;
}

function mockScanNode(
  tree: Record<string, FsEntry[]>,
  path: string,
  name: string,
  depth: number,
  maxDepth: number,
): DiskScanNodeDto {
  const list = tree[path] ?? [];
  const children = list
    .map((e) => {
      const childPath = joinPath(path, e.name);
      if (e.kind === "folder" && tree[childPath] && depth + 1 < maxDepth) {
        return mockScanNode(tree, childPath, e.name, depth + 1, maxDepth);
      }
      const size = mockNodeSize(tree, path, e);
      const alloc = mockAlloc(size);
      const node: DiskScanNodeDto = {
        name: e.name,
        path: childPath,
        isDir: e.kind === "folder",
        sizeBytes: size,
        sizeLabel: mockSizeLabel(size),
        allocatedBytes: alloc,
        allocatedLabel: mockSizeLabel(alloc),
      };
      if (e.kind === "folder") {
        node.hasChildren = Boolean(tree[childPath]?.length);
        node.children = null;
      }
      return node;
    })
    .sort((a, b) => b.sizeBytes - a.sizeBytes);
  const size = children.reduce((n, c) => n + c.sizeBytes, 0);
  const alloc = children.reduce((n, c) => n + (c.allocatedBytes ?? 0), 0);
  return {
    name,
    path,
    isDir: true,
    sizeBytes: size,
    sizeLabel: mockSizeLabel(size),
    allocatedBytes: alloc,
    allocatedLabel: mockSizeLabel(alloc),
    files: list.filter((e) => e.kind !== "folder").length,
    dirs: list.filter((e) => e.kind === "folder").length,
    hasChildren: children.length > 0,
    children,
  };
}

/** Disk-scan result computed from the mock tree (same shape as the bridge). */
export function mockDiskScan(
  tree: Record<string, FsEntry[]>,
  root: string,
  scanId: string,
  maxDepth = 4,
  opts: { elevated?: boolean } = {},
): DiskScanResultDto {
  const node = mockScanNode(tree, root, root, 0, maxDepth);
  const driveRoot = /^[A-Za-z]:\\?$/.test(root);
  const mft = Boolean(opts.elevated) && driveRoot;
  return {
    scanId,
    root,
    totalBytes: node.sizeBytes,
    files: node.files ?? 0,
    dirs: node.dirs ?? 0,
    deniedDirs: 0,
    elapsedMs: mft ? 840 : 2350,
    cancelled: false,
    method: mft ? "ntfs-mft" : "fast-scan",
    logicalBytes: node.sizeBytes,
    allocatedBytes: node.allocatedBytes ?? node.sizeBytes,
    allocatedEstimated: !mft,
    totalFiles: node.files ?? 0,
    totalDirs: node.dirs ?? 0,
    skipped: 0,
    fallbackReason: mft
      ? null
      : driveRoot
        ? `Access denied to \\\\.\\${root.slice(0, 2).toUpperCase()} (not elevated)`
        : "Folder scan (MFT reads whole volumes)",
    elevated: Boolean(opts.elevated),
    fromCache: false,
    tree: node,
  };
}
