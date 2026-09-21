//! Keymap wiring (user keymap.toml overlay + dynamic KeyBinding helpers).
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WiredCommand {
    Escape,
    CloseTab,
    Leave,
    EnterOrOpen,
    Open,
    Yank,
    YankCut,
    Paste,
    Remove,
    Rename,
    Refresh,
    Back,
    Forward,
    ArrowPrev,
    ArrowNext,
    NewTab,
    SelectAll,
    ToggleHidden,
    Find,
    Search,
    Cd,
    Sort,
    ToggleVisual,
    ToggleSelect,
    FocusFilter,
}

pub fn resolve_run(run: &str) -> Option<WiredCommand> {
    let run = run.trim();
    let head = run.split_whitespace().next().unwrap_or(run);
    match head {
        "escape" => Some(WiredCommand::Escape),
        "close" => Some(WiredCommand::CloseTab),
        "leave" => Some(WiredCommand::Leave),
        "enter" => Some(WiredCommand::EnterOrOpen),
        "open" => Some(WiredCommand::Open),
        "yank" => Some(if run.contains("--cut") {
            WiredCommand::YankCut
        } else {
            WiredCommand::Yank
        }),
        "paste" => Some(WiredCommand::Paste),
        "remove" => Some(WiredCommand::Remove),
        "rename" => Some(WiredCommand::Rename),
        "refresh" => Some(WiredCommand::Refresh),
        "back" => Some(WiredCommand::Back),
        "forward" => Some(WiredCommand::Forward),
        "arrow" => {
            if run.contains("top") || run.contains("-1") || run.contains("prev") {
                Some(WiredCommand::ArrowPrev)
            } else {
                Some(WiredCommand::ArrowNext)
            }
        }
        "tab_create" => Some(WiredCommand::NewTab),
        "create" if run.contains("tab") => Some(WiredCommand::NewTab),
        "hidden" => Some(WiredCommand::ToggleHidden),
        "toggle" if run.contains("hidden") => Some(WiredCommand::ToggleHidden),
        "select_all" => Some(WiredCommand::SelectAll),
        "find" | "filter" => Some(WiredCommand::Find),
        "search" => Some(WiredCommand::Search),
        "cd" => Some(WiredCommand::Cd),
        "sort" => Some(WiredCommand::Sort),
        "visual" | "visual_mode" => Some(WiredCommand::ToggleVisual),
        "toggle_selection" | "select" if !run.contains("all") => Some(WiredCommand::ToggleSelect),
        "focus_filter" => Some(WiredCommand::FocusFilter),
        _ => None,
    }
}

/// Default single-key bindings used when no user keymap is present.
pub fn default_single_keys() -> HashMap<char, WiredCommand> {
    HashMap::from([
        ('h', WiredCommand::Leave),
        ('l', WiredCommand::EnterOrOpen),
        ('j', WiredCommand::ArrowNext),
        ('k', WiredCommand::ArrowPrev),
        ('y', WiredCommand::Yank),
        ('x', WiredCommand::YankCut),
        ('p', WiredCommand::Paste),
        ('d', WiredCommand::Remove),
        ('r', WiredCommand::Rename),
        ('o', WiredCommand::Open),
        ('q', WiredCommand::CloseTab),
        ('u', WiredCommand::Back),
        ('i', WiredCommand::Forward),
        ('R', WiredCommand::Refresh),
        ('a', WiredCommand::SelectAll),
        ('.', WiredCommand::ToggleHidden),
        ('t', WiredCommand::NewTab),
        ('/', WiredCommand::Find),
        ('f', WiredCommand::Search),
        ('g', WiredCommand::Cd),
        ('s', WiredCommand::Sort),
        ('v', WiredCommand::ToggleVisual),
        (' ', WiredCommand::ToggleSelect),
    ])
}

/// Labels for which-key popover (Chinese).
pub fn which_key_labels() -> Vec<(char, &'static str)> {
    vec![
        ('h', "上级"),
        ('l', "进入/打开"),
        ('j', "下一项"),
        ('k', "上一项"),
        ('y', "复制"),
        ('x', "剪切"),
        ('p', "粘贴"),
        ('d', "删除"),
        ('r', "重命名"),
        ('o', "打开"),
        ('q', "关闭页签"),
        ('u', "后退"),
        ('i', "前进"),
        ('t', "新页签"),
        ('a', "全选"),
        ('.', "显隐隐藏项"),
        ('R', "刷新"),
        ('/', "过滤"),
        ('f', "搜索"),
        ('g', "跳转 cd"),
        ('s', "循环排序"),
        ('v', "可视模式"),
        (' ', "切换选中"),
    ]
}

