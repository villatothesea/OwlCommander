import { batch, signal } from "nsh";
import { Application } from "nsh/desktop";
import {
  backend,
  type DiskScanNodeDto,
  type DiskScanProgressDto,
  type DiskScanResultDto,
  type ElevationStatusDto,
  type ProcessDto,
} from "./backend";
import { detectProvider, leafName, upPath } from "./fsTypes";
import { t, tf } from "./lang";
import {
  activePaneId,
  activeWorkspaceTabId,
  addLog,
  backendLive,
  collectProcessSubtreePids,
  currentPath,
  dirs,
  drives,
  ensureMockFixtures,
  flushPersistSettings,
  getPaneState,
  navigatePane,
  paneViewMode,
  paneViewModes,
  pushToast,
  rebuildSearchIndex,
  refreshSearchIndexStatus,
  searchIndexStatus,
  selectEntry,
  setPaneViewMode,
  sysmonHooks,
} from "./state";

// Task Manager
let processTimer: ReturnType<typeof setInterval> | undefined;

/** Refresh live processes every 3 s while any pane shows Task Manager (live only). */
function startProcessPolling() {
  if (processTimer !== undefined || !backendLive()) return;
  processTimer = setInterval(() => {
    if (!Object.values(paneViewModes()).includes("tasks")) {
      clearInterval(processTimer);
      processTimer = undefined;
      return;
    }
    if (!pendingEndTask()) refreshProcesses().catch(() => {});
  }, 3000);
}

export function isProcessPollingActive(): boolean {
  return processTimer !== undefined;
}

export function stopProcessPollingForTest(): void {
  if (processTimer !== undefined) {
    clearInterval(processTimer);
    processTimer = undefined;
  }
}

export const processList = signal<ProcessDto[]>([]);
export const processesLoading = signal<boolean>(false);
/** Process awaiting End Task confirmation. */
export const pendingEndTask = signal<ProcessDto | null>(null);
/** The pending confirmation ends the whole process tree. */
export const pendingEndTree = signal<boolean>(false);
const mockEndedPids = new Set<number>();

/**
 * Task Manager selection per pane. The Inspector (PreviewPane) shows the
 * selected process while the active pane is in Task Manager mode.
 */
export const taskSelectedPids = signal<Record<string, number | null>>({});

export function selectTaskProcess(paneId: string, pid: number | null) {
  taskSelectedPids.update((prev) => ({ ...prev, [paneId]: pid }));
}

/** The process the Inspector should show (active pane in Task Manager mode), else null. */
export function inspectedProcess(): ProcessDto | null {
  const id = activePaneId();
  if (paneViewMode(id) !== "tasks") return null;
  const pid = taskSelectedPids()[id];
  if (pid === null || pid === undefined) return null;
  return processList().find((p) => p.pid === pid) ?? null;
}

/** Descendant count of `pid` in the current (validated) process tree. */
export function processDescendantCount(pid: number): number {
  return Math.max(0, collectProcessSubtreePids(processList(), pid).length - 1);
}

export async function refreshProcesses(): Promise<ProcessDto[]> {
  if (!backendLive()) {
    const m = await ensureMockFixtures();
    processList.set(m.mockProcesses().filter((p) => !mockEndedPids.has(p.pid)));
    return processList();
  }
  processesLoading.set(true);
  try {
    const res = await backend.sysProcesses();
    processList.set(res.processes);
    // The bridge answers the first call at once (no CPU baseline yet);
    // fetch the CPU % sample shortly after instead of blocking the pane.
    if (res.cpuSampled === false) {
      setTimeout(() => {
        refreshProcesses().catch(() => {});
      }, 600);
    }
  } catch (err) {
    pushToast(t("Process list failed"), (err as Error).message, "danger");
  } finally {
    processesLoading.set(false);
  }
  return processList();
}

/**
 * Ask for End Task / End Process Tree confirmation; protected processes are
 * refused up front (the bridge re-checks, including its own ancestors).
 */
export function requestEndTask(p: ProcessDto, tree = false): boolean {
  if (p.critical) {
    pushToast(t("Protected process"), tf("{name} cannot be ended", { name: p.name }), "danger");
    return false;
  }
  pendingEndTree.set(tree);
  pendingEndTask.set(p);
  return true;
}

