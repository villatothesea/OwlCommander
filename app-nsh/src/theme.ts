import HelixMonoRegular from "../assets/fonts/HelixMono-Regular.ttf";

export const FONT_SANS = '"Segoe UI", "Microsoft YaHei UI", sans-serif';
export const FONT_MONO = `${HelixMonoRegular}, Consolas, monospace`;

export const CJK_FONT_OPTIONS = [
  "Microsoft YaHei UI",
  "Noto Sans SC",
  "PingFang SC",
  "Sarasa Gothic SC",
] as const;

export const LATIN_FONT_OPTIONS = [
  "Segoe UI",
  "Inter",
  "System UI",
  "Arial",
] as const;

export const MONO_FONT_OPTIONS = [
  "HelixMono",
  "Cascadia Mono",
  "JetBrains Mono",
  "Consolas",
] as const;

export function buildSansFont(
  cjk: string,
  latin: string,
  followCjk: boolean,
): string {
  if (followCjk) {
    return `"${cjk}", sans-serif`;
  }
  return `"${latin}", "${cjk}", sans-serif`;
}

export function buildMonoFont(mono: string): string {
  if (mono === "HelixMono") {
    return `${HelixMonoRegular}, Consolas, monospace`;
  }
  return `"${mono}", ${HelixMonoRegular}, Consolas, monospace`;
}

export function isValidHexColor(raw: string): boolean {
  return /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(raw.trim());
}

const hex2Upper = (n: number) =>
  Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();

/** `#RRGGBB` (uppercase) from red, green, blue in 0..255. */
export function hexOf(r: number, g: number, b: number): string {
  return `#${hex2Upper(r)}${hex2Upper(g)}${hex2Upper(b)}`;
}

/** Parses `#RRGGBB`, `#RRGGBBAA`, or `#RGB` into `[r, g, b]` in 0..255, or null. */
export function rgbOf(hex: string): [number, number, number] | null {
  const raw = hex.trim().replace(/^#/, "");
  const full = /^[0-9a-fA-F]{3}$/.test(raw)
    ? raw
        .split("")
        .map((c) => c + c)
        .join("")
    : raw.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function hslChannels(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = Math.max(0, Math.min(1, s));
  const lig = Math.max(0, Math.min(1, l));
  if (sat === 0) return [lig * 255, lig * 255, lig * 255];
  const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
  const p = 2 * lig - q;
  const ch = (t0: number) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [ch(hue + 1 / 3) * 255, ch(hue) * 255, ch(hue - 1 / 3) * 255];
}

function parseColorArgs(text: string, re: RegExp): string[] | null {
  const m = text.match(re);
  if (!m) return null;
  const parts = m[1].split(/[\s,/]+/).filter((x) => x.length > 0);
  return parts.length >= 3 ? parts : null;
}

function parseRgbChannel(s: string): number | null {
  const pct = s.endsWith("%");
  const n = Number.parseFloat(pct ? s.slice(0, -1) : s);
  if (!Number.isFinite(n)) return null;
  return pct ? (n / 100) * 255 : n;
}

function parseHslFraction(s: string): number | null {
  const pct = s.endsWith("%");
  const n = Number.parseFloat(pct ? s.slice(0, -1) : s);
  if (!Number.isFinite(n)) return null;
  return pct || n > 1 ? n / 100 : n;
}

/** Parses `#RRGGBB`, `#RGB`, `rgb(...)`, or `hsl(...)` into normalized uppercase `#RRGGBB`, or null. */
export function parseColour(text: string): string | null {
  const v = text.trim().toLowerCase();
  if (v.length === 0) return null;
  const rgb = parseColorArgs(v, /^rgba?\s*\(\s*([^)]*)\)$/);
  if (rgb) {
    const [r, g, b] = rgb.slice(0, 3).map(parseRgbChannel);
    return r === null || g === null || b === null ? null : hexOf(r, g, b);
  }
  const hsl = parseColorArgs(v, /^hsla?\s*\(\s*([^)]*)\)$/);
  if (hsl) {
    const h = Number.parseFloat(hsl[0].replace(/deg$/, ""));
    const s = parseHslFraction(hsl[1]);
    const l = parseHslFraction(hsl[2]);
    if (!Number.isFinite(h) || s === null || l === null) return null;
    const [r, g, b] = hslChannels(h, s, l);
    return hexOf(r, g, b);
  }
  const raw = v.replace(/^#/, "");
  if (/^[0-9a-f]{6}$/.test(raw)) return `#${raw.toUpperCase()}`;
  if (/^[0-9a-f]{3}$/.test(raw)) {
    const parts = rgbOf(raw);
    return parts ? hexOf(parts[0], parts[1], parts[2]) : null;
  }
  return null;
}

/** QuairMatrix / Office 5-step tint & shade progression (+80%, +60%, +40%, -25%, -50%). */
export const SHADE_STEPS = [0.8, 0.6, 0.4, -0.25, -0.5] as const;

export function tintShade(hex: string, step: number): string | null {
  const parts = rgbOf(hex);
  if (!parts) return null;
  const [r, g, b] = parts.map((c) =>
    step >= 0 ? c + (255 - c) * step : c * (1 + step),
  );
  return hexOf(r, g, b);
}

/** Whether dark ink reads with higher WCAG contrast on `hex` than white ink. */
export function wantsDarkText(hex: string): boolean {
  const parts = rgbOf(hex);
  if (!parts) return true;
  const lin = parts.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05);
}

export function hsvToChannels(
  h: number,
  s: number,
  v: number,
): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hue < 60) [rp, gp, bp] = [c, x, 0];
  else if (hue < 120) [rp, gp, bp] = [x, c, 0];
  else if (hue < 180) [rp, gp, bp] = [0, c, x];
  else if (hue < 240) [rp, gp, bp] = [0, x, c];
  else if (hue < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return [
    Math.round((rp + m) * 255),
    Math.round((gp + m) * 255),
    Math.round((bp + m) * 255),
  ];
}

export function hsvToHex(h: number, s: number, v: number): string {
  const [r, g, b] = hsvToChannels(h, s, v);
  return hexOf(r, g, b);
}

export function channelsToHsv(
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const rn = Math.max(0, Math.min(255, r)) / 255;
  const gn = Math.max(0, Math.min(255, g)) / 255;
  const bn = Math.max(0, Math.min(255, b)) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max <= 1e-6 ? 0 : d / max;
  return [h, s, max];
}

export function hexToHsv(hex: string): [number, number, number] | null {
  const parts = rgbOf(hex);
  return parts ? channelsToHsv(parts[0], parts[1], parts[2]) : null;
}

/** 7 QuairMatrix unified palettes (10 columns × 6 rows: 1 base row + 5 tint/shade rows). */
export type PaletteId =
  | "executive"
  | "classic"
  | "jade"
  | "coastal"
  | "nordic"
  | "mist"
  | "swiss";

export interface BuiltinColorPalette {
  id: PaletteId;
  name: string;
  base: readonly string[];
  shades?: readonly (readonly string[])[];
}