pub fn command_label(cmd: WiredCommand) -> &'static str {
    match cmd {
        WiredCommand::Escape => "取消",
        WiredCommand::CloseTab => "关闭页签",
        WiredCommand::Leave => "上级",
        WiredCommand::EnterOrOpen => "进入/打开",
        WiredCommand::Open => "打开",
        WiredCommand::Yank => "复制",
        WiredCommand::YankCut => "剪切",
        WiredCommand::Paste => "粘贴",
        WiredCommand::Remove => "删除",
        WiredCommand::Rename => "重命名",
        WiredCommand::Refresh => "刷新",
        WiredCommand::Back => "后退",
        WiredCommand::Forward => "前进",
        WiredCommand::ArrowPrev => "上一项",
        WiredCommand::ArrowNext => "下一项",
        WiredCommand::NewTab => "新页签",
        WiredCommand::SelectAll => "全选",
        WiredCommand::ToggleHidden => "显隐隐藏项",
        WiredCommand::Find => "过滤",
        WiredCommand::Search => "搜索",
        WiredCommand::Cd => "跳转",
        WiredCommand::Sort => "排序",
        WiredCommand::ToggleVisual => "可视模式",
        WiredCommand::ToggleSelect => "切换选中",
        WiredCommand::FocusFilter => "聚焦过滤",
    }
}

pub fn user_keymap_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(PathBuf::from(appdata).join("yazi").join("config").join("keymap.toml"));
    }
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
        return Some(PathBuf::from(xdg).join("yazi").join("keymap.toml"));
    }
    if let Some(home) = std::env::var_os("HOME") {
        return Some(PathBuf::from(home).join(".config").join("yazi").join("keymap.toml"));
    }
    None
}

#[derive(Clone, Debug)]
pub struct KeymapEntry {
    pub on: String,
    pub run: String,
    pub desc: String,
}

fn strip_quotes(s: &str) -> String {
    s.trim().trim_matches(|c| c == '"' || c == '\'').to_string()
}

/// Merge defaults + user keymap.toml into single-char map where possible.
pub fn load_single_key_map() -> HashMap<char, WiredCommand> {
    let mut map = default_single_keys();
    for e in load_keymap_entries() {
        if let Some(cmd) = resolve_run(&e.run) {
            let on = e.on.trim();
            // Single char or quoted single char
            let ch = if on.chars().count() == 1 {
                on.chars().next()
            } else if on.len() >= 3 && (on.starts_with('"') || on.starts_with('\'')) {
                let inner = strip_quotes(on);
                if inner.chars().count() == 1 {
                    inner.chars().next()
                } else {
                    None
                }
            } else {
                None
            };
            if let Some(c) = ch {
                map.insert(c, cmd);
            }
        }
    }
    map
}

/// Convert a keymap `on` string to a GPUI KeyBinding chord when possible.
/// Returns (chord, WiredCommand) pairs for dynamic registration.
pub fn dynamic_keybinding_specs() -> Vec<(String, WiredCommand)> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for e in load_keymap_entries() {
        let Some(cmd) = resolve_run(&e.run) else {
            continue;
        };
        if let Some(chord) = on_to_gpui_chord(&e.on) {
            if seen.insert(chord.clone()) {
                out.push((chord, cmd));
            }
        }
    }
    // Ensure find/search/cd/hidden/sort/back/forward appear
    for (chord, cmd) in [
        ("/", WiredCommand::Find),
        ("ctrl-g", WiredCommand::Find),
        ("f", WiredCommand::Search),
        ("g", WiredCommand::Cd),
        (".", WiredCommand::ToggleHidden),
        ("s", WiredCommand::Sort),
        ("u", WiredCommand::Back),
        ("i", WiredCommand::Forward),
        ("v", WiredCommand::ToggleVisual),
        ("space", WiredCommand::ToggleSelect),
    ] {
        if seen.insert(chord.to_string()) {
            out.push((chord.to_string(), cmd));
        }
    }
    out
}

