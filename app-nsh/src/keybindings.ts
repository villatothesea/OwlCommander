import type { KeymapProfile } from "./state";

export interface KeybindingEntry {
  id: string;
  action: string;
  category: string;
  win: string;
  yazi: string;
  tc: string;
}

export const KEYBINDING_CATALOG: KeybindingEntry[] = [
  { id: "palette", action: "Command palette", category: "View", win: "Ctrl+K", yazi: "Ctrl+K", tc: "Ctrl+P" },
  { id: "find", action: "Find in pane", category: "Search", win: "Ctrl+F", yazi: "/", tc: "Ctrl+S" },
  { id: "global-search", action: "Search in files", category: "Search", win: "Alt+F7", yazi: "s", tc: "Alt+F7" },
  { id: "address", action: "Go to path", category: "Navigation", win: "Ctrl+L", yazi: "g /", tc: "Alt+D" },
  { id: "parent", action: "Parent folder", category: "Navigation", win: "Backspace", yazi: "h", tc: "Backspace" },
  { id: "enter", action: "Open / enter", category: "Navigation", win: "Enter", yazi: "l", tc: "Enter" },
  { id: "back-fwd", action: "History Back / Forward", category: "Navigation", win: "Alt+Left / Right", yazi: "H / L", tc: "Alt+Left / Right" },
  { id: "view-file", action: "View file (Quick Look)", category: "View", win: "Space", yazi: "Space", tc: "F3" },
  { id: "edit-file", action: "Edit file", category: "Files", win: "F4", yazi: "e", tc: "F4" },
  { id: "copy", action: "Copy (TC: to opposite pane)", category: "Clipboard", win: "Ctrl+C", yazi: "y", tc: "F5" },
  { id: "cut", action: "Cut / Move (TC: to opposite pane)", category: "Clipboard", win: "Ctrl+X", yazi: "x", tc: "F6" },
  { id: "paste", action: "Paste", category: "Clipboard", win: "Ctrl+V", yazi: "p", tc: "Ctrl+V" },
  { id: "rename", action: "Rename", category: "Files", win: "F2", yazi: "r", tc: "Shift+F6" },
  { id: "recycle", action: "Move to Recycle Bin", category: "Files", win: "Delete", yazi: "d", tc: "F8" },
  { id: "perm-delete", action: "Delete permanently", category: "Files", win: "Shift+Delete", yazi: "D", tc: "Shift+F8" },
  { id: "new-folder", action: "New folder", category: "Files", win: "Ctrl+Shift+N", yazi: "a", tc: "F7" },
  { id: "mark-next", action: "Mark & move down", category: "Selection", win: "Insert", yazi: "Insert", tc: "Insert" },
  { id: "swap-panes", action: "Swap left / right panes", category: "Tabs & panes", win: "Ctrl+U", yazi: "Ctrl+U", tc: "Ctrl+U" },
  { id: "undo", action: "Undo", category: "Files", win: "Ctrl+Z", yazi: "u", tc: "Ctrl+Z" },
  { id: "redo", action: "Redo", category: "Files", win: "Ctrl+Y", yazi: "Ctrl+R", tc: "Ctrl+Y" },
  { id: "pack", action: "Pack archive", category: "Archive", win: "Alt+F5", yazi: "Alt+F5", tc: "Alt+F5" },
  { id: "hidden", action: "Toggle hidden files", category: "View", win: "Ctrl+H", yazi: ".", tc: "Ctrl+H" },
  { id: "sidebar", action: "Toggle Side Dock", category: "Layout", win: "Ctrl+B", yazi: "Ctrl+B", tc: "Ctrl+F8" },
  { id: "new-tab", action: "New workspace tab", category: "Tabs & panes", win: "Ctrl+T", yazi: "t", tc: "Ctrl+T" },
  { id: "cycle-pane", action: "Switch active pane", category: "Tabs & panes", win: "Tab", yazi: "Tab", tc: "Tab" },
  { id: "quick-look", action: "Quick Look preview", category: "View", win: "Space", yazi: "Space", tc: "Ctrl+Q" },
  { id: "select-all", action: "Select all visible", category: "Selection", win: "Ctrl+A", yazi: "Ctrl+A", tc: "Ctrl+A" },
  { id: "refresh", action: "Refresh directory", category: "View", win: "F5", yazi: "Ctrl+Shift+R", tc: "Ctrl+R" },
  { id: "shell", action: "Shell command", category: "Tools", win: ":", yazi: ";", tc: "Ctrl+O" },
];