const CLASSIC_OFFICE_SHADES: readonly (readonly string[])[] = [
  ["#F2F2F2", "#808080", "#D0CECE", "#D6DCE4", "#D9E1F2", "#FCE4D6", "#EDEDED", "#FFF2CC", "#DDEBF7", "#E2EFDA"],
  ["#D9D9D9", "#595959", "#AEAAAA", "#ADB9CA", "#B4C6E7", "#F8CBAD", "#DBDBDB", "#FFE699", "#BDD7EE", "#C6E0B4"],
  ["#BFBFBF", "#404040", "#757171", "#8497B0", "#8EA9DB", "#F4B084", "#C9C9C9", "#FFD966", "#9BC2E6", "#A9D08E"],
  ["#A6A6A6", "#262626", "#3A3838", "#333F4F", "#305496", "#C65911", "#7B7B7B", "#BF8F00", "#2F75B5", "#548235"],
  ["#808080", "#0D0D0D", "#171616", "#222B35", "#203764", "#833C0C", "#525252", "#806000", "#1F4E78", "#375623"],
];

export const COLOR_PALETTES: readonly BuiltinColorPalette[] = [
  {
    id: "executive",
    name: "Executive CMF",
    base: ["#2C3E50", "#ECF0F1", "#E94560", "#E67E22", "#F8C471", "#16A085", "#0097A7", "#4A90E2", "#6C5CE7", "#B85D8E"],
  },
  {
    id: "classic",
    name: "Classic Office",
    base: ["#FFFFFF", "#000000", "#E7E6E6", "#44546A", "#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"],
    shades: CLASSIC_OFFICE_SHADES,
  },
  {
    id: "jade",
    name: "Wilderness Spectrum",
    base: ["#343C3D", "#F3EED8", "#C27C75", "#C47A52", "#D6B54A", "#7C9C73", "#39A6A3", "#4F8D9C", "#243D58", "#B97898"],
  },
  {
    id: "coastal",
    name: "Sunlit Highlands",
    base: ["#24454D", "#E4EFEB", "#E9AA91", "#E4B183", "#C9BE76", "#77A488", "#83CCBA", "#5F91AD", "#B8B7D5", "#94738F"],
  },
  {
    id: "nordic",
    name: "Deep Reserve",
    base: ["#174F59", "#E7E4D5", "#655052", "#674839", "#E6D49C", "#36564A", "#417A70", "#3C817B", "#4B4659", "#584358"],
  },
  {
    id: "mist",
    name: "Soft Mist",
    base: ["#92B5A0", "#F3ECE8", "#DAB0BF", "#E1B092", "#F6EBD7", "#9BA578", "#A4D8CD", "#A6C7CF", "#C8C1DC", "#CCC0D5"],
  },
  {
    id: "swiss",
    name: "Swiss Editorial",
    base: ["#1F1E1C", "#F2F1EC", "#DAD6CD", "#6B6F78", "#3B4FD2", "#4C93C9", "#6D846A", "#E0A23B", "#E36847", "#C3383B"],
  },
];

export function isBuiltinPalette(id: unknown): id is PaletteId {
  return typeof id === "string" && COLOR_PALETTES.some((p) => p.id === id);
}

/** Returns 6 rows × 10 columns for a built-in palette (row 0 = base, rows 1..5 = tints/shades). */
export function paletteMatrix(id: PaletteId): string[][] {
  const pal = COLOR_PALETTES.find((p) => p.id === id) ?? COLOR_PALETTES[0];
  const baseRow = [...pal.base];
  const shadeRows = pal.shades
    ? pal.shades.map((r) => [...r])
    : SHADE_STEPS.map((step) =>
        pal.base.map((hex) => tintShade(hex, step) ?? hex),
      );
  return [baseRow, ...shadeRows];
}

/** Independent base surface depth/tone presets (never modifies accent color). */
export type SurfaceTone = "default" | "bright" | "soft" | "warm";

export function isSurfaceTone(v: unknown): v is SurfaceTone {
  return v === "default" || v === "bright" || v === "soft" || v === "warm";
}

export interface SurfaceTonePreset {
  id: SurfaceTone;
  lightLabel: string;
  darkLabel: string;
  lightSwatch: string;
  darkSwatch: string;
  light: Record<string, string>;
  dark: Record<string, string>;
}

export const SURFACE_TONE_PRESETS: readonly SurfaceTonePreset[] = [
  {
    id: "default",
    lightLabel: "Theme Default",
    darkLabel: "Theme Default",
    lightSwatch: "#f6f7f5",
    darkSwatch: "#15161c",
    light: {},
    dark: {},
  },
  {
    id: "bright",
    lightLabel: "Bright White",
    darkLabel: "Midnight",
    lightSwatch: "#ffffff",
    darkSwatch: "#060606",
    light: {
      bg: "#ffffff",
      surface: "#f8f9fa",
      chrome: "#f3f4f6",
      toolbar: "#f8f9fa",
      raised: "#ffffff",
      headerBg: "#f5f6f8",
      bandBg: "#fafbfc",
      border: "#dfe3ea",
      borderStrong: "#cbd5e1",
      gridLine: "#eef1f5",
      text: "#0f172a",
      muted: "#334155",
      faint: "#64748b",
      iconFg: "#1e293b",
    },
    dark: {
      bg: "#060606",
      surface: "#0d0d0d",
      chrome: "#030304",
      toolbar: "#0b0b0c",
      raised: "#16161a",
      headerBg: "#0f0f12",
      bandBg: "#0a0a0d",
      border: "#222228",
      borderStrong: "#34343c",
      gridLine: "#18181e",
      text: "#f3f4f6",
      muted: "#c6cad2",
      faint: "#8e939e",
      iconFg: "#e8e8ea",
    },
  },
  {
    id: "soft",
    lightLabel: "Soft Mist",
    darkLabel: "Soft Slate",
    lightSwatch: "#eff2f5",
    darkSwatch: "#141920",
    light: {
      bg: "#eff2f5",
      surface: "#e5e9ee",
      chrome: "#dce1e8",
      toolbar: "#e8ecf1",
      raised: "#f5f7fa",
      headerBg: "#e7ebf0",
      bandBg: "#eaedf2",
      border: "#ccd3dd",
      borderStrong: "#b6c0ce",
      gridLine: "#dde2ea",
      text: "#1b2430",
      muted: "#3b4859",
      faint: "#5f6e82",
      iconFg: "#1b2430",
    },
    dark: {
      bg: "#141920",
      surface: "#1c232d",
      chrome: "#0f141a",
      toolbar: "#171d26",
      raised: "#242d3a",
      headerBg: "#1a212b",
      bandBg: "#171d25",
      border: "#2a3442",
      borderStrong: "#3b485b",
      gridLine: "#212935",
      text: "#edf2f7",
      muted: "#c4cfdd",
      faint: "#8e9cae",
      iconFg: "#e2e8f0",
    },
  },
  {
    id: "warm",
    lightLabel: "Warm Paper",
    darkLabel: "Warm Graphite",
    lightSwatch: "#f6f3ec",
    darkSwatch: "#1a1816",
    light: {
      bg: "#f6f3ec",
      surface: "#ece7dc",
      chrome: "#e3ddcf",
      toolbar: "#efeae0",
      raised: "#fbf9f4",
      headerBg: "#eee8dc",
      bandBg: "#f2eee4",
      border: "#d8d0c0",
      borderStrong: "#c5bba7",
      gridLine: "#e5dfd2",
      text: "#24201a",
      muted: "#4a4337",
      faint: "#6e6555",
      iconFg: "#24201a",
    },
    dark: {
      bg: "#1a1816",
      surface: "#23201d",
      chrome: "#13110f",
      toolbar: "#1e1b18",
      raised: "#2c2824",
      headerBg: "#211e1b",
      bandBg: "#1d1a17",
      border: "#342f2a",
      borderStrong: "#48413a",
      gridLine: "#292521",
      text: "#f5f1ea",
      muted: "#cec7bc",
      faint: "#999083",
      iconFg: "#ece6dc",
    },
  },
];