fn on_to_gpui_chord(on: &str) -> Option<String> {
    let on = strip_quotes(on.trim());
    if on.is_empty() {
        return None;
    }
    // Arrays like ["<C-s>"] already stripped to content
    let s = on
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim()
        .trim_matches('"')
        .trim_matches('\'');
    // Yazi uses <C-x>, <A-left>, etc.
    let s = s.trim_matches(|c| c == '<' || c == '>');
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("c-") || lower.starts_with("ctrl-") {
        let key = lower
            .trim_start_matches("c-")
            .trim_start_matches("ctrl-");
        return Some(format!("ctrl-{key}"));
    }
    if lower.starts_with("a-") || lower.starts_with("alt-") {
        let key = lower.trim_start_matches("a-").trim_start_matches("alt-");
        return Some(format!("alt-{key}"));
    }
    if lower.starts_with("s-") || lower.starts_with("shift-") {
        let key = lower
            .trim_start_matches("s-")
            .trim_start_matches("shift-");
        return Some(format!("shift-{key}"));
    }
    match lower.as_str() {
        "space" | "<space>" => Some("space".into()),
        "enter" | "return" => Some("enter".into()),
        "esc" | "escape" => Some("escape".into()),
        "backspace" | "bs" => Some("backspace".into()),
        "tab" => Some("tab".into()),
        "left" => Some("left".into()),
        "right" => Some("right".into()),
        "up" => Some("up".into()),
        "down" => Some("down".into()),
        "/" => Some("/".into()),
        "." => Some(".".into()),
        ";" => Some(";".into()),
        _ if s.chars().count() == 1 => Some(s.to_string()),
        _ => None,
    }
}

pub fn load_keymap_entries() -> Vec<KeymapEntry> {
    let mut out = Vec::new();
    for (on, run, desc) in [
        ("h", "leave", "上级"),
        ("l", "enter", "进入/打开"),
        ("j", "arrow next", "下一项"),
        ("k", "arrow prev", "上一项"),
        ("y", "yank", "复制"),
        ("x", "yank --cut", "剪切"),
        ("p", "paste", "粘贴"),
        ("d", "remove", "删除"),
        ("r", "rename", "重命名"),
        ("o", "open", "打开"),
        ("u / Alt+Left / Backspace", "back", "后退"),
        ("i / Alt+Right", "forward", "前进"),
        ("/", "find", "过滤"),
        ("Ctrl+G", "find", "过滤"),
        ("f", "search", "搜索"),
        ("g", "cd", "跳转"),
        (".", "hidden", "显隐隐藏项"),
        ("s", "sort", "循环排序"),
        ("v", "visual", "可视模式"),
        ("Space", "toggle_selection", "切换选中"),
        ("Ctrl+A", "select_all", "全选"),
        ("Ctrl+P", "settings", "设置 · 快捷键"),
        ("F2", "rename", "重命名"),
        ("Ctrl+C", "yank", "复制"),
        ("Ctrl+X", "yank --cut", "剪切"),
        ("Ctrl+V", "paste", "粘贴"),
        ("Delete", "remove", "删除"),
        ("Ctrl+Z", "undo", "撤销"),
        ("Ctrl+Y", "redo", "重做"),
        ("Ctrl+F", "find", "过滤/搜索"),
        ("Ctrl+Shift+O", "spotter", "快速跳转"),
        (";", "which-key", "快捷键提示"),
    ] {
        out.push(KeymapEntry {
            on: on.into(),
            run: run.into(),
            desc: desc.into(),
        });
    }
    if let Some(path) = user_keymap_path() {
        if let Ok(text) = std::fs::read_to_string(path) {
            let mut on = None;
            let mut run = None;
            let mut desc = String::new();
            for line in text.lines() {
                let line = line.trim();
                if line.starts_with("on ") || line.starts_with("on=") {
                    if let Some(v) = line.split('=').nth(1) {
                        on = Some(strip_quotes(v));
                    }
                } else if line.starts_with("run ") || line.starts_with("run=") {
                    if let Some(v) = line.split('=').nth(1) {
                        // run may be array: [ "cmd" ] — take first stringy token
                        let v = v.trim().trim_start_matches('[').trim_end_matches(']');
                        run = Some(strip_quotes(v.split(',').next().unwrap_or(v)));
                    }
                } else if line.starts_with("desc ") || line.starts_with("desc=") {
                    if let Some(v) = line.split('=').nth(1) {
                        desc = strip_quotes(v);
                    }
                } else if line.starts_with('{') {
                    on = None;
                    run = None;
                    desc.clear();
                } else if line.starts_with('}') {
                    if let (Some(o), Some(r)) = (on.take(), run.take()) {
                        out.push(KeymapEntry {
                            on: o,
                            run: r,
                            desc: std::mem::take(&mut desc),
                        });
                    }
                }
            }
        }
    }
    out
}
