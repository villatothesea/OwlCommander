//! Lightweight Yazi keymap.toml reader for phase G0.
//!
//! Parses `[mgr].keymap` style entries without pulling in `yazi-config`.
//! Default preset is embedded; an optional user overlay is read at runtime.

use std::path::{Path, PathBuf};

/// One binding row shown in the keymap browser / used for palette hints.
#[derive(Clone, Debug)]
pub struct KeymapEntry {
    pub on: String,
    pub run: String,
    pub desc: String,
    pub source: KeymapSource,
    pub wired: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum KeymapSource {
    Default,
    User,
}

impl KeymapSource {
    pub fn label(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::User => "user",
        }
    }
}

const DEFAULT_KEYMAP: &str = include_str!(
    "../../../../vendor/yazi/yazi-config/preset/keymap-default.toml"
);

/// Commands the shell can already execute or meaningfully surface (phase G0).
pub fn is_wired_run(run: &str) -> bool {
    let head = run.split_whitespace().next().unwrap_or(run);
    matches!(
        head,
        "escape"
            | "quit"
            | "close"
            | "leave"
            | "enter"
            | "open"
            | "yank"
            | "paste"
            | "remove"
            | "rename"
            | "refresh"
            | "cd"
            | "tab_create"
            | "tab_close"
            | "arrow"
            | "copy"
            | "cut"
            | "create"
            | "search"
            | "filter"
            | "help"
    ) || run.starts_with("yank ")
        || run.starts_with("remove ")
        || run.starts_with("cd ")
        || run.starts_with("arrow ")
        || run.starts_with("open ")
        || run.starts_with("tab_")
}

pub fn load_mgr_keymap() -> Vec<KeymapEntry> {
    let mut entries = parse_mgr_keymap(DEFAULT_KEYMAP, KeymapSource::Default);
    if let Some(user_path) = user_keymap_path()
        && let Ok(text) = std::fs::read_to_string(&user_path)
    {
        let mut user = parse_mgr_keymap(&text, KeymapSource::User);
        user.append(&mut entries);
        return user;
    }
    entries
}

pub fn user_keymap_path() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    let path = Path::new(&appdata)
        .join("yazi")
        .join("config")
        .join("keymap.toml");
    path.exists().then_some(path)
}

fn parse_mgr_keymap(text: &str, source: KeymapSource) -> Vec<KeymapEntry> {
    let mut entries = Vec::new();
    let mut in_mgr = false;
    let mut in_keymap = false;
    for raw in text.lines() {
        let line = raw.trim();
        if line.starts_with('[') {
            in_mgr = line == "[mgr]";
            in_keymap = false;
            continue;
        }
        if !in_mgr {
            continue;
        }
        if line.starts_with("keymap") && line.contains('[') {
            in_keymap = true;
        }
        if !in_keymap {
            continue;
        }
        if line.starts_with(']') {
            break;
        }
        if !line.starts_with('{') {
            continue;
        }
        if let Some(entry) = parse_entry_line(line, source) {
            entries.push(entry);
        }
    }
    entries
}

fn parse_entry_line(line: &str, source: KeymapSource) -> Option<KeymapEntry> {
    let on = extract_on(line)?;
    let run = extract_quoted_field(line, "run")?;
    let desc = extract_quoted_field(line, "desc").unwrap_or_default();
    let wired = is_wired_run(&run);
    Some(KeymapEntry {
        on,
        run,
        desc,
        source,
        wired,
    })
}

fn extract_quoted_field(line: &str, field: &str) -> Option<String> {
    let marker = format!("{field} =");
    let idx = line.find(&marker)?;
    let rest = line[idx + marker.len()..].trim_start();
    let s = rest.strip_prefix('"')?;
    let end = s.find('"')?;
    Some(s[..end].to_string())
}

fn extract_on(line: &str) -> Option<String> {
    let idx = line.find("on =")?;
    let rest = line[idx + 4..].trim_start();
    if let Some(s) = rest.strip_prefix('"') {
        let end = s.find('"')?;
        return Some(s[..end].to_string());
    }
    if let Some(s) = rest.strip_prefix('[') {
        let end = s.find(']')?;
        let inner = &s[..end];
        let parts: Vec<String> = inner
            .split(',')
            .filter_map(|part| {
                let p = part.trim().trim_matches('"');
                (!p.is_empty()).then(|| p.to_string())
            })
            .collect();
        if parts.is_empty() {
            return None;
        }
        return Some(parts.join(" "));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_default_mgr_keymap() {
        let entries = parse_mgr_keymap(DEFAULT_KEYMAP, KeymapSource::Default);
        assert!(
            entries.len() > 20,
            "expected many mgr bindings, got {}",
            entries.len()
        );
        assert!(entries.iter().any(|e| e.run == "quit"));
    }

    #[test]
    fn wired_detects_yank_cut() {
        assert!(is_wired_run("yank --cut"));
        assert!(is_wired_run("remove --permanently"));
        assert!(!is_wired_run("plugin something"));
    }
}