export const EDITABLE_TOKEN_GROUPS: {
  group: string;
  keys: { key: keyof OwlTokens; label: string }[];
}[] = [
  {
    group: "Surfaces",
    keys: [
      { key: "bg", label: "Canvas background" },
      { key: "surface", label: "Dock surface" },
      { key: "chrome", label: "Chrome & titlebar" },
      { key: "toolbar", label: "Toolbar fill" },
      { key: "raised", label: "Raised card / popup" },
      { key: "headerBg", label: "Header & footer bar" },
    ],
  },
  {
    group: "Borders",
    keys: [
      { key: "border", label: "Panel divider" },
      { key: "borderStrong", label: "Control outline" },
      { key: "gridLine", label: "Row hairline" },
    ],
  },
  {
    group: "Typography",
    keys: [
      { key: "text", label: "Primary text" },
      { key: "muted", label: "Secondary text" },
      { key: "faint", label: "Caption & hint" },
      { key: "iconFg", label: "Icon glyph" },
    ],
  },
  {
    group: "Accent & States",
    keys: [
      { key: "accent", label: "Primary accent" },
      { key: "sel", label: "Active selection" },
      { key: "hover", label: "Row hover" },
      { key: "folder", label: "Folder tint" },
      { key: "ok", label: "Success status" },
      { key: "warn", label: "Warning status" },
      { key: "danger", label: "Destructive action" },
    ],
  },
];

export type ColorMode = "dark" | "light";

export interface ThemeSeed {
  bg: string;
  surface: string;
  chrome: string;
  text: string;
  accent: string;
  folder: string;
  danger?: string;
  ok?: string;
  warn?: string;
  over?: Record<string, string>;
}

export interface ThemeFamily {
  id: string;
  name: string;
  tag: string;
  dark: ThemeSeed;
  light: ThemeSeed;
}

export interface OwlTokens {
  familyId: string;
  familyName: string;
  dark: boolean;
  bg: string;
  surface: string;
  chrome: string;
  toolbar: string;
  raised: string;
  headerBg: string;
  bandBg: string;
  border: string;
  borderStrong: string;
  gridLine: string;
  text: string;
  muted: string;
  faint: string;
  iconFg: string;
  accent: string;
  accentFg: string;
  accentSoft: string;
  accentBorder: string;
  primaryBtn: string;
  primaryBtnFg: string;
  sel: string;
  selInactive: string;
  hover: string;
  hoverStrong: string;
  press: string;
  scrim: string;
  danger: string;
  dangerSoft: string;
  ok: string;
  okSoft: string;
  warn: string;
  warnSoft: string;
  blue: string;
  blueSoft: string;
  blueBorder: string;
  emerald: string;
  emeraldSoft: string;
  emeraldBorder: string;
  violet: string;
  violetSoft: string;
  violetBorder: string;
  amber: string;
  amberSoft: string;
  amberBorder: string;
  rose: string;
  roseSoft: string;
  roseBorder: string;
  neutralPillBg: string;
  neutralPillBorder: string;
  folder: string;
  folderDk: string;
  fileBg: string;
  fileBd: string;
  closeHover: string;
  mark: string;
  extDoc: string;
  extData: string;
  extCode: string;
  extPdf: string;
  extImage: string;
  extArchive: string;
  extAudio: string;
  extOther: string;
}

function parseHex(hex: string): [number, number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1;
  return [r, g, b, a];
}

function toHex(r: number, g: number, b: number, a = 1): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const h = (n: number) => clamp(n).toString(16).padStart(2, "0");
  if (a >= 0.998) return `#${h(r)}${h(g)}${h(b)}`;
  return `#${h(r)}${h(g)}${h(b)}${h(a * 255)}`;
}

export function mixHex(aHex: string, bHex: string, t: number): string {
  const [ar, ag, ab, aa] = parseHex(aHex);
  const [br, bg, bb, ba] = parseHex(bHex);
  return toHex(
    ar + (br - ar) * t,
    ag + (bg - ag) * t,
    ab + (bb - ab) * t,
    aa + (ba - aa) * t,
  );
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return toHex(r, g, b, alpha);
}

function luminance(hex: string): number {
  const [r0, g0, b0] = parseHex(hex);
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r0) + 0.7152 * f(g0) + 0.0722 * f(b0);
}