export function cancelEndTask() {
  pendingEndTask.set(null);
  pendingEndTree.set(false);
}

export async function confirmEndTask(): Promise<boolean> {
  const p = pendingEndTask();
  if (!p) return false;
  const tree = pendingEndTree();
  pendingEndTask.set(null);
  pendingEndTree.set(false);
  if (!backendLive()) {
    const ended = tree
      ? collectProcessSubtreePids(processList(), p.pid).filter(
          (pid) => !processList().find((x) => x.pid === pid)?.critical,
        )
      : [p.pid];
    for (const pid of ended) mockEndedPids.add(pid);
    processList.update((prev) => prev.filter((x) => !ended.includes(x.pid)));
    addLog(`[tasks] ended ${tree ? "tree of " : ""}${p.name} (${p.pid}) [mock]`);
    pushToast(
      tree ? t("Process tree ended") : t("Task ended"),
      tree ? tf("{name} and {n} child processes", { name: p.name, n: ended.length - 1 }) : `${p.name} (${p.pid})`,
      "ok",
    );
    return true;
  }
  try {
    if (tree) {
      const res = await backend.killProcessTree(p.pid, p.name, true);
      addLog(
        `[tasks] ended tree of ${p.name} (${p.pid}): ${res.killed.length} ended, ${res.skipped.length} protected, ${res.failed.length} failed`,
      );
      pushToast(
        t("Process tree ended"),
        tf("{name} and {n} child processes", { name: p.name, n: Math.max(0, res.killed.length - 1) }),
        res.failed.length > 0 ? "danger" : "ok",
      );
    } else {
      await backend.killProcess(p.pid, p.name, true);
      addLog(`[tasks] ended ${p.name} (${p.pid})`);
      pushToast(t("Task ended"), `${p.name} (${p.pid})`, "ok");
    }
    await refreshProcesses();
    return true;
  } catch (err) {
    pushToast(t("End Task failed"), (err as Error).message, "danger");
    return false;
  }
}

/** Switch the pane back to Files at the process binary's folder. */
export function revealProcessLocation(paneId: string, p: ProcessDto): boolean {
  if (!p.exeDir) return false;
  setPaneViewMode(paneId, "files");
  navigatePane(paneId, p.exeDir);
  selectEntry(paneId, p.name);
  return true;
}

// Disk Scanner elevation (decision 0064)
export const elevationStatus = signal<ElevationStatusDto>({
  elevated: false,
  workerAvailable: true,
  workerConnected: false,
  declined: false,
});
/** Mock mode: "elevated" after the user grants the (simulated) UAC prompt. */
let mockElevated = false;
export const elevationBusy = signal<boolean>(false);
/** Packaged single-EXE: confirm restarting the window as administrator. */
export const pendingRelaunchElevated = signal<string | null>(null);

export async function refreshElevationStatus(): Promise<ElevationStatusDto> {
  if (!backendLive()) {
    elevationStatus.update((s) => ({ ...s, workerConnected: mockElevated }));
    return elevationStatus();
  }
  try {
    elevationStatus.set(await backend.elevationStatus());
  } catch {}
  return elevationStatus();
}

/** Drive root (`C:\`) of a scan root, or null for folders/remote paths. */
export function driveRootOf(path: string): string | null {
  const m = /^([A-Za-z]):[\\/]?$/.exec(path.trim());
  return m ? `${m[1].toUpperCase()}:\\` : null;
}

/**
 * "Elevate for WizTree $MFT Speed": start the UAC handle-donation worker and
 * rescan; in a packaged single-EXE build ask to restart as administrator.
 * Only ever called from an explicit click.
 */
