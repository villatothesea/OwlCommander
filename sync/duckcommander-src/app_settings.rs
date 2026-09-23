//! App-level settings persisted to `%APPDATA%/DuckCommander/app-settings.json`.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PaneClickMode {
    /// Single-click selects (default).
    Select,
    /// Single-click opens / navigates.
    Open,
}

impl Default for PaneClickMode {
    fn default() -> Self {
        Self::Select
    }
}



/// Workspace tab chrome style (default Segmented). Applied by titlebar TabBar;
/// no live chrome chooser row (removed — was expensive: 5 TabBars).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceTabStyle {
    Tab,
    Outline,
    Pill,
    #[default]
    Segmented,
    Underline,
}

impl WorkspaceTabStyle {
    pub const ALL: [WorkspaceTabStyle; 5] = [
        WorkspaceTabStyle::Tab,
        WorkspaceTabStyle::Outline,
        WorkspaceTabStyle::Pill,
        WorkspaceTabStyle::Segmented,
        WorkspaceTabStyle::Underline,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Tab => "Tab",
            Self::Outline => "Outline",
            Self::Pill => "Pill",
            Self::Segmented => "Segmented",
            Self::Underline => "Underline",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrossPaneDragMode {
    /// Drop onto other pane background copies (default).
    Copy,
    /// Drop onto other pane background moves.
    Move,
}

impl Default for CrossPaneDragMode {
    fn default() -> Self {
        Self::Copy
    }
}


#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MenuItemKind {
    Open,
    Rename,
    Copy,
    Cut,
    Paste,
    Delete,
    Separator,
    ShellVerb { name: String },
    GroupHeader,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MenuItem {
    pub id: String,
    pub label: String,
    pub kind: MenuItemKind,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub group: String,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MenuScheme {
    pub id: String,
    pub name: String,
    /// Built-in system shell menu (not editable item list).
    #[serde(default)]
    pub is_system: bool,
    #[serde(default)]
    pub items: Vec<MenuItem>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThemeColors {
    /// 顶栏
    pub titlebar: String,
    /// 工具栏
    pub toolbar: String,
    /// 分割线
    pub divider: String,
    /// 背景
    pub background: String,
    /// 文字
    pub foreground: String,
    /// 强调色
    pub accent: String,
    /// 选中高亮
    pub selection: String,
    /// 边框
    pub border: String,
}

impl ThemeColors {
    pub fn default_dark() -> Self {
        // Product default chrome = Kami dark (Kami 紙 / Ink Blue).
        Self::kami_dark()
    }

    pub fn default_light() -> Self {
        Self {
            titlebar: "#ffffff".into(),
            toolbar: "#f3f3f3".into(),
            divider: "#d0d0d0".into(),
            background: "#ffffff".into(),
            foreground: "#1a1a1a".into(),
            accent: "#0284c7".into(),
            selection: "#e8e8e8".into(),
            border: "#d0d0d0".into(),
        }
    }

    pub fn kami_dark() -> Self {
        // Kami 紙 dark: Ink Blue #1B365D as main surface (kami.tw93.fun).
        Self {
            titlebar: "#142847".into(),
            toolbar: "#234775".into(),
            divider: "#2D5A8A".into(),
            background: "#1B365D".into(),
            foreground: "#FAF9F5".into(),
            accent: "#E8E6DC".into(),
            selection: "#2D5A8A".into(),
            border: "#2D5A8A".into(),
        }
    }

    pub fn kami_light() -> Self {
        // Kami 紙 light: Ivory #FAF9F5 main + Parchment chrome + Ink Blue accent.
        Self {
            titlebar: "#F5F4ED".into(),
            toolbar: "#E8E6DC".into(),
            divider: "#D4D2C8".into(),
            background: "#FAF9F5".into(),
            foreground: "#141413".into(),
            accent: "#1B365D".into(),
            selection: "#E4ECF5".into(),
            border: "#E8E6DC".into(),
        }
    }

    pub fn role_hex(&self, role: ColorRole) -> &str {
        match role {
            ColorRole::Titlebar => &self.titlebar,
            ColorRole::Toolbar => &self.toolbar,
            ColorRole::Divider => &self.divider,
            ColorRole::Background => &self.background,
            ColorRole::Foreground => &self.foreground,
            ColorRole::Accent => &self.accent,
            ColorRole::Selection => &self.selection,
            ColorRole::Border => &self.border,
        }
    }

    pub fn set_role(&mut self, role: ColorRole, hex: impl Into<String>) {
        let h = hex.into();
        match role {
            ColorRole::Titlebar => self.titlebar = h,
            ColorRole::Toolbar => self.toolbar = h,
            ColorRole::Divider => self.divider = h,
            ColorRole::Background => self.background = h,
            ColorRole::Foreground => self.foreground = h,
            ColorRole::Accent => self.accent = h,
            ColorRole::Selection => self.selection = h,
            ColorRole::Border => self.border = h,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ColorRole {
    Titlebar,
    Toolbar,
    Divider,
    Background,
    Foreground,
    Accent,
    Selection,
    Border,
}

impl ColorRole {
    pub const ALL: [ColorRole; 8] = [
        Self::Titlebar,
        Self::Toolbar,
        Self::Divider,
        Self::Background,
        Self::Foreground,
        Self::Accent,
        Self::Selection,
        Self::Border,
    ];

    pub fn label_zh(self) -> &'static str {
        match self {
            Self::Titlebar => "顶栏",
            Self::Toolbar => "工具栏",
            Self::Divider => "分割线",
            Self::Background => "背景",
            Self::Foreground => "文字",
            Self::Accent => "强调色",
            Self::Selection => "选中高亮",
            Self::Border => "边框",
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Titlebar => "titlebar",
            Self::Toolbar => "toolbar",
            Self::Divider => "divider",
            Self::Background => "background",
            Self::Foreground => "foreground",
            Self::Accent => "accent",
            Self::Selection => "selection",
            Self::Border => "border",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NamedTheme {
    pub name: String,
    /// "dark" | "light"
    pub mode: String,
    pub colors: ThemeColors,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AppSettings {
    /// "dark" | "light"
    #[serde(default = "default_dark_mode")]
    pub appearance: String,
    #[serde(default = "ThemeColors::default_dark")]
    pub colors: ThemeColors,
    #[serde(default)]
    pub themes: Vec<NamedTheme>,
    #[serde(default)]
    pub active_theme: Option<String>,
    #[serde(default)]
    pub pane_click: PaneClickMode,
    #[serde(default)]
    pub cross_pane_drag: CrossPaneDragMode,
    #[serde(default)]
    pub workspace_tab_style: WorkspaceTabStyle,
    #[serde(default)]
    pub menu_schemes: Vec<MenuScheme>,
    /// Id of active menu scheme (`system` or custom id).
    #[serde(default = "default_system_menu")]
    pub active_menu_scheme: String,
    /// Optional float geometry persistence.
    #[serde(default)]
    pub settings_float: Option<FloatGeom>,
    #[serde(default)]
    pub remote_float: Option<FloatGeom>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FloatGeom {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

fn default_dark_mode() -> String {
    "dark".into()
}

fn default_system_menu() -> String {
    "system".into()
}

impl Default for AppSettings {
    fn default() -> Self {
        // Keep a consistent pair: never ship light appearance with dark chrome
        // (that yields a black titlebar on a white body). Default stays dark+dark;
        // light first-run is handled in load()/StoryWorkspace when GPUI is light.
        Self {
            appearance: "dark".into(),
            colors: ThemeColors::default_dark(),
            themes: default_builtin_themes(),
            active_theme: Some("Kami".into()),
            pane_click: PaneClickMode::Select,
            cross_pane_drag: CrossPaneDragMode::Copy,
            workspace_tab_style: WorkspaceTabStyle::Segmented,
            menu_schemes: default_menu_schemes(),
            active_menu_scheme: "system".into(),
            settings_float: None,
            remote_float: None,
        }
    }
}

impl AppSettings {
    /// Ensure chrome colors match appearance / active builtin theme.
    pub fn reconcile_chrome_with_appearance(&mut self) {
        let active = self.active_theme.as_deref();
        // Never force Default Light over Kami Light (or other named light themes).
        if active == Some("Kami Light") {
            let dark = ThemeColors::default_dark();
            let title_is_dark = self.colors.titlebar.eq_ignore_ascii_case(&dark.titlebar);
            if title_is_dark {
                self.colors = ThemeColors::kami_light();
                self.appearance = "light".into();
            }
            return;
        }
        if active == Some("Kami") {
            let light = ThemeColors::default_light();
            let title_is_light = self.colors.titlebar.eq_ignore_ascii_case(&light.titlebar)
                || self.colors.titlebar.eq_ignore_ascii_case(&ThemeColors::kami_light().titlebar);
            if title_is_light {
                self.colors = ThemeColors::kami_dark();
                self.appearance = "dark".into();
            }
            return;
        }
        if active == Some("Default Light") || (self.appearance == "light" && active.is_none()) {
            let dark = ThemeColors::default_dark();
            let title_is_dark = self.colors.titlebar.eq_ignore_ascii_case(&dark.titlebar);
            // Force light chrome for Default Light, or when light appearance still has dark defaults.
            if active == Some("Default Light") || title_is_dark {
                self.colors = ThemeColors::default_light();
                self.appearance = "light".into();
                if active != Some("Default Light")
                    && (active.is_none() || active == Some("Default Dark"))
                {
                    self.active_theme = Some("Default Light".into());
                }
            }
        } else if active == Some("Default Dark") {
            let light = ThemeColors::default_light();
            let title_is_light = self.colors.titlebar.eq_ignore_ascii_case(&light.titlebar);
            if title_is_light {
                self.colors = ThemeColors::default_dark();
                self.appearance = "dark".into();
            }
        }
    }

    /// Refresh built-in theme color tables from code so saved near-duplicates get fixed.
    /// Returns true if any theme entry changed.
    pub fn refresh_builtin_theme_colors(&mut self) -> bool {
        let mut changed = false;
        for t in self.themes.iter_mut() {
            let fresh = match t.name.as_str() {
                "Kami" => Some(ThemeColors::kami_dark()),
                "Kami Light" => Some(ThemeColors::kami_light()),
                "Default Light" => Some(ThemeColors::default_light()),
                "Default Dark" => Some(ThemeColors {
                    titlebar: "#1e1e1e".into(),
                    toolbar: "#252526".into(),
                    divider: "#3c3c3c".into(),
                    background: "#1e1e1e".into(),
                    foreground: "#e0e0e0".into(),
                    accent: "#38bdf8".into(),
                    selection: "#454545".into(),
                    border: "#3c3c3c".into(),
                }),
                _ => None,
            };
            if let Some(fresh) = fresh {
                if t.colors != fresh {
                    t.colors = fresh;
                    changed = true;
                }
                let want_mode = if t.name.contains("Light") { "light" } else { "dark" };
                if t.mode != want_mode {
                    t.mode = want_mode.into();
                    changed = true;
                }
            }
        }
        // If active is a refreshed builtin, mirror into live chrome.
        if let Some(name) = self.active_theme.clone() {
            if let Some(t) = self.themes.iter().find(|th| th.name == name) {
                if self.colors != t.colors {
                    self.colors = t.colors.clone();
                    self.appearance = t.mode.clone();
                    changed = true;
                }
            }
        }
        changed
    }
}

pub fn default_builtin_themes() -> Vec<NamedTheme> {
    vec![
        NamedTheme {
            name: "Kami".into(),
            mode: "dark".into(),
            colors: ThemeColors::kami_dark(),
        },
        NamedTheme {
            name: "Kami Light".into(),
            mode: "light".into(),
            colors: ThemeColors::kami_light(),
        },
        NamedTheme {
            name: "Default Dark".into(),
            mode: "dark".into(),
            colors: ThemeColors {
                titlebar: "#1e1e1e".into(),
                toolbar: "#252526".into(),
                divider: "#3c3c3c".into(),
                background: "#1e1e1e".into(),
                foreground: "#e0e0e0".into(),
                accent: "#38bdf8".into(),
                selection: "#454545".into(),
                border: "#3c3c3c".into(),
            },
        },
        NamedTheme {
            name: "Default Light".into(),
            mode: "light".into(),
            colors: ThemeColors::default_light(),
        },
    ]
}

pub fn default_menu_schemes() -> Vec<MenuScheme> {
    vec![
        MenuScheme {
            id: "system".into(),
            name: "系统菜单".into(),
            is_system: true,
            items: system_menu_verbs(),
        },
        MenuScheme {
            id: "custom-default".into(),
            name: "自定义（基础）".into(),
            is_system: false,
            items: common_menu_verbs(),
        },
    ]
}

pub fn common_menu_verbs() -> Vec<MenuItem> {
    vec![
        MenuItem {
            id: "open".into(),
            label: "打开".into(),
            kind: MenuItemKind::Open,
            visible: true,
            group: "file".into(),
        },
        MenuItem {
            id: "rename".into(),
            label: "重命名".into(),
            kind: MenuItemKind::Rename,
            visible: true,
            group: "file".into(),
        },
        MenuItem {
            id: "sep1".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
        },
        MenuItem {
            id: "copy".into(),
            label: "复制".into(),
            kind: MenuItemKind::Copy,
            visible: true,
            group: "edit".into(),
        },
        MenuItem {
            id: "cut".into(),
            label: "剪切".into(),
            kind: MenuItemKind::Cut,
            visible: true,
            group: "edit".into(),
        },
        MenuItem {
            id: "paste".into(),
            label: "粘贴".into(),
            kind: MenuItemKind::Paste,
            visible: true,
            group: "edit".into(),
        },
        MenuItem {
            id: "sep2".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
        },
        MenuItem {
            id: "delete".into(),
            label: "删除".into(),
            kind: MenuItemKind::Delete,
            visible: true,
            group: "file".into(),
        },
    ]
}

/// Explorer-like verb list for the built-in system scheme (editable in settings UI).
/// Runtime may still invoke the native shell menu when `is_system`.
pub fn system_menu_verbs() -> Vec<MenuItem> {
    vec![
        MenuItem {
            id: "sys-open".into(),
            label: "打开".into(),
            kind: MenuItemKind::Open,
            visible: true,
            group: "file".into(),
        },
        MenuItem {
            id: "sys-open-with".into(),
            label: "打开方式".into(),
            kind: MenuItemKind::ShellVerb { name: "openas".into() },
            visible: true,
            group: "file".into(),
        },
        MenuItem {
            id: "sys-sep1".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
        },
        MenuItem {
            id: "sys-cut".into(),
            label: "剪切".into(),
            kind: MenuItemKind::Cut,
            visible: true,
            group: "edit".into(),
        },
        MenuItem {
            id: "sys-copy".into(),
            label: "复制".into(),
            kind: MenuItemKind::Copy,
            visible: true,
            group: "edit".into(),
        },
        MenuItem {
            id: "sys-paste".into(),
            label: "粘贴".into(),
            kind: MenuItemKind::Paste,
            visible: true,
            group: "edit".into(),
        },
        MenuItem {
            id: "sys-sep2".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
        },
        MenuItem {
            id: "sys-delete".into(),
            label: "删除".into(),
            kind: MenuItemKind::Delete,
            visible: true,
            group: "file".into(),
        },
        MenuItem {
            id: "sys-rename".into(),
            label: "重命名".into(),
            kind: MenuItemKind::Rename,
            visible: true,
            group: "file".into(),
        },
        MenuItem {
            id: "sys-sep3".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
        },
        MenuItem {
            id: "sys-new-folder".into(),
            label: "新建文件夹".into(),
            kind: MenuItemKind::ShellVerb { name: "NewFolder".into() },
            visible: true,
            group: "new".into(),
        },
        MenuItem {
            id: "sys-sep4".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
        },
        MenuItem {
            id: "sys-properties".into(),
            label: "属性".into(),
            kind: MenuItemKind::ShellVerb { name: "properties".into() },
            visible: true,
            group: "file".into(),
        },
        MenuItem {
            id: "sys-refresh".into(),
            label: "刷新".into(),
            kind: MenuItemKind::ShellVerb { name: "refresh".into() },
            visible: true,
            group: "view".into(),
        },
    ]
}

pub fn settings_path() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("DuckCommander").join("app-settings.json");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home)
            .join(".config")
            .join("DuckCommander")
            .join("app-settings.json");
    }
    PathBuf::from("DuckCommander-app-settings.json")
}


/// Rewrite legacy VS Code–style blue selection (#cce8ff / #264f78) to pane greys
/// so %APPDATA% config cannot re-inject blue into mid panes. Returns true if changed.
pub fn migrate_legacy_selection_blue(settings: &mut AppSettings) -> bool {
    fn is_legacy_blue(hex: &str) -> bool {
        let s = hex.trim().trim_start_matches('#').to_ascii_lowercase();
        s == "cce8ff" || s == "264f78"
    }
    let light = settings.appearance == "light"
        || settings.active_theme.as_deref() == Some("Default Light");
    let target = if light { "#e8e8e8" } else { "#454545" };
    let mut changed = false;
    if is_legacy_blue(&settings.colors.selection) {
        settings.colors.selection = target.into();
        changed = true;
    }
    for t in settings.themes.iter_mut() {
        if is_legacy_blue(&t.colors.selection) {
            let t_light = t.mode == "light" || t.name == "Default Light";
            t.colors.selection = if t_light { "#e8e8e8" } else { "#454545" }.into();
            changed = true;
        }
    }
    changed
}

pub fn load() -> AppSettings {
    let path = settings_path();
    let Ok(text) = std::fs::read_to_string(&path) else {
        return AppSettings::default();
    };
    match serde_json::from_str::<AppSettings>(&text) {
        Ok(mut s) => {
            if s.themes.is_empty() {
                s.themes = default_builtin_themes();
            }
            // Ensure Kami pair exists; migrate legacy Night Owl theme names.
            for th in s.themes.iter_mut() {
                if th.name == "Night Owl" {
                    th.name = "Kami".into();
                    th.mode = "dark".into();
                    th.colors = ThemeColors::kami_dark();
                } else if th.name == "Night Owl Light" {
                    th.name = "Kami Light".into();
                    th.mode = "light".into();
                    th.colors = ThemeColors::kami_light();
                }
            }
            if s.active_theme.as_deref() == Some("Night Owl") {
                s.active_theme = Some("Kami".into());
            } else if s.active_theme.as_deref() == Some("Night Owl Light") {
                s.active_theme = Some("Kami Light".into());
            }
            if !s.themes.iter().any(|th| th.name == "Kami") {
                let mut head = default_builtin_themes();
                head.retain(|th| th.name == "Kami" || th.name == "Kami Light");
                head.extend(s.themes.drain(..));
                s.themes = head;
            }
            // Drop leftover Night Owl entries if any survived rename edge cases.
            s.themes.retain(|th| th.name != "Night Owl" && th.name != "Night Owl Light");
            if s.menu_schemes.is_empty() {
                s.menu_schemes = default_menu_schemes();
            }
            if !s.menu_schemes.iter().any(|m| m.is_system) {
                s.menu_schemes.insert(
                    0,
                    MenuScheme {
                        id: "system".into(),
                        name: "系统菜单".into(),
                        is_system: true,
                        items: system_menu_verbs(),
                    },
                );
            }
            // Migrate empty system scheme item lists so settings UI can edit them.
            for m in s.menu_schemes.iter_mut() {
                if m.is_system && m.items.is_empty() {
                    m.items = system_menu_verbs();
                }
            }
            // Light appearance / Default Light must not keep Default Dark chrome.
            s.reconcile_chrome_with_appearance();
            let mut need_save = false;
            if s.refresh_builtin_theme_colors() {
                need_save = true;
            }
            if migrate_legacy_selection_blue(&mut s) {
                need_save = true;
            }
            if need_save {
                let _ = save(&s);
            }
            s
        }
        Err(_) => AppSettings::default(),
    }
}

pub fn save(settings: &AppSettings) -> Result<(), String> {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

/// Parse `#rgb` / `#rrggbb` / `#rrggbbaa` into 0xRRGGBB (alpha ignored).
pub fn parse_hex_u32(hex: &str) -> Option<u32> {
    let s = hex.trim().trim_start_matches('#');
    match s.len() {
        3 => {
            let r = u32::from_str_radix(&s[0..1], 16).ok()?;
            let g = u32::from_str_radix(&s[1..2], 16).ok()?;
            let b = u32::from_str_radix(&s[2..3], 16).ok()?;
            Some((r << 20) | (r << 16) | (g << 12) | (g << 8) | (b << 4) | b)
        }
        6 => u32::from_str_radix(s, 16).ok(),
        8 => u32::from_str_radix(&s[0..6], 16).ok(),
        _ => None,
    }
}

pub fn format_hex_u32(v: u32) -> String {
    format!("#{v:06x}")
}

impl AppSettings {
    /// Native shell menu whenever the active scheme is the system scheme.
    /// Hidden verb toggles must not suppress Explorer IContextMenu on pane right-click.
    pub fn is_system_menu(&self) -> bool {
        self.menu_schemes
            .iter()
            .find(|s| s.id == self.active_menu_scheme)
            .map(|s| s.is_system)
            .unwrap_or(true)
    }

    /// Visible items for the active scheme (system or custom).
    pub fn visible_custom_items(&self) -> Vec<MenuItem> {
        self.menu_schemes
            .iter()
            .find(|s| s.id == self.active_menu_scheme)
            .map(|s| s.items.iter().filter(|i| i.visible).cloned().collect())
            .unwrap_or_default()
    }

    pub fn apply_named_theme(&mut self, name: &str) -> bool {
        let Some(t) = self.themes.iter().find(|t| t.name == name).cloned() else {
            return false;
        };
        self.colors = t.colors;
        self.appearance = t.mode;
        self.active_theme = Some(t.name);
        true
    }

    pub fn add_theme_from_current(&mut self, name: String) {
        let name = name.trim().to_string();
        if name.is_empty() {
            return;
        }
        if let Some(existing) = self.themes.iter_mut().find(|t| t.name == name) {
            existing.mode = self.appearance.clone();
            existing.colors = self.colors.clone();
        } else {
            self.themes.push(NamedTheme {
                name: name.clone(),
                mode: self.appearance.clone(),
                colors: self.colors.clone(),
            });
        }
        self.active_theme = Some(name);
    }
}

/// Safer active menu lookup.
pub fn active_menu_scheme(settings: &AppSettings) -> MenuScheme {
    settings
        .menu_schemes
        .iter()
        .find(|s| s.id == settings.active_menu_scheme)
        .cloned()
        .unwrap_or_else(|| MenuScheme {
            id: "system".into(),
            name: "系统菜单".into(),
            is_system: true,
            items: system_menu_verbs(),
        })
}
