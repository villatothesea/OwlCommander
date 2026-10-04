//! Lightweight yazi.toml reader/writer for mgr/preview/opener settings.

use std::path::{Path, PathBuf};

/// One opener rule: extensions (comma/space) → command template (`{}` = path).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenerRule {
    pub name: String,
    pub run: String,
    pub exts: Vec<String>,
}

/// Subset of `[mgr]` / `[preview]` / `[opener]` we surface and apply in the GUI.
#[derive(Clone, Debug, PartialEq)]
pub struct YaziConfigSummary {
    pub source_label: String,
    pub show_hidden: bool,
    pub sort_by: String,
    pub sort_reverse: bool,
    pub sort_dir_first: bool,
    pub sort_sensitive: String,
    pub linemode: String,
    pub ratio: String,
    pub scrolloff: String,
    pub mouse_events: String,
    pub title_format: String,
    pub preview_wrap: String,
    pub preview_max_width: String,
    pub preview_max_height: String,
    pub preview_tab_size: String,
    pub image_filter: String,
    pub openers: Vec<OpenerRule>,
    pub theme_flavor_dark: String,
    pub theme_flavor_light: String,
    pub warnings: Vec<String>,
}

impl Default for YaziConfigSummary {
    fn default() -> Self {
        Self {
            source_label: "embedded default".into(),
            show_hidden: true,
            sort_by: "alphabetical".into(),
            sort_reverse: false,
            sort_dir_first: true,
            sort_sensitive: "false".into(),
            linemode: "none".into(),
            ratio: "1,4,3".into(),
            scrolloff: "5".into(),
            mouse_events: "click,scroll".into(),
            title_format: String::new(),
            preview_wrap: "no".into(),
            preview_max_width: "600".into(),
            preview_max_height: "900".into(),
            preview_tab_size: "2".into(),
            image_filter: String::new(),
            openers: Vec::new(),
            theme_flavor_dark: String::new(),
            theme_flavor_light: String::new(),
            warnings: Vec::new(),
        }
    }
}

pub fn user_yazi_path() -> Option<PathBuf> {
    config_dir().map(|dir| dir.join("yazi.toml"))
}

pub fn user_theme_path() -> Option<PathBuf> {
    config_dir().map(|dir| dir.join("theme.toml"))
}

fn config_dir() -> Option<PathBuf> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(Path::new(&appdata).join("yazi").join("config"));
    }
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
        return Some(Path::new(&xdg).join("yazi"));
    }
    if let Some(home) = std::env::var_os("HOME") {
        return Some(Path::new(&home).join(".config").join("yazi"));
    }
    None
}

