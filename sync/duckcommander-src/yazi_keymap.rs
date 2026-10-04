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
    OpenInteractive,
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
    Unyank,
    InvertSelection,
    ClearSelection,
    FindNext,
    FindPrev,
    Follow,
    SortReverse,
    RunShell { block: bool },
    ToggleTasks,
    SpotFile,
}

pub fn resolve_run(run: &str) -> Option<WiredCommand> {
    let run = run.trim();
    let head = run.split_whitespace().next().unwrap_or(run);
    match head {
        "escape" => Some(WiredCommand::Escape),
        "close" => Some(WiredCommand::CloseTab),
        "leave" => Some(WiredCommand::Leave),
        "enter" => Some(WiredCommand::EnterOrOpen),
        "open" => Some(if run.contains("--interactive") {
            WiredCommand::OpenInteractive
        } else {
            WiredCommand::Open
        }),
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
        "toggle_all" => Some(if run.contains("--state=on") {
            WiredCommand::SelectAll
        } else if run.contains("--state=off") {
            WiredCommand::ClearSelection
        } else {
            WiredCommand::InvertSelection
        }),
        "unyank" => Some(WiredCommand::Unyank),
        "find_arrow" => Some(if run.contains("--previous") {
            WiredCommand::FindPrev
        } else {
            WiredCommand::FindNext
        }),
        "follow" => Some(WiredCommand::Follow),
        "shell" => Some(WiredCommand::RunShell {
            block: run.contains("--block"),
        }),
        "tasks" | "tasks_show" | "tasks:inspect" => Some(WiredCommand::ToggleTasks),
        "spot" => Some(WiredCommand::SpotFile),
        "find" | "filter" => Some(WiredCommand::Find),
        "search" => Some(WiredCommand::Search),
        "cd" => Some(WiredCommand::Cd),
        "sort" if run.contains("reverse") => Some(WiredCommand::SortReverse),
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
        ('O', WiredCommand::OpenInteractive),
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
        ('S', WiredCommand::SortReverse),
        ('v', WiredCommand::ToggleVisual),
        (' ', WiredCommand::ToggleSelect),
        ('Y', WiredCommand::Unyank),
        ('I', WiredCommand::InvertSelection),
        ('n', WiredCommand::FindNext),
        ('N', WiredCommand::FindPrev),
        ('F', WiredCommand::Follow),
        (';', WiredCommand::RunShell { block: false }),
        (':', WiredCommand::RunShell { block: true }),
        ('w', WiredCommand::ToggleTasks),
    ])
}

/// Labels for which-key popover (Chinese).
pub fn which_key_labels() -> Vec<(char, &'static str)> {
    vec![
        ('h', "parent"),
        ('l', "enter/open"),
        ('j', "next item"),
        ('k', "prev item"),
        ('y', "copy"),
        ('x', "cut"),
        ('p', "paste"),
        ('d', "delete"),
        ('r', "rename"),
        ('o', "open"),
        ('q', "close tab"),
        ('u', "back"),
        ('i', "forward"),
        ('t', "new tab"),
        ('a', "select all"),
        ('.', "toggle hidden"),
        ('R', "refresh"),
        ('/', "filter"),
        ('f', "search"),
        ('g', "go to (cd)"),
        ('s', "cycle sort"),
        ('S', "reverse sort"),
        ('v', "visual mode"),
        (' ', "toggle select"),
        ('Y', "unyank"),
        ('I', "invert selection"),
        ('n', "find next"),
        ('N', "find prev"),
        ('F', "go to link target"),
        (';', "run command"),
        (':', "run command (capture)"),
        ('w', "task panel"),
    ]
}

#[allow(dead_code)]
pub fn command_label(cmd: WiredCommand) -> &'static str {
    match cmd {
        WiredCommand::Escape => "cancel",
        WiredCommand::CloseTab => "close tab",
        WiredCommand::Leave => "parent",
        WiredCommand::EnterOrOpen => "enter/open",
        WiredCommand::Open => "open",
        WiredCommand::OpenInteractive => "open with...",
        WiredCommand::Yank => "copy",
        WiredCommand::YankCut => "cut",
        WiredCommand::Paste => "paste",
        WiredCommand::Remove => "delete",
        WiredCommand::Rename => "rename",
        WiredCommand::Refresh => "refresh",
        WiredCommand::Back => "back",
        WiredCommand::Forward => "forward",
        WiredCommand::ArrowPrev => "prev item",
        WiredCommand::ArrowNext => "next item",
        WiredCommand::NewTab => "new tab",
        WiredCommand::SelectAll => "select all",
        WiredCommand::ToggleHidden => "toggle hidden",
        WiredCommand::Find => "filter",
        WiredCommand::Search => "search",
        WiredCommand::Cd => "go to",
        WiredCommand::Sort => "sort",
        WiredCommand::ToggleVisual => "visual mode",
        WiredCommand::ToggleSelect => "toggle select",
        WiredCommand::FocusFilter => "focus filter",
        WiredCommand::Unyank => "unyank",
        WiredCommand::InvertSelection => "invert selection",
        WiredCommand::ClearSelection => "clear selection",
        WiredCommand::FindNext => "find next",
        WiredCommand::FindPrev => "find prev",
        WiredCommand::Follow => "go to link target",
        WiredCommand::SortReverse => "reverse sort",
        WiredCommand::RunShell { block } => {
            if block {
                "run command (capture output)"
            } else {
                "run command"
            }
        }
        WiredCommand::ToggleTasks => "task panel",
        WiredCommand::SpotFile => "file details",
    }
}

