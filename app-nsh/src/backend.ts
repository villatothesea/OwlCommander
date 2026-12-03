/**
 * Typed NDJSON IPC client for OwlCommander's headless Rust backend (`owl-bridge.exe`).
 *
 * - On real Windows desktop hosts (`nsh run` or packaged `OwlCommander.exe`), spawns
 *   `owl-bridge.exe` over stdin/stdout pipes and streams responses + push events
 *   (`watch.changed`, `task.update`, `shell.output`).
 * - In headless `nsh test` runs (where `process.dataDir` is null or spawn is
 *   unavailable, or when `OWL_MOCK=1`), falls back transparently to mock mode so
 *   automated UI tests stay fast, deterministic, and offline-safe.
 */

import process from "process";
import type { ChildProcess } from "process";
import type { DriveItem, ExtCategory, FsEntry, PlaceItem } from "./mockFs";

export interface BackendFsEntryDto {
  id: string;
  name: string;
  kind: "folder" | "file";
  sizeBytes: number;
  sizeLabel: string;
  modified: string;
  modifiedOrder: number;
  created: string;
  createdOrder: number;
  ext: string;
  attributes: string;
  typeLabel: string;
  extCategory: string;
  tag: string;
  hidden: boolean;
  targetPath?: string;
  originalPath?: string;
  deletedAt?: string;
  binPath?: string;
  permissions?: string;
  snippet?: string[];
  dims?: string;
  isSymlink: boolean;
}

export interface ListDirResult {
  path: string;
  provider: "local" | "trash" | "archive" | "sftp";
  entries: BackendFsEntryDto[];
  deleteCapability: "recycle" | "permanent" | "unsupported";
  deleteReason?: string;
}

export interface PreviewResult {
  path: string;
  kind: "text" | "image" | "archive" | "hex" | "folder" | "binary" | "error";
  lines?: string[];
  fullText?: string;
  truncated: boolean;
  totalBytes: number;
  imageSrc?: string;
  dims?: string;
  archiveEntries?: string[];
  message?: string;
}

export interface ConflictItemDto {
  name: string;
  sourcePath: string;
  targetPath: string;
  sourceSize: number;
  targetSize: number;
  sourceModified: string;
  targetModified: string;
}

export interface OpenWithAppDto {
  name: string;
  progId?: string;
  invokeName: string;
  iconUri?: string;
  isDefault: boolean;
}

export interface UpdateCheckDto {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  installMode: "installer" | "portable" | string;
  assetKind: "installer-exe" | "portable-zip" | string;
  assetUrl: string;
  assetSize: number;
  sha256Url?: string | null;
  installerUrl?: string | null;
  portableZipUrl?: string | null;
}

export interface UpdateApplyDto {
  started: boolean;
  restartRequired: boolean;
  installMode: "installer" | "portable" | string;
  version: string;
  assetPath: string;
}

export interface ChecksumRowDto {
  name: string;
  path: string;
  hash: string;
  status: "ok" | "mismatch" | "missing" | "error";
  expected?: string;
}

export interface SyncRowDto {
  relPath: string;
  leftSize: string;
  rightSize: string;
  leftBytes: number;
  rightBytes: number;
  action: "copy_right" | "copy_left" | "equal" | "conflict";
  leftPath: string;
  rightPath: string;
}

export interface DiffLineDto {
  ln: number;
  kind: "eq" | "add" | "del" | "mod";
  left: string;
  right: string;
}

export interface SearchHitDto {
  name: string;
  path: string;
  dirPath: string;
  isDir: boolean;
  sizeBytes: number;
  sizeLabel: string;
  typeLabel: string;
  modified?: string;
  line?: string;
  group?: number;
}

export interface RemoteBookmarkDto {
  id: string;
  label: string;
  host: string;
  port: number;
  user: string;
  remotePath: string;
  keyPath: string;
}

export interface TaskUpdateDto {
  id: string;
  title: string;
  detail: string;
  progress: number;
  speed: string;
  eta: string;
  status: "running" | "paused" | "done" | "cancelled" | "failed";
}

export interface WatchChangedEvent {
  paneId: string;
  path: string;
  revision: number;
}