/// Load embedded defaults, then overlay user `yazi.toml` / `theme.toml` when present.
pub fn load_yazi_config() -> YaziConfigSummary {
    let mut summary = YaziConfigSummary::default();
    let mut sources = vec!["built-in default".to_string()];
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
    let mut opener_name = String::new();
    let mut opener_run = String::new();
    let mut opener_exts: Vec<String> = Vec::new();
    let mut in_opener_block = false;

    for raw in text.lines() {
        let stripped = strip_comment(raw);
        let line = stripped.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            if in_opener_block && (!opener_run.is_empty() || !opener_exts.is_empty()) {
                summary.openers.push(OpenerRule {
                    name: if opener_name.is_empty() {
                        format!("opener-{}", summary.openers.len() + 1)
                    } else {
                        opener_name.clone()
                    },
                    run: opener_run.clone(),
                    exts: opener_exts.clone(),
                });
            }
            section = line.to_string();
            in_opener_block = section.starts_with("[opener");
            if in_opener_block {
                opener_name = section
                    .trim_start_matches("[opener.")
                    .trim_end_matches(']')
                    .to_string();
                if opener_name == "opener" || opener_name.is_empty() {
                    opener_name.clear();
                }
                opener_run.clear();
                opener_exts.clear();
            }
            continue;
        }
        // Inline table opener: { run = "...", ... } under [[opener.xxx]]
        if line.starts_with('{') && section.starts_with("[opener") {
            if let Some(run) = extract_inline_field(line, "run") {
                let exts = extract_inline_exts(line);
                summary.openers.push(OpenerRule {
                    name: if opener_name.is_empty() {
                        format!("opener-{}", summary.openers.len() + 1)
                    } else {
                        opener_name.clone()
                    },
                    run,
                    exts,
                });
            }
            continue;
        }
        let Some((key, value)) = split_kv(line) else {
            continue;
        };
        if in_opener_block {
            match key {
                "run" => {
                    if let Some(v) = parse_string(value) {
                        opener_run = v;
                    } else {
                        opener_run = value.trim().trim_matches('"').to_string();
                    }
                }
                "desc" | "name" => {
                    if let Some(v) = parse_string(value) {
                        if opener_name.is_empty() {
                            opener_name = v;
                        }
                    }
                }
                "for" | "block" | "orphan" | "spread" => {}
                _ => {
                    // treat unknown as possible extension list keys in some layouts
                }
            }
            // `open` rules often live under [open] with rules = [ { name, use, ... } ]
            continue;
        }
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
            ("[mgr]", "sort_sensitive") => {
                if let Some(v) = parse_string(value) {
                    summary.sort_sensitive = v;
                } else if let Some(v) = parse_bool(value) {
                    summary.sort_sensitive = if v { "true" } else { "false" }.into();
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
            ("[mgr]", "scrolloff") => {
                summary.scrolloff = value.trim().to_string();
            }
            ("[mgr]", "mouse_events") => {
                summary.mouse_events = value.trim().to_string();
            }
            ("[mgr]", "title_format") => {
                if let Some(v) = parse_string(value) {
                    summary.title_format = v;
                }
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
            ("[preview]", "tab_size") => {
                summary.preview_tab_size = value.trim().to_string();
            }
            ("[preview]", "image_filter") => {
                if let Some(v) = parse_string(value) {
                    summary.image_filter = v;
                } else {
                    summary.image_filter = value.trim().to_string();
                }
            }
            // [open] rules — light parse: use = "xxx" mime/name patterns
            ("[open]", "rules") | ("[[open.rules]]", _) => {}
            (sec, "use") if sec.starts_with("[open") || sec.contains("open.rules") => {
                // deferred: opener application uses extension match from [opener.*]
            }
            (sec, "name") if sec.contains("open.rules") || sec.starts_with("[[open") => {
                if let Some(v) = parse_string(value) {
                    // "*.pdf" style → feed into last opener or create stub
                    let exts = glob_exts_from_name(&v);
                    if !exts.is_empty() {
                        if let Some(last) = summary.openers.last_mut() {
                            if last.exts.is_empty() {
                                last.exts = exts;
                            }
                        }
                    }
                }
            }
            (sec, "run") if sec.starts_with("[opener") => {
                if let Some(v) = parse_string(value) {
                    opener_run = v;
                }
            }
            _ => {}
        }
    }
    if in_opener_block && (!opener_run.is_empty() || !opener_exts.is_empty()) {
        summary.openers.push(OpenerRule {
            name: if opener_name.is_empty() {
                format!("opener-{}", summary.openers.len() + 1)
            } else {
                opener_name
            },
            run: opener_run,
            exts: opener_exts,
        });
    }
    // Also scan for [[opener.name]] style arrays with run/ext in same file via simpler pass
    parse_opener_arrays(summary, text);
}

fn parse_opener_arrays(summary: &mut YaziConfigSummary, text: &str) {
    let mut cur_name = String::new();
    let mut cur_run = String::new();
    let mut cur_exts: Vec<String> = Vec::new();
    let mut in_opener = false;
    for raw in text.lines() {
        let line = strip_comment(raw).trim().to_string();
        if line.starts_with("[[opener.") && line.ends_with("]]") {
            if in_opener && !cur_run.is_empty() {
                push_opener(summary, &cur_name, &cur_run, &cur_exts);
            }
            cur_name = line
                .trim_start_matches("[[opener.")
                .trim_end_matches("]]")
                .to_string();
            cur_run.clear();
            cur_exts.clear();
            in_opener = true;
            continue;
        }
        if line.starts_with('[') && !line.starts_with("[[") {
            if in_opener && !cur_run.is_empty() {
                push_opener(summary, &cur_name, &cur_run, &cur_exts);
            }
            in_opener = false;
            continue;
        }
        if !in_opener {
            continue;
        }
        if let Some((k, v)) = split_kv(&line) {
            match k {
                "run" => {
                    cur_run =
                        parse_string(v).unwrap_or_else(|| v.trim().trim_matches('"').to_string());
                }
                "desc" => {
                    if cur_name.is_empty() {
                        if let Some(s) = parse_string(v) {
                            cur_name = s;
                        }
                    }
                }
                _ => {}
            }
        }
        // Collect extensions from mime-ish or for= fields elsewhere; also from sibling [open] name globs
        if line.contains("*.") {
            for part in line.split(|c: char| !c.is_alphanumeric() && c != '*' && c != '.') {
                if let Some(ext) = part.strip_prefix("*.") {
                    let e = ext.to_ascii_lowercase();
                    if !e.is_empty() && !cur_exts.iter().any(|x| x == &e) {
                        cur_exts.push(e);
                    }
                }
            }
        }
    }
    if in_opener && !cur_run.is_empty() {
        push_opener(summary, &cur_name, &cur_run, &cur_exts);
    }
}

fn push_opener(summary: &mut YaziConfigSummary, name: &str, run: &str, exts: &[String]) {
    // Dedup by run+name
    if summary
        .openers
        .iter()
        .any(|o| o.run == run && o.name == name)
    {
        return;
    }
    summary.openers.push(OpenerRule {
        name: if name.is_empty() {
            format!("opener-{}", summary.openers.len() + 1)
        } else {
            name.to_string()
        },
        run: run.to_string(),
        exts: exts.to_vec(),
    });
}

fn extract_inline_field(line: &str, key: &str) -> Option<String> {
    let needle = key.to_string();
    let idx = line.find(&needle)?;
    let rest = &line[idx + needle.len()..];
    let rest = rest.trim_start().trim_start_matches('=').trim_start();
    if rest.starts_with('"') {
        let s = rest.strip_prefix('"')?;
        let end = s.find('"')?;
        Some(s[..end].to_string())
    } else if rest.starts_with('\'') {
        let s = rest.strip_prefix('\'')?;
        let end = s.find('\'')?;
        Some(s[..end].to_string())
    } else {
        None
    }
}

fn extract_inline_exts(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    for part in line.split(|c: char| !c.is_alphanumeric() && c != '*' && c != '.') {
        if let Some(ext) = part.strip_prefix("*.") {
            let e = ext.to_ascii_lowercase();
            if !e.is_empty() {
                out.push(e);
            }
        }
    }
    out
}

fn glob_exts_from_name(name: &str) -> Vec<String> {
    let mut out = Vec::new();
    for part in name.split(|c: char| c == ',' || c == '|' || c == ' ') {
        let p = part.trim();
        if let Some(ext) = p.strip_prefix("*.") {
            out.push(ext.to_ascii_lowercase());
        } else if let Some(ext) = p.strip_prefix('.') {
            out.push(ext.to_ascii_lowercase());
        }
    }
    out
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

#[allow(dead_code)]
pub fn format_summary(summary: &YaziConfigSummary) -> String {
    format!(
        "Source: {}\n\
show_hidden = {}\n\
sort_by = {}  reverse = {}  dir_first = {}\n\
sort_sensitive = {}\n\
linemode = {}\n\
ratio = {}  scrolloff = {}\n\
preview wrap = {}  max = {}x{}  tab_size = {}\n\
image_filter = {:?}\n\
openers = {} entries\n\
theme flavor dark = {:?}  light = {:?}",
        summary.source_label,
        summary.show_hidden,
        summary.sort_by,
        summary.sort_reverse,
        summary.sort_dir_first,
        summary.sort_sensitive,
        summary.linemode,
        summary.ratio,
        summary.scrolloff,
        summary.preview_wrap,
        summary.preview_max_width,
        summary.preview_max_height,
        summary.preview_tab_size,
        summary.image_filter,
        summary.openers.len(),
        summary.theme_flavor_dark,
        summary.theme_flavor_light,
    )
}

/// Find opener command for a file path by extension. Template may contain `{}` or `$1` / `$0`.
pub fn opener_for_path<'a>(summary: &'a YaziConfigSummary, path: &Path) -> Option<&'a OpenerRule> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ext.is_empty() {
        return None;
    }
    summary
        .openers
        .iter()
        .find(|o| o.exts.iter().any(|e| e == &ext || e == "*"))
}