function contrast(aHex: string, bHex: string): number {
  const la = luminance(aHex);
  const lb = luminance(bHex);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const FAMILIES: ThemeFamily[] = [
  {
    id: "pure",
    name: "Pure Original",
    tag: "Crisp neutral DataGrid surfaces with high-contrast framing.",
    light: {
      bg: "#ffffff",
      surface: "#f8f9fb",
      chrome: "#f3f4f6",
      text: "#0d1117",
      accent: "#2563eb",
      folder: "#f59e0b",
      danger: "#dc2626",
      ok: "#059669",
      warn: "#d97706",
      over: {
        toolbar: "#f6f8fb",
        raised: "#ffffff",
        headerBg: "#f5f7fa",
        bandBg: "#f9fafc",
        border: "#e2e6ee",
        borderStrong: "#cbd2de",
        gridLine: "#eef1f6",
        muted: "#1f2937",
        faint: "#4b5563",
        iconFg: "#111827",
        accentFg: "#ffffff",
        primaryBtn: "#18181b",
        primaryBtnFg: "#ffffff",
        sel: "#dbeafe",
        selInactive: "#edf1f7",
        hover: "#eef2f7",
        hoverStrong: "#dfe6f0",
      },
    },
    dark: {
      bg: "#0f1014",
      surface: "#15161c",
      chrome: "#0b0c10",
      text: "#f8fafc",
      accent: "#60a5fa",
      folder: "#f5b041",
      danger: "#fb7185",
      ok: "#34d399",
      warn: "#fbbf24",
      over: {
        toolbar: "#121318",
        raised: "#1d1f27",
        headerBg: "#15171d",
        bandBg: "#12141a",
        border: "#252834",
        borderStrong: "#35394a",
        gridLine: "#1e202a",
        muted: "#d8e0eb",
        faint: "#a3b1c2",
        iconFg: "#f1f5f9",
        accentFg: "#090d16",
        primaryBtn: "#f8fafc",
        primaryBtnFg: "#0f1014",
        sel: "#1a3052",
        selInactive: "#20232f",
        hover: "#20232e",
        hoverStrong: "#2b3040",
      },
    },
  },
  {
    id: "nsh",
    name: "NSH Neon",
    tag: "Official nsh.dev Citrus neon lime (#a9d63f) on deep obsidian & crisp light surfaces.",
    light: {
      bg: "#ffffff",
      surface: "#f2f4f4",
      chrome: "#e8ecec",
      text: "#0d1117",
      accent: "#4a6d0a",
      folder: "#bf8700",
      danger: "#cf222e",
      ok: "#4a6d0a",
      warn: "#9a6700",
      over: {
        toolbar: "#f2f4f4",
        raised: "#ffffff",
        headerBg: "#edf0ef",
        bandBg: "#f6f8f7",
        border: "#d0d7de",
        borderStrong: "#afb8c1",
        gridLine: "#e4e8ec",
        muted: "#1f2937",
        faint: "#4b5563",
        iconFg: "#111827",
        accentFg: "#ffffff",
        accentSoft: "#a9d63f38",
        primaryBtn: "#4a6d0a",
        primaryBtnFg: "#ffffff",
        sel: "#e5f2c4",
        selInactive: "#ecf2dc",
        hover: "#edf2e4",
        hoverStrong: "#dde8c7",
      },
    },
    dark: {
      bg: "#0d1117",
      surface: "#12171e",
      chrome: "#090c10",
      text: "#f4f7fb",
      accent: "#a9d63f",
      folder: "#d29922",
      danger: "#f85149",
      ok: "#a9d63f",
      warn: "#e3b341",
      over: {
        toolbar: "#0d1117",
        raised: "#181e27",
        headerBg: "#0f141a",
        bandBg: "#10151c",
        border: "#21262d",
        borderStrong: "#30363d",
        gridLine: "#191e24",
        muted: "#d6e0ec",
        faint: "#a1aebd",
        iconFg: "#eef4fa",
        accentFg: "#0d1117",
        accentSoft: "#a9d63f24",
        primaryBtn: "#a9d63f",
        primaryBtnFg: "#0d1117",
        sel: "#1e2a12",
        selInactive: "#171d14",
        hover: "#192019",
        hoverStrong: "#232e1a",
      },
    },
  },
  {
    id: "nord",
    name: "Arctic Slate",
    tag: "Clean cool slate and glacier blue.",
    light: {
      bg: "#ffffff",
      surface: "#f4f7fb",
      chrome: "#eaf0f6",
      text: "#0f172a",
      accent: "#0284c7",
      folder: "#f59e0b",
    },
    dark: {
      bg: "#171c26",
      surface: "#1e2532",
      chrome: "#11161f",
      text: "#f4f7fb",
      accent: "#38bdf8",
      folder: "#fbbf24",
    },
  },
  {
    id: "lavender",
    name: "Violet Studio",
    tag: "Modern crisp violet & soft neutral gray.",
    light: {
      bg: "#ffffff",
      surface: "#f8f7fc",
      chrome: "#f0eef8",
      text: "#141024",
      accent: "#6d28d9",
      folder: "#f59e0b",
    },
    dark: {
      bg: "#16151f",
      surface: "#1d1b29",
      chrome: "#100f18",
      text: "#f5f3ff",
      accent: "#a78bfa",
      folder: "#fbbf24",
    },
  },
  {
    id: "mint",
    name: "Emerald Teal",
    tag: "Fresh botanical teal on clean neutral canvas.",
    light: {
      bg: "#ffffff",
      surface: "#f3faf8",
      chrome: "#e6f4f1",
      text: "#0b201c",
      accent: "#0d9488",
      folder: "#f59e0b",
    },
    dark: {
      bg: "#121a19",
      surface: "#172220",
      chrome: "#0c1211",
      text: "#f0fdf9",
      accent: "#2dd4bf",
      folder: "#fbbf24",
    },
  },
  {
    id: "forest",
    name: "Sage Leaf",
    tag: "Balanced sage green for calm focus.",
    light: {
      bg: "#ffffff",
      surface: "#f4f8f5",
      chrome: "#e8f0ea",
      text: "#0f1e14",
      accent: "#16a34a",
      folder: "#eab308",
    },
    dark: {
      bg: "#131915",
      surface: "#18211b",
      chrome: "#0d120f",
      text: "#f0f9f2",
      accent: "#4ade80",
      folder: "#facc15",
    },
  },
  {
    id: "paper",
    name: "Warm Ivory",
    tag: "Editorial warm white & terracotta accent.",
    light: {
      bg: "#fffdf9",
      surface: "#f9f6f0",
      chrome: "#f2ede3",
      text: "#1c1917",
      accent: "#ea580c",
      folder: "#d97706",
    },
    dark: {
      bg: "#1c1917",
      surface: "#24201d",
      chrome: "#141210",
      text: "#fafaf9",
      accent: "#fb923c",
      folder: "#f59e0b",
    },
  },
  {
    id: "night-owl",
    name: "Night Owl",
    tag: "Deep navy palette from Night Owl tokens.",
    light: {
      bg: "#fbfbfb",
      surface: "#f3f6fa",
      chrome: "#eaeff5",
      text: "#1a1929",
      accent: "#4876d6",
      folder: "#e0a545",
      over: {
        toolbar: "#eaeff5",
        border: "#cfd8e3",
        borderStrong: "#b3c0d1",
        muted: "#263242",
        faint: "#4b5563",
        sel: "#d3e8f8",
        selInactive: "#e6edf5",
        raised: "#ffffff",
        accentFg: "#ffffff",
      },
    },
    dark: {
      bg: "#011627",
      surface: "#071d2e",
      chrome: "#01111d",
      text: "#f0f5fb",
      accent: "#82aaff",
      folder: "#ecc48d",
      over: {
        toolbar: "#01111d",
        border: "#1d3b53",
        borderStrong: "#2b5272",
        muted: "#d4dfec",
        faint: "#9eb0c4",
        sel: "#1d3b53",
        selInactive: "#122b40",
        raised: "#0a2236",
        accentFg: "#011627",
      },
    },
  },
  {
    id: "studio",
    name: "Studio Paper",
    tag: "Airy crisp paper white & Studio Obsidian dark with calm neutral chrome.",
    light: {
      bg: "#ffffff",
      surface: "#f8f9fb",
      chrome: "#f4f5f7",
      text: "#111827",
      accent: "#1f2937",
      folder: "#d97706",
      danger: "#ef4444",
      ok: "#10b981",
      warn: "#d97706",
      over: {
        toolbar: "#f8f9fb",
        raised: "#ffffff",
        headerBg: "#f8f9fb",
        bandBg: "#fafbfc",
        border: "#eaecef",
        borderStrong: "#d6dae2",
        gridLine: "#f1f3f6",
        muted: "#4b5563",
        faint: "#6b7280",
        iconFg: "#374151",
        accentFg: "#ffffff",
        primaryBtn: "#111827",
        primaryBtnFg: "#ffffff",
        sel: "#eef1f5",
        selInactive: "#f3f4f6",
        hover: "#f3f4f6",
        hoverStrong: "#e5e7eb",
        blue: "#2563eb",
        emerald: "#10b981",
        amber: "#d97706",
      },
    },
    dark: {
      bg: "#111215",
      surface: "#0b0c0e",
      chrome: "#08090b",
      text: "#f3f4f6",
      accent: "#3b82f6",
      folder: "#f59e0b",
      danger: "#f43f5e",
      ok: "#34d399",
      warn: "#fbbf24",
      over: {
        toolbar: "#0b0c0e",
        raised: "#181a1f",
        headerBg: "#0e1014",
        bandBg: "#13151a",
        border: "#1e2026",
        borderStrong: "#2c2f38",
        gridLine: "#181a20",
        muted: "#c2c7d1",
        faint: "#8a909e",
        iconFg: "#d1d5db",
        accentFg: "#ffffff",
        primaryBtn: "#f3f4f6",
        primaryBtnFg: "#0b0c0e",
        sel: "#1d2028",
        selInactive: "#17191f",
        hover: "#191b22",
        hoverStrong: "#232630",
        blue: "#3b82f6",
        emerald: "#34d399",
        amber: "#f59e0b",
      },
    },
  },
  {
    id: "reagle",
    name: "Silver Aluminum",
    tag: "Matte brushed aluminum & anodized graphite with sage-mint accents.",
    light: {
      bg: "#DDDCD9",
      surface: "#D4D3D0",
      chrome: "#C9C8C4",
      text: "#18191C",
      accent: "#202226",
      folder: "#B45309",
      danger: "#DC2626",
      ok: "#3A9B74",
      warn: "#D97706",
      over: {
        toolbar: "#E3E2DF",
        raised: "#F2F2F0",
        headerBg: "#D7D6D3",
        bandBg: "#D9D8D5",
        border: "#C0BFBB",
        borderStrong: "#AAA9A4",
        gridLine: "#CCCBC7",
        muted: "#3D3F45",
        faint: "#63666E",
        iconFg: "#1F2024",
        accentFg: "#F5F5F3",
        primaryBtn: "#1D1E22",
        primaryBtnFg: "#F5F5F3",
        sel: "#F3F3F1",
        selInactive: "#E6E5E2",
        hover: "#E6E5E2",
        hoverStrong: "#D9D8D4",
        amber: "#D97706",
        blue: "#3B82F6",
        emerald: "#3A9B74",
      },
    },
    dark: {
      bg: "#16171A",
      surface: "#1B1C20",
      chrome: "#111215",
      text: "#F3F3F1",
      accent: "#E2E2DE",
      folder: "#D97706",
      danger: "#F87171",
      ok: "#6ED3A5",
      warn: "#FBBF24",
      over: {
        toolbar: "#181A1E",
        raised: "#25272C",
        headerBg: "#1D1E23",
        bandBg: "#18191D",
        border: "#2B2D33",
        borderStrong: "#3D4048",
        gridLine: "#23252A",
        muted: "#C8C9CE",
        faint: "#8E919A",
        iconFg: "#E7E7E4",
        accentFg: "#141518",
        primaryBtn: "#ECECE8",
        primaryBtnFg: "#141518",
        sel: "#282A30",
        selInactive: "#202228",
        hover: "#23252A",
        hoverStrong: "#2E3038",
        emerald: "#6ED3A5",
      },
    },
  },
  {
    id: "quartz",
    name: "Frosted Quartz",
    tag: "Frosted quartz mist silver & glazed periwinkle glass rims.",
    light: {
      bg: "#EAEDF2",
      surface: "#E2E6ED",
      chrome: "#D7DCE5",
      text: "#0F172A",
      accent: "#628FD0",
      folder: "#D97706",
      danger: "#E11D48",
      ok: "#10B981",
      warn: "#D97706",
      over: {
        toolbar: "#EEF1F6",
        raised: "#F7F9FC",
        headerBg: "#E5E9F1",
        bandBg: "#E6EAF0",
        border: "#CAD1DE",
        borderStrong: "#B1BBCB",
        gridLine: "#D9DFE9",
        muted: "#3B4759",
        faint: "#5C687A",
        iconFg: "#1E293B",
        accentFg: "#FFFFFF",
        primaryBtn: "#6F99D6",
        primaryBtnFg: "#0F172A",
        sel: "#DBE5F4",
        selInactive: "#E3EAF4",
        hover: "#E6ECF5",
        hoverStrong: "#D6E0EE",
        blue: "#628FD0",
        emerald: "#10B981",
      },
    },
    dark: {
      bg: "#12151C",
      surface: "#171B24",
      chrome: "#0E1016",
      text: "#F1F5F9",
      accent: "#88B2EE",
      folder: "#F59E0B",
      danger: "#FB7185",
      ok: "#34D399",
      warn: "#FBBF24",
      over: {
        toolbar: "#141820",
        raised: "#202634",
        headerBg: "#1A1F2B",
        bandBg: "#151922",
        border: "#293140",
        borderStrong: "#3A4458",
        gridLine: "#1E2430",
        muted: "#C7D0DE",
        faint: "#8A96A8",
        iconFg: "#E2E8F0",
        accentFg: "#0F172A",
        primaryBtn: "#88B2EE",
        primaryBtnFg: "#0F172A",
        sel: "#212B3D",
        selInactive: "#1A2231",
        hover: "#1D2433",
        hoverStrong: "#283247",
        blue: "#88B2EE",
      },
    },
  },
  {
    id: "graphite",
    name: "Monochrome",
    tag: "Minimal black, white and clean grays.",
    light: {
      bg: "#ffffff",
      surface: "#f7f7f7",
      chrome: "#efefef",
      text: "#0d1117",
      accent: "#18181b",
      folder: "#71717a",
    },
    dark: {
      bg: "#111113",
      surface: "#18181b",
      chrome: "#0a0a0c",
      text: "#ffffff",
      accent: "#e4e4e7",
      folder: "#a1a1aa",
    },
  },
  {
    id: "quairone",
    name: "QuairOne",
    tag: "QuairMatrix obsidian & clean studio light surfaces.",
    light: {
      bg: "#ffffff",
      surface: "#f3f3f5",
      chrome: "#ededf0",
      text: "#303035",
      accent: "#5b43e8",
      folder: "#d97706",
      over: {
        raised: "#ffffff",
        headerBg: "#f5f5f8",
        border: "#e2e2e8",
        borderStrong: "#d2d2dc",
        muted: "#52525b",
        faint: "#71717a",
      },
    },
    dark: {
      bg: "#060606",
      surface: "#0d0d0d",
      chrome: "#0a0a0c",
      text: "#f1f1f4",
      accent: "#8b7cf6",
      folder: "#fbbf24",
      over: {
        raised: "#1a1a1e",
        headerBg: "#121215",
        border: "#222228",
        borderStrong: "#34343c",
        muted: "#c6c6ce",
        faint: "#91919a",
      },
    },
  },
  {
    id: "naturalist",
    name: "Naturalist Paper",
    tag: "Warm botanical parchment light & forest slate dark.",
    light: {
      bg: "#f8f0e2",
      surface: "#f3e7d7",
      chrome: "#ece0c8",
      text: "#2b3527",
      accent: "#2f5743",
      folder: "#b45309",
      over: {
        raised: "#fbf5ea",
        headerBg: "#efe3cf",
        border: "#d8ceb8",
        borderStrong: "#c9bfa5",
        muted: "#3c4531",
        faint: "#5f6b52",
      },
    },
    dark: {
      bg: "#1b2119",
      surface: "#151a14",
      chrome: "#131712",
      text: "#f2ece0",
      accent: "#7cb593",
      folder: "#d4a868",
      over: {
        raised: "#232b20",
        headerBg: "#1e251c",
        border: "#2a3327",
        borderStrong: "#3d4739",
        muted: "#c9cfc0",
        faint: "#97a18c",
      },
    },
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    tag: "Latte pastel light & Mocha soft indigo dark.",
    light: {
      bg: "#eff1f5",
      surface: "#e6e9ef",
      chrome: "#dce0e8",
      text: "#4c4f69",
      accent: "#8839ef",
      folder: "#df8e1d",
      over: {
        raised: "#f7f8fa",
        headerBg: "#e6e9ef",
        border: "#ccd0da",
        borderStrong: "#bcc0cc",
        muted: "#5c5f77",
        faint: "#6c6f85",
      },
    },
    dark: {
      bg: "#1e1e2e",
      surface: "#181825",
      chrome: "#161622",
      text: "#eef1fb",
      accent: "#cba6f7",
      folder: "#f9e2af",
      over: {
        raised: "#313244",
        headerBg: "#212132",
        border: "#2d2e42",
        borderStrong: "#45475a",
        muted: "#c6cce6",
        faint: "#98a0be",
      },
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    tag: "Cool twilight slate & crisp daytime mist.",
    light: {
      bg: "#e1e2e7",
      surface: "#d5d6db",
      chrome: "#cbccd1",
      text: "#343b59",
      accent: "#34548a",
      folder: "#8f5e15",
      over: {
        raised: "#eaebef",
        headerBg: "#d5d6db",
        border: "#c4c6cf",
        borderStrong: "#b4b6c0",
        muted: "#485e7d",
        faint: "#5a6378",
      },
    },
    dark: {
      bg: "#1a1b26",
      surface: "#16161e",
      chrome: "#14151e",
      text: "#edf0fc",
      accent: "#7aa2f7",
      folder: "#e0af68",
      over: {
        raised: "#292e42",
        headerBg: "#1d2030",
        border: "#272c42",
        borderStrong: "#3b4261",
        muted: "#c2cbe8",
        faint: "#8e99bf",
      },
    },
  },
  {
    id: "rose-pine",
    name: "Rose Pine",
    tag: "Dawn warm rose parchment & Moon velvet plum.",
    light: {
      bg: "#faf4ed",
      surface: "#f2e9e1",
      chrome: "#e9dfd5",
      text: "#575279",
      accent: "#907aa9",
      folder: "#ea9d34",
      over: {
        raised: "#fffaf3",
        headerBg: "#f2e9e1",
        border: "#e4dcd5",
        borderStrong: "#dfdad9",
        muted: "#6e6a86",
        faint: "#88839c",
      },
    },
    dark: {
      bg: "#232136",
      surface: "#1f1d2e",
      chrome: "#1c1a2a",
      text: "#f2f0fa",
      accent: "#c4a7e7",
      folder: "#f6c177",
      over: {
        raised: "#393552",
        headerBg: "#26233a",
        border: "#322f4a",
        borderStrong: "#44415a",
        muted: "#c5c0db",
        faint: "#948fb0",
      },
    },
  },
  {
    id: "github",
    name: "GitHub",
    tag: "Clean GitHub Light canvas & GitHub Dark Dimmed.",
    light: {
      bg: "#ffffff",
      surface: "#f6f8fa",
      chrome: "#eaeef2",
      text: "#1f2328",
      accent: "#0969da",
      folder: "#9a6700",
      over: {
        raised: "#ffffff",
        headerBg: "#f6f8fa",
        border: "#d8dee4",
        borderStrong: "#d0d7de",
        muted: "#57606a",
        faint: "#6e7781",
      },
    },
    dark: {
      bg: "#0d1117",
      surface: "#010409",
      chrome: "#090c11",
      text: "#f0f6fc",
      accent: "#2f81f7",
      folder: "#d29922",
      over: {
        raised: "#21262d",
        headerBg: "#12171e",
        border: "#21262d",
        borderStrong: "#30363d",
        muted: "#c5d1de",
        faint: "#8b949e",
      },
    },
  },
];

export function resolveTheme(
  familyId: string,
  mode: ColorMode,
  userOverrides?: Record<string, string>,
  surfaceTone: SurfaceTone = "default",
  customAccent?: string | null,
): OwlTokens {
  const fam = FAMILIES.find((f) => f.id === familyId) ?? FAMILIES[0];
  const dark = mode === "dark";
  const seed = dark ? fam.dark : fam.light;
  const tonePreset = SURFACE_TONE_PRESETS.find((p) => p.id === surfaceTone);
  const toneOver = tonePreset ? (dark ? tonePreset.dark : tonePreset.light) : {};
  const u = userOverrides ?? {};
  const pick = (k: string, fallback: string) =>
    u[k] && isValidHexColor(u[k]) ? u[k].trim() : fallback;
  const pickSurface = (k: string, fallback: string) =>
    u[k] && isValidHexColor(u[k])
      ? u[k].trim()
      : toneOver[k] && isValidHexColor(toneOver[k])
        ? toneOver[k]
        : fallback;

  const validCustomAccent =
    customAccent && isValidHexColor(customAccent) ? customAccent.trim() : null;
  const hasCustomAccent = Boolean(u.accent && isValidHexColor(u.accent)) || Boolean(validCustomAccent);

  const bg = pickSurface("bg", seed.bg);
  const surface = pickSurface("surface", seed.surface);
  const chrome = pickSurface("chrome", seed.chrome);
  const text = pickSurface("text", seed.text);
  const accent = pick("accent", validCustomAccent ?? seed.accent);
  const folder = pick("folder", seed.folder);
  const over = seed.over ?? {};

  const danger = pick("danger", seed.danger ?? (dark ? "#fb7185" : "#e11d48"));
  const ok = pick("ok", seed.ok ?? (dark ? "#34d399" : "#059669"));
  const warn = pick("warn", seed.warn ?? (dark ? "#fbbf24" : "#d97706"));

  const blue = pick("blue", over.blue ?? (dark ? "#60a5fa" : "#2563eb"));
  const emerald = pick("emerald", over.emerald ?? (dark ? "#34d399" : "#059669"));
  const violet = pick("violet", over.violet ?? (dark ? "#a78bfa" : "#7c3aed"));
  const amber = pick("amber", over.amber ?? (dark ? "#fbbf24" : "#d97706"));
  const rose = pick("rose", over.rose ?? (dark ? "#fb7185" : "#e11d48"));

  const accentFg = pick(
    "accentFg",
    hasCustomAccent
      ? wantsDarkText(accent)
        ? "#0b111a"
        : "#ffffff"
      : (over.accentFg ?? (wantsDarkText(accent) ? "#0b111a" : "#ffffff")),
  );

  const primaryBtn = pick(
    "primaryBtn",
    over.primaryBtn ?? (dark ? "#f4f4f5" : "#18181b"),
  );
  const primaryBtnFg = pick(
    "primaryBtnFg",
    over.primaryBtnFg ?? (dark ? "#111114" : "#ffffff"),
  );

  return {
    familyId: fam.id,
    familyName: fam.name,
    dark,
    bg,
    surface,
    chrome,
    toolbar: pickSurface("toolbar", over.toolbar ?? surface),
    raised: pickSurface(
      "raised",
      over.raised ?? (dark ? mixHex(surface, "#ffffff", 0.05) : "#ffffff"),
    ),
    headerBg: pickSurface("headerBg", over.headerBg ?? surface),
    bandBg: pickSurface("bandBg", over.bandBg ?? mixHex(bg, surface, 0.55)),
    border: pickSurface("border", over.border ?? mixHex(bg, text, dark ? 0.13 : 0.11)),
    borderStrong: pickSurface(
      "borderStrong",
      over.borderStrong ?? mixHex(bg, text, dark ? 0.22 : 0.2),
    ),
    gridLine: pickSurface(
      "gridLine",
      over.gridLine ?? mixHex(bg, text, dark ? 0.08 : 0.065),
    ),
    text,
    muted: pickSurface("muted", over.muted ?? mixHex(bg, text, dark ? 0.86 : 0.82)),
    faint: pickSurface("faint", over.faint ?? mixHex(bg, text, dark ? 0.68 : 0.66)),
    iconFg: pickSurface("iconFg", over.iconFg ?? (dark ? "#f1f5f9" : "#111827")),
    accent,
    accentFg,
    accentSoft: pick(
      "accentSoft",
      hasCustomAccent
        ? withAlpha(accent, dark ? 0.18 : 0.12)
        : (over.accentSoft ?? withAlpha(accent, dark ? 0.18 : 0.12)),
    ),
    accentBorder: withAlpha(accent, dark ? 0.36 : 0.28),
    primaryBtn,
    primaryBtnFg,
    sel: pick(
      "sel",
      hasCustomAccent || Boolean(u.bg) || Boolean(toneOver.bg)
        ? mixHex(bg, accent, dark ? 0.28 : 0.14)
        : (over.sel ?? mixHex(bg, accent, dark ? 0.28 : 0.14)),
    ),
    selInactive: pick(
      "selInactive",
      over.selInactive ?? mixHex(bg, text, dark ? 0.1 : 0.065),
    ),
    hover: pick("hover", over.hover ?? withAlpha(text, dark ? 0.08 : 0.06)),
    hoverStrong: pick(
      "hoverStrong",
      over.hoverStrong ?? withAlpha(text, dark ? 0.14 : 0.11),
    ),
    press: pick("press", over.press ?? withAlpha(text, dark ? 0.16 : 0.12)),
    scrim: dark ? "#0000007a" : "#0f172a3d",
    danger,
    dangerSoft: withAlpha(danger, dark ? 0.16 : 0.09),
    ok,
    okSoft: withAlpha(ok, dark ? 0.16 : 0.09),
    warn,
    warnSoft: withAlpha(warn, dark ? 0.18 : 0.11),
    blue,
    blueSoft: dark ? withAlpha(blue, 0.14) : "#eff6ff",
    blueBorder: withAlpha(blue, dark ? 0.32 : 0.22),
    emerald,
    emeraldSoft: dark ? withAlpha(emerald, 0.14) : "#ecfdf5",
    emeraldBorder: withAlpha(emerald, dark ? 0.32 : 0.22),
    violet,
    violetSoft: dark ? withAlpha(violet, 0.14) : "#f5f3ff",
    violetBorder: withAlpha(violet, dark ? 0.32 : 0.22),
    amber,
    amberSoft: dark ? withAlpha(amber, 0.15) : "#fffbeb",
    amberBorder: withAlpha(amber, dark ? 0.34 : 0.24),
    rose,
    roseSoft: dark ? withAlpha(rose, 0.15) : "#fff1f2",
    roseBorder: withAlpha(rose, dark ? 0.34 : 0.24),
    neutralPillBg: dark ? mixHex(surface, "#ffffff", 0.05) : "#f4f5f7",
    neutralPillBorder: dark ? mixHex(bg, text, 0.16) : "#e2e5eb",
    folder,
    folderDk: mixHex(folder, "#000000", 0.2),
    fileBg: dark ? mixHex(surface, "#ffffff", 0.04) : "#ffffff",
    fileBd: mixHex(bg, text, dark ? 0.22 : 0.18),
    closeHover: "#c42b1c",
    mark: dark ? "#fb923c" : "#ea580c",
    extDoc: dark ? "#60a5fa" : "#2563eb",
    extData: dark ? "#fbbf24" : "#d97706",
    extCode: dark ? "#38bdf8" : "#0284c7",
    extPdf: dark ? "#fb7185" : "#e11d48",
    extImage: dark ? "#34d399" : "#059669",
    extArchive: dark ? "#d9a066" : "#a16207",
    extAudio: dark ? "#a78bfa" : "#7c3aed",
    extOther: dark ? "#cbd5e1" : "#334155",
  };
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

/**
 * Curated iconic brand & category palette for common file extensions.
 * Dynamic Windows software/shell icon accents override unique `.exe`/`.lnk`/`.msi`/`.url`
 * shortcuts and colorize long-tail/unknown extensions outside this table.
 */
export const CURATED_EXT_COLORS: Record<string, string> = {
  // Mobile & Desktop Applications / System / Shortcuts
  apk: "#3DDC84",
  aab: "#3DDC84",
  exe: "#3B82F6",
  msi: "#3B82F6",
  dll: "#0EA5E9",
  sys: "#0EA5E9",
  lnk: "#06B6D4",
  url: "#06B6D4",
  // Office & Documents
  doc: "#2563EB",
  docx: "#2563EB",
  rtf: "#2563EB",
  xls: "#16A34A",
  xlsx: "#16A34A",
  csv: "#16A34A",
  ppt: "#EA580C",
  pptx: "#EA580C",
  pdf: "#E11D48",
  md: "#6366F1",
  markdown: "#6366F1",
  txt: "#64748B",
  log: "#64748B",
  // Programming Languages & Web
  rs: "#DE5E31",
  ts: "#3178C6",
  tsx: "#3178C6",
  js: "#EAB308",
  jsx: "#EAB308",
  mjs: "#EAB308",
  cjs: "#EAB308",
  py: "#3776AB",
  go: "#00ADD8",
  html: "#E34F26",
  htm: "#E34F26",
  css: "#264DE4",
  scss: "#C6538C",
  c: "#0284C7",
  h: "#0284C7",
  cpp: "#0284C7",
  cc: "#0284C7",
  hpp: "#0284C7",
  cs: "#7C3AED",
  java: "#EA580C",
  lua: "#2563EB",
  // Terminal Scripts
  ps1: "#10B981",
  sh: "#10B981",
  bash: "#10B981",
  bat: "#10B981",
  cmd: "#10B981",
  // Data & Config
  json: "#D97706",
  jsonc: "#D97706",
  toml: "#D97706",
  yaml: "#D97706",
  yml: "#D97706",
  xml: "#D97706",
  sql: "#D97706",
  db: "#D97706",
  sqlite: "#D97706",
  ini: "#D97706",
  cfg: "#D97706",
  conf: "#D97706",
  env: "#D97706",
  // Images & Design
  png: "#10B981",
  jpg: "#10B981",
  jpeg: "#10B981",
  webp: "#10B981",
  gif: "#10B981",
  bmp: "#10B981",
  ico: "#10B981",
  svg: "#F97316",
  psd: "#8B5CF6",
  ai: "#F97316",
  fig: "#A855F7",
  // Video & Audio
  mp4: "#EC4899",
  mkv: "#EC4899",
  mov: "#EC4899",
  avi: "#EC4899",
  webm: "#EC4899",
  mp3: "#8B5CF6",
  wav: "#8B5CF6",
  flac: "#8B5CF6",
  ogg: "#8B5CF6",
  m4a: "#8B5CF6",
  // Archives, Disc Images & Fonts
  zip: "#D97706",
  "7z": "#D97706",
  rar: "#D97706",
  tar: "#D97706",
  gz: "#D97706",
  tgz: "#D97706",
  bz2: "#D97706",
  xz: "#D97706",
  iso: "#0D9488",
  img: "#0D9488",
  dmg: "#0D9488",
  ttf: "#C026D3",
  otf: "#C026D3",
  woff: "#C026D3",
  woff2: "#C026D3",
};

const SOFTWARE_ICON_EXTS = new Set(["exe", "lnk", "msi", "url", "ico", "scr"]);

function normalizeExtKey(opts?: {
  ext?: string;
  tag?: string;
  name?: string;
}): string {
  if (opts?.ext && opts.ext.trim()) {
    return opts.ext.trim().replace(/^\./, "").toLowerCase();
  }
  if (opts?.name) {
    const m = opts.name.trim().toLowerCase().match(/\.([a-z0-9]{1,10})$/);
    if (m) return m[1];
  }
  if (opts?.tag && opts.tag.trim()) {
    return opts.tag.trim().toLowerCase();
  }
  return "";
}

/**
 * Calibrates any brand or extracted Windows software icon hex into a readable
 * `{ fg, bg, border }` badge palette for the active light or dark theme.
 */
export function calibrateBadgeFromHex(
  rawHex: string,
  t: OwlTokens,
): { bg: string; border: string; fg: string } {
  const base = rawHex.trim();
  const surfaceRef = t.dark ? t.bg : mixHex("#ffffff", base, 0.1);
  let fg = base;

  if (t.dark) {
    // Lift dark brand tones (e.g. #2563EB, #3776AB) so text pops cleanly on dark surfaces.
    for (let step = 1; step <= 8 && contrast(fg, surfaceRef) < 5.0; step++) {
      fg = mixHex(base, "#ffffff", step * 0.08);
    }
    return {
      fg,
      bg: withAlpha(fg, 0.16),
      border: withAlpha(fg, 0.36),
    };
  }

  // Deepen very bright brand tones (e.g. #3DDC84, #EAB308, #00ADD8) for crisp light-mode legibility.
  for (let step = 1; step <= 8 && contrast(fg, surfaceRef) < 4.5; step++) {
    fg = mixHex(base, "#0f172a", step * 0.08);
  }
  return {
    fg,
    bg: mixHex("#ffffff", base, 0.12),
    border: withAlpha(fg, 0.28),
  };
}

export function badgePaletteForEntry(
  kind: "folder" | "file",
  extCategory: string,
  t: OwlTokens,
  opts?: {
    ext?: string;
    tag?: string;
    name?: string;
    iconAccent?: string | null;
  },
): { bg: string; border: string; fg: string } {
  if (kind === "folder") {
    return { bg: t.amberSoft, border: t.amberBorder, fg: t.amber };
  }

  const extKey = normalizeExtKey(opts);
  const dynamicAccent =
    opts?.iconAccent && isValidHexColor(opts.iconAccent)
      ? opts.iconAccent.trim()
      : null;

  // 1. Unique executables / shortcuts prefer their extracted Windows software icon color!
  if (dynamicAccent && SOFTWARE_ICON_EXTS.has(extKey)) {
    return calibrateBadgeFromHex(dynamicAccent, t);
  }

  // 2. Curated iconic brand & file-type colors
  if (extKey && CURATED_EXT_COLORS[extKey]) {
    return calibrateBadgeFromHex(CURATED_EXT_COLORS[extKey], t);
  }

  // 3. Long-tail / unknown extensions use their extracted Windows shell icon accent
  if (dynamicAccent) {
    return calibrateBadgeFromHex(dynamicAccent, t);
  }

  // 4. Category fallbacks
  switch (extCategory) {
    case "app":
      return calibrateBadgeFromHex("#3B82F6", t);
    case "sys":
      return calibrateBadgeFromHex("#0EA5E9", t);
    case "link":
      return calibrateBadgeFromHex("#06B6D4", t);
    case "code":
      return { bg: t.blueSoft, border: t.blueBorder, fg: t.blue };
    case "script":
    case "image":
      return { bg: t.emeraldSoft, border: t.emeraldBorder, fg: t.emerald };
    case "doc":
      return calibrateBadgeFromHex("#2563EB", t);
    case "sheet":
      return calibrateBadgeFromHex("#16A34A", t);
    case "slide":
      return calibrateBadgeFromHex("#EA580C", t);
    case "text":
      return calibrateBadgeFromHex("#64748B", t);
    case "data":
    case "archive":
      return { bg: t.amberSoft, border: t.amberBorder, fg: t.amber };
    case "pdf":
      return { bg: t.roseSoft, border: t.roseBorder, fg: t.rose };
    case "design":
      return calibrateBadgeFromHex("#A855F7", t);
    case "video":
      return calibrateBadgeFromHex("#EC4899", t);
    case "audio":
      return { bg: t.violetSoft, border: t.violetBorder, fg: t.violet };
    case "disc":
      return calibrateBadgeFromHex("#0D9488", t);
    case "font":
      return calibrateBadgeFromHex("#C026D3", t);
    default:
      return {
        bg: t.neutralPillBg,
        border: t.neutralPillBorder,
        fg: t.muted,
      };
  }
}

export function sizeTierStyle(
  ratio: number,
  t: OwlTokens,
): { bar: string; heatBg: string; text: string } {
  if (ratio <= 0) {
    return { bar: "transparent", heatBg: "transparent", text: t.muted };
  }
  if (ratio >= 0.72) {
    return { bar: t.rose, heatBg: t.roseSoft, text: t.rose };
  }
  if (ratio >= 0.25) {
    return { bar: t.amber, heatBg: t.amberSoft, text: t.amber };
  }
  if (ratio >= 0.05) {
    return { bar: t.blue, heatBg: "transparent", text: t.text };
  }
  return { bar: t.emerald, heatBg: "transparent", text: t.muted };
}