export interface ShellOutputEvent {
  runId: string;
  stream: "stdout" | "stderr";
  line: string;
}

export interface DependencyStatusDto {
  id: string;
  name: string;
  purpose: string;
  available: boolean;
  resolvedPath?: string;
  version?: string;
  hint: string;
}

export interface YaziMgrConfigDto {
  showHidden: boolean;
  sortDirFirst: boolean;
  sortBy: string;
  sortReverse: boolean;
  linemode: string;
}

export interface LegacyImportSummaryDto {
  found: boolean;
  sourceDir?: string | null;
  alreadyImported: boolean;
  hasAppSettings: boolean;
  hasSession: boolean;
  hasYaziToml: boolean;
  hasKeymapToml: boolean;
  hasSearches: boolean;
  importedTabs: number;
  importedPlaces: number;
  importedFileGroups: number;
  importedAppGroups: number;
  importedMenuItems: number;
  importedSearches: number;
  language?: string | null;
}

export interface LegacyImportPayloadDto {
  summary: LegacyImportSummaryDto;
  settings: Record<string, any> | null;
  session: Record<string, any> | null;
  yaziMgr?: YaziMgrConfigDto | null;
  searches: { q: string; mode?: number; scope?: string; ts?: number }[];
}

export interface BridgePingResult {
  version: string;
  pid: number;
  arch?: string;
  os?: string;
  staBroker?: string;
  systemColorMode?: "dark" | "light";
  cwd?: string;
  home?: string;
  configDir: string;
  yaziTomlPath?: string;
  keymapPath?: string;
}

export function dtoToFsEntry(d: BackendFsEntryDto): FsEntry {
  const validCats: ExtCategory[] = [
    "folder",
    "app",
    "sys",
    "link",
    "code",
    "script",
    "doc",
    "sheet",
    "slide",
    "text",
    "data",
    "pdf",
    "image",
    "design",
    "video",
    "audio",
    "archive",
    "disc",
    "font",
    "other",
  ];
  const extCategory: ExtCategory = validCats.includes(d.extCategory as ExtCategory)
    ? (d.extCategory as ExtCategory)
    : "other";
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    sizeBytes: d.sizeBytes,
    sizeLabel: d.sizeLabel,
    modified: d.modified,
    modifiedOrder: d.modifiedOrder,
    created: d.created,
    createdOrder: d.createdOrder,
    ext: d.ext,
    attributes: d.attributes,
    type: d.typeLabel,
    extCategory,
    tag: d.tag,
    hidden: d.hidden,
    targetPath: d.targetPath,
    originalPath: d.originalPath,
    deletedAt: d.deletedAt,
    binPath: d.binPath,
    permissions: d.permissions,
    snippet: d.snippet,
    dims: d.dims,
    isSymlink: d.isSymlink,
  };
}

