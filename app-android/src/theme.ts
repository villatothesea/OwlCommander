import type { CornerStyle } from "./types";

/**
 * Ported directly from desktop OwlCommander Pure Original (`app-nsh/src/theme.ts`):
 * Crisp neutral DataGrid surfaces, restrained 1px borders, 5px unified sharp corner radius,
 * and understated accent highlighting.
 */
export interface MobileThemeTokens {
  readonly dark: boolean;
  readonly bg: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly raised: string;
  readonly panel: string;
  readonly bandBg: string;
  readonly card: string;
  readonly chrome: string;
  readonly toolbar: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly gridLine: string;
  readonly text: string;
  readonly muted: string;
  readonly faint: string;
  readonly iconFg: string;
  readonly primaryBtn: string;
  readonly primaryBtnFg: string;
  readonly accent: string;
  readonly accentFg: string;
  readonly accentSoft: string;
  readonly accentBorder: string;
  readonly sel: string;
  readonly selInactive: string;
  readonly selBorder: string;
  readonly hover: string;
  readonly press: string;
  readonly scrim: string;
  readonly ok: string;
  readonly okSoft: string;
  readonly okBorder: string;
  readonly warn: string;
  readonly warnSoft: string;
  readonly warnBorder: string;
  readonly danger: string;
  readonly dangerSoft: string;
  readonly dangerBorder: string;
  readonly violet: string;
  readonly violetSoft: string;
  readonly violetBorder: string;
  readonly folder: string;
  readonly blue: string;
  readonly emerald: string;
  readonly amber: string;
  readonly rose: string;
}

export interface AccentTone {
  readonly accent: string;
  readonly accentFg: string;
  readonly soft: string;
  readonly border: string;
  readonly sel: string;
  readonly primaryBtn?: string;
  readonly primaryBtnFg?: string;
  readonly bg?: string;
  readonly surface?: string;
  readonly chrome?: string;
  readonly raised?: string;
  readonly borderBase?: string;
  readonly borderStrong?: string;
  readonly text?: string;
  readonly muted?: string;
  readonly faint?: string;
  readonly ok?: string;
  readonly folder?: string;
}

export interface AccentPreset {
  readonly id: string;
  readonly label: string;
  readonly light: AccentTone;
  readonly dark: AccentTone;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "").slice(0, 6);
  if (clean.length !== 6) return 0;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastFgFor(bgHex: string): string {
  return hexLuminance(bgHex) > 0.36 ? "#0d1117" : "#ffffff";
}

function makeTone(
  accent: string,
  dark: boolean,
  extra?: Partial<AccentTone>,
): AccentTone {
  const baseHex = accent.replace("#", "").slice(0, 6);
  const soft = extra?.soft ?? `#${baseHex}${dark ? "26" : "1c"}`;
  const border = extra?.border ?? `#${baseHex}${dark ? "5c" : "47"}`;
  const sel = extra?.sel ?? `#${baseHex}${dark ? "38" : "24"}`;
  return {
    accent,
    accentFg: extra?.accentFg ?? contrastFgFor(accent),
    soft,
    border,
    sel,
    ...extra,
  };
}

/**
 * Complete PC OwlCommander Theme Families (`app-nsh/src/theme.ts::FAMILIES`),
 * including Pure Original, NSH Neon (#a9d63f), Arctic Slate, Violet Studio,
 * Emerald Teal, Sage Leaf, Warm Ivory, Night Owl, Studio Paper, Silver Aluminum,
 * Frosted Quartz, Monochrome, QuairOne, Naturalist Paper, Catppuccin, Tokyo Night,
 * Rose Pine, GitHub, plus backwards-compatible mobile accent presets.
 */
