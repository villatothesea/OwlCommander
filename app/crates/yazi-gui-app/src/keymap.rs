//! Lightweight Yazi keymap.toml reader (phase G0 browse + G1 single-key wiring).
//!
//! Parses `[mgr].keymap` style entries without pulling in `yazi-config`.
//! Default preset is embedded; an optional user overlay is read at runtime.

use std::collections::HashMap;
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

/// Shell-side commands we can execute from a Yazi `run` string (G1).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WiredCommand {
    Escape,
    QuitHint,
    CloseTab,
    Leave,
    EnterOrOpen,
    Open,
    Yank,
    YankCut,
    Paste,
    Remove,
    RemovePermanent,
    Rename,
    Refresh,
    Back,
    Forward,
    ArrowPrev,
    ArrowNext,
    ArrowTop,
    ArrowBot,
    NewTab,
}

const DEFAULT_KEYMAP: &str = include_str!(
    "../../../../vendor/yazi/yazi-config/preset/keymap-default.toml"
);

/// Commands the shell can already execute or meaningfully surface.
pub fn is_wired_run(run: &str) -> bool {
    resolve_run(run).is_some()
}

pub fn resolve_run(run: &str) -> Option<WiredCommand> {
    let run = run.trim();
    let head = run.split_whitespace().next().unwrap_or(run);
    match head {
        "escape" => Some(WiredCommand::Escape),
        "quit" => Some(WiredCommand::QuitHint),
        "close" => Some(WiredCommand::CloseTab),
        "leave" => Some(WiredCommand::Leave),
        "enter" => Some(WiredCommand::EnterOrOpen),
        "open" => Some(WiredCommand::Open),
        "yank" => {
            if run.contains("--cut") {
                Some(WiredCommand::YankCut)
            } else {
                Some(WiredCommand::Yank)
            }
        }
        "paste" => Some(WiredCommand::Paste),
        "remove" => {
            if run.contains("--permanently") {
                Some(WiredCommand::RemovePermanent)
            } else {
                Some(WiredCommand::Remove)
            }
        }
        "rename" => Some(WiredCommand::Rename),
        "refresh" => Some(WiredCommand::Refresh),
        "back" => Some(WiredCommand::Back),
        "forward" => Some(WiredCommand::Forward),
        "arrow" => {
            let rest = run.strip_prefix("arrow").unwrap_or("").trim();
            match rest {
                "prev" => Some(WiredCommand::ArrowPrev),
                "next" => Some(WiredCommand::ArrowNext),
                "top" => Some(WiredCommand::ArrowTop),
                "bot" | "bottom" => Some(WiredCommand::ArrowBot),
                _ => None,
            }
        }
        "tab_create" => Some(WiredCommand::NewTab),
        "tab_close" => Some(WiredCommand::CloseTab),
        "cd" if run.split_whitespace().nth(1) == Some("..") => Some(WiredCommand::Leave),
        _ => None,
    }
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

/// Build single-key → command map. Earlier entries win (user overlay first).
pub fn build_single_key_map(entries: &[KeymapEntry]) -> HashMap<SingleKey, WiredCommand> {
    let mut map = HashMap::new();
    for entry in entries {
        let Some(cmd) = resolve_run(&entry.run) else {
            continue;
        };
        let Some(key) = SingleKey::parse(&entry.on) else {
            continue;
        };
        map.entry(key).or_insert(cmd);
    }
    map
}

/// A G1-matchable key: plain printable, or a small set of named keys.
#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct SingleKey {
    pub key: String,
    pub shift: bool,
}

impl SingleKey {
    pub fn parse(on: &str) -> Option<Self> {
        let on = on.trim();
        if on.contains(' ') {
            return None;
        }
        if on.starts_with("<C-")
            || on.starts_with("<A-")
            || on.starts_with("<D-")
            || on.starts_with("<S-")
            || on.starts_with("<M-")
        {
            return None;
        }
        let named = match on {
            "<Esc>" | "<Escape>" => Some(("escape", false)),
            "<Enter>" | "<CR>" | "<Return>" => Some(("enter", false)),
            "<Up>" => Some(("up", false)),
            "<Down>" => Some(("down", false)),
            "<Left>" => Some(("left", false)),
            "<Right>" => Some(("right", false)),
            "<Home>" => Some(("home", false)),
            "<End>" => Some(("end", false)),
            _ => None,
        };
        if let Some((key, shift)) = named {
            return Some(Self {
                key: key.to_string(),
                shift,
            });
        }
        let mut chars = on.chars();
        let c = chars.next()?;
        if chars.next().is_some() {
            return None;
        }
        if c.is_ascii_alphabetic() {
            return Some(Self {
                key: c.to_ascii_lowercase().to_string(),
                shift: c.is_ascii_uppercase(),
            });
        }
        if c.is_ascii_graphic() {
            return Some(Self {
                key: c.to_string(),
                shift: false,
            });
        }
        None
    }

    pub fn matches_parts(
        &self,
        key: &str,
        shift: bool,
        control: bool,
        alt: bool,
        platform: bool,
    ) -> bool {
        if control || alt || platform {
            return false;
        }
        let named = matches!(
            self.key.as_str(),
            "escape" | "enter" | "up" | "down" | "left" | "right" | "home" | "end"
        );
        if named {
            return key.eq_ignore_ascii_case(&self.key) && !shift;
        }
        if self.shift {
            shift && key.eq_ignore_ascii_case(&self.key)
        } else {
            !shift && key.eq_ignore_ascii_case(&self.key)
        }
    }
}

pub fn lookup_binding(
    map: &HashMap<SingleKey, WiredCommand>,
    key: &str,
    shift: bool,
    control: bool,
    alt: bool,
    platform: bool,
) -> Option<WiredCommand> {
    map.iter().find_map(|(binding, cmd)| {
        binding
            .matches_parts(key, shift, control, alt, platform)
            .then_some(*cmd)
    })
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
        assert_eq!(resolve_run("yank --cut"), Some(WiredCommand::YankCut));
        assert_eq!(
            resolve_run("remove --permanently"),
            Some(WiredCommand::RemovePermanent)
        );
        assert!(resolve_run("plugin something").is_none());
    }

    #[test]
    fn single_key_map_includes_jk() {
        let entries = parse_mgr_keymap(DEFAULT_KEYMAP, KeymapSource::Default);
        let map = build_single_key_map(&entries);
        assert!(
            map.len() > 10,
            "expected wired single keys, got {}",
            map.len()
        );
        let j = SingleKey::parse("j").unwrap();
        let k = SingleKey::parse("k").unwrap();
        assert_eq!(map.get(&j), Some(&WiredCommand::ArrowNext));
        assert_eq!(map.get(&k), Some(&WiredCommand::ArrowPrev));
    }

    #[test]
    fn rejects_multi_key_and_chords() {
        assert!(SingleKey::parse("g g").is_none());
        assert!(SingleKey::parse("<C-c>").is_none());
    }
}