interface PendingCall {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

type EventHandler = (data: any) => void;

function fileUrlToWinPath(urlStr: string): string | null {
  try {
    if (!urlStr.startsWith("file://")) return null;
    let p = decodeURIComponent(urlStr.replace(/^file:\/\//, ""));
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p.replace(/\//g, "\\");
  } catch {
    return null;
  }
}

function appDirFromMeta(): string | null {
  try {
    const u = import.meta?.url;
    if (!u) return null;
    const full = fileUrlToWinPath(u);
    if (!full) return null;
    // src/backend.ts -> parent is src -> parent is app-nsh (or bundle root)
    const parts = full.split("\\");
    parts.pop(); // filename
    if (parts[parts.length - 1]?.toLowerCase() === "src") {
      parts.pop();
    }
    return parts.join("\\");
  } catch {
    return null;
  }
}

export function candidateBridgePaths(execPathOverride?: string): string[] {
  const out: string[] = [];
  try {
    const envPath = process.env?.OWL_BRIDGE_PATH;
    if (envPath) out.push(envPath);
  } catch {}

  try {
    const rawExec =
      execPathOverride ??
      (typeof process !== "undefined"
        ? (process as { execPath?: unknown })?.execPath
        : undefined);
    if (rawExec && typeof rawExec === "string") {
      const normExec = rawExec.replace(/\//g, "\\");
      const execDir = normExec.replace(/\\[^\\]+$/, "");
      if (execDir && execDir !== normExec) {
        out.push(`${execDir}\\owl-bridge.exe`);
        out.push(`${execDir}\\bin\\owl-bridge.exe`);
      }
    }
  } catch {}

  const appDir = appDirFromMeta();
  if (appDir) {
    out.push(`${appDir}\\owl-bridge.exe`);
    out.push(`${appDir}\\bin\\owl-bridge.exe`);
    out.push(`${appDir}\\assets\\bin\\owl-bridge.exe`);
    const parent = appDir.replace(/\\[^\\]+$/, "");
    if (parent && parent !== appDir) {
      out.push(`${parent}\\target\\release\\owl-bridge.exe`);
      out.push(`${parent}\\target\\debug\\owl-bridge.exe`);
    }
  }
  out.push("owl-bridge.exe");
  out.push("D:\\Programs\\OwlCommander\\owl-bridge.exe");
  out.push("D:\\MyWords\\VibeCoding\\DuckCommander\\app-nsh\\bin\\owl-bridge.exe");
  out.push("D:\\MyWords\\VibeCoding\\DuckCommander\\target\\release\\owl-bridge.exe");
  out.push("D:\\MyWords\\VibeCoding\\DuckCommander\\target\\debug\\owl-bridge.exe");
  return [...new Set(out)];
}

export function candidateIconPaths(): string[] {
  const out: string[] = [];
  const appDir = appDirFromMeta();
  if (appDir) {
    out.push(`${appDir}\\assets\\owl-logo.ico`);
    out.push(`${appDir}\\owl-logo.ico`);
  }
  out.push("D:\\MyWords\\VibeCoding\\DuckCommander\\app-nsh\\assets\\owl-logo.ico");
  return [...new Set(out)];
}

class OwlBackendClient {
  private child: ChildProcess | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private listeners = new Map<string, Set<EventHandler>>();
  private connected = false;
  private initAttempted = false;
  private mockOnly = false;
  private bridgePath = "";

  isLive(): boolean {
    return this.connected && this.child !== null && !this.mockOnly;
  }

  isMockMode(): boolean {
    return !this.isLive();
  }

  resolvedPath(): string {
    return this.bridgePath;
  }

  on(event: string, handler: EventHandler): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  private dispatchEvent(event: string, data: any) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const h of set) {
      try {
        h(data);
      } catch {}
    }
  }

  /**
   * Attempts to start `owl-bridge.exe` and verify connectivity with `bridge.ping`.
   * Returns `true` when real Rust backend is online, `false` in headless/mock mode.
   */
  async connect(): Promise<boolean> {
    if (this.connected) return true;
    if (this.initAttempted) return false;
    this.initAttempted = true;

    try {
      if (process.platform !== "windows") {
        console.warn("[owl-bridge] mock mode: platform=", process.platform);
        this.mockOnly = true;
        return false;
      }
      const env = process.env ?? {};
      if (env.OWL_MOCK === "1" || env.NSH_TEST === "1") {
        this.mockOnly = true;
        return false;
      }
      // In `nsh test` headless harness, `process.dataDir` is null.
      if (!process.dataDir) {
        this.mockOnly = true;
        return false;
      }
    } catch (e) {
      console.warn("[owl-bridge] init check threw:", String(e));
      this.mockOnly = true;
      return false;
    }

    const candidates = candidateBridgePaths();
    console.log("[owl-bridge] dataDir=", process.dataDir, "trying candidates:", candidates.join(" | "));
    for (const candidate of candidates) {
      const ok = await this.trySpawn(candidate);
      if (ok) {
        this.bridgePath = candidate;
        this.connected = true;
        console.log("[owl-bridge] connected:", candidate);
        return true;
      }
    }

    console.warn("[owl-bridge] all candidates failed, falling back to mock mode");
    this.mockOnly = true;
    return false;
  }

  private async trySpawn(exePath: string): Promise<boolean> {
    let proc: ChildProcess | null = null;
    try {
      proc = process.spawn(exePath, [], {
        stdin: "pipe",
        lines: true,
      });
    } catch (e: any) {
      console.warn("[owl-bridge] spawn failed for", exePath, "->", e?.code ?? "", String(e));
      return false;
    }

    this.child = proc;
    proc.on("stdout", (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed);
        if (typeof msg.event === "string") {
          this.dispatchEvent(msg.event, msg.data);
          return;
        }
        if (typeof msg.id === "number") {
          const call = this.pending.get(msg.id);
          if (call) {
            this.pending.delete(msg.id);
            if (msg.ok) {
              call.resolve(msg.result);
            } else {
              call.reject(new Error(msg.error ?? "Backend error"));
            }
          }
        }
      } catch {}
    });

    proc.on("exit", () => {
      if (this.child === proc) {
        this.child = null;
        this.connected = false;
        for (const [, p] of this.pending) {
          p.reject(new Error("owl-bridge exited"));
        }
        this.pending.clear();
      }
    });

    try {
      await Promise.race([
        this.rawCall("bridge.ping", {}),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("bridge ping timeout")), 2000),
        ),
      ]);
      return true;
    } catch {
      try {
        proc.kill();
      } catch {}
      if (this.child === proc) this.child = null;
      return false;
    }
  }

  private rawCall<T = any>(method: string, params: Record<string, any>): Promise<T> {
    if (!this.child) {
      return Promise.reject(new Error("owl-bridge not connected"));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params }) + "\n";
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.child!.write(payload);
      } catch (e) {
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  async call<T = any>(method: string, params: Record<string, any> = {}): Promise<T> {
    if (!this.connected) {
      throw new Error("owl-bridge offline");
    }
    return this.rawCall<T>(method, params);
  }

  shutdown() {
    if (this.child) {
      try {
        this.child.end();
        this.child.kill();
      } catch {}
      this.child = null;
      this.connected = false;
    }
  }

  // --- Typed Convenience Methods ---

  ping() {
    return this.call<BridgePingResult>("bridge.ping");
  }

  checkDeps() {
    return this.call<{ items: DependencyStatusDto[] }>("deps.check");
  }

  getIcon(path: string, isDir: boolean, size = 64) {
    return this.call<{ uri: string | null; accent?: string | null }>(
      "icon.get",
      { path, isDir, size },
    );
  }

  getIconsBatch(items: { key: string; path: string; isDir: boolean; size?: number }[]) {
    return this.call<{
      icons: Record<string, string>;
      accents?: Record<string, string>;
    }>("icon.batch", { items });
  }

  dirSize(paths: string[], scope: "folder" | "selection" = "folder") {
    return this.call<{
      bytes: number;
      files: number;
      truncated: boolean;
      cancelled: boolean;
    }>("fs.dirSize", { paths, scope });
  }

  getSystemTheme() {
    return this.call<{ mode: "dark" | "light" }>("system.theme", {});
  }

  openConfigDir() {
    return this.call<{ opened: boolean; path: string }>("config.openDir");
  }

  openKeymap(reveal = false) {
    return this.call<{ opened: boolean; path: string }>("config.openKeymap", {
      reveal,
    });
  }

  loadYaziMgrConfig() {
    return this.call<YaziMgrConfigDto>("config.yazi.load");
  }

  saveYaziMgrConfig(cfg: YaziMgrConfigDto) {
    return this.call<{ saved: boolean; path: string }>("config.yazi.save", cfg);
  }

  importLegacyConfig(path?: string, force = false) {
    return this.call<LegacyImportPayloadDto>("config.importLegacy", {
      path,
      force,
    });
  }

  listDrives() {
    return this.call<DriveItem[]>("fs.drives");
  }

  listPlaces() {
    return this.call<PlaceItem[]>("fs.places");
  }

  listDir(path: string, keyPath?: string) {
    return this.call<ListDirResult>("fs.list", { path, keyPath });
  }

  listSubdirs(path: string) {
    return this.call<{ items: { name: string; path: string }[] }>("fs.subdirs", {
      path,
    });
  }

  watchPane(paneId: string, path: string) {
    return this.call("fs.watch", { paneId, path });
  }

  checkConflicts(sources: string[], destDir: string) {
    return this.call<ConflictItemDto[]>("ops.checkConflicts", {
      sources,
      destDir,
    });
  }

  copyItems(
    sources: string[],
    destDir: string,
    conflictPolicy: "rename" | "replace" | "skip" = "rename",
  ) {
    return this.call<{
      taskId: number;
      count: number;
      canUndo: boolean;
      canRedo: boolean;
    }>("ops.copy", { sources, destDir, conflictPolicy });
  }

  moveItems(
    sources: string[],
    destDir: string,
    conflictPolicy: "rename" | "replace" | "skip" = "rename",
  ) {
    return this.call<{
      taskId: number;
      count: number;
      canUndo: boolean;
      canRedo: boolean;
    }>("ops.move", { sources, destDir, conflictPolicy });
  }

  renameItem(source: string, newName: string) {
    return this.call<{ taskId: number; canUndo: boolean; canRedo: boolean }>(
      "ops.rename",
      { source, newName },
    );
  }

  bulkRename(pairs: { source: string; newName: string }[]) {
    return this.call<{ renamed: number; canUndo: boolean; canRedo: boolean }>(
      "ops.bulkRename",
      { pairs },
    );
  }

  deleteItems(sources: string[], permanent: boolean, confirmed: boolean) {
    return this.call<{ taskId: number; count: number; permanent: boolean }>(
      "ops.delete",
      { sources, permanent, confirmed },
    );
  }

  createItems(dirPath: string, names: string[], isFolder: boolean) {
    return this.call<{ created: string[]; canUndo: boolean; canRedo: boolean }>(
      "ops.create",
      { dirPath, names, isFolder },
    );
  }

  createLink(
    source: string,
    destDir: string,
    linkName: string,
    kind: "symlink" | "hardlink" | "relative",
  ) {
    return this.call<{ taskId: number; canUndo: boolean; canRedo: boolean }>(
      "ops.link",
      { source, destDir, linkName, kind },
    );
  }

  undo() {
    return this.call<{ message: string; canUndo: boolean; canRedo: boolean }>(
      "ops.undo",
    );
  }

  redo() {
    return this.call<{ message: string; canUndo: boolean; canRedo: boolean }>(
      "ops.redo",
    );
  }

  cancelTask(taskId: string) {
    return this.call<{ cancelled: boolean }>("task.cancel", { taskId });
  }

  restoreTrash(binPaths: string[]) {
    return this.call<{ restored: number }>("trash.restore", { binPaths });
  }

  purgeTrash(binPaths: string[]) {
    return this.call<{ taskId: number; purged: number }>("trash.purge", {
      binPaths,
      confirmed: true,
    });
  }

  emptyTrash() {
    return this.call<{ emptied: boolean }>("trash.empty", { confirmed: true });
  }

  packArchive(sources: string[], outputPath: string, format: string) {
    return this.call<{ packed: number; outputPath: string }>("archive.pack", {
      sources,
      outputPath,
      format,
    });
  }

  extractArchive(archivePath: string, destDir: string) {
    return this.call<{ extracted: number; destDir: string }>("archive.extract", {
      archivePath,
      destDir,
    });
  }

  readPreview(path: string, limitKb = 256, includeFullText = false) {
    return this.call<PreviewResult>("preview.read", {
      path,
      limitKb,
      includeFullText,
    });
  }

  saveFile(path: string, content: string) {
    return this.call<{ saved: boolean; bytes: number }>("preview.save", {
      path,
      content,
    });
  }

  shellOpen(path: string) {
    return this.call("shell.open", { path });
  }

  shellReveal(path: string) {
    return this.call("shell.reveal", { path });
  }

  shellProperties(path: string) {
    return this.call("shell.properties", { path });
  }

  shellContextMenu(path: string) {
    return this.call("shell.contextMenu", { path });
  }

  checkUpdate() {
    return this.call<UpdateCheckDto>("update.check", {});
  }

  applyUpdate() {
    return this.call<UpdateApplyDto>("update.apply", {});
  }

  openWithList(path: string) {
    return this.call<OpenWithAppDto[]>("shell.openWithList", { path });
  }

  openWithInvoke(
    path: string,
    invokeName: string,
    systemDialog = false,
    progId?: string,
    makeDefault = false,
  ) {
    return this.call("shell.openWithInvoke", {
      path,
      invokeName,
      systemDialog,
      progId,
      makeDefault,
    });
  }

  openTerminal(dir: string, kind: "powershell" | "terminal" = "powershell") {
    return this.call("shell.openTerminal", { dir, kind });
  }

  ejectDrive(path: string) {
    return this.call("shell.ejectDrive", { path });
  }

  setClipboardFiles(paths: string[]) {
    return this.call("clipboard.setFiles", { paths });
  }

  getClipboardFiles() {
    return this.call<{ paths: string[] }>("clipboard.getFiles");
  }

  setClipboardText(text: string) {
    return this.call("clipboard.setText", { text });
  }

  applyWindowIcon(icoPath: string, titleContains = "OwlCommander") {
    return this.call<{ matched: number }>("window.applyIcon", {
      icoPath,
      titleContains,
    });
  }

  testRemote(params: {
    host: string;
    port: number;
    user: string;
    remotePath: string;
    keyPath?: string;
  }) {
    return this.call<{ message: string; url: string }>("remote.test", params);
  }

  listRemoteBookmarks() {
    return this.call<RemoteBookmarkDto[]>("remote.bookmarks.list");
  }

  saveRemoteBookmarks(bookmarks: RemoteBookmarkDto[]) {
    return this.call<{ saved: number }>("remote.bookmarks.save", { bookmarks });
  }

  computeChecksums(paths: string[], algo: string, writeManifestDir?: string) {
    return this.call<{ rows: ChecksumRowDto[]; manifestPath?: string }>(
      "checksums.compute",
      { paths, algo, writeManifestDir },
    );
  }

  verifyChecksums(manifestPath: string, algo?: string) {
    return this.call<{ rows: ChecksumRowDto[] }>("checksums.verify", {
      manifestPath,
      algo,
    });
  }

  syncCompare(leftDir: string, rightDir: string) {
    return this.call<{ rows: SyncRowDto[] }>("sync.compare", {
      leftDir,
      rightDir,
    });
  }

  syncExecute(actions: { source: string; destDir: string }[]) {
    return this.call<{ synced: number }>("sync.execute", { actions });
  }

  diffFiles(leftPath: string, rightPath: string) {
    return this.call<{ lines: DiffLineDto[] }>("diff.compare", {
      leftPath,
      rightPath,
    });
  }

  splitFile(sourcePath: string, partSizeBytes: number) {
    return this.call<{ parts: string[] }>("split.split", {
      sourcePath,
      partSizeBytes,
    });
  }

  combineFiles(firstPartPath: string) {
    return this.call<{ outputPath: string; partsCount: number; crcOk: boolean }>(
      "split.combine",
      { firstPartPath },
    );
  }

  runSearch(params: {
    root?: string;
    roots?: string[];
    query: string;
    searchContent?: boolean;
    useRegex?: boolean;
    caseSensitive?: boolean;
    extensions?: string[];
    minSizeBytes?: number;
    maxSizeBytes?: number;
    modifiedWithinDays?: number;
    maxHits?: number;
    taskId?: string;
  }) {
    return this.call<{ hits: SearchHitDto[]; truncated: boolean; taskId?: string }>(
      "search.run",
      params,
    );
  }

  findDuplicates(params: {
    root: string;
    byName: boolean;
    bySize: boolean;
    byContent: boolean;
    taskId?: string;
  }) {
    return this.call<{ hits: SearchHitDto[]; taskId?: string }>("dupes.find", params);
  }

  execShell(params: {
    command: string;
    cwd: string;
    selectedPaths: string[];
    runId?: string;
  }) {
    return this.call<{ exitCode: number; lines: string[] }>(
      "shell.exec",
      params,
    );
  }

  loadStorage<T = any>(key: string) {
    return this.call<{ value: T | null }>("storage.load", { key });
  }

  saveStorage(key: string, value: any) {
    return this.call<{ saved: boolean; path: string }>("storage.save", {
      key,
      value,
    });
  }
}

export const backend = new OwlBackendClient();
