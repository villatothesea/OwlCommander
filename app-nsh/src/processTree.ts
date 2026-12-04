// Task Manager process tree (decision 0064 §4): pure helpers shared by the
// Tree / List views and the tests. Ported in behaviour (not source) from the
// DumpingGround reference.
import type { ProcessDto } from "./backend";

export type ProcessSortKey =
  | "name"
  | "pid"
  | "cpu"
  | "mem"
  | "private"
  | "threads"
  | "dir";

export type ProcessMetric = "cpu" | "mem" | "private" | "threads";

export interface ProcessAggregate {
  cpu: number;
  mem: number;
  private: number;
  threads: number;
}

export interface ProcessTree {
  /** Root PIDs (in list order). */
  roots: number[];
  /** Validated children per PID. */
  children: Map<number, number[]>;
  /** Validated parent per PID (`null` for roots). */
  parentOf: Map<number, number | null>;
}

export interface ProcessRow {
  p: ProcessDto;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** Tree mode: subtree totals; List mode: the process's own values. */
  agg: ProcessAggregate;
}

/** Folder of an executable path; a file at a drive root yields `C:\`. */
export function processDir(path: string | null | undefined): string {
  if (!path) return "";
  const i = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  if (i < 0) return "";
  const dir = path.slice(0, i);
  return /^[A-Za-z]:$/.test(dir) ? `${dir}\\` : dir;
}

function startedOf(p: ProcessDto): number | null {
  return typeof p.startedMs === "number" && p.startedMs > 0 ? p.startedMs : null;
}

/**
 * Attach each process to its parent only when the link is trustworthy:
 * parent present, PPID ≠ 0 / ≠ PID, parent not `explorer.exe` (shell-launched
 * apps stand as roots), parent not started after the child (recycled PID),
 * and no cycle. Everything else is a root.
 */
export function buildProcessTree(list: ProcessDto[]): ProcessTree {
  const byPid = new Map(list.map((p) => [p.pid, p] as const));
  const parentOf = new Map<number, number | null>();
  const candidate = (p: ProcessDto): number | null => {
    if (!p.ppid || p.ppid === p.pid) return null;
    const parent = byPid.get(p.ppid);
    if (!parent) return null;
    if (parent.name.toLowerCase() === "explorer.exe") return null;
    const ps = startedOf(parent);
    const cs = startedOf(p);
    if (ps !== null && cs !== null && ps > cs) return null;
    return parent.pid;
  };
  for (const p of list) parentOf.set(p.pid, candidate(p));
  // Break cycles: walk up; a revisit detaches the starting process.
  for (const p of list) {
    const seen = new Set<number>([p.pid]);
    let cur = parentOf.get(p.pid) ?? null;
    while (cur !== null) {
      if (seen.has(cur)) {
        parentOf.set(p.pid, null);
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur) ?? null;
    }
  }
  const children = new Map<number, number[]>();
  const roots: number[] = [];
  for (const p of list) {
    const parent = parentOf.get(p.pid) ?? null;
    if (parent === null) {
      roots.push(p.pid);
    } else {
      const kids = children.get(parent);
      if (kids) kids.push(p.pid);
      else children.set(parent, [p.pid]);
    }
  }
  return { roots, children, parentOf };
}

function own(p: ProcessDto): ProcessAggregate {
  return {
    cpu: p.cpuPercent,
    mem: p.workingSetBytes,
    private: p.privateBytes ?? 0,
    threads: p.threads,
  };
}

/** PIDs that have at least one (validated) child: what "Collapse all" folds. */
export function processParentPids(list: ProcessDto[]): number[] {
  return [...buildProcessTree(list).children.keys()];
}

/** Direct (validated) children of `pid`, largest working set first. */
export function processChildren(list: ProcessDto[], pid: number): ProcessDto[] {
  const tree = buildProcessTree(list);
  const byPid = new Map(list.map((p) => [p.pid, p] as const));
  return (tree.children.get(pid) ?? [])
    .map((k) => byPid.get(k)!)
    .filter(Boolean)
    .sort((a, b) => b.workingSetBytes - a.workingSetBytes);
}

/** Subtree totals of CPU %, working set, private bytes and threads. */
export function aggregateProcessTree(
  list: ProcessDto[],
  tree: ProcessTree,
): Map<number, ProcessAggregate> {
  const byPid = new Map(list.map((p) => [p.pid, p] as const));
  const out = new Map<number, ProcessAggregate>();
  const active = new Set<number>();
  const visit = (pid: number): ProcessAggregate => {
    const done = out.get(pid);
    if (done) return done;
    const p = byPid.get(pid);
    if (!p) return { cpu: 0, mem: 0, private: 0, threads: 0 };
    const sum = own(p);
    active.add(pid);
    for (const kid of tree.children.get(pid) ?? []) {
      if (active.has(kid)) continue; // cycle guard
      const k = visit(kid);
      sum.cpu += k.cpu;
      sum.mem += k.mem;
      sum.private += k.private;
      sum.threads += k.threads;
    }
    active.delete(pid);
    sum.cpu = Math.round(sum.cpu * 10) / 10;
    out.set(pid, sum);
    return sum;
  };
  for (const p of list) visit(p.pid);
  return out;
}