/// Expand opener template with path. Returns argv-ish string for shell.
pub fn expand_opener_command(rule: &OpenerRule, path: &Path) -> String {
    let p = path.to_string_lossy();
    let quoted = if p.contains(' ') {
        format!("\"{p}\"")
    } else {
        p.to_string()
    };
    rule.run
        .replace("{}", &quoted)
        .replace("$0", &quoted)
        .replace("$1", &quoted)
        .replace("%s", &quoted)
}

/// Spawn opener or fall back to system open. Returns status message.
pub fn open_with_opener_or_system(
    summary: &YaziConfigSummary,
    path: &Path,
) -> Result<String, String> {
    if let Some(rule) = opener_for_path(summary, path) {
        let cmd = expand_opener_command(rule, path);
        #[cfg(windows)]
        {
            let status = std::process::Command::new("cmd")
                .args(["/C", &cmd])
                .spawn()
                .map_err(|e| format!("opener launch failed: {e}"))?;
            let _ = status;
            return Ok(format!("opened with opener [{}]", rule.name));
        }
        #[cfg(not(windows))]
        {
            let status = std::process::Command::new("sh")
                .args(["-c", &cmd])
                .spawn()
                .map_err(|e| format!("opener launch failed: {e}"))?;
            let _ = status;
            return Ok(format!("opened with opener [{}]", rule.name));
        }
    }
    #[cfg(windows)]
    {
        crate::win_spawn::quiet(std::process::Command::new("cmd").args([
            "/C",
            "start",
            "",
            &path.to_string_lossy(),
        ]))
        .spawn()
        .map_err(|e| format!("open failed: {e}"))?;
        Ok(format!("opened: {}", path.display()))
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("open failed: {e}"))?;
        Ok(format!("opened: {}", path.display()))
    }
}

