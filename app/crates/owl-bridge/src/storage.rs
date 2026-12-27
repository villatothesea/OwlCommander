//! Persistent JSON storage under `%APPDATA%\OwlCommander\` (or portable `Data\`) for settings,
//! workspace session tabs/docks, remote SFTP bookmarks, search history, and
//! complete read-only legacy GPUI OwlCommander config discovery & migration.
#![allow(unsafe_code)]

use crate::fs_provider::classify_extension;
use crate::protocol::{RemoteBookmarkDto, YaziMgrConfigDto};
use anyhow::{Context as _, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write as _;
use std::os::windows::ffi::OsStrExt as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use windows::Win32::Storage::FileSystem::{
    MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
};
use windows::core::PCWSTR;

/// Settings directory: `%APPDATA%\OwlCommander`, or `<exe_dir>\Data` in
/// portable mode (ADR 0078, `data_paths`).
pub fn config_dir() -> PathBuf {
    crate::data_paths::config_dir()
}

pub fn yazi_toml_path() -> PathBuf {
    config_dir().join("yazi.toml")
}

pub fn keymap_toml_path() -> PathBuf {
    config_dir().join("keymap.toml")
}

pub fn ensure_keymap_toml() -> Result<PathBuf> {
    let path = keymap_toml_path();
    if !path.exists() {
        // Prefer copying legacy keymap.toml if discovered (read-only on legacy dir).
        for root in discover_legacy_data_dirs() {
            for rel in ["yazi\\keymap.toml", "keymap.toml"] {
                let candidate = root.join(rel);
                if candidate.is_file()
                    && let Ok(content) = fs::read_to_string(&candidate)
                {
                    fs::write(&path, content)?;
                    return Ok(path);
                }
            }
        }
        let template = "# OwlCommander user keymap overrides (Yazi-compatible format)\n\
                        # Restart or click Reload Configuration in Settings -> Advanced after editing.\n\n\
                        [mgr]\n\
                        prepend_keymap = [\n\
                        #   { on = \"<C-k>\", run = \"plugin command-palette\", desc = \"Command palette\" },\n\
                        ]\n";
        fs::write(&path, template)?;
    }
    Ok(path)
}

pub fn default_yazi_mgr_config() -> YaziMgrConfigDto {
    YaziMgrConfigDto {
        show_hidden: false,
        sort_dir_first: true,
        sort_by: "natural".into(),
        sort_reverse: false,
        linemode: "size".into(),
    }
}

fn parse_yazi_toml_str(raw: &str) -> YaziMgrConfigDto {
    let mut cfg = default_yazi_mgr_config();
    let mut section = String::new();
    for line in raw.lines() {
        let no_comment = line.split('#').next().unwrap_or("").trim();
        if no_comment.is_empty() {
            continue;
        }
        if no_comment.starts_with('[') && no_comment.ends_with(']') {
            section = no_comment.to_string();
            continue;
        }
        if !section.is_empty() && section != "[mgr]" {
            continue;
        }
        if let Some((k, v)) = no_comment.split_once('=') {
            let key = k.trim();
            let val = v.trim().trim_matches('"').trim_matches('\'');
            match key {
                "show_hidden" => cfg.show_hidden = val == "true",
                "sort_dir_first" => cfg.sort_dir_first = val == "true",
                "sort_reverse" => cfg.sort_reverse = val == "true",
                "sort_by" => cfg.sort_by = val.to_string(),
                "linemode" => cfg.linemode = val.to_string(),
                _ => {}
            }
        }
    }
    cfg
}

pub fn load_yazi_mgr_config() -> YaziMgrConfigDto {
    if let Some(val) = load_json("yazi-mgr.json")
        && let Ok(cfg) = serde_json::from_value::<YaziMgrConfigDto>(val)
    {
        return cfg;
    }
    if let Ok(raw) = fs::read_to_string(yazi_toml_path()) {
        return parse_yazi_toml_str(&raw);
    }
    // Fallback: check legacy yazi/yazi.toml or yazi.toml in discovered legacy data directories
    for root in discover_legacy_data_dirs() {
        for rel in ["yazi\\yazi.toml", "yazi.toml"] {
            let p = root.join(rel);
            if p.is_file()
                && let Ok(raw) = fs::read_to_string(&p)
            {
                return parse_yazi_toml_str(&raw);
            }
        }
    }
    default_yazi_mgr_config()
}

pub fn save_yazi_mgr_config(cfg: &YaziMgrConfigDto) -> Result<String> {
    let val = serde_json::to_value(cfg)?;
    let _ = save_json("yazi-mgr.json", &val)?;
    let toml_path = yazi_toml_path();
    let toml_body = format!(
        "# Managed by OwlCommander Settings -> Advanced\n\
         [mgr]\n\
         show_hidden = {}\n\
         sort_dir_first = {}\n\
         sort_by = \"{}\"\n\
         sort_reverse = {}\n\
         linemode = \"{}\"\n",
        cfg.show_hidden, cfg.sort_dir_first, cfg.sort_by, cfg.sort_reverse, cfg.linemode
    );
    atomic_write_bytes(&toml_path, toml_body.as_bytes(), false)?;
    Ok(toml_path.to_string_lossy().into_owned())
}

fn file_lock_for(path: &Path) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    let key = path.to_string_lossy().to_ascii_lowercase();
    let map = LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|p| p.into_inner());
    Arc::clone(guard.entry(key).or_insert_with(|| Arc::new(Mutex::new(()))))
}

fn wide_null(p: &Path) -> Vec<u16> {
    p.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn move_file_replace_atomic(src: &Path, dst: &Path) -> std::io::Result<()> {
    let src_w = wide_null(src);
    let dst_w = wide_null(dst);
    let mut last_err = None;
    for attempt in 0..6 {
        let res = unsafe {
            MoveFileExW(
                PCWSTR(src_w.as_ptr()),
                PCWSTR(dst_w.as_ptr()),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        };
        match res {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(std::io::Error::from_raw_os_error(e.code().0));
                if attempt < 5 {
                    std::thread::sleep(std::time::Duration::from_millis(8 * (attempt + 1)));
                }
            }
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("MoveFileExW failed")))
}

fn backup_path_for(path: &Path) -> PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(".bak");
    PathBuf::from(os)
}

/// Crash-safe atomic write with per-path mutex serialization, temp-file `sync_all`,
/// optional `.bak` backup, and Windows `MoveFileExW(REPLACE_EXISTING | WRITE_THROUGH)` (BE-05).
pub fn atomic_write_bytes(path: &Path, data: &[u8], keep_backup: bool) -> Result<()> {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let lock = file_lock_for(path);
    let _guard = lock.lock().unwrap_or_else(|p| p.into_inner());

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .with_context(|| format!("create parent dir {}", parent.display()))?;
    }

    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("config");
    let tmp_path = path.with_file_name(format!(".{file_name}.{pid}.{seq}.tmp"));

    let write_res = (|| -> Result<()> {
        let mut f = fs::File::create(&tmp_path)
            .with_context(|| format!("create temp file {}", tmp_path.display()))?;
        f.write_all(data)
            .with_context(|| format!("write temp file {}", tmp_path.display()))?;
        f.sync_all()
            .with_context(|| format!("sync temp file {}", tmp_path.display()))?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }

    if keep_backup && path.is_file() {
        let bak_path = backup_path_for(path);
        let bak_tmp = path.with_file_name(format!(".{file_name}.{pid}.{seq}.bak.tmp"));
        if fs::copy(path, &bak_tmp).is_ok() {
            if move_file_replace_atomic(&bak_tmp, &bak_path).is_err() {
                let _ = fs::remove_file(&bak_tmp);
            }
        } else {
            let _ = fs::remove_file(&bak_tmp);
        }
    }

    if let Err(e) = move_file_replace_atomic(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(e).with_context(|| format!("atomic replace {}", path.display()));
    }
    Ok(())
}

