//! Lightweight yazi.toml reader for phase G2 (mgr/preview summary + show_hidden).

use std::path::{Path, PathBuf};

/// Subset of `[mgr]` / `[preview]` we surface and apply in the GUI.
#[derive(Clone, Debug, PartialEq)]
pub struct YaziConfigSummary {
    pub source_label: String,
    pub show_hidden: bool,
    pub sort_by: String,
    pub sort_reverse: bool,
    pub sort_dir_first: bool,
    pub linemode: String,
    pub ratio: String,
    pub preview_wrap: String,
    pub preview_max_width: String,
    pub preview_max_height: String,
    pub theme_flavor_dark: String,
    pub theme_flavor_light: String,
    pub warnings: Vec<String>,
}

impl Default for YaziConfigSummary {
    fn default() -> Self {
        Self {
            source_label: "embedded default".into(),
            show_hidden: false,
            sort_by: "alphabetical".into(),
            sort_reverse: false,
            sort_dir_first: true,
            linemode: "none".into(),
            ratio: "1,4,3".into(),
            preview_wrap: "no".into(),
            preview_max_width: "600".into(),
            preview_max_height: "900".into(),
            theme_flavor_dark: String::new(),
            theme_flavor_light: String::new(),
            warnings: Vec::new(),
        }
    }
}

const DEFAULT_YAZI: &str =
    include_str!("../../../../vendor/yazi/yazi-config/preset/yazi-default.toml");
const DEFAULT_THEME_DARK: &str =
    include_str!("../../../../vendor/yazi/yazi-config/preset/theme-dark.toml");
const DEFAULT_THEME_LIGHT: &str =
    include_str!("../../../../vendor/yazi/yazi-config/preset/theme-light.toml");

pub fn user_yazi_path() -> Option<PathBuf> {
    config_dir().map(|dir| dir.join("yazi.toml"))
}

pub fn user_theme_path() -> Option<PathBuf> {
    config_dir().map(|dir| dir.join("theme.toml"))
}

fn config_dir() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    Some(Path::new(&appdata).join("yazi").join("config"))
}

/// Load embedded defaults, then overlay user `yazi.toml` / `theme.toml` when present.
pub fn load_yazi_config() -> YaziConfigSummary {
    let mut summary = YaziConfigSummary::default();
    apply_yazi_text(&mut summary, DEFAULT_YAZI, "default");
    apply_theme_text(&mut summary, DEFAULT_THEME_DARK, true);
    apply_theme_text(&mut summary, DEFAULT_THEME_LIGHT, false);

    let mut sources = vec!["embedded default".to_string()];
    if let Some(path) = user_yazi_path()
        && path.is_file()
    {
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                apply_yazi_text(&mut summary, &text, "user");
                sources.push(format!("user {}", path.display()));
            }
            Err(error) => summary
                .warnings
                .push(format!("cannot read {}: {error}", path.display())),
        }
    }
    if let Some(path) = user_theme_path()
        && path.is_file()
    {
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                // User theme.toml overrides flavor strings for both; dark/light
                // specific files are not resolved in G2.
                apply_theme_text(&mut summary, &text, true);
                apply_theme_text(&mut summary, &text, false);
                sources.push(format!("theme {}", path.display()));
            }
            Err(error) => summary
                .warnings
                .push(format!("cannot read {}: {error}", path.display())),
        }
    }
    summary.source_label = sources.join(" + ");
    summary
}

fn apply_yazi_text(summary: &mut YaziConfigSummary, text: &str, _origin: &str) {
    let mut section = String::new();
    for raw in text.lines() {
        let stripped = strip_comment(raw);
        let line = stripped.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line.to_string();
            continue;
        }
        let Some((key, value)) = split_kv(line) else {
            continue;
        };
        match (section.as_str(), key) {
            ("[mgr]", "show_hidden") => {
                if let Some(v) = parse_bool(value) {
                    summary.show_hidden = v;
                }
            }
            ("[mgr]", "sort_by") => {
                if let Some(v) = parse_string(value) {
                    summary.sort_by = v;
                }
            }
            ("[mgr]", "sort_reverse") => {
                if let Some(v) = parse_bool(value) {
                    summary.sort_reverse = v;
                }
            }
            ("[mgr]", "sort_dir_first") => {
                if let Some(v) = parse_bool(value) {
                    summary.sort_dir_first = v;
                }
            }
            ("[mgr]", "linemode") => {
                if let Some(v) = parse_string(value) {
                    summary.linemode = v;
                }
            }
            ("[mgr]", "ratio") => {
                summary.ratio = value.trim().to_string();
            }
            ("[preview]", "wrap") => {
                if let Some(v) = parse_string(value) {
                    summary.preview_wrap = v;
                }
            }
            ("[preview]", "max_width") => {
                summary.preview_max_width = value.trim().to_string();
            }
            ("[preview]", "max_height") => {
                summary.preview_max_height = value.trim().to_string();
            }
            _ => {}
        }
    }
}

