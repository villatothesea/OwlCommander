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
  media?: "usb" | "hdd" | "ssd" | "sd" | "cd" | null;
  removable?: boolean;
}

export interface AppShortcut {
  id: string;
  label: string;
  target: string;
  icon: IconName;
  color: string;
  missing?: boolean;
  isDir?: boolean;
}

export interface AppGroup {
  id: string;
  label: string;
  color?: string;
  icon?: IconName;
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

export interface PinnedFileItem {
  id: string;
  label: string;
  dirPath: string;
  path?: string;
  kind?: "file" | "folder" | "app";
  extCategory: ExtCategory;
  tag: string;
  sizeLabel: string;
}

export interface PinnedFileGroup {
  id: string;
  label: string;
  color?: string;
  icon?: IconName;
  sort?: "alpha" | "manual";
  items: PinnedFileItem[];
}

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

export function remoteSchemeOf(path: string): RemoteScheme | null {
  const t = path.trim();
  if (t.startsWith("\\\\") && !t.startsWith("\\\\?\\") && !t.startsWith("\\\\.\\")) return "smb";
  const m = /^([a-zA-Z]+):\/\//.exec(t);
  return m ? (SCHEME_ALIASES[m[1].toLowerCase()] ?? null) : null;
}

export function isRemoteUrl(path: string): boolean {
  const s = remoteSchemeOf(path);
  return s !== null && s !== "smb";
}

export function remoteSchemeLabel(path: string): string {
  const s = remoteSchemeOf(path);
  if (s === "owlpeer") return "OwlPeer";
  return REMOTE_SCHEMES.find((x) => x.scheme === s)?.label ?? "SFTP";
}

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

export function detectProvider(path: string): ProviderKind {
  if (path.startsWith("trash://")) return "trash";
  if (path.startsWith("archive://")) return "archive";
  if (isRemoteUrl(path)) return "sftp";
  if (path.startsWith("search://")) return "search";
  return "local";
}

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

export const OWLPEER_HOST_ID_RE = /^owl_[A-Za-z0-9_-]{12,24}$/;

export function isOwlPeerHostId(raw: string): boolean {
  return OWLPEER_HOST_ID_RE.test(raw.trim());
}

export function owlPeerUrl(hostId: string): string {
  return `owlpeer://${hostId}/`;
}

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
  const parent = upPath(clean, true, allDirs);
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

export function upPath(
  path: string,
  allowAnyLocal = false,
  knownDirs?: Record<string, FsEntry[]>,
): string | null {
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
  if (knownDirs) return knownDirs[parent] ? parent : "D:\\Projects\\OwlCommander";
  return parent;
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
