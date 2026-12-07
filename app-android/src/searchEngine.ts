import type { FileCategoryId, FileEntry, SearchSizeFilter, SearchTimeFilter } from "./types";

/**
 * Pure TypeScript search & filter core reused directly from desktop OwlCommander
 * (`app-nsh/src/state.ts::sortEntriesForPane` and `app-nsh/src/components/Overlays.tsx::MultiSearchOverlay`).
 *
 * Preserves desktop semantics identically on Android:
 * - Smart Case: case-insensitive unless `smartCase` is enabled AND query contains an uppercase letter (`/[A-Z]/`).
 * - Regex mode: `new RegExp(pattern, caseSensitive ? "" : "i")` with graceful error reporting.
 * - Guided inline tokens: `ext:mp4,jpg`, `size>10mb`, `size<100kb`, `contains:<text>`, `modified:7d`.
 * - Multi-word AND matching for plain queries.
 */

export interface GuidedQuery {
  readonly raw: string;
  readonly cleanQ: string;
  readonly forcedContent: boolean;
  readonly exts: string[];
  readonly minBytes?: number;
  readonly maxBytes?: number;
  readonly modDays?: number;
}

export interface SearchFilterOptions {
  readonly query: string;
  readonly smartCase: boolean;
  readonly useRegex: boolean;
  readonly includeHidden?: boolean;
  readonly searchContent?: boolean;
  readonly category?: FileCategoryId | "all";
  readonly ext?: string;
  readonly sizeFilter?: SearchSizeFilter;
  readonly timeFilter?: SearchTimeFilter;
}

export const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "flac",
  "wav",
  "aac",
  "m4a",
  "ogg",
  "opus",
  "wma",
  "ape",
  "alac",
  "amr",
  "aiff",
  "aif",
  "mid",
  "midi",
  "mka",
  "wv",
  "dsf",
  "dff",
]);

export const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "dng",
  "arw",
  "gif",
  "bmp",
  "svg",
]);

export const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "mov",
  "mkv",
  "avi",
  "webm",
  "m4v",
  "3gp",
  "ts",
  "flv",
]);

export function inferCategoryForEntry(entry: FileEntry): FileCategoryId | undefined {
  if (entry.category) return entry.category;
  if (entry.kind === "dir") return undefined;
  const ext = entry.ext.toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) return "photos";
  if (VIDEO_EXTENSIONS.has(ext)) return "videos";
  if (AUDIO_EXTENSIONS.has(ext)) return "audio";
  if (["apk", "apks", "xapk"].includes(ext)) return "apks";
  if (["zip", "7z", "tar", "gz", "tgz", "rar", "xz", "bz2", "bin"].includes(ext)) return "archives";
  if (["pdf", "md", "txt", "json", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "log", "rs", "ts", "tsx", "js", "py", "toml", "yaml", "yml"].includes(ext)) {
    return "documents";
  }
  return undefined;
}

export interface SearchMatchSpan {
  readonly text: string;
  readonly matched: boolean;
}

export interface GlobalSearchHit {
  readonly entry: FileEntry;
  readonly sourceLabel: string;
  readonly locationType: "local" | "external" | "remote";
  readonly matchedLine?: string;
}

export function parseSizeToken(raw: string): number | undefined {
  const m = raw.toLowerCase().match(/^([\d.]+)\s*(b|kb|k|mb|m|gb|g)?$/);
  if (!m) return undefined;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n) || n < 0) return undefined;
  const u = m[2] ?? "b";
  const mul = u.startsWith("g")
    ? 1024 ** 3
    : u.startsWith("m")
      ? 1024 ** 2
      : u.startsWith("k")
        ? 1024
        : 1;
  return Math.round(n * mul);
}

/**
 * Reused from `app-nsh/src/components/Overlays.tsx` (`parseGuidedQuery`).
 */