fn apply_theme_text(summary: &mut YaziConfigSummary, text: &str, dark: bool) {
    let mut section = String::new();
    for raw in text.lines() {
        let stripped = strip_comment(raw);
        let line = stripped.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line.to_string();
            continue;
        }
        let Some((key, value)) = split_kv(line) else {
            continue;
        };
        if section.as_str() == "[flavor]" {
            if key == "dark"
                && dark
                && let Some(v) = parse_string(value)
            {
                summary.theme_flavor_dark = v;
            } else if key == "light"
                && !dark
                && let Some(v) = parse_string(value)
            {
                summary.theme_flavor_light = v;
            }
        }
    }
}

fn strip_comment(line: &str) -> String {
    let mut out = String::new();
    let mut in_str = false;
    for ch in line.chars() {
        if ch == '"' {
            in_str = !in_str;
        }
        if ch == '#' && !in_str {
            break;
        }
        out.push(ch);
    }
    out
}

fn split_kv(line: &str) -> Option<(&str, &str)> {
    let (k, v) = line.split_once('=')?;
    Some((k.trim(), v.trim()))
}

fn parse_bool(value: &str) -> Option<bool> {
    match value.trim() {
        "true" => Some(true),
        "false" => Some(false),
        _ => None,
    }
}

fn parse_string(value: &str) -> Option<String> {
    let v = value.trim();
    let s = v.strip_prefix('"')?.strip_suffix('"')?;
    Some(s.to_string())
}

pub fn format_summary(summary: &YaziConfigSummary) -> String {
    format!(
        "Source: {}\n\
show_hidden = {}\n\
sort_by = {}  reverse = {}  dir_first = {}\n\
linemode = {}\n\
ratio = {}\n\
preview wrap = {}  max = {}x{}\n\
theme flavor dark = {:?}  light = {:?}",
        summary.source_label,
        summary.show_hidden,
        summary.sort_by,
        summary.sort_reverse,
        summary.sort_dir_first,
        summary.linemode,
        summary.ratio,
        summary.preview_wrap,
        summary.preview_max_width,
        summary.preview_max_height,
        summary.theme_flavor_dark,
        summary.theme_flavor_light,
    )
}

/// Yazi-style hidden: name starts with `.` (Windows attribute filtering is later).
pub fn entry_is_dotfile(name: &str) -> bool {
    name.starts_with('.') && name != "." && name != ".."
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_hides_hidden() {
        let mut summary = YaziConfigSummary::default();
        apply_yazi_text(&mut summary, DEFAULT_YAZI, "default");
        assert!(!summary.show_hidden);
        assert_eq!(summary.sort_by, "alphabetical");
    }

    #[test]
    fn overlays_show_hidden() {
        let mut summary = YaziConfigSummary::default();
        apply_yazi_text(&mut summary, "[mgr]\nshow_hidden = true\n", "user");
        assert!(summary.show_hidden);
    }

    #[test]
    fn dotfile_helper() {
        assert!(entry_is_dotfile(".gitignore"));
        assert!(!entry_is_dotfile("readme.md"));
    }
}

/// Write a minimal user yazi.toml overlay for session mgr toggles.
pub fn write_user_mgr_overrides(summary: &YaziConfigSummary) -> Result<PathBuf, String> {
    let dir = config_dir().ok_or_else(|| "APPDATA missing".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("mkdir: {e}"))?;
    let path = dir.join("yazi.toml");
    let body = format!(
        "# Written by YaziGPUI (session overrides)\n[mgr]\nshow_hidden = {}\nsort_by = \"{}\"\nsort_reverse = {}\nsort_dir_first = {}\n",
        if summary.show_hidden { "true" } else { "false" },
        summary.sort_by,
        if summary.sort_reverse {
            "true"
        } else {
            "false"
        },
        if summary.sort_dir_first {
            "true"
        } else {
            "false"
        },
    );
    std::fs::write(&path, body).map_err(|e| format!("write: {e}"))?;
    Ok(path)
}