pub fn load_json_at(path: &Path) -> Option<Value> {
    let lock = file_lock_for(path);
    let _guard = lock.lock().unwrap_or_else(|p| p.into_inner());
    if let Ok(raw) = fs::read_to_string(path)
        && let Ok(val) = serde_json::from_str::<Value>(&raw)
    {
        return Some(val);
    }
    let bak = backup_path_for(path);
    let raw = fs::read_to_string(&bak).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_json_at(path: &Path, value: &Value) -> Result<String> {
    let body = serde_json::to_string_pretty(value)?;
    atomic_write_bytes(path, body.as_bytes(), true)?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn load_json(file_name: &str) -> Option<Value> {
    load_json_at(&config_dir().join(file_name))
}

pub fn save_json(file_name: &str, value: &Value) -> Result<String> {
    save_json_at(&config_dir().join(file_name), value)
}

pub fn load_remote_bookmarks() -> Vec<RemoteBookmarkDto> {
    load_json("remote-bookmarks.json")
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

pub fn save_remote_bookmarks(bookmarks: &[RemoteBookmarkDto]) -> Result<()> {
    let v = serde_json::to_value(bookmarks)?;
    let _ = save_json("remote-bookmarks.json", &v)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Legacy GPUI OwlCommander Config Discovery, Parsing & One-Time Auto-Migration
// ---------------------------------------------------------------------------

fn dir_has_legacy_config(dir: &Path) -> bool {
    dir.join("app-settings.json").is_file()
        || dir.join("yazi").join("yazi.toml").is_file()
        || (dir.join("session.json").is_file() && is_legacy_session_file(&dir.join("session.json")))
}

fn is_legacy_session_file(path: &Path) -> bool {
    let Ok(raw) = fs::read_to_string(path) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    val.get("tabs").and_then(|v| v.as_array()).is_some() && val.get("workspaceTabs").is_none()
}

/// Discover legacy GPUI OwlCommander data roots in priority order.
/// Strictly read-only: never modifies or deletes files inside discovered dirs.
pub fn discover_legacy_data_dirs() -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(env_dir) = std::env::var("OWL_LEGACY_DATA_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }

    // 1. %APPDATA%\OwlCommander (checking app-settings.json, yazi\yazi.toml, legacy session.json)
    if let Ok(appdata) = std::env::var("APPDATA") {
        candidates.push(PathBuf::from(&appdata).join("OwlCommander"));
        candidates.push(PathBuf::from(&appdata).join("DuckCommander"));
    }

    // 2. Installed/portable OwlCommander Data directories on Windows
    if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
        candidates.push(
            PathBuf::from(&local_appdata)
                .join("Programs")
                .join("OwlCommander")
                .join("Data"),
        );
    }
    candidates.push(PathBuf::from(r"D:\Programs\OwlCommander\Data"));
    candidates.push(PathBuf::from(r"C:\Program Files\OwlCommander\Data"));

    // 3. Ancestor / sibling `Data\` relative to current_exe() and current_dir()
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors().skip(1).take(4) {
            candidates.push(anc.join("Data"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for anc in cwd.ancestors().take(3) {
            candidates.push(anc.join("Data"));
        }
    }

    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for dir in candidates {
        let key = dir.to_string_lossy().to_ascii_lowercase();
        if seen.insert(key) && dir.is_dir() && dir_has_legacy_config(&dir) {
            found.push(dir);
        }
    }
    found
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum LegacySidebarNode {
    Group {
        id: String,
        name: String,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        children: Vec<LegacySidebarNode>,
    },
    Shortcut {
        id: String,
        name: String,
        path: String,
        #[serde(default)]
        is_dir: bool,
        #[serde(default)]
        color: Option<String>,
    },
}

#[derive(Clone, Debug, Deserialize)]
struct LegacyMenuItem {
    id: String,
    #[serde(default)]
    label: String,
    kind: Value,
    #[serde(default = "default_true_legacy")]
    visible: bool,
    #[serde(default)]
    group: String,
    #[serde(default)]
    scope: String,
}

fn default_true_legacy() -> bool {
    true
}

#[derive(Clone, Debug, Deserialize)]
struct LegacyMenuScheme {
    id: String,
    #[serde(default)]
    is_system: bool,
    #[serde(default)]
    items: Vec<LegacyMenuItem>,
}

#[derive(Clone, Debug, Deserialize)]
struct LegacyIconConfig {
    #[serde(default = "default_stroke")]
    stroke: f32,
    #[serde(default)]
    cap: String,
    #[serde(default)]
    folder: String,
    #[serde(default)]
    file_badge: String,
}

fn default_stroke() -> f32 {
    1.75
}

#[derive(Clone, Debug, Deserialize)]
struct LegacyAppSettings {
    #[serde(default)]
    appearance: Option<String>,
    #[serde(default)]
    follow_system: Option<bool>,
    #[serde(default)]
    theme_family: Option<String>,
    #[serde(default)]
    theme_overrides: HashMap<String, HashMap<String, String>>,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    ui_font_size: Option<f32>,
    #[serde(default)]
    font_cjk: Option<String>,
    #[serde(default)]
    font_western: Option<String>,
    #[serde(default)]
    font_custom: Option<String>,
    #[serde(default)]
    font_western_follow_cjk: Option<bool>,
    #[serde(default)]
    list_density: Option<String>,
    #[serde(default)]
    list_columns: Option<u8>,
    #[serde(default)]
    pane_click: Option<String>,
    #[serde(default)]
    cross_pane_drag: Option<String>,
    #[serde(default)]
    middle_click_folder: Option<String>,
    #[serde(default)]
    delete_ask_first: Option<bool>,
    #[serde(default)]
    confirm_close_busy: Option<bool>,
    #[serde(default)]
    toast_on_done: Option<bool>,
    #[serde(default)]
    restore_session: Option<bool>,
    #[serde(default)]
    run_as_administrator: Option<bool>,
    #[serde(default)]
    use_system_menu: Option<bool>,
    #[serde(default)]
    active_menu_scheme: Option<String>,
    #[serde(default)]
    menu_schemes: Vec<LegacyMenuScheme>,
    #[serde(default)]
    keys_profile: Option<String>,
    #[serde(default)]
    icon_config: Option<LegacyIconConfig>,
    #[serde(default)]
    owl_companion: Option<bool>,
    #[serde(default)]
    owl_fly_to_target: Option<bool>,
    #[serde(default)]
    owl_relay: Option<bool>,
    #[serde(default)]
    owl_countdown: Option<bool>,
    #[serde(default)]
    places_tree: Vec<LegacySidebarNode>,
    #[serde(default)]
    files_tree: Vec<LegacySidebarNode>,
    #[serde(default)]
    apps_tree: Vec<LegacySidebarNode>,
}

#[derive(Clone, Debug, Deserialize)]
struct LegacySessionPane {
    id: String,
    path: String,
}

#[derive(Clone, Debug, Deserialize)]
struct LegacySessionTab {
    id: usize,
    title: String,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    left_path: String,
    #[serde(default)]
    right_path: String,
    #[serde(default)]
    panes: Vec<LegacySessionPane>,
    #[serde(default)]
    layout: Option<Value>,
    #[serde(default)]
    active_pane: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
struct LegacySessionState {
    #[serde(default)]
    active_tab: usize,
    #[serde(default)]
    tabs: Vec<LegacySessionTab>,
    #[serde(default)]
    appearance: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyImportSummary {
    pub found: bool,
    pub source_dir: Option<String>,
    pub already_imported: bool,
    pub has_app_settings: bool,
    pub has_session: bool,
    pub has_yazi_toml: bool,
    pub has_keymap_toml: bool,
    pub has_searches: bool,
    pub imported_tabs: usize,
    pub imported_places: usize,
    pub imported_file_groups: usize,
    pub imported_app_groups: usize,
    pub imported_menu_items: usize,
    pub imported_searches: usize,
    pub language: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyImportPayload {
    pub summary: LegacyImportSummary,
    pub settings: Value,
    pub session: Value,
    pub yazi_mgr: Option<YaziMgrConfigDto>,
    pub searches: Vec<Value>,
}

fn normalize_cjk_font(raw: &str) -> String {
    match raw.trim() {
        "微软雅黑" | "Microsoft YaHei" => "Microsoft YaHei UI".into(),
        other if !other.is_empty() => other.into(),
        _ => "Microsoft YaHei UI".into(),
    }
}

fn normalize_theme_family(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "pure" | "nsh" | "nord" | "lavender" | "mint" | "forest" | "paper" | "night-owl"
        | "graphite" => raw.trim().to_ascii_lowercase(),
        "kami" => "night-owl".into(),
        _ => "pure".into(),
    }
}

fn normalize_token_key(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches("--");
    match trimmed {
        "border-strong" | "border_strong" => "borderStrong".into(),
        "grid-line" | "grid_line" => "gridLine".into(),
        "header-bg" | "header_bg" => "headerBg".into(),
        "icon-fg" | "icon_fg" => "iconFg".into(),
        "background" => "bg".into(),
        "foreground" => "text".into(),
        "selection" => "sel".into(),
        other => other.to_string(),
    }
}

fn map_legacy_menu_item(item: &LegacyMenuItem) -> Option<Value> {
    let kind_str = item.kind.as_str().unwrap_or("");
    if kind_str == "separator" || item.id.starts_with("sep-") {
        return Some(json!({
            "id": item.id,
            "kind": "separator",
            "label": "Separator",
            "category": "Separator",
            "scope": "all",
            "enabled": item.visible,
        }));
    }
    if kind_str == "group_header" {
        return None;
    }

    let verb_name = item
        .kind
        .get("shell_verb")
        .and_then(|v| v.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("");

    let (mapped_id, default_label, default_cat, default_scope, shortcut) =
        match (item.id.as_str(), kind_str, verb_name) {
            ("open", _, _) | (_, "open", _) => {
                ("open", "Open / Preview", "Open", "all", Some("Enter"))
            }
            ("rename", _, _) | (_, "rename", _) => ("rename", "Rename", "Edit", "all", Some("F2")),
            ("copy", _, _) | (_, "copy", _) => ("copy", "Copy", "Clipboard", "all", Some("Ctrl+C")),
            ("cut", _, _) | (_, "cut", _) => ("cut", "Cut", "Clipboard", "all", Some("Ctrl+X")),
            ("paste", _, _) | (_, "paste", _) => {
                ("paste", "Paste", "Clipboard", "all", Some("Ctrl+V"))
            }
            ("delete", _, _) | (_, "delete", _) => (
                "delete",
                "Move to Recycle Bin",
                "Danger",
                "all",
                Some("Del"),
            ),
            ("delete-permanent", _, _) | (_, _, "shiftdelete") => (
                "permanent-delete",
                "Delete Permanently...",
                "Danger",
                "all",
                Some("Shift+Del"),
            ),
            ("open-with", _, _) | (_, _, "openas") => {
                ("open-with", "Open With...", "Open", "files", None)
            }
            ("open-powershell", _, _) | (_, _, "openpowershellhere") => (
                "open-powershell",
                "Open PowerShell Here",
                "Tools",
                "all",
                None,
            ),
            ("open-in-terminal", _, _) | (_, _, "opencontainercmdhere") => {
                ("open-terminal", "Open in Terminal", "Tools", "all", None)
            }
            ("open-new-tab", _, _) | (_, _, "opentab") => (
                "open-new-tab",
                "Open in New Tab",
                "Navigation",
                "folders",
                None,
            ),
            ("open-opposite", _, _) | (_, _, "openopposite") => {
                ("open-other-pane", "Open in Other Pane", "Open", "all", None)
            }
            ("copy-as-path", _, _) | (_, _, "copyaspath") => {
                ("copy-path", "Copy Path", "Clipboard", "all", None)
            }
            ("compress", _, _) | (_, _, "compress") => {
                ("pack-files", "Compress to ZIP...", "Archive", "all", None)
            }
            ("extract", _, _) | ("extract-all", _, _) | (_, _, "extractarchive") => (
                "extract-here",
                "Extract Here / Extract To...",
                "Archive",
                "files",
                None,
            ),
            ("new-folder", _, _) | (_, _, "NewFolder") => {
                ("new-folder", "New Folder", "Edit", "all", None)
            }
            ("refresh", _, _) | (_, _, "refresh") => {
                ("refresh", "Refresh", "Navigation", "all", Some("F5"))
            }
            ("properties", _, _) | (_, _, "properties") => {
                ("properties", "Properties", "Tools", "all", None)
            }
            ("open-system-menu", _, _) | (_, _, "contextmenu") => (
                "open-system-menu",
                "Open System Menu...",
                "Tools",
                "all",
                None,
            ),
            ("preview", _, _) | (_, _, "preview") => {
                ("quick-look", "Quick Look", "Open", "all", Some("Space"))
            }
            ("edit", _, _) | (_, _, "edit") => ("edit-file", "Edit File", "Edit", "files", None),
            ("open-file-location", _, _) | (_, _, "opencontaining") => {
                ("reveal", "Reveal in Explorer", "Navigation", "all", None)
            }
            ("send-to-places", _, _) | (_, _, "sendtoplaces") => {
                ("pin-places", "Pin to Places", "Navigation", "folders", None)
            }
            ("send-to-apps", _, _) | (_, _, "sendtoapps") => (
                "send-apps-dock",
                "Send to Apps Dock",
                "Navigation",
                "files",
                None,
            ),
            (id, _, _) if id.starts_with("layout-") => (
                "bg-splits",
                "Pane Split Verbs",
                "Navigation",
                "background",
                None,
            ),
            _ => {
                // Keep unknown custom verbs visible in the settings table cleanly
                let cat = match item.group.as_str() {
                    "open" => "Open",
                    "clipboard" => "Clipboard",
                    "modify" | "edit" | "new" => "Edit",
                    "nav" | "view" | "layout" | "quick" => "Navigation",
                    _ => "Tools",
                };
                let scope = match item.scope.as_str() {
                    "file" => "files",
                    "folder" => "folders",
                    "blank" => "background",
                    _ => "all",
                };
                let label = if item.label.trim().is_empty() {
                    item.id.clone()
                } else {
                    item.label.clone()
                };
                return Some(json!({
                    "id": item.id,
                    "kind": "verb",
                    "label": label,
                    "category": cat,
                    "scope": scope,
                    "enabled": item.visible,
                }));
            }
        };

    let scope = match item.scope.as_str() {
        "file" => "files",
        "folder" => "folders",
        "blank" => "background",
        _ => default_scope,
    };
    let mut obj = json!({
        "id": mapped_id,
        "kind": "verb",
        "label": if item.label.trim().is_empty() { default_label } else { item.label.as_str() },
        "category": default_cat,
        "scope": scope,
        "enabled": item.visible,
    });
    if let Some(sc) = shortcut {
        obj["shortcut"] = Value::String(sc.to_string());
    }
    Some(obj)
}

fn convert_legacy_menu_schemes(
    schemes: &[LegacyMenuScheme],
    active_id: Option<&str>,
) -> Vec<Value> {
    let chosen = active_id
        .and_then(|aid| schemes.iter().find(|s| s.id == aid && !s.is_system))
        .or_else(|| schemes.iter().find(|s| s.id == "custom-default"))
        .or_else(|| schemes.iter().find(|s| !s.is_system));

    let Some(scheme) = chosen else {
        return Vec::new();
    };

    let mut seen_ids = HashSet::new();
    let mut out = Vec::new();
    for item in &scheme.items {
        if let Some(mapped) = map_legacy_menu_item(item) {
            let id = mapped
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let is_sep = mapped.get("kind").and_then(|v| v.as_str()) == Some("separator");
            if is_sep || seen_ids.insert(id) {
                out.push(mapped);
            }
        }
    }
    out
}

fn clean_trailing_slash(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() <= 3 && trimmed.ends_with(":\\") {
        return trimmed.to_string();
    }
    trimmed.trim_end_matches(['\\', '/']).to_string()
}

fn make_pinned_file_item(id: &str, name: &str, full_path: &str) -> Value {
    let p = Path::new(full_path);
    let dir_path = p
        .parent()
        .map(|parent| clean_trailing_slash(&parent.to_string_lossy()))
        .unwrap_or_else(|| clean_trailing_slash(full_path));
    let file_name = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string());
    let (ext_cat, _type_label, tag, _ext) = classify_extension(&file_name, false);
    json!({
        "id": id,
        "label": if file_name.is_empty() { name } else { &file_name },
        "dirPath": dir_path,
        "extCategory": ext_cat,
        "tag": tag,
        "sizeLabel": "—",
    })
}

fn parse_places_tree(
    nodes: &[LegacySidebarNode],
    places_out: &mut Vec<Value>,
    extra_file_groups: &mut Vec<Value>,
    inherited_color: Option<&str>,
) {
    for node in nodes {
        match node {
            LegacySidebarNode::Shortcut {
                id,
                name,
                path,
                is_dir,
                color,
            } => {
                let effective_color = color.as_deref().or(inherited_color);
                if *is_dir || Path::new(path).extension().is_none() {
                    let mut entry = json!({
                        "id": id,
                        "label": name,
                        "path": clean_trailing_slash(path),
                        "icon": "folderFill",
                    });
                    if let Some(c) = effective_color {
                        entry["color"] = Value::String(c.to_string());
                    }
                    places_out.push(entry);
                } else {
                    // File pinned inside top-level Places
                    extra_file_groups.push(json!({
                        "id": format!("fg-place-{id}"),
                        "label": name,
                        "color": effective_color,
                        "items": [make_pinned_file_item(id, name, path)],
                    }));
                }
            }
            LegacySidebarNode::Group {
                id,
                name,
                color,
                children,
            } => {
                let grp_color = color.as_deref().or(inherited_color);
                let mut file_items = Vec::new();
                collect_place_group_children(children, places_out, &mut file_items, grp_color);
                if !file_items.is_empty() {
                    let mut grp = json!({
                        "id": id,
                        "label": name,
                        "items": file_items,
                    });
                    if let Some(c) = grp_color {
                        grp["color"] = Value::String(c.to_string());
                    }
                    extra_file_groups.push(grp);
                }
            }
        }
    }
}

fn collect_place_group_children(
    nodes: &[LegacySidebarNode],
    places_out: &mut Vec<Value>,
    file_items: &mut Vec<Value>,
    inherited_color: Option<&str>,
) {
    for node in nodes {
        match node {
            LegacySidebarNode::Shortcut {
                id,
                name,
                path,
                is_dir,
                color,
            } => {
                let effective_color = color.as_deref().or(inherited_color);
                if *is_dir {
                    let mut entry = json!({
                        "id": id,
                        "label": name,
                        "path": clean_trailing_slash(path),
                        "icon": "folderFill",
                    });
                    if let Some(c) = effective_color {
                        entry["color"] = Value::String(c.to_string());
                    }
                    places_out.push(entry);
                } else {
                    file_items.push(make_pinned_file_item(id, name, path));
                }
            }
            LegacySidebarNode::Group {
                color, children, ..
            } => {
                collect_place_group_children(
                    children,
                    places_out,
                    file_items,
                    color.as_deref().or(inherited_color),
                );
            }
        }
    }
}

fn parse_files_tree(nodes: &[LegacySidebarNode]) -> Vec<Value> {
    let mut groups: Vec<Value> = Vec::new();
    let mut root_items: Vec<Value> = Vec::new();

    fn collect_files(node: &LegacySidebarNode, out: &mut Vec<Value>) {
        match node {
            LegacySidebarNode::Shortcut { id, name, path, .. } => {
                out.push(make_pinned_file_item(id, name, path));
            }
            LegacySidebarNode::Group { children, .. } => {
                for ch in children {
                    collect_files(ch, out);
                }
            }
        }
    }

    for node in nodes {
        match node {
            LegacySidebarNode::Shortcut { id, name, path, .. } => {
                root_items.push(make_pinned_file_item(id, name, path));
            }
            LegacySidebarNode::Group {
                id,
                name,
                color,
                children,
            } => {
                let mut items = Vec::new();
                for ch in children {
                    collect_files(ch, &mut items);
                }
                let mut grp = json!({
                    "id": id,
                    "label": name,
                    "items": items,
                });
                if let Some(c) = color {
                    grp["color"] = Value::String(c.clone());
                }
                groups.push(grp);
            }
        }
    }

    if !root_items.is_empty() {
        groups.insert(
            0,
            json!({
                "id": "fg-legacy-root",
                "label": "Pinned Files",
                "items": root_items,
            }),
        );
    }
    groups
}

fn parse_apps_tree(nodes: &[LegacySidebarNode]) -> Vec<Value> {
    let mut groups: Vec<Value> = Vec::new();
    let mut root_items: Vec<Value> = Vec::new();

    fn make_app_item(id: &str, name: &str, path: &str, color: Option<&str>) -> Value {
        let mut obj = json!({
            "id": id,
            "label": name,
            "target": path,
            "icon": "open",
            "color": color.unwrap_or("#a9d63f"),
        });
        if let Some(c) = color {
            obj["color"] = Value::String(c.to_string());
        }
        obj
    }

    fn collect_apps(node: &LegacySidebarNode, out: &mut Vec<Value>, inherited_color: Option<&str>) {
        match node {
            LegacySidebarNode::Shortcut {
                id,
                name,
                path,
                color,
                ..
            } => {
                out.push(make_app_item(
                    id,
                    name,
                    path,
                    color.as_deref().or(inherited_color),
                ));
            }
            LegacySidebarNode::Group {
                color, children, ..
            } => {
                let next_c = color.as_deref().or(inherited_color);
                for ch in children {
                    collect_apps(ch, out, next_c);
                }
            }
        }
    }

    for node in nodes {
        match node {
            LegacySidebarNode::Shortcut {
                id,
                name,
                path,
                color,
                ..
            } => {
                root_items.push(make_app_item(id, name, path, color.as_deref()));
            }
            LegacySidebarNode::Group {
                id,
                name,
                color,
                children,
            } => {
                let mut items = Vec::new();
                for ch in children {
                    collect_apps(ch, &mut items, color.as_deref());
                }
                let mut grp = json!({
                    "id": id,
                    "label": name,
                    "items": items,
                });
                if let Some(c) = color {
                    grp["color"] = Value::String(c.clone());
                }
                groups.push(grp);
            }
        }
    }

    if !root_items.is_empty() {
        groups.insert(
            0,
            json!({
                "id": "grp-legacy-quick",
                "label": "Quick Launch",
                "items": root_items,
            }),
        );
    }
    groups
}

fn convert_legacy_layout(node: &Value, seq: &mut usize) -> Option<Value> {
    let ty = node.get("type").and_then(|v| v.as_str())?;
    match ty {
        "leaf" => {
            let pid = node.get("id").and_then(|v| v.as_str())?;
            Some(json!({ "kind": "leaf", "paneId": pid }))
        }
        "split" => {
            let dir = node
                .get("dir")
                .and_then(|v| v.as_str())
                .filter(|d| *d == "h" || *d == "v")
                .unwrap_or("h");
            let ratio = node
                .get("ratio")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.5)
                .clamp(0.15, 0.85);
            let first = convert_legacy_layout(node.get("first")?, seq)?;
            let second = convert_legacy_layout(node.get("second")?, seq)?;
            *seq += 1;
            Some(json!({
                "kind": "split",
                "id": format!("legacy-split-{}", *seq),
                "dir": dir,
                "ratio": ratio,
                "first": first,
                "second": second,
            }))
        }
        _ => None,
    }
}

/// Pure read-only parser for a legacy GPUI OwlCommander `<Data>` directory.
/// Never writes to or deletes anything in `legacy_dir`.
pub fn parse_legacy_config_dir(legacy_dir: &Path) -> Result<LegacyImportPayload> {
    let mut settings_map = Map::new();
    let mut session_map = Map::new();

    let mut has_app_settings = false;
    let mut has_session = false;
    let mut has_yazi_toml = false;
    let mut has_keymap_toml = false;
    let mut has_searches = false;

    let mut imported_tabs = 0usize;
    let mut imported_places = 0usize;
    let mut imported_file_groups = 0usize;
    let mut imported_app_groups = 0usize;
    let mut imported_menu_items = 0usize;
    let mut language_out: Option<String> = None;

    // 1. Parse app-settings.json
    let app_settings_path = legacy_dir.join("app-settings.json");
    if app_settings_path.is_file()
        && let Ok(raw) = fs::read_to_string(&app_settings_path)
        && let Ok(legacy) = serde_json::from_str::<LegacyAppSettings>(&raw)
    {
        has_app_settings = true;

        if let Some(app) = legacy.appearance.as_deref()
            && (app == "dark" || app == "light")
        {
            settings_map.insert("colorMode".into(), json!(app));
        }
        if let Some(fsys) = legacy.follow_system {
            settings_map.insert("followSystemColor".into(), json!(fsys));
        }
        if let Some(fam) = legacy.theme_family.as_deref() {
            settings_map.insert("themeFamilyId".into(), json!(normalize_theme_family(fam)));
        }
        if !legacy.theme_overrides.is_empty() {
            let mut norm_overrides = Map::new();
            for (variant, entries) in &legacy.theme_overrides {
                let mut inner = Map::new();
                for (k, v) in entries {
                    inner.insert(normalize_token_key(k), json!(v));
                }
                norm_overrides.insert(variant.clone(), Value::Object(inner));
            }
            settings_map.insert("themeOverrides".into(), Value::Object(norm_overrides));
        }
        if let Some(lang) = legacy.language.as_deref()
            && !lang.trim().is_empty()
        {
            language_out = Some(lang.trim().to_string());
            settings_map.insert("language".into(), json!(lang.trim()));
        }
        if let Some(fs_sz) = legacy.ui_font_size {
            let clamped = (fs_sz.round() as i64).clamp(12, 22);
            settings_map.insert("uiFontSize".into(), json!(clamped));
        }
        if let Some(fc) = legacy.font_cjk.as_deref() {
            settings_map.insert("cjkFont".into(), json!(normalize_cjk_font(fc)));
        }
        if let Some(fw) = legacy.font_western.as_deref()
            && !fw.trim().is_empty()
        {
            settings_map.insert("latinFont".into(), json!(fw.trim()));
        }
        if let Some(fcu) = legacy.font_custom.as_deref()
            && !fcu.trim().is_empty()
        {
            let mapped = if fcu.eq_ignore_ascii_case("Geist Mono") {
                "HelixMono"
            } else {
                fcu.trim()
            };
            settings_map.insert("monoFont".into(), json!(mapped));
        }
        if let Some(follow_cjk) = legacy.font_western_follow_cjk {
            settings_map.insert("latinFollowCjk".into(), json!(follow_cjk));
        }
        if let Some(dens) = legacy.list_density.as_deref()
            && matches!(dens, "compact" | "default" | "comfy")
        {
            settings_map.insert("density".into(), json!(dens));
        }
        if let Some(cols) = legacy.list_columns {
            settings_map.insert("listColumns".into(), json!(cols));
        }
        if let Some(pc) = legacy.pane_click.as_deref()
            && (pc == "select" || pc == "open")
        {
            settings_map.insert("paneClickMode".into(), json!(pc));
            settings_map.insert("doubleClickOpen".into(), json!(pc == "select"));
        }
        if let Some(drag) = legacy.cross_pane_drag.as_deref()
            && (drag == "copy" || drag == "move")
        {
            settings_map.insert("crossPaneDragMode".into(), json!(drag));
        }
        if let Some(mid) = legacy.middle_click_folder.as_deref()
            && (mid == "new_tab" || mid == "other_pane")
        {
            settings_map.insert("middleClickFolder".into(), json!(mid));
        }
        if let Some(v) = legacy.delete_ask_first {
            settings_map.insert("deleteAskFirst".into(), json!(v));
        }
        if let Some(v) = legacy.confirm_close_busy {
            settings_map.insert("confirmCloseBusy".into(), json!(v));
        }
        if let Some(v) = legacy.toast_on_done {
            settings_map.insert("toastOnDone".into(), json!(v));
        }
        if let Some(v) = legacy.restore_session {
            settings_map.insert("restoreSession".into(), json!(v));
        }
        if let Some(admin) = legacy.run_as_administrator {
            settings_map.insert(
                "launchPrivileges".into(),
                json!(if admin { "administrator" } else { "standard" }),
            );
        }
        if let Some(sys_menu) = legacy.use_system_menu {
            settings_map.insert("showSystemShellMenu".into(), json!(sys_menu));
        }
        if !legacy.menu_schemes.is_empty() {
            let items = convert_legacy_menu_schemes(
                &legacy.menu_schemes,
                legacy.active_menu_scheme.as_deref(),
            );
            if !items.is_empty() {
                imported_menu_items = items.len();
                settings_map.insert("contextMenuItems".into(), Value::Array(items));
            }
        }
        if let Some(kp) = legacy.keys_profile.as_deref() {
            let mapped = match kp.trim().to_ascii_lowercase().as_str() {
                "windows_yazi" | "yazi" => "yazi",
                "totalcmd" | "tc" => "tc",
                _ => "windows",
            };
            settings_map.insert("keymapProfile".into(), json!(mapped));
        }
        if let Some(ic) = legacy.icon_config {
            let stroke = if ic.stroke <= 1.4 {
                "thin"
            } else if ic.stroke >= 2.0 {
                "bold"
            } else {
                "regular"
            };
            settings_map.insert("iconStroke".into(), json!(stroke));
            if ic.cap == "round" || ic.cap == "square" {
                settings_map.insert("iconCap".into(), json!(ic.cap));
            }
            if matches!(ic.folder.as_str(), "filled" | "duotone" | "outline") {
                settings_map.insert("folderIconStyle".into(), json!(ic.folder));
            }
            if ic.file_badge == "band" || ic.file_badge == "dot" {
                settings_map.insert("fileBadgeStyle".into(), json!(ic.file_badge));
            }
        }
        if let Some(v) = legacy.owl_companion {
            settings_map.insert("showOwlCompanion".into(), json!(v));
        }
        if let Some(v) = legacy.owl_fly_to_target {
            settings_map.insert("owlFlyToTarget".into(), json!(v));
        }
        if let Some(v) = legacy.owl_relay {
            settings_map.insert("owlBubbleNotifications".into(), json!(v));
        }
        if let Some(v) = legacy.owl_countdown {
            settings_map.insert("owlBubbleCountdown".into(), json!(v));
        }

        // Sidebar trees -> session pinnedPlaces / pinnedFileGroups / appGroups
        let mut pinned_places = Vec::new();
        let mut extra_file_groups = Vec::new();
        parse_places_tree(
            &legacy.places_tree,
            &mut pinned_places,
            &mut extra_file_groups,
            None,
        );
        if !pinned_places.is_empty() {
            imported_places = pinned_places.len();
            session_map.insert("pinnedPlaces".into(), Value::Array(pinned_places));
        }

        let mut file_groups = parse_files_tree(&legacy.files_tree);
        file_groups.extend(extra_file_groups);
        if !file_groups.is_empty() {
            imported_file_groups = file_groups.len();
            session_map.insert("pinnedFileGroups".into(), Value::Array(file_groups));
        }

        let app_groups = parse_apps_tree(&legacy.apps_tree);
        if !app_groups.is_empty() {
            imported_app_groups = app_groups.len();
            session_map.insert("appGroups".into(), Value::Array(app_groups));
        }
    }

    // 2. Parse session.json (only if legacy `tabs` format)
    let session_path = legacy_dir.join("session.json");
    if session_path.is_file()
        && is_legacy_session_file(&session_path)
        && let Ok(raw) = fs::read_to_string(&session_path)
        && let Ok(sess) = serde_json::from_str::<LegacySessionState>(&raw)
        && !sess.tabs.is_empty()
    {
        has_session = true;
        if settings_map.get("colorMode").is_none()
            && let Some(app) = sess.appearance.as_deref()
            && (app == "dark" || app == "light")
        {
            settings_map.insert("colorMode".into(), json!(app));
        }

        let mut split_seq = 0usize;
        let mut tabs_out = Vec::new();
        for t in &sess.tabs {
            let left_path = clean_trailing_slash(&t.left_path);
            let right_path = clean_trailing_slash(&t.right_path);
            let panes_json: Vec<Value> = t
                .panes
                .iter()
                .map(|p| {
                    json!({
                        "id": p.id,
                        "path": clean_trailing_slash(&p.path),
                    })
                })
                .collect();
            let layout_json = t
                .layout
                .as_ref()
                .and_then(|l| convert_legacy_layout(l, &mut split_seq));
            let pane_mode = if t.panes.len() == 1 { "single" } else { "dual" };

            let mut tab_obj = json!({
                "id": format!("legacy-tab-{}", t.id),
                "title": t.title,
                "pinned": t.pinned,
                "leftPath": left_path,
                "rightPath": if right_path.is_empty() { left_path } else { right_path },
                "paneMode": pane_mode,
            });
            if let Some(c) = &t.color {
                tab_obj["accent"] = Value::String(c.clone());
            }
            if !panes_json.is_empty() {
                tab_obj["panes"] = Value::Array(panes_json);
            }
            if let Some(l) = layout_json {
                tab_obj["layout"] = l;
            }
            if let Some(ap) = &t.active_pane {
                tab_obj["activePane"] = Value::String(ap.clone());
            }
            tabs_out.push(tab_obj);
        }

        imported_tabs = tabs_out.len();
        let active_tab_id = sess
            .tabs
            .get(sess.active_tab)
            .or_else(|| sess.tabs.iter().find(|t| t.id == sess.active_tab))
            .or_else(|| sess.tabs.first())
            .map(|t| format!("legacy-tab-{}", t.id))
            .unwrap_or_default();

        session_map.insert("workspaceTabs".into(), Value::Array(tabs_out));
        session_map.insert("activeWorkspaceTabId".into(), json!(active_tab_id));
    }

    // 3. Parse yazi/yazi.toml (or yazi.toml)
    let mut yazi_mgr: Option<YaziMgrConfigDto> = None;
    for rel in ["yazi\\yazi.toml", "yazi.toml"] {
        let p = legacy_dir.join(rel);
        if p.is_file()
            && let Ok(raw) = fs::read_to_string(&p)
        {
            let cfg = parse_yazi_toml_str(&raw);
            settings_map.insert("showHidden".into(), json!(cfg.show_hidden));
            settings_map.insert("foldersFirst".into(), json!(cfg.sort_dir_first));
            settings_map.insert("yaziSortBy".into(), json!(cfg.sort_by));
            settings_map.insert("yaziSortReverse".into(), json!(cfg.sort_reverse));
            settings_map.insert("yaziLinemode".into(), json!(cfg.linemode));
            yazi_mgr = Some(cfg);
            has_yazi_toml = true;
            break;
        }
    }

    // 4. Check keymap.toml
    for rel in ["yazi\\keymap.toml", "keymap.toml"] {
        if legacy_dir.join(rel).is_file() {
            has_keymap_toml = true;
            break;
        }
    }

    // 5. Parse searches.json
    let mut searches_out: Vec<Value> = Vec::new();
    let searches_path = legacy_dir.join("searches.json");
    if searches_path.is_file()
        && let Ok(raw) = fs::read_to_string(&searches_path)
        && let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&raw)
    {
        has_searches = true;
        searches_out = arr;
    }

    let source_str = legacy_dir.to_string_lossy().into_owned();
    settings_map.insert("legacyImported".into(), json!(true));
    settings_map.insert("legacySourceDir".into(), json!(source_str));

    let found = has_app_settings || has_session || has_yazi_toml || has_keymap_toml || has_searches;
    let summary = LegacyImportSummary {
        found,
        source_dir: Some(source_str),
        already_imported: false,
        has_app_settings,
        has_session,
        has_yazi_toml,
        has_keymap_toml,
        has_searches,
        imported_tabs,
        imported_places,
        imported_file_groups,
        imported_app_groups,
        imported_menu_items,
        imported_searches: searches_out.len(),
        language: language_out,
    };

    Ok(LegacyImportPayload {
        summary,
        settings: Value::Object(settings_map),
        session: Value::Object(session_map),
        yazi_mgr,
        searches: searches_out,
    })
}

fn is_legacy_already_imported() -> bool {
    load_json("settings.json")
        .and_then(|v| v.get("legacyImported").and_then(|b| b.as_bool()))
        .unwrap_or(false)
}

/// Perform a legacy config import (either automatic one-time or forced manual).
/// Merges parsed legacy values into `%APPDATA%\OwlCommander\` without touching
/// any file inside the legacy source directory.
pub fn import_legacy_config(custom_dir: Option<&Path>, force: bool) -> Result<LegacyImportPayload> {
    if !force && is_legacy_already_imported() {
        let existing_source = load_json("settings.json").and_then(|v| {
            v.get("legacySourceDir")
                .and_then(|s| s.as_str())
                .map(String::from)
        });
        return Ok(LegacyImportPayload {
            summary: LegacyImportSummary {
                found: existing_source.is_some(),
                source_dir: existing_source,
                already_imported: true,
                has_app_settings: false,
                has_session: false,
                has_yazi_toml: false,
                has_keymap_toml: false,
                has_searches: false,
                imported_tabs: 0,
                imported_places: 0,
                imported_file_groups: 0,
                imported_app_groups: 0,
                imported_menu_items: 0,
                imported_searches: 0,
                language: None,
            },
            settings: load_json("settings.json").unwrap_or(Value::Null),
            session: load_json("session.json").unwrap_or(Value::Null),
            yazi_mgr: Some(load_yazi_mgr_config()),
            searches: load_json("searches.json")
                .and_then(|v| v.as_array().cloned())
                .unwrap_or_default(),
        });
    }

    let target_dir = if let Some(d) = custom_dir {
        if d.is_dir() && dir_has_legacy_config(d) {
            Some(d.to_path_buf())
        } else {
            None
        }
    } else {
        discover_legacy_data_dirs().into_iter().next()
    };

    let Some(legacy_dir) = target_dir else {
        return Ok(LegacyImportPayload {
            summary: LegacyImportSummary {
                found: false,
                source_dir: None,
                already_imported: false,
                has_app_settings: false,
                has_session: false,
                has_yazi_toml: false,
                has_keymap_toml: false,
                has_searches: false,
                imported_tabs: 0,
                imported_places: 0,
                imported_file_groups: 0,
                imported_app_groups: 0,
                imported_menu_items: 0,
                imported_searches: 0,
                language: None,
            },
            settings: Value::Null,
            session: Value::Null,
            yazi_mgr: None,
            searches: Vec::new(),
        });
    };

    let payload = parse_legacy_config_dir(&legacy_dir)?;

    // Merge into existing settings.json so legacy values take effect and legacyImported=true is persisted
    let mut merged_settings = match load_json("settings.json") {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    if let Value::Object(imported_map) = &payload.settings {
        for (k, v) in imported_map {
            merged_settings.insert(k.clone(), v.clone());
        }
    }
    let _ = save_json("settings.json", &Value::Object(merged_settings));

    // Merge session.json if legacy session or sidebar trees were imported
    if let Value::Object(imported_sess) = &payload.session
        && !imported_sess.is_empty()
    {
        let mut merged_sess = match load_json("session.json") {
            Some(Value::Object(m)) if m.contains_key("workspaceTabs") => m,
            _ => Map::new(),
        };
        for (k, v) in imported_sess {
            merged_sess.insert(k.clone(), v.clone());
        }
        let _ = save_json("session.json", &Value::Object(merged_sess));
    }

    // Persist yazi mgr config if imported
    if let Some(cfg) = &payload.yazi_mgr {
        let _ = save_yazi_mgr_config(cfg);
    }

    // Copy legacy keymap.toml into %APPDATA%\OwlCommander\keymap.toml if destination absent or forced
    if payload.summary.has_keymap_toml {
        let dst = keymap_toml_path();
        if force || !dst.exists() {
            for rel in ["yazi\\keymap.toml", "keymap.toml"] {
                let src = legacy_dir.join(rel);
                if src.is_file()
                    && let Ok(content) = fs::read_to_string(&src)
                {
                    let _ = fs::write(&dst, content);
                    break;
                }
            }
        }
    }

    // Persist imported search history if present
    if !payload.searches.is_empty() {
        let _ = save_json("searches.json", &Value::Array(payload.searches.clone()));
    }

    Ok(payload)
}

/// Trigger one-time automatic legacy migration when `legacyImported` has not yet run.
pub fn auto_import_legacy_if_needed() {
    // A portable install that still has a pending per-user migration must
    // not seed Data\ from older sources first: the copy-first migration
    // never overwrites, so it would keep the stale import (ADR 0078).
    if crate::data_paths::layout_info().offer_migration {
        return;
    }
    if !is_legacy_already_imported() {
        let _ = import_legacy_config(None, false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_complete_legacy_gpui_config_bundle() {
        let root = std::env::temp_dir().join(format!("owl-legacy-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("yazi")).expect("mkdir yazi");

        let app_settings = r##"{
            "appearance": "light",
            "follow_system": false,
            "theme_family": "nord",
            "theme_overrides": {
                "nord:light": {
                    "--accent": "#0284c7",
                    "--border-strong": "#94a3b8"
                }
            },
            "language": "zh-CN",
            "ui_font_size": 15.0,
            "font_cjk": "微软雅黑",
            "font_western": "Consolas",
            "font_custom": "Geist Mono",
            "font_western_follow_cjk": true,
            "list_density": "compact",
            "list_columns": 15,
            "pane_click": "open",
            "cross_pane_drag": "move",
            "middle_click_folder": "other_pane",
            "delete_ask_first": true,
            "confirm_close_busy": false,
            "toast_on_done": true,
            "restore_session": true,
            "run_as_administrator": true,
            "use_system_menu": false,
            "active_menu_scheme": "custom-default",
            "menu_schemes": [
                {
                    "id": "custom-default",
                    "name": "Custom",
                    "is_system": false,
                    "items": [
                        { "id": "open", "label": "Open", "kind": "open", "visible": true, "group": "open", "scope": "file_and_folder" },
                        { "id": "open-powershell", "label": "Open in PowerShell", "kind": { "shell_verb": { "name": "openpowershellhere" } }, "visible": false, "group": "nav", "scope": "universal" },
                        { "id": "sep-100", "label": "", "kind": "separator", "visible": true, "group": "", "scope": "universal" },
                        { "id": "copy", "label": "Copy", "kind": "copy", "visible": true, "group": "clipboard", "scope": "file_and_folder" }
                    ]
                }
            ],
            "keys_profile": "windows_yazi",
            "icon_config": { "stroke": 2.25, "cap": "square", "folder": "duotone", "file_badge": "dot" },
            "owl_companion": true,
            "owl_fly_to_target": true,
            "owl_relay": true,
            "owl_countdown": true,
            "places_tree": [
                { "type": "shortcut", "id": "p1", "name": "Desktop", "path": "C:\\Users\\demo\\Desktop", "is_dir": true, "color": null },
                {
                    "type": "group",
                    "id": "g1",
                    "name": "Projects Group",
                    "color": "#4fab78",
                    "children": [
                        { "type": "shortcut", "id": "p2", "name": "AGENTS", "path": "D:\\Work\\AGENTS.md", "is_dir": false, "color": null }
                    ]
                }
            ],
            "files_tree": [],
            "apps_tree": [
                { "type": "shortcut", "id": "a1", "name": "WizTree64", "path": "D:\\Programs\\WizTree64.exe", "is_dir": false, "color": null },
                {
                    "type": "group",
                    "id": "ag1",
                    "name": "Dev Tools",
                    "color": "#c23a74",
                    "children": [
                        { "type": "shortcut", "id": "a2", "name": "Code", "path": "C:\\VSCode\\Code.exe", "is_dir": false, "color": null }
                    ]
                }
            ]
        }"##;
        fs::write(root.join("app-settings.json"), app_settings).unwrap();

        let session = json!({
            "active_tab": 1,
            "next_tab_id": 5,
            "tabs": [
                {
                    "id": 1,
                    "title": "Code",
                    "pinned": true,
                    "color": "#c23a74",
                    "left_path": "D:\\Work\\",
                    "right_path": "E:\\",
                    "panes": [
                        { "id": "mid-left", "path": "D:\\Work\\" },
                        { "id": "mid-right", "path": "E:\\" }
                    ],
                    "layout": {
                        "type": "split",
                        "dir": "h",
                        "ratio": 0.6,
                        "first": { "type": "leaf", "id": "mid-left" },
                        "second": { "type": "leaf", "id": "mid-right" }
                    },
                    "active_pane": "mid-right"
                },
                {
                    "id": 4,
                    "title": "Music",
                    "pinned": false,
                    "left_path": "E:\\Music\\",
                    "right_path": "E:\\Audio\\"
                }
            ]
        });
        fs::write(
            root.join("session.json"),
            serde_json::to_string_pretty(&session).unwrap(),
        )
        .unwrap();

        fs::write(
            root.join("yazi").join("yazi.toml"),
            "[mgr]\nshow_hidden = true\nsort_by = \"alphabetical\"\nsort_reverse = true\nsort_dir_first = false\nlinemode = \"mtime\"\n",
        )
        .unwrap();

        fs::write(
            root.join("searches.json"),
            r#"[{"q":"dumping ground","mode":0,"scope":"E:\\","ts":1794909343}]"#,
        )
        .unwrap();

        let bundle = parse_legacy_config_dir(&root).expect("parse legacy config");
        assert!(bundle.summary.found);
        assert!(bundle.summary.has_app_settings);
        assert!(bundle.summary.has_session);
        assert!(bundle.summary.has_yazi_toml);
        assert!(bundle.summary.has_searches);

        // Verify settings fields
        assert_eq!(bundle.settings["language"], "zh-CN");
        assert_eq!(bundle.settings["colorMode"], "light");
        assert_eq!(bundle.settings["themeFamilyId"], "nord");
        assert_eq!(bundle.settings["cjkFont"], "Microsoft YaHei UI");
        assert_eq!(bundle.settings["monoFont"], "HelixMono");
        assert_eq!(bundle.settings["latinFollowCjk"], true);
        assert_eq!(bundle.settings["density"], "compact");
        assert_eq!(bundle.settings["listColumns"], 15);
        assert_eq!(bundle.settings["paneClickMode"], "open");
        assert_eq!(bundle.settings["crossPaneDragMode"], "move");
        assert_eq!(bundle.settings["middleClickFolder"], "other_pane");
        assert_eq!(bundle.settings["deleteAskFirst"], true);
        assert_eq!(bundle.settings["restoreSession"], true);
        assert_eq!(bundle.settings["launchPrivileges"], "administrator");
        assert_eq!(bundle.settings["keymapProfile"], "yazi");
        assert_eq!(bundle.settings["iconStroke"], "bold");
        assert_eq!(bundle.settings["iconCap"], "square");
        assert_eq!(bundle.settings["folderIconStyle"], "duotone");
        assert_eq!(bundle.settings["fileBadgeStyle"], "dot");
        assert_eq!(bundle.settings["showOwlCompanion"], true);
        assert_eq!(bundle.settings["owlFlyToTarget"], true);
        assert_eq!(bundle.settings["owlBubbleNotifications"], true);
        assert_eq!(bundle.settings["owlBubbleCountdown"], true);
        assert_eq!(bundle.settings["legacyImported"], true);
        assert_eq!(
            bundle.settings["themeOverrides"]["nord:light"]["borderStrong"],
            "#94a3b8"
        );

        // Verify menu items conversion
        let menu = bundle.settings["contextMenuItems"].as_array().unwrap();
        assert_eq!(menu.len(), 4);
        assert_eq!(menu[0]["id"], "open");
        assert_eq!(menu[0]["enabled"], true);
        assert_eq!(menu[1]["id"], "open-powershell");
        assert_eq!(menu[1]["enabled"], false);
        assert_eq!(menu[2]["kind"], "separator");
        assert_eq!(menu[3]["id"], "copy");

        // Verify yazi.toml overlay
        let ym = bundle.yazi_mgr.expect("yazi mgr");
        assert!(ym.show_hidden);
        assert_eq!(ym.sort_by, "alphabetical");
        assert!(ym.sort_reverse);
        assert!(!ym.sort_dir_first);
        assert_eq!(ym.linemode, "mtime");

        // Verify sidebar trees
        assert_eq!(bundle.session["pinnedPlaces"].as_array().unwrap().len(), 1);
        assert_eq!(
            bundle.session["pinnedFileGroups"].as_array().unwrap()[0]["label"],
            "Projects Group"
        );
        assert_eq!(
            bundle.session["pinnedFileGroups"].as_array().unwrap()[0]["color"],
            "#4fab78"
        );
        let apps = bundle.session["appGroups"].as_array().unwrap();
        assert_eq!(apps.len(), 2);
        assert_eq!(apps[0]["label"], "Quick Launch");
        assert_eq!(apps[0]["items"][0]["label"], "WizTree64");
        assert_eq!(apps[1]["label"], "Dev Tools");
        assert_eq!(apps[1]["color"], "#c23a74");

        // Verify session tabs/panes/pinned/active_tab
        let tabs = bundle.session["workspaceTabs"].as_array().unwrap();
        assert_eq!(tabs.len(), 2);
        assert_eq!(tabs[0]["title"], "Code");
        assert_eq!(tabs[0]["pinned"], true);
        assert_eq!(tabs[0]["accent"], "#c23a74");
        assert_eq!(tabs[0]["layout"]["kind"], "split");
        assert_eq!(bundle.session["activeWorkspaceTabId"], "legacy-tab-4");

        // Verify searches.json
        assert_eq!(bundle.searches.len(), 1);
        assert_eq!(bundle.searches[0]["q"], "dumping ground");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn atomic_save_json_survives_8_thread_concurrency_and_recovers_from_bak() {
        let dir = std::env::temp_dir().join(format!(
            "owl-atomic-storage-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("settings.json");

        // 8 concurrent writers x 25 saves (= 200 writes) + continuous readers.
        std::thread::scope(|s| {
            for t in 0..8usize {
                let p = target.clone();
                s.spawn(move || {
                    for iter in 0..25usize {
                        let val = json!({
                            "writer": t,
                            "iter": iter,
                            "payload": "x".repeat(512),
                        });
                        save_json_at(&p, &val).expect("atomic save must succeed");
                        let loaded = load_json_at(&p).expect("concurrent load must parse");
                        assert!(loaded.get("writer").is_some());
                        assert!(loaded.get("payload").is_some());
                    }
                });
            }
        });

        // No stray `.tmp` files left behind.
        let tmp_files: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(tmp_files.is_empty(), "leaked tmp files: {tmp_files:?}");
        assert!(backup_path_for(&target).is_file(), "missing .bak backup");

        // Corrupt primary file and verify transparent fallback to `.bak`.
        fs::write(&target, b"{truncated-corrupt-json").unwrap();
        let recovered = load_json_at(&target).expect("must recover from .bak");
        assert!(recovered.get("writer").is_some());

        let _ = fs::remove_dir_all(&dir);
    }
}