export function parseGuidedQuery(raw: string): GuidedQuery {
  const cleanRaw = raw.trim();
  let forcedContent = false;
  const exts: string[] = [];
  let minBytes: number | undefined;
  let maxBytes: number | undefined;
  let modDays: number | undefined;

  const remaining: string[] = [];
  for (const tok of cleanRaw.split(/\s+/)) {
    if (!tok) continue;
    const low = tok.toLowerCase();
    if (low.startsWith("contains:")) {
      forcedContent = true;
      const val = tok.slice(9).trim();
      if (val) remaining.push(val);
    } else if (low.startsWith("ext:")) {
      for (const e of tok.slice(4).split(/[,;]/)) {
        const clean = e.trim().replace(/^\*?\./, "").toLowerCase();
        if (clean) exts.push(clean);
      }
    } else if (low.startsWith("size>")) {
      const parsed = parseSizeToken(low.slice(5));
      if (parsed !== undefined) minBytes = parsed;
    } else if (low.startsWith("size<")) {
      const parsed = parseSizeToken(low.slice(5));
      if (parsed !== undefined) maxBytes = parsed;
    } else if (low.startsWith("modified:")) {
      const d = Number.parseInt(low.slice(9).replace(/d$/, ""), 10);
      if (!Number.isNaN(d) && d > 0) modDays = d;
    } else {
      remaining.push(tok);
    }
  }

  return {
    raw: cleanRaw,
    cleanQ: remaining.join(" "),
    forcedContent,
    exts,
    minBytes,
    maxBytes,
    modDays,
  };
}

/**
 * Desktop Smart Case rule (`app-nsh/src/state.ts:4704`):
 * Case sensitive only when Smart Case is ON and the query contains at least one uppercase letter.
 */
export function isSmartCaseSensitive(query: string, smartCase: boolean): boolean {
  return smartCase && /[A-Z]/.test(query);
}

export function compileSearchMatcher(opts: SearchFilterOptions): {
  guided: GuidedQuery;
  caseSensitive: boolean;
  regex: RegExp | null;
  regexError: string | null;
  tokens: string[];
  qNorm: string;
} {
  const guided = parseGuidedQuery(opts.query);
  const qRaw = guided.cleanQ;
  const caseSensitive = isSmartCaseSensitive(qRaw, opts.smartCase);
  let regex: RegExp | null = null;
  let regexError: string | null = null;

  if (qRaw && opts.useRegex) {
    try {
      regex = new RegExp(qRaw, caseSensitive ? "" : "i");
    } catch (err) {
      regex = null;
      regexError = err instanceof Error ? err.message : "Invalid regex";
    }
  }

  const qNorm = caseSensitive ? qRaw : qRaw.toLowerCase();
  const tokens = qNorm.split(/\s+/).filter(Boolean);
  return { guided, caseSensitive, regex, regexError, tokens, qNorm };
}

/**
 * Evaluates a single FileEntry against PC-compatible filter & guided query rules.
 */