export const ACCENT_PRESETS: readonly AccentPreset[] = [
  {
    id: "blue",
    label: "Pure Original",
    light: makeTone("#2563eb", false, {
      soft: "#eff6ff",
      border: "#bfdbfe",
      sel: "#dbeafe",
      accentFg: "#ffffff",
      primaryBtn: "#18181b",
      primaryBtnFg: "#ffffff",
    }),
    dark: makeTone("#60a5fa", true, {
      soft: "#17253e",
      border: "#2b4570",
      sel: "#1a3052",
      accentFg: "#090d16",
      primaryBtn: "#f8fafc",
      primaryBtnFg: "#0f1014",
    }),
  },
  {
    id: "nsh",
    label: "NSH Neon",
    light: makeTone("#4a6d0a", false, {
      accentFg: "#ffffff",
      soft: "#a9d63f38",
      border: "#79a41a",
      sel: "#e5f2c4",
      primaryBtn: "#4a6d0a",
      primaryBtnFg: "#ffffff",
      bg: "#ffffff",
      surface: "#f2f4f4",
      chrome: "#e8ecec",
      ok: "#4a6d0a",
      folder: "#bf8700",
    }),
    dark: makeTone("#a9d63f", true, {
      accentFg: "#0d1117",
      soft: "#a9d63f24",
      border: "#a9d63f66",
      sel: "#1e2a12",
      primaryBtn: "#a9d63f",
      primaryBtnFg: "#0d1117",
      bg: "#0d1117",
      surface: "#12171e",
      chrome: "#090c10",
      raised: "#181e27",
      borderBase: "#21262d",
      borderStrong: "#30363d",
      ok: "#a9d63f",
      folder: "#d29922",
    }),
  },
  {
    id: "nord",
    label: "Arctic Slate",
    light: makeTone("#0284c7", false, {
      bg: "#ffffff",
      surface: "#f4f7fb",
      chrome: "#eaf0f6",
    }),
    dark: makeTone("#38bdf8", true, {
      bg: "#171c26",
      surface: "#1e2532",
      chrome: "#11161f",
    }),
  },
  {
    id: "lavender",
    label: "Violet Studio",
    light: makeTone("#6d28d9", false, {
      bg: "#ffffff",
      surface: "#f8f7fc",
      chrome: "#f0eef8",
    }),
    dark: makeTone("#a78bfa", true, {
      bg: "#16151f",
      surface: "#1d1b29",
      chrome: "#100f18",
    }),
  },
  {
    id: "mint",
    label: "Emerald Teal",
    light: makeTone("#0d9488", false, {
      bg: "#ffffff",
      surface: "#f3faf8",
      chrome: "#e6f4f1",
    }),
    dark: makeTone("#2dd4bf", true, {
      bg: "#121a19",
      surface: "#172220",
      chrome: "#0c1211",
    }),
  },
  {
    id: "forest",
    label: "Sage Leaf",
    light: makeTone("#16a34a", false, {
      bg: "#ffffff",
      surface: "#f4f8f5",
      chrome: "#e8f0ea",
    }),
    dark: makeTone("#4ade80", true, {
      bg: "#131915",
      surface: "#18211b",
      chrome: "#0d120f",
    }),
  },
  {
    id: "paper",
    label: "Warm Ivory",
    light: makeTone("#ea580c", false, {
      bg: "#fffdf9",
      surface: "#f9f6f0",
      chrome: "#f2ede3",
      text: "#1c1917",
    }),
    dark: makeTone("#fb923c", true, {
      bg: "#1c1917",
      surface: "#24201d",
      chrome: "#141210",
    }),
  },
  {
    id: "night-owl",
    label: "Night Owl",
    light: makeTone("#4876d6", false, {
      bg: "#fbfbfb",
      surface: "#f3f6fa",
      chrome: "#eaeff5",
      sel: "#d3e8f8",
    }),
    dark: makeTone("#82aaff", true, {
      bg: "#011627",
      surface: "#071d2e",
      chrome: "#01111d",
      raised: "#0a2236",
      borderBase: "#1d3b53",
      borderStrong: "#2b5272",
      sel: "#1d3b53",
      accentFg: "#011627",
    }),
  },
  {
    id: "studio",
    label: "Studio Paper",
    light: makeTone("#1f2937", false, {
      accentFg: "#ffffff",
      sel: "#eef1f5",
      primaryBtn: "#111827",
      primaryBtnFg: "#ffffff",
    }),
    dark: makeTone("#3b82f6", true, {
      accentFg: "#ffffff",
      bg: "#111215",
      surface: "#0b0c0e",
      chrome: "#08090b",
      raised: "#181a1f",
    }),
  },
  {
    id: "reagle",
    label: "Silver Aluminum",
    light: makeTone("#202226", false, {
      accentFg: "#f5f5f3",
      bg: "#dddcd9",
      surface: "#d4d3d0",
      chrome: "#c9c8c4",
      raised: "#f2f2f0",
      sel: "#f3f3f1",
    }),
    dark: makeTone("#e2e2de", true, {
      accentFg: "#141518",
      bg: "#16171a",
      surface: "#1b1c20",
      chrome: "#111215",
      raised: "#25272c",
      sel: "#282a30",
    }),
  },
  {
    id: "quartz",
    label: "Frosted Quartz",
    light: makeTone("#628fd0", false, {
      accentFg: "#ffffff",
      bg: "#eaedf2",
      surface: "#e2e6ed",
      chrome: "#d7dce5",
      raised: "#f7f9fc",
      sel: "#dbe5f4",
    }),
    dark: makeTone("#88b2ee", true, {
      accentFg: "#0f172a",
      bg: "#12151c",
      surface: "#171b24",
      chrome: "#0e1016",
      raised: "#202634",
      sel: "#212b3d",
      primaryBtn: "#88b2ee",
      primaryBtnFg: "#0f172a",
    }),
  },
  {
    id: "graphite",
    label: "Monochrome",
    light: makeTone("#18181b", false, {
      accentFg: "#ffffff",
      surface: "#f7f7f7",
      chrome: "#efefef",
    }),
    dark: makeTone("#e4e4e7", true, {
      accentFg: "#111113",
      bg: "#111113",
      surface: "#18181b",
      chrome: "#0a0a0c",
    }),
  },
  {
    id: "quairone",
    label: "QuairOne",
    light: makeTone("#5b43e8", false, {
      surface: "#f3f3f5",
      chrome: "#ededf0",
    }),
    dark: makeTone("#8b7cf6", true, {
      bg: "#060606",
      surface: "#0d0d0d",
      chrome: "#0a0a0c",
      raised: "#1a1a1e",
    }),
  },
  {
    id: "naturalist",
    label: "Naturalist Paper",
    light: makeTone("#2f5743", false, {
      bg: "#f8f0e2",
      surface: "#f3e7d7",
      chrome: "#ece0c8",
      raised: "#fbf5ea",
      text: "#2b3527",
    }),
    dark: makeTone("#7cb593", true, {
      bg: "#1b2119",
      surface: "#151a14",
      chrome: "#131712",
      raised: "#232b20",
    }),
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    light: makeTone("#8839ef", false, {
      bg: "#eff1f5",
      surface: "#e6e9ef",
      chrome: "#dce0e8",
      raised: "#f7f8fa",
      text: "#4c4f69",
    }),
    dark: makeTone("#cba6f7", true, {
      bg: "#1e1e2e",
      surface: "#181825",
      chrome: "#161622",
      raised: "#313244",
      borderBase: "#2d2e42",
      borderStrong: "#45475a",
    }),
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    light: makeTone("#34548a", false, {
      bg: "#e1e2e7",
      surface: "#d5d6db",
      chrome: "#cbccd1",
      raised: "#eaebef",
      text: "#343b59",
    }),
    dark: makeTone("#7aa2f7", true, {
      bg: "#1a1b26",
      surface: "#16161e",
      chrome: "#14151e",
      raised: "#292e42",
      borderBase: "#272c42",
      borderStrong: "#3b4261",
    }),
  },
  {
    id: "rose-pine",
    label: "Rose Pine",
    light: makeTone("#907aa9", false, {
      bg: "#faf4ed",
      surface: "#f2e9e1",
      chrome: "#e9dfd5",
      raised: "#fffaf3",
      text: "#575279",
    }),
    dark: makeTone("#c4a7e7", true, {
      bg: "#232136",
      surface: "#1f1d2e",
      chrome: "#1c1a2a",
      raised: "#393552",
      borderBase: "#322f4a",
      borderStrong: "#44415a",
    }),
  },
  {
    id: "github",
    label: "GitHub",
    light: makeTone("#0969da", false, {
      surface: "#f6f8fa",
      chrome: "#eaeef2",
    }),
    dark: makeTone("#2f81f7", true, {
      bg: "#0d1117",
      surface: "#010409",
      chrome: "#090c11",
      raised: "#21262d",
      borderBase: "#21262d",
      borderStrong: "#30363d",
    }),
  },
  // Backwards-compatible mobile accent presets
  {
    id: "emerald",
    label: "Jade Green",
    light: makeTone("#059669", false, { soft: "#ecfdf5", border: "#a7f3d0", sel: "#d1fae5" }),
    dark: makeTone("#34d399", true, { soft: "#0d2920", border: "#1b5944", sel: "#12382b" }),
  },
  {
    id: "amber",
    label: "Warm Amber",
    light: makeTone("#d97706", false, { soft: "#fffbeb", border: "#fde68a", sel: "#fef3c7" }),
    dark: makeTone("#fbbf24", true, { soft: "#2c210b", border: "#614712", sel: "#3b2c0e" }),
  },
  {
    id: "rose",
    label: "Coral Rose",
    light: makeTone("#dc2626", false, { soft: "#fef2f2", border: "#fecaca", sel: "#fee2e2" }),
    dark: makeTone("#fb7185", true, { soft: "#31121a", border: "#6e2235", sel: "#441723" }),
  },
];