export async function elevateForMftScan(paneId: string): Promise<boolean> {
  const st = diskScans()[paneId];
  const root = driveRootOf(st?.result?.root ?? st?.root ?? "") ?? st?.root ?? "";
  if (!backendLive()) {
    mockElevated = true;
    elevationStatus.update((s) => ({ ...s, workerConnected: true, declined: false }));
    addLog("[diskscan] elevated worker connected [mock]");
    if (root) await startDiskScan(paneId, root);
    return true;
  }
  const status = await refreshElevationStatus();
  if (!status.workerAvailable) {
    pendingRelaunchElevated.set(root);
    return false;
  }
  elevationBusy.set(true);
  try {
    elevationStatus.set(await backend.elevateWorker());
    addLog("[diskscan] elevated worker connected (UAC handle donation)");
    if (root) await startDiskScan(paneId, root);
    return true;
  } catch (err) {
    await refreshElevationStatus();
    pushToast(t("Elevation not granted"), (err as Error).message, "danger");
    return false;
  } finally {
    elevationBusy.set(false);
  }
}

/**
 * Search strip "Elevate / MFT Index": start the UAC handle-donation worker
 * (explicit click only), then rebuild the fixed drives through the $MFT so
 * the index carries real sizes / dates and follows the USN journal.
 */
export async function elevateForSearchIndex(): Promise<boolean> {
  if (!backendLive()) {
    mockElevated = true;
    elevationStatus.update((s) => ({ ...s, workerConnected: true, declined: false }));
    addLog("[search-index] elevated worker connected [mock]");
    return true;
  }
  const status = await refreshElevationStatus();
  if (!status.elevated && !status.workerConnected) {
    if (!status.workerAvailable) {
      pushToast(
        t("Elevation not granted"),
        t("Run OwlCommander as administrator to build the MFT index"),
        "info",
      );
      return false;
    }
    elevationBusy.set(true);
    try {
      elevationStatus.set(await backend.elevateWorker());
      addLog("[search-index] elevated worker connected (UAC handle donation)");
    } catch (err) {
      await refreshElevationStatus();
      pushToast(t("Elevation not granted"), (err as Error).message, "danger");
      return false;
    } finally {
      elevationBusy.set(false);
    }
  }
  return rebuildSearchIndex();
}

const ELEVATED_SCAN_KEY = "elevatedScan";

/** Confirmed "Scan as Admin (MFT)": hand off to the waiter, then quit. */
export async function confirmRelaunchElevated(): Promise<boolean> {
  const root = pendingRelaunchElevated();
  pendingRelaunchElevated.set(null);
  if (root === null) return false;
  if (!backendLive()) {
    addLog(`[diskscan] would relaunch elevated for ${root} [mock]`);
    return true;
  }
  try {
    await backend.saveStorage(ELEVATED_SCAN_KEY, { root, at: Date.now() });
    const exePath = (globalThis as { process?: { execPath?: unknown } }).process?.execPath;
    await backend.relaunchElevated(typeof exePath === "string" ? exePath : undefined);
    addLog(`[diskscan] relaunching elevated to scan ${root}`);
    flushPersistSettings();
    backend.shutdown();
    setTimeout(() => {
      try {
        Application.quit();
      } catch {}
    }, 250);
    return true;
  } catch (err) {
    pushToast(t("Elevation not granted"), (err as Error).message, "danger");
    return false;
  }
}

export function cancelRelaunchElevated() {
  pendingRelaunchElevated.set(null);
}

/** After an elevated relaunch, open the Disk Scanner on the stored root. */
export async function resumeElevatedScan() {
  try {
    const saved = await backend.loadStorage<{ root?: string; at?: number } | null>(ELEVATED_SCAN_KEY);
    const v = saved.value;
    if (!v?.root || !v.at) return;
    await backend.saveStorage(ELEVATED_SCAN_KEY, null);
    const status = await refreshElevationStatus();
    if (!status.elevated || Date.now() - v.at > 10 * 60 * 1000) return;
    const paneId = activePaneId();
    paneViewModes.update((prev) => ({ ...prev, [paneId]: "diskscan" }));
    await startDiskScan(paneId, v.root);
  } catch {}
}

