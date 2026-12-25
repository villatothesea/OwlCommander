import { signal } from "nsh";

export type LangCode = "en" | "zh-CN" | "zh-TW" | "de" | "fr" | "ja" | "ko";

export const LANGS: readonly { code: LangCode; name: string }[] = [
  { code: "en", name: "English" },
  { code: "zh-CN", name: "简体中文" },
  { code: "zh-TW", name: "繁體中文" },
  { code: "de", name: "Deutsch" },
  { code: "fr", name: "Français" },
  { code: "ja", name: "日本語" },
  { code: "ko", name: "한국어" },
] as const;

export const lang = signal<LangCode>("en");
const activeLocaleDict = signal<Record<string, string> | null>(null);
const localeCache = new Map<LangCode, Record<string, string>>();
const pendingLoads = new Map<LangCode, Promise<Record<string, string>>>();

function importLocaleChunk(code: Exclude<LangCode, "en">): Promise<{ default: Record<string, string> }> {
  switch (code) {
    case "zh-CN":
      return import("./locales/zh-CN");
    case "zh-TW":
      return import("./locales/zh-TW");
    case "de":
      return import("./locales/de");
    case "fr":
      return import("./locales/fr");
    case "ja":
      return import("./locales/ja");
    case "ko":
      return import("./locales/ko");
  }
}

export function loadLocale(code: LangCode): Promise<Record<string, string> | null> {
  if (code === "en") {
    activeLocaleDict.set(null);
    return Promise.resolve(null);
  }
  const cached = localeCache.get(code);
  if (cached) {
    if (lang() === code) activeLocaleDict.set(cached);
    return Promise.resolve(cached);
  }
  let inflight = pendingLoads.get(code);
  if (!inflight) {
    inflight = importLocaleChunk(code)
      .then((mod) => {
        const dict = mod.default ?? {};
        localeCache.set(code, dict);
        pendingLoads.delete(code);
        if (lang() === code) {
          activeLocaleDict.set(dict);
        }
        return dict;
      })
      .catch(() => {
        pendingLoads.delete(code);
        return {};
      });
    pendingLoads.set(code, inflight);
  }
  return inflight;
}

export function parseLangCode(raw: string | undefined | null): LangCode {
  switch (raw) {
    case "zh-CN":
    case "zh-TW":
    case "de":
    case "fr":
    case "ja":
    case "ko":
      return raw;
    default:
      return "en";
  }
}

export function setLang(next: LangCode): void {
  lang.set(next);
  if (next === "en") {
    activeLocaleDict.set(null);
    return;
  }
  const cached = localeCache.get(next);
  if (cached) {
    activeLocaleDict.set(cached);
    return;
  }
  void loadLocale(next);
}

export async function setLangAsync(next: LangCode): Promise<void> {
  lang.set(next);
  await loadLocale(next);
}

export function langNativeName(code: LangCode): string {
  return LANGS.find((l) => l.code === code)?.name ?? "English";
}

export function t(key: string): string {
  const code = lang();
  if (code === "en") return key;
  const dict = activeLocaleDict();
  return dict?.[key] ?? key;
}

export function tf(key: string, params: Record<string, string | number>): string {
  let out = t(key);
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll(`{${k}}`, String(v));
  }
  return out;
}