export const LIGHT_TOKENS: MobileThemeTokens = {
  dark: false,
  bg: "#ffffff",
  surface: "#f8f9fb",
  surfaceAlt: "#f3f5f8",
  raised: "#ffffff",
  panel: "#f5f7fa",
  bandBg: "#f9fafc",
  card: "#ffffff",
  chrome: "#f3f4f6",
  toolbar: "#f6f8fb",
  border: "#e2e6ee",
  borderStrong: "#cbd2de",
  gridLine: "#eef1f6",
  text: "#0d1117",
  muted: "#1f2937",
  faint: "#4b5563",
  iconFg: "#111827",
  primaryBtn: "#18181b",
  primaryBtnFg: "#ffffff",
  accent: "#2563eb",
  accentFg: "#ffffff",
  accentSoft: "#eff6ff",
  accentBorder: "#bfdbfe",
  sel: "#dbeafe",
  selInactive: "#edf1f7",
  selBorder: "#93c5fd",
  hover: "#eef2f7",
  press: "#dfe6f0",
  scrim: "#090d1680",
  ok: "#059669",
  okSoft: "#ecfdf5",
  okBorder: "#a7f3d0",
  warn: "#d97706",
  warnSoft: "#fffbeb",
  warnBorder: "#fde68a",
  danger: "#dc2626",
  dangerSoft: "#fef2f2",
  dangerBorder: "#fecaca",
  violet: "#7c3aed",
  violetSoft: "#f5f3ff",
  violetBorder: "#ddd6fe",
  folder: "#f59e0b",
  blue: "#2563eb",
  emerald: "#059669",
  amber: "#d97706",
  rose: "#e11d48",
};