// Disk Scanner (treemap)
export interface DiskScanPaneState {
  root: string;
  scanId: string;
  loading: boolean;
  result: DiskScanResultDto | null;
  progress: DiskScanProgressDto | null;
  /** Folder currently shown by the treemap (drill-down position). */
  focusPath: string;
  error?: string;
  /**
   * Items deleted since the `$MFT` index was read (ADR 0067). Replies served
   * from the bridge's volume cache are pruned with them, so browsing the
   * index never brings a deleted item back and no delete re-reads the drive.
   */
  removed?: DiskScanRemoval[];
  /** Frontend stage timers of the last scan (ADR 0069). */
  uiTimings?: DiskScanUiTimings;
}

/** Frontend side of the Disk Scanner stage timers (ADR 0069). */
export interface DiskScanUiTimings {
  /** RPC call -> reply, end to end (bridge work + transport + parse). */
  rpcMs: number;
  /** Applying the reply to the pane state (signal updates). */
  applyMs: number;
  /** Treemap layout + tile plan of the shown folder. */
  layoutMs?: number;
}

const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)} s` : `${Math.round(ms)} ms`);

/**
 * One-line breakdown of where a scan's time went (ADR 0069), e.g.
 * `UAC 2.10 s · open 3 ms · read 1.40 s · decode 380 ms · tree 210 ms ·
 * reply 3 ms · JSON 2 ms · IPC 35 ms · UI 6 ms · layout 1 ms · total 4.12 s`.
 * `IPC` is the RPC time not spent inside the bridge handler.
 */
export function diskScanTimingLine(
  bridge: import("./backend").DiskScanTimingsDto | undefined,
  ui: DiskScanUiTimings | undefined,
): string {
  const b = bridge ?? {};
  const parts: string[] = [];
  const add = (label: string, v: number | undefined, always = false) => {
    if (typeof v === "number" && (always || v > 0)) parts.push(`${label} ${fmtMs(v)}`);
  };
  if (b.cacheHit) parts.push("index");
  // The UAC wait happens inside the volume open; show them apart.
  add("UAC", b.elevateMs);
  add("open", typeof b.openVolumeMs === "number" ? Math.max(0, b.openVolumeMs - (b.elevateMs ?? 0)) : undefined);
  add("read", b.mftReadIoMs);
  add("decode", b.mftDecodeCpuMs);
  add("walk", b.walkMs);
  add("tree", b.treeBuildMs);
  add("reply", b.replyMs);
  add("JSON", b.ipcSerializeMs);
  if (ui) {
    const handler = (b.totalMs ?? 0) + (b.ipcSerializeMs ?? 0);
    add("IPC", Math.max(0, ui.rpcMs - handler), true);
    add("UI", ui.applyMs, true);
    add("layout", ui.layoutMs);
  }
  const total = ui ? ui.rpcMs + ui.applyMs : b.totalMs;
  add("total", total, true);
  return parts.join(" · ");
}

/**
 * DumpingGround's `openVolume` behaviour (ADR 0069): a drive-root scan that
 * is not elevated asks the bridge to start the elevated worker (one UAC
 * prompt) and read the `$MFT`, instead of a ~30-45 s directory walk.
 * Declining is remembered for the session; Elevate stays available.
 */
export function shouldAutoElevate(root: string, opts: { useCache?: boolean } = {}): boolean {
  const st = elevationStatus();
  return (
    !opts.useCache &&
    driveRootOf(root) !== null &&
    !st.elevated &&
    !st.declined &&
    st.workerAvailable !== false
  );
}

export interface DiskScanRemoval {
  path: string;
  sizeBytes: number;
  allocatedBytes: number;
  files: number;
  dirs: number;
}

/**
 * The result came from the bridge's in-memory `$MFT` index (disktree-style
 * browse model, ADR 0067): drill, Up and expand are served from it and only
 * Rescan reads the volume again.
 */
export function diskScanFromIndex(result: DiskScanResultDto | null | undefined): boolean {
  return result?.method === "ntfs-mft";
}

function isUnder(path: string, parent: string): boolean {
  const norm = (x: string) => x.replace(/[\\/]+$/, "").toLowerCase();
  const p = norm(path);
  const q = norm(parent);
  return p === q || p.startsWith(`${q}\\`) || p.startsWith(`${q}/`);
}

/**
 * Copy of `tree` without the removed items: each removal is dropped where it
 * is loaded and its bytes / counts are subtracted from every loaded
 * ancestor, so totals stay consistent without a rescan.
 */
export function applyDiskScanRemovals(tree: DiskScanNodeDto, removed: readonly DiskScanRemoval[]): DiskScanNodeDto {
  let out = tree;
  for (const r of removed) {
    if (!isUnder(r.path, out.path) || samePath(r.path, out.path)) continue;
    out = pruneOne(out, r);
  }
  return out;
}

function pruneOne(node: DiskScanNodeDto, r: DiskScanRemoval): DiskScanNodeDto {
  const sub = (n: DiskScanNodeDto): DiskScanNodeDto => ({
    ...n,
    sizeBytes: Math.max(0, n.sizeBytes - r.sizeBytes),
    allocatedBytes:
      n.allocatedBytes === undefined ? undefined : Math.max(0, n.allocatedBytes - r.allocatedBytes),
    files: n.files === undefined ? undefined : Math.max(0, n.files - r.files),
    dirs: n.dirs === undefined ? undefined : Math.max(0, n.dirs - r.dirs),
    // Labels are re-derived from the bytes by the view.
    sizeLabel: "",
    allocatedLabel: undefined,
  });
  if (!Array.isArray(node.children)) return sub(node);
  const kids: DiskScanNodeDto[] = [];
  for (const c of node.children) {
    if (samePath(c.path, r.path) && !c.aggregate) continue;
    kids.push(c.isDir && !c.aggregate && isUnder(r.path, c.path) ? pruneOne(c, r) : c);
  }
  return { ...sub(node), children: kids };
}

function removalOf(node: DiskScanNodeDto): DiskScanRemoval {
  return {
    path: node.path,
    sizeBytes: node.sizeBytes,
    allocatedBytes: node.allocatedBytes ?? node.sizeBytes,
    files: node.isDir ? (node.files ?? 0) : 1,
    dirs: node.isDir ? (node.dirs ?? 0) + 1 : 0,
  };
}
export const diskScans = signal<Record<string, DiskScanPaneState>>({});

function patchDiskScan(paneId: string, patch: Partial<DiskScanPaneState>) {
  diskScans.update((prev) => {
    const cur = prev[paneId];
    if (!cur) return prev;
    return { ...prev, [paneId]: { ...cur, ...patch } };
  });
}

export function defaultDiskScanRoot(paneId: string): string {
  const pane = getPaneState(paneId);
  const cur = pane ? currentPath(pane) : "";
  if (cur && detectProvider(cur) === "local") return cur;
  return drives()[0]?.path ?? "C:\\";
}

function samePath(a: string, b: string): boolean {
  const norm = (x: string) => x.replace(/[\\/]+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

export function findDiskScanNode(
  node: DiskScanNodeDto | null | undefined,
  path: string,
): DiskScanNodeDto | null {
  if (!node) return null;
  if (node.isDir && samePath(node.path, path)) return node;
  for (const c of node.children ?? []) {
    if (c.isDir && !c.aggregate) {
      const hit = findDiskScanNode(c, path);
      if (hit) return hit;
    }
  }
  return null;
}

function hasActiveScanInTab(tabId: string, paneId: string, scanId: string): boolean {
  if (activeWorkspaceTabId() === tabId) {
    return diskScans()[paneId]?.scanId === scanId;
  }
  return sysmonByTab.get(tabId)?.diskScans[paneId]?.scanId === scanId;
}

function patchDiskScanForTab(
  tabId: string,
  paneId: string,
  scanId: string,
  patch: Partial<DiskScanPaneState>,
): boolean {
  if (activeWorkspaceTabId() === tabId) {
    if (diskScans()[paneId]?.scanId !== scanId) return false;
    patchDiskScan(paneId, patch);
    return true;
  }
  const saved = sysmonByTab.get(tabId);
  const cur = saved?.diskScans[paneId];
  if (!saved || !cur || cur.scanId !== scanId) return false;
  saved.diskScans = { ...saved.diskScans, [paneId]: { ...cur, ...patch } };
  return true;
}

export async function startDiskScan(
  paneId: string,
  root: string,
  focusPath = root,
  opts: { useCache?: boolean; keepPrevious?: boolean } = {},
): Promise<DiskScanResultDto | null> {
  const originTabId = activeWorkspaceTabId();
  const scanId = `disk-scan-${paneId}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  // Removals stay valid only while replies come from the same index.
  const removed = opts.useCache ? (diskScans()[paneId]?.removed ?? []) : [];
  // A drill / Up that needs a new scan keeps the folder on screen until the
  // reply lands (ADR 0072): the treemap stays mounted, so the zoom has a
  // camera to drive and runs from the old view to the new one, and the map
  // never blanks (instant for `$MFT` index browses; a walk shows progress
  // over the old map).
  const prev = opts.keepPrevious ? diskScans()[paneId] : undefined;
  const kept = prev?.result ? prev : undefined;
  diskScans.update((all) => ({
    ...all,
    [paneId]: {
      root,
      scanId,
      loading: true,
      result: kept?.result ?? null,
      progress: null,
      focusPath: kept?.focusPath ?? focusPath,
      removed,
    },
  }));
  const autoElevate = shouldAutoElevate(root, opts);
  if (!backendLive()) {
    const m = await ensureMockFixtures();
    if (autoElevate) {
      mockElevated = true;
      elevationStatus.update((s) => ({ ...s, workerConnected: true }));
    }
    if (!hasActiveScanInTab(originTabId, paneId, scanId)) return null;
    const res = m.mockDiskScan(dirs(), root, scanId, 4, { elevated: mockElevated });
    if (
      !patchDiskScanForTab(originTabId, paneId, scanId, {
        loading: false,
        result: res,
        focusPath,
        uiTimings: { rpcMs: 0, applyMs: 0 },
      })
    ) {
      return null;
    }
    return res;
  }
  try {
    const t0 = Date.now();
    const raw = await backend.diskScanStart({ root, scanId, useCache: opts.useCache, autoElevate });
    const rpcMs = Date.now() - t0;
    if (autoElevate) refreshElevationStatus().catch(() => {});
    if (!hasActiveScanInTab(originTabId, paneId, scanId)) return null;
    const t1 = Date.now();
    const res =
      raw.fromCache && removed.length > 0 ? { ...raw, tree: applyDiskScanRemovals(raw.tree, removed) } : raw;
    const uiTimings: DiskScanUiTimings = { rpcMs, applyMs: Date.now() - t1 };
    if (!patchDiskScanForTab(originTabId, paneId, scanId, { loading: false, result: res, focusPath, uiTimings })) {
      return null;
    }
    addLog(`[diskscan] timings ${root}: ${diskScanTimingLine(res.timings, uiTimings)}`);
    addLog(
      `[diskscan] ${root} -> ${res.totalBytes} bytes in ${res.elapsedMs} ms via ${res.method ?? "fast-scan"}${
        res.fromCache ? " (cached)" : ""
      }${res.fallbackReason ? ` (fallback: ${res.fallbackReason})` : ""}`,
    );
    return res;
  } catch (err) {
    patchDiskScanForTab(originTabId, paneId, scanId, {
      loading: false,
      error: (err as Error).message,
    });
    return null;
  }
}

