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


#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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


/// Where a native menu verb is meant to appear.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MenuScope {
    /// 文件右键
    File,
    /// 文件夹右键
    Folder,
    /// 文件或文件夹右键
    FileAndFolder,
    /// 空白区域右键
    Blank,
    /// 多处可用（工具栏/布局等）
    #[default]
    Universal,
}

impl MenuScope {
    pub fn label_zh(self) -> &'static str {
        match self {
            Self::File => "文件",
            Self::Folder => "文件夹",
            Self::FileAndFolder => "文件/文件夹",
            Self::Blank => "空白",
            Self::Universal => "通用",
        }
    }

    /// Settings 「适用」 column text, e.g. `适用：空白`.
    pub fn settings_prefix(self) -> String {
        format!("适用：{}", self.label_zh())
    }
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
    /// Short Chinese description for settings table 「说明」 column.
    #[serde(default)]
    pub description: String,
    /// Which surface this verb applies to (folder / file / blank / universal).
    #[serde(default)]
    pub scope: MenuScope,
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


#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShortcutKind {
    Place,
    App,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SidebarNode {
    Group {
        id: String,
        name: String,
        #[serde(default = "default_true")]
        expanded: bool,
        #[serde(default)]
        children: Vec<SidebarNode>,
    },
    Shortcut {
        id: String,
        name: String,
        path: String,
        #[serde(default)]
        is_dir: bool,
    },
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
            selection: "#E8E6DC".into(),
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
    #[serde(default = "default_custom_menu")]
    pub active_menu_scheme: String,
    /// When true, every right-click uses Windows IContextMenu only (no GPUI native menu).
    /// Default OFF per product decision (HTML checklist historically said true — overridden).
    #[serde(default)]
    pub use_system_menu: bool,
    /// Optional float geometry persistence.
    #[serde(default)]
    pub settings_float: Option<FloatGeom>,
    #[serde(default)]
    pub remote_float: Option<FloatGeom>,
    /// Left-dock 「位置」 tree (groups + shortcuts).
    #[serde(default)]
    pub places_tree: Vec<SidebarNode>,
    /// Left-dock 「应用」 tree (groups + shortcuts).
    #[serde(default)]
    pub apps_tree: Vec<SidebarNode>,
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

fn default_custom_menu() -> String {
    "custom-default".into()
}

fn default_false() -> bool {
    false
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
            active_menu_scheme: "custom-default".into(),
            use_system_menu: false,
            settings_float: None,
            remote_float: None,
            places_tree: default_places_tree(),
            apps_tree: Vec::new(),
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
    // Catalog for settings 「菜单」 + GPUI native menu (see duckcommander-context-menus.html §2.1–2.6 + §3).
    // Catalog verbs only; explicit Separator rows live in scheme.items (settings UI).
    vec![
        // —— Default ON (wired) ——
        mi("open", "打开", "用默认关联打开选中项", "open", MenuItemKind::Open, true, MenuScope::FileAndFolder),
        mi(
            "open-with",
            "打开方式",
            "选择其它应用打开",
            "open",
            MenuItemKind::ShellVerb {
                name: "openas".into(),
            }, true, MenuScope::FileAndFolder),
        mi("cut", "剪切", "剪切到剪贴板", "clipboard", MenuItemKind::Cut, true, MenuScope::FileAndFolder),
        mi("copy", "复制", "复制到剪贴板", "clipboard", MenuItemKind::Copy, true, MenuScope::FileAndFolder),
        mi("paste", "粘贴", "粘贴剪贴板中的文件", "clipboard", MenuItemKind::Paste, true, MenuScope::Blank),
        mi("delete", "删除", "删除到回收站", "modify", MenuItemKind::Delete, true, MenuScope::FileAndFolder),
        mi("rename", "重命名", "就地重命名", "modify", MenuItemKind::Rename, true, MenuScope::FileAndFolder),
        mi(
            "new-folder",
            "新建文件夹",
            "在当前目录新建文件夹",
            "new",
            MenuItemKind::ShellVerb {
                name: "NewFolder".into(),
            }, true, MenuScope::Blank),
        mi(
            "refresh",
            "刷新",
            "重新扫描当前目录",
            "view",
            MenuItemKind::ShellVerb {
                name: "refresh".into(),
            }, true, MenuScope::Blank),
        mi(
            "properties",
            "属性",
            "打开系统属性对话框",
            "props",
            MenuItemKind::ShellVerb {
                name: "properties".into(),
            }, true, MenuScope::Universal),
        mi(
            "open-system-menu",
            "打开系统菜单…",
            "弹出完整 Windows 右键菜单",
            "escape",
            MenuItemKind::ShellVerb {
                name: "contextmenu".into(),
            }, true, MenuScope::Blank),
        // —— Default OFF (ShellVerb; unknown verbs fall through to shell context menu) ——
        mi(
            "edit",
            "编辑",
            "用关联应用编辑（部分类型）",
            "open",
            MenuItemKind::ShellVerb {
                name: "edit".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "preview",
            "预览",
            "快速预览选中项",
            "open",
            MenuItemKind::ShellVerb {
                name: "preview".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "open-new-window",
            "在新窗口中打开",
            "在新的资源管理器窗口打开",
            "open",
            MenuItemKind::ShellVerb {
                name: "opennewwindow".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "run-as-admin",
            "以管理员身份运行",
            "可执行文件提权运行",
            "open",
            MenuItemKind::ShellVerb {
                name: "runas".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "open-new-tab",
            "在新标签中打开",
            "在应用内新标签打开文件夹",
            "nav",
            MenuItemKind::ShellVerb {
                name: "opentab".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "open-in-terminal",
            "在终端中打开",
            "在 Windows Terminal 打开所在目录",
            "nav",
            MenuItemKind::ShellVerb {
                name: "opencontainercmdhere".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "open-file-location",
            "打开文件位置",
            "快捷方式跳到目标所在文件夹",
            "nav",
            MenuItemKind::ShellVerb {
                name: "opencontaining".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "open-opposite",
            "在对面窗格打开",
            "在另一中间窗格打开",
            "nav",
            MenuItemKind::ShellVerb {
                name: "openopposite".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "pin-quick-access",
            "固定到快速访问",
            "固定文件夹到快速访问",
            "nav",
            MenuItemKind::ShellVerb {
                name: "pintohome".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "pin-start",
            "固定到开始屏幕",
            "固定到「开始」菜单",
            "nav",
            MenuItemKind::ShellVerb {
                name: "startpin".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "paste-shortcut",
            "粘贴快捷方式",
            "粘贴为快捷方式",
            "clipboard",
            MenuItemKind::ShellVerb {
                name: "pastelink".into(),
            }, false, MenuScope::Blank),
        mi(
            "create-shortcut",
            "创建快捷方式",
            "在同目录创建快捷方式",
            "clipboard",
            MenuItemKind::ShellVerb {
                name: "link".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "copy-as-path",
            "复制为路径",
            "复制完整路径到剪贴板",
            "clipboard",
            MenuItemKind::ShellVerb {
                name: "copyaspath".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "send-to",
            "发送到…",
            "系统「发送到」子菜单",
            "clipboard",
            MenuItemKind::ShellVerb {
                name: "sendto".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "share",
            "共享",
            "系统共享入口",
            "clipboard",
            MenuItemKind::ShellVerb {
                name: "share".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "delete-permanent",
            "永久删除",
            "不经回收站直接删除",
            "modify",
            MenuItemKind::ShellVerb {
                name: "shiftdelete".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "undo",
            "撤消",
            "撤消上一次文件操作",
            "modify",
            MenuItemKind::ShellVerb {
                name: "undo".into(),
            }, false, MenuScope::Blank),
        mi(
            "new-shortcut",
            "新建快捷方式",
            "向导创建快捷方式",
            "new",
            MenuItemKind::ShellVerb {
                name: "NewLink".into(),
            }, false, MenuScope::Blank),
        mi(
            "new-text",
            "新建文本文档",
            "新建 .txt",
            "new",
            MenuItemKind::ShellVerb {
                name: "NewTextDocument".into(),
            }, false, MenuScope::Blank),
        mi(
            "new-zip",
            "新建压缩文件夹",
            "新建空 zip",
            "new",
            MenuItemKind::ShellVerb {
                name: "NewCompressedFolder".into(),
            }, false, MenuScope::Blank),
        mi(
            "view-mode",
            "查看方式…",
            "图标/列表/详细信息等",
            "view",
            MenuItemKind::ShellVerb {
                name: "view".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "sort-by",
            "排序方式…",
            "按名称/日期/类型/大小",
            "view",
            MenuItemKind::ShellVerb {
                name: "arrange".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "group-by",
            "分组依据…",
            "无/名称/日期等",
            "view",
            MenuItemKind::ShellVerb {
                name: "groupby".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "extract-all",
            "全部提取",
            "解压压缩包到文件夹",
            "typex",
            MenuItemKind::ShellVerb {
                name: "extract".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "set-wallpaper",
            "设为桌面背景",
            "将图片设为壁纸",
            "typex",
            MenuItemKind::ShellVerb {
                name: "setdesktopwallpaper".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "print",
            "打印",
            "打印可打印文件",
            "typex",
            MenuItemKind::ShellVerb {
                name: "print".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "format-disk",
            "格式化…",
            "格式化磁盘",
            "disk",
            MenuItemKind::ShellVerb {
                name: "format".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "eject",
            "弹出",
            "弹出可移动设备",
            "disk",
            MenuItemKind::ShellVerb {
                name: "eject".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "manage-disk",
            "管理",
            "打开计算机管理",
            "disk",
            MenuItemKind::ShellVerb {
                name: "manage".into(),
            }, false, MenuScope::FileAndFolder),
        mi(
            "previous-versions",
            "还原以前的版本",
            "卷影复制以前的版本",
            "props",
            MenuItemKind::ShellVerb {
                name: "previousversions".into(),
            }, false, MenuScope::FileAndFolder),
        // —— 便捷 (quick) — default ON ——
        mi(
            "send-to-places",
            "发送到「位置」",
            "右键文件夹或可打开文件时出现；写入左栏位置树",
            "quick",
            MenuItemKind::ShellVerb {
                name: "sendtoplaces".into(),
            }, true, MenuScope::FileAndFolder),
        mi(
            "send-to-apps",
            "发送到「应用」",
            "右键程序时出现；写入左栏应用树",
            "quick",
            MenuItemKind::ShellVerb {
                name: "sendtoapps".into(),
            }, true, MenuScope::FileAndFolder),
        // —— 布局 (layout) — mirror toolbar layout dropdown; default ON ——
        mi(
            "layout-add-left",
            "左侧添加窗格",
            "在活动窗格左侧拆分",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-add-left".into(),
            }, true, MenuScope::Universal),
        mi(
            "layout-add-right",
            "右侧添加窗格",
            "在活动窗格右侧拆分",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-add-right".into(),
            }, true, MenuScope::Universal),
        mi(
            "layout-add-up",
            "上方添加窗格",
            "在活动窗格上方拆分",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-add-up".into(),
            }, true, MenuScope::Universal),
        mi(
            "layout-add-down",
            "下方添加窗格",
            "在活动窗格下方拆分",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-add-down".into(),
            }, true, MenuScope::Universal),
        mi(
            "layout-close",
            "关闭窗格",
            "关闭当前活动窗格",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-close".into(),
            }, true, MenuScope::Universal),
        mi(
            "layout-equalize",
            "均分窗格",
            "均分所有窗格尺寸",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-equalize".into(),
            }, true, MenuScope::Universal),
        mi(
            "layout-toggle-left",
            "切换左侧栏",
            "显示或隐藏左侧停靠栏",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-toggle-left".into(),
            }, true, MenuScope::Universal),
        mi(
            "layout-toggle-right",
            "切换右侧预览",
            "显示或隐藏右侧预览栏",
            "layout",
            MenuItemKind::ShellVerb {
                name: "layout-toggle-right".into(),
            }, true, MenuScope::Universal),
    ]
}

fn mi(
    id: &str,
    label: &str,
    desc: &str,
    group: &str,
    kind: MenuItemKind,
    visible: bool,
    scope: MenuScope,
) -> MenuItem {
    MenuItem {
        id: id.into(),
        label: label.into(),
        kind,
        visible,
        group: group.into(),
        description: desc.into(),
        scope,
    }
}

/// Hard-coded surface filters used by context-menu builders (also documented in NOTES).
pub fn menu_item_scope_for_id(id: &str) -> MenuScope {
    match id {
        // Blank-area only
        "paste" | "paste-shortcut" | "new-folder" | "new-shortcut" | "new-text" | "new-zip"
        | "refresh" | "undo" | "open-system-menu" => MenuScope::Blank,
        // File row — folders + files (send-to-* further filtered at runtime)
        "open" | "open-with" | "cut" | "copy" | "delete" | "rename" | "edit" | "preview"
        | "send-to-places" | "send-to-apps" | "properties" => MenuScope::FileAndFolder,
        // Layout / toolbar / universal
        id if id.starts_with("layout-") => MenuScope::Universal,
        _ => MenuScope::FileAndFolder,
    }
}

/// Settings UI category order (id, Chinese title, unused desc placeholder).
pub fn native_menu_categories() -> &'static [(&'static str, &'static str, &'static str)] {
    &[
        ("open", "打开", ""),
        ("nav", "导航", ""),
        ("clipboard", "剪贴板", ""),
        ("modify", "修改", ""),
        ("new", "新建", ""),
        ("view", "视图", ""),
        ("typex", "类型", ""),
        ("disk", "磁盘", ""),
        ("props", "属性", ""),
        ("escape", "逃生舱", ""),
        ("quick", "便捷", ""),
        ("layout", "布局", ""),
    ]
}

/// Human label for a menu item group id.
pub fn menu_group_label(group: &str) -> &'static str {
    for (id, title, _) in native_menu_categories() {
        if *id == group {
            return title;
        }
    }
    "其它"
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
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            scope: MenuScope::Universal,
            id: "sys-open-with".into(),
            label: "打开方式".into(),
            kind: MenuItemKind::ShellVerb { name: "openas".into() },
            visible: true,
            group: "file".into(),
            description: "".into(),
        },
        MenuItem {
            id: "sys-sep1".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            id: "sys-cut".into(),
            label: "剪切".into(),
            kind: MenuItemKind::Cut,
            visible: true,
            group: "edit".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            id: "sys-copy".into(),
            label: "复制".into(),
            kind: MenuItemKind::Copy,
            visible: true,
            group: "edit".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            id: "sys-paste".into(),
            label: "粘贴".into(),
            kind: MenuItemKind::Paste,
            visible: true,
            group: "edit".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            id: "sys-sep2".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            id: "sys-delete".into(),
            label: "删除".into(),
            kind: MenuItemKind::Delete,
            visible: true,
            group: "file".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            id: "sys-rename".into(),
            label: "重命名".into(),
            kind: MenuItemKind::Rename,
            visible: true,
            group: "file".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            id: "sys-sep3".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            scope: MenuScope::Universal,
            id: "sys-new-folder".into(),
            label: "新建文件夹".into(),
            kind: MenuItemKind::ShellVerb { name: "NewFolder".into() },
            visible: true,
            group: "new".into(),
            description: "".into(),
        },
        MenuItem {
            id: "sys-sep4".into(),
            label: "".into(),
            kind: MenuItemKind::Separator,
            visible: true,
            group: "".into(),
            description: "".into(),
            scope: MenuScope::Universal,
        },
        MenuItem {
            scope: MenuScope::Universal,
            id: "sys-properties".into(),
            label: "属性".into(),
            kind: MenuItemKind::ShellVerb { name: "properties".into() },
            visible: true,
            group: "file".into(),
            description: "".into(),
        },
        MenuItem {
            scope: MenuScope::Universal,
            id: "sys-refresh".into(),
            label: "刷新".into(),
            kind: MenuItemKind::ShellVerb { name: "refresh".into() },
            visible: true,
            group: "view".into(),
            description: "".into(),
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
pub fn migrate_cool_kami_light_selection(settings: &mut AppSettings) -> bool {
    let cool = |h: &str| h.trim().eq_ignore_ascii_case("#E4ECF5")
        || h.trim().eq_ignore_ascii_case("#1B365D18")
        || h.trim().eq_ignore_ascii_case("#cce8ff")
        || h.trim().eq_ignore_ascii_case("#bfdbfe");
    let mut changed = false;
    let is_kami_light = settings
        .active_theme
        .as_deref()
        .map(|n| n.eq_ignore_ascii_case("Kami Light"))
        .unwrap_or(false)
        || (settings.appearance == "light"
            && settings
                .active_theme
                .as_deref()
                .map(|n| n.eq_ignore_ascii_case("Kami") || n.is_empty())
                .unwrap_or(true));
    if is_kami_light && cool(&settings.colors.selection) {
        settings.colors.selection = "#E8E6DC".into();
        changed = true;
    }
    for t in &mut settings.themes {
        if t.name.eq_ignore_ascii_case("Kami Light") && cool(&t.colors.selection) {
            t.colors.selection = "#E8E6DC".into();
            changed = true;
        }
    }
    changed
}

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
            // Ensure native catalog verbs exist; do NOT force use_system_menu from legacy active=system.
            let mut migrated = false;
            if s.ensure_native_menu_catalog() {
                migrated = true;
            }
            if s.ensure_places_defaults() {
                migrated = true;
            }
            if migrated {
                let _ = save(&s);
            }
            if s.active_menu_scheme == "system" && !s.use_system_menu {
                // Prefer editing the native scheme in the new settings UI.
                s.active_menu_scheme = "custom-default".into();
            }
            // Light appearance / Default Light must not keep Default Dark chrome.
            s.reconcile_chrome_with_appearance();
            let mut need_save = false;
            if s.refresh_builtin_theme_colors() {
                need_save = true;
            }
            if migrate_cool_kami_light_selection(&mut s) { let _ = save_preserving_sidebar(&mut s); }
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


/// Re-read places/apps trees from disk into `settings` so a StoryWorkspace UI save
/// does not clobber LeftDockShell mutations that already flushed to JSON.
pub fn pull_sidebar_trees_from_disk(settings: &mut AppSettings) {
    let path = settings_path();
    let Ok(text) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(disk) = serde_json::from_str::<AppSettings>(&text) else {
        return;
    };
    settings.places_tree = disk.places_tree;
    settings.apps_tree = disk.apps_tree;
}

/// Prefer this from settings UI / StoryWorkspace so left-dock trees stay durable.
pub fn save_preserving_sidebar(settings: &mut AppSettings) -> Result<(), String> {
    pull_sidebar_trees_from_disk(settings);
    save(settings)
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
    /// True when every right-click must use Windows IContextMenu only.
    pub fn is_system_menu(&self) -> bool {
        self.use_system_menu
    }

    /// Native GPUI menu items (always from `custom-default`, ignoring system scheme).
    /// Includes explicit `Separator` rows in scheme order so the file-row builder can
    /// emit `menu.separator()`; excludes `GroupHeader` and invisible non-separators.
    pub fn visible_custom_items(&self) -> Vec<MenuItem> {
        self.menu_items_for_render()
    }

    /// Scheme-order list for runtime menu build: visible verbs + separators.
    pub fn menu_items_for_render(&self) -> Vec<MenuItem> {
        self.native_scheme()
            .map(|s| {
                s.items
                    .iter()
                    .filter(|i| {
                        if matches!(i.kind, MenuItemKind::GroupHeader) {
                            return false;
                        }
                        if matches!(i.kind, MenuItemKind::Separator) {
                            return true;
                        }
                        i.visible
                    })
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Lookup the editable native scheme (`custom-default`).
    pub fn native_scheme(&self) -> Option<&MenuScheme> {
        self.menu_schemes
            .iter()
            .find(|s| s.id == "custom-default")
            .or_else(|| self.menu_schemes.iter().find(|s| !s.is_system))
    }

    pub fn native_scheme_mut(&mut self) -> Option<&mut MenuScheme> {
        if let Some(i) = self.menu_schemes.iter().position(|s| s.id == "custom-default") {
            return self.menu_schemes.get_mut(i);
        }
        if let Some(i) = self.menu_schemes.iter().position(|s| !s.is_system) {
            return self.menu_schemes.get_mut(i);
        }
        None
    }

    /// Refresh catalog metadata for ids still present; seed catalog only when the
    /// scheme has no verbs yet. Keeps explicit `Separator` rows; strips `GroupHeader`.
    /// Does **not** re-add verbs the user removed via settings trash.
    pub fn ensure_native_menu_catalog(&mut self) -> bool {
        let catalog = common_menu_verbs();
        let Some(scheme) = self.native_scheme_mut() else {
            self.menu_schemes.push(MenuScheme {
                id: "custom-default".into(),
                name: "自定义（基础）".into(),
                is_system: false,
                items: catalog,
            });
            if self.active_menu_scheme == "system" && !self.use_system_menu {
                self.active_menu_scheme = "custom-default".into();
            }
            return true;
        };
        let mut changed = false;
        // Strip GroupHeader only — separators are first-class editable rows.
        let before = scheme.items.len();
        scheme.items.retain(|i| !matches!(i.kind, MenuItemKind::GroupHeader));
        if scheme.items.len() != before {
            changed = true;
        }
        let has_verbs = scheme
            .items
            .iter()
            .any(|i| !matches!(i.kind, MenuItemKind::Separator));
        for cat in &catalog {
            if let Some(existing) = scheme.items.iter_mut().find(|i| i.id == cat.id) {
                if existing.label != cat.label
                    || existing.group != cat.group
                    || existing.description != cat.description
                    || existing.kind != cat.kind
                    || existing.scope != cat.scope
                {
                    existing.label = cat.label.clone();
                    existing.group = cat.group.clone();
                    existing.description = cat.description.clone();
                    existing.kind = cat.kind.clone();
                    existing.scope = cat.scope;
                    // keep existing.visible / position
                    changed = true;
                }
            } else if !has_verbs {
                // First-run / empty scheme: seed full catalog.
                scheme.items.push(cat.clone());
                changed = true;
            }
        }
        changed
    }


    /// Insert before `before_id` (or append if None). Used by settings drag-reorder.
    pub fn move_native_item_before(&mut self, id: &str, before_id: Option<&str>) -> bool {
        if before_id == Some(id) {
            return false;
        }
        let Some(scheme) = self.native_scheme_mut() else {
            return false;
        };
        let Some(from) = scheme.items.iter().position(|i| i.id == id) else {
            return false;
        };
        let item = scheme.items.remove(from);
        let insert_at = match before_id {
            Some(bid) => scheme
                .items
                .iter()
                .position(|i| i.id == bid)
                .unwrap_or(scheme.items.len()),
            None => scheme.items.len(),
        };
        scheme.items.insert(insert_at, item);
        true
    }


    /// Move a native scheme item (verb or separator) by `delta` slots (−1 up / +1 down).
    pub fn move_native_item(&mut self, id: &str, delta: isize) -> bool {
        let Some(scheme) = self.native_scheme_mut() else {
            return false;
        };
        let Some(idx) = scheme.items.iter().position(|i| i.id == id) else {
            return false;
        };
        let dest = idx as isize + delta;
        if dest < 0 || dest as usize >= scheme.items.len() {
            return false;
        }
        let dest = dest as usize;
        scheme.items.swap(idx, dest);
        true
    }

    /// Insert a separator row immediately after `id`. Returns false if id missing.
    pub fn insert_separator_after(&mut self, id: &str) -> bool {
        let Some(scheme) = self.native_scheme_mut() else {
            return false;
        };
        let Some(idx) = scheme.items.iter().position(|i| i.id == id) else {
            return false;
        };
        scheme.items.insert(idx + 1, make_separator_item());
        true
    }

    /// Remove a native scheme row (verb or separator) by id — settings trash.
    pub fn remove_native_item(&mut self, id: &str) -> bool {
        let Some(scheme) = self.native_scheme_mut() else {
            return false;
        };
        let before = scheme.items.len();
        scheme.items.retain(|i| i.id != id);
        scheme.items.len() != before
    }

    pub fn set_native_item_visible(&mut self, id: &str, visible: bool) -> bool {
        let Some(scheme) = self.native_scheme_mut() else {
            return false;
        };
        if let Some(item) = scheme.items.iter_mut().find(|i| i.id == id) {
            if item.visible != visible {
                item.visible = visible;
                return true;
            }
        }
        false
    }

    pub fn native_item_visible(&self, id: &str) -> bool {
        self.native_scheme()
            .and_then(|s| s.items.iter().find(|i| i.id == id).map(|i| i.visible))
            .unwrap_or(false)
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


fn new_sidebar_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("n{t}")
}

fn new_separator_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("sep-{t}")
}

/// Explicit menu divider row for `custom-default` scheme.items.
pub fn make_separator_item() -> MenuItem {
    MenuItem {
        id: new_separator_id(),
        label: String::new(),
        kind: MenuItemKind::Separator,
        visible: true,
        group: String::new(),
        description: "菜单分割线".into(),
        scope: MenuScope::Universal,
    }
}

/// Default 「位置」 shortcuts: Desktop / Documents / Downloads (same paths as favorite_places).
pub fn default_places_tree() -> Vec<SidebarNode> {
    let mut out = Vec::new();
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    let candidates: &[(&str, &str)] = &[
        ("桌面", "Desktop"),
        ("文档", "Documents"),
        ("下载", "Downloads"),
    ];
    for (label, folder) in candidates {
        if home.is_empty() {
            continue;
        }
        let sep = if home.contains('\\') { "\\" } else { "/" };
        let p = format!("{home}{sep}{folder}");
        // Always add (even if missing) so first-run tree is stable; badge handles missing.
        let sid = format!("{}-{}", new_sidebar_id(), out.len() + 1);
        out.push(SidebarNode::Shortcut {
            id: sid,
            name: (*label).into(),
            path: p,
            is_dir: true,
        });
    }
    if out.is_empty() {
        out.push(SidebarNode::Shortcut {
            id: "place-c".into(),
            name: "C:\\".into(),
            path: "C:\\".into(),
            is_dir: true,
        });
    }
    out
}

/// True when the path does not currently exist on disk.
pub fn path_missing(path: &str) -> bool {
    !std::path::Path::new(path).exists()
}

fn tree_mut(settings: &mut AppSettings, tab: u8) -> &mut Vec<SidebarNode> {
    if tab == 1 {
        &mut settings.apps_tree
    } else {
        &mut settings.places_tree
    }
}

fn remove_node_recursive(nodes: &mut Vec<SidebarNode>, id: &str) -> bool {
    let before = nodes.len();
    nodes.retain(|n| match n {
        SidebarNode::Group { id: gid, .. } | SidebarNode::Shortcut { id: gid, .. } => gid != id,
    });
    if nodes.len() != before {
        return true;
    }
    for n in nodes.iter_mut() {
        if let SidebarNode::Group { children, .. } = n {
            if remove_node_recursive(children, id) {
                return true;
            }
        }
    }
    false
}

fn rename_node_recursive(nodes: &mut [SidebarNode], id: &str, name: &str) -> bool {
    for n in nodes.iter_mut() {
        match n {
            SidebarNode::Group {
                id: gid,
                name: nname,
                children,
                ..
            } => {
                if gid == id {
                    *nname = name.into();
                    return true;
                }
                if rename_node_recursive(children, id, name) {
                    return true;
                }
            }
            SidebarNode::Shortcut {
                id: gid,
                name: nname,
                ..
            } => {
                if gid == id {
                    *nname = name.into();
                    return true;
                }
            }
        }
    }
    false
}


fn node_id(n: &SidebarNode) -> &str {
    match n {
        SidebarNode::Group { id, .. } | SidebarNode::Shortcut { id, .. } => id.as_str(),
    }
}

/// True if `node` is `id` or contains `id` anywhere in its subtree.
fn contains_id(node: &SidebarNode, id: &str) -> bool {
    match node {
        SidebarNode::Group { id: gid, children, .. } => {
            gid == id || children.iter().any(|c| contains_id(c, id))
        }
        SidebarNode::Shortcut { id: sid, .. } => sid == id,
    }
}

fn find_node<'a>(nodes: &'a [SidebarNode], id: &str) -> Option<&'a SidebarNode> {
    for n in nodes {
        if node_id(n) == id {
            return Some(n);
        }
        if let SidebarNode::Group { children, .. } = n {
            if let Some(found) = find_node(children, id) {
                return Some(found);
            }
        }
    }
    None
}

/// Remove and return the node with `id` from the tree (searches recursively).
fn take_node(nodes: &mut Vec<SidebarNode>, id: &str) -> Option<SidebarNode> {
    if let Some(i) = nodes.iter().position(|n| node_id(n) == id) {
        return Some(nodes.remove(i));
    }
    for n in nodes.iter_mut() {
        if let SidebarNode::Group { children, .. } = n {
            if let Some(taken) = take_node(children, id) {
                return Some(taken);
            }
        }
    }
    None
}

/// Move node `id` to root (`parent_group_id = None`) or under a group.
/// Rejects missing id, drop into self, or drop into a descendant of the moved group.
pub fn move_in_tree(
    tree: &mut Vec<SidebarNode>,
    id: &str,
    parent_group_id: Option<&str>,
) -> bool {
    if parent_group_id == Some(id) {
        return false;
    }
    // Validate without holding a borrow across take_node.
    {
        let Some(existing) = find_node(tree, id) else {
            return false;
        };
        if let Some(gid) = parent_group_id {
            // Target group must exist and must not live inside the dragged subtree.
            if contains_id(existing, gid) {
                return false;
            }
            match find_node(tree, gid) {
                Some(SidebarNode::Group { .. }) => {}
                _ => return false,
            }
        }
    }
    let Some(node) = take_node(tree, id) else {
        return false;
    };
    match parent_group_id {
        None => {
            tree.push(node);
            true
        }
        Some(gid) => {
            if let Some(SidebarNode::Group {
                children,
                expanded,
                ..
            }) = find_group_mut(tree, gid)
            {
                *expanded = true;
                children.push(node);
                true
            } else {
                // Should not happen after checks; restore to root.
                tree.push(node);
                false
            }
        }
    }
}




fn find_group_path(nodes: &[SidebarNode], id: &str) -> Option<Vec<usize>> {
    for (i, n) in nodes.iter().enumerate() {
        if let SidebarNode::Group { id: gid, children, .. } = n {
            if gid == id {
                return Some(vec![i]);
            }
            if let Some(mut p) = find_group_path(children, id) {
                p.insert(0, i);
                return Some(p);
            }
        }
    }
    None
}

fn find_group_mut<'a>(nodes: &'a mut [SidebarNode], id: &str) -> Option<&'a mut SidebarNode> {
    let path = find_group_path(nodes, id)?;
    let mut cur: &mut [SidebarNode] = nodes;
    for (depth, &ix) in path.iter().enumerate() {
        if depth + 1 == path.len() {
            return Some(&mut cur[ix]);
        }
        match &mut cur[ix] {
            SidebarNode::Group { children, .. } => cur = children.as_mut_slice(),
            _ => return None,
        }
    }
    None
}

impl AppSettings {
    /// If `places_tree` is empty, fill Desktop/Documents/Downloads defaults.
    pub fn ensure_places_defaults(&mut self) -> bool {
        if self.places_tree.is_empty() {
            self.places_tree = default_places_tree();
            return true;
        }
        false
    }

    /// Add a group under places (tab=0) or apps (tab=1). Returns new group id.
    /// Default name 「新建分组」 when `name` is empty.
    pub fn add_group(&mut self, tab: u8, name: &str) -> String {
        let id = new_sidebar_id();
        let name = {
            let t = name.trim();
            if t.is_empty() {
                "新建分组".into()
            } else {
                t.to_string()
            }
        };
        let node = SidebarNode::Group {
            id: id.clone(),
            name,
            expanded: true,
            children: Vec::new(),
        };
        tree_mut(self, tab).push(node);
        id
    }

    pub fn rename_node(&mut self, tab: u8, id: &str, name: &str) {
        let name = name.trim();
        if name.is_empty() {
            return;
        }
        let _ = rename_node_recursive(tree_mut(self, tab), id, name);
    }

    pub fn remove_node(&mut self, tab: u8, id: &str) {
        let _ = remove_node_recursive(tree_mut(self, tab), id);
    }

    /// Add a shortcut at root (`parent_group_id = None`) or under a group.
    pub fn add_shortcut(
        &mut self,
        tab: u8,
        parent_group_id: Option<&str>,
        path: &str,
        name: &str,
    ) {
        let is_dir = std::path::Path::new(path).is_dir()
            || path.ends_with('\\')
            || path.ends_with('/');
        let node = SidebarNode::Shortcut {
            id: new_sidebar_id(),
            name: {
                let t = name.trim();
                if t.is_empty() {
                    std::path::Path::new(path)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or(path)
                        .to_string()
                } else {
                    t.to_string()
                }
            },
            path: path.into(),
            is_dir,
        };
        match parent_group_id {
            None => tree_mut(self, tab).push(node),
            Some(gid) => {
                if let Some(SidebarNode::Group { children, .. }) =
                    find_group_mut(tree_mut(self, tab), gid)
                {
                    children.push(node);
                } else {
                    // Group missing → root
                    tree_mut(self, tab).push(node);
                }
            }
        }
    }

    /// Move node `id` to root (`parent_group_id = None`) or under group `parent_group_id`.
    /// Returns false if id missing or invalid drop (into self/descendant).
    pub fn move_node(&mut self, tab: u8, id: &str, parent_group_id: Option<&str>) -> bool {
        move_in_tree(tree_mut(self, tab), id, parent_group_id)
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