export const DARK_TOKENS: MobileThemeTokens = {
  dark: true,
  bg: "#0f1014",
  surface: "#15161c",
  surfaceAlt: "#1a1c24",
  raised: "#1d1f27",
  panel: "#15171d",
  bandBg: "#12141a",
  card: "#15161c",
  chrome: "#0b0c10",
  toolbar: "#121318",
  border: "#252834",
  borderStrong: "#35394a",
  gridLine: "#1e202a",
  text: "#f8fafc",
  muted: "#d8e0eb",
  faint: "#a3b1c2",
  iconFg: "#f1f5f9",
  primaryBtn: "#f8fafc",
  primaryBtnFg: "#0f1014",
  accent: "#60a5fa",
  accentFg: "#090d16",
  accentSoft: "#17253e",
  accentBorder: "#2b4570",
  sel: "#1a3052",
  selInactive: "#20232f",
  selBorder: "#3b82f6",
  hover: "#20232e",
  press: "#2b3040",
  scrim: "#000000a6",
  ok: "#34d399",
  okSoft: "#0d2920",
  okBorder: "#1b5944",
  warn: "#fbbf24",
  warnSoft: "#2c210b",
  warnBorder: "#614712",
  danger: "#fb7185",
  dangerSoft: "#31121a",
  dangerBorder: "#6e2235",
  violet: "#a78bfa",
  violetSoft: "#22193b",
  violetBorder: "#4a367d",
  folder: "#f5b041",
  blue: "#60a5fa",
  emerald: "#34d399",
  amber: "#fbbf24",
  rose: "#fb7185",
};

export function resolveMobileTokens(dark: boolean, accentId: string): MobileThemeTokens {
  const base = dark ? DARK_TOKENS : LIGHT_TOKENS;
  const normalizedId = accentId === "pure" ? "blue" : accentId === "violet" ? "lavender" : accentId;
  const preset = ACCENT_PRESETS.find((p) => p.id === normalizedId) ?? ACCENT_PRESETS[0];
  const tone = dark ? preset.dark : preset.light;
  return {
    ...base,
    bg: tone.bg ?? base.bg,
    surface: tone.surface ?? base.surface,
    chrome: tone.chrome ?? base.chrome,
    toolbar: tone.surface ?? base.toolbar,
    raised: tone.raised ?? base.raised,
    border: tone.borderBase ?? base.border,
    borderStrong: tone.borderStrong ?? base.borderStrong,
    text: tone.text ?? base.text,
    muted: tone.muted ?? base.muted,
    faint: tone.faint ?? base.faint,
    ok: tone.ok ?? base.ok,
    folder: tone.folder ?? base.folder,
    accent: tone.accent,
    accentFg: tone.accentFg,
    accentSoft: tone.soft,
    accentBorder: tone.border,
    primaryBtn: tone.primaryBtn ?? base.primaryBtn,
    primaryBtnFg: tone.primaryBtnFg ?? base.primaryBtnFg,
    sel: tone.sel,
    selBorder: tone.accent,
  };
}

/**
 * Unified PC OwlCommander crisp corner-radius grammar (5px / 6px in Rounded mode, 0px in Square mode).
 * Eliminates oversized 16px/20px/999px generic pill styling.
 */
export function radiusFor(base: number, style: CornerStyle): number {
  if (style === "square") return 0;
  if (base <= 4) return 4;
  if (base <= 6) return 5;
  return 6;
}

export const FONT_MONO = '"Cascadia Mono", Consolas, monospace';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "0 B/s";
  return `${formatBytes(bps)}/s`;
}

export function formatPercent(used: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / total) * 100)));
}