/** Number of processes below `pid` in the tree. */
export function processDescendants(tree: ProcessTree, pid: number): number {
  let n = 0;
  const seen = new Set<number>([pid]);
  const stack = [...(tree.children.get(pid) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    n += 1;
    stack.push(...(tree.children.get(cur) ?? []));
  }
  return n;
}

/** PIDs of `pid` and every descendant. */
export function processSubtree(tree: ProcessTree, pid: number): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const stack = [pid];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    out.push(cur);
    stack.push(...(tree.children.get(cur) ?? []));
  }
  return out;
}

function matches(p: ProcessDto, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const hay = `${p.name} ${p.pid} ${p.exePath ?? ""}`.toLowerCase();
  return tokens.every((tok) => hay.includes(tok));
}

function filterTokens(filter: string): string[] {
  return filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function sortValue(p: ProcessDto, a: ProcessAggregate, key: ProcessSortKey): number | string {
  switch (key) {
    case "name":
      return p.name.toLowerCase();
    case "pid":
      return p.pid;
    case "cpu":
      return a.cpu;
    case "mem":
      return a.mem;
    case "private":
      return a.private;
    case "threads":
      return a.threads;
    default:
      return processDir(p.exePath).toLowerCase();
  }
}

function comparator(
  key: ProcessSortKey,
  desc: boolean,
  aggOf: (p: ProcessDto) => ProcessAggregate,
) {
  return (a: ProcessDto, b: ProcessDto) => {
    const va = sortValue(a, aggOf(a), key);
    const vb = sortValue(b, aggOf(b), key);
    const cmp = va < vb ? -1 : va > vb ? 1 : 0;
    // PID tie-break stays ascending so equal rows never jump around.
    return cmp !== 0 ? (desc ? -cmp : cmp) : a.pid - b.pid;
  };
}

/** List view: filter (name / PID / path, multi-token) then sort. */
export function filterSortProcesses(
  list: ProcessDto[],
  filter: string,
  key: ProcessSortKey,
  desc: boolean,
): ProcessDto[] {
  const tokens = filterTokens(filter);
  return list.filter((p) => matches(p, tokens)).sort(comparator(key, desc, own));
}

/**
 * Tree view rows. A filter keeps matches plus their whole ancestor chain and
 * auto-expands those ancestors; siblings sort by the chosen column using
 * subtree aggregates.
 */
export function processTreeRows(
  list: ProcessDto[],
  filter: string,
  key: ProcessSortKey,
  desc: boolean,
  collapsed: ReadonlySet<number>,
): ProcessRow[] {
  const tree = buildProcessTree(list);
  const agg = aggregateProcessTree(list, tree);
  const byPid = new Map(list.map((p) => [p.pid, p] as const));
  const tokens = filterTokens(filter);
  const filtering = tokens.length > 0;
  const keep = new Set<number>();
  const autoOpen = new Set<number>();
  for (const p of list) {
    if (!matches(p, tokens)) continue;
    keep.add(p.pid);
    const seen = new Set<number>([p.pid]);
    let cur = tree.parentOf.get(p.pid) ?? null;
    while (cur !== null && !seen.has(cur)) {
      seen.add(cur);
      keep.add(cur);
      autoOpen.add(cur);
      cur = tree.parentOf.get(cur) ?? null;
    }
  }
  const aggOf = (p: ProcessDto) => agg.get(p.pid) ?? own(p);
  const cmp = comparator(key, desc, aggOf);
  const rows: ProcessRow[] = [];
  const emit = (pids: number[], depth: number, seen: Set<number>) => {
    const items = pids
      .filter((pid) => keep.has(pid) && !seen.has(pid))
      .map((pid) => byPid.get(pid)!)
      .sort(cmp);
    for (const p of items) {
      seen.add(p.pid);
      const kids = (tree.children.get(p.pid) ?? []).filter((k) => keep.has(k));
      const expanded =
        kids.length > 0 && (filtering ? autoOpen.has(p.pid) : !collapsed.has(p.pid));
      rows.push({ p, depth, hasChildren: kids.length > 0, expanded, agg: aggOf(p) });
      if (expanded) emit(kids, depth + 1, seen);
    }
  };
  emit(tree.roots, 0, new Set());
  return rows;
}

/** Top-10 PIDs per metric among visible rows (values > 0 only). */
export function rankProcessColumns(
  rows: ProcessRow[],
  limit = 10,
): Record<ProcessMetric, Set<number>> {
  const metrics: ProcessMetric[] = ["cpu", "mem", "private", "threads"];
  const out = {} as Record<ProcessMetric, Set<number>>;
  for (const m of metrics) {
    out[m] = new Set(
      rows
        .filter((r) => r.agg[m] > 0)
        .sort((a, b) => b.agg[m] - a.agg[m] || a.p.pid - b.p.pid)
        .slice(0, limit)
        .map((r) => r.p.pid),
    );
  }
  return out;
}