export function cancelDiskScan(paneId: string) {
  const st = diskScans()[paneId];
  if (!st || !st.loading) return;
  if (backendLive()) {
    backend.diskScanCancel(st.scanId).catch(() => {});
  } else {
    patchDiskScan(paneId, { loading: false });
  }
}

/** Drill into a folder: in-tree when loaded, otherwise re-scan that folder. */
export function drillDiskScan(paneId: string, node: DiskScanNodeDto): boolean {
  if (!node.isDir || node.aggregate) return false;
  const st = diskScans()[paneId];
  if (!st) return false;
  if (node.children === null || node.children === undefined) {
    if (!node.hasChildren) return false;
    // An MFT scan keeps the whole volume in the bridge: drill from cache.
    const cached = st.result?.method === "ntfs-mft";
    startDiskScan(paneId, node.path, node.path, { useCache: cached, keepPrevious: true }).catch(() => {});
    return true;
  }
  patchDiskScan(paneId, { focusPath: node.path });
  return true;
}

/** Copy of `tree` with the folder at `path` given `children` (ADR 0066). */
export function graftDiskScanChildren(
  tree: DiskScanNodeDto,
  path: string,
  children: DiskScanNodeDto[],
): DiskScanNodeDto {
  if (tree.isDir && samePath(tree.path, path)) return { ...tree, children };
  if (!Array.isArray(tree.children)) return tree;
  let changed = false;
  const next = tree.children.map((c) => {
    if (!c.isDir || c.aggregate) return c;
    const g = graftDiskScanChildren(c, path, children);
    if (g !== c) changed = true;
    return g;
  });
  return changed ? { ...tree, children: next } : tree;
}