const RESERVED_KEYSTROKES = new Set(["ctrl+q", "mod+q", "alt+f4", "f11"]);

const VALID_KEYS = new Set([
  "space", "enter", "escape", "tab", "backspace", "delete", "insert",
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
  "plus", "minus", "/", ".", ";", "[", "]", ",", "`", "-", "=",
  ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`),
  ..."abcdefghijklmnopqrstuvwxyz0123456789".split(""),
]);

export function normalizeShortcutToKeystroke(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes(" ")) return null;
  if (trimmed === ":") return "shift+;";
  if (trimmed === "?") return "shift+/";
  if (trimmed.length === 1 && trimmed >= "A" && trimmed <= "Z") {
    return `shift+${trimmed.toLowerCase()}`;
  }
  const parts = trimmed.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const mods: string[] = [];
  let key = "";
  for (let i = 0; i < parts.length; i++) {
    const low = parts[i].toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast) {
      if (low === "ctrl" || low === "control" || low === "mod" || low === "cmd" || low === "cmdorctrl") {
        if (!mods.includes("mod")) mods.push("mod");
      } else if (low === "shift") {
        if (!mods.includes("shift")) mods.push("shift");
      } else if (low === "alt" || low === "option" || low === "opt") {
        if (!mods.includes("alt")) mods.push("alt");
      } else {
        return null;
      }
    } else {
      key = low === "del" ? "delete" : low === "ins" ? "insert" : low === "esc" ? "escape" : low === "return" ? "enter" : low;
    }
  }
  if (!VALID_KEYS.has(key)) return null;
  const stroke = mods.length > 0 ? `${mods.join("+")}+${key}` : key;
  if (RESERVED_KEYSTROKES.has(stroke)) return null;
  return stroke;
}

export function resolveActiveKeybindings(
  profile: KeymapProfile,
  custom: Record<string, string>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const row of KEYBINDING_CATALOG) {
    if (row.id === "enter" || row.id === "quick-look" || row.id === "back-fwd") continue;
    const base = profile === "yazi" ? row.yazi : profile === "tc" ? row.tc : row.win;
    const chord = custom[row.id] ?? base;
    const stroke = normalizeShortcutToKeystroke(chord);
    if (stroke) {
      map[stroke] = row.id;
    }
  }
  // Always keep standard fallback Ctrl+F search popup & Shift+? help unless overridden
  if (!map["mod+f"]) map["mod+f"] = "search-popup";
  if (!map["shift+/"]) map["shift+/"] = "keymap-help";
  if (!map["mod+g"]) map["mod+g"] = "toggle-filter";
  if (!map["up"]) map["up"] = "move-up";
  if (!map["down"]) map["down"] = "move-down";
  if (!map["left"]) map["left"] = "tree-left";
  if (!map["right"]) map["right"] = "tree-right";
  if (!map["alt+left"]) map["alt+left"] = "go-back";
  if (!map["alt+right"]) map["alt+right"] = "go-forward";
  if (!map["alt+up"]) map["alt+up"] = "parent";
  if (profile === "yazi") {
    if (!map["shift+h"]) map["shift+h"] = "go-back";
    if (!map["shift+l"]) map["shift+l"] = "go-forward";
  }
  return map;
}