/// Map yazi `sort_by` → MidColumnPanel sort_col
/// (0=name 1=size 2=mtime 3=kind 4=btime 5=natural 6=random).
pub fn sort_col_from_by(sort_by: &str) -> u8 {
    match sort_by.trim().to_ascii_lowercase().as_str() {
        "size" => 1,
        "mtime" | "modified" | "time" => 2,
        "extension" | "ext" | "type" | "kind" => 3,
        "btime" | "created" | "birth" => 4,
        "natural" => 5,
        "random" => 6,
        _ => 0,
    }
}

pub fn sort_asc_from_cfg(sort_by: &str, reverse: bool) -> bool {
    let col = sort_col_from_by(sort_by);
    let default_asc = matches!(col, 0 | 3 | 5 | 6);
    if reverse { !default_asc } else { default_asc }
}

pub fn cycle_sort_by(current: &str) -> &'static str {
    match current.trim().to_ascii_lowercase().as_str() {
        "alphabetical" => "natural",
        "natural" => "size",
        "size" => "mtime",
        "mtime" | "modified" => "btime",
        "btime" | "created" | "birth" => "extension",
        "extension" | "ext" | "type" | "kind" => "random",
        _ => "alphabetical",
    }
}

pub fn cycle_linemode(current: &str) -> &'static str {
    match current.trim().to_ascii_lowercase().as_str() {
        "none" | "" => "size",
        "size" => "btime",
        "btime" => "mtime",
        "mtime" => "permissions",
        "permissions" => "owner",
        "owner" => "all",
        _ => "none",
    }
}