/**
 * Expand a tree folder that lies beyond the inlined depth without moving
 * the treemap focus. `$MFT` results load it from the bridge's volume cache;
 * other scans fall back to drilling in.
 */
export async function expandDiskScanNode(paneId: string, node: DiskScanNodeDto): Promise<boolean> {
  const st = diskScans()[paneId];
  if (!st?.result || !node.isDir || node.aggregate || !node.hasChildren) return false;
  if (Array.isArray(node.children)) return true;
  if (!backendLive() || st.result.method !== "ntfs-mft") return drillDiskScan(paneId, node);
  const scanId = `${st.scanId}-expand-${Date.now()}`;
  try {
    const res = await backend.diskScanStart({ root: node.path, scanId, useCache: true });
    const cur = diskScans()[paneId];
    if (!cur?.result || cur.scanId !== st.scanId) return false;
    const sub = cur.removed?.length ? applyDiskScanRemovals(res.tree, cur.removed) : res.tree;
    patchDiskScan(paneId, {
      result: { ...cur.result, tree: graftDiskScanChildren(cur.result.tree, node.path, sub.children ?? []) },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Up one folder. Returns the folder that becomes the focus (the zoom target),
 * or null when there is no parent. Inside the loaded tree it only moves the
 * focus; at the returned root it scans the parent and focuses the parent in
 * the same click (ADR 0072; it used to keep the old folder focused, so the
 * first Up showed the same folder again with no transition).
 */
export function drillUpDiskScan(paneId: string): string | null {
  const st = diskScans()[paneId];
  if (!st?.result) return null;
  if (!samePath(st.focusPath, st.result.root)) {
    const parent = upPath(st.focusPath);
    if (!parent) return null;
    patchDiskScan(paneId, { focusPath: parent });
    return parent;
  }
  const parentRoot = upPath(st.result.root);
  if (!parentRoot) return null;
  // Above the returned root: an `$MFT` result is browsed from the bridge's
  // index (instant) instead of re-reading the whole volume.
  const cached = diskScanFromIndex(st.result);
  startDiskScan(paneId, parentRoot, parentRoot, { useCache: cached, keepPrevious: true }).catch(() => {});
  return parentRoot;
}

export function openDiskScanNodeInFiles(paneId: string, node: DiskScanNodeDto) {
  setPaneViewMode(paneId, "files");
  if (node.isDir && !node.aggregate) {
    navigatePane(paneId, node.path);
  } else {
    const parent = upPath(node.path) ?? node.path;
    navigatePane(paneId, parent);
    selectEntry(paneId, node.name);
  }
}

/**
 * Recycle / delete a treemap node. Live mode goes through `ops.delete`
 * (BridgeDispatcher) exactly like a file pane; the caller has already shown
 * the confirmation, so `confirmed` is true.
 */
export async function deleteDiskScanNode(
  paneId: string,
  node: DiskScanNodeDto,
  permanent: boolean,
): Promise<boolean> {
  const st = diskScans()[paneId];
  if (!st?.result || node.aggregate) return false;
  if (!backendLive()) {
    const parent = upPath(node.path);
    if (!parent) return false;
    dirs.update((prev) => ({
      ...prev,
      [parent]: (prev[parent] ?? []).filter((e) => e.name !== node.name),
    }));
    addLog(`[diskscan] ${permanent ? "deleted" : "recycled"} ${node.path} [mock]`);
  } else {
    try {
      await backend.deleteItems([node.path], permanent, true);
    } catch (err) {
      pushToast(t("Delete failed"), (err as Error).message, "danger");
      return false;
    }
  }
  pushToast(permanent ? t("Deleted permanently") : t("Moved to Recycle Bin"), node.name, "ok");
  const cur = diskScans()[paneId];
  if (cur?.result && diskScanFromIndex(cur.result)) {
    // `$MFT` results: prune the tree in place and remember the removal for
    // later cache-served replies; a volume re-read takes seconds (ADR 0067).
    const removal = removalOf(node);
    patchDiskScan(paneId, {
      result: { ...cur.result, tree: applyDiskScanRemovals(cur.result.tree, [removal]) },
      removed: [...(cur.removed ?? []), removal],
    });
    return true;
  }
  await startDiskScan(paneId, st.result.root, st.focusPath);
  return true;
}


const sysmonByTab = new Map<
  string,
  {
    taskSelectedPids: Record<string, number | null>;
    diskScans: Record<string, DiskScanPaneState>;
  }
>();

export function sysmonCachedTabIds(): string[] {
  return [...sysmonByTab.keys()];
}

export function sysmonHooksOnTasks() {
  refreshProcesses().catch(() => {});
  startProcessPolling();
}

export function sysmonHooksOnEnterDiskScan(paneId: string) {
  if (!diskScans()[paneId]) {
    startDiskScan(paneId, defaultDiskScanRoot(paneId)).catch(() => {});
  }
}

sysmonHooks.onEnterTasks = sysmonHooksOnTasks;
sysmonHooks.onEnterDiskScan = sysmonHooksOnEnterDiskScan;
sysmonHooks.onDiskProgress = (ev) => {
  for (const [paneId, st] of Object.entries(diskScans())) {
    if (st.scanId === ev.scanId && st.loading) {
      patchDiskScan(paneId, { progress: ev });
      return;
    }
  }
  for (const saved of sysmonByTab.values()) {
    for (const [paneId, st] of Object.entries(saved.diskScans)) {
      if (st.scanId === ev.scanId && st.loading) {
        saved.diskScans = { ...saved.diskScans, [paneId]: { ...st, progress: ev } };
        return;
      }
    }
  }
};
sysmonHooks.onHydrateMockProcesses = (procs) => {
  if (processList().length === 0) processList.set(procs);
};
sysmonHooks.onSwapWorkspaceTab = (prevTabId, nextTabId) => {
  if (prevTabId && prevTabId !== nextTabId) {
    sysmonByTab.set(prevTabId, {
      taskSelectedPids: { ...taskSelectedPids() },
      diskScans: { ...diskScans() },
    });
  }
  const saved = sysmonByTab.get(nextTabId);
  batch(() => {
    taskSelectedPids.set(saved ? { ...saved.taskSelectedPids } : {});
    diskScans.set(saved ? { ...saved.diskScans } : {});
  });
};
sysmonHooks.onCloneWorkspaceTab = (srcTabId, dstTabId) => {
  const srcLive = srcTabId === activeWorkspaceTabId();
  const srcPids = srcLive ? taskSelectedPids() : sysmonByTab.get(srcTabId)?.taskSelectedPids;
  const srcScans = srcLive ? diskScans() : sysmonByTab.get(srcTabId)?.diskScans;
  const clonedScans: Record<string, DiskScanPaneState> = {};
  if (srcScans) {
    for (const [pid, st] of Object.entries(srcScans)) {
      if (!st.result && st.loading) continue;
      clonedScans[pid] = {
        ...st,
        loading: false,
        progress: null,
        removed: st.removed ? [...st.removed] : undefined,
      };
    }
  }
  sysmonByTab.set(dstTabId, {
    taskSelectedPids: srcPids ? { ...srcPids } : {},
    diskScans: clonedScans,
  });
};
sysmonHooks.onResetWorkspaceTabs = () => {
  sysmonByTab.clear();
  batch(() => {
    taskSelectedPids.set({});
    diskScans.set({});
  });
};
sysmonHooks.onCloseWorkspaceTab = (tabId) => {
  sysmonByTab.delete(tabId);
};