pub fn user_keymap_path() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(
            PathBuf::from(appdata)
                .join("yazi")
                .join("config")
                .join("keymap.toml"),
        );
    }
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
        return Some(PathBuf::from(xdg).join("yazi").join("keymap.toml"));
    }
    if let Some(home) = std::env::var_os("HOME") {
        return Some(
            PathBuf::from(home)
                .join(".config")
                .join("yazi")
                .join("keymap.toml"),
        );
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
#[allow(dead_code)]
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
        let key = lower.trim_start_matches("c-").trim_start_matches("ctrl-");
        return Some(format!("ctrl-{key}"));
    }
    if lower.starts_with("a-") || lower.starts_with("alt-") {
        let key = lower.trim_start_matches("a-").trim_start_matches("alt-");
        return Some(format!("alt-{key}"));
    }
    if lower.starts_with("s-") || lower.starts_with("shift-") {
        let key = lower.trim_start_matches("s-").trim_start_matches("shift-");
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
        ("h", "leave", "parent"),
        ("l", "enter", "enter/open"),
        ("j", "arrow next", "next item"),
        ("k", "arrow prev", "prev item"),
        ("y", "yank", "copy"),
        ("x", "yank --cut", "cut"),
        ("p", "paste", "paste"),
        ("d", "remove", "delete"),
        ("r", "rename", "rename"),
        ("o", "open", "open"),
        ("u / Alt+Left / Backspace", "back", "back"),
        ("i / Alt+Right", "forward", "forward"),
        ("/", "find", "filter"),
        ("Ctrl+G", "find", "filter"),
        ("f", "search", "search"),
        ("g", "cd", "go to"),
        (".", "hidden", "toggle hidden"),
        ("s", "sort", "cycle sort"),
        ("v", "visual", "visual mode"),
        ("Space", "toggle_selection", "toggle select"),
        ("Ctrl+A", "select_all", "select all"),
        ("Ctrl+P", "settings", "settings - keymap"),
        ("F2", "rename", "rename"),
        ("Ctrl+C", "yank", "copy"),
        ("Ctrl+X", "yank --cut", "cut"),
        ("Ctrl+V", "paste", "paste"),
        ("Delete", "remove", "delete"),
        ("Ctrl+Z", "undo", "undo"),
        ("Ctrl+Y", "redo", "redo"),
        ("Ctrl+F", "find", "filter/search"),
        ("Ctrl+Shift+O", "spotter", "quick jump"),
        (";", "which-key", "key hints"),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_toggle_all_variants() {
        assert!(matches!(
            resolve_run("toggle_all --state=on"),
            Some(WiredCommand::SelectAll)
        ));
        assert!(matches!(
            resolve_run("toggle_all --state=off"),
            Some(WiredCommand::ClearSelection)
        ));
        assert!(matches!(
            resolve_run("toggle_all"),
            Some(WiredCommand::InvertSelection)
        ));
    }

    #[test]
    fn resolves_new_commands() {
        assert!(matches!(resolve_run("unyank"), Some(WiredCommand::Unyank)));
        assert!(matches!(
            resolve_run("find_arrow --previous"),
            Some(WiredCommand::FindPrev)
        ));
        assert!(matches!(
            resolve_run("find_arrow"),
            Some(WiredCommand::FindNext)
        ));
        assert!(matches!(resolve_run("follow"), Some(WiredCommand::Follow)));
        assert!(matches!(resolve_run("spot"), Some(WiredCommand::SpotFile)));
        assert!(matches!(
            resolve_run("sort --reverse"),
            Some(WiredCommand::SortReverse)
        ));
        assert!(matches!(resolve_run("sort"), Some(WiredCommand::Sort)));
    }

    #[test]
    fn resolves_shell_block_flag() {
        assert!(matches!(
            resolve_run("shell --block"),
            Some(WiredCommand::RunShell { block: true })
        ));
        assert!(matches!(
            resolve_run("shell"),
            Some(WiredCommand::RunShell { block: false })
        ));
    }

    #[test]
    fn rejects_unknown() {
        assert!(resolve_run("definitely_not_a_command").is_none());
    }
}