#[allow(dead_code)]
pub fn entry_is_dotfile(name: &str) -> bool {
    name.starts_with('.') && name != "." && name != ".."
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_shows_hidden() {
        let summary = YaziConfigSummary::default();
        assert!(summary.show_hidden);
        assert_eq!(summary.sort_by, "alphabetical");
    }

    #[test]
    fn overlays_show_hidden() {
        let mut summary = YaziConfigSummary::default();
        apply_yazi_text(&mut summary, "[mgr]\nshow_hidden = true\n", "user");
        assert!(summary.show_hidden);
    }

    #[test]
    fn parses_opener_block() {
        let mut summary = YaziConfigSummary::default();
        apply_yazi_text(
            &mut summary,
            r#"
[[opener.edit]]
run = 'notepad {}'
desc = "Edit"

[[opener.play]]
run = "mpv {}"
"#,
            "user",
        );
        assert!(summary.openers.len() >= 2);
        assert!(summary.openers.iter().any(|o| o.run.contains("notepad")));
    }

    #[test]
    fn sort_mapping() {
        assert_eq!(sort_col_from_by("size"), 1);
        assert_eq!(sort_col_from_by("mtime"), 2);
        assert!(!sort_asc_from_cfg("size", false));
        assert!(sort_asc_from_cfg("alphabetical", false));
    }
}

/// Write user yazi.toml overlay for session mgr/preview toggles.
pub fn write_user_mgr_overrides(summary: &YaziConfigSummary) -> Result<PathBuf, String> {
    let dir = config_dir().ok_or_else(|| "config dir missing".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("mkdir: {e}"))?;
    let path = dir.join("yazi.toml");
    let mut opener_body = String::new();
    for o in &summary.openers {
        opener_body.push_str(&format!(
            "\n[[opener.{}]]\nrun = \"{}\"\n",
            o.name.replace(' ', "_"),
            o.run.replace('"', "\\\"")
        ));
        if !o.exts.is_empty() {
            opener_body.push_str(&format!(
                "# exts: {}\n",
                o.exts
                    .iter()
                    .map(|e| format!("*.{e}"))
                    .collect::<Vec<_>>()
                    .join(" ")
            ));
        }
    }
    let body = format!(
        "# Written by OwlCommander (session overrides)\n\
[mgr]\n\
show_hidden = {}\n\
sort_by = \"{}\"\n\
sort_reverse = {}\n\
sort_dir_first = {}\n\
sort_sensitive = {}\n\
linemode = \"{}\"\n\
ratio = {}\n\
scrolloff = {}\n\
\n\
[preview]\n\
wrap = \"{}\"\n\
max_width = {}\n\
max_height = {}\n\
tab_size = {}\n\
{}\
{}\
",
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
        if summary.sort_sensitive == "true" || summary.sort_sensitive == "false" {
            summary.sort_sensitive.clone()
        } else {
            format!("\"{}\"", summary.sort_sensitive)
        },
        summary.linemode,
        summary.ratio,
        summary.scrolloff,
        summary.preview_wrap,
        summary.preview_max_width,
        summary.preview_max_height,
        summary.preview_tab_size,
        if summary.image_filter.is_empty() {
            String::new()
        } else {
            format!("image_filter = \"{}\"\n", summary.image_filter)
        },
        opener_body,
    );
    std::fs::write(&path, body).map_err(|e| format!("write: {e}"))?;
    Ok(path)
}

/// All opener rules matching `path` (multi-rule open-with picker support).
pub fn openers_matching<'a>(summary: &'a YaziConfigSummary, path: &Path) -> Vec<&'a OpenerRule> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ext.is_empty() {
        return Vec::new();
    }
    summary
        .openers
        .iter()
        .filter(|o| o.exts.iter().any(|e| e == &ext || e == "*"))
        .collect()
}