export function matchesEntry(
  entry: FileEntry,
  opts: SearchFilterOptions,
  nowEpochMs = Date.now(),
): { matched: boolean; matchedLine?: string; regexError?: string | null } {
  if (!opts.includeHidden && (entry.hidden || entry.name.startsWith("."))) {
    return { matched: false };
  }
  const compiled = compileSearchMatcher(opts);
  const { guided, caseSensitive, regex, regexError, tokens, qNorm } = compiled;

  if (opts.useRegex && guided.cleanQ && regexError) {
    return { matched: false, regexError };
  }

  if (opts.category && opts.category !== "all") {
    if (entry.kind === "dir") return { matched: false };
    if (opts.category === "downloads") {
      const inDownload = entry.parentUri.endsWith("/Download") || entry.category === "downloads";
      if (!inDownload) return { matched: false };
    } else {
      const inferred = inferCategoryForEntry(entry);
      if (inferred !== opts.category) return { matched: false };
    }
  }

  const combinedExts = [...guided.exts];
  if (opts.ext && opts.ext.trim().length > 0) {
    for (const part of opts.ext.split(/[,;\s]+/)) {
      const clean = part.trim().replace(/^\*?\./, "").toLowerCase();
      if (clean && !combinedExts.includes(clean)) combinedExts.push(clean);
    }
  }
  if (combinedExts.length > 0) {
    if (entry.kind === "dir") return { matched: false };
    const ext = entry.ext.toLowerCase();
    if (!combinedExts.includes(ext)) return { matched: false };
  }

  let effectiveMinBytes = guided.minBytes;
  let effectiveMaxBytes = guided.maxBytes;
  if (opts.sizeFilter === "gt_10mb") {
    effectiveMinBytes = Math.max(effectiveMinBytes ?? 0, 10 * 1024 * 1024);
  } else if (opts.sizeFilter === "gt_100mb") {
    effectiveMinBytes = Math.max(effectiveMinBytes ?? 0, 100 * 1024 * 1024);
  } else if (opts.sizeFilter === "lt_1mb") {
    effectiveMaxBytes =
      effectiveMaxBytes !== undefined ? Math.min(effectiveMaxBytes, 1024 * 1024) : 1024 * 1024;
  }

  if (effectiveMinBytes !== undefined && (entry.kind === "dir" || entry.size < effectiveMinBytes)) {
    return { matched: false };
  }
  if (effectiveMaxBytes !== undefined && (entry.kind === "dir" || entry.size > effectiveMaxBytes)) {
    return { matched: false };
  }

  let effectiveModDays = guided.modDays;
  if (opts.timeFilter === "today") {
    effectiveModDays = effectiveModDays !== undefined ? Math.min(effectiveModDays, 1) : 1;
  } else if (opts.timeFilter === "week") {
    effectiveModDays = effectiveModDays !== undefined ? Math.min(effectiveModDays, 7) : 7;
  }
  if (effectiveModDays !== undefined) {
    const cutoff = nowEpochMs - effectiveModDays * 86_400_000;
    if (entry.modifiedEpoch < cutoff) return { matched: false };
  }

  const wantContent = Boolean(opts.searchContent || guided.forcedContent);
  if (wantContent) {
    const lines = (entry.previewText ?? "").split(/\r?\n/).filter(Boolean);
    if (!qNorm) return { matched: lines.length > 0, matchedLine: lines[0] };
    const hitLine = lines.find((ln) => {
      if (regex) return regex.test(ln);
      const cmp = caseSensitive ? ln : ln.toLowerCase();
      return tokens.length <= 1 ? cmp.includes(qNorm) : tokens.every((t) => cmp.includes(t));
    });
    return hitLine ? { matched: true, matchedLine: hitLine } : { matched: false };
  }

  if (!qNorm || qNorm === "*") {
    return { matched: true };
  }

  if (regex) {
    return {
      matched: regex.test(entry.name) || (entry.ext ? regex.test(entry.ext) : false),
    };
  }

  const hay = caseSensitive ? entry.name : entry.name.toLowerCase();
  const extHay = caseSensitive ? entry.ext : entry.ext.toLowerCase();
  const matched =
    tokens.length <= 1
      ? hay.includes(qNorm) || extHay === qNorm
      : tokens.every((tok) => hay.includes(tok));
  return { matched };
}

/**
 * Splits a filename into plain & highlighted segments for visual match highlighting.
 */
export function splitHighlightSpans(
  text: string,
  query: string,
  smartCase: boolean,
  useRegex: boolean,
): SearchMatchSpan[] {
  const guided = parseGuidedQuery(query);
  const qRaw = guided.cleanQ;
  if (!qRaw || qRaw === "*") return [{ text, matched: false }];

  const caseSensitive = isSmartCaseSensitive(qRaw, smartCase);
  if (useRegex) {
    try {
      const re = new RegExp(qRaw, caseSensitive ? "g" : "gi");
      const spans: SearchMatchSpan[] = [];
      let lastIdx = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) break;
        if (m.index > lastIdx) {
          spans.push({ text: text.slice(lastIdx, m.index), matched: false });
        }
        spans.push({ text: m[0], matched: true });
        lastIdx = m.index + m[0].length;
      }
      if (lastIdx < text.length) {
        spans.push({ text: text.slice(lastIdx), matched: false });
      }
      return spans.length > 0 ? spans : [{ text, matched: false }];
    } catch {
      return [{ text, matched: false }];
    }
  }

  const firstTok = qRaw.split(/\s+/).filter(Boolean)[0];
  if (!firstTok) return [{ text, matched: false }];
  const hay = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? firstTok : firstTok.toLowerCase();
  const idx = hay.indexOf(needle);
  if (idx < 0) return [{ text, matched: false }];
  const spans: SearchMatchSpan[] = [];
  if (idx > 0) spans.push({ text: text.slice(0, idx), matched: false });
  spans.push({ text: text.slice(idx, idx + firstTok.length), matched: true });
  if (idx + firstTok.length < text.length) {
    spans.push({ text: text.slice(idx + firstTok.length), matched: false });
  }
  return spans;
}

/**
 * Strips file extension for display when `showFileExtensions` setting is off.
 */
export function formatDisplayName(entry: FileEntry, showFileExtensions: boolean): string {
  if (showFileExtensions || entry.kind === "dir") return entry.name;
  const dot = entry.name.lastIndexOf(".");
  if (dot <= 0) return entry.name;
  return entry.name.slice(0, dot);
}
