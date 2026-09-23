//! DuckCommander — file manager UI (GPUI dock step1 wire).
//! Official product name: DuckCommander (deploy as DuckCommander.exe).
//! Left/right docks under toolbar; center has workspace tabs + two panes.
//! Path bar: tab_bar gray; root `>` drive picker (no 50px slot). UI 14px mono.
//! Left dock: 收藏 only. Right dock tabs: 预览 / 父级 / 磁盘.

pub mod win_shell_icon;
mod win_shell_menu;
mod win_clipboard;
mod win_thumb;
mod win_owner;
mod yazi_cfg;
mod yazi_chooser;
mod yazi_keymap;
mod yazi_ops;
mod yazi_palette;
mod yazi_preview;
mod yazi_remote;
mod yazi_search;
mod yazi_frecency;
mod yazi_dds;
mod yazi_vfs;
mod session;
mod fs_watch;
mod win_dir_watch;
mod ui_float_win;
mod app_settings;
mod settings_gallery;
mod settings_menu;
mod menu_icons;
mod left_dock;
mod tab_color_palette;
use left_dock::LeftDockShell;

use anyhow::{Context as _, Result};
use gpui_kit::component::tab::{Tab, TabBar, TabVariant};
use gpui_kit::component::{
    ActiveTheme as _, Colorize as _, Icon, IconName, Root, Selectable as _, Sizable, Size, Theme, ThemeMode, ThemeRegistry, TitleBar,
    color_picker::{ColorPicker, ColorPickerEvent, ColorPickerState},
    input::{Input, InputEvent, InputState},
    button::{Button, ButtonCustomVariant, ButtonVariants as _},
    dock::{
        BasePanel, ClosePanel, DockArea, DockAreaState, DockLayout, DockPlacement,
        DockSkin, Panel, PanelEvent, PanelInfo, ToggleZoom, panel_handle,
    },
    menu::{ContextMenuExt as _, DropdownMenu as _, PopupMenuItem},
    separator::Separator,
    status_bar::StatusBar,
    text::TextView,
    tooltip::Tooltip,
};
use gpui_kit::base::InteractiveElementExt as _;
use gpui_kit::component::scroll::ScrollableElement as _;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use gpui_kit::MouseButton;
use gpui_kit::{Animation, MouseMoveEvent, MouseUpEvent, radians, relative};
use gpui_component_story::Open;
use gpui_kit::assets::Assets;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::{path::{Path, PathBuf}, rc::Rc, time::{Duration, Instant}};

#[derive(Action, Clone, PartialEq, Eq, Deserialize)]
#[action(namespace = story, no_json)]
pub struct AddPanel(DockPlacement);

actions!(
    story,
    [
        ToggleDockToggleButton,
        ToggleCommandPalette,
        SelectAllFiles,
        CopyFiles,
        CutFiles,
        PasteFiles,
        DeleteFiles,
        PermanentDeleteFiles,
        RenameFile,
        OpenSelected,
        FocusFind,
        ArrowPrevFile,
        ArrowNextFile,
        LeaveDir,
        EnterOrOpen,
        EscapeOverlay,
        UndoEdit,
        RedoEdit,
        NavBack,
        NavForward,
        ToggleSpotter,
        LeaderWhichKey,
        WiredYank,
        WiredYankCut,
        WiredPaste,
        WiredRemove,
        WiredRename,
        WiredOpen,
        WiredCloseTab,
        WiredRefresh,
        WiredNewTab,
        WiredSelectAll,
        WiredToggleHidden,
        WiredFind,
        WiredSearch,
        WiredCd,
        WiredSort,
        WiredToggleVisual,
        WiredToggleSelect,
        FocusPaneFilter,
        ToggleTasksOverlay,
        ReloadYaziConfig,
        PreviewPagePrev,
        PreviewPageNext,
        CopyFullPath,
        CopyParentPath,
        CopyFileName,
        CopyFileUrl,
        TabSwapPrev,
        TabSwapNext,
        FindNextMatch,
        FindPrevMatch,
        FindNextMatchF3,
        FindPrevMatchF3,
        FocusFindNeedle,
        BulkCreatePrompt,
        ExtractArchive,
        EmptyRecycleBin,
        RelSymlinkSelection,
        ToggleHelpOverlay,
        ShiftArrowPrevFile,
        ShiftArrowNextFile,
        SwitchTab1,
        SwitchTab2,
        SwitchTab3,
        SwitchTab4,
        SwitchTab5,
        SwitchTab6,
        SwitchTab7,
        SwitchTab8,
        SwitchTab9,
        ToggleQuickLook,
        ConfirmDangerYes,
        ConfirmDangerNo,
        ZoxideJump,
    ]
);

const MAIN_DOCK_AREA: DockAreaTab = DockAreaTab {
    id: "main-dock",
    version: 23,
};

#[cfg(debug_assertions)]
const STATE_FILE: &str = "target/docks-step1.json";
#[cfg(not(debug_assertions))]
const STATE_FILE: &str = "docks-step1.json";

const PATH_BAR_HEIGHT: Pixels = px(30.);
/// Narrow file-list / column-header row height (not path bar).
const FILE_ROW_HEIGHT: Pixels = px(24.);
/// Step1 chrome sizes (kit default title bar is 34).
const CHROME_TITLE_HEIGHT: Pixels = px(40.);
const CHROME_TOOLBAR_HEIGHT: Pixels = px(38.);

/// Tab underline height; color is theme-aware (see tab_underline_color).
const TAB_UNDERLINE_H: Pixels = px(2.);

/// Light → black; dark → light gray / parchment (visible on dark chrome).
/// Restored pre-accent-swap paint: Kami Light must be `#000000` (user: not blue).
/// Kami dark may use ThemeColors.accent parchment via ChromeSurfaces; else `#d0d0d0`.
pub(crate) fn tab_underline_color(cx: &App) -> Hsla {
    if cx.theme().mode.is_dark() {
        chrome_surfaces(cx)
            .map(|s| s.accent)
            .unwrap_or_else(|| rgb(0xd0d0d0).into())
    } else {
        rgb(0x000000).into()
    }
}


/// App chrome surfaces — preferred over ActiveTheme so story's Default Light
/// watch (#f5f5f5 / #171717) cannot paint over Kami after titlebar is correct.
struct ChromeSurfaces {
    background: Hsla,
    toolbar: Hsla,
    titlebar: Hsla,
    border: Hsla,
    divider: Hsla,
    /// Selection / list row highlight (ThemeColors.selection).
    selection: Hsla,
    /// ThemeColors.accent — list_active_border; dark-mode tab underline parchment fallback.
    accent: Hsla,
    /// When set, theme-registry reloads must re-pin Kami (dark|light).
    kami_mode: Option<SharedString>,
}

impl Global for ChromeSurfaces {}

pub(crate) fn sync_chrome_surfaces(settings: &app_settings::AppSettings, cx: &mut App) {
    let parse = |hex: &str, fallback: Hsla| -> Hsla {
        app_settings::parse_hex_u32(hex)
            .map(|v| rgb(v).into())
            .unwrap_or(fallback)
    };
    let th = cx.theme();
    let kami_mode = match settings.active_theme.as_deref() {
        Some("Kami") => Some(SharedString::from("dark")),
        Some("Kami Light") => Some(SharedString::from("light")),
        None => {
            // Product default is Kami pair.
            Some(SharedString::from(if settings.appearance == "dark" {
                "dark"
            } else {
                "light"
            }))
        }
        _ => None,
    };
    let surfaces = ChromeSurfaces {
        background: parse(&settings.colors.background, th.background),
        toolbar: parse(&settings.colors.toolbar, th.tab_bar),
        titlebar: parse(&settings.colors.titlebar, th.title_bar),
        border: parse(&settings.colors.border, th.border),
        divider: parse(&settings.colors.divider, th.border),
        selection: parse(&settings.colors.selection, th.list_active),
        accent: parse(&settings.colors.accent, th.accent),
        kami_mode,
    };
    // Push into ActiveTheme so kit TabBar (Segmented track / raised), dock
    // TabPanel chrome, and preview shell follow app_settings even when story
    // themes watch leaves Default Light tokens. Keep left accent tint elsewhere.
    let th_fg = th.foreground;
    {
        let theme = Theme::global_mut(cx);
        theme.tab_bar = surfaces.toolbar;
        theme.tab_bar_segmented = surfaces.toolbar;
        theme.secondary = surfaces.toolbar;
        theme.background = surfaces.background;
        theme.tab_active = surfaces.background;
        theme.title_bar = surfaces.titlebar;
        theme.status_bar = surfaces.titlebar;
        theme.sidebar = surfaces.titlebar;
        theme.border = surfaces.border;
        // List row selected / hover — defeat Default Light cool list_active
        // (#bfdbfe33) and kami.json clamp_alpha(0.2) wash; solid ThemeColors.
        theme.list_active = surfaces.selection;
        theme.list_hover = surfaces.toolbar;
        theme.list_active_border = surfaces.accent;
        theme.secondary_active = surfaces.selection;
        theme.selection = surfaces.selection;
        // Hover wash for Ghost / MenuItem — selection sand/mid-ink (kami accent
        // surface), NOT ThemeColors.accent underline ink (#1B365D). Prior wiring
        // painted solid blue close × squares and loud menu hovers.
        let hover_wash = surfaces.selection;
        let fg = parse(&settings.colors.foreground, th_fg);
        theme.accent = hover_wash;
        theme.accent_foreground = fg;
        theme.popover = surfaces.background;
        theme.popover_foreground = fg;
        theme.muted = surfaces.titlebar;
        theme.secondary_hover = surfaces.divider;
        theme.tokens.tab_bar = surfaces.toolbar.into();
        theme.tokens.tab_bar_segmented = surfaces.toolbar.into();
        theme.tokens.secondary = surfaces.toolbar.into();
        theme.tokens.background = surfaces.background.into();
        theme.tokens.tab_active = surfaces.background.into();
        theme.tokens.title_bar = surfaces.titlebar.into();
        theme.tokens.status_bar = surfaces.titlebar.into();
        theme.tokens.sidebar = surfaces.titlebar.into();
        theme.tokens.border = surfaces.border.into();
        theme.tokens.list_active = surfaces.selection.into();
        theme.tokens.list_hover = surfaces.toolbar.into();
        theme.tokens.secondary_active = surfaces.selection.into();
        theme.tokens.selection = surfaces.selection.into();
        theme.tokens.accent = hover_wash.into();
        theme.tokens.popover = surfaces.background.into();
        theme.tokens.muted = surfaces.titlebar.into();
        theme.tokens.secondary_hover = surfaces.divider.into();
    }
    Theme::sync_base(cx);
    cx.set_global(surfaces);
}

pub(crate) fn chrome_surfaces(cx: &App) -> Option<&ChromeSurfaces> {
    if cx.has_global::<ChromeSurfaces>() {
        Some(cx.global::<ChromeSurfaces>())
    } else {
        None
    }
}

/// Tab / path / dock track — app_settings.toolbar, else ActiveTheme tab_bar.
pub(crate) fn tab_bar_bg(cx: &App) -> Hsla {
    chrome_surfaces(cx)
        .map(|s| s.toolbar)
        .unwrap_or_else(|| cx.theme().tab_bar)
}

/// Pane / list / preview / left-dock body — app_settings.background.
pub(crate) fn pane_surface_bg(cx: &App) -> Hsla {
    chrome_surfaces(cx)
        .map(|s| s.background)
        .unwrap_or_else(|| cx.theme().background)
}

/// Pane / list row hover — toolbar / list_hover family via ChromeSurfaces.
pub(crate) fn pane_hover_bg(cx: &App) -> Hsla {
    chrome_surfaces(cx)
        .map(|s| s.toolbar)
        .unwrap_or_else(|| cx.theme().list_hover)
}

/// Pane / list row selected — ThemeColors.selection via ChromeSurfaces,
/// else ActiveTheme list_active (Kami list.active.background).
pub(crate) fn pane_selected_bg(cx: &App) -> Hsla {
    chrome_surfaces(cx)
        .map(|s| s.selection)
        .unwrap_or_else(|| cx.theme().list_active)
}

pub(crate) fn pane_selected_pulse_bg(cx: &App) -> Hsla {
    cx.theme().secondary_active
}

/// Side-dock appendix selected fill — pane ivory/ink vs toolbar (selection==toolbar was invisible).
pub(crate) fn appendix_tab_selected_bg(cx: &App) -> Hsla {
    chrome_surfaces(cx)
        .map(|s| s.background)
        .unwrap_or_else(|| cx.theme().background)
}

/// Side-dock appendix hover — parchment/titlebar vs toolbar.
pub(crate) fn appendix_tab_hover_bg(cx: &App) -> Hsla {
    chrome_surfaces(cx)
        .map(|s| s.titlebar)
        .unwrap_or_else(|| cx.theme().muted)
}

/// Breadcrumb / path-segment hover — elevated secondary surface.
/// Idle segments stay flat (no always-on last-segment fill); wash only on hover/press.
pub(crate) fn crumb_hover_bg(cx: &App) -> Hsla {
    // Parchment/titlebar against toolbar sand (secondary was synced to toolbar → invisible).
    chrome_surfaces(cx)
        .map(|s| s.titlebar)
        .unwrap_or_else(|| cx.theme().muted)
}

/// Chrome hover for titlebar glyphs + toolbar icons.
pub(crate) fn chrome_hover_bg(cx: &App) -> Hsla {
    cx.theme().secondary_hover
}

pub(crate) fn chrome_active_bg(cx: &App) -> Hsla {
    cx.theme().secondary_active
}

/// Light horizontal pad for breadcrumb segment hover chrome (adjacent hover rects abut via gap 0).
const CRUMB_PAD_X: f32 = 2.;


/// Shell: open Windows properties dialog for a path (system integration).
fn open_shell_properties(path: &str) {
    #[cfg(windows)]
    {
        let p = std::path::PathBuf::from(path);
        if let Err(e) = win_shell_menu::invoke_shell_properties(&p) {
            eprintln!("[open_shell_properties] {e}");
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
}

/// Reveal path in Explorer (select file) — fallback "system menu" entry point.
fn reveal_in_explorer(path: &str) {
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = path;
    }
}


const STOPWATCH_SVG: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2h4"/><path d="M12 14v-4"/><path d="M12 14l2.5 2.5"/><circle cx="12" cy="14" r="7"/><path d="m19.5 6.5-1.5 1.5"/></svg>"#;

/// Tabler outline pin (pinned.svg) — stroke currentColor; matches tab label color.
const PINNED_SVG: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M9 4v6l-2 4v2h10v-2l-2 -4v-6"/><path d="M12 16l0 5"/><path d="M8 4l8 0"/></svg>"#;

const DEVICE_DESKTOP_SEARCH_SVG: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M11.5 16h-7.5a1 1 0 0 1 -1 -1v-10a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v6.5"/><path d="M7 20h4"/><path d="M9 16v4"/><path d="M15 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/><path d="M20.2 20.2l1.8 1.8"/></svg>"#;

/// Official owl mark for titlebar (SVG `currentColor` → theme fg).
/// Light theme → dark glyph; dark theme → light glyph via `text_color(icon_fg)`.
const OWL_LOGO_SVG: &[u8] = include_bytes!("icons/owl-logo.svg");

fn titlebar_owl_logo(icon_fg: Hsla) -> AnyElement {
    // Match neighboring titlebar glyphs (sun/settings): ~16px in the same 28px hit target.
    Icon::default()
        .data(OWL_LOGO_SVG)
        .w(px(16.))
        .h(px(16.))
        .text_color(icon_fg)
        .into_any_element()
}






const KAMI_THEME_JSON: &str = include_str!("../../../themes/kami.json");


/// Ensure Kami / Kami Light sit in Theme.dark_theme / light_theme and ActiveTheme
/// colors match. Re-embeds the pack if a themes-dir reload wiped the registry.
fn ensure_registry_kami(mode: &str, cx: &mut App) {
    let has_kami = ThemeRegistry::global(cx)
        .themes()
        .contains_key(&SharedString::from("Kami"));
    if !has_kami {
        let _ = ThemeRegistry::global_mut(cx).load_themes_from_str(KAMI_THEME_JSON);
    }
    let dark = ThemeRegistry::global(cx)
        .themes()
        .get(&SharedString::from("Kami"))
        .cloned();
    let light = ThemeRegistry::global(cx)
        .themes()
        .get(&SharedString::from("Kami Light"))
        .cloned();
    let want = if mode == "dark" { dark.clone() } else { light.clone() };
    // Apply via global_mut + sync_base + refresh_windows (Assets Theme has no Theme::update).
    // Story themes::init can still race with Default Light; ChromeSurfaces + delayed repin cover that.
    {
        let theme = Theme::global_mut(cx);
        if let Some(cfg) = dark {
            theme.dark_theme = cfg;
        }
        if let Some(cfg) = light {
            theme.light_theme = cfg;
        }
        if let Some(cfg) = want {
            theme.apply_config(&cfg);
        }
    }
    Theme::sync_base(cx);
    cx.refresh_windows();
}

pub fn init(cx: &mut App) {
    cx.on_action(|_action: &Open, _cx: &mut App| {});
    cx.set_menus(vec![]);
    gpui_component_story::init(cx);

    // Kami 紙 pack: embed so Desktop exe works without CWD ./themes.
    {
        if let Err(err) = ThemeRegistry::global_mut(cx).load_themes_from_str(KAMI_THEME_JSON) {
            eprintln!("Kami embed load failed: {err}");
        } else {
            if let Some(cfg) = ThemeRegistry::global(cx)
                .themes()
                .get(&SharedString::from("Kami"))
                .cloned()
            {
                let theme = Theme::global_mut(cx);
                theme.dark_theme = cfg.clone();
                if theme.mode.is_dark() {
                    theme.apply_config(&cfg);
                }
            }
            if let Some(light) = ThemeRegistry::global(cx)
                .themes()
                .get(&SharedString::from("Kami Light"))
                .cloned()
            {
                Theme::global_mut(cx).light_theme = light;
            }
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                let themes_dir = dir.join("themes");
                if themes_dir.is_dir() {
                    let _ = ThemeRegistry::watch_dir(themes_dir, cx, |cx| {
                    // Disk reload clears embedded packs — re-inject Kami and re-select.
                    let _ = ThemeRegistry::global_mut(cx).load_themes_from_str(KAMI_THEME_JSON);
                    let mode = if let Some(s) = chrome_surfaces(cx).and_then(|c| c.kami_mode.clone()) {
                        s.to_string()
                    } else if Theme::global(cx).mode.is_dark() {
                        "dark".into()
                    } else {
                        "light".into()
                    };
                    ensure_registry_kami(&mode, cx);
                });
                }
            }
        }
    }

    {
        let mono = Theme::global(cx).mono_font_family.clone();
        let theme = Theme::global_mut(cx);
        theme.font_size = px(14.);
        theme.mono_font_size = px(14.);
        theme.font_family = mono;
        // Sharp corners for PopupMenu / kit chrome (menus read theme.radius).
        theme.radius = px(0.);
        Theme::sync_base(cx);
    }

    let mut keys = vec![
        KeyBinding::new("shift-escape", ToggleZoom, None),
        KeyBinding::new("ctrl-w", ClosePanel, None),
        KeyBinding::new("ctrl-p", ToggleCommandPalette, None),
        KeyBinding::new("ctrl-a", SelectAllFiles, Some("!Input")),
        KeyBinding::new("ctrl-c", CopyFiles, Some("!Input")),
        KeyBinding::new("ctrl-x", CutFiles, Some("!Input")),
        KeyBinding::new("ctrl-v", PasteFiles, Some("!Input")),
        KeyBinding::new("delete", DeleteFiles, Some("!Input")),
        KeyBinding::new("shift-delete", PermanentDeleteFiles, Some("!Input")),
        KeyBinding::new("f2", RenameFile, None),
        KeyBinding::new("enter", OpenSelected, Some("!Input")),
        KeyBinding::new("ctrl-f", FocusFind, None),
        KeyBinding::new("ctrl-z", UndoEdit, None),
        KeyBinding::new("ctrl-y", RedoEdit, None),
        KeyBinding::new("h", LeaveDir, Some("!Input")),
        KeyBinding::new("l", EnterOrOpen, Some("!Input")),
        KeyBinding::new("j", ArrowNextFile, Some("!Input")),
        KeyBinding::new("k", ArrowPrevFile, Some("!Input")),
        KeyBinding::new("escape", EscapeOverlay, None),
        KeyBinding::new("alt-left", NavBack, None),
        KeyBinding::new("backspace", NavBack, Some("!Input")),
        KeyBinding::new("alt-right", NavForward, None),
        KeyBinding::new("ctrl-shift-o", ToggleSpotter, None),
        KeyBinding::new(";", LeaderWhichKey, Some("!Input")),
        KeyBinding::new("y", WiredYank, Some("!Input")),
        KeyBinding::new("x", WiredYankCut, Some("!Input")),
        KeyBinding::new("p", WiredPaste, Some("!Input")),
        KeyBinding::new("d", WiredRemove, Some("!Input")),
        KeyBinding::new("r", WiredRename, Some("!Input")),
        KeyBinding::new("o", WiredOpen, Some("!Input")),
        KeyBinding::new("q", WiredCloseTab, Some("!Input")),
        KeyBinding::new("u", NavBack, Some("!Input")),
        KeyBinding::new("i", NavForward, Some("!Input")),
        KeyBinding::new("t", WiredNewTab, Some("!Input")),
        KeyBinding::new("ctrl-t", WiredNewTab, None),
        KeyBinding::new("a", WiredSelectAll, Some("!Input")),
        KeyBinding::new("shift-r", WiredRefresh, Some("!Input")),
        KeyBinding::new(".", WiredToggleHidden, Some("!Input")),
        KeyBinding::new("/", WiredFind, Some("!Input")),
        KeyBinding::new("ctrl-g", WiredFind, None),
        KeyBinding::new("f", WiredSearch, Some("!Input")),
        KeyBinding::new("g", WiredCd, Some("!Input")),
        KeyBinding::new("s", WiredSort, Some("!Input")),
        KeyBinding::new("v", WiredToggleVisual, Some("!Input")),
        KeyBinding::new("space", WiredToggleSelect, Some("!Input")),
        KeyBinding::new("ctrl-shift-t", ToggleTasksOverlay, None),
        KeyBinding::new("ctrl-shift-r", ReloadYaziConfig, None),
        KeyBinding::new("[", PreviewPagePrev, Some("!Input")),
        KeyBinding::new("]", PreviewPageNext, Some("!Input")),
        KeyBinding::new("ctrl-shift-c", CopyFullPath, None),
        KeyBinding::new("ctrl-shift-alt-c", CopyParentPath, None),
        KeyBinding::new("ctrl-shift-n", CopyFileName, None),
        KeyBinding::new("ctrl-shift-u", CopyFileUrl, None),
        KeyBinding::new("{", TabSwapPrev, Some("!Input")),
        KeyBinding::new("}", TabSwapNext, Some("!Input")),
        KeyBinding::new("ctrl-shift-pageup", TabSwapPrev, None),
        KeyBinding::new("ctrl-shift-pagedown", TabSwapNext, None),
        KeyBinding::new("up", ArrowPrevFile, Some("!Input")),
        KeyBinding::new("down", ArrowNextFile, Some("!Input")),
        KeyBinding::new("shift-up", ShiftArrowPrevFile, Some("!Input")),
        KeyBinding::new("shift-down", ShiftArrowNextFile, Some("!Input")),
        KeyBinding::new("n", FindNextMatch, Some("!Input")),
        KeyBinding::new("shift-n", FindPrevMatch, Some("!Input")),
        KeyBinding::new("f3", FindNextMatchF3, None),
        KeyBinding::new("shift-f3", FindPrevMatchF3, None),
        KeyBinding::new("?", FocusFindNeedle, Some("!Input")),
        KeyBinding::new("shift-a", BulkCreatePrompt, Some("!Input")),
        KeyBinding::new("ctrl-shift-e", ExtractArchive, None),
        KeyBinding::new("ctrl-shift-b", EmptyRecycleBin, None),
        KeyBinding::new("_", RelSymlinkSelection, Some("!Input")),
        KeyBinding::new("f1", ToggleHelpOverlay, None),
        KeyBinding::new("ctrl-/", ToggleHelpOverlay, None),
        KeyBinding::new("1", SwitchTab1, Some("!Input")),
        KeyBinding::new("2", SwitchTab2, Some("!Input")),
        KeyBinding::new("3", SwitchTab3, Some("!Input")),
        KeyBinding::new("4", SwitchTab4, Some("!Input")),
        KeyBinding::new("5", SwitchTab5, Some("!Input")),
        KeyBinding::new("6", SwitchTab6, Some("!Input")),
        KeyBinding::new("7", SwitchTab7, Some("!Input")),
        KeyBinding::new("8", SwitchTab8, Some("!Input")),
        KeyBinding::new("9", SwitchTab9, Some("!Input")),
        KeyBinding::new("ctrl-shift-p", ToggleQuickLook, None),
        KeyBinding::new("z", ZoxideJump, Some("!Input")),
    ];
    // Overlay user keymap.toml single-key chords where they map to known WiredCommands.
    for (chord, cmd) in yazi_keymap::dynamic_keybinding_specs() {
        let action_bound = match cmd {
            yazi_keymap::WiredCommand::Find | yazi_keymap::WiredCommand::FocusFilter => {
                keys.push(KeyBinding::new(chord.as_str(), WiredFind, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::Search => {
                keys.push(KeyBinding::new(chord.as_str(), WiredSearch, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::Cd => {
                keys.push(KeyBinding::new(chord.as_str(), WiredCd, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::Sort => {
                keys.push(KeyBinding::new(chord.as_str(), WiredSort, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::ToggleVisual => {
                keys.push(KeyBinding::new(chord.as_str(), WiredToggleVisual, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::ToggleSelect => {
                keys.push(KeyBinding::new(chord.as_str(), WiredToggleSelect, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::ToggleHidden => {
                keys.push(KeyBinding::new(chord.as_str(), WiredToggleHidden, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::Back => {
                keys.push(KeyBinding::new(chord.as_str(), NavBack, Some("!Input")));
                true
            }
            yazi_keymap::WiredCommand::Forward => {
                keys.push(KeyBinding::new(chord.as_str(), NavForward, None));
                true
            }
            _ => false,
        };
        let _ = action_bound;
    }
    cx.bind_keys(keys);

    // Do not steal focus from the user's foreground window.
    cx.activate(false);
}

fn favorite_places() -> Vec<(SharedString, SharedString)> {
    let mut out = Vec::new();
    if let Some(d) = dirs_desktop() {
        out.push((SharedString::from("桌面"), SharedString::from(d)));
    }
    if let Some(d) = dirs_documents() {
        out.push((SharedString::from("文档"), SharedString::from(d)));
    }
    if let Some(d) = dirs_downloads() {
        out.push((SharedString::from("下载"), SharedString::from(d)));
    }
    if out.is_empty() {
        out.push((SharedString::from("C:\\"), SharedString::from("C:\\")));
    }
    out
}

fn dirs_desktop() -> Option<String> {
    std::env::var("USERPROFILE")
        .ok()
        .map(|h| format!("{}\\Desktop", h))
        .filter(|p| PathBuf::from(p).exists())
}

fn dirs_documents() -> Option<String> {
    std::env::var("USERPROFILE")
        .ok()
        .map(|h| format!("{}\\Documents", h))
        .filter(|p| PathBuf::from(p).exists())
}

fn dirs_downloads() -> Option<String> {
    std::env::var("USERPROFILE")
        .ok()
        .map(|h| format!("{}\\Downloads", h))
        .filter(|p| PathBuf::from(p).exists())
}

fn copy_dir_recursive(
    src: &PathBuf,
    dest: &PathBuf,
    cancel: Option<&AtomicBool>,
) -> Result<(), String> {
    if cancel.map(|c| c.load(Ordering::Relaxed)).unwrap_or(false) {
        return Err("已取消".into());
    }
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for ent in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        if cancel.map(|c| c.load(Ordering::Relaxed)).unwrap_or(false) {
            return Err("已取消".into());
        }
        let ent = ent.map_err(|e| e.to_string())?;
        let to = dest.join(ent.file_name());
        if ent.path().is_dir() {
            copy_dir_recursive(&ent.path(), &to, cancel)?;
        } else {
            std::fs::copy(ent.path(), &to).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[derive(Clone)]
struct DirEntry {
    name: String,
    full: String,
    is_dir: bool,
    size: u64,
    modified: Option<std::time::SystemTime>,
    /// Dotfile and/or Windows FILE_ATTRIBUTE_HIDDEN.
    is_hidden: bool,
}

fn format_size(bytes: u64, is_dir: bool) -> String {
    if is_dir {
        return String::new();
    }
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.1} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.0} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

fn format_mtime(ts: Option<std::time::SystemTime>) -> String {
    let Some(ts) = ts else {
        return String::new();
    };
    let Ok(dur) = ts.duration_since(std::time::UNIX_EPOCH) else {
        return String::new();
    };
    // Local wall clock via chrono-less formatting: Windows local via offset unavailable
    // without extra crate — show ISO-like local from system. Use simple UTC+8 label
    // matching Villa timezone when possible.
    let secs = dur.as_secs() as i64;
    let tz = 8 * 3600;
    let local = secs + tz;
    let days = local.div_euclid(86400);
    let tod = local.rem_euclid(86400) as u32;
    let hh = tod / 3600;
    let mm = (tod % 3600) / 60;
    // Civil date from days since 1970-01-01 (Hans Fiedler / civil_from_days)
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = (z - era * 146097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp as i32 + if mp < 10 { 3 } else { -9 };
    let y = y + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02} {hh:02}:{mm:02}")
}

fn is_drive_root(path: &str) -> bool {
    let p = path.replace('/', "\\");
    let t = p.trim_end_matches('\\');
    t.len() == 2 && t.as_bytes().get(1) == Some(&b':')
}








/// Simple markdown subset for the preview pane (headings / quote / ul only).
fn file_row_icon(path: &str, is_dir: bool) -> AnyElement {
    if let Some(png) = win_shell_icon::shell_icon_png(path, is_dir) {
        img(png)
            .w(px(16.))
            .h(px(16.))
            .flex_shrink_0()
            .into_any_element()
    } else {
        Icon::new(if is_dir {
            IconName::Folder
        } else {
            IconName::FileText
        })
        .w(px(16.))
        .h(px(16.))
        .flex_shrink_0()
        .into_any_element()
    }
}


fn list_dir_entries(path: &str, filter: &str, show_hidden: bool, sort_dir_first: bool) -> Vec<DirEntry> {
    let mut entries = Vec::new();
    let Ok(rd) = std::fs::read_dir(path) else {
        return entries;
    };
    let filter = filter.trim().to_lowercase();
    for ent in rd.flatten() {
        let Ok(meta) = ent.metadata() else {
            continue;
        };
        let name = ent.file_name().to_string_lossy().to_string();
        if name == "." || name == ".." {
            continue;
        }
        let mut is_hidden = name.starts_with('.');
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            const HIDDEN: u32 = 0x2;
            if meta.file_attributes() & HIDDEN != 0 {
                is_hidden = true;
            }
        }
        if !show_hidden && is_hidden {
            continue;
        }
        if !filter.is_empty() && !name.to_lowercase().contains(&filter) {
            continue;
        }
        let full = ent.path().to_string_lossy().to_string();
        entries.push(DirEntry {
            name,
            full,
            is_dir: meta.is_dir(),
            size: meta.len(),
            modified: meta.modified().ok(),
            is_hidden,
        });
    }
    entries.sort_by(|a, b| {
        let dir_ord = if sort_dir_first {
            b.is_dir.cmp(&a.is_dir)
        } else {
            std::cmp::Ordering::Equal
        };
        dir_ord.then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    if entries.len() > 500 {
        entries.truncate(500);
    }
    entries
}

/// Apply MidColumnPanel column sort (0=name 1=size 2=mtime 3=kind) + dir-first.
fn sort_entries(
    entries: &mut Vec<DirEntry>,
    sort_col: u8,
    sort_asc: bool,
    sort_dir_first: bool,
) {
    entries.sort_by(|a, b| {
        let dir_ord = if sort_dir_first {
            b.is_dir.cmp(&a.is_dir)
        } else {
            std::cmp::Ordering::Equal
        };
        let name_ord = a.name.to_lowercase().cmp(&b.name.to_lowercase());
        let primary = match sort_col {
            1 => a.size.cmp(&b.size).then(name_ord),
            2 => a.modified.cmp(&b.modified).then(name_ord),
            3 => {
                let ka = if a.is_dir {
                    "文件夹"
                } else {
                    a.name.rsplit('.').next().unwrap_or("")
                };
                let kb = if b.is_dir {
                    "文件夹"
                } else {
                    b.name.rsplit('.').next().unwrap_or("")
                };
                ka.cmp(kb).then(name_ord)
            }
            _ => name_ord,
        };
        let primary = if sort_asc { primary } else { primary.reverse() };
        dir_ord.then(primary)
    });
}


#[cfg(windows)]
fn win_message_box(title: &str, body: &str) {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn MessageBoxW(
            h_wnd: *mut core::ffi::c_void,
            lp_text: *const u16,
            lp_caption: *const u16,
            u_type: u32,
        ) -> i32;
    }
    let text: Vec<u16> = std::ffi::OsStr::new(body)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let caption: Vec<u16> = std::ffi::OsStr::new(title)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), 0x10);
    }
}

#[cfg(not(windows))]
fn win_message_box(_title: &str, _body: &str) {}

fn path_key_eq(a: &Path, b: &Path) -> bool {
    let aa = a.to_string_lossy().trim_end_matches(['\\', '/']).to_ascii_lowercase();
    let bb = b.to_string_lossy().trim_end_matches(['\\', '/']).to_ascii_lowercase();
    aa == bb
}


/// Percent-decode a path fragment from a file: URL (best-effort UTF-8).
fn percent_decode_path(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |c: u8| -> Option<u8> {
                match c {
                    b'0'..=b'9' => Some(c - b'0'),
                    b'a'..=b'f' => Some(c - b'a' + 10),
                    b'A'..=b'F' => Some(c - b'A' + 10),
                    _ => None,
                }
            };
            if let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Strip a `file:` URL down to a local/UNC path string; pass through non-file input.
fn strip_file_url_to_path(s: &str) -> Option<String> {
    let low = s.to_ascii_lowercase();
    if !low.starts_with("file:") {
        return Some(s.to_string());
    }
    let mut rest = &s[5..];
    if rest.starts_with("//") {
        rest = &rest[2..];
        if rest.starts_with('/') {
            // file:///D:/... → D:/...
            rest = &rest[1..];
        } else {
            let slash = rest.find('/')?;
            let host = &rest[..slash];
            let path = &rest[slash + 1..];
            if host.is_empty() || host.eq_ignore_ascii_case("localhost") {
                rest = path;
            } else {
                let path = percent_decode_path(path).replace('/', "\\");
                return Some(format!("\\\\{host}\\{path}"));
            }
        }
    } else if rest.starts_with('/') {
        // file:/D:/...
        rest = &rest[1..];
    }
    if rest.is_empty() {
        return None;
    }
    Some(percent_decode_path(rest))
}

fn path_to_file_url(path: &str) -> String {
    let pb = PathBuf::from(path);
    let abs = std::fs::canonicalize(&pb).unwrap_or(pb);
    let s = abs.to_string_lossy().replace('\\', "/");
    if s.starts_with("//") {
        format!("file:{s}")
    } else if s.len() >= 2 && s.as_bytes().get(1) == Some(&b':') {
        format!("file:///{}", s)
    } else {
        format!("file:///{s}")
    }
}

/// Relative path from `from_dir` to `target` (manual; no pathdiff dep).
fn path_relative_to(from_dir: &Path, target: &Path) -> PathBuf {
    let from_c: Vec<_> = from_dir.components().collect();
    let to_c: Vec<_> = target.components().collect();
    if from_c.first() != to_c.first() {
        return target.to_path_buf();
    }
    let mut i = 0usize;
    while i < from_c.len() && i < to_c.len() && from_c[i] == to_c[i] {
        i += 1;
    }
    let mut out = PathBuf::new();
    for _ in i..from_c.len() {
        out.push("..");
    }
    for c in &to_c[i..] {
        out.push(c.as_os_str());
    }
    if out.as_os_str().is_empty() {
        PathBuf::from(".")
    } else {
        out
    }
}

/// True if `child` is strictly inside `parent` (not equal).
fn is_strict_subpath(child: &Path, parent: &Path) -> bool {
    if path_key_eq(child, parent) {
        return false;
    }
    child.starts_with(parent)
}

#[derive(Clone, Debug, PartialEq)]
enum DropTarget {
    PaneBg { pane: SharedString },
    Folder { pane: SharedString, path: PathBuf },
}

struct PaneSelection {
    active: SharedString,
    /// File drag: source pane + paths.
    drag_from: Option<SharedString>,
    drag_paths: Vec<PathBuf>,
    drag_start: Option<(f32, f32)>,
    dragging: bool,
    /// Live cursor while dragging (ghost overlay).
    drag_cursor: Option<(f32, f32)>,
    /// Display name for drag ghost (first item / summary).
    drag_label: Option<SharedString>,
    /// First drag path + is_dir for ghost icon (shell icon when available).
    drag_icon_path: Option<String>,
    drag_icon_is_dir: bool,
    /// All items being dragged: (display name, full path, is_dir).
    drag_items: Vec<(SharedString, String, bool)>,
    /// Source directory of dragged items (parent of first path).
    drag_source_dir: Option<PathBuf>,
    /// Ctrl held while dragging → copy; otherwise move/cut.
    drag_copy: bool,
    /// Current drop target under cursor.
    drop_target: Option<DropTarget>,
    /// Status line message from mid-pane shell ops (drop); StoryWorkspace drains this.
    shell_op_status: Option<SharedString>,
    /// One-shot: both mid panes should refresh (async shell op finished).
    pending_refresh_mids: bool,
    /// One-shot: StoryWorkspace should commit tab rename (pane click).
    pending_tab_rename_commit: bool,
}

impl PaneSelection {
    fn new(cx: &mut App) -> Entity<Self> {
        cx.new(|_| Self {
            active: SharedString::from("mid-left"),
            drag_from: None,
            drag_paths: Vec::new(),
            drag_start: None,
            dragging: false,
            drag_cursor: None,
            drag_label: None,
            drag_icon_path: None,
            drag_icon_is_dir: false,
            drag_items: Vec::new(),
            drag_source_dir: None,
            drag_copy: false,
            drop_target: None,
            shell_op_status: None,
            pending_refresh_mids: false,
            pending_tab_rename_commit: false,
        })
    }

    fn set_shell_op_status(&mut self, msg: impl Into<SharedString>, cx: &mut Context<Self>) {
        self.shell_op_status = Some(msg.into());
        cx.notify();
        cx.emit(());
    }

    fn request_refresh_mids(&mut self, cx: &mut Context<Self>) {
        self.pending_refresh_mids = true;
        cx.notify();
        cx.emit(());
    }

    fn is_active(&self, name: &str) -> bool {
        self.active.as_ref() == name
    }

    fn set_active(&mut self, name: impl Into<SharedString>, cx: &mut Context<Self>) {
        let name = name.into();
        if self.active.as_ref() != name.as_ref() {
            self.active = name;
            cx.notify();
            cx.emit(());
        }
    }

    fn request_tab_rename_commit(&mut self, cx: &mut Context<Self>) {
        self.pending_tab_rename_commit = true;
        cx.notify();
        cx.emit(());
    }

    fn begin_file_drag(&mut self, from: impl Into<SharedString>, paths: Vec<PathBuf>, x: f32, y: f32, cx: &mut Context<Self>) {
        let from = from.into();
        if paths.is_empty() {
            return;
        }
        let mut items: Vec<(SharedString, String, bool)> = Vec::new();
        for p in &paths {
            let name = p
                .file_name()
                .map(|n| SharedString::from(n.to_string_lossy().into_owned()))
                .unwrap_or_else(|| SharedString::from("文件"));
            let is_dir = p.is_dir();
            items.push((name, p.to_string_lossy().into_owned(), is_dir));
        }
        let label = if items.len() == 1 {
            items[0].0.clone()
        } else {
            SharedString::from(format!("{} 等 {} 项", items[0].0, items.len()))
        };
        let (icon_path, icon_is_dir) = items
            .first()
            .map(|(_, path, is_dir)| (path.clone(), *is_dir))
            .unwrap_or_else(|| (String::new(), false));
        self.drag_from = Some(from.clone());
        self.drag_source_dir = paths
            .first()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()));
        self.drag_paths = paths;
        self.drag_items = items;
        self.drag_start = Some((x, y));
        self.drag_cursor = Some((x, y));
        self.drag_label = Some(label);
        self.drag_icon_path = if icon_path.is_empty() { None } else { Some(icon_path) };
        self.drag_icon_is_dir = icon_is_dir;
        self.drag_copy = false;
        self.drop_target = Some(DropTarget::PaneBg { pane: from });
        self.dragging = false;
        cx.notify();
    }

    fn update_file_drag(&mut self, x: f32, y: f32, cx: &mut Context<Self>) {
        let Some((sx, sy)) = self.drag_start else {
            return;
        };
        // Before threshold: track nothing expensive — avoid per-pixel cx.notify() lag.
        if !self.dragging {
            let dx = x - sx;
            let dy = y - sy;
            if dx * dx + dy * dy >= 36.0 {
                self.dragging = true;
                self.drag_cursor = Some((x, y));
                cx.notify();
            }
            return;
        }
        // Active drag ghost: only notify when cursor moved ~2px+.
        if let Some((px, py)) = self.drag_cursor {
            let dx = x - px;
            let dy = y - py;
            if dx * dx + dy * dy < 4.0 {
                return;
            }
        }
        self.drag_cursor = Some((x, y));
        cx.notify();
    }

    fn set_drag_copy(&mut self, copy: bool, cx: &mut Context<Self>) {
        if self.drag_copy == copy {
            return;
        }
        self.drag_copy = copy;
        if self.dragging {
            cx.notify();
        }
    }

    fn set_drop_target(&mut self, target: DropTarget, cx: &mut Context<Self>) {
        if self.drop_target.as_ref() == Some(&target) {
            return;
        }
        self.drop_target = Some(target);
        cx.notify();
    }

    /// Returns (paths, dest_dir_or_empty, is_move). Empty dest_dir → caller uses pane cwd.
    fn take_drop(
        &mut self,
        onto: impl AsRef<str>,
        cross_mode_copy: bool,
        cx: &mut Context<Self>,
    ) -> Option<(Vec<PathBuf>, PathBuf, bool)> {
        let onto = onto.as_ref();
        if !self.dragging {
            self.clear_drag(cx);
            return None;
        }
        let from = match self.drag_from.clone() {
            Some(f) => f,
            None => {
                self.clear_drag(cx);
                return None;
            }
        };
        let target = self.drop_target.take();
        let paths = std::mem::take(&mut self.drag_paths);
        self.clear_drag(cx);
        if paths.is_empty() {
            return None;
        }
        match target {
            Some(DropTarget::Folder { path, .. }) => {
                // Reject: dest is one of the dragged items, or dest lies inside a dragged folder.
                let invalid = paths.iter().any(|p| {
                    path_key_eq(p, &path) || is_strict_subpath(&path, p)
                });
                if invalid {
                    None
                } else {
                    // Default move; Ctrl (cross_mode_copy) → copy into folder.
                    Some((paths, path, !cross_mode_copy))
                }
            }
            Some(DropTarget::PaneBg { pane }) if pane.as_ref() != from.as_ref() => {
                let _ = (pane, onto);
                Some((paths, PathBuf::new(), !cross_mode_copy))
            }
            Some(DropTarget::PaneBg { pane }) if pane.as_ref() == from.as_ref() => None,
            None if from.as_ref() != onto => Some((paths, PathBuf::new(), !cross_mode_copy)),
            _ => None,
        }
    }

    fn clear_drag(&mut self, cx: &mut Context<Self>) {
        self.drag_from = None;
        self.drag_paths.clear();
        self.drag_items.clear();
        self.drag_source_dir = None;
        self.drag_copy = false;
        self.drag_start = None;
        self.drag_cursor = None;
        self.drag_label = None;
        self.drag_icon_path = None;
        self.drag_icon_is_dir = false;
        self.drop_target = None;
        self.dragging = false;
        cx.notify();
    }
}

impl EventEmitter<()> for PaneSelection {}

fn list_drive_letters() -> Vec<SharedString> {
    let mut out = Vec::new();
    for c in b'A'..=b'Z' {
        let root = format!("{}:\\", c as char);
        if PathBuf::from(&root).exists() {
            out.push(SharedString::from(format!("{}:", c as char)));
        }
    }
    if out.is_empty() {
        out.push(SharedString::from("C:"));
    }
    out
}

/// Drive letter + display label (volume name when available).
fn list_drives_labeled() -> Vec<(SharedString, SharedString)> {
    list_drive_letters()
        .into_iter()
        .map(|letter| {
            let label = volume_label_for(letter.as_ref());
            let display = if label.is_empty() {
                letter.clone()
            } else {
                SharedString::from(format!("{letter} {label}"))
            };
            (letter, display)
        })
        .collect()
}

fn volume_label_for(drive: &str) -> String {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use std::ffi::OsStr;
        let root = if drive.ends_with(':') {
            format!("{}\\", drive)
        } else {
            format!("{}\\", drive.trim_end_matches(['\\', '/']))
        };
        let wide: Vec<u16> = OsStr::new(&root).encode_wide().chain(Some(0)).collect();
        let mut name = [0u16; 261];
        // kernel32 is linked by default on Windows targets.
        unsafe extern "system" {
            fn GetVolumeInformationW(
                lpRootPathName: *const u16,
                lpVolumeNameBuffer: *mut u16,
                nVolumeNameSize: u32,
                lpVolumeSerialNumber: *mut u32,
                lpMaximumComponentLength: *mut u32,
                lpFileSystemFlags: *mut u32,
                lpFileSystemNameBuffer: *mut u16,
                nFileSystemNameSize: u32,
            ) -> i32;
        }
        let ok = unsafe {
            GetVolumeInformationW(
                wide.as_ptr(),
                name.as_mut_ptr(),
                name.len() as u32,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                0,
            )
        };
        if ok != 0 {
            let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
            return String::from_utf16_lossy(&name[..end]).trim().to_string();
        }
        String::new()
    }
    #[cfg(not(windows))]
    {
        let _ = drive;
        String::new()
    }
}

/// Compact byte size for status bar / disk lines (`1.2 MB`).
fn format_bytes_compact(n: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let x = n as f64;
    if x >= GB {
        format!("{:.1} GB", x / GB)
    } else if x >= MB {
        format!("{:.1} MB", x / MB)
    } else if x >= KB {
        format!("{:.1} KB", x / KB)
    } else {
        format!("{n} B")
    }
}

/// Used/total style `n/m` with one unit (`275.1/400.0 GB`).
fn format_bytes_ratio(numer: u64, denom: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let scale = (numer.max(denom)) as f64;
    if scale >= GB {
        format!("{:.1}/{:.1} GB", numer as f64 / GB, denom as f64 / GB)
    } else if scale >= MB {
        format!("{:.1}/{:.1} MB", numer as f64 / MB, denom as f64 / MB)
    } else if scale >= KB {
        format!("{:.1}/{:.1} KB", numer as f64 / KB, denom as f64 / KB)
    } else {
        format!("{numer}/{denom} B")
    }
}

/// (total_bytes, free_bytes) via GetDiskFreeSpaceExW.
fn disk_space_for(drive: &str) -> Option<(u64, u64)> {
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        let root = if drive.ends_with(':') {
            format!("{}\\", drive)
        } else if drive.ends_with('\\') || drive.ends_with('/') {
            drive.to_string()
        } else {
            format!("{}\\", drive.trim_end_matches(['\\', '/']))
        };
        let wide: Vec<u16> = OsStr::new(&root).encode_wide().chain(Some(0)).collect();
        let mut avail: u64 = 0;
        let mut total: u64 = 0;
        let mut free: u64 = 0;
        unsafe extern "system" {
            fn GetDiskFreeSpaceExW(
                lpDirectoryName: *const u16,
                lpFreeBytesAvailableToCaller: *mut u64,
                lpTotalNumberOfBytes: *mut u64,
                lpTotalNumberOfFreeBytes: *mut u64,
            ) -> i32;
        }
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut avail,
                &mut total,
                &mut free,
            )
        };
        if ok != 0 {
            Some((total, free))
        } else {
            None
        }
    }
    #[cfg(not(windows))]
    {
        let _ = drive;
        None
    }
}

/// Status-bar right: `c:\ 12.3 GB/238 GB, 5% | d:\ ...`
fn disk_capacity_status_line() -> String {
    #[cfg(windows)]
    {
        use std::sync::Mutex;
        static CACHE: Mutex<Option<(Instant, String)>> = Mutex::new(None);
        if let Ok(guard) = CACHE.lock() {
            if let Some((t, ref s)) = *guard {
                if t.elapsed() < Duration::from_secs(15) {
                    return s.clone();
                }
            }
        }
        let mut parts: Vec<String> = Vec::new();
        for letter in list_drive_letters() {
            if let Some((total, free)) = disk_space_for(letter.as_ref()) {
                let used = total.saturating_sub(free);
                let pct = if total == 0 {
                    0u64
                } else {
                    used.saturating_mul(100) / total
                };
                let ch = letter
                    .as_ref()
                    .chars()
                    .next()
                    .unwrap_or('c')
                    .to_ascii_lowercase();
                parts.push(format!(
                    "{}:\\ {}/{}, {}%",
                    ch,
                    format_bytes_compact(used),
                    format_bytes_compact(total),
                    pct
                ));
            }
        }
        let line = parts.join(" | ");
        if let Ok(mut guard) = CACHE.lock() {
            *guard = Some((Instant::now(), line.clone()));
        }
        line
    }
    #[cfg(not(windows))]
    {
        String::new()
    }
}

/// Cached (total, free) per drive letter — refresh ~15s like disk_capacity_status_line.
fn disk_space_cached(letter: &str) -> Option<(u64, u64)> {
    use std::collections::HashMap;
    use std::sync::Mutex;
    static CACHE: Mutex<Option<(Instant, HashMap<String, (u64, u64)>)>> = Mutex::new(None);
    let key = letter
        .trim_end_matches(['\\', '/'])
        .to_ascii_uppercase();
    if let Ok(guard) = CACHE.lock() {
        if let Some((t, ref map)) = *guard {
            if t.elapsed() < Duration::from_secs(15) {
                return map.get(&key).copied();
            }
        }
    }
    let mut map = HashMap::new();
    for letter in list_drive_letters() {
        let k = letter
            .as_ref()
            .trim_end_matches(['\\', '/'])
            .to_ascii_uppercase();
        if let Some(sp) = disk_space_for(letter.as_ref()) {
            map.insert(k, sp);
        }
    }
    let out = map.get(&key).copied();
    if let Ok(mut guard) = CACHE.lock() {
        *guard = Some((Instant::now(), map));
    }
    out
}

// Disk scan inspired by sharkdp/diskus (MIT OR Apache-2.0): parallel dir walk,
// hardlink-aware optional later. We build a size tree for UI (dust-like), Apache-2.0 dust is reference only — implement our own walk, do not copy dust code.

#[derive(Clone)]
struct DiskScanNode {
    name: String,
    path: String, // normalized with \\
    size: u64,
    is_dir: bool,
    children: Vec<DiskScanNode>,
}

fn normalize_scan_path(p: &Path) -> String {
    let s = p.to_string_lossy().replace('/', "\\");
    if s.ends_with('\\') {
        s
    } else if s.ends_with(':') {
        format!("{s}\\")
    } else {
        s
    }
}


/// Skip Windows roots that hang or add little value in a space scan.
fn is_disk_scan_skip_name(name: &str) -> bool {
    let n = name.trim_end_matches(['\\', '/']);
    let base = Path::new(n)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(n);
    base.eq_ignore_ascii_case("$Recycle.Bin")
        || base.eq_ignore_ascii_case("System Volume Information")
        || base.eq_ignore_ascii_case("Recovery")
        || base.eq_ignore_ascii_case("Documents and Settings")
        || base.eq_ignore_ascii_case("OneDriveTemp")
        || base.starts_with('$')
}


fn scan_disk_tree(root: &Path) -> DiskScanNode {
    let mut visited = 0u64;
    scan_disk_tree_inner(root, &mut visited)
}

fn scan_disk_tree_inner(root: &Path, visited: &mut u64) -> DiskScanNode {
    let name = root
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| normalize_scan_path(root));
    let path = normalize_scan_path(root);
    let mut children: Vec<DiskScanNode> = Vec::new();
    let mut size = 0u64;

    let Ok(rd) = std::fs::read_dir(root) else {
        return DiskScanNode {
            name,
            path,
            size: 0,
            is_dir: true,
            children,
        };
    };

    for ent in rd.flatten() {
        // Cap per top-level folder so the UI gets progressive updates sooner.
        if *visited >= 400_000 {
            break;
        }
        *visited += 1;
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let ent_path = ent.path();
        if ft.is_file() {
            let len = ent.metadata().map(|m| m.len()).unwrap_or(0);
            size = size.saturating_add(len);
            let n = ent.file_name().to_string_lossy().into_owned();
            children.push(DiskScanNode {
                name: n,
                path: normalize_scan_path(&ent_path),
                size: len,
                is_dir: false,
                children: Vec::new(),
            });
        } else if ft.is_dir() {
            #[cfg(windows)]
            {
                if let Ok(meta) = ent.metadata() {
                    use std::os::windows::fs::MetadataExt;
                    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
                    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                        continue;
                    }
                }
            }
            let child = scan_disk_tree_inner(&ent_path, visited);
            size = size.saturating_add(child.size);
            children.push(child);
        }
    }

    children.sort_by(|a, b| b.size.cmp(&a.size));
    if children.len() > 400 {
        let rest: Vec<DiskScanNode> = children.drain(300..).collect();
        let n_rest = rest.len();
        let rest_size: u64 = rest.iter().map(|c| c.size).sum();
        children.push(DiskScanNode {
            name: format!("…及其他 {n_rest} 项"),
            path: format!("{path}__others__"),
            size: rest_size,
            is_dir: false,
            children: Vec::new(),
        });
    }

    DiskScanNode {
        name,
        path,
        size,
        is_dir: true,
        children,
    }
}


fn scan_disk_shallow(root: &Path) -> DiskScanNode {
    let name = root
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| normalize_scan_path(root));
    let path = normalize_scan_path(root);
    let mut children: Vec<DiskScanNode> = Vec::new();
    let mut size = 0u64;

    let Ok(rd) = std::fs::read_dir(root) else {
        return DiskScanNode {
            name,
            path,
            size: 0,
            is_dir: true,
            children,
        };
    };

    for ent in rd.flatten() {
        let Ok(ft) = ent.file_type() else {
            continue;
        };
        let ent_path = ent.path();
        // Include reparse/junction dirs in the first-level listing so the tree is never blank.
        if ft.is_dir() || (ft.is_symlink() && ent_path.is_dir()) {
            let n = ent.file_name().to_string_lossy().into_owned();
            children.push(DiskScanNode {
                name: n,
                path: normalize_scan_path(&ent_path),
                size: 0,
                is_dir: true,
                children: Vec::new(),
            });
        } else if ft.is_file() && !ft.is_symlink() {
            let len = ent.metadata().map(|m| m.len()).unwrap_or(0);
            size = size.saturating_add(len);
            let n = ent.file_name().to_string_lossy().into_owned();
            children.push(DiskScanNode {
                name: n,
                path: normalize_scan_path(&ent_path),
                size: len,
                is_dir: false,
                children: Vec::new(),
            });
        }
    }

    children.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a
            .name
            .to_ascii_lowercase()
            .cmp(&b.name.to_ascii_lowercase()),
    });

    DiskScanNode {
        name,
        path,
        size,
        is_dir: true,
        children,
    }
}

fn disk_scan_recompute(node: &mut DiskScanNode) {
    if !node.is_dir {
        return;
    }
    for c in &mut node.children {
        disk_scan_recompute(c);
    }
    node.size = node.children.iter().map(|c| c.size).sum();
}

fn disk_scan_find_mut<'a>(
    node: &'a mut DiskScanNode,
    target: &str,
) -> Option<&'a mut DiskScanNode> {
    let t = target.replace('/', "\\");
    let t = t.trim_end_matches('\\');
    let np = node.path.trim_end_matches('\\');
    if np.eq_ignore_ascii_case(t) {
        return Some(node);
    }
    for c in &mut node.children {
        if let Some(found) = disk_scan_find_mut(c, target) {
            return Some(found);
        }
    }
    None
}

fn disk_scan_find<'a>(node: &'a DiskScanNode, target: &str) -> Option<&'a DiskScanNode> {
    let t = target.replace('/', "\\");
    let t = t.trim_end_matches('\\');
    let np = node.path.trim_end_matches('\\');
    if np.eq_ignore_ascii_case(t) {
        return Some(node);
    }
    for c in &node.children {
        if let Some(found) = disk_scan_find(c, target) {
            return Some(found);
        }
    }
    None
}

fn disk_scan_replace_child(
    root: &mut DiskScanNode,
    child_path: &str,
    new_child: DiskScanNode,
) -> bool {
    if let Some(slot) = disk_scan_find_mut(root, child_path) {
        *slot = new_child;
        true
    } else {
        false
    }
}

fn disk_scan_lookup_size(node: &DiskScanNode, target: &str) -> Option<u64> {
    let t = target.replace('/', "\\");
    let t = t.trim_end_matches('\\');
    let np = node.path.trim_end_matches('\\');
    if np.eq_ignore_ascii_case(t) {
        return Some(node.size);
    }
    for c in &node.children {
        if let Some(s) = disk_scan_lookup_size(c, target) {
            return Some(s);
        }
    }
    None
}


/// Flat visible rows: (depth, path, name, size, is_dir, parent_size).
/// Root size is the **scanned** tree sum so percentages and children always add up.
/// OS volume used/total stays on the status bar only (do not override the tree root).
fn disk_scan_visible_rows(
    root: &DiskScanNode,
    expanded: &std::collections::HashSet<String>,
) -> Vec<(usize, String, String, u64, bool, u64)> {
    let mut out = Vec::new();
    // Prefer recomputed sum of children when present (guards against stale root.size).
    let scanned_children: u64 = root.children.iter().map(|c| c.size).sum();
    let root_size = if root.children.is_empty() {
        root.size
    } else {
        scanned_children.max(root.size)
    };
    out.push((
        0,
        root.path.clone(),
        root.name.clone(),
        root_size,
        true,
        root_size.max(1),
    ));
    let ps = root_size.max(1);
    for c in &root.children {
        disk_scan_push_visible(c, 1, ps, expanded, &mut out);
    }
    out
}

fn disk_scan_push_visible(
    node: &DiskScanNode,
    depth: usize,
    parent_size: u64,
    expanded: &std::collections::HashSet<String>,
    out: &mut Vec<(usize, String, String, u64, bool, u64)>,
) {
    out.push((
        depth,
        node.path.clone(),
        node.name.clone(),
        node.size,
        node.is_dir,
        parent_size,
    ));
    if node.is_dir && expanded.contains(&node.path) {
        let ps = node.size.max(1);
        for c in &node.children {
            disk_scan_push_visible(c, depth + 1, ps, expanded, out);
        }
    }
}

/// Recursive folder size (files only); skips symlink/junction dirs; caps entries.
fn dir_size_recursive(path: &Path) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![path.to_path_buf()];
    let mut n = 0u64;
    while let Some(p) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&p) else {
            continue;
        };
        for ent in rd.flatten() {
            n += 1;
            if n > 500_000 {
                return total;
            }
            let Ok(ft) = ent.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                // Skip symlink dirs (and symlink files) to avoid loops / reparse points.
                continue;
            }
            if ft.is_file() {
                if let Ok(meta) = ent.metadata() {
                    total = total.saturating_add(meta.len());
                }
            } else if ft.is_dir() {
                #[cfg(windows)]
                {
                    if let Ok(meta) = ent.metadata() {
                        use std::os::windows::fs::MetadataExt;
                        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
                        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                            continue;
                        }
                    }
                }
                stack.push(ent.path());
            }
        }
    }
    total
}


/// Reversible edit for Ctrl+Z / Ctrl+Y (delete↔restore, rename, move).
#[derive(Clone, Debug)]
enum EditOp {
    /// Soft-delete: items moved to app trash; undo restores to original paths.
    Recycle { items: Vec<(PathBuf, PathBuf)> },
    Rename { from: PathBuf, to: PathBuf },
    Move { pairs: Vec<(PathBuf, PathBuf)> },
}


fn format_byte_size(n: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    if n >= GB as u64 {
        format!("{:.2} GB", n as f64 / GB)
    } else if n >= MB as u64 {
        format!("{:.2} MB", n as f64 / MB)
    } else if n >= KB as u64 {
        format!("{:.1} KB", n as f64 / KB)
    } else {
        format!("{n} 字节")
    }
}

fn format_system_time(t: std::time::SystemTime) -> String {
    use std::time::UNIX_EPOCH;
    let Ok(dur) = t.duration_since(UNIX_EPOCH) else {
        return "—".into();
    };
    let secs = dur.as_secs() as i64;
    // Local-ish formatting without chrono: YYYY-MM-DD HH:MM:SS via UTC offset +8 label for Villa.
    // Use a simple civil conversion (UTC); Windows build can refine later.
    let days = secs.div_euclid(86400);
    let tod = secs.rem_euclid(86400) as u32;
    let hour = tod / 3600;
    let min = (tod % 3600) / 60;
    let sec = tod % 60;
    // Civil date from days since 1970-01-01 (Howard Hinnant algorithm)
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02} {hour:02}:{min:02}:{sec:02} UTC")
}

fn file_type_zh(path: &std::path::Path, is_dir: bool) -> String {
    if is_dir {
        return "文件夹".into();
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "" => "文件".into(),
        "png" | "jpg" | "jpeg" | "gif" | "bmp" | "webp" | "tif" | "tiff" | "ico" | "svg" | "avif"
            => format!("图像 (.{ext})"),
        "mp4" | "mkv" | "avi" | "mov" | "webm" | "wmv" => format!("视频 (.{ext})"),
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" => format!("音频 (.{ext})"),
        "pdf" => "PDF 文档".into(),
        "txt" | "md" | "log" | "csv" => format!("文本 (.{ext})"),
        "rs" | "py" | "js" | "ts" | "tsx" | "jsx" | "c" | "cpp" | "h" | "go" | "java" | "cs"
            => format!("源代码 (.{ext})"),
        "zip" | "7z" | "rar" | "tar" | "gz" | "tgz" => format!("压缩包 (.{ext})"),
        "exe" | "msi" | "bat" | "cmd" | "ps1" => format!("应用程序 (.{ext})"),
        "docx" | "doc" => "Word 文档".into(),
        "xlsx" | "xls" => "Excel 表格".into(),
        "pptx" | "ppt" => "PowerPoint".into(),
        "json" | "toml" | "yaml" | "yml" | "xml" | "ini" => format!("配置 (.{ext})"),
        _ => format!(".{ext} 文件"),
    }
}

/// Probe image width/height from common headers (no extra crate).
fn probe_image_dims(path: &std::path::Path) -> Option<(u32, u32)> {
    use std::io::Read;
    let mut f = std::fs::File::open(path).ok()?;
    let mut buf = [0u8; 64];
    let n = f.read(&mut buf).ok()?;
    let b = &buf[..n];
    // PNG
    if n >= 24 && &b[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([b[16], b[17], b[18], b[19]]);
        let h = u32::from_be_bytes([b[20], b[21], b[22], b[23]]);
        return Some((w, h));
    }
    // GIF
    if n >= 10 && (b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a")) {
        let w = u16::from_le_bytes([b[6], b[7]]) as u32;
        let h = u16::from_le_bytes([b[8], b[9]]) as u32;
        return Some((w, h));
    }
    // BMP
    if n >= 26 && b.starts_with(b"BM") {
        let w = i32::from_le_bytes([b[18], b[19], b[20], b[21]]).unsigned_abs();
        let h = i32::from_le_bytes([b[22], b[23], b[24], b[25]]).unsigned_abs();
        return Some((w, h));
    }
    // JPEG — scan SOF
    if n >= 4 && b[0] == 0xFF && b[1] == 0xD8 {
        let data = std::fs::read(path).ok()?;
        let mut i = 2usize;
        while i + 9 < data.len() {
            if data[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = data[i + 1];
            if marker == 0xD8 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD9) {
                i += 2;
                continue;
            }
            if i + 4 > data.len() {
                break;
            }
            let len = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
            if marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC {
                if i + 9 < data.len() {
                    let h = u16::from_be_bytes([data[i + 5], data[i + 6]]) as u32;
                    let w = u16::from_be_bytes([data[i + 7], data[i + 8]]) as u32;
                    return Some((w, h));
                }
            }
            i += 2 + len;
        }
    }
    // WebP (VP8X / VP8 / VP8L simplified)
    if n >= 30 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        let tag = &b[12..16];
        if tag == b"VP8X" && n >= 30 {
            let w = 1 + u32::from_le_bytes([b[24], b[25], b[26], 0]);
            let h = 1 + u32::from_le_bytes([b[27], b[28], b[29], 0]);
            return Some((w, h));
        }
        if tag == b"VP8 " && n >= 27 {
            // lossy frame
            let w = u16::from_le_bytes([b[26], b[27]]) as u32 & 0x3FFF;
            // need more bytes — reread
            let data = std::fs::read(path).ok()?;
            if data.len() >= 30 {
                let w = u16::from_le_bytes([data[26], data[27]]) as u32 & 0x3FFF;
                let h = u16::from_le_bytes([data[28], data[29]]) as u32 & 0x3FFF;
                return Some((w, h));
            }
            let _ = w;
        }
        if tag == b"VP8L" && n >= 25 {
            let bits = u32::from_le_bytes([b[21], b[22], b[23], b[24]]);
            let w = (bits & 0x3FFF) + 1;
            let h = ((bits >> 14) & 0x3FFF) + 1;
            return Some((w, h));
        }
    }
    // ICO — first directory entry
    if n >= 10 && b[0] == 0 && b[1] == 0 && b[2] == 1 && b[3] == 0 {
        let w = if b[6] == 0 { 256 } else { b[6] as u32 };
        let h = if b[7] == 0 { 256 } else { b[7] as u32 };
        return Some((w, h));
    }
    None
}

fn preview_details_footer(
    path_s: Option<&str>,
    muted: Hsla,
    mono: SharedString,
    border: Hsla,
) -> AnyElement {
    let header = div()
        .w_full()
        .px_2()
        .pt_1()
        .pb_1()
        .text_xs()
        .child("详细信息");

    let Some(path_s) = path_s.filter(|s| !s.is_empty()) else {
        return div()
            .id("preview-details")
            .w_full()
            .flex_shrink_0()
            .border_t_1()
            .border_color(border)
            .flex()
            .flex_col()
            .child(header)
            .child(
                div()
                    .px_2()
                    .pb_2()
                    .text_xs()
                    .text_color(muted)
                    .child("未选择文件"),
            )
            .into_any_element();
    };

    let path = PathBuf::from(path_s);
    let meta = std::fs::metadata(&path).ok();
    let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or_else(|| path.is_dir());
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path_s.to_string());
    let typ = file_type_zh(&path, is_dir);
    let size = meta
        .as_ref()
        .map(|m| {
            if m.is_dir() {
                "—".into()
            } else {
                format_byte_size(m.len())
            }
        })
        .unwrap_or_else(|| "—".into());
    let location = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| path_s.to_string());
    let mtime = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .map(format_system_time)
        .unwrap_or_else(|| "—".into());
    let ctime = meta
        .as_ref()
        .and_then(|m| m.created().ok())
        .map(format_system_time);
    let dims = if !is_dir && matches!(yazi_preview::classify_name(path_s), yazi_preview::PreviewClass::Image) {
        probe_image_dims(&path)
    } else {
        None
    };

    let mut rows: Vec<(SharedString, SharedString)> = vec![
        ("类型".into(), typ.into()),
        ("大小".into(), size.into()),
        ("文件位置".into(), location.into()),
        ("修改日期".into(), mtime.into()),
    ];
    if let Some(c) = ctime {
        rows.push(("创建日期".into(), c.into()));
    }
    if let Some((w, h)) = dims {
        rows.push(("分辨率".into(), format!("{w} × {h}").into()));
    }

    let path_for_props = path_s.to_string();
    div()
        .id("preview-details")
        .w_full()
        .flex_shrink_0()
        .border_t_1()
        .border_color(border)
        .flex()
        .flex_col()
        .child(header)
        .child(
            div()
                .px_2()
                .pb_1()
                .flex()
                .items_center()
                .gap_2()
                .child(file_row_icon(path_s, is_dir))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_sm()
                        .truncate()
                        .child(name),
                ),
        )
        .child(
            div()
                .px_2()
                .pb_1()
                .flex()
                .flex_col()
                .gap_0()
                .children(rows.into_iter().map(|(k, v)| {
                    div()
                        .w_full()
                        .flex()
                        .items_start()
                        .gap_2()
                        .py(px(1.))
                        .child(
                            div()
                                .w(px(72.))
                                .flex_shrink_0()
                                .text_xs()
                                .text_color(muted)
                                .child(k),
                        )
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .text_xs()
                                .font_family(mono.clone())
                                .child(v),
                        )
                })),
        )
        .child(
            div()
                .px_2()
                .pb_2()
                .flex()
                .justify_end()
                .child(
                    Button::new("preview-details-props")
                        .ghost()
                        .xsmall()
                        .label("属性")
                        .on_click(move |_, _, _cx| {
                            open_shell_properties(&path_for_props);
                        }),
                ),
        )
        .into_any_element()
}


struct PreviewPanel {
    pane_sel: Entity<PaneSelection>,
    center_shell: WeakEntity<CenterShell>,
    mid_left: WeakEntity<MidColumnPanel>,
    mid_right: WeakEntity<MidColumnPanel>,
    focus_handle: FocusHandle,
    /// 0=预览 1=父级 2=磁盘
    tab: u8,
    tab_anim_from: u8,
    tab_anim_epoch: u64,
    /// Tracked path so page/seek resets on selection change.
    track_path: Option<String>,
    pdf_page: u32,
    pdf_pages: u32,
    video_secs: u32,
    /// Text preview page (1-based) for [ ] seek.
    text_page: u32,
    text_pages: u32,
    media_note: String,
    /// Disk tab: drive letter being scanned (e.g. "C:").
    scan_drive: SharedString,
    scan_busy: bool,
    scan_progress: SharedString,
    scan_root: Option<Arc<DiskScanNode>>,
    scan_expanded: std::collections::HashSet<String>,
    /// Generation counter for stale scan results (avoid Rust keyword `gen`).
    scan_gen: u64,
    scan_cancel: Arc<AtomicBool>,
    _scan_task: Option<Task<()>>,
}

impl PreviewPanel {
    fn new(
        pane_sel: Entity<PaneSelection>,
        center_shell: Entity<CenterShell>,
        mid_left: Entity<MidColumnPanel>,
        mid_right: Entity<MidColumnPanel>,
        cx: &mut App,
    ) -> Entity<Self> {
        cx.new(|cx| {
            cx.observe(&mid_left, |_, _, cx| cx.notify()).detach();
            cx.observe(&mid_right, |_, _, cx| cx.notify()).detach();
            cx.observe(&center_shell, |_, _, cx| cx.notify()).detach();
            cx.observe(&pane_sel, |_, _, cx| cx.notify()).detach();
            let scan_drive = list_drive_letters()
                .into_iter()
                .next()
                .unwrap_or_else(|| SharedString::from("C:"));
            Self {
                pane_sel,
                center_shell: center_shell.downgrade(),
                mid_left: mid_left.downgrade(),
                mid_right: mid_right.downgrade(),
                focus_handle: cx.focus_handle(),
                tab: 0,
                tab_anim_from: 0,
                tab_anim_epoch: 0,
                track_path: None,
                pdf_page: 1,
                pdf_pages: 1,
                video_secs: 1,
                text_page: 1,
                text_pages: 1,
                media_note: String::new(),
                scan_drive,
                scan_busy: false,
                scan_progress: SharedString::from(""),
                scan_root: None,
                scan_expanded: std::collections::HashSet::new(),
                scan_gen: 0,
                scan_cancel: Arc::new(AtomicBool::new(false)),
                _scan_task: None,
            }
        })
    }

    fn active_selected(&self, cx: &App) -> Option<SharedString> {
        let name = self.pane_sel.read(cx).active.clone();
        let mid = if let Some(center) = self.center_shell.upgrade() {
            center.read(cx).pane_by_id(name.as_ref())
        } else if name.as_ref() == "mid-right" {
            self.mid_right.upgrade()
        } else {
            self.mid_left.upgrade()
        };
        mid.and_then(|m| m.read(cx).selected.clone())
    }

    fn sync_track(&mut self, path_s: &str) {
        if self.track_path.as_deref() != Some(path_s) {
            self.track_path = Some(path_s.to_string());
            self.pdf_page = 1;
            self.video_secs = 1;
            self.text_page = 1;
            self.text_pages = 1;
            self.media_note.clear();
            let pb = PathBuf::from(path_s);
            self.pdf_pages = yazi_preview::pdf_page_count(&pb).unwrap_or(1).max(1);
        }
    }

    fn page_prev(&mut self, cx: &mut Context<Self>) {
        if self.pdf_page > 1 {
            self.pdf_page -= 1;
        }
        if self.text_page > 1 {
            self.text_page -= 1;
        }
        if self.video_secs >= 5 {
            self.video_secs -= 5;
        } else {
            self.video_secs = 0;
        }
        cx.notify();
    }

    fn page_next(&mut self, cx: &mut Context<Self>) {
        if self.pdf_page < self.pdf_pages {
            self.pdf_page += 1;
        } else if yazi_preview::pdftoppm_available() || yazi_preview::mutool_available() {
            self.pdf_page += 1;
            self.pdf_pages = self.pdf_pages.max(self.pdf_page);
        }
        if self.text_page < self.text_pages {
            self.text_page += 1;
        }
        self.video_secs = self.video_secs.saturating_add(5);
        cx.notify();
    }

    fn set_tab(&mut self, ix: u8, cx: &mut Context<Self>) {
        if ix == self.tab {
            return;
        }
        self.tab_anim_from = self.tab;
        self.tab = ix;
        self.tab_anim_epoch = self.tab_anim_epoch.wrapping_add(1);
        if ix == 2 {
            self.ensure_disk_shallow(cx, true);
        }
        cx.notify();
    }

    /// Immediate first-level listing for the disk tab (no deep sizes yet).
    fn ensure_disk_shallow(&mut self, cx: &mut Context<Self>, notify: bool) {
        let root_path = {
            let d = self.scan_drive.as_ref().trim_end_matches(['\\', '/']);
            PathBuf::from(format!("{d}\\"))
        };
        let need = match self.scan_root.as_ref() {
            None => true,
            Some(r) => {
                let rp = r.path.trim_end_matches('\\');
                let want = root_path.to_string_lossy();
                let want = want.trim_end_matches(['\\', '/']);
                !rp.eq_ignore_ascii_case(want)
            }
        };
        if !need {
            return;
        }
        if self.scan_busy {
            self.scan_cancel.store(true, Ordering::SeqCst);
            self.scan_busy = false;
            self.scan_gen = self.scan_gen.wrapping_add(1);
            self._scan_task = None;
        }
        let shallow = scan_disk_shallow(&root_path);
        self.scan_root = Some(Arc::new(shallow));
        self.scan_expanded.clear();
        self.scan_progress = SharedString::from("");
        if notify {
            cx.notify();
        }
    }


    fn start_disk_scan(&mut self, cx: &mut Context<Self>) {
        if self.scan_busy {
            self.scan_cancel.store(true, Ordering::SeqCst);
            self.scan_busy = false;
            self.scan_progress = SharedString::from("已取消");
            self._scan_task = None;
            self.scan_gen = self.scan_gen.wrapping_add(1);
            cx.notify();
            return;
        }
        self.scan_cancel.store(false, Ordering::SeqCst);
        let cancel = self.scan_cancel.clone();
        let drive = self.scan_drive.clone();
        let root_path = {
            let d = drive.as_ref().trim_end_matches(['\\', '/']);
            PathBuf::from(format!("{d}\\"))
        };
        let shallow = scan_disk_shallow(&root_path);
        let dir_paths: Vec<PathBuf> = shallow
            .children
            .iter()
            .filter(|c| c.is_dir && !is_disk_scan_skip_name(&c.name) && !is_disk_scan_skip_name(&c.path))
            .map(|c| PathBuf::from(&c.path))
            .collect();
        let total_dirs = dir_paths.len();
        self.scan_root = Some(Arc::new(shallow));
        self.scan_busy = true;
        self.scan_progress = SharedString::from(format!("扫描中 0/{total_dirs}…"));
        self.scan_expanded.clear();
        self.scan_gen = self.scan_gen.wrapping_add(1);
        let scan_gen = self.scan_gen;
        cx.notify();

        enum DiskScanMsg {
            Progress { label: String },
            Update { path: String, node: DiskScanNode },
            Done,
        }

        self._scan_task = Some(cx.spawn(async move |this, mut cx| {
            let (tx, rx) = std::sync::mpsc::channel::<DiskScanMsg>();
            let cancel_w = cancel.clone();
            let _ = std::thread::Builder::new()
                .name("disk-scan-tree".into())
                .spawn(move || {
                    let n = dir_paths.len();
                    for (i, dir_path) in dir_paths.into_iter().enumerate() {
                        if cancel_w.load(Ordering::SeqCst) {
                            break;
                        }
                        let name = dir_path
                            .file_name()
                            .map(|s| s.to_string_lossy().into_owned())
                            .unwrap_or_else(|| dir_path.to_string_lossy().into_owned());
                        let _ = tx.send(DiskScanMsg::Progress {
                            label: format!("扫描 {name} ({}/{n})…", i + 1),
                        });
                        let mut visited = 0u64;
                        let deep = scan_disk_tree_inner(&dir_path, &mut visited);
                        let path_s = normalize_scan_path(&dir_path);
                        if tx
                            .send(DiskScanMsg::Update {
                                path: path_s,
                                node: deep,
                            })
                            .is_err()
                        {
                            return;
                        }
                    }
                    let _ = tx.send(DiskScanMsg::Done);
                });
            loop {
                match rx.try_recv() {
                    Ok(DiskScanMsg::Progress { label }) => {
                        this.update(cx, |this, cx| {
                            if this.scan_gen == scan_gen {
                                this.scan_progress = SharedString::from(label);
                                cx.notify();
                            }
                        })
                        .ok();
                    }
                    Ok(DiskScanMsg::Update { path, node }) => {
                        this.update(cx, |this, cx| {
                            if this.scan_gen != scan_gen {
                                return;
                            }
                            let Some(root) = this.scan_root.as_ref() else {
                                return;
                            };
                            let mut tree = (**root).clone();
                            if disk_scan_replace_child(&mut tree, &path, node) {
                                disk_scan_recompute(&mut tree);
                                this.scan_root = Some(Arc::new(tree));
                                this.apply_scan_size_to_mids(cx);
                                cx.notify();
                            }
                        })
                        .ok();
                    }
                    Ok(DiskScanMsg::Done) => {
                        this.update(cx, |this, cx| {
                            if this.scan_gen == scan_gen {
                                this.scan_busy = false;
                                if !this.scan_cancel.load(Ordering::SeqCst) {
                                    this.scan_progress = SharedString::from("完成");
                                }
                                this._scan_task = None;
                                this.apply_scan_size_to_mids(cx);
                                cx.notify();
                            }
                        })
                        .ok();
                        break;
                    }
                    Err(std::sync::mpsc::TryRecvError::Empty) => {
                        if cancel.load(Ordering::SeqCst) {
                            this.update(cx, |this, cx| {
                                if this.scan_gen == scan_gen {
                                    this.scan_busy = false;
                                    this.scan_progress = SharedString::from("已取消");
                                    this._scan_task = None;
                                    cx.notify();
                                }
                            })
                            .ok();
                            break;
                        }
                        cx.background_executor()
                            .timer(Duration::from_millis(40))
                            .await;
                    }
                    Err(_) => {
                        this.update(cx, |this, cx| {
                            if this.scan_gen == scan_gen {
                                this.scan_busy = false;
                                this._scan_task = None;
                                cx.notify();
                            }
                        })
                        .ok();
                        break;
                    }
                }
            }
        }));
    }

    fn apply_scan_size_to_mids(&self, cx: &mut Context<Self>) {
        let Some(root) = self.scan_root.as_ref() else {
            return;
        };
        let root_key = root.path.trim_end_matches('\\').to_string();
        let mids: Vec<Entity<MidColumnPanel>> = if let Some(center) = self.center_shell.upgrade() {
            center.read(cx).all_panes()
        } else {
            [&self.mid_left, &self.mid_right]
                .into_iter()
                .filter_map(|w| w.upgrade())
                .collect()
        };
        for mid in mids {
            mid.update(cx, |m, cx| {
                let mid_path = m.path.to_string().replace('/', "\\");
                let mid_key = mid_path.trim_end_matches('\\');
                if mid_key.len() >= root_key.len()
                    && mid_key[..root_key.len()].eq_ignore_ascii_case(&root_key)
                    && (mid_key.len() == root_key.len()
                        || mid_key.as_bytes().get(root_key.len()) == Some(&b'\\'))
                {
                    if let Some(sz) = disk_scan_lookup_size(root, mid_key) {
                        m.folder_bytes = sz;
                        m.folder_bytes_path = mid_path;
                        cx.notify();
                    }
                }
            });
        }
    }

    fn toggle_scan_expand(&mut self, path: String, cx: &mut Context<Self>) {
        if self.scan_expanded.contains(&path) {
            self.scan_expanded.remove(&path);
            cx.notify();
            return;
        }
        self.scan_expanded.insert(path.clone());

        let needs_shallow = self
            .scan_root
            .as_ref()
            .and_then(|r| disk_scan_find(r.as_ref(), &path))
            .map(|n| n.is_dir && n.children.is_empty())
            .unwrap_or(false);

        if needs_shallow {
            let filled = scan_disk_shallow(Path::new(&path));
            if let Some(root) = self.scan_root.as_ref() {
                let mut tree = (**root).clone();
                if disk_scan_replace_child(&mut tree, &path, filled) {
                    disk_scan_recompute(&mut tree);
                    self.scan_root = Some(Arc::new(tree));
                }
            }
            cx.notify();

            let path_deep = path.clone();
            let cancel = self.scan_cancel.clone();
            let scan_gen = self.scan_gen;
            cx.spawn(async move |this, mut cx| {
                let (tx, rx) = std::sync::mpsc::channel::<Option<DiskScanNode>>();
                let path_t = path_deep.clone();
                let cancel_w = cancel.clone();
                let _ = std::thread::Builder::new()
                    .name("disk-scan-expand".into())
                    .spawn(move || {
                        if cancel_w.load(Ordering::SeqCst) {
                            let _ = tx.send(None);
                            return;
                        }
                        let mut visited = 0u64;
                        let deep = scan_disk_tree_inner(Path::new(&path_t), &mut visited);
                        let _ = tx.send(Some(deep));
                    });
                let deep = loop {
                    match rx.try_recv() {
                        Ok(v) => break v,
                        Err(std::sync::mpsc::TryRecvError::Empty) => {
                            cx.background_executor()
                                .timer(Duration::from_millis(40))
                                .await;
                        }
                        Err(_) => break None,
                    }
                };
                let Some(deep) = deep else {
                    return;
                };
                this.update(cx, |this, cx| {
                    if this.scan_gen != scan_gen {
                        return;
                    }
                    let Some(root) = this.scan_root.as_ref() else {
                        return;
                    };
                    let mut tree = (**root).clone();
                    if disk_scan_replace_child(&mut tree, &path_deep, deep) {
                        disk_scan_recompute(&mut tree);
                        this.scan_root = Some(Arc::new(tree));
                        this.apply_scan_size_to_mids(cx);
                        cx.notify();
                    }
                })
                .ok();
            })
            .detach();
        } else {
            cx.notify();
        }
    }

    fn active_mid_weak(&self, cx: &App) -> WeakEntity<MidColumnPanel> {
        let name = self.pane_sel.read(cx).active.clone();
        if let Some(center) = self.center_shell.upgrade() {
            if let Some(m) = center.read(cx).pane_by_id(name.as_ref()) {
                return m.downgrade();
            }
        }
        if name.as_ref() == "mid-right" {
            self.mid_right.clone()
        } else {
            self.mid_left.clone()
        }
    }
}

impl EventEmitter<PanelEvent> for PreviewPanel {}
impl Focusable for PreviewPanel {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}
impl BasePanel for PreviewPanel {
    fn panel_name(&self) -> &'static str {
        "preview"
    }
    fn closable(&self, _: &App) -> bool { false }
    fn zoomable(&self, _: &App) -> bool { false }
}
impl Panel for PreviewPanel {
    fn title(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        SharedString::from("预览")
    }
    fn zoom_control(&self, _: &App) -> Option<gpui_kit::component::dock::PanelControl> {
        None
    }
    fn inner_padding(&self, _: &App) -> bool { false }
    fn title_bar(&self, _: &App) -> bool { false }
}
impl Render for PreviewPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let border = cx.theme().border;
        let muted = cx.theme().muted_foreground;
        let mono = cx.theme().mono_font_family.clone();
        let mono_details = mono.clone();
        let selected = self.active_selected(cx).map(|s| s.to_string());
        let body: AnyElement = if let Some(path_s) = selected {
            let path = {
                let p = PathBuf::from(&path_s);
                std::fs::canonicalize(&p).unwrap_or(p)
            };
            if path.is_dir() {
                div()
                    .size_full()
                    .flex()
                    .flex_col()
                    .p_2()
                    .gap_2()
                    .child(div().text_sm().text_color(muted).child("文件夹"))
                    .child(div().text_xs().font_family(mono).child(path_s))
                    .into_any_element()
            } else {
                let class = yazi_preview::classify_name(&path_s);
                match class {
                    yazi_preview::PreviewClass::Image => {
                        if yazi_preview::image_exceeds_bound(&path) {
                            summary_preview(
                                "图片",
                                &path_s,
                                &yazi_preview::image_bound_message(&path),
                                muted,
                                mono,
                            )
                        } else {
                            div()
                                .size_full()
                                .flex()
                                .flex_col()
                                .p_2()
                                .gap_2()
                                .child(div().text_xs().text_color(muted).truncate().child(path_s.clone()))
                                .child(
                                    div()
                                        .flex_1()
                                        .min_h_0()
                                        .flex()
                                        .items_center()
                                        .justify_center()
                                        .child(img(path).object_fit(ObjectFit::Contain).max_w_full().max_h_full()),
                                )
                                .into_any_element()
                        }
                    }
                    yazi_preview::PreviewClass::Text => {
                        self.sync_track(&path_s);
                        let is_md = yazi_preview::is_markdown_name(&path_s);
                        let full = match yazi_preview::read_text_preview(&path, yazi_preview::MAX_TEXT_BYTES) {
                            Ok((text, trunc)) => {
                                if trunc { format!("{text}\n\n…(已截断)") } else { text }
                            }
                            Err(e) => e,
                        };
                        let (page_body, total) = yazi_preview::text_page_slice(&full, self.text_page);
                        self.text_pages = total;
                        if self.text_page > total {
                            self.text_page = total;
                        }
                        let page = self.text_page;
                        let body_el = if is_md {
                            // Full CommonMark-ish render via kit TextView (bold, hr, lists, …).
                            TextView::markdown(
                                SharedString::from(format!("preview-md-{path_s}")),
                                SharedString::from(page_body.clone()),
                            )
                            .into_any_element()
                        } else {
                            div().child(page_body).into_any_element()
                        };
                        div()
                            .size_full()
                            .flex()
                            .flex_col()
                            .p_2()
                            .gap_1()
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_2()
                                    .child(div().text_xs().text_color(muted).truncate().child(path_s))
                                    .child(
                                        div()
                                            .text_xs()
                                            .text_color(muted)
                                            .child(format!(
                                                "{}页 {page}/{total}  ([/])",
                                                if is_md { "Markdown" } else { "文本" }
                                            )),
                                    ),
                            )
                            .child(
                                div()
                                    .id("preview-text")
                                    .flex_1()
                                    .min_h_0()
                                    .overflow_y_scrollbar()
                                    .text_xs()
                                    .when(!is_md, |d| d.font_family(mono))
                                    .child(body_el),
                            )
                            .into_any_element()
                    }
                    yazi_preview::PreviewClass::Pdf => {
                        self.sync_track(&path_s);
                        let page = self.pdf_page;
                        let pages = self.pdf_pages;
                        let (cli_img, note) = yazi_preview::pdf_preview_image(&path, page);
                        self.media_note = note.clone();
                        let thumb = cli_img.or_else(|| {
                            if page <= 1 {
                                win_thumb::shell_thumb_png_opt(&path)
                            } else {
                                None
                            }
                        });
                        let thumb_ok = thumb.is_some();
                        let mut summary = yazi_preview::read_pdf_summary_for_preview(&path, thumb_ok)
                            .unwrap_or_else(|e| e);
                        if !note.is_empty() {
                            summary.push_str(&format!("\n{note}"));
                        }
                        let has_cli = yazi_preview::pdftoppm_available() || yazi_preview::mutool_available();
                        media_preview_with_toolbar(
                            "PDF",
                            &path_s,
                            &summary,
                            thumb,
                            muted,
                            mono.clone(),
                            format!("页 {page}/{pages}"),
                            page > 1,
                            has_cli,
                            cx,
                        )
                    }
                    yazi_preview::PreviewClass::Video => {
                        self.sync_track(&path_s);
                        let secs = self.video_secs;
                        let (cli_img, note) = yazi_preview::video_preview_image(&path, secs);
                        self.media_note = note.clone();
                        let thumb = cli_img.or_else(|| win_thumb::shell_thumb_png_opt(&path));
                        let thumb_ok = thumb.is_some();
                        let mut summary = yazi_preview::read_video_summary_for_preview(&path, thumb_ok)
                            .unwrap_or_else(|e| e);
                        if !note.is_empty() {
                            summary.push_str(&format!("\n{note}"));
                        }
                        let has_cli = yazi_preview::ffmpeg_available();
                        media_preview_with_toolbar(
                            "媒体",
                            &path_s,
                            &summary,
                            thumb,
                            muted,
                            mono.clone(),
                            format!("时间 {secs}s"),
                            secs > 0,
                            has_cli,
                            cx,
                        )
                    }
                    yazi_preview::PreviewClass::Archive => {
                        match yazi_preview::read_archive_tree(&path) {
                            Ok((header, entries)) => {
                                let entry_rows: Vec<_> = entries
                                    .into_iter()
                                    .enumerate()
                                    .map(|(i, name)| {
                                        let trunc = if name.chars().count() > 72 {
                                            format!("{}…", name.chars().take(72).collect::<String>())
                                        } else {
                                            name
                                        };
                                        div()
                                            .id(format!("zip-ent-{i}"))
                                            .w_full()
                                            .text_xs()
                                            .font_family(mono.clone())
                                            .text_color(muted)
                                            .child(trunc)
                                    })
                                    .collect();
                                div()
                                    .size_full()
                                    .flex()
                                    .flex_col()
                                    .p_2()
                                    .gap_1()
                                    .child(div().text_xs().text_color(muted).truncate().child(path_s))
                                    .child(
                                        div()
                                            .text_xs()
                                            .font_family(mono.clone())
                                            .child(header),
                                    )
                                    .child(
                                        div()
                                            .id("preview-archive-tree")
                                            .flex_1()
                                            .min_h_0()
                                            .overflow_y_scrollbar()
                                            .flex()
                                            .flex_col()
                                            .gap_0()
                                            .children(entry_rows),
                                    )
                                    .into_any_element()
                            }
                            Err(e) => summary_preview("压缩包", &path_s, &e, muted, mono),
                        }
                    }
                    yazi_preview::PreviewClass::Office => {
                        let thumb = win_thumb::shell_thumb_png_opt(&path);
                        let mut summary = yazi_preview::read_office_summary(&path).unwrap_or_else(|e| e);
                        if thumb.is_some() {
                            summary.push_str("\n\n已显示系统缩略图预览。");
                        }
                        thumb_or_summary_preview("Office", &path, &path_s, &summary, thumb, muted, mono)
                    }
                    yazi_preview::PreviewClass::Font => {
                        let summary = yazi_preview::read_font_summary(&path).unwrap_or_else(|e| e);
                        summary_preview("字体", &path_s, &summary, muted, mono)
                    }
                    yazi_preview::PreviewClass::Other => {
                        let thumb = win_thumb::shell_thumb_png_opt(&path);
                        if let Some(thumb_path) = thumb {
                            thumb_or_summary_preview(
                                "其他",
                                &path,
                                &path_s,
                                "系统缩略图预览。Enter /「打开」可用关联程序查看。",
                                Some(thumb_path),
                                muted,
                                mono,
                            )
                        } else {
                            div()
                                .size_full()
                                .flex()
                                .flex_col()
                                .p_2()
                                .gap_2()
                                .child(div().text_sm().text_color(muted).child("暂无预览"))
                                .child(div().text_xs().font_family(mono).child(path_s))
                                .into_any_element()
                        }
                    },
                }
            }
        } else {
            div()
                .size_full()
                .flex()
                .items_center()
                .justify_center()
                .p_2()
                .text_sm()
                .text_color(muted)
                .child("选择一个文件")
                .into_any_element()
        };


        let tab = self.tab;
        let tab_bg = tab_bar_bg(cx);
        let preview_body: AnyElement = body;

        let parent_body: AnyElement = {
            let mid = self.active_mid_weak(cx);
            let current = mid
                .upgrade()
                .map(|m| m.read(cx).path.to_string())
                .unwrap_or_else(|| "C:\\".into());
            let parent = PathBuf::from(&current)
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| PathBuf::from(&current));
            let entries = list_dir_entries(parent.to_string_lossy().as_ref(), "", true, true);
            let mid_nav = mid.clone();
            div()
                .id("right-parent-body")
                .flex_1()
                .min_h_0()
                .overflow_y_scrollbar()
                .p_1()
                .flex()
                .flex_col()
                .items_start()
                .w_full()
                .on_mouse_down(
                    MouseButton::Right,
                    {
                        let parent_dir = parent.clone();
                        move |_, _, _cx| {
                            let (sx, sy) = win_shell_menu::cursor_pos();
                            let _ = win_shell_menu::show_shell_background_menu(&parent_dir, sx, sy);
                        }
                    },
                )
                .children(entries.into_iter().enumerate().map(|(i, e)| {
                    let full = e.full.clone();
                    let full_icon = e.full.clone();
                    let mid_nav = mid_nav.clone();
                    let is_dir = e.is_dir;
                    div()
                        .id(format!("right-parent-row-{i}"))
                        .w_full()
                        .h(FILE_ROW_HEIGHT)
                        .flex_shrink_0()
                        .px_1()
                        .flex()
                        .items_center()
                        .justify_start()
                        .gap_2()
                        .hover(|s| s.bg(pane_hover_bg(cx)))
                        .cursor_default()
                        .child(file_row_icon(&full_icon, is_dir))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .text_sm()
                                .truncate()
                                .child(e.name),
                        )
                        .on_mouse_down(MouseButton::Right, |_, _, cx| {
                            cx.stop_propagation();
                        })
                        .on_click(move |_, _, cx| {
                            if let Some(mid) = mid_nav.upgrade() {
                                mid.update(cx, |panel, cx| {
                                    panel.navigate_to(full.clone(), cx);
                                });
                            }
                        })
                }))
                .into_any_element()
        };

        if tab == 2 && self.scan_root.is_none() {
            self.ensure_disk_shallow(cx, false);
        }

        let disk_body: AnyElement = {
            let _ = window; // dropdown_menu captures window via listener_for below
            let entity = cx.entity();
            let labeled = list_drives_labeled();
            let scan_drive = self.scan_drive.clone();
            let scan_busy = self.scan_busy;
            let scan_progress = self.scan_progress.clone();
            let scan_root = self.scan_root.clone();
            let scan_expanded = self.scan_expanded.clone();
            let drive_display = labeled
                .iter()
                .find(|(l, _)| l.as_ref() == scan_drive.as_ref())
                .map(|(_, d)| d.clone())
                .unwrap_or_else(|| scan_drive.clone());
            let drive_letter_for_icon = scan_drive.clone();
            let labeled_menu = labeled.clone();
            let entity_menu = entity.clone();

            // Bordered chrome is flex_1 so the control fills up to the scan icon.
            let picker = div()
                .id("disk-scan-drive-chrome")
                .flex_1()
                .min_w_0()
                .h(px(26.))
                .border_1()
                .border_color(border)
                .rounded(px(4.))
                .bg(pane_surface_bg(cx))
                .overflow_hidden()
                .child(
                    Button::new("disk-scan-drive-pick")
                        .custom(
                            ButtonCustomVariant::new(cx)
                                .color(cx.theme().background)
                                .hover(pane_hover_bg(cx))
                                .active(pane_hover_bg(cx))
                                .foreground(cx.theme().foreground),
                        )
                        .rounded(px(3.))
                        .px_2()
                        .h(px(24.))
                        .w_full()
                        .child(file_row_icon(
                            &format!("{}\\", drive_letter_for_icon.trim_end_matches(['\\', '/'])),
                            true,
                        ))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .text_xs()
                                .truncate()
                                .child(drive_display),
                        )
                        .child(
                            Icon::new(IconName::ChevronRight)
                                .w(px(12.))
                                .h(px(12.))
                                .text_color(muted)
                                .rotate(radians(std::f32::consts::FRAC_PI_2)),
                        )
                        .cursor_default()
                        .dropdown_menu(move |menu, window, _cx| {
                            let mut menu = menu;
                            for (letter, display) in labeled_menu.clone() {
                                let letter2 = letter.clone();
                                let letter_icon = letter.clone();
                                let display2 = display.clone();
                                let entity = entity_menu.clone();
                                menu = menu.item(
                                    PopupMenuItem::element(move |_, _| {
                                        div()
                                            .flex()
                                            .items_center()
                                            .gap_2()
                                            .child(file_row_icon(
                                                &format!(
                                                    "{}\\",
                                                    letter_icon.trim_end_matches(['\\', '/'])
                                                ),
                                                true,
                                            ))
                                            .child(div().text_sm().child(display2.clone()))
                                    })
                                    .on_click(window.listener_for(&entity, move |this, _, _, cx| {
                                        this.scan_drive = letter2.clone();
                                        this.scan_root = None;
                                        this.ensure_disk_shallow(cx, true);
                                        cx.notify();
                                    })),
                                );
                            }
                            menu
                        }),
                );

            let scan_tip = if scan_busy {
                "点击取消扫描"
            } else {
                "扫描磁盘空间构成"
            };
            // Plain div hit target — Button was squeezing the SVG into a flat strip.
            let scan_btn = div()
                .id("disk-scan-start")
                .flex_shrink_0()
                .w(px(28.))
                .h(px(26.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(4.))
                .cursor_pointer()
                .hover(|s| s.bg(pane_hover_bg(cx)))
                .when(scan_busy, |d| d.bg(pane_hover_bg(cx)).opacity(0.85))
                .tooltip({
                    let tip = SharedString::from(scan_tip);
                    move |window, cx| Tooltip::new(tip.clone()).build(window, cx)
                })
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(|this, _, _, cx| {
                        cx.stop_propagation();
                        this.start_disk_scan(cx);
                    }),
                )
                .child(
                    Icon::default()
                        .data(DEVICE_DESKTOP_SEARCH_SVG)
                        .w(px(16.))
                        .h(px(16.))
                        .flex_shrink_0()
                        .text_color(if scan_busy {
                            cx.theme().foreground
                        } else {
                            muted
                        }),
                );


            let tree_body: AnyElement = if let Some(root) = scan_root {
                let rows = disk_scan_visible_rows(root.as_ref(), &scan_expanded);
                div()
                    .id("disk-scan-tree")
                    .flex_1()
                    .min_h_0()
                    .w_full()
                    .overflow_y_scrollbar()
                    .flex()
                    .flex_col()
                    .children(rows.into_iter().enumerate().map(|(ri, (depth, path_k, name, size, is_dir, parent_size))| {
                        let pct = (size as f64 / parent_size.max(1) as f64) * 100.0;
                        let expanded = scan_expanded.contains(&path_k);
                        let path_toggle = path_k.clone();
                        // Depth 0 (root) and depth 1 (first level) flush left like pane rows;
                        // deeper levels indent from there.
                        let indent = px(14.0 * depth.saturating_sub(1) as f32);
                        let chev = if is_dir && depth > 0 {
                            let mut ic = Icon::new(IconName::ChevronRight)
                                .w(px(12.))
                                .h(px(12.))
                                .text_color(muted);
                            if expanded {
                                ic = ic.rotate(radians(std::f32::consts::FRAC_PI_2));
                            }
                            div()
                                .w(px(16.))
                                .flex_shrink_0()
                                .flex()
                                .items_center()
                                .justify_center()
                                .child(ic)
                                .into_any_element()
                        } else if depth > 0 {
                            div().w(px(16.)).flex_shrink_0().into_any_element()
                        } else {
                            // Root: no chevron gutter so first level lines up with pane padding.
                            div().w(px(0.)).flex_shrink_0().into_any_element()
                        };
                        let row = div()
                            .id(format!("disk-scan-row-{ri}"))
                            .w_full()
                            .h(px(27.))
                            .flex_shrink_0()
                            .flex()
                            .items_center()
                            .gap_1()
                            .px_1()
                            .hover(|s| s.bg(pane_hover_bg(cx)))
                            .cursor_default()
                            .child(div().w(indent).flex_shrink_0())
                            .child(chev)
                            .child(file_row_icon(&path_k, is_dir))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .text_xs()
                                    .truncate()
                                    .child(SharedString::from(name)),
                            )
                            .child(
                                div()
                                    .w(px(72.))
                                    .min_w(px(56.))
                                    .flex_shrink_0()
                                    .flex()
                                    .items_center()
                                    .justify_end()
                                    .pr(px(4.))
                                    .text_xs()
                                    .font_family(mono_details.clone())
                                    .text_color(muted)
                                    .child(
                                        div()
                                            .flex_shrink_0()
                                            .whitespace_nowrap()
                                            .child(SharedString::from(format_bytes_compact(size))),
                                    ),
                            )
                            .child(
                                div()
                                    .w(px(40.))
                                    .flex_shrink_0()
                                    .flex()
                                    .items_center()
                                    .justify_end()
                                    .pr(px(4.))
                                    .text_xs()
                                    .text_color(muted)
                                    .child(
                                        div()
                                            .flex_shrink_0()
                                            .whitespace_nowrap()
                                            .child(SharedString::from(format!("{pct:.0}%"))),
                                    ),
                            );
                        if is_dir {
                            row.on_click(cx.listener(move |this, _, _, cx| {
                                this.toggle_scan_expand(path_toggle.clone(), cx);
                            }))
                            .into_any_element()
                        } else {
                            row.into_any_element()
                        }
                    }))
                    .into_any_element()
            } else if scan_busy {
                div()
                    .id("disk-scan-busy-empty")
                    .flex_1()
                    .min_h_0()
                    .w_full()
                    .p_2()
                    .text_xs()
                    .text_color(muted)
                    .child(if scan_progress.is_empty() {
                        SharedString::from("扫描中…")
                    } else {
                        scan_progress.clone()
                    })
                    .into_any_element()
            } else {
                div()
                    .id("disk-scan-empty")
                    .flex_1()
                    .min_h_0()
                    .w_full()
                    .p_2()
                    .text_xs()
                    .text_color(muted)
                    .child("选盘后应列出第一层目录；若为空请换盘或检查权限。点右侧图标扫描大小")
                    .into_any_element()
            };

            div()
                .id("right-disk-body")
                .flex_1()
                .min_h_0()
                .w_full()
                .flex()
                .flex_col()
                .child(
                    div()
                        .id("disk-scan-toolbar")
                        .flex_shrink_0()
                        .h(PATH_BAR_HEIGHT)
                        .px_1()
                        .gap(px(2.))
                        .w_full()
                        .flex()
                        .items_center()
                        .child(picker)
                        .child(scan_btn),
                )
                .when(!scan_progress.is_empty(), |col| {
                    col.child(
                        div()
                            .id("disk-scan-progress")
                            .flex_shrink_0()
                            .w_full()
                            .px_2()
                            .pb_1()
                            .text_xs()
                            .text_color(muted)
                            .child(scan_progress.clone()),
                    )
                })
                .child(tree_body)
                .into_any_element()
        };

        let body_el = match tab {
            1 => parent_body,
            2 => disk_body,
            _ => preview_body,
        };

        let from = self.tab_anim_from as f32;
        let to = tab as f32;
        let epoch = self.tab_anim_epoch;
        let n_tabs = 3.0_f32;

        div()
            .size_full()
            .flex()
            .flex_col()
            .child(
                div()
                    .id("right-dock-tabs")
                    .h(PATH_BAR_HEIGHT)
                    .w_full()
                    .flex_shrink_0()
                    .relative()
                    .flex()
                    .items_center()
                    .bg(tab_bg)
                    .border_b_1()
                    .border_color(border)
                    .cursor_default()
                    .child(
                        div()
                            .id("right-dock-underline-row")
                            .w_full()
                            .h_full()
                            .flex()
                            .items_center()
                            .children(
                                [("预览", 0u8), ("父级", 1u8), ("磁盘", 2u8)]
                                    .into_iter()
                                    .map(|(lab, ix)| {
                                        div()
                                            .id(format!("right-tab-{ix}"))
                                            .flex_1()
                                            .h_full()
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .cursor_default()
                                            .text_sm()
                                            .when(tab == ix, |d| d.bg(appendix_tab_selected_bg(cx)))
                                            .hover(|s| s.bg(appendix_tab_hover_bg(cx)))
                                            .child(lab)
                                            .on_mouse_down(
                                                MouseButton::Left,
                                                cx.listener(move |this, _, _, cx| {
                                                    cx.stop_propagation();
                                                    this.set_tab(ix, cx);
                                                }),
                                            )
                                    }),
                            ),
                    )
.child(
                        div()
                            .id(("right-ul", epoch))
                            .absolute()
                            .bottom_0()
                            .h(TAB_UNDERLINE_H)
                            .bg(tab_underline_color(cx))
                            .w(relative(1.0 / n_tabs))
                            .left(relative(to / n_tabs))
                            .cursor_default()
                            .with_animation(
                                ("right-dock-ul-slide", epoch),
                                Animation::new(Duration::from_millis(180)).with_easing(|d| {
                                    let d = d.clamp(0., 1.);
                                    if d < 0.5 {
                                        4. * d * d * d
                                    } else {
                                        1. - (-2. * d + 2.).powi(3) / 2.
                                    }
                                }),
                                move |this, delta| {
                                    let pos = from + (to - from) * delta;
                                    this.left(relative(pos / n_tabs))
                                },
                            ),
                    ),
            )
                        .child({
                let details_path = self.active_selected(cx).map(|s| s.to_string());
                if tab == 0 {
                    div()
                        .flex_1()
                        .min_h_0()
                        .flex()
                        .flex_col()
                        .child(div().flex_1().min_h_0().child(body_el))
                        .child(preview_details_footer(
                            details_path.as_deref(),
                            muted,
                            mono_details,
                            border,
                        ))
                        .into_any_element()
                } else {
                    // Must be a flex column so disk/parent bodies' flex_1 tree can take remaining height.
                    div()
                        .flex_1()
                        .min_h_0()
                        .w_full()
                        .flex()
                        .flex_col()
                        .child(body_el)
                        .into_any_element()
                }
            })
    }
}




fn media_preview_with_toolbar(
    kind: &str,
    path_s: &str,
    summary: &str,
    thumb: Option<std::path::PathBuf>,
    muted: Hsla,
    mono: SharedString,
    label: String,
    can_prev: bool,
    can_next: bool,
    cx: &mut Context<PreviewPanel>,
) -> AnyElement {
    let toolbar = div()
        .w_full()
        .flex()
        .items_center()
        .gap_1()
        .flex_shrink_0()
        .child(div().text_xs().text_color(muted).child(format!("{kind} · {label}")))
        .child(div().flex_1())
        .child(
            Button::new("preview-page-prev")
                .ghost()
                .xsmall()
                .label("上一页")
                .when(!can_prev, |b| b.text_color(muted))
                .when(can_prev, |b| {
                    b.on_click(cx.listener(|this, _, _, cx| this.page_prev(cx)))
                }),
        )
        .child(
            Button::new("preview-page-next")
                .ghost()
                .xsmall()
                .label("下一页")
                .when(!can_next, |b| b.text_color(muted))
                .when(can_next, |b| {
                    b.on_click(cx.listener(|this, _, _, cx| this.page_next(cx)))
                }),
        );
    if let Some(thumb_path) = thumb {
        div()
            .size_full()
            .flex()
            .flex_col()
            .p_2()
            .gap_1()
            .child(div().text_xs().text_color(muted).truncate().child(path_s.to_string()))
            .child(toolbar)
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(img(thumb_path).object_fit(ObjectFit::Contain).max_w_full().max_h_full()),
            )
            .child(
                div()
                    .id("preview-media-sum")
                    .max_h(px(120.))
                    .overflow_y_scrollbar()
                    .text_xs()
                    .font_family(mono)
                    .text_color(muted)
                    .child(summary.to_string()),
            )
            .into_any_element()
    } else {
        div()
            .size_full()
            .flex()
            .flex_col()
            .p_2()
            .gap_1()
            .child(div().text_xs().text_color(muted).truncate().child(path_s.to_string()))
            .child(toolbar)
            .child(
                div()
                    .id("preview-media-text")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scrollbar()
                    .text_xs()
                    .font_family(mono)
                    .child(summary.to_string()),
            )
            .into_any_element()
    }
}

fn thumb_or_summary_preview(
    kind: &str,
    _path: &std::path::Path,
    path_s: &str,
    summary: &str,
    thumb: Option<std::path::PathBuf>,
    muted: Hsla,
    mono: SharedString,
) -> AnyElement {
    if let Some(thumb_path) = thumb {
        return div()
            .size_full()
            .flex()
            .flex_col()
            .p_2()
            .gap_2()
            .child(div().text_xs().text_color(muted).truncate().child(path_s.to_string()))
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .flex()
                    .items_center()
                    .justify_center()
                    .child(
                        img(thumb_path)
                            .object_fit(ObjectFit::Contain)
                            .max_w_full()
                            .max_h_full(),
                    ),
            )
            .child(
                div()
                    .id(format!("preview-thumb-meta-{kind}"))
                    .max_h(px(120.))
                    .overflow_y_scrollbar()
                    .text_xs()
                    .font_family(mono)
                    .text_color(muted)
                    .child(summary.to_string()),
            )
            .into_any_element();
    }
    summary_preview(kind, path_s, summary, muted, mono)
}

fn summary_preview(
    kind: &str,
    path: &str,
    summary: &str,
    muted: Hsla,
    mono: SharedString,
) -> AnyElement {
    div()
        .size_full()
        .flex()
        .flex_col()
        .p_2()
        .gap_2()
        .child(div().text_sm().child(format!("{kind} 摘要")))
        .child(div().text_xs().text_color(muted).truncate().child(path.to_string()))
        .child(
            div()
                .id(format!("preview-summary-{kind}"))
                .flex_1()
                .min_h_0()
                .overflow_y_scrollbar()
                .text_xs()
                .font_family(mono)
                .child(summary.to_string()),
        )
        .into_any_element()
}


/// Sibling folders under the parent of `segment_target` (Windows path ending with `\`).
fn list_sibling_dirs(segment_target: &str) -> Vec<(SharedString, String)> {
    let pb = PathBuf::from(segment_target.trim_end_matches(['\\', '/']));
    let Some(parent) = pb.parent() else {
        return Vec::new();
    };
    let Ok(rd) = std::fs::read_dir(parent) else {
        return Vec::new();
    };
    let mut out: Vec<(SharedString, String)> = Vec::new();
    for ent in rd.flatten() {
        let Ok(ft) = ent.file_type() else { continue };
        if !ft.is_dir() {
            continue;
        }
        let name = ent.file_name().to_string_lossy().to_string();
        if name == "." || name == ".." {
            continue;
        }
        let full = ent.path();
        let mut target = full.to_string_lossy().replace('/', "\\");
        if !target.ends_with('\\') {
            target.push('\\');
        }
        out.push((SharedString::from(name), target));
    }
    out.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    out
}

fn path_breadcrumb_segments(path: &str) -> Vec<(SharedString, String)> {
    let normalized = path.replace('/', "\\");
    let trimmed = normalized.trim_end_matches('\\');
    if trimmed.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let (drive, rest) = if trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':' {
        let drive = trimmed[..2].to_string();
        let rest = trimmed[2..].trim_start_matches('\\');
        (drive, rest)
    } else {
        return vec![(SharedString::from(trimmed), format!("{}\\", trimmed))];
    };
    let mut acc = format!("{}\\", drive);
    out.push((SharedString::from(drive), acc.clone()));
    if !rest.is_empty() {
        for part in rest.split('\\').filter(|s| !s.is_empty()) {
            acc.push_str(part);
            acc.push('\\');
            out.push((SharedString::from(part.to_string()), acc.clone()));
        }
    }
    out
}


/// Split file name into stem + ext for F2 rename MVP.
/// Dirs and dotfile-only names (`.gitignore`) keep full name (no ext).
fn split_rename_stem_ext(name: &str, is_dir: bool) -> (String, Option<String>) {
    if is_dir {
        return (name.to_string(), None);
    }
    if name.starts_with('.') && name.matches('.').count() == 1 {
        return (name.to_string(), None);
    }
    if let Some(dot) = name.rfind('.') {
        if dot > 0 && dot + 1 < name.len() {
            return (name[..dot].to_string(), Some(name[dot + 1..].to_string()));
        }
    }
    (name.to_string(), None)
}

/// Drag payload for list column-separator resize (matches gpui-component Table).
#[derive(Clone)]
struct ColResizeDrag {
    entity: EntityId,
    ix: u8,
    start_x: f32,
    start_w: f32,
}

impl Render for ColResizeDrag {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        Empty
    }
}

pub struct MidColumnPanel {
    name: SharedString,
    drive: SharedString,
    path: SharedString,
    drives: Vec<SharedString>,
    selected: Option<SharedString>,
    selected_set: Vec<SharedString>,
    range_anchor: Option<SharedString>,
    filter: String,
    show_hidden: bool,
    sort_dir_first: bool,
    /// yazi linemode: none/size/mtime/permissions/owner/all
    linemode: String,
    /// 0=name 1=size 2=mtime 3=kind
    sort_col: u8,
    sort_asc: bool,
    /// Browser-like folder history for Back/Forward toolbar.
    nav_back: Vec<SharedString>,
    nav_fwd: Vec<SharedString>,
    /// Resizable list column widths (pixels).
    col_w_name: f32,
    col_w_size: f32,
    col_w_mtime: f32,
    col_w_kind: f32,
    /// Dragging column separator: (boundary_ix 0..2, start_mouse_x, start_width).
    col_drag: Option<(u8, f32, f32)>,
    /// Inline rename: path being renamed + draft name (kept in sync with rename_input).
    renaming_path: Option<SharedString>,
    rename_draft: String,
    rename_original: String,
    /// Extension without leading dot when renaming a file with ext; None for dirs/dotfiles.
    rename_ext: Option<String>,
    /// Stem is visually selected; first printable key replaces stem.
    rename_stem_selected: bool,
    /// Real text field while renaming (IME / typing / Enter / blur).
    rename_input: Option<Entity<InputState>>,
    /// When false, Input Blur must not commit (Esc cancel).
    rename_commit_on_blur: bool,
    pane_sel: Entity<PaneSelection>,
    focus_handle: FocusHandle,
    /// Poll fingerprint for auto-refresh.
    fs_fingerprint: u64,
    /// Visual mode (v): j/k extends selection from visual_anchor.
    visual_mode: bool,
    visual_anchor: Option<SharedString>,
    /// Inline filter bar focused ( / or Ctrl+G ).
    filter_focused: bool,
    /// Find needle (separate from filter); n/N / F3 jump selection.
    find_query: String,
    find_focused: bool,
    /// Native dir watch generation (Windows) — optional.
    dir_watch_gen: u64,
    /// Single-click opens (from app settings).
    single_click_open: bool,
    /// Use Windows shell context menu (true) or custom PopupMenu.
    menu_system: bool,
    /// When settings float is open — skip row tooltips (bleed).
    suppress_tooltips: bool,
    /// Weak handle so send-to-* can reload the left dock after writing settings.
    left_dock: Option<WeakEntity<crate::left_dock::LeftDockShell>>,
    /// Weak handle for pane/layout verbs (add/close/equalize/toggle docks).
    workspace: Option<WeakEntity<StoryWorkspace>>,
    custom_menu_items: Vec<app_settings::MenuItem>,
    /// Optional selection highlight override (0xRRGGBB).
    selection_rgb: Option<u32>,
    /// Cross-pane background drop: copy (default) or move.
    cross_pane_copy: bool,
    /// Path-bar chevron whose dropdown is open (button id); rotates `>` / ChevronRight down.
    open_path_menu: Option<SharedString>,
    /// Breadcrumb blank → editable full path (paste + Enter).
    path_editing: bool,
    /// True while Enter is committing — ignore Blur cancel.
    path_edit_submitting: bool,
    path_edit_backup: String,
    path_edit_input: Option<Entity<InputState>>,
    /// Selection "breathe" flash after jumping from search hit.
    selection_pulse: bool,
    selection_pulse_gen: u64,
    _selection_pulse_task: Option<Task<()>>,
    /// Explorer-style: click already-selected item → select_one on mouse_up if no drag.
    pending_sel_click: Option<SharedString>,
    /// Cached recursive folder size — status bar must not re-list.
    folder_bytes: u64,
    sel_bytes: u64,
    /// Path that `folder_bytes` / scan corresponds to.
    folder_bytes_path: String,
    folder_bytes_gen: u64,
    _folder_bytes_task: Option<Task<()>>,
}

impl MidColumnPanel {
    fn new(name: impl Into<SharedString>, pane_sel: Entity<PaneSelection>, cx: &mut App) -> Entity<Self> {
        let name = name.into();
        let drives = list_drive_letters();
        let drive = drives
            .first()
            .cloned()
            .unwrap_or_else(|| SharedString::from("C:"));
        let path = SharedString::from(format!("{}\\", drive));
        cx.new(|cx| Self {
            name,
            drive,
            path,
            drives,
            selected: None,
            selected_set: Vec::new(),
            range_anchor: None,
            filter: String::new(),
            show_hidden: {
                let c = yazi_cfg::load_yazi_config();
                c.show_hidden
            },
            sort_dir_first: {
                let c = yazi_cfg::load_yazi_config();
                c.sort_dir_first
            },
            linemode: {
                let c = yazi_cfg::load_yazi_config();
                c.linemode.clone()
            },
            sort_col: {
                let c = yazi_cfg::load_yazi_config();
                yazi_cfg::sort_col_from_by(&c.sort_by)
            },
            sort_asc: {
                let c = yazi_cfg::load_yazi_config();
                yazi_cfg::sort_asc_from_cfg(&c.sort_by, c.sort_reverse)
            },
            nav_back: Vec::new(),
            nav_fwd: Vec::new(),
            col_w_name: 160.,
            col_w_size: 88.,
            col_w_mtime: 132.,
            col_w_kind: 64.,
            col_drag: None,
            renaming_path: None,
            rename_draft: String::new(),
            rename_original: String::new(),
            rename_ext: None,
            rename_stem_selected: false,
            rename_input: None,
            rename_commit_on_blur: false,
            pane_sel,
            focus_handle: cx.focus_handle(),
            fs_fingerprint: 0,
            visual_mode: false,
            visual_anchor: None,
            filter_focused: false,
            find_query: String::new(),
            find_focused: false,
            dir_watch_gen: 0,
            single_click_open: false,
            menu_system: false,
            left_dock: None,
            workspace: None,
            suppress_tooltips: false,
            custom_menu_items: Vec::new(),
            selection_rgb: None,
            cross_pane_copy: true,
            open_path_menu: None,
            path_editing: false,
            path_edit_submitting: false,
            path_edit_backup: String::new(),
            path_edit_input: None,
            selection_pulse: false,
            selection_pulse_gen: 0,
            _selection_pulse_task: None,
            pending_sel_click: None,
            folder_bytes: 0,
            sel_bytes: 0,
            folder_bytes_path: String::new(),
            folder_bytes_gen: 0,
            _folder_bytes_task: None,
        })
    }

    fn begin_path_edit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let cur = self.path.to_string();
        self.path_editing = true;
        self.path_edit_backup = cur.clone();
        if self.path_edit_input.is_none() {
            let input = cx.new(|cx| InputState::new(window, cx));
            cx.subscribe(&input, |this, _input, event: &InputEvent, cx| {
                match event {
                    InputEvent::PressEnter { .. } => {
                        this.path_edit_submitting = true;
                        this.commit_path_edit(cx);
                        this.path_edit_submitting = false;
                    }
                    InputEvent::Blur => {
                        if this.path_editing && !this.path_edit_submitting {
                            this.cancel_path_edit(cx);
                        }
                    }
                    _ => {}
                }
            })
            .detach();
            self.path_edit_input = Some(input);
        }
        if let Some(ref input) = self.path_edit_input {
            let v = cur;
            input.update(cx, |s, cx| {
                s.set_value(v, window, cx);
                s.select_all(window, cx);
            });
            input.read(cx).focus_handle(cx).focus(window, cx);
        }
        cx.notify();
    }

    fn cancel_path_edit(&mut self, cx: &mut Context<Self>) {
        self.path_editing = false;
        self.path_edit_backup.clear();
        cx.notify();
    }

    /// Parse path-bar draft → local PathBuf.
    /// Accepts `file:` URLs (strip + percent-decode), quotes, `/` separators, bare drives.
    /// Returns None for empty / http(s)/ftp/mailto so submit never panics.
    fn normalize_path_edit_draft(draft: &str) -> Option<PathBuf> {
        let raw = draft.trim().trim_matches(|c| c == '"' || c == '\'');
        if raw.is_empty() {
            return None;
        }
        let low = raw.to_ascii_lowercase();
        if low.starts_with("http://")
            || low.starts_with("https://")
            || low.starts_with("ftp://")
            || low.starts_with("mailto:")
        {
            return None;
        }
        let mut s = strip_file_url_to_path(raw)?;
        s = s.replace('/', "\\");
        // Windows drive roots: "D:" / "D:foo" → "D:\" / "D:\foo"
        let bytes = s.as_bytes();
        if bytes.len() >= 2 && bytes[1] == b':' {
            if bytes.len() == 2 {
                s.push('\\');
            } else if bytes[2] != b'\\' {
                s.insert(2, '\\');
            }
        }
        if s.is_empty() {
            return None;
        }
        Some(PathBuf::from(s))
    }

    fn commit_path_edit(&mut self, cx: &mut Context<Self>) {
        let draft = self
            .path_edit_input
            .as_ref()
            .map(|i| i.read(cx).value().to_string())
            .unwrap_or_default();
        let Some(pb) = Self::normalize_path_edit_draft(&draft) else {
            let trimmed = draft.trim();
            let msg = if trimmed.is_empty() {
                "路径无效：为空".to_string()
            } else {
                format!("路径无效：不支持的地址 ({trimmed})")
            };
            // Never MessageBoxW on the GPUI thread (modal freeze → exit).
            self.pane_sel.update(cx, |sel, cx| {
                sel.shell_op_status = Some(SharedString::from(msg));
                cx.notify();
            });
            cx.notify();
            return;
        };
        let display = pb.to_string_lossy().to_string();
        if pb.is_dir() || pb.is_file() {
            // navigate_to already: dir → open; file → parent + select.
            self.path_editing = false;
            self.path_edit_backup.clear();
            self.navigate_to(display, cx);
            return;
        }
        self.pane_sel.update(cx, |sel, cx| {
            sel.shell_op_status =
                Some(SharedString::from(format!("路径无效：不存在 ({display})")));
            cx.notify();
        });
        cx.notify();
    }

    fn begin_inline_rename(&mut self, path: SharedString, window: &mut Window, cx: &mut Context<Self>) {
        let pb = PathBuf::from(path.as_ref());
        let name = pb
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string());
        let is_dir = pb.is_dir();
        let (stem, ext) = split_rename_stem_ext(&name, is_dir);
        self.renaming_path = Some(path.clone());
        self.rename_original = name.clone();
        // Keep full name in the input; select stem only (Explorer-like).
        self.rename_draft = name.clone();
        self.rename_ext = ext.clone();
        self.rename_stem_selected = false;
        self.rename_commit_on_blur = true;
        self.select_one(path, cx);

        if self.rename_input.is_none() {
            let input = cx.new(|cx| InputState::new(window, cx));
            cx.subscribe(&input, |this, input, event: &InputEvent, cx| {
                match event {
                    InputEvent::Change => {
                        this.rename_draft = input.read(cx).value().to_string();
                    }
                    InputEvent::PressEnter { .. } => {
                        this.apply_inline_rename(cx);
                    }
                    InputEvent::Blur => {
                        if this.rename_commit_on_blur && this.renaming_path.is_some() {
                            this.apply_inline_rename(cx);
                        }
                    }
                    _ => {}
                }
            })
            .detach();
            self.rename_input = Some(input);
        }
        if let Some(ref input) = self.rename_input {
            let name_for_input = name.clone();
            // set_selected_range uses UTF-8 byte offsets.
            let stem_bytes = stem.len();
            let select_stem = ext.is_some();
            input.update(cx, |s, cx| {
                s.set_value(name_for_input, window, cx);
                if select_stem {
                    s.set_selected_range(0..stem_bytes, cx);
                } else {
                    s.select_all(window, cx);
                }
            });
            input.read(cx).focus_handle(cx).focus(window, cx);
        }
        cx.notify();
    }

    fn cancel_inline_rename(&mut self, cx: &mut Context<Self>) {
        self.rename_commit_on_blur = false;
        self.renaming_path = None;
        self.rename_draft.clear();
        self.rename_original.clear();
        self.rename_ext = None;
        self.rename_stem_selected = false;
        cx.notify();
    }

    fn rename_final_name(&self) -> String {
        // Input holds the full file/folder name (including extension).
        self.rename_draft.trim().to_string()
    }

    fn apply_inline_rename(&mut self, cx: &mut Context<Self>) {
        let Some(old_path) = self.renaming_path.clone() else {
            return;
        };
        if let Some(ref input) = self.rename_input {
            self.rename_draft = input.read(cx).value().to_string();
        }
        self.rename_commit_on_blur = false;
        let draft = self.rename_final_name();
        if draft.is_empty() || draft == self.rename_original {
            self.cancel_inline_rename(cx);
            return;
        }
        let old = PathBuf::from(old_path.as_ref());
        let Some(parent) = old.parent() else {
            self.cancel_inline_rename(cx);
            return;
        };
        let dest = parent.join(&draft);
        if dest.exists() {
            cx.notify();
            return;
        }
        match std::fs::rename(&old, &dest) {
            Ok(()) => {
                let new_s = SharedString::from(dest.to_string_lossy().to_string());
                self.renaming_path = None;
                self.rename_draft.clear();
                self.rename_original.clear();
                self.rename_ext = None;
                self.rename_stem_selected = false;
                self.select_one(new_s, cx);
            }
            Err(_) => {
                cx.notify();
            }
        }
    }

    fn append_rename_char(&mut self, ch: &str, cx: &mut Context<Self>) {
        if self.renaming_path.is_none() {
            return;
        }
        if ch == "\x08" {
            if self.rename_stem_selected {
                self.rename_draft.clear();
                self.rename_stem_selected = false;
            } else {
                self.rename_draft.pop();
            }
        } else {
            let printable: String = ch.chars().filter(|c| !c.is_control()).collect();
            if printable.is_empty() {
                return;
            }
            if self.rename_stem_selected {
                self.rename_draft = printable;
                self.rename_stem_selected = false;
            } else {
                self.rename_draft.push_str(&printable);
            }
        }
        cx.notify();
    }

    fn select_one(&mut self, path: SharedString, cx: &mut Context<Self>) {
        self.selected = Some(path.clone());
        self.selected_set = vec![path];
        cx.notify();
    }

    /// Brighten selection twice (on-off-on-off) so the jumped-to row is obvious.
    fn start_selection_pulse(&mut self, cx: &mut Context<Self>) {
        self.selection_pulse_gen = self.selection_pulse_gen.wrapping_add(1);
        let pulse_id = self.selection_pulse_gen;
        self.selection_pulse = true;
        cx.notify();
        self._selection_pulse_task = Some(cx.spawn(async move |this, mut cx| {
            // Three bright flashes: bright → dim × 3, then settle off pulse tint.
            for step in 0..6u32 {
                cx.background_executor()
                    .timer(Duration::from_millis(140))
                    .await;
                this.update(cx, |this, cx| {
                    if this.selection_pulse_gen != pulse_id {
                        return;
                    }
                    // even steps: dim; odd: bright again (steps 1,3 = 2nd/3rd flash; start was 1st)
                    this.selection_pulse = step % 2 == 1 && step < 5;
                    if step >= 5 {
                        this.selection_pulse = false;
                    }
                    cx.notify();
                })
                .ok();
            }
        }));
    }

    fn toggle_select(&mut self, path: SharedString, cx: &mut Context<Self>) {
        if let Some(i) = self.selected_set.iter().position(|p| p == &path) {
            self.selected_set.remove(i);
            self.selected = self.selected_set.last().cloned();
        } else {
            self.selected_set.push(path.clone());
            self.selected = Some(path);
        }
        cx.notify();
    }


    fn select_range_to(&mut self, path: SharedString, cx: &mut Context<Self>) {
        let mut entries = list_dir_entries(self.path.as_str(), &self.filter, self.show_hidden, self.sort_dir_first);
        sort_entries(&mut entries, self.sort_col, self.sort_asc, self.sort_dir_first);
        let paths: Vec<SharedString> = entries
            .iter()
            .map(|e| SharedString::from(e.full.clone()))
            .collect();
        let anchor = self.range_anchor.clone().or_else(|| self.selected.clone());
        let Some(anchor) = anchor else {
            self.select_one(path, cx);
            self.range_anchor = self.selected.clone();
            return;
        };
        let ia = paths.iter().position(|p| p == &anchor);
        let ib = paths.iter().position(|p| p == &path);
        if let (Some(a), Some(b)) = (ia, ib) {
            let (lo, hi) = if a <= b { (a, b) } else { (b, a) };
            self.selected_set = paths[lo..=hi].to_vec();
            self.selected = Some(path);
            if self.range_anchor.is_none() {
                self.range_anchor = Some(anchor);
            }
            cx.notify();
        } else {
            self.select_one(path, cx);
            self.range_anchor = self.selected.clone();
        }
    }

    fn select_all_visible(&mut self, cx: &mut Context<Self>) {
        let mut entries = list_dir_entries(self.path.as_str(), &self.filter, self.show_hidden, self.sort_dir_first);
        sort_entries(&mut entries, self.sort_col, self.sort_asc, self.sort_dir_first);
        self.selected_set = entries.iter().map(|e| SharedString::from(e.full.clone())).collect();
        self.selected = self.selected_set.first().cloned();
        cx.notify();
    }

    fn toggle_visual_mode(&mut self, cx: &mut Context<Self>) {
        self.visual_mode = !self.visual_mode;
        if self.visual_mode {
            self.visual_anchor = self.selected.clone().or_else(|| self.range_anchor.clone());
            if let Some(a) = self.visual_anchor.clone() {
                self.range_anchor = Some(a);
            }
        } else {
            self.visual_anchor = None;
        }
        cx.notify();
    }

    fn clear_visual_mode(&mut self, cx: &mut Context<Self>) {
        if self.visual_mode || self.filter_focused || self.find_focused {
            self.visual_mode = false;
            self.visual_anchor = None;
            if self.filter_focused {
                self.filter_focused = false;
            }
            if self.find_focused {
                self.find_focused = false;
            }
            cx.notify();
        }
    }

    fn focus_filter(&mut self, cx: &mut Context<Self>) {
        self.find_focused = false;
        self.filter_focused = true;
        cx.notify();
    }

    fn clear_filter(&mut self, cx: &mut Context<Self>) {
        self.filter.clear();
        self.filter_focused = false;
        self.refresh(cx);
    }

    fn append_filter_char(&mut self, ch: &str, cx: &mut Context<Self>) {
        if !self.filter_focused {
            return;
        }
        if ch == "\x08" || ch == "\u{8}" || ch == "Backspace" {
            self.filter.pop();
        } else {
            for c in ch.chars() {
                if !c.is_control() {
                    self.filter.push(c);
                }
            }
        }
        self.refresh(cx);
    }

    fn focus_find(&mut self, cx: &mut Context<Self>) {
        self.filter_focused = false;
        self.find_focused = true;
        cx.notify();
    }

    fn clear_find(&mut self, cx: &mut Context<Self>) {
        self.find_query.clear();
        self.find_focused = false;
        cx.notify();
    }

    fn append_find_char(&mut self, ch: &str, cx: &mut Context<Self>) {
        if !self.find_focused {
            return;
        }
        if ch == "\x08" || ch == "\u{8}" || ch == "Backspace" {
            self.find_query.pop();
        } else {
            for c in ch.chars() {
                if !c.is_control() {
                    self.find_query.push(c);
                }
            }
        }
        cx.notify();
    }

    /// Move selection to next/prev entry whose name contains find_query (case-insensitive).
    fn find_arrow(&mut self, forward: bool, cx: &mut Context<Self>) {
        let needle = self.find_query.trim().to_lowercase();
        if needle.is_empty() {
            return;
        }
        let mut entries = list_dir_entries(self.path.as_str(), &self.filter, self.show_hidden, self.sort_dir_first);
        sort_entries(&mut entries, self.sort_col, self.sort_asc, self.sort_dir_first);
        if entries.is_empty() {
            return;
        }
        let cur = self
            .selected
            .as_ref()
            .and_then(|s| entries.iter().position(|e| e.full == s.as_ref()))
            .unwrap_or(0);
        let n = entries.len();
        for step in 1..=n {
            let i = if forward {
                (cur + step) % n
            } else {
                (cur + n - (step % n)) % n
            };
            let name = PathBuf::from(&entries[i].full)
                .file_name()
                .map(|s| s.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if name.contains(&needle) {
                let path = SharedString::from(entries[i].full.clone());
                self.range_anchor = Some(path.clone());
                self.select_one(path, cx);
                return;
            }
        }
    }


    fn extract_archive_at(&mut self, path: PathBuf, cx: &mut Context<Self>) {
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext != "zip" {
            let msg = if matches!(ext.as_str(), "7z" | "rar" | "tar" | "gz" | "tgz") {
                format!("暂不支持 .{ext} 解压（仅 .zip 可通过 Expand-Archive）；请用系统菜单或 7-Zip")
            } else {
                format!("不是可解压的归档: {}", path.display())
            };
            self.pane_sel.update(cx, |sel, cx| {
                sel.shell_op_status = Some(SharedString::from(msg));
                cx.notify();
            });
            return;
        }
        let dest = path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(path.file_stem().unwrap_or_default());
        let src_s = path.to_string_lossy().replace("'", "''");
        let dest_s = dest.to_string_lossy().replace("'", "''");
        let ps = format!(
            "Expand-Archive -LiteralPath '{src_s}' -DestinationPath '{dest_s}' -Force"
        );
        let r = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
            .status();
        match r {
            Ok(st) if st.success() => {
                self.pane_sel.update(cx, |sel, cx| {
                    sel.shell_op_status = Some(SharedString::from(format!(
                        "已解压到 {}",
                        dest.display()
                    )));
                    sel.pending_refresh_mids = true;
                    cx.notify();
                });
                self.refresh(cx);
            }
            Ok(st) => {
                self.pane_sel.update(cx, |sel, cx| {
                    sel.shell_op_status = Some(SharedString::from(format!(
                        "解压失败 (exit {st})"
                    )));
                    cx.notify();
                });
            }
            Err(e) => {
                self.pane_sel.update(cx, |sel, cx| {
                    sel.shell_op_status = Some(SharedString::from(format!("解压启动失败: {e}")));
                    cx.notify();
                });
            }
        }
    }

    fn try_accept_file_drop(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let onto = self.name.clone();
        let pane_dest = PathBuf::from(self.path.as_ref());
        // Capture before take_drop/clear_drag so click-without-drag can collapse multi-select.
        let was_dragging = self.pane_sel.read(cx).dragging;
        let pending_click = self.pending_sel_click.take();
        // Default move/cut; hold Ctrl to copy (overrides settings cross-pane mode).
        let cross_copy = window.modifiers().control || self.pane_sel.read(cx).drag_copy;
        let dropped = self
            .pane_sel
            .update(cx, |sel, cx| sel.take_drop(onto, cross_copy, cx));
        if let Some((paths, dest_hint, is_move)) = dropped {
            let dest_dir = if dest_hint.as_os_str().is_empty() {
                pane_dest
            } else {
                dest_hint
            };
            let kind_label = if is_move { "移动" } else { "复制" };
            self.pane_sel.update(cx, |sel, cx| {
                sel.set_shell_op_status(format!("正在{kind_label}…"), cx);
            });
            self.activate(cx);
            // Never SHFileOperation on the GPUI thread (UAC freezes UI).
            let rx = if is_move {
                win_clipboard::shell_move_async(paths, dest_dir)
            } else {
                win_clipboard::shell_copy_async(paths, dest_dir)
            };
            let kind_label = kind_label.to_string();
            cx.spawn(async move |this, mut cx| {
                let result = loop {
                    match rx.try_recv() {
                        Ok(r) => break r,
                        Err(std::sync::mpsc::TryRecvError::Empty) => {
                            cx.background_executor()
                                .timer(Duration::from_millis(40))
                                .await;
                        }
                        Err(_) => break Err("已中断".into()),
                    }
                };
                this.update(cx, |this, cx| {
                    match result {
                        Ok(()) => {
                            this.fs_fingerprint = this.fs_fingerprint.wrapping_add(1);
                            this.pane_sel.update(cx, |sel, cx| {
                                sel.set_shell_op_status(format!("{kind_label}完成"), cx);
                                sel.request_refresh_mids(cx);
                            });
                        }
                        Err(e) => {
                            let msg = if e.contains("取消") || e.contains("aborted") || e.contains("Aborted") {
                                "已取消".to_string()
                            } else {
                                format!("{kind_label}失败: {e}")
                            };
                            this.pane_sel.update(cx, |sel, cx| {
                                sel.set_shell_op_status(msg, cx);
                            });
                            eprintln!("[pane-drop] {e}");
                        }
                    }
                    cx.notify();
                })
                .ok();
            })
            .detach();
        } else {
            self.pane_sel.update(cx, |sel, cx| sel.clear_drag(cx));
        }
        // Explorer: mouse_up on already-selected item with no drag → only that item selected.
        if !was_dragging {
            if let Some(path) = pending_click {
                if self.selected_set.len() > 1
                    && self
                        .selected_set
                        .iter()
                        .any(|s| s.as_ref() == path.as_ref())
                {
                    self.range_anchor = Some(path.clone());
                    self.select_one(path, cx);
                }
            }
        }
    }

    fn activate(&mut self, cx: &mut Context<Self>) {
        let name = self.name.clone();
        self.pane_sel.update(cx, |sel, cx| sel.set_active(name, cx));
    }

    fn open_path(&mut self, path: String, is_dir: bool, cx: &mut Context<Self>) {
        if is_dir {
            self.navigate_to(path, cx);
        } else {
            self.selected = Some(SharedString::from(path.clone()));
            cx.notify();
            #[cfg(target_os = "windows")]
            {
                let _ = std::process::Command::new("cmd")
                    .args(["/C", "start", "", &path])
                    .spawn();
            }
        }
    }

    fn set_drive(&mut self, drive: SharedString, cx: &mut Context<Self>) {
        let next = SharedString::from(format!("{}\\", drive));
        self.push_nav_history_if_changed(&next);
        self.drive = drive.clone();
        self.path = next;
        self.selected = None;
        self.selected_set.clear();
        self.range_anchor = None;
        self.fs_fingerprint = 0;
        self.kick_folder_bytes_scan(cx);
        cx.notify();
    }

    fn path_key(path: &str) -> String {
        path.trim_end_matches(['\\', '/']).to_ascii_lowercase()
    }

    fn push_nav_history_if_changed(&mut self, next: &SharedString) {
        let cur = self.path.clone();
        if Self::path_key(cur.as_str()) == Self::path_key(next.as_str()) {
            return;
        }
        if self.nav_back.last().map(|p| Self::path_key(p.as_str())) != Some(Self::path_key(cur.as_str())) {
            self.nav_back.push(cur);
        }
        self.nav_fwd.clear();
    }

    fn apply_path_no_history(&mut self, path: SharedString, cx: &mut Context<Self>) {
        let pb = PathBuf::from(path.as_str());
        let drive = pb
            .components()
            .next()
            .map(|c| {
                let s = c.as_os_str().to_string_lossy().to_string();
                if s.ends_with(':') {
                    s
                } else if let Some(ch) = s.chars().next() {
                    format!("{}:", ch)
                } else {
                    "C:".into()
                }
            })
            .unwrap_or_else(|| "C:".into());
        self.drive = SharedString::from(drive);
        let mut s = path.to_string();
        if PathBuf::from(&s).is_dir() && !s.ends_with('\\') && !s.ends_with('/') {
            s.push('\\');
        }
        self.path = SharedString::from(s);
        self.selected = None;
        self.selected_set.clear();
        self.range_anchor = None;
        self.fs_fingerprint = 0;
        cx.notify();
    }

    fn go_back(&mut self, cx: &mut Context<Self>) {
        let Some(prev) = self.nav_back.pop() else {
            return;
        };
        let cur = self.path.clone();
        self.nav_fwd.push(cur);
        self.apply_path_no_history(prev, cx);
    }

    fn go_forward(&mut self, cx: &mut Context<Self>) {
        let Some(next) = self.nav_fwd.pop() else {
            return;
        };
        let cur = self.path.clone();
        if self.nav_back.last().map(|p| Self::path_key(p.as_str())) != Some(Self::path_key(cur.as_str())) {
            self.nav_back.push(cur);
        }
        self.apply_path_no_history(next, cx);
    }

    /// Best-effort status (mid panel has no chrome bar; no-op / future hook).
    fn set_status(&mut self, _msg: impl Into<SharedString>, _cx: &mut Context<Self>) {}

    pub fn navigate_to(&mut self, path: impl Into<String>, cx: &mut Context<Self>) {
        let path = path.into();
        let pb = PathBuf::from(&path);
        let drive = pb
            .components()
            .next()
            .map(|c| {
                let s = c.as_os_str().to_string_lossy().to_string();
                if s.ends_with(':') {
                    s
                } else if let Some(ch) = s.chars().next() {
                    format!("{}:", ch)
                } else {
                    "C:".into()
                }
            })
            .unwrap_or_else(|| "C:".into());
        self.drive = SharedString::from(drive);
        let mut s = if pb.is_dir() || path.ends_with('\\') || path.ends_with('/') {
            pb.to_string_lossy().to_string()
        } else if let Some(parent) = pb.parent() {
            parent.to_string_lossy().to_string()
        } else {
            path.clone()
        };
        if PathBuf::from(&s).is_dir() && !s.ends_with('\\') && !s.ends_with('/') {
            s.push('\\');
        }
        let new_path = SharedString::from(s);
        let same = Self::path_key(self.path.as_str()) == Self::path_key(new_path.as_str());
        if same {
            // Tab switch (or re-nav) with same folder: keep selection highlight memory.
            if pb.is_file() {
                self.selected = Some(SharedString::from(path));
            }
            cx.notify();
            return;
        }
        self.push_nav_history_if_changed(&new_path);
        yazi_frecency::record_visit(new_path.as_ref());
        if let Err(err) = yazi_vfs::probe_local(Path::new(new_path.as_ref())) {
            self.pane_sel.update(cx, |sel, cx| {
                sel.shell_op_status = Some(SharedString::from(err.status_line()));
                cx.notify();
            });
        }
        if pb.is_file() {
            self.selected = Some(SharedString::from(path));
            self.selected_set.clear();
            self.range_anchor = None;
        } else {
            self.selected = None;
            self.selected_set.clear();
            self.range_anchor = None;
        }
        self.path = new_path;
        self.fs_fingerprint = 0;
        self.kick_folder_bytes_scan(cx);
        cx.notify();
    }

    fn go_up(&mut self, cx: &mut Context<Self>) {
        let pb = PathBuf::from(self.path.as_str());
        if let Some(parent) = pb.parent() {
            if !parent.as_os_str().is_empty() {
                self.navigate_to(parent.to_string_lossy().to_string(), cx);
            }
        }
    }

    fn refresh(&mut self, cx: &mut Context<Self>) {
        // Force re-scan even if path unchanged.
        self.folder_bytes_path.clear();
        self.kick_folder_bytes_scan(cx);
        cx.notify();
    }

    /// Background recursive size for status bar (dirs are 0 in shallow list).
    fn kick_folder_bytes_scan(&mut self, cx: &mut Context<Self>) {
        let path = self.path.to_string();
        if self.folder_bytes_path == path {
            // Already scanning or done for this path.
            return;
        }
        self.folder_bytes_gen = self.folder_bytes_gen.wrapping_add(1);
        let scan_gen = self.folder_bytes_gen;
        self.folder_bytes_path = path.clone();
        self.folder_bytes = 0;
        let path_bg = PathBuf::from(&path);
        self._folder_bytes_task = Some(cx.spawn(async move |this, mut cx| {
            let (tx, rx) = std::sync::mpsc::channel::<u64>();
            let _ = std::thread::Builder::new()
                .name("folder-bytes".into())
                .spawn(move || {
                    let total = dir_size_recursive(&path_bg);
                    let _ = tx.send(total);
                });
            let total = loop {
                match rx.try_recv() {
                    Ok(t) => break t,
                    Err(std::sync::mpsc::TryRecvError::Empty) => {
                        cx.background_executor()
                            .timer(Duration::from_millis(40))
                            .await;
                    }
                    Err(_) => break 0u64,
                }
            };
            this.update(cx, |this, cx| {
                if this.folder_bytes_gen == scan_gen {
                    this.folder_bytes = total;
                    this._folder_bytes_task = None;
                    cx.notify();
                }
            })
            .ok();
        }));
    }
}

impl EventEmitter<PanelEvent> for MidColumnPanel {}

impl Focusable for MidColumnPanel {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl BasePanel for MidColumnPanel {
    fn panel_name(&self) -> &'static str {
        "mid-column"
    }

    fn closable(&self, _: &App) -> bool {
        false
    }

    fn zoomable(&self, _: &App) -> bool {
        false
    }
}

impl Panel for MidColumnPanel {
    fn title(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        SharedString::from("")
    }

    fn zoom_control(&self, _: &App) -> Option<gpui_kit::component::dock::PanelControl> {
        None
    }

    fn inner_padding(&self, _: &App) -> bool {
        false
    }

    fn title_bar(&self, _: &App) -> bool {
        false
    }
}

impl Render for MidColumnPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let border = cx.theme().border;
        let muted = cx.theme().muted_foreground;
        let menu_fill: Hsla = rgb(0x222222).into();
        // First paint / external path change: start recursive size scan.
        if self.folder_bytes_path != self.path.as_str() {
            self.kick_folder_bytes_scan(cx);
        }
        let path = self.path.clone();
        let path_editing = self.path_editing;
        let path_edit_input = self.path_edit_input.clone();
        let segments = path_breadcrumb_segments(path.as_str());
        let active = self.pane_sel.read(cx).is_active(self.name.as_ref());
        let at_root = is_drive_root(path.as_str());
        // Path bar: border_b only (no active black fill).

        div()
            .flex()
            .flex_col()
            .size_full()
            .min_w_0()
            .min_h_0()
            .overflow_hidden()
            .bg(pane_surface_bg(cx))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    if this.path_editing {
                        this.cancel_path_edit(cx);
                    }
                    this.activate(cx);
                }),
            )
            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, window, cx| {
                let x = f32::from(event.position.x);
                let y = f32::from(event.position.y);
                let copy = window.modifiers().control;
                this.pane_sel.update(cx, |sel, cx| {
                    sel.set_drag_copy(copy, cx);
                    sel.update_file_drag(x, y, cx);
                });
                let Some((ix, start_x, start_w)) = this.col_drag else {
                    return;
                };
                let dx = x - start_x;
                let new_w = (start_w + dx).max(if ix == 0 { 80. } else { 40. });
                match ix {
                    0 => this.col_w_name = new_w,
                    1 => this.col_w_size = new_w,
                    2 => this.col_w_mtime = new_w,
                    _ => this.col_w_kind = new_w,
                }
                cx.notify();
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _event: &MouseUpEvent, window, cx| {
                    if this.col_drag.take().is_some() {
                        cx.notify();
                    }
                    this.try_accept_file_drop(window, cx);
                }),
            )
            .child({
                let _drives = self.drives.clone();
                let entity = cx.entity().clone();
                let tab_bg = tab_bar_bg(cx);
                // Root drive segment + interactive `>` drive picker; remaining crumbs normal.
                let mut crumb_segments = segments;
                let root = if crumb_segments.is_empty() {
                    None
                } else {
                    Some(crumb_segments.remove(0))
                };
                // Fit path to estimated pane width (window shrink → drop leading folders).
                // Dual-pane center ≈ viewport − left dock − right dock, then halved.
                let win_w: f32 = window.viewport_size().width.into();
                let pane_est = ((win_w - 410.0) * 0.5).clamp(96.0, 2400.0);
                // text_sm ≈ 7–8px/glyph; reserve drive + chevrons + blank hit + chrome.
                let budget_chars = (((pane_est - 64.0) / 7.5).floor() as usize).max(8);
                let seg_chars = |segs: &[(SharedString, String)]| -> usize {
                    segs.iter().fold(0usize, |acc, (lab, _)| {
                        acc.saturating_add(lab.chars().count().saturating_add(3))
                    })
                };
                let mut ellipsis = false;
                // Always collapse from the left until under budget (keep ≥1 folder when possible).
                while crumb_segments.len() > 1 && seg_chars(&crumb_segments) > budget_chars {
                    crumb_segments.remove(0);
                    ellipsis = true;
                }
                // Last label still too long (narrow pane / long name): trim with … for display only.
                if let Some((lab, target)) = crumb_segments.last().cloned() {
                    let other = seg_chars(&crumb_segments[..crumb_segments.len().saturating_sub(1)]);
                    let room = budget_chars.saturating_sub(other.saturating_add(3)).max(4);
                    let n = lab.chars().count();
                    if n > room {
                        let trimmed: String = lab
                            .chars()
                            .take(room.saturating_sub(1))
                            .collect::<String>()
                            + "…";
                        let last = crumb_segments.len() - 1;
                        crumb_segments[last] = (SharedString::from(trimmed), target);
                    }
                }
                div()
                    .id(format!("path-bar-{}", self.name))
                    .h(PATH_BAR_HEIGHT)
                    .flex_shrink_0()
                    .overflow_hidden()
                    .w_full()
                    .flex()
                    .items_center()
                    .gap_0()
                    .bg(tab_bg)
                    .border_b_1()
                    .border_color(border)
                    .min_w_0()
                    .px_2()
                    .on_mouse_up(
                        MouseButton::Left,
                        cx.listener(|this, _, window, cx| {
                            this.try_accept_file_drop(window, cx);
                        }),
                    )
                    .when(path_editing, |bar| {
                        let rin = path_edit_input.clone();
                        bar.child(
                            div()
                                .id(format!("path-edit-{}", self.name))
                                .flex_1()
                                .min_w_0()
                                .h_full()
                                .px_1()
                                .flex()
                                .items_center()
                                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                .children(rin.map(|rin| {
                                    // In-place path edit: no Input chrome; selection highlights text.
                                    Input::new(&rin)
                                        .appearance(false)
                                        .bordered(false)
                                        .focus_bordered(false)
                                        .px_0()
                                        .w_full()
                                })),
                        )
                    })
                    .when(!path_editing, |bar| {
                        bar.child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .h_full()
                            .flex()
                            .items_center()
                            .overflow_x_hidden()
                            .gap(px(0.))
                            .children({
                                let mut row: Vec<AnyElement> = Vec::new();
                                let crumb_hov = crumb_hover_bg(cx);
                                let pad = px(CRUMB_PAD_X);
                                // Path bar: abutting hover rects (gap 0); small CRUMB_PAD_X keeps ~1 glyph between edges.
                                // Drive `>` is the Button itself (no outer click-eating wrapper) so menu opens on first click.
                                if let Some((drive_lab, drive_target)) = root {
                                    let target_root = drive_target.clone();
                                    row.push(
                                        div()
                                            .id(format!("path-drive-label-{}", self.name))
                                            .flex()
                                            .flex_shrink_0()
                                            .h(px(20.)) // match Button XSmall h_5 / path-seg hover height
                                            .items_center()
                                            .justify_center()
                                            .px(pad)
                                            .py(px(1.))
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(crumb_hov))
                                            .text_sm()
                                            .child(drive_lab)
                                            .on_mouse_down(MouseButton::Right, {
                                                let target_menu = drive_target.clone();
                                                move |_, _, cx| {
                                                    cx.stop_propagation();
                                                    let mut root_s = target_menu.replace('/', "\\");
                                                    if !root_s.ends_with('\\') {
                                                        root_s.push('\\');
                                                    }
                                                    let root = PathBuf::from(root_s);
                                                    let (sx, sy) = win_shell_menu::cursor_pos();
                                                    let _ = win_shell_menu::show_shell_context_menu(&[root], sx, sy);
                                                }
                                            })
                                            .on_click(cx.listener(move |this, _, _, cx| {
                                                this.activate(cx);
                                                this.navigate_to(target_root.clone(), cx);
                                            }))
                                            .into_any_element(),
                                    );
                                    let entity_m = entity.clone();
                                    let crumb_hov_btn = crumb_hov;
                                    let labeled = list_drives_labeled();
                                    let drive_btn_id = SharedString::from(format!("path-drive-pick-{}", self.name));
                                    let drive_open = self.open_path_menu.as_ref() == Some(&drive_btn_id);
                                    let drive_entity = entity.clone();
                                    let drive_btn_id2 = drive_btn_id.clone();
                                    let drive_chev = {
                                        let mut ic = Icon::new(IconName::ChevronRight)
                                            .w(px(10.))
                                            .h(px(10.))
                                            .text_color(cx.theme().muted_foreground);
                                        if drive_open {
                                            ic = ic.rotate(radians(std::f32::consts::FRAC_PI_2));
                                        }
                                        ic
                                    };
                                    row.push(
                                        Button::new(drive_btn_id.clone())
                                            .custom(
                                                ButtonCustomVariant::new(cx)
                                                    .color(cx.theme().transparent)
                                                    .hover(crumb_hov_btn)
                                                    .active(crumb_hov_btn)
                                                    .foreground(cx.theme().muted_foreground),
                                            )
                                            .with_size(Size::XSmall)
                                            .compact()
                                            .rounded(px(4.))
                                            .h(px(20.)) // equal hover height with path-seg / drive label
                                            .px(pad)
                                            .py(px(1.))
                                            .icon(drive_chev)
                                            .tooltip("选择磁盘")
                                            .cursor_default()
                                            .dropdown_menu(move |menu, window, _cx| {
                                                let mut menu = menu;
                                                for (letter, display) in labeled.clone() {
                                                    let letter2 = letter.clone();
                                                    let entity = entity_m.clone();
                                                    menu = menu.item(
                                                        PopupMenuItem::new(display.to_string()).on_click(
                                                            window.listener_for(
                                                                &entity,
                                                                move |this, _, _, cx| {
                                                                    this.set_drive(letter2.clone(), cx);
                                                                },
                                                            ),
                                                        ),
                                                    );
                                                }
                                                menu
                                            })
                                            .on_open_change(move |open, _window, cx| {
                                                drive_entity.update(cx, |this, cx| {
                                                    if *open {
                                                        this.open_path_menu = Some(drive_btn_id2.clone());
                                                    } else if this.open_path_menu.as_ref() == Some(&drive_btn_id2) {
                                                        this.open_path_menu = None;
                                                    }
                                                    cx.notify();
                                                });
                                            })
                                            .into_any_element(),
                                    );
                                }
                                if ellipsis {
                                    // Left-contiguous Win style: drive > ... > last folders
                                    row.push(
                                        div()
                                            .id(format!("path-ellipsis-{}", self.name))
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .flex_shrink_0()
                                            .px(pad)
                                            .py(px(1.))
                                            .text_sm()
                                            .text_color(cx.theme().muted_foreground)
                                            .child("...")
                                            .into_any_element(),
                                    );
                                    row.push(
                                        div()
                                            .id(format!("path-ellipsis-chev-{}", self.name))
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .flex_shrink_0()
                                            .px(pad)
                                            .py(px(1.))
                                            .child(
                                                Icon::new(IconName::ChevronRight)
                                                    .w(px(10.))
                                                    .h(px(10.))
                                                    .text_color(cx.theme().muted_foreground),
                                            )
                                            .into_any_element(),
                                    );
                                }
                                // Each path segment, then a `>` menu of that segment's siblings.
                                // Trailing `>` after the last folder lists its siblings too.
                                let seg_list: Vec<(SharedString, String)> = crumb_segments;
                                for (si, (label, target)) in seg_list.iter().enumerate() {
                                    let target_c = target.clone();
                                    row.push(
                                        div()
                                            .id(format!("path-seg-{}-{}", self.name, si))
                                            .flex()
                                            .flex_shrink_0()
                                            .h(px(20.)) // match Button XSmall h_5 so hover wash == chevron height
                                            .items_center()
                                            .justify_center()
                                            .px(pad)
                                            .py(px(1.))
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(crumb_hov))
                                            .text_sm()
                                            .child(label.clone())
                                            .on_mouse_down(MouseButton::Right, {
                                                let target_menu = target.clone();
                                                move |_, _, cx| {
                                                    cx.stop_propagation();
                                                    let mut root_s = target_menu.replace('/', "\\");
                                                    if !root_s.ends_with('\\') {
                                                        root_s.push('\\');
                                                    }
                                                    let root = PathBuf::from(root_s);
                                                    let (sx, sy) = win_shell_menu::cursor_pos();
                                                    let _ = win_shell_menu::show_shell_context_menu(&[root], sx, sy);
                                                }
                                            })
                                            .on_click(cx.listener(move |this, _, _, cx| {
                                                this.activate(cx);
                                                this.navigate_to(target_c.clone(), cx);
                                            }))
                                            .into_any_element(),
                                    );
                                    let siblings = list_sibling_dirs(target.as_str());
                                    let entity_s = entity.clone();
                                    let crumb_hov_s = crumb_hov;
                                    let pane_name = self.name.clone();
                                    let chev_id = SharedString::from(format!("path-chevron-{}-{}", pane_name, si));
                                    let chev_open = self.open_path_menu.as_ref() == Some(&chev_id);
                                    let chev_entity = entity.clone();
                                    let chev_id2 = chev_id.clone();
                                    let path_chev = {
                                        let mut ic = Icon::new(IconName::ChevronRight)
                                            .w(px(10.))
                                            .h(px(10.))
                                            .text_color(cx.theme().muted_foreground);
                                        if chev_open {
                                            ic = ic.rotate(radians(std::f32::consts::FRAC_PI_2));
                                        }
                                        ic
                                    };
                                    row.push(
                                        Button::new(chev_id.clone())
                                            .custom(
                                                ButtonCustomVariant::new(cx)
                                                    .color(cx.theme().transparent)
                                                    .hover(crumb_hov_s)
                                                    .active(crumb_hov_s)
                                                    .foreground(cx.theme().muted_foreground),
                                            )
                                            .with_size(Size::XSmall)
                                            .compact()
                                            .rounded(px(4.))
                                            .h(px(20.)) // equal hover height with path-seg
                                            .px(pad)
                                            .py(px(1.))
                                            .icon(path_chev)
                                            .tooltip("同级文件夹")
                                            .cursor_default()
                                            .dropdown_menu(move |menu, window, _cx| {
                                                let mut menu = menu;
                                                if siblings.is_empty() {
                                                    menu = menu.item(
                                                        PopupMenuItem::new("(无同级文件夹)").disabled(true),
                                                    );
                                                } else {
                                                    for (name, dest) in siblings.clone() {
                                                        let dest2 = dest.clone();
                                                        let entity = entity_s.clone();
                                                        menu = menu.item(
                                                            PopupMenuItem::new(name.to_string()).on_click(
                                                                window.listener_for(
                                                                    &entity,
                                                                    move |this, _, _, cx| {
                                                                        this.activate(cx);
                                                                        this.navigate_to(dest2.clone(), cx);
                                                                    },
                                                                ),
                                                            ),
                                                        );
                                                    }
                                                }
                                                menu
                                            })
                                            .on_open_change(move |open, _window, cx| {
                                                chev_entity.update(cx, |this, cx| {
                                                    if *open {
                                                        this.open_path_menu = Some(chev_id2.clone());
                                                    } else if this.open_path_menu.as_ref() == Some(&chev_id2) {
                                                        this.open_path_menu = None;
                                                    }
                                                    cx.notify();
                                                });
                                            })
                                            .into_any_element(),
                                    );
                                }
                                // Trailing blank always at END for path edit (Win Explorer style).
                                row.push(
                                    div()
                                        .id(format!("path-blank-{}", self.name))
                                        .flex_1()
                                        .h_full()
                                        .min_w(px(12.))
                                        .cursor_text()
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(|this, _, window, cx| {
                                                cx.stop_propagation();
                                                this.begin_path_edit(window, cx);
                                            }),
                                        )
                                        .into_any_element(),
                                );
                                row
                            }),
                    )
                    })
            })
            .when(self.filter_focused || !self.filter.is_empty(), |el| {
                let filt = self.filter.clone();
                let focused = self.filter_focused;
                el.child(
                    div()
                        .id(format!("filter-bar-{}", self.name))
                        .h(PATH_BAR_HEIGHT)
                        .w_full()
                        .flex_shrink_0()
                        .flex()
                        .items_center()
                        .gap_1()
                        .px_2()
                        .border_b_1()
                        .when(focused, |t| t.border_color(rgb(0x38bdf8)).bg(rgba(0x38bdf822)))
                        .when(!focused, |t| t.border_color(border).bg(pane_surface_bg(cx)))
                        .child(div().text_xs().text_color(muted).child("过滤"))
                        .child(
                            div()
                                .flex_1()
                                .text_sm()
                                .font_family(cx.theme().mono_font_family.clone())
                                .child(if filt.is_empty() {
                                    "（输入过滤… Esc 清除）".to_string()
                                } else {
                                    filt
                                }),
                        )
                        .child(
                            Button::new(format!("filter-clear-{}", self.name))
                                .ghost()
                                .xsmall()
                                .label("清除")
                                .on_click(cx.listener(|this, _, _, cx| this.clear_filter(cx))),
                        ),
                )
            })
            .when(self.find_focused || !self.find_query.is_empty(), |el| {
                let q = self.find_query.clone();
                let focused = self.find_focused;
                el.child(
                    div()
                        .id(format!("find-bar-{}", self.name))
                        .h(PATH_BAR_HEIGHT)
                        .w_full()
                        .flex_shrink_0()
                        .flex()
                        .items_center()
                        .gap_1()
                        .px_2()
                        .border_b_1()
                        .when(focused, |t| t.border_color(rgb(0xf59e0b)).bg(rgba(0xf59e0b22)))
                        .when(!focused, |t| t.border_color(border).bg(pane_surface_bg(cx)))
                        .child(div().text_xs().text_color(muted).child("查找"))
                        .child(
                            div()
                                .flex_1()
                                .text_sm()
                                .font_family(cx.theme().mono_font_family.clone())
                                .child(if q.is_empty() {
                                    "（输入查找… n/N 跳转 · Esc 清除）".to_string()
                                } else {
                                    q
                                }),
                        )
                        .child(
                            Button::new(format!("find-clear-{}", self.name))
                                .ghost()
                                .xsmall()
                                .label("清除")
                                .on_click(cx.listener(|this, _, _, cx| this.clear_find(cx))),
                        ),
                )
            })
            .child({
                let mut entries = list_dir_entries(self.path.as_str(), &self.filter, self.show_hidden, self.sort_dir_first);
                sort_entries(&mut entries, self.sort_col, self.sort_asc, self.sort_dir_first);
                // folder_bytes filled by kick_folder_bytes_scan (recursive).
                self.sel_bytes = entries
                    .iter()
                    .filter(|e| {
                        self.selected_set
                            .iter()
                            .any(|p| p.as_ref() == e.full.as_str())
                    })
                    .map(|e| e.size)
                    .sum();
                let selected = self.selected.clone();
                let selected_set = self.selected_set.clone();
                let selection_pulse = self.selection_pulse;
                let name = self.name.clone();
                let mid_entity = cx.entity().clone();
                div()
                    .id(format!("files-{}", self.name))
                    .flex_1()
                    .min_w_0()
                    .min_h_0()
                    .overflow_hidden()
                    .flex()
                    .flex_col()
                    .gap_0()
                    // Column header (Yazi-like: name / size / mtime / kind) — resizable
                                                                                .child({
                        let sort_col = self.sort_col;
                        let sort_asc = self.sort_asc;
                        let w_name = self.col_w_name;
                        let w_size = self.col_w_size;
                        let w_mtime = self.col_w_mtime;
                        let w_kind = self.col_w_kind;
                        // Hit zone only — no visible hairline (user: 不要显示边界线).
                        let handle_w = 6.0_f32;
                        let arrow = |col: u8| -> SharedString {
                            if sort_col != col {
                                SharedString::from("")
                            } else if sort_asc {
                                SharedString::from(" ↑")
                            } else {
                                SharedString::from(" ↓")
                            }
                        };
                        let sep_line = cx.theme().border;
                        let entity_id = cx.entity_id();

                        // Left-anchored columns: growing a middle col moves THAT
                        // boundary (name is fixed width, slack is a trailing flex_1).
                        let resize_handle = |ix: u8, id: String| {
                            div()
                                .id(id)
                                .w(px(handle_w))
                                .h_full()
                                .flex_shrink_0()
                                .flex()
                                .items_center()
                                .justify_center()
                                .occlude()
                                .cursor_col_resize()
                                .child(
                                    div()
                                        .w(px(1.))
                                        .h_full()
                                        .bg(sep_line),
                                )
                                .on_mouse_down(
                                    MouseButton::Left,
                                    cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                                        cx.stop_propagation();
                                        if event.click_count >= 2 {
                                            match ix {
                                                0 => this.col_w_name = 160.,
                                                1 => this.col_w_size = 88.,
                                                2 => this.col_w_mtime = 132.,
                                                _ => this.col_w_kind = 64.,
                                            }
                                            this.col_drag = None;
                                            cx.notify();
                                            return;
                                        }
                                        let start_x = f32::from(event.position.x);
                                        let start_w = match ix {
                                            0 => this.col_w_name,
                                            1 => this.col_w_size,
                                            2 => this.col_w_mtime,
                                            _ => this.col_w_kind,
                                        };
                                        this.col_drag = Some((ix, start_x, start_w));
                                        cx.notify();
                                    }),
                                )
                                .on_drag(
                                    ColResizeDrag {
                                        entity: entity_id,
                                        ix,
                                        start_x: 0.,
                                        start_w: 0.,
                                    },
                                    |drag, _, _, cx| {
                                        cx.stop_propagation();
                                        cx.new(|_| drag.clone())
                                    },
                                )
                                .on_drag_move(cx.listener(
                                    move |this, e: &DragMoveEvent<ColResizeDrag>, _, cx| {
                                        let drag = e.drag(cx);
                                        if drag.entity != cx.entity_id() || drag.ix != ix {
                                            return;
                                        }
                                        let Some((dix, start_x, start_w)) = this.col_drag else {
                                            let sw = match ix {
                                                0 => this.col_w_name,
                                                1 => this.col_w_size,
                                                2 => this.col_w_mtime,
                                                _ => this.col_w_kind,
                                            };
                                            this.col_drag =
                                                Some((ix, f32::from(e.event.position.x), sw));
                                            return;
                                        };
                                        if dix != ix {
                                            return;
                                        }
                                        let dx = f32::from(e.event.position.x) - start_x;
                                        let new_w =
                                            (start_w + dx).max(if ix == 0 { 80. } else { 48. });
                                        match ix {
                                            0 => this.col_w_name = new_w,
                                            1 => this.col_w_size = new_w,
                                            2 => this.col_w_mtime = new_w,
                                            _ => this.col_w_kind = new_w,
                                        }
                                        cx.notify();
                                    },
                                ))
                                .on_mouse_up_out(
                                    MouseButton::Left,
                                    cx.listener(|this, _, _, cx| {
                                        if this.col_drag.take().is_some() {
                                            cx.notify();
                                        }
                                    }),
                                )
                        };

                        let right_cell = |label: SharedString| {
                            div()
                                .w_full()
                                .h_full()
                                .flex()
                                .items_center()
                                .justify_end()
                                .pr(px(4.))
                                .child(
                                    div()
                                        .flex_shrink_0()
                                        .whitespace_nowrap()
                                        .child(label),
                                )
                        };

                        div()
                            .id(format!("cols-{}", name))
                            .w_full()
                            .h(FILE_ROW_HEIGHT)
                            .flex_shrink_0()
                            .px_1()
                            .flex()
                            .items_center()
                            .overflow_hidden()
                            .bg(tab_bar_bg(cx))
                            .border_b_1()
                            .border_color(border)
                            .text_xs()
                            .text_color(muted)
                            // 「名称」左对齐到图标左缘（与行首 icon 同列起点）。
                            .child(
                                div()
                                    .id(format!("{name}-col-name"))
                                    .flex_1()
                                    .min_w(px((w_name + 20.).max(100.)))
                                    .h_full()
                                    .overflow_hidden()
                                    .flex()
                                    .items_center()
                                    .justify_start()
                                    .cursor_default()
                                    .when(sort_col == 0, |d| d.bg(pane_selected_bg(cx)))
                                    .hover(|s| s.bg(pane_hover_bg(cx)))
                                    .child(
                                        div()
                                            .flex_shrink_0()
                                            .whitespace_nowrap()
                                            .text_left()
                                            .child(format!("名称{}", arrow(0))),
                                    )
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        if this.sort_col == 0 {
                                            this.sort_asc = !this.sort_asc;
                                        } else {
                                            this.sort_col = 0;
                                            this.sort_asc = true;
                                        }
                                        cx.notify();
                                    })),
                            )
                            .child(resize_handle(0, format!("{name}-sep-0")))
                            .child(
                                div()
                                    .id(format!("{name}-col-size"))
                                    .w(px(w_size))
                                    .min_w(px(32.))
                                    .h_full()
                                    .overflow_hidden()
                                    .cursor_default()
                                    .when(sort_col == 1, |d| d.bg(pane_selected_bg(cx)))
                                    .hover(|s| s.bg(pane_hover_bg(cx)))
                                    .child(right_cell(format!("大小{}", arrow(1)).into()))
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        if this.sort_col == 1 {
                                            this.sort_asc = !this.sort_asc;
                                        } else {
                                            this.sort_col = 1;
                                            this.sort_asc = false;
                                        }
                                        cx.notify();
                                    })),
                            )
                            .child(resize_handle(1, format!("{name}-sep-1")))
                            .child(
                                div()
                                    .id(format!("{name}-col-mtime"))
                                    .w(px(w_mtime))
                                    .min_w(px(32.))
                                    .h_full()
                                    .overflow_hidden()
                                    .cursor_default()
                                    .when(sort_col == 2, |d| d.bg(pane_selected_bg(cx)))
                                    .hover(|s| s.bg(pane_hover_bg(cx)))
                                    .child(right_cell(format!("修改时间{}", arrow(2)).into()))
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        if this.sort_col == 2 {
                                            this.sort_asc = !this.sort_asc;
                                        } else {
                                            this.sort_col = 2;
                                            this.sort_asc = false;
                                        }
                                        cx.notify();
                                    })),
                            )
                            .child(resize_handle(2, format!("{name}-sep-2")))
                            .child(
                                div()
                                    .id(format!("{name}-col-kind"))
                                    .w(px(w_kind))
                                    .min_w(px(32.))
                                    .h_full()
                                    .overflow_hidden()
                                    .cursor_default()
                                    .when(sort_col == 3, |d| d.bg(pane_selected_bg(cx)))
                                    .hover(|s| s.bg(pane_hover_bg(cx)))
                                    .child(right_cell(
                                        format!(
                                            "{}{}",
                                            if win_owner::linemode_wants_attrs(&self.linemode) {
                                                "类型/属性"
                                            } else {
                                                "类型"
                                            },
                                            arrow(3)
                                        )
                                        .into(),
                                    ))
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        if this.sort_col == 3 {
                                            this.sort_asc = !this.sort_asc;
                                        } else {
                                            this.sort_col = 3;
                                            this.sort_asc = true;
                                        }
                                        cx.notify();
                                    })),
                            )
                    })




                                        .child({
                        let bg_native = !self.menu_system;
                        let bg_items = self.custom_menu_items.clone();
                        let bg_entity = cx.entity();
                        let bg_folder = self.path.clone();
                        let files_scroll = div()
                            .id(format!("files-scroll-{}", name))
                            .flex_1()
                            .min_h_0()
                            .overflow_y_scrollbar()
                            .flex()
                            .flex_col()
                            .on_mouse_move(cx.listener(|this, ev: &MouseMoveEvent, _, cx| {
                                let pane = this.name.clone();
                                this.pane_sel.update(cx, |sel, cx| {
                                    if sel.dragging || sel.drag_from.is_some() {
                                        sel.set_drop_target(DropTarget::PaneBg { pane }, cx);
                                    }
                                });
                                if let Some((ix, start_x, start_w)) = this.col_drag {
                                    let dx = f32::from(ev.position.x) - start_x;
                                    let new_w = (start_w + dx).max(if ix == 0 { 80. } else { 40. });
                                    match ix {
                                        0 => this.col_w_name = new_w,
                                        1 => this.col_w_size = new_w,
                                        2 => this.col_w_mtime = new_w,
                                        _ => this.col_w_kind = new_w,
                                    }
                                    cx.notify();
                                }
                            }))
                            .on_mouse_up(
                                MouseButton::Left,
                                cx.listener(|this, _, window, cx| {
                                    this.try_accept_file_drop(window, cx);
                                }),
                            )
                            // Empty-area right-click → Explorer folder background menu.
                            // File rows stop_propagation on Right, so this only fires on empty space.
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(|this, _, _, cx| {
                                    this.pane_sel.update(cx, |sel, cx| {
                                        sel.request_tab_rename_commit(cx);
                                    });
                                    if this.renaming_path.is_some() {
                                        this.apply_inline_rename(cx);
                                    }
                                    this.activate(cx);
                                }),
                            )
                            .on_mouse_down(
                                MouseButton::Right,
                                cx.listener(|this, _ev: &MouseDownEvent, _, cx| {
                                    cx.stop_propagation();
                                    this.activate(cx);
                                    // System scheme — always native shell bg menu (STA thread).
                                    if this.menu_system {
                                        let dir = PathBuf::from(this.path.as_ref());
                                        let (sx, sy) = win_shell_menu::cursor_pos();
                                        let _ = win_shell_menu::show_shell_background_menu(&dir, sx, sy);
                                    }
                                }),
                            )
                    // Parent row: always first
                    .child({
                        let up_enabled = !at_root;
                        let up_on = selected
                            .as_ref()
                            .map(|s| s.as_ref() == "..")
                            .unwrap_or(false)
                            || selected_set.iter().any(|s| s.as_ref() == "..");
                        let row = div()
                            .id(format!("up-row-{}", name))
                            .w_full()
                            .h(FILE_ROW_HEIGHT)
                            .flex_shrink_0()
                            .px_1()
                            .flex()
                            .items_center()
                            .justify_start()
                            .when(active && up_on, |this| this.bg(pane_selected_bg(cx)))
                            .when(!up_on, |this| this.hover(|s| s.bg(pane_hover_bg(cx))))
                            .when(!up_enabled, |this| this.text_color(muted))
                            .child(
                                Icon::new(IconName::ArrowUp)
                                    .w(px(16.))
                                    .h(px(16.))
                                    .flex_shrink_0()
                                    .text_color(if up_enabled {
                                        cx.theme().foreground
                                    } else {
                                        muted
                                    }),
                            )
                            .child(div().w(px(4.)).flex_shrink_0())
                            .child(
                                div()
                                    .flex_1()
                                    .min_w(px(self.col_w_name.max(80.)))
                                    .overflow_hidden()
                                    .truncate()
                                    .text_sm()
                                    .text_left()
                                    .child("..."),
                            );
                        if up_enabled {
                            row.on_mouse_down(
                                MouseButton::Left,
                                cx.listener(|this, _, _, cx| {
                                    cx.stop_propagation();
                                    this.selected = Some(SharedString::from(".."));
                                    this.selected_set = vec![SharedString::from("..")];
                                    this.range_anchor = None;
                                    cx.notify();
                                    this.activate(cx);
                                }),
                            )
                            .on_double_click(cx.listener(|this, _, _, cx| {
                                this.activate(cx);
                                this.go_up(cx);
                            }))
                            .into_any_element()
                        } else {
                            row.into_any_element()
                        }
                    })
                    .children({
                        let w_name = self.col_w_name;
                        let w_size = self.col_w_size;
                        let w_mtime = self.col_w_mtime;
                        let w_kind = self.col_w_kind;
                        let renaming_path = self.renaming_path.clone();
                        let rename_draft = self.rename_draft.clone();
                        let rename_input = self.rename_input.clone();
                        let drop_folder_path = match &self.pane_sel.read(cx).drop_target {
                            Some(DropTarget::Folder { path, .. }) => {
                                Some(path.to_string_lossy().to_string())
                            }
                            _ => None,
                        };
                        let linemode = self.linemode.clone();
                        let show_attrs = win_owner::linemode_wants_attrs(&linemode);
                        let show_owner = win_owner::linemode_wants_owner(&linemode);
                        let menu_system = self.menu_system;
                        let custom_menu_items = self.custom_menu_items.clone();
                        let suppress_tips = self.suppress_tooltips;
                        entries.into_iter().enumerate().map(move |(i, e)| {
                        let full = e.full.clone();
                        let full2 = e.full.clone();
                        let full_r = e.full.clone();
                        let full_tip = e.name.clone();
                        let is_dir = e.is_dir;
                        let is_hidden = e.is_hidden;
                        let on = selected_set.iter().any(|s| s.as_ref() == e.full.as_str())
                            || selected
                                .as_ref()
                                .map(|s| s.as_ref() == e.full.as_str())
                                .unwrap_or(false);
                        let drop_folder_hl = e.is_dir
                            && drop_folder_path
                                .as_ref()
                                .map(|p| p.as_str() == e.full.as_str())
                                .unwrap_or(false);
                        let size_s = format_size(e.size, e.is_dir);
                        let mtime_s = format_mtime(e.modified);
                        let mut kind_base = if e.is_dir {
                            "文件夹".to_string()
                        } else {
                            PathBuf::from(&e.name)
                                .extension()
                                .and_then(|x| x.to_str())
                                .unwrap_or("文件")
                                .to_string()
                        };
                        if show_attrs {
                            let detail = win_owner::permissions_detail(
                                PathBuf::from(&e.full).as_path(),
                                show_owner,
                            );
                            if !detail.is_empty() {
                                kind_base = format!("{kind_base} {detail}");
                            }
                        }
                        let kind_s: SharedString = SharedString::from(kind_base);
                        let icon_path = e.full.clone();
                        let icon_is_dir = e.is_dir;
                        let is_renaming = renaming_path
                            .as_ref()
                            .map(|p| p.as_ref() == e.full.as_str())
                            .unwrap_or(false);
                        let name_el = if is_renaming {
                            // Keep Input in the same flex slot as the name label so
                            // size/mtime/kind columns do not shift.
                            if let Some(ref rin) = rename_input {
                                div()
                                    .flex_1()
                                    .min_w(px(w_name.max(80.)))
                                    .h_full()
                                    .flex()
                                    .items_center()
                                    .overflow_hidden()
                                    .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                    .child(
                                        Input::new(rin)
                                            .appearance(false)
                                            .bordered(false)
                                            .focus_bordered(false)
                                            .px_0()
                                            .w_full()
                                    )
                                    .into_any_element()
                            } else {
                                div()
                                    .flex_1()
                                    .min_w(px(w_name.max(80.)))
                                    .overflow_hidden()
                                    .text_sm()
                                    .truncate()
                                    .child(SharedString::from(rename_draft.clone()))
                                    .into_any_element()
                            }
                        } else {
                            div()
                                .flex_1()
                                .min_w(px(w_name.max(80.)))
                                .overflow_hidden()
                                .text_sm()
                                .text_left()
                                .truncate()
                                .child(e.name.clone())
                                .into_any_element()
                        };
                        let mut row = div()
                            .id(format!("{name}-row-{i}"))
                            .w_full()
                            .h(FILE_ROW_HEIGHT)
                            .flex_shrink_0()
                            .px_1()
                            .flex()
                            .items_center()
                            .justify_start()
                            .overflow_hidden()
                            .when(active && on, |this| {
                                // Selected row: ThemeColors.selection via pane_selected_bg (Kami sand/ink).
                                // Pulse uses secondary_active (synced from selection).
                                if selection_pulse {
                                    this.bg(pane_selected_pulse_bg(cx))
                                } else {
                                    this.bg(pane_selected_bg(cx))
                                }
                            })
                            // Selected rows: no hover flash over selection.
                            .when(!on, |this| this.hover(|s| s.bg(pane_hover_bg(cx))))
                            .when(is_hidden, |this| this.opacity(0.7))
                            .when(drop_folder_hl, |this| {
                                this.border_1()
                                    .border_color(rgb(0x38bdf8))
                                    .bg(pane_hover_bg(cx))
                            })
                            .when(!suppress_tips, |this| {
                                this.tooltip({
                                    let tip = full_tip.clone();
                                    move |window, cx| Tooltip::new(tip.clone()).build(window, cx)
                                })
                            })
                            .child(file_row_icon(&icon_path, icon_is_dir))
                            .child(div().w(px(4.)).flex_shrink_0())
                            .child(name_el)
                            .child(div().w(px(6.)).flex_shrink_0())
                            .child(
                                div()
                                    .w(px(w_size))
                                    .min_w(px(32.))
                                    .h_full()
                                    .overflow_hidden()
                                    .flex()
                                    .items_center()
                                    .justify_end()
                                    .pr(px(4.))
                                    .text_xs()
                                    .text_color(muted)
                                    .child(
                                        div()
                                            .overflow_hidden()
                                            .truncate()
                                            .whitespace_nowrap()
                                            .child(size_s),
                                    ),
                            )
                            .child(div().w(px(6.)).flex_shrink_0())
                            .child(
                                div()
                                    .w(px(w_mtime))
                                    .min_w(px(32.))
                                    .h_full()
                                    .overflow_hidden()
                                    .flex()
                                    .items_center()
                                    .justify_end()
                                    .pr(px(4.))
                                    .text_xs()
                                    .text_color(muted)
                                    .child(
                                        div()
                                            .overflow_hidden()
                                            .truncate()
                                            .whitespace_nowrap()
                                            .child(mtime_s),
                                    ),
                            )
                            .child(div().w(px(6.)).flex_shrink_0())
                            .child(
                                div()
                                    .w(px(w_kind))
                                    .min_w(px(32.))
                                    .h_full()
                                    .overflow_hidden()
                                    .flex()
                                    .items_center()
                                    .justify_end()
                                    .pr(px(4.))
                                    .text_xs()
                                    .text_color(muted)
                                    .child(
                                        div()
                                            .overflow_hidden()
                                            .truncate()
                                            .whitespace_nowrap()
                                            .child(kind_s),
                                    ),
                            )
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                                    cx.stop_propagation();
                                    this.pane_sel.update(cx, |sel, cx| {
                                        sel.request_tab_rename_commit(cx);
                                    });
                                    if this.renaming_path.is_some()
                                        && this
                                            .renaming_path
                                            .as_ref()
                                            .map(|p| p.as_ref() != full.as_str())
                                            .unwrap_or(false)
                                    {
                                        this.apply_inline_rename(cx);
                                    }
                                    let path = SharedString::from(full.clone());
                                    let was_inactive = !this.pane_sel.read(cx).is_active(this.name.as_ref());
                                    let mods = window.modifiers();
                                    let already_in_sel = this
                                        .selected_set
                                        .iter()
                                        .any(|s| s.as_ref() == path.as_ref());
                                    if was_inactive {
                                        this.pending_sel_click = None;
                                        this.range_anchor = Some(path.clone());
                                        this.select_one(path, cx);
                                    } else if mods.shift {
                                        this.pending_sel_click = None;
                                        this.select_range_to(path, cx);
                                    } else if mods.control {
                                        this.pending_sel_click = None;
                                        this.range_anchor = Some(path.clone());
                                        this.toggle_select(path, cx);
                                    } else if already_in_sel {
                                        // Keep multi-selection so drag takes all selected items.
                                        // Collapse to this item on mouse_up if no drag (Explorer).
                                        this.pending_sel_click = Some(path.clone());
                                    } else {
                                        this.pending_sel_click = None;
                                        this.range_anchor = Some(path.clone());
                                        this.select_one(path.clone(), cx);
                                        if this.single_click_open && !mods.shift && !mods.control {
                                            let is_dir = PathBuf::from(full.as_str()).is_dir();
                                            this.open_path(full.clone(), is_dir, cx);
                                        }
                                    }
                                    this.activate(cx);
                                    // Begin potential cross-pane drag of current selection.
                                    let drag_paths: Vec<PathBuf> = if this.selected_set.is_empty() {
                                        vec![PathBuf::from(full.as_str())]
                                    } else {
                                        this.selected_set
                                            .iter()
                                            .map(|s| PathBuf::from(s.as_ref()))
                                            .collect()
                                    };
                                    let from = this.name.clone();
                                    let x = f32::from(event.position.x);
                                    let y = f32::from(event.position.y);
                                    this.pane_sel.update(cx, |sel, cx| {
                                        sel.begin_file_drag(from, drag_paths, x, y, cx);
                                    });
                                }),
                            )
                            .on_mouse_move({
                                let full_mv = full2.clone();
                                let is_dir_mv = is_dir;
                                cx.listener(move |this, ev: &MouseMoveEvent, _, cx| {
                                    let x = f32::from(ev.position.x);
                                    let y = f32::from(ev.position.y);
                                    let pane = this.name.clone();
                                    this.pane_sel.update(cx, |sel, cx| {
                                        if sel.drag_from.is_none() {
                                            return;
                                        }
                                        // Stop bubble so the scroll container does not
                                        // overwrite Folder with PaneBg on the same move.
                                        cx.stop_propagation();
                                        sel.update_file_drag(x, y, cx);
                                        if is_dir_mv {
                                            sel.set_drop_target(
                                                DropTarget::Folder {
                                                    pane,
                                                    path: PathBuf::from(full_mv.as_str()),
                                                },
                                                cx,
                                            );
                                        } else {
                                            sel.set_drop_target(
                                                DropTarget::PaneBg { pane },
                                                cx,
                                            );
                                        }
                                    });
                                })
                            })
                            .on_mouse_up(
                                MouseButton::Left,
                                cx.listener(|this, _ev: &MouseUpEvent, window, cx| {
                                    // Accept drop on the row itself (Folder target stays set from mouse_move).
                                    this.try_accept_file_drop(window, cx);
                                }),
                            )
                            .on_mouse_down(
                                MouseButton::Right,
                                cx.listener(move |this, _ev: &MouseDownEvent, window, cx| {
                                    cx.stop_propagation();
                                    let path = SharedString::from(full_r.clone());
                                    let mods = window.modifiers();
                                    if mods.control {
                                        this.range_anchor = Some(path.clone());
                                        this.toggle_select(path, cx);
                                    } else if !this
                                        .selected_set
                                        .iter()
                                        .any(|s| s.as_ref() == path.as_ref())
                                    {
                                        this.range_anchor = Some(path.clone());
                                        this.select_one(path, cx);
                                    }
                                    this.activate(cx);
                                    // System-default mode: only Windows IContextMenu (no GPUI menu).
                                    if this.menu_system {
                                        let paths: Vec<PathBuf> = if this.selected_set.is_empty() {
                                            vec![PathBuf::from(full_r.as_str())]
                                        } else {
                                            this.selected_set
                                                .iter()
                                                .map(|s| PathBuf::from(s.as_ref()))
                                                .collect()
                                        };
                                        let (sx, sy) = win_shell_menu::cursor_pos();
                                        let _ = win_shell_menu::show_shell_context_menu(&paths, sx, sy);
                                    }
                                }),
                            )
                            .on_double_click({
                                let full2_dbl = full2.clone();
                                cx.listener(move |this, _, _, cx| {
                                    this.activate(cx);
                                    this.open_path(full2_dbl.clone(), is_dir, cx);
                                })
                            });
                        {
                            // Always GPUI menu so Rename → begin_inline_rename works
                            // (system shell Rename is unreliable). System schemes still get
                            // 「完整系统菜单…」 at the end.
                            let items = if custom_menu_items.is_empty() {
                                // Minimal fallback when scheme items empty.
                                vec![app_settings::MenuItem {
                                    scope: app_settings::MenuScope::Universal,
                                    id: "rename".into(),
                                    label: "重命名".into(),
                                    kind: app_settings::MenuItemKind::Rename,
                                    visible: true,
                                    group: "file".into(),
                                    description: String::new(),
                                }]
                            } else {
                                custom_menu_items.clone()
                            };
                            let full_menu = full2.clone();
                            let is_dir_menu = is_dir;
                            let entity = cx.entity();
                            if !menu_system {
                            row.context_menu(move |menu, window, _cx| {
                                let mut menu = menu;
                                let mut last_group: Option<&str> = None;
                                let mut seen_ids = std::collections::HashSet::<&str>::new();
                                for it in items.iter() {
                                    if !matches!(
                                        it.kind,
                                        app_settings::MenuItemKind::Separator
                                            | app_settings::MenuItemKind::GroupHeader
                                    ) {
                                        if !seen_ids.insert(it.id.as_str()) {
                                            continue;
                                        }
                                    }
                                    // 便捷：发送到位置/应用 — only for matching target kinds.
                                    if matches!(it.scope, app_settings::MenuScope::Blank) {
                                        continue;
                                    }
                                    if it.id == "send-to-places" || it.id == "send-to-apps" {
                                        let ext = PathBuf::from(full_menu.as_str())
                                            .extension()
                                            .and_then(|e| e.to_str())
                                            .unwrap_or("")
                                            .to_ascii_lowercase();
                                        let is_program = matches!(
                                            ext.as_str(),
                                            "exe" | "msi" | "bat" | "cmd" | "ps1" | "com" | "scr"
                                        );
                                        let allow = if it.id == "send-to-apps" {
                                            is_program
                                        } else {
                                            is_dir_menu || !is_program
                                        };
                                        if !allow {
                                            continue;
                                        }
                                    }
                                    // If scheme already has explicit Separator rows, do not also
                                    // auto-insert on group change (avoids double lines).
                                    let has_explicit_sep = items.iter().any(|i| {
                                        matches!(i.kind, app_settings::MenuItemKind::Separator)
                                    });
                                    if !has_explicit_sep
                                        && !matches!(
                                            it.kind,
                                            app_settings::MenuItemKind::Separator
                                                | app_settings::MenuItemKind::GroupHeader
                                        )
                                    {
                                        let g = it.group.as_str();
                                        if let Some(prev) = last_group {
                                            if prev != g && !g.is_empty() {
                                                menu = menu.separator();
                                            }
                                        }
                                        if !g.is_empty() {
                                            last_group = Some(g);
                                        }
                                    }
                                    match &it.kind {
                                        app_settings::MenuItemKind::Separator => {
                                            menu = menu.separator();
                                        }
                                        app_settings::MenuItemKind::GroupHeader => {
                                            menu = menu.item(menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill));
                                        }
                                        app_settings::MenuItemKind::Open => {
                                            let p = full_menu.clone();
                                            let d = is_dir_menu;
                                            let ent = entity.clone();
                                            menu = menu.item(menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |this, _, _, cx| {
                                                    this.open_path(p.clone(), d, cx);
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::Rename => {
                                            let p = SharedString::from(full_menu.clone());
                                            let ent = entity.clone();
                                            menu = menu.item(menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |this, _, window, cx| {
                                                    this.begin_inline_rename(p.clone(), window, cx);
                                                    cx.notify();
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::Copy | app_settings::MenuItemKind::Cut => {
                                            let cut = matches!(it.kind, app_settings::MenuItemKind::Cut);
                                            let ent = entity.clone();
                                            menu = menu.item(menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |this, _, _, cx| {
                                                    let paths: Vec<PathBuf> = if this.selected_set.is_empty() {
                                                        vec![PathBuf::from(this.selected.as_ref().map(|s| s.as_ref()).unwrap_or(""))]
                                                    } else {
                                                        this.selected_set.iter().map(|s| PathBuf::from(s.as_ref())).collect()
                                                    };
                                                    let _ = win_clipboard::set_files_on_clipboard(&paths, cut);
                                                    cx.notify();
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::Paste => {
                                            let ent = entity.clone();
                                            menu = menu.item(menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |_this, _, _, cx| {
                                                    // Paste is handled best from workspace; keep shell verb fallback note.
                                                    let _ = cx;
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::Delete => {
                                            let ent = entity.clone();
                                            menu = menu.item(menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |this, _, _, cx| {
                                                    let paths: Vec<PathBuf> = if this.selected_set.is_empty() {
                                                        this.selected.iter().map(|s| PathBuf::from(s.as_ref())).collect()
                                                    } else {
                                                        this.selected_set.iter().map(|s| PathBuf::from(s.as_ref())).collect()
                                                    };
                                                    for p in paths {
                                                        let _ = std::fs::remove_file(&p).or_else(|_| std::fs::remove_dir_all(&p));
                                                    }
                                                    this.refresh(cx);
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::ShellVerb { name } => {
                                            let paths_r = full_menu.clone();
                                            let verb = name.clone();
                                            let is_dir_v = is_dir_menu;
                                            let ent = entity.clone();
                                            menu = menu.item(menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |this, _, window, cx| {
                                                    let p = PathBuf::from(paths_r.as_str());
                                                    if verb.eq_ignore_ascii_case("properties") {
                                                        open_shell_properties(paths_r.as_str());
                                                    } else if verb.eq_ignore_ascii_case("refresh") {
                                                        this.refresh(cx);
                                                    } else if verb.eq_ignore_ascii_case("NewFolder") {
                                                        let dir = PathBuf::from(this.path.as_ref());
                                                        let mut dest = dir.join("新建文件夹");
                                                        let mut i = 1u32;
                                                        while dest.exists() {
                                                            dest = dir.join(format!("新建文件夹 ({i})"));
                                                            i += 1;
                                                        }
                                                        if std::fs::create_dir_all(&dest).is_ok() {
                                                            let s = SharedString::from(dest.to_string_lossy().to_string());
                                                            this.begin_inline_rename(s, window, cx);
                                                        }
                                                        this.refresh(cx);
                                                    } else if verb.eq_ignore_ascii_case("contextmenu")
                                                        || verb.eq_ignore_ascii_case("openas")
                                                    {
                                                        let paths = if this.selected_set.is_empty() {
                                                            vec![p]
                                                        } else {
                                                            this.selected_set.iter().map(|s| PathBuf::from(s.as_ref())).collect()
                                                        };
                                                        let (sx, sy) = win_shell_menu::cursor_pos();
                                                        let _ = win_shell_menu::show_shell_context_menu(&paths, sx, sy);
                                                    } else if verb.eq_ignore_ascii_case("sendtoplaces")
                                                        || verb.eq_ignore_ascii_case("sendtoapps")
                                                    {
                                                        let full = paths_r.clone();
                                                        let is_apps = verb.eq_ignore_ascii_case("sendtoapps");
                                                        let name = PathBuf::from(&full)
                                                            .file_stem()
                                                            .map(|s| s.to_string_lossy().to_string())
                                                            .unwrap_or_else(|| full.clone());
                                                        let mut s = app_settings::load();
                                                        let tab: u8 = if is_apps { 1 } else { 0 };
                                                        s.add_shortcut(tab, None, &full, &name);
                                                        let _ = app_settings::save(&s);
                                                        if let Some(w) = this.left_dock.as_ref() {
                                                            if let Some(ld) = w.upgrade() {
                                                                ld.update(cx, |d, cx| {
                                                                    d.reload_trees(cx);
                                                                    if is_apps {
                                                                        d.set_tab(1, cx);
                                                                    }
                                                                });
                                                            }
                                                        }
                                                        this.set_status(
                                                            if is_apps { "已添加到应用" } else { "已添加到位置" },
                                                            cx,
                                                        );
                                                    } else if dispatch_layout_verb(
                                                        &this.workspace,
                                                        &verb,
                                                        window,
                                                        cx,
                                                    ) {
                                                        // layout-* handled on StoryWorkspace — never fall through to shell menu.
                                                    } else {
                                                        let paths = vec![p];
                                                        let (sx, sy) = win_shell_menu::cursor_pos();
                                                        let _ = win_shell_menu::show_shell_context_menu(&paths, sx, sy);
                                                    }
                                                    let _ = is_dir_v;
                                                    cx.notify();
                                                })
                                            }));
                                        }
                                    }
                                }
                                menu
                            })
                            .into_any_element()
                            } else {
                            row.into_any_element()
                            }
                        }
                        })
                    });
                        if bg_native {
                            let items = bg_items;
                            let entity = bg_entity;
                            let folder = bg_folder;
                            let blank_id = format!("files-blank-{}", self.name);
                            // Show Blank + Universal (+ separators). Do NOT hard-gate on id whitelist
                            // or 「通用」items marked Universal never appear on blank right-click.
                            files_scroll
                                .child(
                                    div()
                                        .id(blank_id)
                                        .flex_1()
                                        .min_h(px(48.))
                                        .w_full()
                                        .context_menu(move |menu, window, _cx| {
                            let mut menu = menu;
                            for it in items.iter().filter(|i| {
                                if !i.visible {
                                    return false;
                                }
                                matches!(
                                    i.scope,
                                    app_settings::MenuScope::Blank
                                        | app_settings::MenuScope::Universal
                                ) || matches!(
                                    i.kind,
                                    app_settings::MenuItemKind::Separator
                                )
                            }) {
                                match &it.kind {
                                    app_settings::MenuItemKind::Paste => {
                                        let ent = entity.clone();
                                        menu = menu.item(
                                            menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |this, _, _, cx| {
                                                    this.set_status(
                                                        "请用 Ctrl+V 或工具栏粘贴",
                                                        cx,
                                                    );
                                                })
                                            }),
                                        );
                                    }
                                    app_settings::MenuItemKind::ShellVerb { name } => {
                                        let verb = name.clone();
                                        let ent = entity.clone();
                                        let folder_r = folder.clone();
                                        menu = menu.item(
                                            menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill).on_click({
                                                window.listener_for(&ent, move |this, _, window, cx| {
                                                    let dir = PathBuf::from(folder_r.as_ref());
                                                    if verb.eq_ignore_ascii_case("properties") {
                                                        open_shell_properties(folder_r.as_str());
                                                    } else if verb.eq_ignore_ascii_case("refresh") {
                                                        this.refresh(cx);
                                                    } else if verb.eq_ignore_ascii_case("NewFolder") {
                                                        let mut dest = dir.join("新建文件夹");
                                                        let mut i = 1u32;
                                                        while dest.exists() {
                                                            dest = dir.join(format!("新建文件夹({i})"));
                                                            i += 1;
                                                        }
                                                        if std::fs::create_dir_all(&dest).is_ok() {
                                                            let s = SharedString::from(
                                                                dest.to_string_lossy().to_string(),
                                                            );
                                                            this.begin_inline_rename(s, window, cx);
                                                        }
                                                        this.refresh(cx);
                                                    } else if verb.eq_ignore_ascii_case("contextmenu") {
                                                        let (sx, sy) = win_shell_menu::cursor_pos();
                                                        let _ = win_shell_menu::show_shell_background_menu(
                                                            &dir, sx, sy,
                                                        );
                                                    } else if dispatch_layout_verb(
                                                        &this.workspace,
                                                        &verb,
                                                        window,
                                                        cx,
                                                    ) {
                                                        // layout-* → StoryWorkspace; do not open Explorer background menu.
                                                    } else {
                                                        let (sx, sy) = win_shell_menu::cursor_pos();
                                                        let _ = win_shell_menu::show_shell_background_menu(
                                                            &dir, sx, sy,
                                                        );
                                                    }
                                                    cx.notify();
                                                })
                                            }),
                                        );
                                    }
                                    app_settings::MenuItemKind::Separator => {
                                        menu = menu.separator();
                                    }
                                    _ => {
                                        // Universal verbs without a blank-specific arm: show disabled label so scope is honest.
                                        menu = menu.item(
                                            menu_item_for_verb(it.label.clone(), &it.id, border, menu_fill)
                                                .disabled(true),
                                        );
                                    }
                                }
                            }
                            menu
                                }),
                                )
                                .into_any_element()
                        } else {
                            files_scroll.into_any_element()
                        }
                    }) // files-scroll
            })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PaneSplitDir {
    /// Side-by-side (left | right)
    Horizontal,
    /// Stacked (top / bottom)
    Vertical,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PaneSplitSide {
    Left,
    Right,
    Up,
    Down,
}

#[derive(Clone, Debug)]
enum PaneLayout {
    Leaf(SharedString),
    Split {
        dir: PaneSplitDir,
        first: Box<PaneLayout>,
        second: Box<PaneLayout>,
        ratio: f32,
    },
}

impl PaneLayout {
    fn find_and_replace_leaf(
        &mut self,
        target: &str,
        replace: PaneLayout,
    ) -> bool {
        match self {
            PaneLayout::Leaf(id) if id.as_ref() == target => {
                *self = replace;
                true
            }
            PaneLayout::Leaf(_) => false,
            PaneLayout::Split { first, second, .. } => {
                first.find_and_replace_leaf(target, replace.clone())
                    || second.find_and_replace_leaf(target, replace)
            }
        }
    }

    fn leaf_ids(&self, out: &mut Vec<SharedString>) {
        match self {
            PaneLayout::Leaf(id) => out.push(id.clone()),
            PaneLayout::Split { first, second, .. } => {
                first.leaf_ids(out);
                second.leaf_ids(out);
            }
        }
    }

    fn leaf_count(&self) -> usize {
        match self {
            PaneLayout::Leaf(_) => 1,
            PaneLayout::Split { first, second, .. } => {
                first.leaf_count() + second.leaf_count()
            }
        }
    }

    /// How many equal-width columns this subtree occupies.
    /// A vertical stack is still one column.
    fn width_units(&self) -> usize {
        match self {
            PaneLayout::Leaf(_) => 1,
            PaneLayout::Split {
                dir: PaneSplitDir::Horizontal,
                first,
                second,
                ..
            } => first.width_units() + second.width_units(),
            PaneLayout::Split {
                dir: PaneSplitDir::Vertical,
                first,
                second,
                ..
            } => first.width_units().max(second.width_units()).max(1),
        }
    }

    /// How many equal-height rows this subtree occupies.
    /// A horizontal row of panes is still one row.
    fn height_units(&self) -> usize {
        match self {
            PaneLayout::Leaf(_) => 1,
            PaneLayout::Split {
                dir: PaneSplitDir::Vertical,
                first,
                second,
                ..
            } => first.height_units() + second.height_units(),
            PaneLayout::Split {
                dir: PaneSplitDir::Horizontal,
                first,
                second,
                ..
            } => first.height_units().max(second.height_units()).max(1),
        }
    }

    /// Equalize column widths only (H splits). V ratios untouched.
    /// H(V(a,b), H(c,d)) → outer 1/3 so the stacked column stays one third.
    fn equalize_widths(&mut self) {
        match self {
            PaneLayout::Leaf(_) => {}
            PaneLayout::Split {
                dir: PaneSplitDir::Horizontal,
                first,
                second,
                ratio,
            } => {
                first.equalize_widths();
                second.equalize_widths();
                let n1 = first.width_units().max(1) as f32;
                let n2 = second.width_units().max(1) as f32;
                *ratio = (n1 / (n1 + n2)).clamp(0.15, 0.85);
            }
            PaneLayout::Split {
                dir: PaneSplitDir::Vertical,
                first,
                second,
                ..
            } => {
                first.equalize_widths();
                second.equalize_widths();
            }
        }
    }

    /// Equalize row heights only (V splits). H ratios untouched.
    fn equalize_heights(&mut self) {
        match self {
            PaneLayout::Leaf(_) => {}
            PaneLayout::Split {
                dir: PaneSplitDir::Vertical,
                first,
                second,
                ratio,
            } => {
                first.equalize_heights();
                second.equalize_heights();
                let n1 = first.height_units().max(1) as f32;
                let n2 = second.height_units().max(1) as f32;
                *ratio = (n1 / (n1 + n2)).clamp(0.15, 0.85);
            }
            PaneLayout::Split {
                dir: PaneSplitDir::Horizontal,
                first,
                second,
                ..
            } => {
                first.equalize_heights();
                second.equalize_heights();
            }
        }
    }

    fn equalize(&mut self) {
        self.equalize_widths();
        self.equalize_heights();
    }

    /// Collapse the Split that contains `target` leaf into the sibling branch.
    /// Returns true if the leaf was removed.
    fn close_leaf(&mut self, target: &str) -> bool {
        match self {
            PaneLayout::Leaf(_) => false,
            PaneLayout::Split { first, second, .. } => {
                if matches!(first.as_ref(), PaneLayout::Leaf(id) if id.as_ref() == target) {
                    *self = (**second).clone();
                    return true;
                }
                if matches!(second.as_ref(), PaneLayout::Leaf(id) if id.as_ref() == target) {
                    *self = (**first).clone();
                    return true;
                }
                first.close_leaf(target) || second.close_leaf(target)
            }
        }
    }

    /// Set ratio on the Split identified by path ("0", "0.1", …).
    fn set_ratio_at_path(&mut self, path: &str, new_ratio: f32) -> bool {
        let r = new_ratio.clamp(0.15, 0.85);
        let segs: Vec<&str> = path.split('.').filter(|s| !s.is_empty()).collect();
        if segs.is_empty() {
            return false;
        }
        self.apply_ratio_at(&segs, 0, r)
    }

    fn apply_ratio_at(&mut self, segs: &[&str], idx: usize, r: f32) -> bool {
        match self {
            PaneLayout::Leaf(_) => false,
            PaneLayout::Split {
                first, second, ratio, ..
            } => {
                if idx + 1 >= segs.len() {
                    *ratio = r;
                    true
                } else {
                    match segs.get(idx + 1).copied() {
                        Some("0") => first.apply_ratio_at(segs, idx + 1, r),
                        Some("1") => second.apply_ratio_at(segs, idx + 1, r),
                        _ => false,
                    }
                }
            }
        }
    }
}

const MAX_PANES: usize = 6;


/// Run a layout-* ShellVerb on StoryWorkspace. Returns true if consumed (incl. unknown layout-*).
///
/// IMPORTANT: must NOT call `StoryWorkspace::update` synchronously from a MidColumnPanel
/// context-menu click. PopupMenu is still mid-update → MidColumnPanel listener → nested
/// CenterShell/pane mutations re-enter the same entity graph and freeze then panic.
/// Always schedule the real work with `window.defer` after the menu dismisses.
fn dispatch_layout_verb(
    workspace: &Option<WeakEntity<StoryWorkspace>>,
    verb: &str,
    window: &mut Window,
    cx: &mut Context<MidColumnPanel>,
) -> bool {
    let v = verb.to_ascii_lowercase();
    if !v.starts_with("layout-") {
        return false;
    }
    let Some(ws_weak) = workspace.clone() else {
        // Still consume so we never open the system shell menu for layout verbs.
        return true;
    };
    let verb = v;
    window.defer(cx, move |window, cx| {
        let Some(ws) = ws_weak.upgrade() else {
            return;
        };
        ws.update(cx, |w, cx| {
            match verb.as_str() {
                "layout-add-left" => {
                    w.add_pane_relative(PaneSplitSide::Left, cx);
                }
                "layout-add-right" => {
                    w.add_pane_relative(PaneSplitSide::Right, cx);
                }
                "layout-add-up" => {
                    w.add_pane_relative(PaneSplitSide::Up, cx);
                }
                "layout-add-down" => {
                    w.add_pane_relative(PaneSplitSide::Down, cx);
                }
                "layout-close" => {
                    w.close_active_pane(cx);
                }
                "layout-equalize" => {
                    w.equalize_panes(cx);
                }
                "layout-toggle-left" => {
                    w.dock_area.update(cx, |dock, cx| {
                        dock.toggle_dock(DockPlacement::Left, window, cx);
                    });
                    w.set_status("已切换左侧停靠栏", cx);
                }
                "layout-toggle-right" => {
                    w.dock_area.update(cx, |dock, cx| {
                        dock.toggle_dock(DockPlacement::Right, window, cx);
                    });
                    w.set_status("已切换右侧预览栏", cx);
                }
                _ => {
                    // Unknown layout-* — consume without system menu.
                }
            }
        });
    });
    true
}


/// Popup row: all verbs use the same Tabler/Icon path (left-aligned with siblings).
fn menu_item_for_verb(label: impl Into<SharedString>, id: &str, _border: Hsla, _fill: Hsla) -> PopupMenuItem {
    let label: SharedString = label.into();
    PopupMenuItem::new(label).icon(menu_icons::icon_for_verb(id))
}




#[derive(Clone)]
struct TabPaneState {
    left_path: SharedString,
    right_path: SharedString,
}

struct CenterShell {
    workspace_tabs: Vec<(usize, SharedString)>,
    /// Tab ids that are pinned (Close Tab skips these).
    pinned_tabs: std::collections::HashSet<usize>,
    /// Per-tab accent color (hex) from 「调色」.
    tab_colors: std::collections::HashMap<usize, String>,
    /// Per-tab mid pane paths (keyed by tab id).
    tab_states: std::collections::HashMap<usize, TabPaneState>,
    active_tab: usize,
    tab_anim_from: usize,
    tab_anim_epoch: u64,
    next_tab_id: usize,
    /// All mid panes keyed by id ("mid-left", "mid-right", "mid-3", …).
    panes: std::collections::HashMap<String, Entity<MidColumnPanel>>,
    layout: PaneLayout,
    next_pane_seq: u64,
    /// Dragging a pane split gutter: (path, is_horizontal, start_pos, start_ratio).
    pane_split_drag: Option<(SharedString, bool, f32, f32)>,
    /// Convenience aliases for the initial dual panes (also in `panes`).
    mid_left: Entity<MidColumnPanel>,
    mid_right: Entity<MidColumnPanel>,
    focus_handle: FocusHandle,
}

impl CenterShell {
    fn new(pane_sel: Entity<PaneSelection>, cx: &mut App) -> Entity<Self> {
        let mid_left = MidColumnPanel::new("mid-left", pane_sel.clone(), cx);
        let mid_right = MidColumnPanel::new("mid-right", pane_sel, cx);
        let left_path = mid_left.read(cx).path.clone();
        let right_path = mid_right.read(cx).path.clone();
        let default_state = TabPaneState {
            left_path,
            right_path,
        };
        let mut tab_states = std::collections::HashMap::new();
        for id in [1usize, 2, 3] {
            tab_states.insert(id, default_state.clone());
        }
        let mut panes = std::collections::HashMap::new();
        panes.insert("mid-left".into(), mid_left.clone());
        panes.insert("mid-right".into(), mid_right.clone());
        let layout = PaneLayout::Split {
            dir: PaneSplitDir::Horizontal,
            first: Box::new(PaneLayout::Leaf(SharedString::from("mid-left"))),
            second: Box::new(PaneLayout::Leaf(SharedString::from("mid-right"))),
            ratio: 0.5,
        };
        cx.new(|cx| {
            // Notify shell when a mid pane changes (preview / session).
            for mid in panes.values() {
                cx.observe(mid, |_, _, cx| cx.notify()).detach();
            }
            Self {
            workspace_tabs: vec![
                (1, SharedString::from("页签1")),
                (2, SharedString::from("页签2")),
                (3, SharedString::from("页签3")),
            ],
            pinned_tabs: std::collections::HashSet::new(),
            tab_colors: std::collections::HashMap::new(),
            tab_states,
            active_tab: 0,
            tab_anim_from: 0,
            tab_anim_epoch: 0,
            next_tab_id: 4,
            panes,
            layout,
            next_pane_seq: 3,
            pane_split_drag: None,
            mid_left,
            mid_right,
            focus_handle: cx.focus_handle(),
        }})
    }

    fn all_panes(&self) -> Vec<Entity<MidColumnPanel>> {
        let mut ids = Vec::new();
        self.layout.leaf_ids(&mut ids);
        let mut out = Vec::new();
        for id in ids {
            if let Some(e) = self.panes.get(id.as_ref()) {
                out.push(e.clone());
            }
        }
        out
    }

    fn pane_by_id(&self, id: &str) -> Option<Entity<MidColumnPanel>> {
        self.panes.get(id).cloned()
    }

    /// Insert a new pane on `side` of the currently active leaf. Returns new pane id or Err status.
    fn add_pane_relative(
        &mut self,
        side: PaneSplitSide,
        pane_sel: &Entity<PaneSelection>,
        cx: &mut Context<Self>,
    ) -> Result<SharedString, SharedString> {
        if self.panes.len() >= MAX_PANES {
            return Err(SharedString::from(format!(
                "最多 {MAX_PANES} 个窗格"
            )));
        }
        let active_id = pane_sel.read(cx).active.clone();
        let active_path = self
            .pane_by_id(active_id.as_ref())
            .map(|m| m.read(cx).path.clone())
            .unwrap_or_else(|| SharedString::from("C:\\"));

        let seq = self.next_pane_seq;
        self.next_pane_seq = self.next_pane_seq.saturating_add(1);
        let new_id_str = format!("mid-{seq}");
        let new_id = SharedString::from(new_id_str.clone());

        let new_mid = MidColumnPanel::new(new_id.clone(), pane_sel.clone(), cx);
        // Copy chrome/menu wiring from mid_left (same as first pane). New panes
        // used to get empty custom_menu_items → blank-area context menu missing.
        let src = self.mid_left.read(cx);
        let ld = src.left_dock.clone();
        let ws = src.workspace.clone();
        let menu_system = src.menu_system;
        let custom_menu_items = src.custom_menu_items.clone();
        let single_click_open = src.single_click_open;
        let selection_rgb = src.selection_rgb;
        let cross_pane_copy = src.cross_pane_copy;
        let suppress_tooltips = src.suppress_tooltips;
        drop(src);
        new_mid.update(cx, |p, cx| {
            p.left_dock = ld;
            p.workspace = ws;
            p.menu_system = menu_system;
            p.custom_menu_items = custom_menu_items;
            p.single_click_open = single_click_open;
            p.selection_rgb = selection_rgb;
            p.cross_pane_copy = cross_pane_copy;
            p.suppress_tooltips = suppress_tooltips;
            p.navigate_to(active_path.to_string(), cx);
        });
        cx.observe(&new_mid, |_, _, cx| cx.notify()).detach();
        self.panes.insert(new_id_str, new_mid);

        let active_leaf = PaneLayout::Leaf(active_id.clone());
        let new_leaf = PaneLayout::Leaf(new_id.clone());
        let (dir, first, second) = match side {
            PaneSplitSide::Left => (
                PaneSplitDir::Horizontal,
                Box::new(new_leaf),
                Box::new(active_leaf),
            ),
            PaneSplitSide::Right => (
                PaneSplitDir::Horizontal,
                Box::new(active_leaf),
                Box::new(new_leaf),
            ),
            PaneSplitSide::Up => (
                PaneSplitDir::Vertical,
                Box::new(new_leaf),
                Box::new(active_leaf),
            ),
            PaneSplitSide::Down => (
                PaneSplitDir::Vertical,
                Box::new(active_leaf),
                Box::new(new_leaf),
            ),
        };
        let replace = PaneLayout::Split {
            dir,
            first,
            second,
            ratio: 0.5,
        };
        if !self.layout.find_and_replace_leaf(active_id.as_ref(), replace) {
            // Fallback: if active leaf missing, attach as right of root.
            self.layout = PaneLayout::Split {
                dir: PaneSplitDir::Horizontal,
                first: Box::new(self.layout.clone()),
                second: Box::new(PaneLayout::Leaf(new_id.clone())),
                ratio: 0.5,
            };
        }
        // Equalize only along the new split axis so a vertical add inside one
        // of three equal columns does not widen that column.
        match side {
            PaneSplitSide::Left | PaneSplitSide::Right => self.layout.equalize_widths(),
            PaneSplitSide::Up | PaneSplitSide::Down => self.layout.equalize_heights(),
        }
        pane_sel.update(cx, |sel, cx| sel.set_active(new_id.clone(), cx));
        cx.notify();
        Ok(new_id)
    }

    fn close_active_pane(
        &mut self,
        pane_sel: &Entity<PaneSelection>,
        cx: &mut Context<Self>,
    ) -> Result<(), SharedString> {
        if self.panes.len() <= 1 {
            return Err(SharedString::from("至少保留一个窗格"));
        }
        let active_id = pane_sel.read(cx).active.clone();
        let id_key = active_id.as_ref().to_string();
        if !self.layout.close_leaf(active_id.as_ref()) {
            return Err(SharedString::from("无法关闭窗格"));
        }
        self.panes.remove(&id_key);
        self.layout.equalize();
        let mut ids = Vec::new();
        self.layout.leaf_ids(&mut ids);
        if let Some(next) = ids.first() {
            pane_sel.update(cx, |sel, cx| sel.set_active(next.clone(), cx));
        }
        cx.notify();
        Ok(())
    }

    fn equalize_panes(&mut self, cx: &mut Context<Self>) {
        self.layout.equalize();
        cx.notify();
    }

    fn render_layout(&self, layout: &PaneLayout, path: &str, cx: &mut Context<Self>) -> AnyElement {
        match layout {
            PaneLayout::Leaf(id) => {
                let child = self
                    .panes
                    .get(id.as_ref())
                    .cloned()
                    .map(|e| e.into_any_element())
                    .unwrap_or_else(|| div().into_any_element());
                div()
                    .flex_1()
                    .min_w_0()
                    .min_h_0()
                    .size_full()
                    .overflow_hidden()
                    .child(child)
                    .into_any_element()
            }
            PaneLayout::Split {
                dir,
                first,
                second,
                ratio,
            } => {
                let r = (*ratio).clamp(0.15, 0.85);
                let path_first = format!("{path}.0");
                let path_second = format!("{path}.1");
                let a = self.render_layout(first, &path_first, cx);
                let b = self.render_layout(second, &path_second, cx);
                let path_ss = SharedString::from(path.to_string());
                // Visual = theme 1px gray line only (same as original dual-pane).
                // Hit target stays that 1px strip — no thick empty gutter.
                let line = cx.theme().border;
                match dir {
                    PaneSplitDir::Horizontal => {
                        let path_drag = path_ss.clone();
                        let start_ratio = r;
                        // ~9px hit zone overlapping neighbors; only the center 1px is drawn.
                        let gutter = div()
                            .id(format!("pane-split-h-{path}"))
                            .w(px(9.))
                            .ml(px(-4.))
                            .mr(px(-4.))
                            .h_full()
                            .flex_shrink_0()
                            .flex()
                            .items_center()
                            .justify_center()
                            .occlude()
                            .cursor_col_resize()
                            .child(div().w(px(1.)).h_full().bg(line))
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, ev: &MouseDownEvent, _, cx| {
                                    cx.stop_propagation();
                                    let start_pos = f32::from(ev.position.x);
                                    this.pane_split_drag =
                                        Some((path_drag.clone(), true, start_pos, start_ratio));
                                    cx.notify();
                                }),
                            );
                        div()
                            .flex()
                            .flex_row()
                            .flex_1()
                            .min_h_0()
                            .min_w_0()
                            .size_full()
                            .overflow_hidden()
                            .child(
                                div()
                                    .w(relative(r))
                                    .min_w_0()
                                    .h_full()
                                    .overflow_hidden()
                                    .child(a),
                            )
                            .child(gutter)
                            .child(
                                div()
                                    .w(relative((1.0 - r).max(0.15)))
                                    .min_w_0()
                                    .h_full()
                                    .overflow_hidden()
                                    .child(b),
                            )
                            .into_any_element()
                    }
                    PaneSplitDir::Vertical => {
                        let path_drag = path_ss.clone();
                        let start_ratio = r;
                        let gutter = div()
                            .id(format!("pane-split-v-{path}"))
                            .h(px(9.))
                            .mt(px(-4.))
                            .mb(px(-4.))
                            .w_full()
                            .flex_shrink_0()
                            .flex()
                            .items_center()
                            .justify_center()
                            .occlude()
                            .cursor_row_resize()
                            .child(div().h(px(1.)).w_full().bg(line))
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, ev: &MouseDownEvent, _, cx| {
                                    cx.stop_propagation();
                                    let start_pos = f32::from(ev.position.y);
                                    this.pane_split_drag =
                                        Some((path_drag.clone(), false, start_pos, start_ratio));
                                    cx.notify();
                                }),
                            );
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_h_0()
                            .min_w_0()
                            .size_full()
                            .overflow_hidden()
                            .child(
                                div()
                                    .h(relative(r))
                                    .min_h_0()
                                    .min_w_0()
                                    .w_full()
                                    .overflow_hidden()
                                    .child(a),
                            )
                            .child(gutter)
                            .child(
                                div()
                                    .h(relative((1.0 - r).max(0.15)))
                                    .min_h_0()
                                    .min_w_0()
                                    .w_full()
                                    .overflow_hidden()
                                    .child(b),
                            )
                            .into_any_element()
                    }
                }
            }
        }
    }


    fn save_active_tab_paths(&mut self, cx: &mut Context<Self>) {
        if let Some((id, _)) = self.workspace_tabs.get(self.active_tab) {
            let id = *id;
            let left_path = self.mid_left.read(cx).path.clone();
            let right_path = self.mid_right.read(cx).path.clone();
            self.tab_states.insert(
                id,
                TabPaneState {
                    left_path,
                    right_path,
                },
            );
        }
    }

    fn apply_tab_paths(&mut self, ix: usize, cx: &mut Context<Self>) {
        let Some((id, _)) = self.workspace_tabs.get(ix) else {
            return;
        };
        let id = *id;
        let Some(state) = self.tab_states.get(&id).cloned() else {
            return;
        };
        let left = state.left_path.to_string();
        let right = state.right_path.to_string();
        // Tab path restore must not push Back/Forward history.
        self.mid_left.update(cx, |p, cx| {
            p.apply_path_no_history(SharedString::from(left), cx);
        });
        self.mid_right.update(cx, |p, cx| {
            p.apply_path_no_history(SharedString::from(right), cx);
        });
    }

    fn set_active_tab(&mut self, ix: usize, cx: &mut Context<Self>) {
        if ix >= self.workspace_tabs.len() || ix == self.active_tab {
            return;
        }
        self.save_active_tab_paths(cx);
        self.tab_anim_from = self.active_tab;
        self.active_tab = ix;
        self.tab_anim_epoch = self.tab_anim_epoch.wrapping_add(1);
        self.apply_tab_paths(ix, cx);
        cx.notify();
        self.persist_session(cx);
    }

    /// Swap active tab with previous (delta=-1) or next (delta=+1).
    fn swap_active_tab(&mut self, delta: i32, cx: &mut Context<Self>) {
        let n = self.workspace_tabs.len();
        if n < 2 {
            return;
        }
        self.save_active_tab_paths(cx);
        let i = self.active_tab;
        let j = if delta < 0 {
            if i == 0 { n - 1 } else { i - 1 }
        } else {
            (i + 1) % n
        };
        self.workspace_tabs.swap(i, j);
        self.active_tab = j;
        self.tab_anim_from = i;
        self.tab_anim_epoch = self.tab_anim_epoch.wrapping_add(1);
        cx.notify();
        self.persist_session(cx);
    }

    fn add_workspace_tab(&mut self, cx: &mut Context<Self>) {
        self.save_active_tab_paths(cx);
        let id = self.next_tab_id;
        self.next_tab_id += 1;
        let left_path = self.mid_left.read(cx).path.clone();
        let right_path = self.mid_right.read(cx).path.clone();
        self.tab_states.insert(
            id,
            TabPaneState {
                left_path,
                right_path,
            },
        );
        self.workspace_tabs
            .push((id, SharedString::from(format!("页签{id}"))));
        let new_ix = self.workspace_tabs.len() - 1;
        self.tab_anim_from = self.active_tab;
        self.active_tab = new_ix;
        self.tab_anim_epoch = self.tab_anim_epoch.wrapping_add(1);
        cx.notify();
        self.persist_session(cx);
    }

    fn close_workspace_tab(&mut self, ix: usize, cx: &mut Context<Self>) {
        if self.workspace_tabs.len() <= 1 {
            return;
        }
        if let Some((id, _)) = self.workspace_tabs.get(ix) {
            if self.pinned_tabs.contains(id) {
                return;
            }
        }
        let closing_active = self.active_tab == ix;
        if let Some((id, _)) = self.workspace_tabs.get(ix) {
            let id = *id;
            self.pinned_tabs.remove(&id);
            self.tab_states.remove(&id);
        }
        self.workspace_tabs.remove(ix);
        if closing_active {
            if self.active_tab >= self.workspace_tabs.len() {
                self.active_tab = self.workspace_tabs.len().saturating_sub(1);
            }
            self.apply_tab_paths(self.active_tab, cx);
        } else if self.active_tab > ix {
            self.active_tab -= 1;
        }
        cx.notify();
        self.persist_session(cx);
    }

    fn toggle_pin_tab(&mut self, ix: usize, cx: &mut Context<Self>) {
        if let Some((id, _)) = self.workspace_tabs.get(ix) {
            let id = *id;
            if !self.pinned_tabs.remove(&id) {
                self.pinned_tabs.insert(id);
            }
            cx.notify();
            self.persist_session(cx);
        }
    }

    fn set_tab_color(&mut self, ix: usize, color: Option<String>, cx: &mut Context<Self>) {
        if let Some((id, _)) = self.workspace_tabs.get(ix) {
            let id = *id;
            match color {
                Some(c) => {
                    self.tab_colors.insert(id, c);
                }
                None => {
                    self.tab_colors.remove(&id);
                }
            }
            cx.notify();
            self.persist_session(cx);
        }
    }

    fn rename_workspace_tab(&mut self, ix: usize, name: impl Into<SharedString>, cx: &mut Context<Self>) {
        let name = name.into();
        let trimmed = name.to_string();
        let trimmed = trimmed.trim();
        if trimmed.is_empty() {
            return;
        }
        if let Some((_, title)) = self.workspace_tabs.get_mut(ix) {
            *title = SharedString::from(trimmed.to_string());
            cx.notify();
        }
        self.persist_session(cx);
    }

    fn persist_session(&self, cx: &App) {
        let mut tabs = Vec::new();
        for (ix, (id, title)) in self.workspace_tabs.iter().enumerate() {
            let (left, right) = if ix == self.active_tab {
                (
                    self.mid_left.read(cx).path.to_string(),
                    self.mid_right.read(cx).path.to_string(),
                )
            } else if let Some(s) = self.tab_states.get(id) {
                (s.left_path.to_string(), s.right_path.to_string())
            } else {
                (
                    self.mid_left.read(cx).path.to_string(),
                    self.mid_right.read(cx).path.to_string(),
                )
            };
            tabs.push(session::SessionTab {
                id: *id,
                title: title.to_string(),
                pinned: self.pinned_tabs.contains(id),
                color: self.tab_colors.get(id).cloned(),
                left_path: left,
                right_path: right,
            });
        }
        let appearance = session::load_session().and_then(|s| s.appearance);
        let state = session::make_state_with_appearance(
            self.active_tab,
            self.next_tab_id,
            tabs,
            appearance,
        );
        let _ = session::save_session(&state);
    }
}

impl EventEmitter<PanelEvent> for CenterShell {}

impl Focusable for CenterShell {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl BasePanel for CenterShell {
    fn panel_name(&self) -> &'static str {
        "center-shell"
    }

    fn closable(&self, _: &App) -> bool {
        false
    }

    fn zoomable(&self, _: &App) -> bool {
        false
    }
}

impl Panel for CenterShell {
    fn title(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        SharedString::from("")
    }

    fn zoom_control(&self, _: &App) -> Option<gpui_kit::component::dock::PanelControl> {
        None
    }

    fn inner_padding(&self, _: &App) -> bool {
        false
    }

    fn title_bar(&self, _: &App) -> bool {
        false
    }
}

impl Render for CenterShell {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // Workspace tabs live in the window title bar (StoryWorkspace chrome).
        div()
            .flex()
            .flex_col()
            .size_full()
            .min_w_0()
            .min_h_0()
            .overflow_hidden()
            .on_mouse_move(cx.listener(|this, ev: &MouseMoveEvent, window, cx| {
                let Some((path, horiz, start_pos, start_ratio)) = this.pane_split_drag.clone() else {
                    return;
                };
                // Button released outside / missed mouse_up → stop sticking to cursor.
                if !ev.dragging() {
                    this.pane_split_drag = None;
                    cx.notify();
                    return;
                }
                let pos = if horiz {
                    f32::from(ev.position.x)
                } else {
                    f32::from(ev.position.y)
                };
                let parent = if horiz {
                    f32::from(window.viewport_size().width).max(1.)
                } else {
                    f32::from(window.viewport_size().height).max(1.)
                };
                let new_ratio = (start_ratio + (pos - start_pos) / parent).clamp(0.15, 0.85);
                if this.layout.set_ratio_at_path(path.as_ref(), new_ratio) {
                    cx.notify();
                }
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    if this.pane_split_drag.take().is_some() {
                        cx.notify();
                    }
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    if this.pane_split_drag.take().is_some() {
                        cx.notify();
                    }
                }),
            )
            .child(self.render_layout(&self.layout, "0", cx))
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
/// Generic confirm dialog (reuse conflict_prompt pattern).
struct ConfirmPrompt {
    title: SharedString,
    body: SharedString,
    /// "empty_recycle" | "permanent_delete" | custom
    kind: SharedString,
}

struct PickPrompt {
    title: SharedString,
    items: Vec<SharedString>,
    index: usize,
}

enum PasteConflictPolicy {
    Skip,
    Overwrite,
    Rename,
}

struct PasteConflict {
    kind: ClipKind,
    paths: Vec<PathBuf>,
    dest_dir: PathBuf,
    colliding: Vec<String>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum ClipKind {
    Copy,
    Cut,
}


#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum BgTaskState {
    Running,
    Done,
    Failed,
    Cancelled,
}

#[derive(Clone, Debug)]
struct BgTask {
    id: u64,
    label: SharedString,
    detail: SharedString,
    done: u64,
    total: u64,
    eta: SharedString,
    kind: SharedString, // 复制/移动/删除
    state: BgTaskState,
    cancel: Arc<AtomicBool>,
}

impl BgTask {
    fn pct(&self) -> u32 {
        if self.total == 0 {
            0
        } else {
            ((self.done * 100) / self.total).min(100) as u32
        }
    }

    fn state_label(&self) -> &'static str {
        match self.state {
            BgTaskState::Running => "运行中",
            BgTaskState::Done => "完成",
            BgTaskState::Failed => "失败",
            BgTaskState::Cancelled => "已取消",
        }
    }
}

pub struct StoryWorkspace {
    dock_area: Entity<DockArea>,
    skin: Rc<DockSkin>,
    last_layout_state: Option<DockAreaState>,
    _save_layout_task: Option<Task<()>>,
    search_input: Entity<InputState>,
    recursive_search: bool,
    /// Magnifier lit: search only the active pane folder; unlit: all disks.
    search_local_folder: bool,
    /// Last applied search placeholder (avoid set_placeholder notify loops).
    search_ph_cache: String,
    pane_sel: Entity<PaneSelection>,
    center_shell: Entity<CenterShell>,
    mid_left: Entity<MidColumnPanel>,
    mid_right: Entity<MidColumnPanel>,
    clipboard: Option<(ClipKind, Vec<PathBuf>)>,
    status_msg: SharedString,
    yazi_cfg: yazi_cfg::YaziConfigSummary,
    chooser: yazi_chooser::ChooserMode,
    palette_open: bool,
    palette_query: String,
    palette_index: usize,
    settings_open: bool,
    /// Instant settings was opened — ignore backdrop close for ~400ms.
    settings_opened_at: Option<Instant>,
    /// Fade epoch bumps on each open/close (with_animation opacity).
    settings_fade_epoch: u64,
    /// Closing: animate opacity then actually close.
    settings_closing: bool,
    _settings_close_task: Option<Task<()>>,
    /// Remote / SFTP overlay
    remote_open: bool,
    remote_session: yazi_remote::RemoteSession,
    remote_entries: Vec<yazi_remote::RemoteEntry>,
    remote_selected: Option<String>,
    remote_status: SharedString,
    remote_bookmarks: Vec<yazi_remote::RemoteBookmark>,
    remote_connected: bool,
    keymap_open: bool,
    bulk_rename_open: bool,
    bulk_rename_pattern: String,
    /// Bulk create overlay: draft lines or count.
    bulk_create_open: bool,
    bulk_create_is_dir: bool,
    bulk_create_draft: String,
    /// Help / keybinding overlay (F1 / Ctrl+/).
    help_open: bool,
    /// Floating quick-look peek overlay (Ctrl+Shift+P).
    quick_look_open: bool,
    /// Generic confirm dialog (dangerous ops).
    confirm_prompt: Option<ConfirmPrompt>,
    /// Generic pick list overlay.
    pick_prompt: Option<PickPrompt>,
    /// Content search mode (rg) when recursive search is on.
    content_search: bool,
    /// Local DDS / ya-emit hub.
    dds_hub: Option<yazi_dds::DdsHub>,
    /// Weak handle to right-dock PreviewPanel for [ ] seek.
    preview_panel: Option<WeakEntity<PreviewPanel>>,
    /// Pane listing error (VFS / local) status line.
    pane_list_error: Option<SharedString>,
    conflict_prompt: Option<PasteConflict>,
    search_hits: Vec<yazi_search::SearchHit>,
    search_hits_open: bool,
    /// Root for tree-shaped local search results (None = all-disk forest).
    search_tree_root: Option<PathBuf>,
    search_needle: String,
    /// Bumped on each chrome-search request; stale bg results are ignored.
    search_gen: u64,
    search_busy: bool,
    _search_task: Option<Task<()>>,
    search_cancel: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    bg_tasks: Vec<BgTask>,
    next_task_id: u64,
    tasks_open: bool,
    layout_cycle: u8,
    undo_stack: Vec<EditOp>,
    redo_stack: Vec<EditOp>,
    /// Workspace tab inline rename (no modal).
    tab_rename_ix: Option<usize>,
    tab_rename_draft: String,
    /// Whole-label selection highlight while renaming a tab.
    tab_rename_selected: bool,
    tab_rename_original: String,
    tab_rename_input: Entity<InputState>,
    tab_rename_commit_on_blur: bool,
    /// Spotter (fuzzy jump) overlay.
    spotter_open: bool,
    spotter_input: Entity<InputState>,
    spotter_index: usize,
    /// which-key leader hint.
    which_key_open: bool,
    _which_key_task: Option<Task<()>>,
    /// Debounced session persist.
    _session_save_task: Option<Task<()>>,
    /// Re-pin Kami after story Default Light watch clobber.
    _kami_repin_task: Option<Task<()>>,
    _fs_watch_tasks: Vec<Task<()>>,
    session_fingerprint: u64,
    /// Debounce pending fingerprint refresh.
    fs_debounce_left: Option<SharedString>,
    fs_debounce_right: Option<SharedString>,
    /// Optional native watches (Windows).
    _dir_watch_left: Option<win_dir_watch::DirWatch>,
    _dir_watch_right: Option<win_dir_watch::DirWatch>,
    /// Last known appearance for session persist ("dark"/"light").
    appearance: String,
    /// Remote rename draft.
    remote_rename_draft: String,
    remote_mkdir_name: String,
    /// App settings (appearance / click / menu / themes).
    app_settings: app_settings::AppSettings,
    menu_row_drag: Option<settings_menu::MenuRowDrag>,
    settings_tab: u8,
    /// Appearance sub-page: None = theme list; Some(name) = color editor for that theme.
    settings_appearance_page: Option<String>,
    /// Menu sub-page: None = scheme list; Some(id) = scheme editor.
    settings_menu_page: Option<String>,
    settings_float: ui_float_win::FloatWin,
    remote_float: ui_float_win::FloatWin,
    settings_color_pickers: Option<std::collections::HashMap<String, Entity<ColorPickerState>>>,
    settings_theme_input: Entity<InputState>,
    remote_host_input: Entity<InputState>,
    remote_port_input: Entity<InputState>,
    remote_user_input: Entity<InputState>,
    remote_key_input: Entity<InputState>,
    remote_pass_input: Entity<InputState>,
    remote_path_input: Entity<InputState>,
    /// Settings Gallery demo state (tab 4) — not persisted.
    gallery_toggle_a: bool,
    gallery_toggle_b: bool,
    gallery_select: u8,
    gallery_input: Entity<InputState>,
    gallery_step: i32,
    gallery_card: u8,
    gallery_radio: u8,
    gallery_segment: u8,
    gallery_disabled_on: bool,
}

struct DockAreaTab {
    id: &'static str,
    version: usize,
}

impl StoryWorkspace {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let (dock_area, skin) =
            DockSkin::dock_area(MAIN_DOCK_AREA.id, Some(MAIN_DOCK_AREA.version), window, cx);
        let weak_dock_area = dock_area.downgrade();
        skin.set_toggle_button_visible(false, cx);

        // Keep step1 chrome; always seed default docks (skip stale docks-step1.json panels).
        let pane_sel = PaneSelection::new(cx);
        let (center_shell, preview_panel) =
            Self::reset_default_layout(weak_dock_area, pane_sel.clone(), window, cx);
        let mid_left = center_shell.read(cx).mid_left.clone();
        let mid_right = center_shell.read(cx).mid_right.clone();
        let preview_panel_weak = preview_panel.downgrade();
        let search_input =
            cx.new(|cx| InputState::new(window, cx).placeholder("搜索所有磁盘"));
        cx.subscribe(&search_input, |this, _input, event, cx| {
            match event {
                InputEvent::Change => {
                    this.apply_search_filter(cx);
                }
                InputEvent::Blur => {
                    // Outside click / focus move: stop filter key-capture.
                    this.active_mid(cx).update(cx, |m, cx| {
                        if m.filter_focused {
                            m.filter_focused = false;
                            cx.notify();
                        }
                    });
                }
                _ => {}
            }
        })
        .detach();
        cx.subscribe(&pane_sel, |this, sel, _, cx| {
            let (status, do_refresh, commit_tab) = sel.update(cx, |s, _| {
                (
                    s.shell_op_status.take(),
                    std::mem::take(&mut s.pending_refresh_mids),
                    std::mem::take(&mut s.pending_tab_rename_commit),
                )
            });
            if let Some(msg) = status {
                this.status_msg = msg;
            }
            if do_refresh {
                for mid in this.all_mids(cx) {
                    mid.update(cx, |m, cx| {
                        m.fs_fingerprint = m.fs_fingerprint.wrapping_add(1);
                        cx.notify();
                    });
                }
            }
            if commit_tab && this.tab_rename_ix.is_some() {
                this.apply_tab_rename(cx);
            }
            cx.notify();
        }).detach();

        let mut this = Self {
            dock_area,
            skin,
            last_layout_state: None,
            _save_layout_task: None,
            search_input,
            recursive_search: false,
            search_local_folder: false,
            search_ph_cache: "搜索所有磁盘".into(),
            pane_sel,
            center_shell,
            mid_left,
            mid_right,
            clipboard: None,
            status_msg: SharedString::from(""),
            yazi_cfg: yazi_cfg::load_yazi_config(),
            chooser: yazi_chooser::ChooserMode::parse_args(std::env::args()),
            palette_open: false,
            palette_query: String::new(),
            palette_index: 0,
            settings_open: false,
            settings_opened_at: None,
            settings_fade_epoch: 0,
            settings_closing: false,
            _settings_close_task: None,
            remote_open: false,
            remote_session: yazi_remote::default_session(),
            remote_entries: Vec::new(),
            remote_selected: None,
            remote_status: SharedString::from(
                if yazi_remote::ssh_available() {
                    "填写主机后点「连接」。支持密钥或密码（SSH_ASKPASS）。"
                } else {
                    yazi_remote::openssh_install_hint()
                }
            ),
            remote_bookmarks: yazi_remote::load_bookmarks(),
            remote_connected: false,
            keymap_open: false,
            bulk_rename_open: false,
            bulk_rename_pattern: "{stem}_{i}.{ext}".into(),
            bulk_create_open: false,
            bulk_create_is_dir: false,
            bulk_create_draft: String::new(),
            help_open: false,
            quick_look_open: false,
            confirm_prompt: None,
            pick_prompt: None,
            content_search: false,
            dds_hub: yazi_dds::DdsHub::start().ok(),
            preview_panel: Some(preview_panel_weak),
            pane_list_error: None,
            conflict_prompt: None,
            search_hits: Vec::new(),
            search_hits_open: false,
            search_tree_root: None,
            search_needle: String::new(),
            search_gen: 0,
            search_busy: false,
            _search_task: None,
            search_cancel: None,
            bg_tasks: Vec::new(),
            next_task_id: 1,
            tasks_open: false,
            layout_cycle: 0,
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            tab_rename_ix: None,
            tab_rename_draft: String::new(),
            tab_rename_selected: false,
            tab_rename_original: String::new(),
            tab_rename_input: cx.new(|cx| InputState::new(window, cx)),
            tab_rename_commit_on_blur: false,
            spotter_open: false,
            spotter_input: cx.new(|cx| InputState::new(window, cx).placeholder("快速跳转…")),
            settings_theme_input: cx.new(|cx| InputState::new(window, cx).placeholder("主题名称")),
            remote_host_input: cx.new(|cx| InputState::new(window, cx).placeholder("主机")),
            remote_port_input: cx.new(|cx| InputState::new(window, cx).placeholder("22")),
            remote_user_input: cx.new(|cx| InputState::new(window, cx).placeholder("用户")),
            remote_key_input: cx.new(|cx| InputState::new(window, cx).placeholder("密钥路径")),
            remote_pass_input: cx.new(|cx| InputState::new(window, cx).placeholder("密码")),
            remote_path_input: cx.new(|cx| InputState::new(window, cx).placeholder("远程路径")),
            gallery_toggle_a: true,
            gallery_toggle_b: false,
            gallery_select: 1,
            gallery_input: cx.new(|cx| InputState::new(window, cx).placeholder("示例占位文字…")),
            gallery_step: 4,
            gallery_card: 1,
            gallery_radio: 0,
            gallery_segment: 1,
            gallery_disabled_on: false,
            spotter_index: 0,
            which_key_open: false,
            _which_key_task: None,
            _session_save_task: None,
            _kami_repin_task: None,
            _fs_watch_tasks: Vec::new(),
            session_fingerprint: 0,
            fs_debounce_left: None,
            fs_debounce_right: None,
            _dir_watch_left: None,
            _dir_watch_right: None,
            appearance: if cx.theme().mode.is_dark() { "dark".into() } else { "light".into() },
            remote_rename_draft: String::new(),
            remote_mkdir_name: "new_folder".into(),
            app_settings: app_settings::load(),
            menu_row_drag: None,
            settings_tab: 0,
            settings_appearance_page: None,
            settings_menu_page: None,
            settings_float: ui_float_win::FloatWin::new("设置", 900., 600.),
            remote_float: ui_float_win::FloatWin::new("远程 / SFTP", 780., 640.),
            settings_color_pickers: None,
            // inputs already set above
        };
        yazi_remote::apply_last_to_session(&mut this.remote_session);
        if let Some(g) = this.app_settings.settings_float.clone() {
            this.settings_float.x = g.x; this.settings_float.y = g.y;
            this.settings_float.w = g.w; this.settings_float.h = g.h;
        }
        if let Some(g) = this.app_settings.remote_float.clone() {
            this.remote_float.x = g.x; this.remote_float.y = g.y;
            this.remote_float.w = g.w; this.remote_float.h = g.h;
        }
        this.sync_session_to_remote_inputs(window, cx);
        this.subscribe_remote_inputs(cx);
        // Prefer app-settings appearance when present (load() already reconciled
        // light appearance ↔ light chrome so titlebar is not #1e1e1e on light UI).
        this.app_settings.reconcile_chrome_with_appearance();
        sync_chrome_surfaces(&this.app_settings, cx);
        if this.app_settings.appearance == "dark" || this.app_settings.appearance == "light" {
            this.appearance = this.app_settings.appearance.clone();
        }
        // Keep GPUI theme mode aligned with app_settings so body matches chrome.
        {
            let want_dark = this.appearance == "dark";
            if want_dark != cx.theme().mode.is_dark() {
                Theme::change(
                    if want_dark {
                        ThemeMode::Dark
                    } else {
                        ThemeMode::Light
                    },
                    Some(window),
                    cx,
                );
            }
            let kami = matches!(
                this.app_settings.active_theme.as_deref(),
                Some("Kami") | Some("Kami Light") | None
            );
            if kami {
                Self::select_registry_kami(&this.appearance, cx);
            }
            sync_chrome_surfaces(&this.app_settings, cx);
        }
        // Re-pin Kami after story themes::init watch applies Default Light on ./themes.
        {
            let appearance = this.appearance.clone();
            let kami = matches!(
                this.app_settings.active_theme.as_deref(),
                Some("Kami") | Some("Kami Light") | None
            );
            if kami {
                this._kami_repin_task = Some(cx.spawn(async move |this, mut cx| {
                    cx.background_executor()
                        .timer(Duration::from_millis(120))
                        .await;
                    this.update(cx, |this, cx| {
                        Self::select_registry_kami(&appearance, cx);
                        sync_chrome_surfaces(&this.app_settings, cx);
                        cx.notify();
                    })
                    .ok();
                }));
            }
        }
        // Pane layout verbs (context/settings menus) need StoryWorkspace APIs.
        {
            let ws = cx.entity().downgrade();
            for mid in this.all_mids(cx) {
                mid.update(cx, |m, _| {
                    m.workspace = Some(ws.clone());
                });
            }
        }
        this.sync_cfg_to_mids(cx);
        this.sync_app_settings_to_mids(cx);
        this.load_session_into_shell(cx);
        this.apply_session_appearance(window, cx);
        this.spawn_fs_watchers(window, cx);
        cx.subscribe(&this.spotter_input, |this, input, event, cx| {
            if matches!(event, InputEvent::Change) && this.spotter_open {
                this.spotter_index = 0;
                let _ = input;
                cx.notify();
            }
        })
        .detach();

        cx.subscribe(&this.tab_rename_input, |this, input, event: &InputEvent, cx| {
            match event {
                InputEvent::Change => {
                    if this.tab_rename_ix.is_some() {
                        this.tab_rename_draft = input.read(cx).value().to_string();
                        this.tab_rename_selected = false;
                    }
                }
                InputEvent::PressEnter { .. } => {
                    if this.tab_rename_ix.is_some() {
                        this.apply_tab_rename(cx);
                    }
                }
                InputEvent::Blur => {
                    if this.tab_rename_commit_on_blur && this.tab_rename_ix.is_some() {
                        this.apply_tab_rename(cx);
                    }
                }
                _ => {}
            }
        })
        .detach();
        // Persist session when mid paths change (debounced).
        let mid_l = this.mid_left.clone();
        let mid_r = this.mid_right.clone();
        cx.observe(&mid_l, |this, _, cx| this.schedule_session_save(cx)).detach();
        cx.observe(&mid_r, |this, _, cx| this.schedule_session_save(cx)).detach();
        if this.chooser.enabled() {
            this.status_msg = SharedString::from("选择器模式：选中后 Enter 确认 / Esc 取消");
        }
        this
    }

    fn sync_cfg_to_mids(&mut self, cx: &mut Context<Self>) {
        let show = self.yazi_cfg.show_hidden;
        let dir_first = self.yazi_cfg.sort_dir_first;
        let linemode = self.yazi_cfg.linemode.clone();
        let sort_col = yazi_cfg::sort_col_from_by(&self.yazi_cfg.sort_by);
        let sort_asc = yazi_cfg::sort_asc_from_cfg(&self.yazi_cfg.sort_by, self.yazi_cfg.sort_reverse);
        for mid in &self.all_mids(cx) {
            mid.update(cx, |m, cx| {
                m.show_hidden = show;
                m.sort_dir_first = dir_first;
                m.linemode = linemode.clone();
                m.sort_col = sort_col;
                m.sort_asc = sort_asc;
                if win_owner::linemode_wants_attrs(&linemode) {
                    m.col_w_kind = m.col_w_kind.max(96.);
                }
                cx.notify();
            });

        }
    }

    fn all_mids(&self, cx: &App) -> Vec<Entity<MidColumnPanel>> {
        self.center_shell.read(cx).all_panes()
    }

    fn active_mid(&self, cx: &App) -> Entity<MidColumnPanel> {
        let id = self.pane_sel.read(cx).active.clone();
        if let Some(m) = self.center_shell.read(cx).pane_by_id(id.as_ref()) {
            return m;
        }
        if id.as_ref() == "mid-right" {
            self.mid_right.clone()
        } else {
            self.mid_left.clone()
        }
    }

    fn add_pane_relative(&mut self, side: PaneSplitSide, cx: &mut Context<Self>) {
        let pane_sel = self.pane_sel.clone();
        let result = self.center_shell.update(cx, |shell, cx| {
            shell.add_pane_relative(side, &pane_sel, cx)
        });
        match result {
            Ok(id) => {
                // Observe new mid for session persist (primary two already observed at init).
                if let Some(mid) = self.center_shell.read(cx).pane_by_id(id.as_ref()) {
                    cx.observe(&mid, |this, _, cx| this.schedule_session_save(cx)).detach();
                }
                // Re-push menu_system / custom_menu_items so blank+file menus match originals.
                self.sync_app_settings_to_mids(cx);
                self.set_status(format!("已添加窗格 {id}"), cx);
            }
            Err(msg) => self.set_status(msg, cx),
        }
        cx.notify();
    }

    fn close_active_pane(&mut self, cx: &mut Context<Self>) {
        let pane_sel = self.pane_sel.clone();
        let result = self.center_shell.update(cx, |shell, cx| {
            shell.close_active_pane(&pane_sel, cx)
        });
        match result {
            Ok(()) => self.set_status("已关闭窗格", cx),
            Err(msg) => self.set_status(msg, cx),
        }
        cx.notify();
    }

    fn equalize_panes(&mut self, cx: &mut Context<Self>) {
        self.center_shell.update(cx, |shell, cx| {
            shell.equalize_panes(cx);
        });
        self.set_status("已均分窗格", cx);
        cx.notify();
    }

    fn save_layout(
        &mut self,
        dock_area: &Entity<DockArea>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let dock_area = dock_area.clone();
        self._save_layout_task = Some(cx.spawn_in(window, async move |story, window| {
            window
                .background_executor()
                .timer(Duration::from_secs(10))
                .await;

            _ = story.update_in(window, move |this, _, cx| {
                let state = dock_area.read(cx).dump(cx);
                if Some(&state) == this.last_layout_state.as_ref() {
                    return;
                }
                this.last_layout_state = Some(state.clone());
                Self::save_state(&state).unwrap();
            });
        }));
    }

    fn save_state(state: &DockAreaState) -> Result<()> {
        let json = serde_json::to_string_pretty(state)?;
        std::fs::write(STATE_FILE, json)?;
        Ok(())
    }

    fn load_layout(
        dock_area: Entity<DockArea>,
        window: &mut Window,
        cx: &mut App,
    ) -> Result<()> {
        let json = std::fs::read_to_string(STATE_FILE)?;
        let state: DockAreaState = serde_json::from_str(&json)?;
        if state.version != Some(MAIN_DOCK_AREA.version) {
            anyhow::bail!("layout version mismatch");
        }

        dock_area.update(cx, |dock_area, cx| {
            dock_area.load(state, window, cx).context("load layout")?;
            for placement in [DockPlacement::Left, DockPlacement::Right] {
                dock_area.set_dock_collapsible(placement, true, window, cx);
            }
            Ok::<(), anyhow::Error>(())
        })
    }

    fn reset_default_layout(
        dock_area: WeakEntity<DockArea>,
        pane_sel: Entity<PaneSelection>,
        window: &mut Window,
        cx: &mut App,
    ) -> (Entity<CenterShell>, Entity<PreviewPanel>) {
        let center_shell = CenterShell::new(pane_sel.clone(), cx);
        let mid_left_e = center_shell.read(cx).mid_left.clone();
        let mid_right_e = center_shell.read(cx).mid_right.clone();
        let left = LeftDockShell::new(mid_left_e.downgrade(), cx);
        mid_left_e.update(cx, |m, _| {
            m.left_dock = Some(left.downgrade());
        });
        mid_right_e.update(cx, |m, _| {
            m.left_dock = Some(left.downgrade());
        });
        let preview = PreviewPanel::new(pane_sel, center_shell.clone(), mid_left_e, mid_right_e, cx);

        let left_panels = DockLayout::tabs().panel_view(panel_handle(left), cx);

        let center = DockLayout::tabs().panel_view(panel_handle(center_shell.clone()), cx);
        let right_panels = DockLayout::tabs().panel_view(panel_handle(preview.clone()), cx);

        _ = dock_area.update(cx, |view, cx| {
            view.set_center(center, window, cx);
            view.set_dock(DockPlacement::Left, left_panels, window, cx);
            view.set_dock_size(DockPlacement::Left, px(150.), window, cx);
            view.set_dock_collapsible(DockPlacement::Left, true, window, cx);

            view.set_dock(DockPlacement::Right, right_panels, window, cx);
            view.set_dock_size(DockPlacement::Right, px(260.), window, cx);
            view.set_dock_collapsible(DockPlacement::Right, true, window, cx);

            if view.has_dock(DockPlacement::Bottom) {
                view.remove_dock(DockPlacement::Bottom, window, cx);
            }

            Self::save_state(&view.dump(cx)).unwrap();
        });
        (center_shell, preview)
    }

    pub fn new_local(cx: &mut App) -> Task<anyhow::Result<WindowHandle<Root>>> {
        let mut window_size = size(px(1600.0), px(1200.0));
        if let Some(display) = cx.primary_display() {
            let display_size = display.bounds().size;
            window_size.width = window_size.width.min(display_size.width * 0.85);
            window_size.height = window_size.height.min(display_size.height * 0.85);
        }

        let window_bounds = Bounds::centered(None, window_size, cx);

        cx.spawn(async move |cx| {
            let options = WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(window_bounds)),
                window_min_size: Some(gpui_kit::Size {
                    width: px(640.),
                    height: px(480.),
                }),
                #[cfg(target_os = "linux")]
                window_background: gpui_kit::WindowBackgroundAppearance::Transparent,
                #[cfg(target_os = "linux")]
                window_decorations: Some(gpui_kit::WindowDecorations::Client),
                kind: WindowKind::Normal,
                ..TitleBar::window_options()
            };

            let window = cx.open_window(options, |window, cx| {
                let story_view = cx.new(|cx| StoryWorkspace::new(window, cx));
                cx.new(|cx| Root::new(story_view, window, cx))
            })?;

            window
                .update(cx, |_, window, cx| {
                    window.set_rem_size(px(14.));
                    // Show without forcing foreground — avoids covering the user's current app.
                    let title = if yazi_chooser::ChooserMode::parse_args(std::env::args()).enabled() {
                        "OwlCommander [Chooser]"
                    } else {
                        "OwlCommander"
                    };
                    window.set_window_title(title);
                    cx.on_release(|_, cx| {
                        cx.quit();
                    })
                    .detach();
                })
                .expect("failed to update window");

            Ok(window)
        })
    }

    fn selected_path(&self, cx: &App) -> Option<PathBuf> {
        self.active_mid(cx)
            .read(cx)
            .selected
            .as_ref()
            .map(|s| PathBuf::from(s.as_ref()))
    }

    fn set_status(&mut self, msg: impl Into<SharedString>, cx: &mut Context<Self>) {
        self.status_msg = msg.into();
        cx.notify();
    }

    fn push_bg_task(&mut self, kind: &str, label: impl Into<SharedString>, total: u64, cx: &mut Context<Self>) -> u64 {
        let id = self.next_task_id;
        self.next_task_id += 1;
        self.bg_tasks.push(BgTask {
            id,
            label: label.into(),
            detail: SharedString::from(""),
            done: 0,
            total: total.max(1),
            eta: SharedString::from("计算中…"),
            kind: SharedString::from(kind),
            state: BgTaskState::Running,
            cancel: Arc::new(AtomicBool::new(false)),
        });
        // Keep queue bounded: drop oldest finished beyond last 5.
        let finished: Vec<u64> = self
            .bg_tasks
            .iter()
            .filter(|t| t.state != BgTaskState::Running)
            .map(|t| t.id)
            .collect();
        if finished.len() > 40 {
            let drop_n = finished.len() - 40;
            let drop_ids: std::collections::HashSet<u64> =
                finished.into_iter().take(drop_n).collect();
            self.bg_tasks.retain(|t| !drop_ids.contains(&t.id));
        }
        self.tasks_open = true;
        cx.notify();
        id
    }

    fn update_bg_task(&mut self, id: u64, done: u64, detail: impl Into<SharedString>, eta: impl Into<SharedString>, cx: &mut Context<Self>) {
        if let Some(t) = self.bg_tasks.iter_mut().find(|t| t.id == id) {
            t.done = done.min(t.total);
            t.detail = detail.into();
            t.eta = eta.into();
        }
        cx.notify();
    }

    fn finish_bg_task(&mut self, id: u64, cx: &mut Context<Self>) {
        if let Some(t) = self.bg_tasks.iter_mut().find(|t| t.id == id) {
            if t.state == BgTaskState::Running {
                t.state = BgTaskState::Done;
                t.eta = SharedString::from("完成");
                t.done = t.total;
            }
        }
        cx.notify();
        // Auto-remove completed after a short delay (via retain on next ops + prune).
        self.prune_finished_bg_tasks(cx);
    }

    fn fail_bg_task(&mut self, id: u64, msg: impl Into<SharedString>, cx: &mut Context<Self>) {
        if let Some(t) = self.bg_tasks.iter_mut().find(|t| t.id == id) {
            t.state = BgTaskState::Failed;
            t.eta = msg.into();
        }
        cx.notify();
        self.prune_finished_bg_tasks(cx);
    }

    fn cancel_bg_task(&mut self, id: u64, cx: &mut Context<Self>) {
        if let Some(t) = self.bg_tasks.iter_mut().find(|t| t.id == id) {
            if t.state == BgTaskState::Running {
                t.cancel.store(true, Ordering::Relaxed);
                t.state = BgTaskState::Cancelled;
                t.eta = SharedString::from("已取消");
            }
        }
        cx.notify();
        self.prune_finished_bg_tasks(cx);
    }

    fn prune_finished_bg_tasks(&mut self, cx: &mut Context<Self>) {
        let finished: Vec<u64> = self
            .bg_tasks
            .iter()
            .filter(|t| t.state != BgTaskState::Running)
            .map(|t| t.id)
            .collect();
        if finished.len() > 40 {
            let drop_n = finished.len() - 40;
            let drop_ids: std::collections::HashSet<_> =
                finished.into_iter().take(drop_n).collect();
            self.bg_tasks.retain(|t| !drop_ids.contains(&t.id));
        }
        if self.bg_tasks.iter().all(|t| t.state != BgTaskState::Running) && self.bg_tasks.is_empty() {
            self.tasks_open = false;
        }
        cx.notify();
    }

    fn should_track_paths(paths: &[PathBuf]) -> (bool, u64, usize) {
        let mut total = 0u64;
        let mut count = 0usize;
        fn walk(p: &std::path::Path, total: &mut u64, count: &mut usize) {
            *count += 1;
            if *count > 10_000 { return; }
            if p.is_file() {
                if let Ok(m) = std::fs::metadata(p) {
                    *total = total.saturating_add(m.len());
                }
            } else if p.is_dir() {
                if let Ok(rd) = std::fs::read_dir(p) {
                    for e in rd.flatten() {
                        walk(&e.path(), total, count);
                        if *count > 10_000 { return; }
                    }
                }
            }
        }
        for p in paths {
            walk(p.as_path(), &mut total, &mut count);
        }
        // Track when > 4MB or > 40 entries (large folder / many small files)
        let track = total > 4 * 1024 * 1024 || count > 40;
        (track, total, count)
    }

    fn format_bytes_ui(n: u64) -> String {
        const KB: f64 = 1024.0;
        const MB: f64 = KB * 1024.0;
        const GB: f64 = MB * 1024.0;
        let x = n as f64;
        if x >= GB {
            format!("{:.1} GB", x / GB)
        } else if x >= MB {
            format!("{:.1} MB", x / MB)
        } else if x >= KB {
            format!("{:.1} KB", x / KB)
        } else {
            format!("{n} B")
        }
    }




    fn link_selection(&mut self, symbolic: bool, cx: &mut Context<Self>) {
        self.link_selection_ex(symbolic, false, cx);
    }

    fn link_selection_ex(&mut self, symbolic: bool, relative: bool, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        if paths.is_empty() {
            self.set_status("未选中文件", cx);
            return;
        }
        let dest_dir = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        let mut ok = 0usize;
        let mut err = String::new();
        let mut priv_fail = false;
        for src in paths {
            let name = src.file_name().map(|n| n.to_os_string()).unwrap_or_default();
            let dest = yazi_ops::unique_child_path(&dest_dir, &name.to_string_lossy());
            let link_src: PathBuf = if symbolic && relative {
                path_relative_to(&dest_dir, &src)
            } else {
                src.clone()
            };
            #[cfg(windows)]
            let res = if symbolic {
                std::os::windows::fs::symlink_file(&link_src, &dest)
                    .or_else(|_| std::os::windows::fs::symlink_dir(&link_src, &dest))
            } else {
                std::fs::hard_link(&src, &dest)
            };
            #[cfg(not(windows))]
            let res = if symbolic {
                std::os::unix::fs::symlink(&link_src, &dest)
            } else {
                std::fs::hard_link(&src, &dest)
            };
            match res {
                Ok(()) => ok += 1,
                Err(e) => {
                    let es = format!("{e}");
                    let low = es.to_ascii_lowercase();
                    if low.contains("privilege")
                        || low.contains("permission")
                        || low.contains("os error 1314")
                        || low.contains("not privileged")
                    {
                        priv_fail = true;
                    }
                    if !err.is_empty() { err.push_str("; "); }
                    err.push_str(&es);
                }
            }
        }
        let kind = if !symbolic {
            "硬链接"
        } else if relative {
            "相对符号链接"
        } else {
            "符号链接"
        };
        if err.is_empty() {
            self.set_status(format!("已创建 {ok} 个{kind}"), cx);
        } else if priv_fail {
            self.set_status(
                format!(
                    "链接部分失败 ({ok} 成功): {err} — Windows 创建符号链接需要「开发人员模式」或管理员权限"
                ),
                cx,
            );
        } else {
            self.set_status(format!("链接部分失败 ({ok} 成功): {err}"), cx);
        }
    }

    fn bulk_rename_apply(&mut self, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        if paths.is_empty() {
            self.set_status("未选中文件", cx);
            return;
        }
        let pattern = self.bulk_rename_pattern.clone();
        let mut ok = 0usize;
        let mut err = String::new();
        for (i, src) in paths.iter().enumerate() {
            let original = src.file_name().and_then(|s| s.to_str()).unwrap_or("file");
            let new_name = yazi_ops::apply_bulk_rename_pattern(original, &pattern, i + 1);
            let dest = src.with_file_name(new_name);
            if dest == *src { continue; }
            match std::fs::rename(src, &dest) {
                Ok(()) => ok += 1,
                Err(e) => {
                    if !err.is_empty() { err.push_str("; "); }
                    err.push_str(&format!("{e}"));
                }
            }
        }
        self.bulk_rename_open = false;
        self.active_mid(cx).update(cx, |m, cx| { m.selected = None; m.selected_set.clear(); cx.notify(); });
        if err.is_empty() {
            self.set_status(format!("批量重命名 {ok} 项"), cx);
        } else {
            self.set_status(format!("批量重命名部分失败 ({ok}): {err}"), cx);
        }
    }

    fn confirm_chooser(&mut self, cx: &mut Context<Self>) {
        if !self.chooser.enabled() {
            self.set_status("当前不是 chooser 模式", cx);
            return;
        }
        let paths = self.selected_paths(cx);
        let cwd = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        match self.chooser.write_selection(&paths, Some(cwd.as_path())) {
            Ok(()) => {
                self.set_status("已写入 chooser 输出，即将退出", cx);
                cx.quit();
            }
            Err(e) => self.set_status(format!("chooser 失败: {e}"), cx),
        }
    }

    fn run_palette_action(&mut self, action: yazi_palette::PaletteAction, window: &mut Window, cx: &mut Context<Self>) {
        use yazi_palette::PaletteAction::*;
        self.palette_open = false;
        match action {
            NewTab => {
                self.center_shell.update(cx, |s, cx| { s.add_workspace_tab(cx); });
            }
            CloseTab => {
                let ix = self.center_shell.read(cx).active_tab;
                self.center_shell.update(cx, |s, cx| { s.close_workspace_tab(ix, cx); });
            }
            Up => self.active_mid(cx).update(cx, |m, cx| m.go_up(cx)),
            Refresh => {
                self.active_mid(cx).update(cx, |_m, cx| cx.notify());
                self.set_status("已刷新", cx);
            }
            SelectAll => self.active_mid(cx).update(cx, |m, cx| m.select_all_visible(cx)),
            ClearSelection => self.active_mid(cx).update(cx, |m, cx| {
                m.selected = None; m.selected_set.clear(); m.range_anchor = None; cx.notify();
            }),
            CopySelection => self.copy_selection(false, cx),
            CutSelection => self.copy_selection(true, cx),
            PasteClipboard => self.paste_clipboard(cx),
            DeleteSelection => self.delete_selection(cx),
            RenameSelection => self.rename_selection(window, cx),
            OpenSelection => self.open_selection(cx),
            HardLinkSelection => self.link_selection(false, cx),
            SymlinkSelection => self.link_selection(true, cx),
            OpenRecycleBin => {
                #[cfg(windows)]
                { let _ = std::process::Command::new("explorer").arg("shell:RecycleBinFolder").spawn(); }
                self.set_status("已打开回收站", cx);
            }
            ToggleTheme => {
                self.toggle_native_theme(window, cx);
            }
            ToggleShowHidden => {
                self.yazi_cfg.show_hidden = !self.yazi_cfg.show_hidden;
                let _ = yazi_cfg::write_user_mgr_overrides(&self.yazi_cfg);
                self.sync_cfg_to_mids(cx);
                self.set_status(format!("隐藏项: {}", if self.yazi_cfg.show_hidden {"显示"} else {"隐藏"}), cx);
            }
            ToggleSortDirFirst => {
                self.yazi_cfg.sort_dir_first = !self.yazi_cfg.sort_dir_first;
                let _ = yazi_cfg::write_user_mgr_overrides(&self.yazi_cfg);
                self.sync_cfg_to_mids(cx);
                self.set_status(format!("目录优先: {}", self.yazi_cfg.sort_dir_first), cx);
            }
            OpenKeymap => { self.keymap_open = true; cx.notify(); }
            OpenSettings => {
                self.open_settings_float(window, cx);
            }
            OpenRemote => self.open_remote_overlay(window, cx),
            ConfirmChooser => self.confirm_chooser(cx),
            CancelChooser => { if self.chooser.enabled() { cx.quit(); } }
            NewFile => self.create_in_active(false, window, cx),
            NewFolder => self.create_in_active(true, window, cx),
            BulkRename => { self.bulk_rename_open = true; cx.notify(); }
            FocusSearch => {
                self.set_status(SharedString::from("请点击标题栏搜索框"), cx);
                let _ = window;
            }
            CopyFullPath => self.copy_path_kind(0, cx),
            CopyParentPath => self.copy_path_kind(1, cx),
            CopyFileName => self.copy_path_kind(2, cx),
            CopyFileUrl => self.copy_path_kind(3, cx),
            ToggleHelp => self.toggle_help_overlay(cx),
            ToggleQuickLook => self.toggle_quick_look(cx),
            EmptyRecycleBin => self.request_empty_recycle_bin(cx),
            RelSymlink => self.link_selection_ex(true, true, cx),
            BulkCreate => self.open_bulk_create(false, cx),
            ExtractArchive => self.extract_selected_archives(cx),
            OpenSpotter => self.open_spotter(window, cx),
        }
        cx.notify();
    }

    fn create_in_active(&mut self, is_dir: bool, window: &mut Window, cx: &mut Context<Self>) {
        let dir = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        let base = if is_dir { "新建文件夹" } else { "新建文件.txt" };
        let mut dest = dir.join(base);
        let mut i = 1u32;
        while dest.exists() {
            dest = dir.join(if is_dir {
                format!("新建文件夹 ({i})")
            } else {
                format!("新建文件 ({i}).txt")
            });
            i += 1;
        }
        let res = if is_dir {
            std::fs::create_dir_all(&dest).map(|_| ())
        } else {
            std::fs::write(&dest, b"")
        };
        match res {
            Ok(()) => {
                let path = SharedString::from(dest.to_string_lossy().to_string());
                self.active_mid(cx).update(cx, |mid, cx| {
                    mid.begin_inline_rename(path, window, cx);
                });
                self.set_status(
                    format!("已创建: {}（输入新名称后 Enter 确认）", dest.display()),
                    cx,
                );
            }
            Err(e) => self.set_status(format!("创建失败: {e}"), cx),
        }
    }


    fn selected_paths(&self, cx: &App) -> Vec<PathBuf> {
        let mid = self.active_mid(cx).read(cx);
        if !mid.selected_set.is_empty() {
            mid.selected_set
                .iter()
                .map(|s| PathBuf::from(s.as_ref()))
                .collect()
        } else if let Some(s) = mid.selected.as_ref() {
            vec![PathBuf::from(s.as_ref())]
        } else {
            Vec::new()
        }
    }

    fn copy_selection(&mut self, cut: bool, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        if paths.is_empty() {
            self.set_status("未选中文件", cx);
            return;
        }
        let kind = if cut { ClipKind::Cut } else { ClipKind::Copy };
        let n = paths.len();
        let clip_paths = paths.clone();
        self.clipboard = Some((kind, paths));
        match win_clipboard::set_files_on_clipboard(&clip_paths, cut) {
            Ok(()) => self.set_status(
                format!("{}已暂存 {} 项（系统剪贴板）", if cut { "剪切" } else { "复制" }, n),
                cx,
            ),
            Err(e) => self.set_status(
                format!("{}已暂存 {} 项（系统剪贴板失败: {e}）", if cut { "剪切" } else { "复制" }, n),
                cx,
            ),
        }
    }

    fn paste_clipboard(&mut self, cx: &mut Context<Self>) {
        let (kind, paths) = if let Some((kind, paths)) = self.clipboard.clone() {
            (kind, paths)
        } else {
            match win_clipboard::get_files_from_clipboard() {
                Ok((paths, cut)) => {
                    let kind = if cut { ClipKind::Cut } else { ClipKind::Copy };
                    (kind, paths)
                }
                Err(e) => {
                    self.set_status(format!("剪贴板为空（{e}）"), cx);
                    return;
                }
            }
        };
        if paths.is_empty() {
            self.set_status("剪贴板为空", cx);
            return;
        }
        let dest_dir = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        let mut colliding = Vec::new();
        for src in &paths {
            let name = src
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "file".into());
            if dest_dir.join(&name).exists() {
                colliding.push(name);
            }
        }
        if !colliding.is_empty() {
            self.conflict_prompt = Some(PasteConflict {
                kind,
                paths,
                dest_dir,
                colliding,
            });
            self.set_status("粘贴冲突：请选择 跳过 / 覆盖 / 重命名", cx);
            return;
        }
        self.execute_paste(kind, &paths, &dest_dir, PasteConflictPolicy::Rename, cx);
    }

    fn execute_paste(
        &mut self,
        kind: ClipKind,
        paths: &[PathBuf],
        dest_dir: &PathBuf,
        policy: PasteConflictPolicy,
        cx: &mut Context<Self>,
    ) {
        let (track, total_bytes, _count) = Self::should_track_paths(paths);
        let kind_label = if matches!(kind, ClipKind::Cut) { "移动" } else { "复制" };
        let task_id = if track {
            Some(self.push_bg_task(
                kind_label,
                format!("到 {}", dest_dir.display()),
                total_bytes.max(1),
                cx,
            ))
        } else {
            None
        };
        let cancel_flag = task_id.and_then(|id| {
            self.bg_tasks
                .iter()
                .find(|t| t.id == id)
                .map(|t| t.cancel.clone())
        });

        // Precompute (src, dest, bytes) on UI thread — conflict policy / overwrite only.
        let mut jobs: Vec<(PathBuf, PathBuf, u64)> = Vec::new();
        let mut skipped = 0usize;
        for src in paths.iter() {
            let name = src
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "file".into());
            let preferred = dest_dir.join(&name);
            let dest = if preferred.exists() {
                match policy {
                    PasteConflictPolicy::Skip => {
                        skipped += 1;
                        continue;
                    }
                    PasteConflictPolicy::Overwrite => preferred,
                    PasteConflictPolicy::Rename => yazi_ops::unique_child_path(dest_dir, &name),
                }
            } else {
                preferred
            };
            if matches!(policy, PasteConflictPolicy::Overwrite) && dest.exists() {
                let _ = if dest.is_dir() {
                    std::fs::remove_dir_all(&dest)
                } else {
                    std::fs::remove_file(&dest)
                };
            }
            let file_bytes = std::fs::metadata(src).map(|m| m.len()).unwrap_or(1);
            jobs.push((src.clone(), dest, file_bytes));
        }

        if matches!(kind, ClipKind::Cut) {
            self.clipboard = None;
        }

        #[cfg(windows)]
        {
            // SHFileOperation must NOT run on the GPUI thread (UAC freezes UI).
            self.set_status(format!("正在{kind_label}…"), cx);
            let dest_dir = dest_dir.clone();
            let kind_label_s = kind_label.to_string();
            let total_bytes = total_bytes;
            let n = jobs.len();
            let (tx, rx) = std::sync::mpsc::channel::<(usize, usize, String, u64, bool)>();
            let cancel_flag_w = cancel_flag.clone();
            let _ = std::thread::Builder::new()
                .name("shell-paste".into())
                .spawn(move || {
                    #[link(name = "ole32")]
                    unsafe extern "system" {
                        fn CoInitializeEx(pv: *mut u8, dw: u32) -> i32;
                        fn CoUninitialize();
                    }
                    const COINIT_APARTMENTTHREADED: u32 = 0x2;
                    const S_OK: i32 = 0;
                    const S_FALSE: i32 = 1;
                    const RPC_E_CHANGED_MODE: i32 = -2147417850;
                    let hr = unsafe { CoInitializeEx(std::ptr::null_mut(), COINIT_APARTMENTTHREADED) };
                    let need_uninit = hr == S_OK || hr == S_FALSE;
                    let mut ok = 0usize;
                    let mut err = String::new();
                    let mut done_bytes = 0u64;
                    let mut cancelled = false;
                    if hr < 0 && hr != RPC_E_CHANGED_MODE {
                        let _ = tx.send((
                            0,
                            0,
                            format!("CoInitializeEx failed: {hr:#x}"),
                            0,
                            false,
                        ));
                        return;
                    }
                    for (i, (src, dest, file_bytes)) in jobs.into_iter().enumerate() {
                        if cancel_flag_w
                            .as_ref()
                            .map(|c| c.load(Ordering::Relaxed))
                            .unwrap_or(false)
                        {
                            cancelled = true;
                            break;
                        }
                        let dest_parent = dest
                            .parent()
                            .map(|p| p.to_path_buf())
                            .unwrap_or_else(|| dest_dir.clone());
                        let one = [src.clone()];
                        let result = match kind {
                            ClipKind::Copy => win_clipboard::shell_copy_to(&one, &dest)
                                .or_else(|_| win_clipboard::shell_copy(&one, &dest_parent)),
                            ClipKind::Cut => win_clipboard::shell_move_to(&one, &dest)
                                .or_else(|_| win_clipboard::shell_move(&one, &dest_parent)),
                        };
                        match result {
                            Ok(()) => {
                                ok += 1;
                                done_bytes = done_bytes.saturating_add(file_bytes);
                            }
                            Err(e) => {
                                if e.contains("取消") || e.contains("aborted") || e.contains("Aborted")
                                {
                                    cancelled = true;
                                    break;
                                }
                                if !err.is_empty() {
                                    err.push_str("; ");
                                }
                                err.push_str(&format!("{}: {e}", src.display()));
                            }
                        }
                        let _ = i; // progress reported once at end (worker has no UI)
                    }
                    let _ = tx.send((ok, skipped, err, done_bytes, cancelled));
                    if need_uninit {
                        unsafe { CoUninitialize() };
                    }
                });

            let task_id = task_id;
            let skipped_ui = skipped;
            cx.spawn(async move |this, mut cx| {
                let (ok, skipped, err, done_bytes, cancelled) = loop {
                    match rx.try_recv() {
                        Ok(r) => break r,
                        Err(std::sync::mpsc::TryRecvError::Empty) => {
                            cx.background_executor()
                                .timer(Duration::from_millis(40))
                                .await;
                        }
                        Err(_) => break (0, skipped_ui, "已中断".into(), 0, true),
                    }
                };
                this.update(cx, |this, cx| {
                    if let Some(id) = task_id {
                        if cancelled {
                            this.cancel_bg_task(id, cx);
                        } else if err.is_empty() {
                            let detail = format!(
                                "{} of {} · {ok}/{n}",
                                Self::format_bytes_ui(done_bytes),
                                Self::format_bytes_ui(total_bytes.max(1)),
                            );
                            this.update_bg_task(id, done_bytes, detail, "完成", cx);
                            this.finish_bg_task(id, cx);
                        } else {
                            this.fail_bg_task(id, "部分失败", cx);
                        }
                    }
                    if cancelled {
                        this.set_status(
                            if ok == 0 && err.is_empty() {
                                "已取消".into()
                            } else {
                                format!("{kind_label_s}已取消（完成 {ok} 项）")
                            },
                            cx,
                        );
                    } else if err.is_empty() {
                        this.set_status(
                            format!(
                                "{kind_label_s}完成 {ok} 项{}",
                                if skipped > 0 {
                                    format!("，跳过 {skipped}")
                                } else {
                                    String::new()
                                }
                            ),
                            cx,
                        );
                    } else {
                        this.set_status(
                            format!("{kind_label_s}部分失败 ({ok}): {err}"),
                            cx,
                        );
                    }
                    for mid in this.all_mids(cx) {
                        mid.update(cx, |m, cx| {
                            m.fs_fingerprint = m.fs_fingerprint.wrapping_add(1);
                            cx.notify();
                        });
                    }
                    this.active_mid(cx).update(cx, |_m, cx| cx.notify());
                })
                .ok();
            })
            .detach();
            return;
        }

        #[cfg(not(windows))]
        {
            let mut ok = 0usize;
            let mut err = String::new();
            let mut done_bytes = 0u64;
            let mut cancelled = false;
            let n = jobs.len();
            for (i, (src, dest, file_bytes)) in jobs.iter().enumerate() {
                if cancel_flag
                    .as_ref()
                    .map(|c| c.load(Ordering::Relaxed))
                    .unwrap_or(false)
                {
                    cancelled = true;
                    break;
                }
                let cancel_ref = cancel_flag.as_deref();
                let result: Result<(), String> = match kind {
                    ClipKind::Copy => {
                        if src.is_dir() {
                            copy_dir_recursive(src, dest, cancel_ref)
                        } else {
                            std::fs::copy(src, dest)
                                .map(|_| ())
                                .map_err(|e| e.to_string())
                        }
                    }
                    ClipKind::Cut => {
                        if src.is_dir() {
                            copy_dir_recursive(src, dest, cancel_ref).and_then(|_| {
                                std::fs::remove_dir_all(src).map_err(|e| e.to_string())
                            })
                        } else {
                            std::fs::rename(src, dest)
                                .map(|_| ())
                                .or_else(|_| {
                                    std::fs::copy(src, dest)
                                        .and_then(|_| std::fs::remove_file(src))
                                        .map(|_| ())
                                })
                                .map_err(|e| e.to_string())
                        }
                    }
                };
                match result {
                    Ok(()) => {
                        ok += 1;
                        done_bytes = done_bytes.saturating_add(*file_bytes);
                    }
                    Err(e) => {
                        if e == "已取消" {
                            cancelled = true;
                            break;
                        }
                        if !err.is_empty() {
                            err.push_str("; ");
                        }
                        err.push_str(&format!("{}: {e}", src.display()));
                    }
                }
                if let Some(id) = task_id {
                    let detail = format!(
                        "{} of {} · {}/{}",
                        Self::format_bytes_ui(done_bytes),
                        Self::format_bytes_ui(total_bytes.max(1)),
                        i + 1,
                        n
                    );
                    let left = n.saturating_sub(i + 1);
                    let eta = if left == 0 {
                        "即将完成".into()
                    } else {
                        format!("约剩 {left} 项")
                    };
                    self.update_bg_task(id, done_bytes, detail, eta, cx);
                }
            }
            if let Some(id) = task_id {
                if cancelled {
                    self.cancel_bg_task(id, cx);
                } else if err.is_empty() {
                    self.finish_bg_task(id, cx);
                } else {
                    self.fail_bg_task(id, "部分失败", cx);
                }
            }
            if cancelled {
                self.set_status(
                    format!("{kind_label}已取消（完成 {ok} 项）"),
                    cx,
                );
            } else if err.is_empty() {
                self.set_status(
                    format!(
                        "{kind_label}完成 {ok} 项{}",
                        if skipped > 0 {
                            format!("，跳过 {skipped}")
                        } else {
                            String::new()
                        }
                    ),
                    cx,
                );
            } else {
                self.set_status(format!("{kind_label}部分失败 ({ok}): {err}"), cx);
            }
            for mid in self.all_mids(cx) {
                mid.update(cx, |_m, cx| cx.notify());
            }
            self.active_mid(cx).update(cx, |_m, cx| cx.notify());
        }
    }

    fn resolve_paste_conflict(&mut self, policy: PasteConflictPolicy, cx: &mut Context<Self>) {
        let Some(prompt) = self.conflict_prompt.take() else {
            return;
        };
        self.execute_paste(prompt.kind, &prompt.paths, &prompt.dest_dir, policy, cx);
    }

    fn push_undo(&mut self, op: EditOp) {
        self.undo_stack.push(op);
        self.redo_stack.clear();
        if self.undo_stack.len() > 64 {
            self.undo_stack.remove(0);
        }
    }

    fn cycle_layout(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.layout_cycle = self.layout_cycle.wrapping_add(1);
        if self.layout_cycle % 2 == 1 {
            self.dock_area.update(cx, |dock, cx| {
                dock.toggle_dock(DockPlacement::Left, window, cx);
            });
            self.set_status("已切换左侧停靠栏", cx);
        } else {
            self.dock_area.update(cx, |dock, cx| {
                dock.toggle_dock(DockPlacement::Right, window, cx);
            });
            self.set_status("已切换右侧预览栏", cx);
        }
    }

    /// Delete → recycle (app trash, undoable).
    fn delete_selection(&mut self, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        if paths.is_empty() {
            self.set_status("未选中文件", cx);
            return;
        }
        let mut ok_items: Vec<(PathBuf, PathBuf)> = Vec::new();
        let mut err = String::new();
        for path in &paths {
            match recycle_path_local(path) {
                Ok(staged) => ok_items.push((path.clone(), staged)),
                Err(e) => {
                    if !err.is_empty() {
                        err.push_str("; ");
                    }
                    err.push_str(&format!("{}: {e}", path.display()));
                }
            }
        }
        let ok = ok_items.len();
        if !ok_items.is_empty() {
            self.push_undo(EditOp::Recycle { items: ok_items });
        }
        self.active_mid(cx).update(cx, |p, cx| {
            p.selected = None;
            p.selected_set.clear();
            p.range_anchor = None;
            cx.notify();
        });
        if err.is_empty() {
            self.set_status(format!("已移至回收站 {ok} 项（可 Ctrl+Z 撤销）"), cx);
        } else {
            self.set_status(format!("回收站部分失败 ({ok} 成功): {err}"), cx);
        }
    }

    /// Shift+Delete → permanent delete (not undoable).
    fn permanent_delete_selection(&mut self, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        if paths.is_empty() {
            self.set_status("未选中文件", cx);
            return;
        }
        let (track, _total, count) = Self::should_track_paths(&paths);
        let task_id = if track {
            Some(self.push_bg_task("删除", format!("{count} 项"), count.max(1) as u64, cx))
        } else {
            None
        };
        let cancel_flag = task_id.and_then(|id| {
            self.bg_tasks
                .iter()
                .find(|t| t.id == id)
                .map(|t| t.cancel.clone())
        });
        let mut ok = 0usize;
        let mut err = String::new();
        let mut cancelled = false;
        let n = paths.len();
        for (i, path) in paths.iter().enumerate() {
            if cancel_flag
                .as_ref()
                .map(|c| c.load(Ordering::Relaxed))
                .unwrap_or(false)
            {
                cancelled = true;
                break;
            }
            let result = if path.is_dir() {
                std::fs::remove_dir_all(path)
            } else {
                std::fs::remove_file(path)
            };
            match result {
                Ok(()) => ok += 1,
                Err(e) => {
                    if !err.is_empty() {
                        err.push_str("; ");
                    }
                    err.push_str(&format!("{}: {e}", path.display()));
                }
            }
            if let Some(id) = task_id {
                self.update_bg_task(
                    id,
                    (i + 1) as u64,
                    format!("{}/{n}", i + 1),
                    if i + 1 >= n { "即将完成" } else { "删除中…" },
                    cx,
                );
            }
        }
        if let Some(id) = task_id {
            if cancelled {
                self.cancel_bg_task(id, cx);
            } else if err.is_empty() {
                self.finish_bg_task(id, cx);
            } else {
                self.fail_bg_task(id, "部分失败", cx);
            }
        }
        self.active_mid(cx).update(cx, |p, cx| {
            p.selected = None;
            p.selected_set.clear();
            p.range_anchor = None;
            cx.notify();
        });
        if cancelled {
            self.set_status(format!("永久删除已取消（完成 {ok} 项）"), cx);
        } else if err.is_empty() {
            self.set_status(format!("已永久删除 {ok} 项"), cx);
        } else {
            self.set_status(format!("永久删除部分失败 ({ok} 成功): {err}"), cx);
        }
    }

    fn undo_edit(&mut self, cx: &mut Context<Self>) {
        let Some(op) = self.undo_stack.pop() else {
            self.set_status("没有可撤销的操作", cx);
            return;
        };
        match &op {
            EditOp::Recycle { items } => {
                let mut restored = 0usize;
                let mut err = String::new();
                for (original, staged) in items {
                    match restore_from_trash_local(staged, original) {
                        Ok(()) => restored += 1,
                        Err(e) => {
                            if !err.is_empty() {
                                err.push_str("; ");
                            }
                            err.push_str(&e);
                        }
                    }
                }
                if err.is_empty() {
                    self.set_status(format!("已撤销删除 {restored} 项"), cx);
                } else {
                    self.set_status(format!("撤销删除部分失败: {err}"), cx);
                }
            }
            EditOp::Rename { from, to } => {
                match std::fs::rename(to, from) {
                    Ok(()) => {
                        self.active_mid(cx).update(cx, |p, cx| {
                            p.selected =
                                Some(SharedString::from(from.to_string_lossy().to_string()));
                            cx.notify();
                        });
                        self.set_status(format!("已撤销重命名: {}", from.display()), cx);
                    }
                    Err(e) => self.set_status(format!("撤销重命名失败: {e}"), cx),
                }
            }
            EditOp::Move { pairs } => {
                let mut ok = 0usize;
                let mut err = String::new();
                for (src, dest) in pairs {
                    match std::fs::rename(dest, src) {
                        Ok(()) => ok += 1,
                        Err(e) => {
                            if !err.is_empty() {
                                err.push_str("; ");
                            }
                            err.push_str(&format!("{e}"));
                        }
                    }
                }
                if err.is_empty() {
                    self.set_status(format!("已撤销移动 {ok} 项"), cx);
                } else {
                    self.set_status(format!("撤销移动部分失败: {err}"), cx);
                }
            }
        }
        self.redo_stack.push(op);
        self.active_mid(cx).update(cx, |_m, cx| cx.notify());
    }

    fn redo_edit(&mut self, cx: &mut Context<Self>) {
        let Some(op) = self.redo_stack.pop() else {
            self.set_status("没有可重做的操作", cx);
            return;
        };
        match &op {
            EditOp::Recycle { items } => {
                let mut ok_items = Vec::new();
                let mut err = String::new();
                for (original, _) in items {
                    match recycle_path_local(original) {
                        Ok(staged) => ok_items.push((original.clone(), staged)),
                        Err(e) => {
                            if !err.is_empty() {
                                err.push_str("; ");
                            }
                            err.push_str(&e);
                        }
                    }
                }
                let n = ok_items.len();
                if !ok_items.is_empty() {
                    self.undo_stack.push(EditOp::Recycle { items: ok_items });
                }
                if err.is_empty() {
                    self.set_status(format!("已重做删除 {n} 项"), cx);
                } else {
                    self.set_status(format!("重做删除部分失败: {err}"), cx);
                }
            }
            EditOp::Rename { from, to } => {
                match std::fs::rename(from, to) {
                    Ok(()) => {
                        self.active_mid(cx).update(cx, |p, cx| {
                            p.selected =
                                Some(SharedString::from(to.to_string_lossy().to_string()));
                            cx.notify();
                        });
                        self.set_status(format!("已重做重命名: {}", to.display()), cx);
                        self.undo_stack.push(op.clone());
                    }
                    Err(e) => self.set_status(format!("重做重命名失败: {e}"), cx),
                }
            }
            EditOp::Move { pairs } => {
                let mut ok = Vec::new();
                let mut err = String::new();
                for (src, dest) in pairs {
                    match std::fs::rename(src, dest) {
                        Ok(()) => ok.push((src.clone(), dest.clone())),
                        Err(e) => {
                            if !err.is_empty() {
                                err.push_str("; ");
                            }
                            err.push_str(&format!("{e}"));
                        }
                    }
                }
                let n = ok.len();
                if !ok.is_empty() {
                    self.undo_stack.push(EditOp::Move { pairs: ok });
                }
                if err.is_empty() {
                    self.set_status(format!("已重做移动 {n} 项"), cx);
                } else {
                    self.set_status(format!("重做移动部分失败: {err}"), cx);
                }
            }
        }
        self.active_mid(cx).update(cx, |_m, cx| cx.notify());
    }

    fn open_selection(&mut self, cx: &mut Context<Self>) {
        let Some(path) = self.selected_path(cx) else {
            self.set_status("未选中文件", cx);
            return;
        };
        match yazi_cfg::open_with_opener_or_system(&self.yazi_cfg, &path) {
            Ok(msg) => self.set_status(msg, cx),
            Err(e) => self.set_status(e, cx),
        }
    }

    fn rename_selection(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(path) = self.selected_path(cx) else {
            self.set_status("未选中文件", cx);
            return;
        };
        if path.as_os_str() == ".." {
            self.set_status("无法重命名上级项", cx);
            return;
        }
        let s = SharedString::from(path.to_string_lossy().to_string());
        self.active_mid(cx).update(cx, |m, cx| {
            m.begin_inline_rename(s, window, cx);
        });
        self.set_status("重命名中：输入后 Enter 确认 / 点别处确认 / Esc 取消", cx);
    }

    fn begin_tab_rename(&mut self, ix: usize, window: &mut Window, cx: &mut Context<Self>) {
        // Pinned tabs: rename blocked (context menu disabled + double-click guard).
        {
            let shell = self.center_shell.read(cx);
            if let Some((id, _)) = shell.workspace_tabs.get(ix) {
                if shell.pinned_tabs.contains(id) {
                    return;
                }
            }
        }
        let title = self
            .center_shell
            .read(cx)
            .workspace_tabs
            .get(ix)
            .map(|(_, t)| t.to_string())
            .unwrap_or_default();
        self.tab_rename_ix = Some(ix);
        self.tab_rename_draft = title.clone();
        self.tab_rename_original = title.clone();
        self.tab_rename_selected = true;
        self.tab_rename_commit_on_blur = true;
        self.tab_rename_input.update(cx, |s, cx| {
            s.set_value(title, window, cx);
            s.select_all(window, cx);
        });
        self.tab_rename_input
            .read(cx)
            .focus_handle(cx)
            .focus(window, cx);
        cx.notify();
    }

    fn apply_tab_rename(&mut self, cx: &mut Context<Self>) {
        let Some(ix) = self.tab_rename_ix.take() else {
            return;
        };
        self.tab_rename_commit_on_blur = false;
        self.tab_rename_draft = self.tab_rename_input.read(cx).value().to_string();
        let draft = self.tab_rename_draft.trim().to_string();
        self.tab_rename_draft.clear();
        self.tab_rename_selected = false;
        self.tab_rename_original.clear();
        if !draft.is_empty() {
            self.center_shell.update(cx, |shell, cx| {
                shell.rename_workspace_tab(ix, draft, cx);
            });
        }
        cx.notify();
    }

    fn cancel_tab_rename(&mut self, cx: &mut Context<Self>) {
        self.tab_rename_commit_on_blur = false;
        self.tab_rename_ix = None;
        self.tab_rename_draft.clear();
        self.tab_rename_original.clear();
        self.tab_rename_selected = false;
        cx.notify();
    }

    /// Tab rename uses a real `Input`; do not steal Backspace/letters from it.
    fn try_tab_rename_type(&mut self, _ch: &str, _cx: &mut Context<Self>) -> bool {
        false
    }

    fn open_recycle_bin(&mut self, cx: &mut Context<Self>) {
        let r = std::process::Command::new("explorer")
            .arg("shell:RecycleBinFolder")
            .spawn();
        match r {
            Ok(_) => self.set_status(
                "已打开回收站（应用软删除可用 Ctrl+Z 撤销；系统回收站还原请在资源管理器中操作）",
                cx,
            ),
            Err(e) => self.set_status(format!("打开回收站失败: {e}"), cx),
        }
    }

    fn request_empty_recycle_bin(&mut self, cx: &mut Context<Self>) {
        self.confirm_prompt = Some(ConfirmPrompt {
            title: SharedString::from("清空回收站"),
            body: SharedString::from("确定清空系统回收站？此操作通常不可撤销。"),
            kind: SharedString::from("empty_recycle"),
        });
        cx.notify();
    }

    fn resolve_confirm(&mut self, yes: bool, cx: &mut Context<Self>) {
        let Some(prompt) = self.confirm_prompt.take() else {
            return;
        };
        if !yes {
            self.set_status(SharedString::from("已取消"), cx);
            return;
        }
        match prompt.kind.as_ref() {
            "empty_recycle" => self.empty_recycle_bin(cx),
            other => self.set_status(format!("未知确认项: {other}"), cx),
        }
    }

    fn toggle_quick_look(&mut self, cx: &mut Context<Self>) {
        if self.quick_look_open {
            self.quick_look_open = false;
            self.set_status(SharedString::from("已关闭快速预览"), cx);
        } else {
            if self.selected_path(cx).is_none() {
                self.set_status(SharedString::from("未选中文件"), cx);
                return;
            }
            self.quick_look_open = true;
            self.set_status(SharedString::from("快速预览 · Esc 关闭"), cx);
        }
        cx.notify();
    }

    fn open_pick_prompt(&mut self, title: impl Into<SharedString>, items: Vec<SharedString>, cx: &mut Context<Self>) {
        self.pick_prompt = Some(PickPrompt {
            title: title.into(),
            items,
            index: 0,
        });
        cx.notify();
    }

    fn activate_pick(&mut self, cx: &mut Context<Self>) {
        let Some(pick) = self.pick_prompt.take() else {
            return;
        };
        if pick.items.is_empty() {
            return;
        }
        let idx = pick.index.min(pick.items.len() - 1);
        let chosen = pick.items[idx].to_string();
        self.active_mid(cx).update(cx, |m, cx| {
            m.navigate_to(chosen, cx);
        });
        self.set_status(SharedString::from("已跳转到所选路径"), cx);
    }

    fn open_zoxide_jump(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let items: Vec<SharedString> = yazi_frecency::query("", 30)
            .into_iter()
            .map(|e| SharedString::from(e.path))
            .collect();
        if items.is_empty() {
            self.set_status(SharedString::from("暂无访问历史（浏览文件夹后会记录）"), cx);
            self.open_spotter(window, cx);
            return;
        }
        self.open_pick_prompt("最近/常用目录 (z)", items, cx);
        self.set_status(SharedString::from("zoxide 跳转：↑↓ 选择 · Enter 跳转 · Esc 取消"), cx);
    }

    fn empty_recycle_bin(&mut self, cx: &mut Context<Self>) {
        let task_id = self.push_bg_task("清空回收站", "Clear-RecycleBin", 1, cx);
        let r = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Clear-RecycleBin -Force -ErrorAction SilentlyContinue",
            ])
            .status();
        match r {
            Ok(st) if st.success() => {
                self.finish_bg_task(task_id, cx);
                self.set_status("已清空系统回收站（应用软删除请用 Ctrl+Z 还原）", cx);
            }
            Ok(st) => {
                self.fail_bg_task(task_id, format!("exit {st}"), cx);
                self.set_status(format!("清空回收站失败 (exit {st})"), cx);
            }
            Err(e) => {
                self.fail_bg_task(task_id, format!("{e}"), cx);
                self.set_status(format!("清空回收站失败: {e}"), cx);
            }
        }
    }

    fn copy_path_kind(&mut self, kind: u8, cx: &mut Context<Self>) {
        let Some(path) = self.selected_path(cx) else {
            self.set_status("未选中文件", cx);
            return;
        };
        let text = match kind {
            1 => path
                .parent()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default(),
            2 => path
                .file_name()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default(),
            3 => path_to_file_url(&path.to_string_lossy()),
            _ => path.to_string_lossy().to_string(),
        };
        match win_clipboard::set_text(&text) {
            Ok(()) => {
                let label = match kind {
                    1 => "父目录",
                    2 => "文件名",
                    3 => "文件 URL",
                    _ => "完整路径",
                };
                self.set_status(format!("已复制{label}: {text}"), cx);
            }
            Err(e) => self.set_status(format!("复制到剪贴板失败: {e}"), cx),
        }
    }

    fn switch_tab_number(&mut self, n: usize, cx: &mut Context<Self>) {
        // 1-based index
        if n == 0 {
            return;
        }
        let ix = n - 1;
        self.center_shell.update(cx, |s, cx| s.set_active_tab(ix, cx));
        self.schedule_session_save(cx);
        self.set_status(format!("切换到页签 {n}"), cx);
    }

    fn swap_tab(&mut self, delta: i32, cx: &mut Context<Self>) {
        self.center_shell.update(cx, |s, cx| s.swap_active_tab(delta, cx));
        self.schedule_session_save(cx);
        self.set_status(if delta < 0 { "已与上一页签交换" } else { "已与下一页签交换" }, cx);
    }

    fn focus_find_needle(&mut self, cx: &mut Context<Self>) {
        self.active_mid(cx).update(cx, |m, cx| m.focus_find(cx));
        self.set_status("查找模式：输入字符，Enter/n 下一个 · N 上一个 · Esc 清除", cx);
    }

    fn find_next_prev(&mut self, forward: bool, cx: &mut Context<Self>) {
        // If find empty but filter has text, reuse filter as needle once.
        self.active_mid(cx).update(cx, |m, cx| {
            if m.find_query.trim().is_empty() && !m.filter.trim().is_empty() {
                m.find_query = m.filter.clone();
            }
            m.find_focused = false;
            m.find_arrow(forward, cx);
        });
        let q = self.active_mid(cx).read(cx).find_query.clone();
        if q.trim().is_empty() {
            self.set_status("查找：先按 ? 输入关键词，或先用 / 过滤后按 n", cx);
        } else {
            self.set_status(
                format!("查找{}: {q}", if forward { "下一个" } else { "上一个" }),
                cx,
            );
        }
    }

    fn open_bulk_create(&mut self, is_dir: bool, cx: &mut Context<Self>) {
        self.bulk_create_open = true;
        self.bulk_create_is_dir = is_dir;
        self.bulk_create_draft.clear();
        self.set_status(
            if is_dir {
                "批量新建文件夹：输入数量（如 5）或每行一个名称，Enter 创建"
            } else {
                "批量新建文件：输入数量（如 5）或每行一个名称，Enter 创建"
            },
            cx,
        );
        cx.notify();
    }

    fn append_bulk_create_char(&mut self, ch: &str, cx: &mut Context<Self>) {
        if !self.bulk_create_open {
            return;
        }
        if ch == "\x08" || ch == "\u{8}" || ch == "Backspace" {
            self.bulk_create_draft.pop();
        } else if ch == "\n" || ch == "\r" || ch == "Enter" {
            // handled by Enter action
        } else {
            for c in ch.chars() {
                if c == '\n' {
                    self.bulk_create_draft.push('\n');
                } else if !c.is_control() {
                    self.bulk_create_draft.push(c);
                }
            }
        }
        cx.notify();
    }

    fn apply_bulk_create(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.bulk_create_open {
            return;
        }
        let draft = self.bulk_create_draft.clone();
        let is_dir = self.bulk_create_is_dir;
        self.bulk_create_open = false;
        self.bulk_create_draft.clear();
        let dir = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        let mut names: Vec<String> = Vec::new();
        let trimmed = draft.trim();
        if trimmed.is_empty() {
            self.set_status("已取消批量新建", cx);
            return;
        }
        if let Ok(n) = trimmed.parse::<u32>() {
            if n == 0 || n > 500 {
                self.set_status("数量需在 1..=500", cx);
                return;
            }
            for i in 1..=n {
                names.push(if is_dir {
                    format!("新建文件夹_{i}")
                } else {
                    format!("新建文件_{i}.txt")
                });
            }
        } else {
            for line in draft.lines() {
                let t = line.trim();
                if !t.is_empty() {
                    names.push(t.to_string());
                }
            }
        }
        let mut ok = 0usize;
        let mut err = String::new();
        let mut last: Option<PathBuf> = None;
        for name in names {
            let mut dest = dir.join(&name);
            let mut i = 1u32;
            while dest.exists() {
                dest = dir.join(format!("{name}_{i}"));
                i += 1;
            }
            let res = if is_dir {
                std::fs::create_dir_all(&dest).map(|_| ())
            } else {
                std::fs::write(&dest, b"")
            };
            match res {
                Ok(()) => {
                    ok += 1;
                    last = Some(dest);
                }
                Err(e) => {
                    if !err.is_empty() {
                        err.push_str("; ");
                    }
                    err.push_str(&format!("{e}"));
                }
            }
        }
        if let Some(p) = last {
            let path = SharedString::from(p.to_string_lossy().to_string());
            self.active_mid(cx).update(cx, |m, cx| {
                m.select_one(path, cx);
                m.refresh(cx);
            });
        }
        let _ = window;
        if err.is_empty() {
            self.set_status(format!("批量新建 {ok} 项"), cx);
        } else {
            self.set_status(format!("批量新建部分失败 ({ok}): {err}"), cx);
        }
    }

    fn extract_selected_archives(&mut self, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        if paths.is_empty() {
            self.set_status("未选中文件", cx);
            return;
        }
        let mut zip_n = 0usize;
        let mut skip = 0usize;
        for path in paths {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if ext != "zip" {
                skip += 1;
                continue;
            }
            zip_n += 1;
            let dest = path
                .parent()
                .unwrap_or_else(|| Path::new("."))
                .join(path.file_stem().unwrap_or_default());
            let label = format!("解压 {}", path.file_name().and_then(|s| s.to_str()).unwrap_or("zip"));
            let task_id = self.push_bg_task("解压", label, 1, cx);
            let src_s = path.to_string_lossy().replace("'", "''");
            let dest_s = dest.to_string_lossy().replace("'", "''");
            let ps = format!(
                "Expand-Archive -LiteralPath '{src_s}' -DestinationPath '{dest_s}' -Force"
            );
            let r = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
                .status();
            match r {
                Ok(st) if st.success() => self.finish_bg_task(task_id, cx),
                Ok(st) => self.fail_bg_task(task_id, format!("exit {st}"), cx),
                Err(e) => self.fail_bg_task(task_id, format!("{e}"), cx),
            }
        }
        self.active_mid(cx).update(cx, |m, cx| m.refresh(cx));
        if zip_n == 0 {
            self.set_status(
                if skip > 0 {
                    SharedString::from("选中项不是 .zip；.7z/.rar 暂不支持 Expand-Archive")
                } else {
                    SharedString::from("无归档可解压")
                },
                cx,
            );
        } else {
            let extra = if skip > 0 {
                format!("（跳过 {skip} 个非 zip）")
            } else {
                String::new()
            };
            self.set_status(
                format!("已提交 {zip_n} 个 zip 解压任务{extra}"),
                cx,
            );
        }
    }

    fn move_selection_range(&mut self, delta: i32, cx: &mut Context<Self>) {
        self.active_mid(cx).update(cx, |m, cx| {
            let mut entries =
                list_dir_entries(m.path.as_str(), &m.filter, m.show_hidden, m.sort_dir_first);
            sort_entries(&mut entries, m.sort_col, m.sort_asc, m.sort_dir_first);
            if entries.is_empty() {
                return;
            }
            let cur = m
                .selected
                .as_ref()
                .and_then(|s| entries.iter().position(|e| e.full == s.as_ref()))
                .unwrap_or(0);
            let next = if delta < 0 {
                cur.saturating_sub((-delta) as usize)
            } else {
                (cur + delta as usize).min(entries.len() - 1)
            };
            let path = SharedString::from(entries[next].full.clone());
            if m.range_anchor.is_none() {
                m.range_anchor = m.selected.clone();
            }
            if m.visual_anchor.is_none() {
                m.visual_anchor = m.range_anchor.clone();
            }
            m.visual_mode = true;
            m.select_range_to(path, cx);
        });
    }

    fn toggle_help_overlay(&mut self, cx: &mut Context<Self>) {
        self.help_open = !self.help_open;
        if self.help_open {
            self.which_key_open = false;
            self.set_status("帮助 · Esc / F1 关闭", cx);
        }
        cx.notify();
    }

    fn active_pane_folder_name(&self, cx: &App) -> String {
        let path = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        if let Some(name) = path.file_name().map(|n| n.to_string_lossy().into_owned()) {
            if !name.is_empty() {
                return name;
            }
        }
        // Drive root → use the path string (e.g. "C:")
        let raw = path.to_string_lossy();
        let s = raw.trim_end_matches('\\').trim_end_matches('/').to_string();
        if s.is_empty() {
            "当前文件夹".into()
        } else {
            s
        }
    }

    fn sync_search_placeholder(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let ph = if self.search_local_folder {
            format!("搜索{}", self.active_pane_folder_name(cx))
        } else {
            "搜索所有磁盘".to_string()
        };
        if ph != self.search_ph_cache {
            self.search_ph_cache = ph.clone();
            self.search_input.update(cx, |s, cx| {
                s.set_placeholder(ph, window, cx);
            });
        }
    }

    fn apply_search_filter(&mut self, cx: &mut Context<Self>) {
        let needle = self.search_input.read(cx).value().to_string();
        self.search_needle = needle.clone();
        // Never use the mid-pane「过滤」bar for chrome search — results live in the dropdown.
        self.active_mid(cx).update(cx, |p, cx| {
            if !p.filter.is_empty() {
                p.filter.clear();
                cx.notify();
            }
        });

        // Cancel any in-flight fd/rg walk.
        if let Some(c) = self.search_cancel.take() {
            c.store(true, std::sync::atomic::Ordering::Relaxed);
        }

        let req_id = self.search_gen.wrapping_add(1);
        self.search_gen = req_id;

        if needle.trim().is_empty() {
            self.search_hits.clear();
            self.search_hits_open = false;
            self.search_tree_root = None;
            self.search_busy = false;
            self._search_task = None;
            cx.notify();
            return;
        }

        self.search_hits_open = true;
        self.search_busy = true;
        // Keep prior hits until the first progressive batch arrives (feels snappier).

        let local = self.search_local_folder;
        let content = self.content_search;
        let active_path = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        let tree_root = if local {
            Some(active_path.clone())
        } else {
            None
        };
        self.search_tree_root = tree_root.clone();

        let mut roots: Vec<PathBuf> = if local {
            tree_root.into_iter().collect()
        } else {
            // Prefer the active pane's drive first so first results arrive quickly.
            let mut drives: Vec<PathBuf> = list_drive_letters()
                .into_iter()
                .map(|d| PathBuf::from(format!("{d}\\")))
                .collect();
            if let Some(drive) = active_path.components().next().and_then(|c| {
                let s = c.as_os_str().to_string_lossy();
                // "C:" / "C:\" style
                if s.len() >= 2 && s.as_bytes().get(1) == Some(&b':') {
                    Some(PathBuf::from(format!("{}\\", &s[..2])))
                } else {
                    None
                }
            }) {
                if let Some(ix) = drives.iter().position(|d| {
                    d.to_string_lossy().eq_ignore_ascii_case(&drive.to_string_lossy())
                }) {
                    let preferred = drives.remove(ix);
                    drives.insert(0, preferred);
                }
            }
            drives
        };
        // Drop roots that aren't directories (empty optical, etc.).
        roots.retain(|r| r.is_dir());

        let scope_label = if local {
            format!("文件夹「{}」", self.active_pane_folder_name(cx))
        } else {
            "所有磁盘".into()
        };
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        self.search_cancel = Some(cancel.clone());
        cx.notify();

        self._search_task = Some(cx.spawn(async move |this, mut cx| {
            cx.background_executor()
                .timer(Duration::from_millis(120))
                .await;

            let still = this
                .update(cx, |this, _| this.search_gen == req_id)
                .unwrap_or(false);
            if !still {
                return;
            }

            let (tx, rx) = std::sync::mpsc::channel::<yazi_search::SearchBatch>();
            let needle_bg = needle.clone();
            let cancel_bg = cancel.clone();
            let _ = std::thread::Builder::new()
                .name("chrome-search".into())
                .spawn(move || {
                    if content {
                        let mut hits = Vec::new();
                        let mut truncated = false;
                        let mut backend = String::from("none");
                        for root in &roots {
                            if cancel_bg.load(std::sync::atomic::Ordering::Relaxed) {
                                break;
                            }
                            if hits.len() >= yazi_search::MAX_RESULTS {
                                truncated = true;
                                break;
                            }
                            let out = yazi_search::search_content(root, &needle_bg);
                            backend = out.backend.clone();
                            truncated |= out.truncated;
                            for h in out.hits {
                                hits.push(h);
                                if hits.len() >= yazi_search::MAX_RESULTS {
                                    truncated = true;
                                    break;
                                }
                            }
                            let _ = tx.send(yazi_search::SearchBatch {
                                hits: hits.clone(),
                                truncated,
                                backend: backend.clone(),
                                done: false,
                            });
                        }
                        let _ = tx.send(yazi_search::SearchBatch {
                            hits,
                            truncated,
                            backend,
                            done: true,
                        });
                    } else {
                        let _ = yazi_search::search_names_roots_streaming(
                            &roots,
                            &needle_bg,
                            12,
                            Some(cancel_bg),
                            Some(tx),
                        );
                    }
                });

            // Throttle UI paints: SearchBatch can arrive ~every 30ms; notifying that often
            // re-renders both panes (list_dir_entries each). Apply at most ~every 150ms,
            // always apply the final `done` batch immediately.
            let mut last_search_paint = Instant::now()
                .checked_sub(Duration::from_millis(200))
                .unwrap_or_else(Instant::now);
            loop {
                let batch = loop {
                    match rx.try_recv() {
                        Ok(v) => break v,
                        Err(std::sync::mpsc::TryRecvError::Empty) => {
                            cx.background_executor()
                                .timer(Duration::from_millis(30))
                                .await;
                        }
                        Err(_) => return,
                    }
                };

                let done = batch.done;
                let n = batch.hits.len();
                let backend = batch.backend.clone();
                let truncated = batch.truncated;
                let due = done
                    || last_search_paint.elapsed() >= Duration::from_millis(150);
                if !due {
                    continue;
                }
                last_search_paint = Instant::now();
                this.update(cx, |this, cx| {
                    if this.search_gen != req_id {
                        return;
                    }
                    this.search_hits = batch.hits;
                    this.search_hits_open = true;
                    if done {
                        this.search_busy = false;
                        let mode = if content { "内容" } else { "名称" };
                        let extra = if truncated { "（已截断）" } else { "" };
                        let hint = if content && backend == "none" {
                            " · 未找到 rg，内容搜索不可用"
                        } else {
                            ""
                        };
                        // Status bar is size-only; keep status_msg for diagnostics but
                        // do not append it after 已选 in the chrome status left text.
                        this.status_msg = SharedString::from(format!(
                            "{scope_label}{mode}搜索 {n} 条 via {backend}{extra}{hint}"
                        ));
                    } else {
                        this.search_busy = true;
                        this.status_msg = SharedString::from(format!(
                            "{scope_label}搜索中… {n} 条 via {backend}"
                        ));
                    }
                    cx.notify();
                })
                .ok();

                if done {
                    break;
                }
            }
        }));
    }

    fn navigate_search_hit(&mut self, path: PathBuf, is_dir: bool, cx: &mut Context<Self>) {
        let _ = is_dir;
        // Reveal in parent folder and select the hit; keep the search popover open (X only).
        self.active_mid(cx).update(cx, |m, cx| {
            if let Some(parent) = path.parent() {
                let parent_s = parent.to_string_lossy().to_string();
                // Avoid empty parent on drive roots like "C:\file".
                if !parent_s.is_empty()
                    && parent_s != path.to_string_lossy().as_ref()
                {
                    m.navigate_to(parent_s, cx);
                }
                m.select_one(
                    SharedString::from(path.to_string_lossy().to_string()),
                    cx,
                );
                m.start_selection_pulse(cx);
            } else {
                m.navigate_to(path.to_string_lossy().to_string(), cx);
            }
        });
        cx.notify();
    }


    fn overlays_block_keys(&self, cx: &App) -> bool {
        if self.palette_open
            || self.keymap_open
            || self.settings_open
            || self.settings_float.open
            || self.remote_open
            || self.bulk_rename_open
            || self.bulk_create_open
            || self.help_open
            || self.quick_look_open
            || self.confirm_prompt.is_some()
            || self.pick_prompt.is_some()
            // search_hits_open must NOT block here: letter keybindings would
            // consume keystrokes and the search Input never receives them.
            || self.spotter_open
            || self.tab_rename_ix.is_some()
        {
            return true;
        }
        let mid = self.active_mid(cx).read(cx);
        mid.renaming_path.is_some()
    }

    /// Block single-letter wired keys while typing in overlays/inputs (which-key itself OK).
    /// Search Input uses KeyBinding context `!Input`, so focused typing is not stolen;
    /// do not gate on `search_hits_open` (that swallowed letters with no Input focus).
    fn block_wired_letter(&self, cx: &App) -> bool {
        if self.overlays_block_keys(cx) {
            return true;
        }
        let mid = self.active_mid(cx).read(cx);
        mid.filter_focused || mid.find_focused
    }

    /// If pane filter is focused, consume `ch` into the filter and return true.
    fn try_filter_type(&mut self, ch: &str, cx: &mut Context<Self>) -> bool {
        if self.bulk_create_open {
            self.append_bulk_create_char(ch, cx);
            return true;
        }
        let mid = self.active_mid(cx).read(cx);
        if mid.find_focused {
            self.active_mid(cx).update(cx, |m, cx| m.append_find_char(ch, cx));
            return true;
        }
        let focused = mid.filter_focused;
        if !focused {
            return false;
        }
        self.active_mid(cx).update(cx, |m, cx| m.append_filter_char(ch, cx));
        true
    }

    /// If inline rename is active, consume `ch` into the rename draft and return true.
    fn try_rename_type(&mut self, ch: &str, cx: &mut Context<Self>) -> bool {
        let renaming = self.active_mid(cx).read(cx).renaming_path.is_some();
        if !renaming {
            return false;
        }
        self.active_mid(cx).update(cx, |m, cx| m.append_rename_char(ch, cx));
        true
    }

    fn dispatch_wired(&mut self, cmd: yazi_keymap::WiredCommand, window: &mut Window, cx: &mut Context<Self>) {
        use yazi_keymap::WiredCommand::*;
        match cmd {
            Escape => {
                self.close_overlays(cx);
            }
            CloseTab => {
                let ix = self.center_shell.read(cx).active_tab;
                self.center_shell.update(cx, |s, cx| s.close_workspace_tab(ix, cx));
                self.schedule_session_save(cx);
            }
            Leave => self.active_mid(cx).update(cx, |m, cx| m.go_up(cx)),
            EnterOrOpen => self.enter_or_open_selection(cx),
            Open => self.open_selection(cx),
            Yank => self.copy_selection(false, cx),
            YankCut => self.copy_selection(true, cx),
            Paste => self.paste_clipboard(cx),
            Remove => self.delete_selection(cx),
            Rename => self.rename_selection(window, cx),
            Refresh => {
                self.active_mid(cx).update(cx, |m, cx| m.refresh(cx));
                self.set_status("已刷新", cx);
            }
            Back => self.active_mid(cx).update(cx, |m, cx| m.go_back(cx)),
            Forward => self.active_mid(cx).update(cx, |m, cx| m.go_forward(cx)),
            ArrowPrev => self.move_selection(-1, cx),
            ArrowNext => self.move_selection(1, cx),
            NewTab => {
                self.center_shell.update(cx, |s, cx| s.add_workspace_tab(cx));
                self.schedule_session_save(cx);
            }
            SelectAll => {
                self.active_mid(cx).update(cx, |m, cx| m.select_all_visible(cx));
                self.set_status("已全选", cx);
            }
            ToggleHidden => {
                self.yazi_cfg.show_hidden = !self.yazi_cfg.show_hidden;
                let _ = yazi_cfg::write_user_mgr_overrides(&self.yazi_cfg);
                self.sync_cfg_to_mids(cx);
                self.set_status(
                    format!(
                        "隐藏项: {}",
                        if self.yazi_cfg.show_hidden {
                            "显示"
                        } else {
                            "隐藏"
                        }
                    ),
                    cx,
                );
            }
            Find | FocusFilter => {
                self.active_mid(cx).update(cx, |m, cx| m.focus_filter(cx));
                self.set_status("过滤模式：输入字符过滤，Esc 清除", cx);
            }
            Search => {
                self.recursive_search = true;
                self.set_status("搜索：请在标题栏搜索框输入", cx);
            }
            Cd => {
                self.spotter_open = true;
                self.spotter_index = 0;
                self.set_status("跳转：Spotter 快速定位", cx);
            }
            Sort => {
                self.yazi_cfg.sort_by = yazi_cfg::cycle_sort_by(&self.yazi_cfg.sort_by).to_string();
                let _ = yazi_cfg::write_user_mgr_overrides(&self.yazi_cfg);
                self.sync_cfg_to_mids(cx);
                self.set_status(format!("排序: {}", self.yazi_cfg.sort_by), cx);
            }
            ToggleVisual => {
                self.active_mid(cx).update(cx, |m, cx| m.toggle_visual_mode(cx));
                let on = self.active_mid(cx).read(cx).visual_mode;
                self.set_status(if on { "可视模式开启" } else { "可视模式关闭" }, cx);
            }
            ToggleSelect => {
                let cur = self.active_mid(cx).read(cx).selected.clone();
                if let Some(p) = cur {
                    self.active_mid(cx).update(cx, |m, cx| m.toggle_select(p, cx));
                }
            }
        }
        let _ = window;
        cx.notify();
    }

    fn capture_session_state(&self, cx: &App) -> session::SessionState {
        let shell = self.center_shell.read(cx);
        // Ensure active paths are reflected.
        let mut tabs = Vec::new();
        for (ix, (id, title)) in shell.workspace_tabs.iter().enumerate() {
            let state = if ix == shell.active_tab {
                session::SessionTab {
                    id: *id,
                    title: title.to_string(),
                    pinned: shell.pinned_tabs.contains(id),
                    color: shell.tab_colors.get(id).cloned(),
                    left_path: shell.mid_left.read(cx).path.to_string(),
                    right_path: shell.mid_right.read(cx).path.to_string(),
                }
            } else if let Some(s) = shell.tab_states.get(id) {
                session::SessionTab {
                    id: *id,
                    title: title.to_string(),
                    pinned: shell.pinned_tabs.contains(id),
                    color: shell.tab_colors.get(id).cloned(),
                    left_path: s.left_path.to_string(),
                    right_path: s.right_path.to_string(),
                }
            } else {
                session::SessionTab {
                    id: *id,
                    title: title.to_string(),
                    pinned: shell.pinned_tabs.contains(id),
                    color: shell.tab_colors.get(id).cloned(),
                    left_path: shell.mid_left.read(cx).path.to_string(),
                    right_path: shell.mid_right.read(cx).path.to_string(),
                }
            };
            tabs.push(state);
        }
        session::make_state_with_appearance(
            shell.active_tab,
            shell.next_tab_id,
            tabs,
            Some(self.appearance.clone()),
        )
    }

    fn toggle_native_theme(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let next = if cx.theme().mode.is_dark() {
            ThemeMode::Light
        } else {
            ThemeMode::Dark
        };
        let mode = if matches!(next, ThemeMode::Dark) {
            "dark"
        } else {
            "light"
        };
        // Also swap Default Dark/Light chrome so titlebar is not left #1e1e1e on light body.
        self.set_appearance_mode(mode, window, cx);
        self.set_status(
            format!(
                "主题: {}",
                if self.appearance == "dark" {
                    "深色"
                } else {
                    "浅色"
                }
            ),
            cx,
        );
    }

    fn apply_session_appearance(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(sess) = session::load_session() else {
            return;
        };
        let Some(app) = sess.appearance.as_deref() else {
            return;
        };
        // Prefer app_settings if already reconciled; still honor session mode.
        if app == "dark" || app == "light" {
            self.appearance = app.to_string();
            self.app_settings.appearance = app.to_string();
            self.app_settings.reconcile_chrome_with_appearance();
        }
        let want_dark = app == "dark";
        let is_dark = cx.theme().mode.is_dark();
        if want_dark != is_dark {
            let next = if want_dark {
                ThemeMode::Dark
            } else {
                ThemeMode::Light
            };
            Theme::change(next, Some(window), cx);
        }
    
        let kami = matches!(
            self.app_settings.active_theme.as_deref(),
            Some("Kami") | Some("Kami Light") | None
        );
        if kami {
            Self::select_registry_kami(&self.appearance, cx);
        }
        // Re-apply chrome tokens after session Theme::change / Kami pin.
        sync_chrome_surfaces(&self.app_settings, cx);
    }

    fn reload_yazi_config(&mut self, cx: &mut Context<Self>) {
        self.yazi_cfg = yazi_cfg::load_yazi_config();
        self.sync_cfg_to_mids(cx);
        self.set_status(
            format!("已重载配置 · opener {} 条", self.yazi_cfg.openers.len()),
            cx,
        );
    }

    fn cancel_all_bg_tasks(&mut self, cx: &mut Context<Self>) {
        let ids: Vec<u64> = self
            .bg_tasks
            .iter()
            .filter(|t| t.state == BgTaskState::Running)
            .map(|t| t.id)
            .collect();
        for id in ids {
            self.cancel_bg_task(id, cx);
        }
        self.set_status("已取消全部运行中任务", cx);
    }

    fn clear_finished_bg_tasks(&mut self, cx: &mut Context<Self>) {
        self.bg_tasks.retain(|t| t.state == BgTaskState::Running);
        if self.bg_tasks.is_empty() {
            self.tasks_open = false;
        }
        self.set_status("已清除已完成任务历史", cx);
        cx.notify();
    }

    fn focus_pane_filter(&mut self, cx: &mut Context<Self>) {
        self.active_mid(cx).update(cx, |m, cx| m.focus_filter(cx));
        self.set_status("过滤模式：输入过滤，Esc 清除", cx);
    }

    fn preview_page_step(&mut self, next: bool, cx: &mut Context<Self>) {
        let mut ok = false;
        if let Some(weak) = self.preview_panel.clone() {
            if let Some(entity) = weak.upgrade() {
                entity.update(cx, |p, cx| {
                    if next {
                        p.page_next(cx);
                    } else {
                        p.page_prev(cx);
                    }
                });
                ok = true;
            }
        }
        if ok {
            self.set_status(
                if next {
                    SharedString::from("预览：下一页/帧")
                } else {
                    SharedString::from("预览：上一页/帧")
                },
                cx,
            );
        } else {
            self.set_status(SharedString::from("预览面板不可用"), cx);
        }
    }

    fn save_session_now(&mut self, cx: &mut Context<Self>) {
        // Refresh active tab paths before save.
        self.center_shell.update(cx, |s, cx| s.save_active_tab_paths(cx));
        let state = self.capture_session_state(cx);
        let mut fp = state.active_tab as u64;
        fp = fp.wrapping_mul(31).wrapping_add(state.next_tab_id as u64);
        for t in &state.tabs {
            for b in t.title.as_bytes() {
                fp = fp.wrapping_mul(31).wrapping_add(*b as u64);
            }
            for b in t.left_path.as_bytes() {
                fp = fp.wrapping_mul(31).wrapping_add(*b as u64);
            }
            for b in t.right_path.as_bytes() {
                fp = fp.wrapping_mul(31).wrapping_add(*b as u64);
            }
            fp = fp.wrapping_mul(31).wrapping_add(t.id as u64);
            fp = fp.wrapping_mul(31).wrapping_add(u64::from(t.pinned));
        }
        if fp == self.session_fingerprint {
            return;
        }
        self.session_fingerprint = fp;
        let _ = session::save_session(&state);
    }

    fn schedule_session_save(&mut self, cx: &mut Context<Self>) {
        self.poll_dds(cx);
        self.save_session_now(cx);
    }

    fn poll_dds(&mut self, cx: &mut Context<Self>) {
        let Some(hub) = self.dds_hub.as_ref() else {
            return;
        };
        let msgs = hub.drain();
        if msgs.is_empty() {
            return;
        }
        let mut refreshed = false;
        for m in msgs {
            if m.kind == "refresh" {
                refreshed = true;
                if !m.path.is_empty() {
                    let p = m.path.clone();
                    self.active_mid(cx).update(cx, |mid, cx| {
                        mid.navigate_to(p, cx);
                    });
                } else {
                    self.active_mid(cx).update(cx, |mid, cx| mid.refresh(cx));
                }
            }
        }
        if refreshed {
            self.set_status(SharedString::from("DDS：收到刷新消息"), cx);
        }
    }

    fn emit_dds_refresh(&mut self, cx: &mut Context<Self>) {
        let path = self.active_mid(cx).read(cx).path.to_string();
        if let Some(hub) = self.dds_hub.as_ref() {
            hub.emit_refresh(&path);
            self.set_status(
                format!("DDS：已广播刷新 (port {})", hub.port()),
                cx,
            );
        } else {
            let drop = yazi_dds::ensure_drop_folder();
            let stamp = drop.join("refresh.ping");
            let _ = std::fs::write(&stamp, path.as_bytes());
            self.set_status(
                SharedString::from(format!("DDS UDP 不可用；已写入 {}", stamp.display())),
                cx,
            );
        }
    }

    fn load_session_into_shell(&mut self, cx: &mut Context<Self>) {
        let Some(sess) = session::load_session() else {
            return;
        };
        if sess.tabs.is_empty() {
            return;
        }
        self.center_shell.update(cx, |shell, cx| {
            let mut tab_states = std::collections::HashMap::new();
            let mut pinned = std::collections::HashSet::new();
            let mut colors_map: std::collections::HashMap<usize, String> = std::collections::HashMap::new();
            let mut workspace_tabs = Vec::new();
            for t in &sess.tabs {
                workspace_tabs.push((t.id, SharedString::from(t.title.clone())));
                tab_states.insert(
                    t.id,
                    TabPaneState {
                        left_path: SharedString::from(t.left_path.clone()),
                        right_path: SharedString::from(t.right_path.clone()),
                    },
                );
                if t.pinned {
                    pinned.insert(t.id);
                }
                if let Some(c) = t.color.clone() {
                    colors_map.insert(t.id, c);
                }
            }
            shell.workspace_tabs = workspace_tabs;
            shell.tab_states = tab_states;
            shell.pinned_tabs = pinned;
            shell.tab_colors = colors_map;
            shell.next_tab_id = sess.next_tab_id.max(
                shell
                    .workspace_tabs
                    .iter()
                    .map(|(id, _)| id + 1)
                    .max()
                    .unwrap_or(1),
            );
            let active = sess.active_tab.min(shell.workspace_tabs.len().saturating_sub(1));
            shell.active_tab = active;
            shell.tab_anim_from = active;
            shell.apply_tab_paths(active, cx);
            cx.notify();
        });
        self.set_status("已恢复上次会话", cx);
    }

    fn spawn_fs_watchers(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self._fs_watch_tasks.clear();
        // Prefer native ReadDirectoryChangesW when available (Windows).
        {
            let lp = PathBuf::from(self.mid_left.read(cx).path.as_ref());
            let rp = PathBuf::from(self.mid_right.read(cx).path.as_ref());
            self._dir_watch_left = win_dir_watch::start_watch(&lp);
            self._dir_watch_right = win_dir_watch::start_watch(&rp);
        }
        let task = cx.spawn_in(window, async move |story, window| {
            loop {
                window
                    .background_executor()
                    .timer(Duration::from_millis(fs_watch::POLL_MS))
                    .await;
                let cont = story
                    .update_in(window, |this, _, cx| {
                        // Restart native watches if paths changed.
                        let lp = PathBuf::from(this.mid_left.read(cx).path.as_ref());
                        let rp = PathBuf::from(this.mid_right.read(cx).path.as_ref());
                        let left_gen = this._dir_watch_left.as_ref().map(|w| w.generation());
                        let right_gen = this._dir_watch_right.as_ref().map(|w| w.generation());
                        // Poll fingerprints for every pane; native gen bumps for primary two.
                        let left_id = this.mid_left.entity_id();
                        let right_id = this.mid_right.entity_id();
                        for mid in this.all_mids(cx) {
                            let mid_id = mid.entity_id();
                            let is_left = mid_id == left_id;
                            let is_right = mid_id == right_id;
                            mid.update(cx, |m, cx| {
                                if m.renaming_path.is_some() {
                                    return;
                                }
                                let native_bump = if is_left {
                                    left_gen.map(|g| g != m.dir_watch_gen).unwrap_or(false)
                                } else if is_right {
                                    right_gen.map(|g| g != m.dir_watch_gen).unwrap_or(false)
                                } else {
                                    false
                                };
                                if is_left {
                                    if let Some(g) = left_gen {
                                        m.dir_watch_gen = g;
                                    }
                                } else if is_right {
                                    if let Some(g) = right_gen {
                                        m.dir_watch_gen = g;
                                    }
                                }
                                let fp = fs_watch::dir_fingerprint(m.path.as_str());
                                if m.fs_fingerprint == 0 {
                                    m.fs_fingerprint = fp;
                                    return;
                                }
                                if fp != m.fs_fingerprint || native_bump {
                                    m.fs_fingerprint = fp;
                                    m.refresh(cx);
                                }
                            });
                        }
                        let _ = (&lp, &rp);
                        true
                    })
                    .unwrap_or(false);
                if !cont {
                    break;
                }
                // Extra debounce slice so bursty FS events coalesce (~200ms feel).
                window
                    .background_executor()
                    .timer(Duration::from_millis(fs_watch::DEBOUNCE_MS))
                    .await;
            }
        });
        self._fs_watch_tasks.push(task);
    }

    fn remote_mkdir(&mut self, cx: &mut Context<Self>) {
        let name = self.remote_mkdir_name.trim().to_string();
        if name.is_empty() {
            self.remote_status = SharedString::from("请填写新目录名");
            cx.notify();
            return;
        }
        self.remote_status = SharedString::from("创建目录中…");
        cx.notify();
        match yazi_remote::remote_mkdir(&self.remote_session, &name) {
            Ok(()) => {
                self.remote_status = SharedString::from(format!("已创建目录 {name}"));
                self.remote_refresh(cx);
            }
            Err(e) => {
                self.remote_status = SharedString::from(e);
                cx.notify();
            }
        }
    }

    fn remote_rm_selected(&mut self, cx: &mut Context<Self>) {
        let Some(sel) = self.remote_selected.clone() else {
            self.remote_status = SharedString::from("未选择远程项");
            cx.notify();
            return;
        };
        let is_dir = self
            .remote_entries
            .iter()
            .find(|e| e.path == sel)
            .map(|e| e.is_dir)
            .unwrap_or(false);
        self.remote_status = SharedString::from("删除中…");
        cx.notify();
        let res = if is_dir {
            yazi_remote::remote_rm_dir(&self.remote_session, &sel)
        } else {
            yazi_remote::remote_rm_file(&self.remote_session, &sel)
        };
        match res {
            Ok(()) => {
                self.remote_selected = None;
                self.remote_status = SharedString::from(format!("已删除 {sel}"));
                self.remote_refresh(cx);
            }
            Err(e) => {
                self.remote_status = SharedString::from(e);
                cx.notify();
            }
        }
    }

    fn remote_rename_selected(&mut self, cx: &mut Context<Self>) {
        let Some(sel) = self.remote_selected.clone() else {
            self.remote_status = SharedString::from("未选择远程项");
            cx.notify();
            return;
        };
        let new_name = self.remote_rename_draft.trim().to_string();
        if new_name.is_empty() {
            self.remote_status = SharedString::from("请填写新名称（remote_rename_draft）");
            cx.notify();
            return;
        }
        match yazi_remote::remote_rename(&self.remote_session, &sel, &new_name) {
            Ok(()) => {
                self.remote_status = SharedString::from(format!("已重命名 → {new_name}"));
                self.remote_rename_draft.clear();
                self.remote_refresh(cx);
            }
            Err(e) => {
                self.remote_status = SharedString::from(e);
                cx.notify();
            }
        }
    }

    fn remote_delete_bookmark(&mut self, ix: usize, cx: &mut Context<Self>) {
        match yazi_remote::delete_bookmark(&mut self.remote_bookmarks, ix) {
            Ok(()) => self.remote_status = SharedString::from("书签已删除"),
            Err(e) => self.remote_status = SharedString::from(e),
        }
        cx.notify();
    }

    fn open_spotter(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.close_overlays(cx);
        self.spotter_open = true;
        self.spotter_index = 0;
        self.spotter_input.update(cx, |input, cx| {
            input.set_value("", window, cx);
        });
        self.spotter_input.read(cx).focus_handle(cx).focus(window, cx);
        cx.notify();
    }

    fn close_spotter(&mut self, cx: &mut Context<Self>) {
        self.spotter_open = false;
        self.spotter_index = 0;
        cx.notify();
    }

    fn spotter_entries(&self, cx: &App) -> Vec<(String, String, bool)> {
        let mid = self.active_mid(cx).read(cx);
        let needle = self.spotter_input.read(cx).value().to_string();
        let needle_l = needle.to_ascii_lowercase();
        let mut out: Vec<(String, String, bool)> = Vec::new();
        // Frecency / zoxide-like hits first.
        for fr in yazi_frecency::query(&needle, 24) {
            let name = PathBuf::from(&fr.path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| fr.path.clone());
            out.push((format!("★ {name}"), fr.path, true));
        }
        let mut entries = list_dir_entries(mid.path.as_str(), "", mid.show_hidden, mid.sort_dir_first);
        let mut extra = Vec::new();
        for e in entries.iter().filter(|e| e.is_dir).take(40) {
            let kids = list_dir_entries(&e.full, "", mid.show_hidden, mid.sort_dir_first);
            for k in kids.into_iter().take(30) {
                extra.push(k);
            }
        }
        entries.extend(extra);
        if !needle_l.is_empty() {
            entries.retain(|e| {
                e.name.to_ascii_lowercase().contains(&needle_l)
                    || e.full.to_ascii_lowercase().contains(&needle_l)
            });
        }
        for e in entries.into_iter().take(80) {
            out.push((e.name, e.full, e.is_dir));
        }
        out.truncate(100);
        out
    }

    fn activate_spotter_hit(&mut self, cx: &mut Context<Self>) {
        let entries = self.spotter_entries(cx);
        if entries.is_empty() {
            return;
        }
        let idx = self.spotter_index.min(entries.len() - 1);
        let (_name, full, is_dir) = &entries[idx];
        let full = full.clone();
        let is_dir = *is_dir;
        self.spotter_open = false;
        self.active_mid(cx).update(cx, |m, cx| {
            m.open_path(full, is_dir, cx);
        });
        self.schedule_session_save(cx);
        cx.notify();
    }

    fn toggle_which_key(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.overlays_block_keys(cx) && !self.which_key_open {
            // Don't open while typing in overlays/rename (except closing existing).
            if self.palette_open
                || self.spotter_open
                || self.keymap_open
                || self.settings_open
                || self.bulk_rename_open
                || self.tab_rename_ix.is_some()
                || self.active_mid(cx).read(cx).renaming_path.is_some()
            {
                return;
            }
        }
        if self.which_key_open {
            self.which_key_open = false;
            self._which_key_task = None;
            cx.notify();
            return;
        }
        self.which_key_open = true;
        cx.notify();
        self._which_key_task = Some(cx.spawn_in(window, async move |story, window| {
            window
                .background_executor()
                .timer(Duration::from_millis(1500))
                .await;
            let _ = story.update_in(window, |this, _, cx| {
                if this.which_key_open {
                    this.which_key_open = false;
                    cx.notify();
                }
            });
        }));
    }

    fn note_which_key_key(&mut self, cx: &mut Context<Self>) {
        if self.which_key_open {
            self.which_key_open = false;
            self._which_key_task = None;
            cx.notify();
        }
    }

    fn open_palette(&mut self, cx: &mut Context<Self>) {
        self.palette_open = true;
        self.palette_query.clear();
        self.palette_index = 0;
        self.keymap_open = false;
        self.settings_open = false;
        self.settings_opened_at = None;
        self.settings_float.close();
        self.remote_open = false;
        cx.notify();
    }


    fn sync_app_settings_to_mids(&mut self, cx: &mut Context<Self>) {
        if app_settings::migrate_cool_kami_light_selection(&mut self.app_settings)
            || app_settings::migrate_legacy_selection_blue(&mut self.app_settings)
        {
            let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        }
        let single = matches!(self.app_settings.pane_click, app_settings::PaneClickMode::Open);
        let system = self.app_settings.is_system_menu();
        let items = self.app_settings.visible_custom_items();
        // Keep selection_rgb for settings UI; mid panes paint pane_selected_bg (token).
        let sel = app_settings::parse_hex_u32(&self.app_settings.colors.selection);
        let cross_copy = matches!(
            self.app_settings.cross_pane_drag,
            app_settings::CrossPaneDragMode::Copy
        );
        for mid in &self.all_mids(cx) {
            mid.update(cx, |m, cx| {
                m.single_click_open = single;
                m.menu_system = system;
                m.custom_menu_items = items.clone();
                m.selection_rgb = sel;
                m.cross_pane_copy = cross_copy;
                cx.notify();
            });
        }
    }

    fn persist_float_geom(&mut self, cx: &mut Context<Self>) {
        self.app_settings.settings_float = Some(app_settings::FloatGeom {
            x: self.settings_float.x,
            y: self.settings_float.y,
            w: self.settings_float.w,
            h: self.settings_float.h,
        });
        self.app_settings.remote_float = Some(app_settings::FloatGeom {
            x: self.remote_float.x,
            y: self.remote_float.y,
            w: self.remote_float.w,
            h: self.remote_float.h,
        });
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        let _ = cx;
    }

    fn set_mids_suppress_tooltips(&mut self, on: bool, cx: &mut Context<Self>) {
        for mid in &self.all_mids(cx) {
            mid.update(cx, |m, cx| {
                m.suppress_tooltips = on;
                cx.notify();
            });
        }
    }

    /// Fade out (~150ms) then close settings.
    fn request_close_settings(&mut self, cx: &mut Context<Self>) {
        if !self.settings_open && !self.settings_float.open {
            return;
        }
        if self.settings_closing {
            return;
        }
        self.settings_closing = true;
        self.settings_fade_epoch = self.settings_fade_epoch.wrapping_add(1);
        cx.notify();
        self._settings_close_task = Some(cx.spawn(async move |this, mut cx| {
            cx.background_executor()
                .timer(Duration::from_millis(150))
                .await;
            this.update(cx, |this, cx| {
                this.settings_open = false;
                this.settings_opened_at = None;
                this.settings_float.close();
                this.settings_closing = false;
                this.settings_appearance_page = None;
                this.settings_menu_page = None;
                this.set_mids_suppress_tooltips(false, cx);
                this.persist_float_geom(cx);
                cx.notify();
            })
            .ok();
        }));
    }

    fn open_settings_float(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // Open flags FIRST so UI shows even if pickers fail later.
        self.settings_open = true;
        self.settings_float.open = true;
        self.settings_opened_at = Some(Instant::now());
        self.settings_closing = false;
        self.settings_fade_epoch = self.settings_fade_epoch.wrapping_add(1);
        self._settings_close_task = None;
        self.set_mids_suppress_tooltips(true, cx);
        self.remote_open = false;
        self.remote_float.close();
        self.palette_open = false;
        self.keymap_open = false;

        // Keep size sane; visibility uses centered flex, not absolute x/y.
        if self.settings_float.w < 200.0 {
            self.settings_float.w = 900.0;
        }
        if self.settings_float.h < 160.0 {
            self.settings_float.h = 600.0;
        }
        self.settings_float.w = self.settings_float.w.clamp(420.0, 1200.0);
        self.settings_float.h = self.settings_float.h.clamp(320.0, 900.0);
        // Reset sub-pages when opening.
        self.settings_appearance_page = None;
        self.settings_menu_page = None;
        self.settings_float.dragging = false;
        self.settings_float.resizing = None;

        self.set_status("设置已打开", cx);

        // Defer color pickers — never block opening. Failure leaves pickers None
        // and appearance tab shows hex + placeholder swatches.
        let _ = window;
        // Skip ensure_settings_color_pickers here; mount lazily from appearance tab.

        cx.notify();
    }

    fn ensure_settings_color_pickers(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.settings_color_pickers.is_some() {
            return;
        }
        let mut map = std::collections::HashMap::new();
        for role in app_settings::ColorRole::ALL {
            let hex = self.app_settings.colors.role_hex(role).to_string();
            let default = app_settings::parse_hex_u32(&hex).map(rgb).unwrap_or_else(|| cx.theme().primary.into());
            let state = cx.new(|cx| ColorPickerState::new(window, cx).default_value(default));
            let role_key = role.key().to_string();
            cx.subscribe(&state, {
                let role_key = role_key.clone();
                move |this, _picker, ev: &ColorPickerEvent, cx| {
                    match ev {
                        ColorPickerEvent::Change(Some(c)) => {
                            let hex = c.to_hex();
                            if let Some(role) = app_settings::ColorRole::ALL.iter().find(|r| r.key() == role_key) {
                                this.app_settings.colors.set_role(*role, hex);
                                // Keep named theme in sync when editing from appearance detail.
                                if let Some(ref tname) = this.settings_appearance_page {
                                    if let Some(t) = this.app_settings.themes.iter_mut().find(|t| t.name == *tname) {
                                        t.colors.set_role(*role, this.app_settings.colors.role_hex(*role).to_string());
                                        t.mode = this.app_settings.appearance.clone();
                                    }
                                }
                                let _ = app_settings::save_preserving_sidebar(&mut this.app_settings);
                                this.sync_app_settings_to_mids(cx);
                                cx.notify();
                            }
                        }
                        _ => {}
                    }
                }
            })
            .detach();
            map.insert(role_key, state);
        }
        self.settings_color_pickers = Some(map);
    }

    fn set_appearance_mode(&mut self, mode: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.app_settings.appearance = mode.to_string();
        self.appearance = mode.to_string();
        let next = if mode == "dark" { ThemeMode::Dark } else { ThemeMode::Light };
        Theme::change(next, Some(window), cx);
        // Prefer Kami ↔ Kami Light; fall back to Default pair.
        let active = self.app_settings.active_theme.as_deref();
        let kami_pair = matches!(active, Some("Kami") | Some("Kami Light") | None);
        let default_pair = matches!(active, Some("Default Dark") | Some("Default Light"));
        if mode == "dark" {
            if kami_pair || active == Some("Kami Light") {
                let _ = self.app_settings.apply_named_theme("Kami");
            } else if default_pair || active == Some("Default Light") {
                let _ = self.app_settings.apply_named_theme("Default Dark");
            }
        } else if kami_pair || active == Some("Kami") {
            let _ = self.app_settings.apply_named_theme("Kami Light");
        } else if default_pair || active == Some("Default Dark") {
            let _ = self.app_settings.apply_named_theme("Default Light");
        }
        Self::select_registry_kami(mode, cx);
        sync_chrome_surfaces(&self.app_settings, cx);
        self.sync_app_settings_to_mids(cx);
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        self.schedule_session_save(cx);
        self.refresh_color_pickers_from_settings(window, cx);
        cx.notify();
    }

    fn select_registry_kami(mode: &str, cx: &mut App) {
        ensure_registry_kami(mode, cx);
    }

    fn blur_search_if_focused(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let focused = self
            .search_input
            .read(cx)
            .focus_handle(cx)
            .is_focused(window);
        if !focused {
            return;
        }
        window.blur(cx);
        self.active_mid(cx).update(cx, |m, cx| {
            if m.filter_focused {
                m.filter_focused = false;
                cx.notify();
            }
        });
    }

    fn apply_settings_theme(&mut self, name: &str, window: &mut Window, cx: &mut Context<Self>) {
        if !self.app_settings.apply_named_theme(name) {
            return;
        }
        let mode = self.app_settings.appearance.clone();
        self.appearance = mode.clone();
        let next = if mode == "dark" { ThemeMode::Dark } else { ThemeMode::Light };
        Theme::change(next, Some(window), cx);
        let kami = matches!(name, "Kami" | "Kami Light")
            || matches!(
                self.app_settings.active_theme.as_deref(),
                Some("Kami") | Some("Kami Light") | None
            );
        if kami {
            Self::select_registry_kami(&mode, cx);
        }
        sync_chrome_surfaces(&self.app_settings, cx);
        self.sync_app_settings_to_mids(cx);
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        self.schedule_session_save(cx);
        self.refresh_color_pickers_from_settings(window, cx);
        self.set_status(format!("已应用主题: {name}"), cx);
        cx.notify();
    }

    fn refresh_color_pickers_from_settings(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(map) = self.settings_color_pickers.clone() else { return; };
        for role in app_settings::ColorRole::ALL {
            if let Some(state) = map.get(role.key()) {
                let hex = self.app_settings.colors.role_hex(role).to_string();
                if let Some(v) = app_settings::parse_hex_u32(&hex) {
                    state.update(cx, |s, cx| s.set_value(rgb(v), window, cx));
                }
            }
        }
    }

    fn menu_item_move(&mut self, index: usize, delta: i32, cx: &mut Context<Self>) {
        let scheme_id = self.app_settings.active_menu_scheme.clone();
        if let Some(s) = self.app_settings.menu_schemes.iter_mut().find(|s| s.id == scheme_id) {
            let len = s.items.len() as i32;
            let to = index as i32 + delta;
            if to < 0 || to >= len { return; }
            s.items.swap(index, to as usize);
        }
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        self.sync_app_settings_to_mids(cx);
        cx.notify();
    }

    fn menu_item_hide(&mut self, index: usize, cx: &mut Context<Self>) {
        self.menu_item_set_visible(index, false, cx);
    }

    fn menu_item_set_visible(&mut self, index: usize, visible: bool, cx: &mut Context<Self>) {
        let scheme_id = self.app_settings.active_menu_scheme.clone();
        if let Some(s) = self.app_settings.menu_schemes.iter_mut().find(|s| s.id == scheme_id) {
            if let Some(item) = s.items.get_mut(index) {
                item.visible = visible;
            }
        }
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        self.sync_app_settings_to_mids(cx);
        cx.notify();
    }

    fn menu_item_remove(&mut self, index: usize, cx: &mut Context<Self>) {
        let scheme_id = self.app_settings.active_menu_scheme.clone();
        if let Some(s) = self.app_settings.menu_schemes.iter_mut().find(|s| s.id == scheme_id) {
            if index < s.items.len() {
                s.items.remove(index);
            }
        }
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        self.sync_app_settings_to_mids(cx);
        cx.notify();
    }

    fn menu_item_insert_sep_after(&mut self, index: usize, cx: &mut Context<Self>) {
        let scheme_id = self.app_settings.active_menu_scheme.clone();
        if let Some(s) = self.app_settings.menu_schemes.iter_mut().find(|s| s.id == scheme_id) {
            let id = format!("sep-{}", s.items.len() + 1);
            let item = app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id,
                label: String::new(),
                kind: app_settings::MenuItemKind::Separator,
                visible: true,
                group: String::new(),
                                    description: String::new(),
            };
            let at = (index + 1).min(s.items.len());
            s.items.insert(at, item);
        }
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        self.sync_app_settings_to_mids(cx);
        cx.notify();
    }

    fn menu_item_add(&mut self, kind: &str, cx: &mut Context<Self>) {
        let scheme_id = self.app_settings.active_menu_scheme.clone();
        let Some(s) = self.app_settings.menu_schemes.iter_mut().find(|s| s.id == scheme_id) else { return; };
        if s.is_system { return; }
        let id = format!("item-{}", s.items.len() + 1);
        let item = match kind {
            "sep" => app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id, label: String::new(), kind: app_settings::MenuItemKind::Separator,
                visible: true, group: String::new(),
                                    description: String::new(),
            },
            "open" => app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id, label: "打开".into(), kind: app_settings::MenuItemKind::Open,
                visible: true, group: "file".into(),
                                    description: String::new(),
            },
            "rename" => app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id, label: "重命名".into(), kind: app_settings::MenuItemKind::Rename,
                visible: true, group: "file".into(),
                                    description: String::new(),
            },
            "copy" => app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id, label: "复制".into(), kind: app_settings::MenuItemKind::Copy,
                visible: true, group: "edit".into(),
                                    description: String::new(),
            },
            "cut" => app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id, label: "剪切".into(), kind: app_settings::MenuItemKind::Cut,
                visible: true, group: "edit".into(),
                                    description: String::new(),
            },
            "paste" => app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id, label: "粘贴".into(), kind: app_settings::MenuItemKind::Paste,
                visible: true, group: "edit".into(),
                                    description: String::new(),
            },
            "delete" => app_settings::MenuItem {
                scope: app_settings::MenuScope::Universal,
                id, label: "删除".into(), kind: app_settings::MenuItemKind::Delete,
                visible: true, group: "file".into(),
                                    description: String::new(),
            },
            _ => return,
        };
        s.items.push(item);
        let _ = app_settings::save_preserving_sidebar(&mut self.app_settings);
        self.sync_app_settings_to_mids(cx);
        cx.notify();
    }

    fn subscribe_remote_inputs(&mut self, cx: &mut Context<Self>) {
        cx.subscribe(&self.remote_host_input, |this, input, ev, cx| {
            if matches!(ev, InputEvent::Change) {
                this.remote_session.host = input.read(cx).value().to_string();
            }
        }).detach();
        cx.subscribe(&self.remote_port_input, |this, input, ev, cx| {
            if matches!(ev, InputEvent::Change) {
                let v = input.read(cx).value().to_string();
                if let Ok(p) = v.trim().parse::<u16>() {
                    this.remote_session.port = p;
                }
            }
        }).detach();
        cx.subscribe(&self.remote_user_input, |this, input, ev, cx| {
            if matches!(ev, InputEvent::Change) {
                this.remote_session.user = input.read(cx).value().to_string();
            }
        }).detach();
        cx.subscribe(&self.remote_key_input, |this, input, ev, cx| {
            if matches!(ev, InputEvent::Change) {
                this.remote_session.key_path = input.read(cx).value().to_string();
            }
        }).detach();
        cx.subscribe(&self.remote_pass_input, |this, input, ev, cx| {
            if matches!(ev, InputEvent::Change) {
                this.remote_session.password = input.read(cx).value().to_string();
            }
        }).detach();
        cx.subscribe(&self.remote_path_input, |this, input, ev, cx| {
            if matches!(ev, InputEvent::Change) {
                this.remote_session.cwd = input.read(cx).value().to_string();
            }
        }).detach();
    }

    fn sync_session_to_remote_inputs(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let host = self.remote_session.host.clone();
        let port = self.remote_session.port.to_string();
        let user = self.remote_session.user.clone();
        let key = self.remote_session.key_path.clone();
        let pass = self.remote_session.password.clone();
        let cwd = self.remote_session.cwd.clone();
        self.remote_host_input.update(cx, |s, cx| s.set_value(host, window, cx));
        self.remote_port_input.update(cx, |s, cx| s.set_value(port, window, cx));
        self.remote_user_input.update(cx, |s, cx| s.set_value(user, window, cx));
        self.remote_key_input.update(cx, |s, cx| s.set_value(key, window, cx));
        self.remote_pass_input.update(cx, |s, cx| s.set_value(pass, window, cx));
        self.remote_path_input.update(cx, |s, cx| s.set_value(cwd, window, cx));
    }

    fn sync_remote_inputs_to_session(&mut self, cx: &mut Context<Self>) {
        self.remote_session.host = self.remote_host_input.read(cx).value().to_string();
        let port_s = self.remote_port_input.read(cx).value().to_string();
        if let Ok(p) = port_s.trim().parse::<u16>() {
            self.remote_session.port = p;
        }
        self.remote_session.user = self.remote_user_input.read(cx).value().to_string();
        self.remote_session.key_path = self.remote_key_input.read(cx).value().to_string();
        self.remote_session.password = self.remote_pass_input.read(cx).value().to_string();
        self.remote_session.cwd = self.remote_path_input.read(cx).value().to_string();
    }

    fn close_overlays(&mut self, cx: &mut Context<Self>) {
        self.palette_open = false;
        self.keymap_open = false;
        self.help_open = false;
        self.quick_look_open = false;
        self.confirm_prompt = None;
        self.pick_prompt = None;
        self.bulk_create_open = false;
        self.bulk_create_draft.clear();
        if self.settings_open || self.settings_float.open {
            self.request_close_settings(cx);
        } else {
            self.settings_open = false;
            self.settings_opened_at = None;
            self.settings_float.close();
            self.settings_closing = false;
            self.set_mids_suppress_tooltips(false, cx);
        }
        self.settings_appearance_page = None;
        self.settings_menu_page = None;
        self.remote_open = false;
        self.remote_float.close();
        self.bulk_rename_open = false;
        // Search popover closes only via its × (not Esc / outside click).
        self.spotter_open = false;
        self.which_key_open = false;
        self._which_key_task = None;
        self.tab_rename_ix = None;
        self.tab_rename_draft.clear();
        self.tab_rename_selected = false;
        self.tab_rename_original.clear();
        self.tab_rename_commit_on_blur = false;
        cx.notify();
    }

    fn open_remote_overlay(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.remote_open = true;
        self.remote_float.open = true;
        self.palette_open = false;
        self.settings_open = false;
        self.settings_opened_at = None;
        self.settings_float.close();
        self.settings_closing = false;
        self.set_mids_suppress_tooltips(false, cx);
        self.keymap_open = false;
        self.sync_session_to_remote_inputs(window, cx);
        self.remote_bookmarks = yazi_remote::load_bookmarks();
        if !yazi_remote::ssh_available() {
            self.remote_status = SharedString::from(yazi_remote::openssh_install_hint());
        } else if !self.remote_connected {
            self.remote_status = SharedString::from("填写主机后点「连接」。支持密钥（-i）或密码。");
        }
        cx.notify();
    }

    fn remote_connect(&mut self, cx: &mut Context<Self>) {
        if self.remote_session.host.trim().is_empty() {
            self.remote_status = SharedString::from("请填写主机");
            cx.notify();
            return;
        }
        if self.remote_session.user.trim().is_empty() {
            self.remote_status = SharedString::from("请填写用户名");
            cx.notify();
            return;
        }
        self.remote_status = SharedString::from("连接中…");
        cx.notify();
        match yazi_remote::list_remote_with_timeout(&self.remote_session, std::time::Duration::from_secs(20)) {
            Ok(entries) => {
                self.remote_entries = entries;
                self.remote_connected = true;
                self.remote_selected = None;
                let _ = yazi_remote::save_last_connection(&self.remote_session);
                self.remote_status = SharedString::from(format!(
                    "已连接 {}@{}:{} · {} 项",
                    self.remote_session.user,
                    self.remote_session.host,
                    self.remote_session.port,
                    self.remote_entries.len()
                ));
            }
            Err(e) => {
                self.remote_connected = false;
                self.remote_entries.clear();
                self.remote_status = SharedString::from(e);
            }
        }
        cx.notify();
    }

    fn remote_refresh(&mut self, cx: &mut Context<Self>) {
        if !self.remote_connected {
            self.remote_connect(cx);
            return;
        }
        match yazi_remote::list_remote_with_timeout(&self.remote_session, std::time::Duration::from_secs(20)) {
            Ok(entries) => {
                self.remote_entries = entries;
                self.remote_status = SharedString::from(format!(
                    "{} · {} 项",
                    self.remote_session.cwd,
                    self.remote_entries.len()
                ));
            }
            Err(e) => self.remote_status = SharedString::from(e),
        }
        cx.notify();
    }

    fn remote_enter_selected(&mut self, cx: &mut Context<Self>) {
        let Some(sel) = self.remote_selected.clone() else {
            self.remote_status = SharedString::from("未选择远程项");
            cx.notify();
            return;
        };
        let is_dir = self
            .remote_entries
            .iter()
            .find(|e| e.path == sel)
            .map(|e| e.is_dir)
            .unwrap_or(false);
        if is_dir {
            self.remote_session.cwd = sel;
            self.remote_refresh(cx);
        } else {
            self.remote_status = SharedString::from(format!("已选文件：{sel}（可下载）"));
            cx.notify();
        }
    }

    fn remote_go_up(&mut self, cx: &mut Context<Self>) {
        self.remote_session.cwd = yazi_remote::parent_remote(&self.remote_session.cwd);
        self.remote_refresh(cx);
    }

    fn remote_download_selected(&mut self, cx: &mut Context<Self>) {
        let Some(sel) = self.remote_selected.clone() else {
            self.remote_status = SharedString::from("未选择远程文件");
            cx.notify();
            return;
        };
        if self
            .remote_entries
            .iter()
            .find(|e| e.path == sel)
            .map(|e| e.is_dir)
            .unwrap_or(false)
        {
            self.remote_status = SharedString::from("请选择文件（目录请先进入）");
            cx.notify();
            return;
        }
        let local = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        let task_id = self.push_bg_task("下载", format!("scp ← {sel}"), 1, cx);
        let session = self.remote_session.clone();
        match yazi_remote::download_file(&session, &sel, &local) {
            Ok(dest) => {
                self.finish_bg_task(task_id, cx);
                self.remote_status = SharedString::from(format!("已下载 → {}", dest.display()));
                self.active_mid(cx).update(cx, |m, cx| m.refresh(cx));
                self.set_status(format!("远程下载完成: {}", dest.display()), cx);
            }
            Err(e) => {
                self.fail_bg_task(task_id, e.clone(), cx);
                self.remote_status = SharedString::from(yazi_vfs::ListingError::remote_auth(&e).status_line());
                cx.notify();
            }
        }
    }

    fn remote_upload_local_selection(&mut self, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        let Some(src) = paths.first().cloned() else {
            self.remote_status = SharedString::from("请先在本地窗格选中要上传的文件");
            cx.notify();
            return;
        };
        if src.is_dir() {
            self.remote_status = SharedString::from("首版仅支持上传单个文件（非目录）");
            cx.notify();
            return;
        }
        let name = src.file_name().and_then(|s| s.to_str()).unwrap_or("file");
        let task_id = self.push_bg_task("上传", format!("scp → {name}"), 1, cx);
        let session = self.remote_session.clone();
        let cwd = session.cwd.clone();
        match yazi_remote::upload_file(&session, &src, &cwd) {
            Ok(remote) => {
                self.finish_bg_task(task_id, cx);
                self.remote_status = SharedString::from(format!("已上传 → {remote}"));
                self.remote_refresh(cx);
                self.set_status(format!("远程上传完成: {remote}"), cx);
            }
            Err(e) => {
                self.fail_bg_task(task_id, e.clone(), cx);
                self.remote_status = SharedString::from(yazi_vfs::ListingError::remote_auth(&e).status_line());
                cx.notify();
            }
        }
    }

    fn remote_disconnect(&mut self, cx: &mut Context<Self>) {
        self.remote_connected = false;
        self.remote_entries.clear();
        self.remote_selected = None;
        self.remote_status = SharedString::from("已断开");
        cx.notify();
    }

    fn remote_save_bookmark(&mut self, cx: &mut Context<Self>) {
        let label = if self.remote_session.host.is_empty() {
            "bookmark".into()
        } else {
            format!(
                "{}@{}:{}",
                self.remote_session.user, self.remote_session.host, self.remote_session.cwd
            )
        };
        let bm = yazi_remote::RemoteBookmark {
            label,
            host: self.remote_session.host.clone(),
            port: self.remote_session.port,
            user: self.remote_session.user.clone(),
            key_path: self.remote_session.key_path.clone(),
            remote_path: self.remote_session.cwd.clone(),
        };
        self.remote_bookmarks.retain(|b| !(b.host == bm.host && b.user == bm.user && b.remote_path == bm.remote_path));
        self.remote_bookmarks.insert(0, bm);
        if self.remote_bookmarks.len() > 20 {
            self.remote_bookmarks.truncate(20);
        }
        match yazi_remote::save_bookmarks(&self.remote_bookmarks) {
            Ok(()) => self.remote_status = SharedString::from("书签已保存"),
            Err(e) => self.remote_status = SharedString::from(format!("书签保存失败: {e}")),
        }
        cx.notify();
    }

    fn remote_apply_bookmark(&mut self, ix: usize, cx: &mut Context<Self>) {
        let Some(bm) = self.remote_bookmarks.get(ix).cloned() else {
            return;
        };
        let label = bm.label.clone();
        self.remote_session.host = bm.host;
        self.remote_session.port = bm.port;
        self.remote_session.user = bm.user;
        self.remote_session.key_path = bm.key_path;
        self.remote_session.cwd = bm.remote_path;
        self.remote_status = SharedString::from(format!("已载入书签：{label}"));
        cx.notify();
    }

    fn move_selection(&mut self, delta: i32, cx: &mut Context<Self>) {
        self.active_mid(cx).update(cx, |m, cx| {
            let mut entries = list_dir_entries(m.path.as_str(), &m.filter, m.show_hidden, m.sort_dir_first);
            sort_entries(&mut entries, m.sort_col, m.sort_asc, m.sort_dir_first);
            if entries.is_empty() {
                return;
            }
            let cur = m
                .selected
                .as_ref()
                .and_then(|s| entries.iter().position(|e| e.full == s.as_ref()))
                .unwrap_or(0);
            let next = if delta < 0 {
                cur.saturating_sub((-delta) as usize)
            } else {
                (cur + delta as usize).min(entries.len() - 1)
            };
            let path = SharedString::from(entries[next].full.clone());
            if m.visual_mode {
                if m.visual_anchor.is_none() {
                    m.visual_anchor = m.selected.clone();
                }
                m.range_anchor = m.visual_anchor.clone();
                m.select_range_to(path, cx);
            } else {
                m.range_anchor = Some(path.clone());
                m.select_one(path, cx);
            }
        });
    }

    fn enter_or_open_selection(&mut self, cx: &mut Context<Self>) {
        if self.chooser.enabled() {
            self.confirm_chooser(cx);
            return;
        }
        let Some(path) = self.selected_path(cx) else {
            return;
        };
        let is_dir = path.is_dir();
        self.active_mid(cx).update(cx, |m, cx| {
            m.open_path(path.to_string_lossy().to_string(), is_dir, cx);
        });
    }


    fn tool_btn(id: &'static str, icon: IconName, tip: &'static str, cx: &App) -> Button {
        let hover = chrome_hover_bg(cx);
        let fg = cx.theme().foreground;
        let transparent = cx.theme().transparent;
        // Default Button icon size — must NOT use .xsmall() (main toolbar). No stroke_width API.
        Button::new(id)
            .custom(
                ButtonCustomVariant::new(cx)
                    .color(transparent)
                    .hover(hover)
                    .active(hover)
                    .foreground(fg),
            )
            .icon(icon)
            .tooltip(tip)
            .cursor_default()
    }


    fn column_widths(&self, cx: &App) -> (f32, f32, f32, f32) {
        let state = self.dock_area.read(cx).dump(cx);
        let left = state
            .left_dock
            .as_ref()
            .map(|d| d.size().as_f32())
            .unwrap_or(0.0);
        let right = state
            .right_dock
            .as_ref()
            .map(|d| d.size().as_f32())
            .unwrap_or(0.0);
        let center_w = match &state.center.info {
            PanelInfo::Stack { sizes, .. } if !sizes.is_empty() => {
                sizes.iter().map(|s| s.as_f32()).sum::<f32>()
            }
            _ => 0.0,
        };
        let mid = if center_w > 0.0 { center_w / 2.0 } else { 0.0 };
        (left, mid, mid, right)
    }
}

pub fn open_new(
    cx: &mut App,
    init: impl FnOnce(&mut Root, &mut Window, &mut Context<Root>) + 'static + Send,
) -> Task<()> {
    let task: Task<std::result::Result<WindowHandle<Root>, anyhow::Error>> =
        StoryWorkspace::new_local(cx);
    cx.spawn(async move |cx| {
        if let Some(root) = task.await.ok() {
            root.update(cx, |workspace, window, cx| init(workspace, window, cx))
                .expect("failed to init workspace");
        }
    })
}

impl Render for StoryWorkspace {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let sheet_layer = Root::render_sheet_layer(window, cx);
        let dialog_layer = Root::render_dialog_layer(window, cx);
        let notification_layer = Root::render_notification_layer(window, cx);
        let border = cx.theme().border;
        let mono = cx.theme().mono_font_family.clone();
        let title_bg = app_settings::parse_hex_u32(&self.app_settings.colors.titlebar)
            .map(rgb)
            .unwrap_or_else(|| cx.theme().title_bar.into());
        let toolbar_bg = app_settings::parse_hex_u32(&self.app_settings.colors.toolbar)
            .map(rgb)
            .unwrap_or_else(|| cx.theme().tab_bar.into());
        let body_bg = app_settings::parse_hex_u32(&self.app_settings.colors.background)
            .map(rgb)
            .unwrap_or_else(|| cx.theme().background.into());
        let status_bg = app_settings::parse_hex_u32(&self.app_settings.colors.titlebar)
            .map(rgb)
            .unwrap_or_else(|| cx.theme().status_bar.into());
        let chrome_border = app_settings::parse_hex_u32(&self.app_settings.colors.border)
            .map(rgb)
            .unwrap_or_else(|| border.into());
        let chrome_divider = app_settings::parse_hex_u32(&self.app_settings.colors.divider)
            .map(rgb)
            .unwrap_or_else(|| chrome_border);
        // Titlebar / chrome glyph color: light theme → dark glyph; dark → light. No Button gray hover.
        let icon_fg: Hsla = if cx.theme().mode.is_dark() {
            rgb(0xf0f0f0).into()
        } else {
            rgb(0x222222).into()
        };
        div()
            .id("story-workspace")
            .bg(body_bg)
            .relative()
            .size_full()
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    if this.tab_rename_ix.is_some() {
                        this.apply_tab_rename(cx);
                    }
                }),
            )
            .flex()
            .flex_col()
            .font_family(mono.clone())
            .text_size(px(14.))
            .on_mouse_move(cx.listener(|this, ev: &MouseMoveEvent, window, cx| {
                let x = f32::from(ev.position.x);
                let y = f32::from(ev.position.y);
                let copy = window.modifiers().control;
                this.pane_sel.update(cx, |sel, cx| {
                    if sel.drag_from.is_some() {
                        sel.set_drag_copy(copy, cx);
                        sel.update_file_drag(x, y, cx);
                    }
                });
            }))
            .on_action(cx.listener(|this, _: &ToggleCommandPalette, window, cx| {
                // Ctrl+P → settings · 快捷键 (command palette removed).
                this.settings_tab = 3;
                this.open_settings_float(window, cx);
            }))
            .on_action(cx.listener(|this, _: &SelectAllFiles, _, cx| {
                this.active_mid(cx).update(cx, |m, cx| m.select_all_visible(cx));
                this.set_status("已全选", cx);
            }))
            .on_action(cx.listener(|this, _: &CopyFiles, _, cx| {
                if this.active_mid(cx).read(cx).path_editing {
                    return;
                }
                this.copy_selection(false, cx)
            }))
            .on_action(cx.listener(|this, _: &CutFiles, _, cx| {
                if this.active_mid(cx).read(cx).path_editing {
                    return;
                }
                this.copy_selection(true, cx)
            }))
            .on_action(cx.listener(|this, _: &PasteFiles, _, cx| {
                if this.active_mid(cx).read(cx).path_editing {
                    return;
                }
                this.paste_clipboard(cx)
            }))
            .on_action(cx.listener(|this, _: &DeleteFiles, _, cx| {
                if this.tab_rename_ix.is_some()
                    || this.active_mid(cx).read(cx).renaming_path.is_some()
                {
                    return;
                }
                this.delete_selection(cx)
            }))
            .on_action(cx.listener(|this, _: &PermanentDeleteFiles, _, cx| {
                if this.tab_rename_ix.is_some()
                    || this.active_mid(cx).read(cx).renaming_path.is_some()
                {
                    return;
                }
                this.permanent_delete_selection(cx)
            }))
            .on_action(cx.listener(|this, _: &UndoEdit, _, cx| this.undo_edit(cx)))
            .on_action(cx.listener(|this, _: &RedoEdit, _, cx| this.redo_edit(cx)))
            .on_action(cx.listener(|this, _: &RenameFile, window, cx| {
                // begin_inline_rename already focuses the Input; do not refocus the pane
                // or Backspace/Delete never reach the rename field.
                this.rename_selection(window, cx);
            }))
            .on_action(cx.listener(|this, _: &OpenSelected, window, cx| {
                {
                    let mid = this.active_mid(cx);
                    if mid.read(cx).path_editing {
                        mid.update(cx, |m, cx| {
                            m.path_edit_submitting = true;
                            m.commit_path_edit(cx);
                            m.path_edit_submitting = false;
                        });
                        return;
                    }
                }

                if this.spotter_open {
                    this.activate_spotter_hit(cx);
                    return;
                }
                if this.palette_open {
                    let items = yazi_palette::builtin_palette_items();
                    let filtered = yazi_palette::filter_palette(&items, &this.palette_query);
                    if !filtered.is_empty() {
                        let idx = this.palette_index.min(filtered.len() - 1);
                        let action = filtered[idx].action;
                        this.run_palette_action(action, window, cx);
                    }
                    return;
                }
                if this.tab_rename_ix.is_some() {
                    this.apply_tab_rename(cx);
                    return;
                }
                if this.bulk_rename_open {
                    this.bulk_rename_apply(cx);
                    return;
                }
                if this.confirm_prompt.is_some() {
                    this.resolve_confirm(true, cx);
                    return;
                }
                if this.pick_prompt.is_some() {
                    this.activate_pick(cx);
                    return;
                }
                if this.bulk_create_open {
                    this.apply_bulk_create(window, cx);
                    return;
                }
                if this.active_mid(cx).read(cx).find_focused {
                    this.active_mid(cx).update(cx, |m, cx| {
                        m.find_focused = false;
                        m.find_arrow(true, cx);
                    });
                    this.set_status("查找下一个", cx);
                    return;
                }
                let renaming = this.active_mid(cx).read(cx).renaming_path.is_some();
                if renaming {
                    this.active_mid(cx).update(cx, |m, cx| m.apply_inline_rename(cx));
                    return;
                }
                this.enter_or_open_selection(cx);
            }))
            .on_action(cx.listener(|this, _: &FocusFind, window, cx| {
                // Ctrl+F: focus title-bar search; select existing query for quick replace.
                this.active_mid(cx).update(cx, |m, cx| m.focus_filter(cx));
                this.search_input.update(cx, |s, cx| {
                    s.select_all(window, cx);
                });
                this.search_input.read(cx).focus_handle(cx).focus(window, cx);
                this.set_status("搜索已聚焦（Ctrl+F）", cx);
            }))

            .on_action(cx.listener(|this, _: &LeaveDir, window, cx| {
                if this.try_tab_rename_type("h", cx) { return; }
                if this.try_filter_type("h", cx) { return; }
                if this.try_rename_type("h", cx) { return; }
                if this.spotter_open {
                    return;
                }
                if this.which_key_open {
                    this.note_which_key_key(cx);
                    this.dispatch_wired(yazi_keymap::WiredCommand::Leave, window, cx);
                    return;
                }
                // tab rename: typing handled by try_tab_rename_type; Esc cancels via EscapeOverlay
                if this.active_mid(cx).read(cx).renaming_path.is_some() {
                    this.active_mid(cx).update(cx, |m, cx| m.cancel_inline_rename(cx));
                    return;
                }
                if this.palette_open
                    || this.keymap_open
                    || this.settings_open
                    || this.settings_float.open
                    || this.remote_open
                    || this.bulk_rename_open
                {
                    this.close_overlays(cx);
                    return;
                }
                this.active_mid(cx).update(cx, |m, cx| m.go_up(cx));
            }))
            .on_action(cx.listener(|this, _: &EnterOrOpen, window, cx| {
                if this.try_tab_rename_type("l", cx) { return; }
                if this.try_filter_type("l", cx) { return; }
                if this.try_rename_type("l", cx) { return; }
                if this.spotter_open {
                    this.activate_spotter_hit(cx);
                    return;
                }
                if this.which_key_open {
                    this.note_which_key_key(cx);
                    this.dispatch_wired(yazi_keymap::WiredCommand::EnterOrOpen, window, cx);
                    return;
                }
                this.enter_or_open_selection(cx);
            }))
            .on_action(cx.listener(|this, _: &ArrowPrevFile, _, cx| {
                if this.try_tab_rename_type("k", cx) { return; }
                if this.try_filter_type("k", cx) { return; }
                if this.try_rename_type("k", cx) { return; }
                if let Some(pick) = this.pick_prompt.as_mut() {
                    if pick.index > 0 {
                        pick.index -= 1;
                        cx.notify();
                    }
                    return;
                }
                if this.spotter_open {
                    if this.spotter_index > 0 {
                        this.spotter_index -= 1;
                        cx.notify();
                    }
                    return;
                }
                if this.palette_open {
                    if this.palette_index > 0 {
                        this.palette_index -= 1;
                        cx.notify();
                    }
                    return;
                }
                this.note_which_key_key(cx);
                this.move_selection(-1, cx);
            }))
            .on_action(cx.listener(|this, _: &ArrowNextFile, _, cx| {
                if this.try_tab_rename_type("j", cx) { return; }
                if this.try_filter_type("j", cx) { return; }
                if this.try_rename_type("j", cx) { return; }
                if let Some(pick) = this.pick_prompt.as_mut() {
                    if pick.index + 1 < pick.items.len() {
                        pick.index += 1;
                        cx.notify();
                    }
                    return;
                }
                if this.spotter_open {
                    this.spotter_index = this.spotter_index.saturating_add(1);
                    cx.notify();
                    return;
                }
                if this.palette_open {
                    this.palette_index = this.palette_index.saturating_add(1);
                    cx.notify();
                    return;
                }
                this.note_which_key_key(cx);
                this.move_selection(1, cx);
            }))
            .on_action(cx.listener(|this, _: &EscapeOverlay, _, cx| {
                if this.conflict_prompt.is_some() {
                    this.conflict_prompt = None;
                    cx.notify();
                    return;
                }
                {
                    let mid = this.active_mid(cx);
                    if mid.read(cx).path_editing {
                        mid.update(cx, |m, cx| m.cancel_path_edit(cx));
                        return;
                    }
                }
                if this.which_key_open {
                    this.which_key_open = false;
                    this._which_key_task = None;
                    cx.notify();
                    return;
                }
                if this.spotter_open {
                    this.close_spotter(cx);
                    return;
                }
                if this.tab_rename_ix.is_some() {
                    this.cancel_tab_rename(cx);
                    return;
                }
                if this.active_mid(cx).read(cx).renaming_path.is_some() {
                    this.active_mid(cx).update(cx, |m, cx| m.cancel_inline_rename(cx));
                    return;
                }
                if this.help_open {
                    this.help_open = false;
                    cx.notify();
                    return;
                }
                if this.quick_look_open {
                    this.quick_look_open = false;
                    cx.notify();
                    return;
                }
                if this.confirm_prompt.is_some() {
                    this.confirm_prompt = None;
                    this.set_status(SharedString::from("已取消确认"), cx);
                    return;
                }
                if this.pick_prompt.is_some() {
                    this.pick_prompt = None;
                    cx.notify();
                    return;
                }
                if this.bulk_create_open {
                    this.bulk_create_open = false;
                    this.bulk_create_draft.clear();
                    this.set_status("已取消批量新建", cx);
                    return;
                }
                if this.active_mid(cx).read(cx).find_focused
                    || !this.active_mid(cx).read(cx).find_query.is_empty()
                {
                    this.active_mid(cx).update(cx, |m, cx| m.clear_find(cx));
                    this.set_status("已清除查找", cx);
                    return;
                }
                if this.active_mid(cx).read(cx).filter_focused
                    || !this.active_mid(cx).read(cx).filter.is_empty()
                {
                    this.active_mid(cx).update(cx, |m, cx| m.clear_filter(cx));
                    this.set_status("已清除过滤", cx);
                    return;
                }
                if this.active_mid(cx).read(cx).visual_mode {
                    this.active_mid(cx).update(cx, |m, cx| m.clear_visual_mode(cx));
                    this.set_status("已退出可视模式", cx);
                    return;
                }
                if this.palette_open
                    || this.keymap_open
                    || this.settings_open
                    || this.settings_float.open
                    || this.remote_open
                    || this.bulk_rename_open
                    || this.tasks_open
                {
                    this.close_overlays(cx);
                    this.tasks_open = false;
                    return;
                }
                if this.chooser.enabled() {
                    cx.quit();
                    return;
                }
                this.active_mid(cx).update(cx, |m, cx| {
                    m.selected = None;
                    m.selected_set.clear();
                    m.range_anchor = None;
                    m.visual_mode = false;
                    m.visual_anchor = None;
                    cx.notify();
                });
            }))
            .on_action(cx.listener(|this, _: &NavBack, _, cx| {
                if this.spotter_open || this.palette_open || this.which_key_open {
                    return;
                }
                // Rename Inputs own Backspace; do not navigate or rewrite drafts.
                if this.tab_rename_ix.is_some() {
                    return;
                }
                if this.active_mid(cx).read(cx).renaming_path.is_some() {
                    return;
                }
                if this.active_mid(cx).read(cx).filter_focused {
                    this.active_mid(cx).update(cx, |m, cx| m.append_filter_char("\x08", cx));
                    return;
                }
                this.note_which_key_key(cx);
                this.active_mid(cx).update(cx, |m, cx| m.go_back(cx));
                this.schedule_session_save(cx);
            }))
            .on_action(cx.listener(|this, _: &NavForward, _, cx| {
                if this.spotter_open || this.palette_open {
                    return;
                }
                this.note_which_key_key(cx);
                this.active_mid(cx).update(cx, |m, cx| m.go_forward(cx));
                this.schedule_session_save(cx);
            }))
            .on_action(cx.listener(|this, _: &ToggleSpotter, window, cx| {
                if this.spotter_open {
                    this.close_spotter(cx);
                } else if !this.active_mid(cx).read(cx).renaming_path.is_some()
                    && this.tab_rename_ix.is_none()
                {
                    this.open_spotter(window, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &LeaderWhichKey, window, cx| {
                this.toggle_which_key(window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredYank, window, cx| {
                if this.try_tab_rename_type("y", cx) { return; }
                if this.try_filter_type("y", cx) { return; }
                if this.try_rename_type("y", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Yank, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredYankCut, window, cx| {
                if this.try_tab_rename_type("x", cx) { return; }
                if this.try_filter_type("x", cx) { return; }
                if this.try_rename_type("x", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::YankCut, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredPaste, window, cx| {
                if this.try_tab_rename_type("p", cx) { return; }
                if this.try_filter_type("p", cx) { return; }
                if this.try_rename_type("p", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Paste, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredRemove, window, cx| {
                if this.try_tab_rename_type("d", cx) { return; }
                if this.try_filter_type("d", cx) { return; }
                if this.try_rename_type("d", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Remove, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredRename, window, cx| {
                if this.try_tab_rename_type("r", cx) { return; }
                if this.try_filter_type("r", cx) { return; }
                if this.try_rename_type("r", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Rename, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredOpen, window, cx| {
                if this.try_tab_rename_type("o", cx) { return; }
                if this.try_filter_type("o", cx) { return; }
                if this.try_rename_type("o", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Open, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredCloseTab, window, cx| {
                if this.try_tab_rename_type("q", cx) { return; }
                if this.try_filter_type("q", cx) { return; }
                if this.try_rename_type("q", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::CloseTab, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredRefresh, window, cx| {
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Refresh, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredNewTab, window, cx| {
                if this.try_tab_rename_type("t", cx) { return; }
                if this.try_filter_type("t", cx) { return; }
                if this.try_rename_type("t", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::NewTab, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredToggleHidden, window, cx| {
                if this.try_tab_rename_type(".", cx) { return; }
                if this.try_filter_type(".", cx) { return; }
                if this.try_rename_type(".", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::ToggleHidden, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredSelectAll, window, cx| {
                if this.try_tab_rename_type("a", cx) { return; }
                if this.try_filter_type("a", cx) { return; }
                if this.try_rename_type("a", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::SelectAll, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredFind, window, cx| {
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Find, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredSearch, window, cx| {
                if this.try_tab_rename_type("f", cx) { return; }
                if this.try_filter_type("f", cx) { return; }
                if this.try_rename_type("f", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Search, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredCd, window, cx| {
                if this.try_tab_rename_type("g", cx) { return; }
                if this.try_filter_type("g", cx) { return; }
                if this.try_rename_type("g", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Cd, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredSort, window, cx| {
                if this.try_tab_rename_type("s", cx) { return; }
                if this.try_filter_type("s", cx) { return; }
                if this.try_rename_type("s", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::Sort, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredToggleVisual, window, cx| {
                if this.try_tab_rename_type("v", cx) { return; }
                if this.try_filter_type("v", cx) { return; }
                if this.try_rename_type("v", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::ToggleVisual, window, cx);
            }))
            .on_action(cx.listener(|this, _: &WiredToggleSelect, window, cx| {
                if this.try_tab_rename_type(" ", cx) { return; }
                if this.try_filter_type(" ", cx) { return; }
                if this.try_rename_type(" ", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.note_which_key_key(cx);
                this.dispatch_wired(yazi_keymap::WiredCommand::ToggleSelect, window, cx);
            }))
            .on_action(cx.listener(|this, _: &ToggleTasksOverlay, _, cx| {
                this.tasks_open = !this.tasks_open;
                cx.notify();
            }))
            .on_action(cx.listener(|this, _: &ReloadYaziConfig, _, cx| {
                this.reload_yazi_config(cx);
            }))
            .on_action(cx.listener(|this, _: &PreviewPagePrev, _, cx| {
                this.preview_page_step(false, cx);
            }))
            .on_action(cx.listener(|this, _: &PreviewPageNext, _, cx| {
                this.preview_page_step(true, cx);
            }))
            .on_action(cx.listener(|this, _: &FocusPaneFilter, window, cx| {
                this.dispatch_wired(yazi_keymap::WiredCommand::FocusFilter, window, cx);
            }))
            .on_action(cx.listener(|this, _: &CopyFullPath, _, cx| this.copy_path_kind(0, cx)))
            .on_action(cx.listener(|this, _: &CopyParentPath, _, cx| this.copy_path_kind(1, cx)))
            .on_action(cx.listener(|this, _: &CopyFileName, _, cx| this.copy_path_kind(2, cx)))
            .on_action(cx.listener(|this, _: &CopyFileUrl, _, cx| this.copy_path_kind(3, cx)))
            .on_action(cx.listener(|this, _: &TabSwapPrev, _, cx| {
                if this.block_wired_letter(cx) { return; }
                this.swap_tab(-1, cx);
            }))
            .on_action(cx.listener(|this, _: &TabSwapNext, _, cx| {
                if this.block_wired_letter(cx) { return; }
                this.swap_tab(1, cx);
            }))
            .on_action(cx.listener(|this, _: &FindNextMatch, window, cx| {
                if this.try_filter_type("n", cx) { return; }
                if this.try_rename_type("n", cx) { return; }
                if this.try_tab_rename_type("n", cx) { return; }
                let _ = window;
                this.find_next_prev(true, cx);
            }))
            .on_action(cx.listener(|this, _: &FindPrevMatch, window, cx| {
                if this.try_filter_type("N", cx) { return; }
                if this.try_rename_type("N", cx) { return; }
                if this.try_tab_rename_type("N", cx) { return; }
                let _ = window;
                this.find_next_prev(false, cx);
            }))
            .on_action(cx.listener(|this, _: &FindNextMatchF3, _, cx| {
                this.find_next_prev(true, cx);
            }))
            .on_action(cx.listener(|this, _: &FindPrevMatchF3, _, cx| {
                this.find_next_prev(false, cx);
            }))
            .on_action(cx.listener(|this, _: &FocusFindNeedle, window, cx| {
                if this.try_filter_type("?", cx) { return; }
                if this.try_rename_type("?", cx) { return; }
                let _ = window;
                this.focus_find_needle(cx);
            }))
            .on_action(cx.listener(|this, _: &BulkCreatePrompt, window, cx| {
                if this.try_filter_type("A", cx) { return; }
                if this.try_rename_type("A", cx) { return; }
                if this.block_wired_letter(cx) && !this.bulk_create_open { return; }
                let _ = window;
                this.open_bulk_create(false, cx);
            }))
            .on_action(cx.listener(|this, _: &ExtractArchive, _, cx| {
                this.extract_selected_archives(cx);
            }))
            .on_action(cx.listener(|this, _: &EmptyRecycleBin, _, cx| {
                this.request_empty_recycle_bin(cx);
            }))
            .on_action(cx.listener(|this, _: &RelSymlinkSelection, window, cx| {
                if this.try_filter_type("_", cx) { return; }
                if this.try_rename_type("_", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                let _ = window;
                this.link_selection_ex(true, true, cx);
            }))
            .on_action(cx.listener(|this, _: &ToggleHelpOverlay, _, cx| {
                this.toggle_help_overlay(cx);
            }))
            .on_action(cx.listener(|this, _: &ShiftArrowPrevFile, _, cx| {
                this.move_selection_range(-1, cx);
            }))
            .on_action(cx.listener(|this, _: &ShiftArrowNextFile, _, cx| {
                this.move_selection_range(1, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab1, _, cx| {
                if this.try_filter_type("1", cx) { return; }
                if this.try_rename_type("1", cx) { return; }
                this.switch_tab_number(1, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab2, _, cx| {
                if this.try_filter_type("2", cx) { return; }
                if this.try_rename_type("2", cx) { return; }
                this.switch_tab_number(2, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab3, _, cx| {
                if this.try_filter_type("3", cx) { return; }
                if this.try_rename_type("3", cx) { return; }
                this.switch_tab_number(3, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab4, _, cx| {
                if this.try_filter_type("4", cx) { return; }
                if this.try_rename_type("4", cx) { return; }
                this.switch_tab_number(4, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab5, _, cx| {
                if this.try_filter_type("5", cx) { return; }
                if this.try_rename_type("5", cx) { return; }
                this.switch_tab_number(5, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab6, _, cx| {
                if this.try_filter_type("6", cx) { return; }
                if this.try_rename_type("6", cx) { return; }
                this.switch_tab_number(6, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab7, _, cx| {
                if this.try_filter_type("7", cx) { return; }
                if this.try_rename_type("7", cx) { return; }
                this.switch_tab_number(7, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab8, _, cx| {
                if this.try_filter_type("8", cx) { return; }
                if this.try_rename_type("8", cx) { return; }
                this.switch_tab_number(8, cx);
            }))
            .on_action(cx.listener(|this, _: &SwitchTab9, _, cx| {
                if this.try_filter_type("9", cx) { return; }
                if this.try_rename_type("9", cx) { return; }
                this.switch_tab_number(9, cx);
            }))
            .on_action(cx.listener(|this, _: &ToggleQuickLook, _, cx| {
                this.toggle_quick_look(cx);
            }))
            .on_action(cx.listener(|this, _: &ZoxideJump, window, cx| {
                if this.try_filter_type("z", cx) { return; }
                if this.try_rename_type("z", cx) { return; }
                if this.block_wired_letter(cx) { return; }
                this.open_zoxide_jump(window, cx);
            }))
            .on_action(cx.listener(|this, _: &ConfirmDangerYes, _, cx| {
                this.resolve_confirm(true, cx);
            }))
            .on_action(cx.listener(|this, _: &ConfirmDangerNo, _, cx| {
                this.resolve_confirm(false, cx);
            }))
                        .child({
                let shell = self.center_shell.read(cx);
                let active = shell.active_tab;
                let tabs = shell.workspace_tabs.clone();
                let pinned = shell.pinned_tabs.clone();
                                let tab_colors_for_render = shell.tab_colors.clone();
                TitleBar::new()
                    .h(CHROME_TITLE_HEIGHT)
                    // Tabs flush-left where old logo sat; kit default pad is 12.
                    .pl(px(2.))
                    .bg(title_bg)
                    .child(
                        div()
                            .id("chrome-titlebar")
                            .h_full()
                            .w_full()
                            .flex()
                            .items_center()
                            .min_w_0()
                            // Left cluster: workspace tabs only (product-name removed); flush-left.
                            .child(
                                div()
                                    .id("title-left-cluster")
                                    .flex()
                                    .items_center()
                                    .flex_shrink_0()
                                    .gap(px(0.))
                                    .child({
                                let ws_style = self.app_settings.workspace_tab_style;
                                let kit_variant = match ws_style {
                                    app_settings::WorkspaceTabStyle::Tab => TabVariant::Tab,
                                    app_settings::WorkspaceTabStyle::Outline => TabVariant::Outline,
                                    app_settings::WorkspaceTabStyle::Pill => TabVariant::Pill,
                                    app_settings::WorkspaceTabStyle::Segmented => TabVariant::Segmented,
                                    app_settings::WorkspaceTabStyle::Underline => TabVariant::Underline,
                                };
                                // Real kit TabBar (workspace_tab_style; default Segmented).
                                // Segmented: tab_bar_segmented track + tokens.background raised
                                // indicator (+ shadow) + foreground text — not black/white Pill.
                                let ctx_tab_ix = std::rc::Rc::new(std::cell::Cell::new(active));
                                let mut tab_bar = TabBar::new("ws-workspace-tabs")
                                    .with_variant(kit_variant)
                                    // ChromeSurfaces.toolbar overrides kit Theme
                                    // tab_bar_segmented so workspace tabs track Kami.
                                    .bg(tab_bar_bg(cx))
                                    .selected_index(active)
                                    .on_click(cx.listener(|this, ix: &usize, _, cx| {
                                        let ix = *ix;
                                        if this.tab_rename_ix.is_some() {
                                            this.apply_tab_rename(cx);
                                        }
                                        this.center_shell.update(cx, |shell, cx| {
                                            shell.set_active_tab(ix, cx);
                                        });
                                        cx.notify();
                                    }));
                                let tab_ren_ix = self.tab_rename_ix;
                                let tab_ren_draft = self.tab_rename_draft.clone();
                                let tab_ren_sel = self.tab_rename_selected;
                                let tab_sel_bg = pane_selected_bg(cx);
                                for (ix, (id, title)) in tabs.into_iter().enumerate() {
                                    let is_sel = ix == active;
                                    let is_pinned = pinned.contains(&id);
                                    let renaming_this = tab_ren_ix == Some(ix);
                                    // Inline rename: draft text with only selection highlight on characters.
                                    let label_ss: SharedString = if renaming_this {
                                        if tab_ren_draft.is_empty() {
                                            SharedString::from(" ")
                                        } else {
                                            SharedString::from(tab_ren_draft.clone())
                                        }
                                    } else {
                                        title.clone()
                                    };
                                    // Pinned: Tabler pin SVG prefix (same color as label) + plain title.
                                    let mut tab = if renaming_this {
                                        // In-place: Input replaces label; width from live text (CJK-aware).
                                        let draft_w = {
                                            let s = if tab_ren_draft.is_empty() {
                                                " "
                                            } else {
                                                tab_ren_draft.as_str()
                                            };
                                            let mut w = 12.0_f32;
                                            for ch in s.chars() {
                                                w += if ch.is_ascii() { 8.5 } else { 14.0 };
                                            }
                                            px(w.clamp(56., 360.))
                                        };
                                        Tab::new()
                                            .min_w(draft_w)
                                            .prefix(
                                                div()
                                                    .w(draft_w)
                                                    .min_w(draft_w)
                                                    .overflow_hidden()
                                                    .on_mouse_down(MouseButton::Left, |_, _, cx| {
                                                        cx.stop_propagation()
                                                    })
                                                    .child(
                                                        Input::new(&self.tab_rename_input)
                                                            .appearance(false)
                                                            .w(draft_w)
                                                            .min_w(draft_w),
                                                    ),
                                            )
                                            .label("")
                                    } else if is_pinned {
                                        // Left margin == icon↔text gap (same pin_gap); label lives in prefix
                                        // so Tab's default prefix/label gap cannot widen the spacing.
                                        let pin_gap = px(6.);
                                        let pin_fg = cx.theme().foreground;
                                        Tab::new()
                                            .min_w(px(100.))
                                            .prefix(
                                                div()
                                                    .pl(pin_gap)
                                                    .pr(pin_gap)
                                                    .flex()
                                                    .items_center()
                                                    .gap(pin_gap)
                                                    .child(
                                                        Icon::default()
                                                            .data(PINNED_SVG)
                                                            .w(px(14.))
                                                            .h(px(14.))
                                                            .text_color(pin_fg),
                                                    )
                                                    .child(label_ss.clone()),
                                            )
                                            .label("")
                                    } else {
                                        Tab::new().min_w(px(100.)).label(label_ss)
                                    };
                                    // Selected unpinned: close X. muted_foreground = dark X on
                                    // Segmented's light raised segment (kit demo parity).
                                    // Selected pinned / renaming: still no close X.
                                    if is_sel && !is_pinned && !renaming_this {
                                        tab = tab.suffix(
                                            div()
                                                .pr(px(5.))
                                                .flex()
                                                .items_center()
                                                .child(
                                                    Button::new(format!("ws-tab-close-{id}"))
                                                        .ghost()
                                                        .xsmall()
                                                        .text_color(cx.theme().muted_foreground)
                                                        .icon(IconName::Close)
                                                        .on_click(cx.listener(move |this, _, _, cx| {
                                                            this.center_shell.update(cx, |shell, cx| {
                                                                shell.close_workspace_tab(ix, cx);
                                                            });
                                                            cx.notify();
                                                        })),
                                                ),
                                        );
                                    }
                                    let ctx_tab_ix2 = ctx_tab_ix.clone();
                                    // 「调色」 left accent strip (~3px) via Tab::tint.
                                    if let Some(hex) = tab_colors_for_render.get(&id) {
                                        if let Some(u) = app_settings::parse_hex_u32(hex) {
                                            tab = tab.tint(rgb(u));
                                        }
                                    }
                                    tab = tab
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(move |this, ev: &MouseDownEvent, window, cx| {
                                                if this.tab_rename_ix.is_some() && this.tab_rename_ix != Some(ix) {
                                                    this.apply_tab_rename(cx);
                                                }
                                                if ev.click_count >= 2 {
                                                    this.begin_tab_rename(ix, window, cx);
                                                }
                                            }),
                                        )
                                        .on_mouse_down(MouseButton::Right, move |_, _, _| {
                                            ctx_tab_ix2.set(ix);
                                        });
                                    tab_bar = tab_bar.child(tab);
                                }
                                let mid_entity = cx.entity();
                                let pinned_for_menu = pinned.clone();
                                let _tab_colors_for_menu = self.center_shell.read(cx).tab_colors.clone();
                                let tabs_for_menu = self.center_shell.read(cx).workspace_tabs.clone();
                                div()
                                    .flex()
                                    .items_center()
                                    .min_w_0()
                                    // Equal optical inset: title 40, tab chrome 32 -> 4px top/bottom.
                                    .py(px(4.))
                                    // TitleBar drag would eat tab clicks — stop bubble to chrome.
                                    .on_mouse_down(MouseButton::Left, |_, _, cx| {
                                        cx.stop_propagation();
                                    })
                                    .child(
                                        div()
                                            .id("ws-workspace-tabs-row")
                                            .flex()
                                            .items_center()
                                            .min_w_0()
                                            .child(tab_bar)
                                            .context_menu({
                                                let ctx_tab_ix = ctx_tab_ix.clone();
                                                move |menu, window, cx| {
                                                    let ix = ctx_tab_ix.get();
                                                    let is_pinned = tabs_for_menu
                                                        .get(ix)
                                                        .map(|(id, _)| pinned_for_menu.contains(id))
                                                        .unwrap_or(false);
                                                    let pinned_label = if is_pinned {
                                                        "取消固定"
                                                    } else {
                                                        "固定"
                                                    };
                                                    let entity = mid_entity.clone();
                                                    let entity2 = mid_entity.clone();
                                                    let entity3 = mid_entity.clone();
                                                    // Pinned: 重命名/关闭 disabled (grey, no on_click); 取消固定 stays enabled.
                                                    let entity_paint = mid_entity.clone();
                                                    let entity_clear = mid_entity.clone();
                                                    let mut menu = if is_pinned {
                                                        menu.item(PopupMenuItem::new("重命名").disabled(true))
                                                            .item(PopupMenuItem::new("关闭").disabled(true))
                                                            .item(PopupMenuItem::new(pinned_label).on_click({
                                                                window.listener_for(&entity3, move |this, _, _, cx| {
                                                                    this.center_shell.update(cx, |shell, cx| {
                                                                        shell.toggle_pin_tab(ix, cx);
                                                                    });
                                                                    cx.notify();
                                                                })
                                                            }))
                                                    } else {
                                                        menu.item(PopupMenuItem::new("重命名").on_click({
                                                            window.listener_for(&entity, move |this, _, window, cx| {
                                                                this.begin_tab_rename(ix, window, cx);
                                                            })
                                                        }))
                                                        .item(PopupMenuItem::new("关闭").on_click({
                                                            window.listener_for(&entity2, move |this, _, _, cx| {
                                                                this.center_shell.update(cx, |shell, cx| {
                                                                    shell.close_workspace_tab(ix, cx);
                                                                });
                                                                cx.notify();
                                                            })
                                                        }))
                                                        .item(PopupMenuItem::new(pinned_label).on_click({
                                                            window.listener_for(&entity3, move |this, _, _, cx| {
                                                                this.center_shell.update(cx, |shell, cx| {
                                                                    shell.toggle_pin_tab(ix, cx);
                                                                });
                                                                cx.notify();
                                                            })
                                                        }))
                                                    };
                                                                                                        menu = menu.submenu("调色", window, cx, move |menu, window, cx| {
                                                        let submenu_entity = cx.entity().clone();
                                                        // Hue columns: horizontal family order, vertical dark→light.
                                                        let mut menu = menu.min_w(px(220.)).max_w(px(520.));
                                                        let entity_grid = entity_paint.clone();
                                                        let submenu_grid = submenu_entity.clone();
                                                        menu = menu.item(PopupMenuItem::element(move |_, _| {
                                                            let mut cols = div().flex().items_start().gap(px(6.));
                                                            for (col_ix, column) in tab_color_palette::TAB_COLOR_COLUMNS.iter().enumerate() {
                                                                let mut col = div().flex().flex_col().items_center().gap(px(4.));
                                                                for (row_ix, hex) in column.colors.iter().enumerate() {
                                                                    let hex_owned = (*hex).to_string();
                                                                    let ent = entity_grid.clone();
                                                                    let sub = submenu_grid.clone();
                                                                    let u = app_settings::parse_hex_u32(hex).unwrap_or(0x82aaff);
                                                                    col = col.child(
                                                                        div()
                                                                            .id(("tab-color", col_ix * 64 + row_ix))
                                                                            .size(px(14.))
                                                                            .rounded(px(3.))
                                                                            .border_1()
                                                                            .border_color(gpui::rgba(0x00000044))
                                                                            .bg(rgb(u))
                                                                            .cursor_pointer()
                                                                            .hover(|d| d.opacity(0.85))
                                                                            .on_click(move |_, window, cx| {
                                                                                let hex_set = hex_owned.clone();
                                                                                ent.update(cx, |this, cx| {
                                                                                    this.center_shell.update(cx, |shell, cx| {
                                                                                        shell.set_tab_color(ix, Some(hex_set), cx);
                                                                                    });
                                                                                    cx.notify();
                                                                                });
                                                                                sub.update(cx, |menu, cx| {
                                                                                    menu.dismiss_all(window, cx);
                                                                                });
                                                                            }),
                                                                    );
                                                                }
                                                                cols = cols.child(col);
                                                            }
                                                            div().flex().w_full().px_1().py_1().child(cols)
                                                        }));
                                                        menu = menu.separator();
                                                        let ent = entity_clear.clone();
                                                        menu = menu.item(
                                                            PopupMenuItem::new("清除颜色").on_click({
                                                                window.listener_for(&ent, move |this, _, _, cx| {
                                                                    this.center_shell.update(cx, |shell, cx| {
                                                                        shell.set_tab_color(ix, None, cx);
                                                                    });
                                                                    cx.notify();
                                                                })
                                                            }),
                                                        );
                                                        menu
                                                    });
                                                    menu
                                                }
                                            }),
                                    )
                                    .child(
                                        div()
                                            .pl(px(10.))
                                            .flex()
                                            .items_center()
                                            .flex_shrink_0()
                                            .child(
                                                // TitleBar drag eats Button clicks — same pattern as settings.
                                                div()
                                                    .id("tab-add")
                                                    .size(px(28.))
                                                    .flex()
                                                    .items_center()
                                                    .justify_center()
                                                    .rounded(px(4.))
                                                    .cursor_default()
                                                    .hover(|s| s.bg(chrome_hover_bg(cx)))
                                                    .active(|s| s.bg(chrome_active_bg(cx)))
                                                    .tooltip(|window, cx| {
                                                        Tooltip::new("添加页签").build(window, cx)
                                                    })
                                                    .child(
                                                        Icon::new(IconName::Plus).text_color(icon_fg),
                                                    )
                                                    .on_mouse_down(
                                                        MouseButton::Left,
                                                        cx.listener(|this, _, _, cx| {
                                                            cx.stop_propagation();
                                                            this.center_shell.update(cx, |shell, cx| {
                                                                shell.add_workspace_tab(cx);
                                                            });
                                                            this.schedule_session_save(cx);
                                                            cx.notify();
                                                        }),
                                                    ),
                                            ),
                                    )
                            })
                            ) // end title-left-cluster
                            .child(
                                // Dedicated drag strip (TitleBar no longer marks the whole bar Drag,
                                // so owl/theme/settings can receive hover).
                                div()
                                    .id("title-drag-spacer")
                                    .flex_1()
                                    .h_full()
                                    .window_control_area(gpui::WindowControlArea::Drag)
                                    .on_mouse_down(
                                        MouseButton::Left,
                                        cx.listener(|this, _, _, cx| {
                                            if this.tab_rename_ix.is_some() {
                                                this.apply_tab_rename(cx);
                                            }
                                        }),
                                    ),
                            )
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_1()
                                    .flex_shrink_0()
                                    .pr_1()
                                    // Glyph-only titlebar actions: no Button ghost gray hover.
                                    // on_mouse_down + stop_propagation so TitleBar drag does not eat the click.
                                    .child(
                                        div()
                                            .id("owl-logo")
                                            .size(px(28.))
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(chrome_hover_bg(cx)))
                                            .active(|s| s.bg(chrome_active_bg(cx)))
                                            .tooltip(|window, cx| {
                                                Tooltip::new("OwlCommander").build(window, cx)
                                            })
                                            .child(titlebar_owl_logo(icon_fg))
                                            .on_mouse_down(MouseButton::Left, cx.listener(|this, _, _, cx| {
                                                if this.tab_rename_ix.is_some() {
                                                    this.apply_tab_rename(cx);
                                                }
                                                cx.stop_propagation();
                                            })),
                                    )
                                    .child(
                                        div()
                                            .id("theme-btn")
                                            .size(px(28.))
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(chrome_hover_bg(cx)))
                                                    .active(|s| s.bg(chrome_active_bg(cx)))
                                            .tooltip(|window, cx| {
                                                Tooltip::new("主题").build(window, cx)
                                            })
                                            .child(
                                                Icon::new(IconName::Sun).text_color(icon_fg),
                                            )
                                            .on_mouse_down(
                                                MouseButton::Left,
                                                cx.listener(|this, _, window, cx| {
                                                    if this.tab_rename_ix.is_some() {
                                                        this.apply_tab_rename(cx);
                                                    }
                                                    cx.stop_propagation();
                                                    this.toggle_native_theme(window, cx);
                                                }),
                                            ),
                                    )
                                    .child(
                                        div()
                                            .id("settings")
                                            .size(px(28.))
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(chrome_hover_bg(cx)))
                                                    .active(|s| s.bg(chrome_active_bg(cx)))
                                            .tooltip(|window, cx| {
                                                Tooltip::new("设置").build(window, cx)
                                            })
                                            .child(
                                                Icon::new(IconName::Settings2).text_color(icon_fg),
                                            )
                                            .on_mouse_down(
                                                MouseButton::Left,
                                                cx.listener(|this, _, window, cx| {
                                                    if this.tab_rename_ix.is_some() {
                                                        this.apply_tab_rename(cx);
                                                    }
                                                    cx.stop_propagation();
                                                    this.open_settings_float(window, cx);
                                                }),
                                            ),
                                    ),
                            ),
                    )
            })
            .child({
                div()
                    .id("chrome-toolbar-row")
                    .h(CHROME_TOOLBAR_HEIGHT)
                    .w_full()
                    .flex()
                    .items_center()
                    .gap_1()
                    .px_2()
                    .border_b_1()
                    .border_color(chrome_border)
                    // Unified with tab track (tab_bar_bg) per Villa — toolbar matches top tab grey.
                    .bg(toolbar_bg)
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|this, _, _, cx| {
                            if this.tab_rename_ix.is_some() {
                                this.apply_tab_rename(cx);
                            }
                        }),
                    )
                    .child(
                        Self::tool_btn("back", IconName::ArrowLeft, "后退", cx).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.active_mid(cx).update(cx, |panel, cx| panel.go_back(cx));
                            }),
                        ),
                    )
                    .child(
                        Self::tool_btn("forward", IconName::ArrowRight, "前进", cx).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.active_mid(cx).update(cx, |panel, cx| panel.go_forward(cx));
                            }),
                        ),
                    )
                    .child(
                        Self::tool_btn("up", IconName::ArrowUp, "上级", cx).on_click(cx.listener(
                            |this, _, _, cx| {
                                this.active_mid(cx).update(cx, |panel, cx| panel.go_up(cx));
                            },
                        )),
                    )
                    .child(
                        Self::tool_btn("refresh", IconName::RotateCw, "刷新", cx).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.active_mid(cx).update(cx, |panel, cx| panel.refresh(cx));
                            }),
                        ),
                    )
                    .child(Separator::vertical().h(px(20.)))
                    .child(
                        Self::tool_btn("undo", IconName::Undo, "撤销 Ctrl+Z", cx).on_click(
                            cx.listener(|this, _, _, cx| this.undo_edit(cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("redo", IconName::Redo, "重做 Ctrl+Y", cx).on_click(
                            cx.listener(|this, _, _, cx| this.redo_edit(cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("copy", IconName::Copy, "复制", cx).on_click(cx.listener(
                            |this, _, _, cx| this.copy_selection(false, cx),
                        )),
                    )
                    .child(
                        Self::tool_btn("cut", IconName::Replace, "剪切", cx).on_click(cx.listener(
                            |this, _, _, cx| this.copy_selection(true, cx),
                        )),
                    )
                    .child(
                        Self::tool_btn("paste", IconName::Inbox, "粘贴", cx).on_click(cx.listener(
                            |this, _, _, cx| this.paste_clipboard(cx),
                        )),
                    )
                    .child(
                        Self::tool_btn("delete", IconName::Delete, "删除到回收站", cx).on_click(cx.listener(
                            |this, _, _, cx| this.delete_selection(cx),
                        )),
                    )
                    .child(
                        Self::tool_btn("rename", IconName::FileText, "重命名", cx).on_click(
                            cx.listener(|this, _, window, cx| {
                                this.rename_selection(window, cx);
                            }),
                        ),
                    )
                    .child(
                        Self::tool_btn("open", IconName::ExternalLink, "打开", cx).on_click(
                            cx.listener(|this, _, _, cx| this.open_selection(cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("select-all", IconName::Check, "全选", cx).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.active_mid(cx).update(cx, |mid, cx| {
                                    mid.select_all_visible(cx);
                                });
                                this.set_status("已全选当前列表", cx);
                            }),
                        ),
                    )
                    .child(
                        Self::tool_btn("new-file", IconName::FileText, "新建文件", cx).on_click(
                            cx.listener(|this, _, window, cx| {
                                this.create_in_active(false, window, cx);
                            }),
                        ),
                    )
                    .child(
                        Self::tool_btn("new-folder", IconName::Folder, "新建文件夹", cx).on_click(
                            cx.listener(|this, _, window, cx| {
                                this.create_in_active(true, window, cx);
                            }),
                        ),
                    )
                    .child(Separator::vertical().h(px(20.)))
                    .child(
                        Self::tool_btn("symlink", IconName::Network, "符号链接", cx).on_click(cx.listener(
                            |this, _, _, cx| this.link_selection(true, cx),
                        )),
                    )
                    .child(
                        Self::tool_btn("hardlink", IconName::Replace, "硬链接", cx).on_click(cx.listener(
                            |this, _, _, cx| this.link_selection(false, cx),
                        )),
                    )
                    .child(
                        Self::tool_btn("recycle", IconName::Folder, "回收站", cx).on_click(
                            cx.listener(|this, _, _, cx| this.open_recycle_bin(cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("empty-recycle", IconName::Delete, "清空回收站", cx).on_click(
                            cx.listener(|this, _, _, cx| this.request_empty_recycle_bin(cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("copy-path", IconName::FileText, "复制完整路径", cx).on_click(
                            cx.listener(|this, _, _, cx| this.copy_path_kind(0, cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("rel-symlink", IconName::Network, "相对符号链接", cx).on_click(
                            cx.listener(|this, _, _, cx| this.link_selection_ex(true, true, cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("bulk-create", IconName::FileText, "批量新建", cx).on_click(
                            cx.listener(|this, _, _, cx| this.open_bulk_create(false, cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("extract", IconName::Inbox, "解压 zip", cx).on_click(
                            cx.listener(|this, _, _, cx| this.extract_selected_archives(cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("quick-look", IconName::Eye, "快速预览 Ctrl+Shift+P", cx).on_click(
                            cx.listener(|this, _, _, cx| this.toggle_quick_look(cx)),
                        ),
                    )
                    .child(
                        Self::tool_btn("help", IconName::Settings2, "快捷键帮助 F1", cx).on_click(
                            cx.listener(|this, _, _, cx| this.toggle_help_overlay(cx)),
                        ),
                    )
                    .child(Separator::vertical().h(px(20.)))
                    .child({
                        let entity = cx.entity().clone();
                        Self::tool_btn("layout", IconName::LayoutDashboard, "布局切换", cx)
                            .dropdown_menu(move |menu, window, _cx| {
                                let mut menu = menu;
                                let add_verbs = [
                                    (PaneSplitSide::Left, "layout-add-left", "左侧添加窗格"),
                                    (PaneSplitSide::Right, "layout-add-right", "右侧添加窗格"),
                                    (PaneSplitSide::Up, "layout-add-up", "上方添加窗格"),
                                    (PaneSplitSide::Down, "layout-add-down", "下方添加窗格"),
                                ];
                                for (side, verb_id, label) in add_verbs {
                                    let entity = entity.clone();
                                    menu = menu.item(
                                        PopupMenuItem::new(label)
                                            .icon(menu_icons::icon_for_verb(verb_id))
                                            .on_click(window.listener_for(&entity, move |_this, _, window, cx| {
                                                // Defer: PopupMenu still holding update while dismissing.
                                                let ws = cx.weak_entity();
                                                window.defer(cx, move |_, cx| {
                                                    if let Some(ws) = ws.upgrade() {
                                                        ws.update(cx, |this, cx| {
                                                            this.add_pane_relative(side, cx);
                                                        });
                                                    }
                                                });
                                            })),
                                    );
                                }
                                menu = menu
                                    .separator()
                                    .item(
                                        PopupMenuItem::new("关闭窗格").icon(menu_icons::icon_for_verb("layout-close")).on_click(
                                            window.listener_for(&entity, |_this, _, window, cx| {
                                                let ws = cx.weak_entity();
                                                window.defer(cx, move |_, cx| {
                                                    if let Some(ws) = ws.upgrade() {
                                                        ws.update(cx, |this, cx| this.close_active_pane(cx));
                                                    }
                                                });
                                            }),
                                        ),
                                    )
                                    .item(
                                        PopupMenuItem::new("均分窗格").icon(menu_icons::icon_for_verb("layout-equalize")).on_click(
                                            window.listener_for(&entity, |_this, _, window, cx| {
                                                let ws = cx.weak_entity();
                                                window.defer(cx, move |_, cx| {
                                                    if let Some(ws) = ws.upgrade() {
                                                        ws.update(cx, |this, cx| this.equalize_panes(cx));
                                                    }
                                                });
                                            }),
                                        ),
                                    )
                                    .separator()
                                    .item(
                                        PopupMenuItem::new("切换左侧栏").icon(menu_icons::icon_for_verb("layout-toggle-left")).on_click(
                                            window.listener_for(&entity, |_this, _, window, cx| {
                                                let ws = cx.weak_entity();
                                                window.defer(cx, move |window, cx| {
                                                    if let Some(ws) = ws.upgrade() {
                                                        ws.update(cx, |this, cx| {
                                                            this.dock_area.update(cx, |dock, cx| {
                                                                dock.toggle_dock(DockPlacement::Left, window, cx);
                                                            });
                                                            this.set_status("已切换左侧停靠栏", cx);
                                                        });
                                                    }
                                                });
                                            }),
                                        ),
                                    )
                                    .item(
                                        PopupMenuItem::new("切换右侧预览").icon(menu_icons::icon_for_verb("layout-toggle-right")).on_click(
                                            window.listener_for(&entity, |_this, _, window, cx| {
                                                let ws = cx.weak_entity();
                                                window.defer(cx, move |window, cx| {
                                                    if let Some(ws) = ws.upgrade() {
                                                        ws.update(cx, |this, cx| {
                                                            this.dock_area.update(cx, |dock, cx| {
                                                                dock.toggle_dock(DockPlacement::Right, window, cx);
                                                            });
                                                            this.set_status("已切换右侧预览栏", cx);
                                                        });
                                                    }
                                                });
                                            }),
                                        ),
                                    );
                                menu
                            })
                    })
                    .child(
                        div()
                            .id("settings-toolbar")
                            .size(px(28.))
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded(px(4.))
                            .cursor_default()
                            .hover(|s| s.bg(chrome_hover_bg(cx)))
                                                    .active(|s| s.bg(chrome_active_bg(cx)))
                            .tooltip(|window, cx| Tooltip::new("设置").build(window, cx))
                            .child(Icon::new(IconName::Settings2).text_color(icon_fg))
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(|this, _, window, cx| {
                                    cx.stop_propagation();
                                    this.open_settings_float(window, cx);
                                }),
                            ),
                    )
                    .child(
                        Self::tool_btn("remote", IconName::Globe, "远程 / SFTP", cx).on_click(
                            cx.listener(|this, _, window, cx| this.open_remote_overlay(window, cx)),
                        ),
                    )
                    .child(Self::tool_btn("scan", IconName::ChartPie, "扫描", cx))
                    .child(div().flex_1())
                                                            .child({
                        // Keep placeholder in sync with magnifier mode + active pane cwd.
                        self.sync_search_placeholder(window, cx);
                        let local_on = self.search_local_folder;
                        let icon_color = if local_on {
                            rgb(0xf5f5f5).into()
                        } else {
                            cx.theme().muted_foreground
                        };
                        let tip = if local_on {
                            "搜索当前文件夹（点击切换为所有磁盘）"
                        } else {
                            "搜索所有磁盘（点击切换为当前文件夹）"
                        };
                        // Results popover is rendered at workspace root (toolbar is only 38px
                        // tall and would clip an absolute dropdown).
                        // Fixed 260px wrap; 28px bar − 2×3px = 22px chip.
                        div()
                            .id("chrome-search-wrap")
                            .relative()
                            .w(px(260.))
                            .flex_shrink_0()
                            .child(
                                div()
                                    .id("chrome-search")
                                    .w_full()
                                    .h(px(28.))
                                    .border_1()
                                    .border_color(rgb(0xd0d0d0))
                                    .flex()
                                    .items_center()
                                    .p(px(3.))
                                    .overflow_hidden()
                                    .on_mouse_down(
                                        MouseButton::Left,
                                        cx.listener(|this, _, window, cx| {
                                            this.search_input
                                                .read(cx)
                                                .focus_handle(cx)
                                                .focus(window, cx);
                                        }),
                                    )
                                    .child(
                                        div()
                                            .id("chrome-search-magnifier")
                                            .size(px(22.))
                                            .flex_shrink_0()
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .when(local_on, |d| d.bg(rgb(0x454545)))
                                            .tooltip(move |window, cx| {
                                                Tooltip::new(tip).build(window, cx)
                                            })
                                            .child(
                                                Icon::new(IconName::Search).text_color(icon_color),
                                            )
                                            .on_mouse_down(
                                                MouseButton::Left,
                                                cx.listener(
                                                    |this, ev: &MouseDownEvent, window, cx| {
                                                        cx.stop_propagation();
                                                        if ev.button == MouseButton::Right {
                                                            this.content_search =
                                                                !this.content_search;
                                                            let mode = if this.content_search {
                                                                "内容搜索 (rg)"
                                                            } else {
                                                                "名称搜索 (fd/walker)"
                                                            };
                                                            this.set_status(
                                                                format!("已切换为{mode}"),
                                                                cx,
                                                            );
                                                            this.apply_search_filter(cx);
                                                            this.search_input
                                                                .read(cx)
                                                                .focus_handle(cx)
                                                                .focus(window, cx);
                                                            cx.notify();
                                                            return;
                                                        }
                                                        this.search_local_folder =
                                                            !this.search_local_folder;
                                                        this.recursive_search = true;
                                                        this.sync_search_placeholder(window, cx);
                                                        this.apply_search_filter(cx);
                                                        this.search_input
                                                            .read(cx)
                                                            .focus_handle(cx)
                                                            .focus(window, cx);
                                                        let msg = if this.search_local_folder {
                                                            format!(
                                                                "搜索范围：当前文件夹「{}」",
                                                                this.active_pane_folder_name(cx)
                                                            )
                                                        } else {
                                                            "搜索范围：所有磁盘".into()
                                                        };
                                                        this.set_status(msg, cx);
                                                        cx.notify();
                                                    },
                                                ),
                                            ),
                                    )
                                    .child(
                                        div()
                                            .flex_1()
                                            .min_w_0()
                                            .h_full()
                                            .flex()
                                            .items_center()
                                            .child(
                                                Input::new(&self.search_input)
                                                    .appearance(false)
                                                    .cleanable(true),
                                            ),
                                    ),
                            )

                    })


            })
            .when(self.chooser.enabled(), |el| {
                el.child(
                    div()
                        .id("chooser-banner")
                        .w_full()
                        .h(PATH_BAR_HEIGHT)
                        .flex_shrink_0()
                        .flex()
                        .items_center()
                        .justify_between()
                        .px_3()
                        .bg(rgb(0xfef3c7))
                        .border_b_1()
                        .border_color(rgb(0xf59e0b))
                        .child(
                            div()
                                .text_sm()
                                .text_color(rgb(0x92400e))
                                .child("「选择器模式」— 选中文件后按 Enter 确认写入，Esc 取消"),
                        )
                        .child(
                            Button::new("chooser-confirm-banner")
                                .label("确认选择")
                                .on_click(cx.listener(|this, _, _, cx| this.confirm_chooser(cx))),
                        ),
                )
            })
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .on_mouse_down(MouseButton::Left, cx.listener(|this, _, window, cx| {
                        this.blur_search_if_focused(window, cx);
                    }))
                    .child(self.dock_area.clone()),
            )
            .child({
                let task_n = self.bg_tasks.len();
                let tasks_open = self.tasks_open;
                let tasks = self.bg_tasks.clone();
                div()
                    .relative()
                    .w_full()
                    .child(
                        StatusBar::new()
                            .border_color(chrome_divider)
                            .bg(status_bg)
                            .left(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_1()
                                    .child(
                                        Button::new("toggle-left")
                                            .ghost()
                                            .xsmall()
                                            .icon(IconName::PanelLeft)
                                            .on_click(cx.listener(|this, _, window, cx| {
                                                this.dock_area.update(cx, |dock, cx| {
                                                    dock.toggle_dock(DockPlacement::Left, window, cx);
                                                });
                                            })),
                                    )
                                    .child(
                                        div()
                                            .flex()
                                            .flex_row()
                                            .flex_wrap()
                                            .gap_1()
                                            .items_center()
                                            .children({
                                                let mid_e = self.active_mid(cx);
                                                let drives = list_drives_labeled();
                                                drives
                                                    .into_iter()
                                                    .enumerate()
                                                    .map(|(i, (letter, display))| {
                                                        let mid = mid_e.clone();
                                                        let letter2 = letter.clone();
                                                        let letter_menu = letter.clone();
                                                        let space = disk_space_cached(letter.as_ref());
                                                        let (label, used_ratio) = if let Some((total, free)) = space {
                                                            let used = total.saturating_sub(free);
                                                            let ratio = if total == 0 {
                                                                0.0_f32
                                                            } else {
                                                                (used as f64 / total as f64).clamp(0.0, 1.0) as f32
                                                            };
                                                            (
                                                                format!(
                                                                    "{} {}",
                                                                    display,
                                                                    format_bytes_ratio(used, total),
                                                                ),
                                                                ratio,
                                                            )
                                                        } else {
                                                            (display.to_string(), 0.0_f32)
                                                        };
                                                        let used_w = relative(used_ratio);
                                                        let free_w = relative((1.0 - used_ratio).max(0.0));
                                                        div()
                                                            .id(format!("status-drive-{i}"))
                                                            .flex_shrink_0()
                                                            .flex()
                                                            .items_center()
                                                            .gap_1()
                                                            .px_1()
                                                            .rounded(px(4.))
                                                            .cursor_default()
                                                            .hover(|s| s.bg(crumb_hover_bg(cx)))
                                                            .child(file_row_icon(
                                                                &format!("{letter}\\"),
                                                                true,
                                                            ))
                                                            .child(
                                                                // Icon stays; text shifts up 2px; 2px used/free bar under text.
                                                                div()
                                                                    .flex()
                                                                    .flex_col()
                                                                    .justify_center()
                                                                    .min_w_0()
                                                                    .child(
                                                                        div()
                                                                            .mt(px(-4.))
                                                                            .text_xs()
                                                                            .font_family(mono.clone())
                                                                            .text_color(
                                                                                cx.theme().muted_foreground,
                                                                            )
                                                                            .whitespace_nowrap()
                                                                            .child(SharedString::from(label)),
                                                                    )
                                                                    .child(
                                                                        div()
                                                                            .mt(px(1.))
                                                                            .h(px(2.))
                                                                            .w_full()
                                                                            .flex()
                                                                            .overflow_hidden()
                                                                            .rounded(px(1.))
                                                                            .child(
                                                                                div()
                                                                                    .h_full()
                                                                                    .w(used_w)
                                                                                    .bg(rgb(0x111111)),
                                                                            )
                                                                            .child(
                                                                                div()
                                                                                    .h_full()
                                                                                    .w(free_w)
                                                                                    .bg(rgb(0xC8C8C8)),
                                                                            ),
                                                                    ),
                                                            )
                                                            .on_mouse_down(
                                                                MouseButton::Right,
                                                                move |_, _, cx| {
                                                                    cx.stop_propagation();
                                                                    let root = {
                                                                        let s = letter_menu.as_ref();
                                                                        let drive = s.trim_end_matches([
                                                                            '\\', '/',
                                                                        ]);
                                                                        std::path::PathBuf::from(format!(
                                                                            "{drive}\\"
                                                                        ))
                                                                    };
                                                                    let (sx, sy) =
                                                                        win_shell_menu::cursor_pos();
                                                                    let _ =
                                                                        win_shell_menu::show_shell_context_menu(
                                                                            &[root], sx, sy,
                                                                        );
                                                                },
                                                            )
                                                            .on_click(move |_, _, cx| {
                                                                mid.update(cx, |panel, cx| {
                                                                    panel.set_drive(letter2.clone(), cx);
                                                                });
                                                            })
                                                            .into_any_element()
                                                    })
                                                    .collect::<Vec<_>>()
                                            }),
                                    )
                            )
                            
                            .child(
                                div().flex_1(),
                            )
                            .right(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_1()
                                    .child(div()
                                    .flex_1()
                                    .text_xs()
                                    .font_family(mono.clone())
                                    .text_color(cx.theme().muted_foreground)
                                    .child({
                                        let mut s = String::new();
                                        if self.chooser.enabled() {
                                            s.push_str("「选择器模式」 ");
                                        }
                                        let mid = self.active_mid(cx).read(cx);
                                        if mid.visual_mode {
                                            s.push_str("「可视」 ");
                                        }
                                        let nsel = mid.selected_set.len();
                                        // Use pane-cached sizes — never list_dir_entries here.
                                        let folder_size = mid.folder_bytes;
                                        let sel_size = mid.sel_bytes;
                                        let folder_scanning = mid._folder_bytes_task.is_some()
                                            && mid.folder_bytes_path == mid.path.as_str()
                                            && folder_size == 0;
                                        let folder_size_s = if folder_scanning {
                                            "计算中".to_string()
                                        } else {
                                            format_bytes_compact(folder_size)
                                        };
                                        let _ = mid;
                                        // Pure size line for active pane — do not append status_msg.
                                        if nsel >= 1 {
                                            s.push_str(&format!(
                                                "已选 {nsel} · 大小合计{} · 文件夹大小{}",
                                                format_bytes_compact(sel_size),
                                                folder_size_s,
                                            ));
                                        } else {
                                            s.push_str(&format!(
                                                "文件夹大小{}",
                                                folder_size_s,
                                            ));
                                        }
                                        SharedString::from(s)
                                    }),)
                                    .child(
                                        Button::new("bg-tasks")
                                            .ghost()
                                            .xsmall()
                                            .child(Icon::default().data(STOPWATCH_SVG).w(px(14.)).h(px(14.)))
                                            .tooltip("后台任务")
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                if this.bg_tasks.is_empty() {
                                                    this.tasks_open = false;
                                                } else {
                                                    this.tasks_open = !this.tasks_open;
                                                }
                                                cx.notify();
                                            })),
                                    )
                                    .when(task_n > 0, |this| {
                                        this.child(
                                            div()
                                                .text_xs()
                                                .text_color(cx.theme().muted_foreground)
                                                .child(format!("{task_n}")),
                                        )
                                    })
                                    .child(
                                        Button::new("toggle-right")
                                            .ghost()
                                            .xsmall()
                                            .icon(IconName::PanelRight)
                                            .on_click(cx.listener(|this, _, window, cx| {
                                                this.dock_area.update(cx, |dock, cx| {
                                                    dock.toggle_dock(
                                                        DockPlacement::Right,
                                                        window,
                                                        cx,
                                                    );
                                                });
                                            })),
                                    )
                            ),
                    )
                    .when(tasks_open, |this| {
                        this.child(
                            div()
                                .id("bg-tasks-popover")
                                .absolute()
                                .right(px(8.))
                                .bottom(px(36.))
                                .w(px(400.))
                                .max_h(px(320.))
                                .overflow_y_scrollbar()
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_3()
                                .rounded(px(0.))
                                .border_1()
                                .border_color(cx.theme().border)
                                .bg(pane_surface_bg(cx))
                                .child(
                                    div()
                                        .w_full()
                                        .flex()
                                        .items_center()
                                        .justify_between()
                                        .child(div().text_sm().child(format!("任务 ({task_n})")))
                                        .child(
                                            div()
                                                .flex()
                                                .gap_1()
                                                .child(
                                                    Button::new("tasks-cancel-all")
                                                        .ghost()
                                                        .xsmall()
                                                        .label("全部取消")
                                                        .on_click(cx.listener(|this, _, _, cx| {
                                                            this.cancel_all_bg_tasks(cx);
                                                        })),
                                                )
                                                .child(
                                                    Button::new("tasks-clear-done")
                                                        .ghost()
                                                        .xsmall()
                                                        .label("清除历史")
                                                        .on_click(cx.listener(|this, _, _, cx| {
                                                            this.clear_finished_bg_tasks(cx);
                                                        })),
                                                )
                                                .child(
                                                    Button::new("tasks-close")
                                                        .ghost()
                                                        .xsmall()
                                                        .label("关闭")
                                                        .on_click(cx.listener(|this, _, _, cx| {
                                                            this.tasks_open = false;
                                                            cx.notify();
                                                        })),
                                                ),
                                        ),
                                )
                                .when(tasks.is_empty(), |el| {
                                    el.child(
                                        div()
                                            .text_xs()
                                            .text_color(cx.theme().muted_foreground)
                                            .child("暂无任务。复制/移动大文件时会出现进度。"),
                                    )
                                })
                                .children(tasks.into_iter().map(|task| {
                                    let pct = task.pct();
                                    div()
                                        .id(format!("bg-task-{}", task.id))
                                        .w_full()
                                        .flex()
                                        .flex_col()
                                        .gap_1()
                                        .p_2()
                                        .rounded(px(6.))
                                        .border_1()
                                        .border_color(cx.theme().border)
                                        .bg(pane_surface_bg(cx))
                                        .child(
                                            div()
                                                .w_full()
                                                .flex()
                                                .items_center()
                                                .justify_between()
                                                .gap_2()
                                                .child(
                                                    div()
                                                        .flex_1()
                                                        .min_w_0()
                                                        .text_sm()
                                                        .truncate()
                                                        .child(format!("{} {}", task.kind, task.label)),
                                                )
                                                .child(
                                                    div()
                                                        .text_sm()
                                                        .text_color(cx.theme().muted_foreground)
                                                        .child(format!("{pct}%")),
                                                ),
                                        )
                                        .child(
                                            // progress track
                                            {
                                                let fill = (pct as f32 / 100.).clamp(0., 1.);
                                                div()
                                                    .w_full()
                                                    .h(px(6.))
                                                    .bg(cx.theme().secondary)
                                                    .child(
                                                        div()
                                                            .h_full()
                                                            .bg(cx.theme().foreground)
                                                            .w(px((300.0 * fill).max(2.))),
                                                    )
                                            }
                                        )
                                        .child(
                                            div()
                                                .w_full()
                                                .flex()
                                                .items_center()
                                                .justify_between()
                                                .text_xs()
                                                .text_color(cx.theme().muted_foreground)
                                                .child(format!("{} · {}", task.state_label(), task.detail))
                                                .child(task.eta),
                                        )
                                        .when(task.state == BgTaskState::Running, |row| {
                                            let tid = task.id;
                                            row.child(
                                                Button::new(format!("bg-cancel-{tid}"))
                                                    .ghost()
                                                    .xsmall()
                                                    .label("取消")
                                                    .on_click(cx.listener(move |this, _, _, cx| {
                                                        this.cancel_bg_task(tid, cx);
                                                    })),
                                            )
                                        })
                                })),
                        )
                    })
            })


            .when(self.spotter_open, |el| {
                let entries = self.spotter_entries(cx);
                let selected = if entries.is_empty() {
                    0
                } else {
                    self.spotter_index.min(entries.len() - 1)
                };
                let rows: Vec<_> = entries
                    .iter()
                    .enumerate()
                    .take(16)
                    .map(|(index, (name, full, is_dir))| {
                        let label = if *is_dir {
                            format!("[目录] {name}")
                        } else {
                            format!("[文件] {name}")
                        };
                        let full = full.clone();
                        let is_dir = *is_dir;
                        Button::new(format!("spotter-item-{index}"))
                            .label(label)
                            .selected(index == selected)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.spotter_open = false;
                                this.active_mid(cx).update(cx, |m, cx| {
                                    m.open_path(full.clone(), is_dir, cx);
                                });
                                this.schedule_session_save(cx);
                                cx.notify();
                            }))
                    })
                    .collect();
                el.child(
                    div()
                        .id("spotter-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_start()
                        .justify_center()
                        .pt(px(80.))
                        .bg(rgba(0x00000088))
                        .on_mouse_down(MouseButton::Left, cx.listener(|this, _, _, cx| {
                            this.close_spotter(cx);
                        }))
                        .child(
                            div()
                                .id("spotter-panel")
                                .w(px(520.))
                                .max_h(px(420.))
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_3()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(rgb(0x38bdf8))
                                .bg(pane_surface_bg(cx))
                                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                .child(div().text_sm().child("快速跳转（Ctrl+Shift+O）"))
                                .child(
                                    Input::new(&self.spotter_input)
                                        .appearance(false)
                                        .cleanable(true),
                                )
                                .child(
                                    div()
                                        .id("spotter-list")
                                        .flex_1()
                                        .min_h_0()
                                        .max_h(px(300.))
                                        .overflow_y_scrollbar()
                                        .flex()
                                        .flex_col()
                                        .gap_1()
                                        .children(rows),
                                )
                                .child(
                                    Button::new("spotter-close")
                                        .label("关闭 Esc")
                                        .on_click(cx.listener(|this, _, _, cx| this.close_spotter(cx))),
                                ),
                        ),
                )
            })
            .when(self.which_key_open, |el| {
                let keys = yazi_keymap::default_single_keys();
                let rows = yazi_keymap::which_key_labels();
                let chips: Vec<_> = rows
                    .into_iter()
                    .enumerate()
                    .map(|(i, (ch, label))| {
                        let cmd = keys.get(&ch).copied();
                        Button::new(format!("wk-{i}"))
                            .ghost()
                            .label(format!("{ch}  {label}"))
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.which_key_open = false;
                                this._which_key_task = None;
                                if let Some(cmd) = cmd {
                                    this.dispatch_wired(cmd, window, cx);
                                } else {
                                    cx.notify();
                                }
                            }))
                    })
                    .collect();
                el.child(
                    div()
                        .id("which-key-overlay")
                        .absolute()
                        .bottom(px(48.))
                        .left(px(0.))
                        .right(px(0.))
                        .flex()
                        .justify_center()
                        .child(
                            div()
                                .id("which-key-panel")
                                .max_w(px(720.))
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_3()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(rgb(0x38bdf8))
                                .bg(pane_surface_bg(cx))
                                .child(div().text_sm().child("which-key · 再按键执行（Esc/; 取消）"))
                                .child(
                                    div()
                                        .flex()
                                        .flex_wrap()
                                        .gap_2()
                                        .children(chips),
                                ),
                        ),
                )
            })
            .when({
                let sel = self.pane_sel.read(cx);
                sel.dragging && sel.drag_cursor.is_some()
            }, |el| {
                let sel = self.pane_sel.read(cx);
                let (gx, gy) = sel.drag_cursor.unwrap_or((0., 0.));
                let from = sel.drag_from.clone();
                let drag_copy = sel.drag_copy;
                let move_mode = !drag_copy;
                let source_dir = sel.drag_source_dir.clone();
                let cross_other = match (&from, &sel.drop_target) {
                    (Some(src), Some(DropTarget::PaneBg { pane })) => *src != *pane,
                    _ => false,
                };
                let over_folder = matches!(sel.drop_target, Some(DropTarget::Folder { .. }));
                // Show +/scissors badge when dropping to a real different target.
                let show_badge = over_folder || cross_other;
                let dest_path = match &sel.drop_target {
                    Some(DropTarget::Folder { path, .. }) => Some(path.to_path_buf()),
                    Some(DropTarget::PaneBg { pane }) => {
                        let mid = self
                            .center_shell
                            .read(cx)
                            .pane_by_id(pane.as_ref())
                            .or_else(|| {
                                if pane.as_ref() == "mid-left" {
                                    Some(self.mid_left.clone())
                                } else {
                                    Some(self.mid_right.clone())
                                }
                            });
                        mid.map(|m| PathBuf::from(m.read(cx).path.as_ref()))
                    }
                    None => None,
                };
                // Hide destination tip when hovering the same folder the files came from.
                let dest_same_as_source = match (&dest_path, &source_dir) {
                    (Some(dest), Some(src)) => path_key_eq(dest, src),
                    _ => false,
                };
                let show_dest_tip = (over_folder || cross_other) && !dest_same_as_source;
                let tip_action = if move_mode { "移动到" } else { "复制到" };
                let tip_text = if show_dest_tip {
                    dest_path.as_ref().map(|p| {
                        SharedString::from(format!(
                            "{} '{}'",
                            tip_action,
                            p.to_string_lossy().trim_end_matches(['\\', '/'])
                        ))
                    })
                } else {
                    None
                };
                let items = sel.drag_items.clone();
                let items = if items.is_empty() {
                    let label = sel
                        .drag_label
                        .clone()
                        .unwrap_or_else(|| SharedString::from("文件"));
                    let icon_path = sel.drag_icon_path.clone().unwrap_or_default();
                    vec![(label, icon_path, sel.drag_icon_is_dir)]
                } else {
                    items
                };
                let ghost_bg: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x1e1e1e).into()
                } else {
                    rgb(0xffffff).into()
                };
                let badge_bg: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x8a8a8a).into()
                } else {
                    rgb(0xb0b0b0).into()
                };
                let badge_fg: Hsla = rgb(0xffffff).into();
                let ghost_border: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x555555).into()
                } else {
                    rgb(0xd0d0d0).into()
                };
                let tip_bg: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x2a2a2a).into()
                } else {
                    rgb(0xf3f3f3).into()
                };
                let tip_fg: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0xe8e8e8).into()
                } else {
                    rgb(0x222222).into()
                };
                let tip_border: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x555555).into()
                } else {
                    rgb(0xd0d0d0).into()
                };
                let chips: Vec<AnyElement> = items
                    .into_iter()
                    .map(|(name, path, is_dir)| {
                        // Keep file/folder icons in the chip; move vs copy is shown on the badge / tip.
                        let icon_el: AnyElement = file_row_icon(&path, is_dir);
                        div()
                            .h(px(28.))
                            .px_2()
                            .flex()
                            .items_center()
                            .gap_1()
                            .rounded(px(4.))
                            .border_1()
                            .border_color(ghost_border)
                            .bg(ghost_bg)
                            .child(icon_el)
                            .child(div().text_xs().truncate().max_w(px(120.)).child(name))
                            .into_any_element()
                    })
                    .collect();
                el.child(
                    div()
                        .id("drag-ghost")
                        .absolute()
                        .left(px(gx + 16.))
                        .top(px(gy + 16.))
                        .flex()
                        .flex_row()
                        .items_start()
                        .gap_2()
                        .child(
                            div().when(show_badge, |d| {
                                let chip = d
                                    .w(px(16.))
                                    .h(px(16.))
                                    .mt(px(6.))
                                    .flex_shrink_0()
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .rounded(px(3.))
                                    .border_1()
                                    .border_color(badge_bg)
                                    .bg(badge_bg)
                                    .text_color(badge_fg);
                                if move_mode {
                                    chip.child(
                                        Icon::new(IconName::Replace)
                                            .w(px(12.))
                                            .h(px(12.))
                                            .text_color(badge_fg),
                                    )
                                } else {
                                    chip.text_xs().child("+")
                                }
                            }),
                        )
                        // File chips: side-by-side, wrap when too many.
                        .child(
                            div()
                                .flex()
                                .flex_row()
                                .flex_wrap()
                                .gap_1()
                                .max_w(px(280.))
                                .children(chips),
                        )
                        // Destination tip sits to the RIGHT of chips (no overlap).
                        .children(tip_text.map(|t| {
                            div()
                                .h(px(28.))
                                .px_2()
                                .flex()
                                .items_center()
                                .rounded(px(4.))
                                .border_1()
                                .border_color(tip_border)
                                .bg(tip_bg)
                                .text_color(tip_fg)
                                .text_xs()
                                .max_w(px(260.))
                                .truncate()
                                .child(t)
                                .into_any_element()
                        })),
                )
            })
            .when({
                self.mid_left
                    .read(cx)
                    .left_dock
                    .as_ref()
                    .and_then(|w| w.upgrade())
                    .and_then(|e| e.read(cx).drag_ghost())
                    .is_some()
            }, |el| {
                let Some((gx, gy, name, path, is_dir, is_group)) = self
                    .mid_left
                    .read(cx)
                    .left_dock
                    .as_ref()
                    .and_then(|w| w.upgrade())
                    .and_then(|e| e.read(cx).drag_ghost())
                else {
                    return el;
                };
                let ghost_bg: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x1e1e1e).into()
                } else {
                    rgb(0xffffff).into()
                };
                let ghost_border: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x555555).into()
                } else {
                    rgb(0xd0d0d0).into()
                };
                let icon_el: AnyElement = if is_group {
                    // reuse file_row_icon / folder — LeftDock folder_bolt is private; use Folder icon
                    Icon::new(IconName::Folder).w(px(16.)).h(px(16.)).into_any_element()
                } else if path.is_empty() {
                    Icon::new(IconName::FileText).w(px(16.)).h(px(16.)).into_any_element()
                } else {
                    file_row_icon(&path, is_dir)
                };
                // Tight follow: +4px (pane file drag uses +16).
                el.child(
                    div()
                        .id("left-dock-drag-ghost")
                        .absolute()
                        .left(px(gx + 4.))
                        .top(px(gy + 4.))
                        .h(px(28.))
                        .px_2()
                        .flex()
                        .items_center()
                        .gap_1()
                        .rounded(px(4.))
                        .border_1()
                        .border_color(ghost_border)
                        .bg(ghost_bg)
                        .child(icon_el)
                        .child(
                            div()
                                .text_xs()
                                .truncate()
                                .max_w(px(120.))
                                .child(SharedString::from(name)),
                        ),
                )
            })
            .when(self.settings_open || self.settings_float.open || self.settings_closing, |el| {
                let fade_epoch = self.settings_fade_epoch;
                let fading_out = self.settings_closing;
                let tab = self.settings_tab;
                let appearance_page = self.settings_appearance_page.clone();
                let menu_page = self.settings_menu_page.clone();
                let colors = self.app_settings.colors.clone();
                let themes = self.app_settings.themes.clone();
                let active_theme = self.app_settings.active_theme.clone();
                let pane_click = self.app_settings.pane_click;
                let cross_pane = self.app_settings.cross_pane_drag;
                let schemes = self.app_settings.menu_schemes.clone();
                let active_scheme = self.app_settings.active_menu_scheme.clone();
                let fw_w = self.settings_float.w.clamp(420.0, 1200.0);
                let fw_h = self.settings_float.h.clamp(320.0, 900.0);
                let show_hidden = self.yazi_cfg.show_hidden;
                let dir_first = self.yazi_cfg.sort_dir_first;
                let sort_rev = self.yazi_cfg.sort_reverse;
                let sort_by = self.yazi_cfg.sort_by.clone();
                let linemode = self.yazi_cfg.linemode.clone();
                let pickers = self.settings_color_pickers.clone();
                let sel_bg = app_settings::parse_hex_u32(&colors.selection)
                    .map(rgb)
                    .unwrap_or_else(|| cx.theme().secondary.into());
                let hover_bg = pane_hover_bg(cx);

                // --- Right pane content by top tab / sub-page ---
                let right_content: AnyElement = match tab {
                    0 => {
                        // Appearance
                        if let Some(ref theme_name) = appearance_page {
                            // Detail: color roles for selected theme
                            let mut color_rows: Vec<AnyElement> = Vec::new();
                            for (i, role) in app_settings::ColorRole::ALL.into_iter().enumerate() {
                                let hex = colors.role_hex(role).to_string();
                                let label = role.label_zh();
                                let swatch = app_settings::parse_hex_u32(&hex)
                                    .map(rgb)
                                    .unwrap_or(rgb(0x888888));
                                // ColorPicker overlays from the swatch; keep page layout.
                                let swatch_el: AnyElement = if let Some(ref map) = pickers {
                                    if let Some(state) = map.get(role.key()) {
                                        ColorPicker::new(state)
                                            .label("")
                                            .into_any_element()
                                    } else {
                                        div()
                                            .w(px(22.))
                                            .h(px(22.))
                                            .rounded(px(0.))
                                            .border_1()
                                            .border_color(rgb(0x666666))
                                            .bg(swatch)
                                            .into_any_element()
                                    }
                                } else {
                                    div()
                                        .id(format!("settings-role-pick-{i}"))
                                        .w(px(22.))
                                        .h(px(22.))
                                        .rounded(px(0.))
                                        .border_1()
                                        .border_color(rgb(0x666666))
                                        .bg(swatch)
                                        .cursor_default()
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(|this, _, window, cx| {
                                                this.ensure_settings_color_pickers(window, cx);
                                                cx.notify();
                                            }),
                                        )
                                        .into_any_element()
                                };
                                color_rows.push(
                                    div()
                                        .id(format!("settings-role-{i}"))
                                        .w_full()
                                        .h(px(32.))
                                        .flex()
                                        .items_center()
                                        .gap_3()
                                        .px_1()
                                        .rounded(px(0.))
                                        .hover(|s| s.bg(hover_bg))
                                        .cursor_default()
                                        .child(div().w(px(80.)).text_sm().child(label))
                                        .child(swatch_el)
                                        .child(
                                            div()
                                                .text_xs()
                                                .font_family("monospace")
                                                .child(hex),
                                        )
                                        .into_any_element(),
                                );
                            }
                            let tname = theme_name.clone();
                            div()
                                .id("settings-appearance-detail")
                                .flex()
                                .flex_col()
                                .gap_2()
                                .w_full()
                                .child(
                                    div()
                                        .id("settings-appearance-back")
                                        .flex()
                                        .items_center()
                                        .gap_1()
                                        .px_1()
                                        .py_1()
                                        .rounded(px(0.))
                                        .hover(|s| s.bg(hover_bg))
                                        .cursor_default()
                                        .child(div().text_sm().child("← 主题列表"))
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(|this, _, _, cx| {
                                                this.settings_appearance_page = None;
                                                cx.notify();
                                            }),
                                        ),
                                )
                                .child(
                                    div()
                                        .text_sm()
                                        .px_1()
                                        .child(format!("主题：{tname}")),
                                )
                                .child(
                                    div()
                                        .text_xs()
                                        .text_color(cx.theme().muted_foreground)
                                        .px_1()
                                        .child("角色名 | 色块 | #hex（点击色块选择颜色）"),
                                )
                                .children(color_rows)
                                .into_any_element()
                        } else {
                            // Theme name list
                            let mut rows: Vec<AnyElement> = themes
                                .into_iter()
                                .enumerate()
                                .map(|(i, t)| {
                                    let name = t.name.clone();
                                    let name_apply = t.name.clone();
                                    let name_edit = t.name.clone();
                                    let on = active_theme.as_deref() == Some(name.as_str());
                                    div()
                                        .id(format!("settings-theme-row-{i}"))
                                        .w_full()
                                        .h(px(32.))
                                        .px_2()
                                        .flex()
                                        .items_center()
                                        .gap_2()
                                        .rounded(px(0.))
                                        .when(on, |d| d.bg(sel_bg))
                                        .hover(|s| s.bg(hover_bg))
                                        .cursor_default()
                                        .child(
                                            div()
                                                .id(format!("settings-theme-apply-{i}"))
                                                .flex_1()
                                                .h_full()
                                                .flex()
                                                .items_center()
                                                .child(div().text_sm().child(name))
                                                .on_mouse_down(
                                                    MouseButton::Left,
                                                    cx.listener(move |this, _, window, cx| {
                                                        // Click name/row body: apply theme only (stay on list).
                                                        this.apply_settings_theme(&name_apply, window, cx);
                                                        cx.notify();
                                                    }),
                                                ),
                                        )
                                        .child(
                                            Button::new(format!("settings-theme-edit-{i}"))
                                                .ghost()
                                                .label("编辑")
                                                .cursor_default()
                                                .on_click(cx.listener(move |this, _, window, cx| {
                                                    this.settings_appearance_page = Some(name_edit.clone());
                                                    this.apply_settings_theme(&name_edit, window, cx);
                                                    this.ensure_settings_color_pickers(window, cx);
                                                    cx.notify();
                                                })),
                                        )
                                        .into_any_element()
                                })
                                .collect();
                            rows.push(
                                div()
                                    .id("settings-theme-add-row")
                                    .w_full()
                                    .mt_2()
                                    .flex()
                                    .items_center()
                                    .gap_2()
                                    .px_1()
                                    .child(
                                        Input::new(&self.settings_theme_input)
                                            .appearance(false)
                                            .w(px(180.)),
                                    )
                                    .child(
                                        Button::new("settings-theme-add")
                                            .ghost()
                                            .label("添加主题")
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                let name = this
                                                    .settings_theme_input
                                                    .read(cx)
                                                    .value()
                                                    .to_string();
                                                let name = if name.trim().is_empty() {
                                                    format!(
                                                        "自定义 {}",
                                                        this.app_settings.themes.len() + 1
                                                    )
                                                } else {
                                                    name.trim().to_string()
                                                };
                                                this.app_settings.add_theme_from_current(name);
                                                let _ = app_settings::save_preserving_sidebar(&mut this.app_settings);
                                                this.set_status("已保存主题预设", cx);
                                                cx.notify();
                                            })),
                                    )
                                    .into_any_element(),
                            );
                            // Workspace tab style: default Segmented via workspace_tab_style.
                            div()
                                .id("settings-appearance-list")
                                .flex()
                                .flex_col()
                                .gap_1()
                                .w_full()
                                .child(div().text_sm().px_1().child("主题列表"))
                                .child(
                                    div()
                                        .text_xs()
                                        .text_color(cx.theme().muted_foreground)
                                        .px_1()
                                        .child("点击主题名称以应用；右侧「编辑」进入颜色编辑。"),
                                )
                                .children(rows)
                                .child(
                                    div()
                                        .mt_3()
                                        .text_xs()
                                        .text_color(cx.theme().muted_foreground)
                                        .px_1()
                                        .child("工作区页签样式默认 Segmented（可在 app-settings.json 的 workspace_tab_style 调整）。"),
                                )
                                .into_any_element()
                        }
                    }
                    1 => {
                        // Operations
                        div()
                            .id("settings-ops")
                            .flex()
                            .flex_col()
                            .gap_2()
                            .w_full()
                            .child(div().text_sm().child("操作设置"))
                            .child(div().text_xs().child("窗格单击："))
                            .child(
                                div()
                                    .flex()
                                    .gap_2()
                                    .child(
                                        Button::new("settings-click-select")
                                            .when(
                                                matches!(
                                                    pane_click,
                                                    app_settings::PaneClickMode::Select
                                                ),
                                                |b| b.primary(),
                                            )
                                            .when(
                                                !matches!(
                                                    pane_click,
                                                    app_settings::PaneClickMode::Select
                                                ),
                                                |b| b.ghost(),
                                            )
                                            .label("选中")
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.app_settings.pane_click =
                                                    app_settings::PaneClickMode::Select;
                                                let _ = app_settings::save_preserving_sidebar(&mut this.app_settings);
                                                this.sync_app_settings_to_mids(cx);
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("settings-click-open")
                                            .when(
                                                matches!(
                                                    pane_click,
                                                    app_settings::PaneClickMode::Open
                                                ),
                                                |b| b.primary(),
                                            )
                                            .when(
                                                !matches!(
                                                    pane_click,
                                                    app_settings::PaneClickMode::Open
                                                ),
                                                |b| b.ghost(),
                                            )
                                            .label("打开")
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.app_settings.pane_click =
                                                    app_settings::PaneClickMode::Open;
                                                let _ = app_settings::save_preserving_sidebar(&mut this.app_settings);
                                                this.sync_app_settings_to_mids(cx);
                                                cx.notify();
                                            })),
                                    ),
                            )
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(cx.theme().muted_foreground)
                                    .child(
                                        "双击始终打开/进入。单击「打开」时：目录导航，文件打开。",
                                    ),
                            )
                            .child(div().text_xs().child("不同 pane 间拖动："))
                            .child(
                                div()
                                    .flex()
                                    .gap_2()
                                    .child(
                                        Button::new("settings-cross-copy")
                                            .when(
                                                matches!(
                                                    cross_pane,
                                                    app_settings::CrossPaneDragMode::Copy
                                                ),
                                                |b| b.primary(),
                                            )
                                            .when(
                                                !matches!(
                                                    cross_pane,
                                                    app_settings::CrossPaneDragMode::Copy
                                                ),
                                                |b| b.ghost(),
                                            )
                                            .label("复制")
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.app_settings.cross_pane_drag =
                                                    app_settings::CrossPaneDragMode::Copy;
                                                let _ = app_settings::save_preserving_sidebar(&mut this.app_settings);
                                                this.sync_app_settings_to_mids(cx);
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("settings-cross-move")
                                            .when(
                                                matches!(
                                                    cross_pane,
                                                    app_settings::CrossPaneDragMode::Move
                                                ),
                                                |b| b.primary(),
                                            )
                                            .when(
                                                !matches!(
                                                    cross_pane,
                                                    app_settings::CrossPaneDragMode::Move
                                                ),
                                                |b| b.ghost(),
                                            )
                                            .label("移动")
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.app_settings.cross_pane_drag =
                                                    app_settings::CrossPaneDragMode::Move;
                                                let _ = app_settings::save_preserving_sidebar(&mut this.app_settings);
                                                this.sync_app_settings_to_mids(cx);
                                                cx.notify();
                                            })),
                                    ),
                            )
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(cx.theme().muted_foreground)
                                    .child("拖到文件夹始终移动（剪切）。此选项仅作用于拖到另一窗格空白处。"),
                            )
                            .child(Separator::horizontal())
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(cx.theme().muted_foreground)
                                    .child("高级 · yazi.toml"),
                            )
                            .child(
                                div()
                                    .flex()
                                    .flex_wrap()
                                    .gap_2()
                                    .child(
                                        Button::new("settings-hidden")
                                            .label(if show_hidden {
                                                "隐藏 . 项"
                                            } else {
                                                "显示 . 项"
                                            })
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.yazi_cfg.show_hidden =
                                                    !this.yazi_cfg.show_hidden;
                                                let _ = yazi_cfg::write_user_mgr_overrides(
                                                    &this.yazi_cfg,
                                                );
                                                this.sync_cfg_to_mids(cx);
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("settings-dir-first")
                                            .label(if dir_first {
                                                "目录不置顶"
                                            } else {
                                                "目录优先"
                                            })
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.yazi_cfg.sort_dir_first =
                                                    !this.yazi_cfg.sort_dir_first;
                                                let _ = yazi_cfg::write_user_mgr_overrides(
                                                    &this.yazi_cfg,
                                                );
                                                this.sync_cfg_to_mids(cx);
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("settings-sort-rev")
                                            .label(if sort_rev { "正序" } else { "反序" })
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.yazi_cfg.sort_reverse =
                                                    !this.yazi_cfg.sort_reverse;
                                                let _ = yazi_cfg::write_user_mgr_overrides(
                                                    &this.yazi_cfg,
                                                );
                                                this.sync_cfg_to_mids(cx);
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("settings-cycle-sort")
                                            .label(format!("排序: {sort_by}"))
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.yazi_cfg.sort_by =
                                                    yazi_cfg::cycle_sort_by(&this.yazi_cfg.sort_by)
                                                        .to_string();
                                                let _ = yazi_cfg::write_user_mgr_overrides(
                                                    &this.yazi_cfg,
                                                );
                                                this.sync_cfg_to_mids(cx);
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("settings-cycle-line")
                                            .label(format!("linemode: {linemode}"))
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.yazi_cfg.linemode =
                                                    yazi_cfg::cycle_linemode(&this.yazi_cfg.linemode)
                                                        .to_string();
                                                let _ = yazi_cfg::write_user_mgr_overrides(
                                                    &this.yazi_cfg,
                                                );
                                                this.sync_cfg_to_mids(cx);
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("settings-reload")
                                            .ghost()
                                            .label("重新加载配置")
                                            .cursor_default()
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                this.reload_yazi_config(cx);
                                            })),
                                    ),
                            )
                            .into_any_element()
                    }
                    2 => {
                        // 菜单 — system gate + native verb toggles (square tables)
                        let m_border = app_settings::parse_hex_u32(&colors.border)
                            .map(rgb)
                            .unwrap_or_else(|| cx.theme().border.into());
                        let m_divider = app_settings::parse_hex_u32(&colors.divider)
                            .map(rgb)
                            .unwrap_or_else(|| cx.theme().border.into());
                        let m_card = app_settings::parse_hex_u32(&colors.background)
                            .map(rgb)
                            .unwrap_or_else(|| cx.theme().background.into());
                        self.render_settings_menu(
                            settings_menu::MenuChrome {
                                border: m_border.into(),
                                divider: m_divider.into(),
                                hover_bg,
                                muted: cx.theme().muted_foreground,
                                card_bg: m_card.into(),
                            },
                            cx,
                        )
                    }
                    3 => {
                        let entries = yazi_keymap::load_keymap_entries();
                        let rows: Vec<AnyElement> = entries
                            .into_iter()
                            .enumerate()
                            .map(|(i, e)| {
                                div()
                                    .id(format!("settings-keymap-{i}"))
                                    .w_full()
                                    .px_1()
                                    .py_1()
                                    .flex()
                                    .flex_col()
                                    .gap_0()
                                    .child(
                                        div()
                                            .text_sm()
                                            .child(format!("{}  →  {}", e.on, e.desc)),
                                    )
                                    .child(
                                        div()
                                            .text_xs()
                                            .text_color(cx.theme().muted_foreground)
                                            .child(e.run),
                                    )
                                    .into_any_element()
                            })
                            .collect();
                        div()
                            .id("settings-shortcuts")
                            .flex()
                            .flex_col()
                            .gap_2()
                            .w_full()
                            .child(div().text_sm().child("快捷键"))
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(cx.theme().muted_foreground)
                                    .child("只读列表（yazi_keymap 默认 + 常用 Ctrl/F）。暂不支持修改。"),
                            )
                            .child(
                                div()
                                    .id("settings-keymap-list")
                                    .flex()
                                    .flex_col()
                                    .gap_1()
                                    .w_full()
                                    .children(rows),
                            )
                            .into_any_element()
                    }
                    4 => {
                        let g_border = app_settings::parse_hex_u32(&colors.border)
                            .map(rgb)
                            .unwrap_or_else(|| cx.theme().border.into());
                        let g_divider = app_settings::parse_hex_u32(&colors.divider)
                            .map(rgb)
                            .unwrap_or_else(|| cx.theme().border.into());
                        let g_card = app_settings::parse_hex_u32(&colors.background)
                            .map(rgb)
                            .unwrap_or_else(|| cx.theme().background.into());
                        self.render_settings_gallery(
                            settings_gallery::GalleryChrome {
                                border: g_border.into(),
                                divider: g_divider.into(),
                                hover_bg,
                                sel_bg: sel_bg.into(),
                                muted: cx.theme().muted_foreground,
                                fg: cx.theme().foreground,
                                card_bg: g_card.into(),
                            },
                            cx,
                        )
                    }
                    _ => div()
                        .id("settings-unknown-tab")
                        .child(div().text_sm().child("未知设置页"))
                        .into_any_element(),
                };

                el.child(
                    div()
                        .id("settings-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000066))
                        .opacity(if fading_out { 0. } else { 1. })
                        .on_mouse_down(MouseButton::Left, cx.listener(|this, _, _, cx| {
                            // Ignore close for 400ms after open (same-click / bubble).
                            if let Some(t) = this.settings_opened_at {
                                if t.elapsed() < Duration::from_millis(400) {
                                    return;
                                }
                            }
                            this.request_close_settings(cx);
                        }))
                        .child(
                            div()
                                .id("settings-float")
                                .w(px(fw_w))
                                .h(px(fw_h))
                                .flex()
                                .flex_col()
                                .rounded(px(0.))
                                .border_1()
                                .border_color({
                                    app_settings::parse_hex_u32(&colors.border)
                                        .map(rgb)
                                        .unwrap_or_else(|| cx.theme().border.into())
                                })
                                .bg({
                                    app_settings::parse_hex_u32(&colors.background)
                                        .map(rgb)
                                        .unwrap_or_else(|| cx.theme().background.into())
                                })
                                .on_mouse_down(MouseButton::Left, cx.listener(|_, _, _, cx| {
                                    cx.stop_propagation();
                                }))
                                // Titlebar
                                .child(
                                    div()
                                        .id("settings-titlebar")
                                        .h(px(ui_float_win::TITLEBAR_H))
                                        .w_full()
                                        .flex()
                                        .items_center()
                                        .px_2()
                                        .gap_2()
                                        .border_b_1()
                                        .border_color({
                                            app_settings::parse_hex_u32(&colors.divider)
                                                .map(rgb)
                                                .unwrap_or_else(|| cx.theme().border.into())
                                        })
                                        .bg({
                                            app_settings::parse_hex_u32(&colors.titlebar)
                                                .map(rgb)
                                                .unwrap_or_else(|| cx.theme().title_bar.into())
                                        })
                                        .child(div().flex_1().text_sm().child("设置"))
                                        .child(
                                            Button::new("settings-float-close")
                                                .ghost()
                                                .xsmall()
                                                .icon(IconName::Close)
                                                .cursor_default()
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.request_close_settings(cx);
                                                })),
                                        ),
                                )
                                // Body: left nav (~200) + right content
                                .child(
                                    div()
                                        .id("settings-split")
                                        .flex_1()
                                        .min_h_0()
                                        .w_full()
                                        .flex()
                                        .flex_row()
                                        .child(
                                            div()
                                                .id("settings-nav")
                                                .w(px(200.))
                                                .h_full()
                                                .flex_shrink_0()
                                                .flex()
                                                .flex_col()
                                                .gap_0()
                                                .border_r_1()
                                                .border_color({
                                                    app_settings::parse_hex_u32(&colors.divider)
                                                        .map(rgb)
                                                        .unwrap_or_else(|| cx.theme().border.into())
                                                })
                                                .py_1()
                                                .children(
                                                    [("外观", 0u8), ("操作", 1), ("菜单", 2), ("快捷键", 3), ("控件 Gallery", 4)]
                                                        .into_iter()
                                                        .map(|(lab, ix)| {
                                                            let on = tab == ix;
                                                            div()
                                                                .id(format!("settings-nav-{ix}"))
                                                                .w_full()
                                                                .h(px(36.))
                                                                .px_3()
                                                                .flex()
                                                                .items_center()
                                                                .rounded(px(0.))
                                                                .when(on, |d| d.bg(sel_bg))
                                                                .hover(|s| s.bg(hover_bg))
                                                                .cursor_default()
                                                                .child(div().text_sm().child(lab))
                                                                .on_mouse_down(
                                                                    MouseButton::Left,
                                                                    cx.listener(
                                                                        move |this, _, _, cx| {
                                                                            this.settings_tab = ix;
                                                                            this.settings_appearance_page =
                                                                                None;
                                                                            this.settings_menu_page =
                                                                                None;
                                                                            cx.notify();
                                                                        },
                                                                    ),
                                                                )
                                                        }),
                                                ),
                                        )
                                        .child(
                                            div()
                                                .id("settings-body")
                                                .flex_1()
                                                .min_w_0()
                                                .min_h_0()
                                                .overflow_y_scrollbar()
                                                .p_3()
                                                .flex()
                                                .flex_col()
                                                .child(right_content),
                                        ),
                                ),
                        ),
                )
            })
            .when(self.remote_float.open, |el| {
                let status = self.remote_status.clone();
                let connected = self.remote_connected;
                let entries = self.remote_entries.clone();
                let selected = self.remote_selected.clone();
                let bookmarks = self.remote_bookmarks.clone();
                let cwd = self.remote_session.cwd.clone();
                let fw = &self.remote_float;
                let fx = fw.x;
                let fy = fw.y;
                let fw_w = fw.w;
                let fw_h = fw.h;
                el.child(
                    div()
                        .id("remote-overlay")
                        .absolute()
                        .inset_0()
                        .bg(rgba(0x00000066))
                        .on_mouse_down(MouseButton::Left, cx.listener(|this, _, _, cx| {
                            this.close_overlays(cx);
                        }))
                        .on_mouse_move(cx.listener(|this, ev: &MouseMoveEvent, _, cx| {
                            if this.remote_float.dragging || this.remote_float.resizing.is_some() {
                                this.remote_float.on_mouse_move(f32::from(ev.position.x), f32::from(ev.position.y));
                                cx.notify();
                            }
                        }))
                        .on_mouse_up(MouseButton::Left, cx.listener(|this, _, _, cx| {
                            if this.remote_float.dragging || this.remote_float.resizing.is_some() {
                                this.remote_float.end_pointer();
                                this.persist_float_geom(cx);
                                cx.notify();
                            }
                        }))
                        .child(
                            div()
                                .id("remote-float")
                                .absolute()
                                .left(px(fx))
                                .top(px(fy))
                                .w(px(fw_w))
                                .h(px(fw_h))
                                .flex()
                                .flex_col()
                                .rounded(px(0.))
                                .border_1()
                                .border_color(rgb(0x38bdf8))
                                .bg(pane_surface_bg(cx))
                                .on_mouse_down(MouseButton::Left, cx.listener(|this, ev: &MouseDownEvent, _, cx| {
                                    cx.stop_propagation();
                                    let lx = f32::from(ev.position.x) - this.remote_float.x;
                                    let ly = f32::from(ev.position.y) - this.remote_float.y;
                                    if let Some(edge) = this.remote_float.hit_resize(lx, ly) {
                                        this.remote_float.begin_resize(
                                            edge,
                                            f32::from(ev.position.x),
                                            f32::from(ev.position.y),
                                        );
                                    }
                                }))
                                .child(
                                    div()
                                        .id("remote-titlebar")
                                        .h(px(ui_float_win::TITLEBAR_H))
                                        .w_full()
                                        .flex()
                                        .items_center()
                                        .px_2()
                                        .gap_2()
                                        .border_b_1()
                                        .border_color(cx.theme().border)
                                        .bg(cx.theme().title_bar)
                                        .cursor_pointer()
                                        .on_mouse_down(MouseButton::Left, cx.listener(|this, ev: &MouseDownEvent, _, cx| {
                                            cx.stop_propagation();
                                            this.remote_float.begin_drag(
                                                f32::from(ev.position.x),
                                                f32::from(ev.position.y),
                                            );
                                        }))
                                        .child(div().flex_1().text_sm().child("远程 / SFTP"))
                                        .child(
                                            div()
                                                .text_xs()
                                                .text_color(cx.theme().muted_foreground)
                                                .truncate()
                                                .max_w(px(280.))
                                                .child(status.clone()),
                                        )
                                        .child(
                                            Button::new("remote-float-close")
                                                .ghost()
                                                .xsmall()
                                                .icon(IconName::Close)
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.remote_float.close();
                                                    this.remote_open = false;
                                                    this.persist_float_geom(cx);
                                                    cx.notify();
                                                })),
                                        ),
                                )
                                // Connection fields
                                .child(
                                    div()
                                        .flex()
                                        .flex_col()
                                        .gap_1()
                                        .p_2()
                                        .border_b_1()
                                        .border_color(cx.theme().border)
                                        .child(
                                            div()
                                                .flex()
                                                .gap_2()
                                                .items_center()
                                                .child(div().w(px(56.)).text_xs().child("主机"))
                                                .child(Input::new(&self.remote_host_input).appearance(false).w(px(200.)))
                                                .child(
                                                    div()
                                                        .flex()
                                                        .gap_1()
                                                        .children(
                                                            ["127.0.0.1", "localhost"]
                                                                .into_iter()
                                                                .enumerate()
                                                                .map(|(i, h)| {
                                                                    Button::new(format!("remote-chip-host-{i}"))
                                                                        .ghost()
                                                                        .xsmall()
                                                                        .label(h)
                                                                        .on_click(cx.listener(move |this, _, window, cx| {
                                                                            this.remote_host_input.update(cx, |s, cx| {
                                                                                s.set_value(h, window, cx);
                                                                            });
                                                                            this.remote_session.host = h.to_string();
                                                                            cx.notify();
                                                                        }))
                                                                }),
                                                        ),
                                                )
                                                .child(div().w(px(36.)).text_xs().child("端口"))
                                                .child(Input::new(&self.remote_port_input).appearance(false).w(px(64.)))
                                                .child(
                                                    Button::new("remote-chip-port-22")
                                                        .ghost()
                                                        .xsmall()
                                                        .label("22")
                                                        .on_click(cx.listener(|this, _, window, cx| {
                                                            this.remote_port_input.update(cx, |s, cx| {
                                                                s.set_value("22", window, cx);
                                                            });
                                                            this.remote_session.port = 22;
                                                            cx.notify();
                                                        })),
                                                ),
                                        )
                                        .child(
                                            div()
                                                .flex()
                                                .gap_2()
                                                .items_center()
                                                .child(div().w(px(56.)).text_xs().child("用户"))
                                                .child(Input::new(&self.remote_user_input).appearance(false).w(px(140.)))
                                                .child(div().w(px(56.)).text_xs().child("密钥"))
                                                .child(Input::new(&self.remote_key_input).appearance(false).flex_1())
                                                .child(
                                                    Button::new("remote-key-id-rsa")
                                                        .ghost()
                                                        .xsmall()
                                                        .label("~/.ssh/id_rsa")
                                                        .on_click(cx.listener(|this, _, window, cx| {
                                                            let home = std::env::var("USERPROFILE")
                                                                .or_else(|_| std::env::var("HOME"))
                                                                .unwrap_or_default();
                                                            let p = if home.is_empty() {
                                                                "~/.ssh/id_rsa".into()
                                                            } else {
                                                                format!("{home}/.ssh/id_rsa")
                                                            };
                                                            let p2 = p.clone();
                                                            this.remote_key_input.update(cx, |s, cx| {
                                                                s.set_value(p, window, cx);
                                                            });
                                                            this.remote_session.key_path = p2;
                                                            cx.notify();
                                                        })),
                                                ),
                                        )
                                        .child(
                                            div()
                                                .flex()
                                                .gap_2()
                                                .items_center()
                                                .child(div().w(px(56.)).text_xs().child("密码"))
                                                .child(Input::new(&self.remote_pass_input).appearance(false).w(px(160.)))
                                                .child(div().w(px(56.)).text_xs().child("路径"))
                                                .child(Input::new(&self.remote_path_input).appearance(false).flex_1()),
                                        ),
                                )
                                // Toolbar buttons
                                .child(
                                    div()
                                        .flex()
                                        .flex_wrap()
                                        .gap_1()
                                        .px_2()
                                        .py_1()
                                        .border_b_1()
                                        .border_color(cx.theme().border)
                                        .child(
                                            Button::new("remote-connect")
                                                .label(if connected { "刷新" } else { "连接" })
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.sync_remote_inputs_to_session(cx);
                                                    if this.remote_connected {
                                                        this.remote_refresh(cx);
                                                    } else {
                                                        this.remote_connect(cx);
                                                    }
                                                })),
                                        )
                                        .child(
                                            Button::new("remote-disconnect")
                                                .ghost()
                                                .label("断开")
                                                .on_click(cx.listener(|this, _, _, cx| this.remote_disconnect(cx))),
                                        )
                                        .child(
                                            Button::new("remote-up")
                                                .ghost()
                                                .label("上级")
                                                .on_click(cx.listener(|this, _, _, cx| this.remote_go_up(cx))),
                                        )
                                        .child(
                                            Button::new("remote-enter")
                                                .ghost()
                                                .label("进入")
                                                .on_click(cx.listener(|this, _, _, cx| this.remote_enter_selected(cx))),
                                        )
                                        .child(
                                            Button::new("remote-dl")
                                                .label("下载")
                                                .on_click(cx.listener(|this, _, _, cx| this.remote_download_selected(cx))),
                                        )
                                        .child(
                                            Button::new("remote-ul")
                                                .label("上传")
                                                .on_click(cx.listener(|this, _, _, cx| this.remote_upload_local_selection(cx))),
                                        )
                                        .child(
                                            Button::new("remote-mkdir")
                                                .ghost()
                                                .label("新建目录")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.sync_remote_inputs_to_session(cx);
                                                    let name = this.remote_mkdir_name.trim();
                                                    if name.is_empty() || name == "new_folder" {
                                                        this.remote_mkdir_name = "new_folder".into();
                                                    }
                                                    this.remote_mkdir(cx);
                                                })),
                                        )
                                        .child(
                                            Button::new("remote-rm")
                                                .ghost()
                                                .label("删除")
                                                .on_click(cx.listener(|this, _, _, cx| this.remote_rm_selected(cx))),
                                        )
                                        .child(
                                            Button::new("remote-rename")
                                                .ghost()
                                                .label("重命名")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    if this.remote_rename_draft.is_empty() {
                                                        if let Some(sel) = this.remote_selected.clone() {
                                                            let name = sel.rsplit('/').next().unwrap_or("").to_string();
                                                            this.remote_rename_draft = format!("{name}_renamed");
                                                        }
                                                    }
                                                    this.remote_rename_selected(cx);
                                                })),
                                        )
                                        .child(
                                            Button::new("remote-bm-save")
                                                .ghost()
                                                .label("存书签")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.sync_remote_inputs_to_session(cx);
                                                    this.remote_save_bookmark(cx);
                                                })),
                                        ),
                                )
                                // Main: bookmarks sidebar + file table
                                .child(
                                    div()
                                        .flex()
                                        .flex_1()
                                        .min_h_0()
                                        .child(
                                            div()
                                                .w(px(140.))
                                                .h_full()
                                                .flex()
                                                .flex_col()
                                                .border_r_1()
                                                .border_color(cx.theme().border)
                                                .child(
                                                    div()
                                                        .px_2()
                                                        .py_1()
                                                        .text_xs()
                                                        .text_color(cx.theme().muted_foreground)
                                                        .child("书签"),
                                                )
                                                .child(
                                                    div()
                                                        .id("remote-bookmarks")
                                                        .flex_1()
                                                        .min_h_0()
                                                        .overflow_y_scrollbar()
                                                        .children(bookmarks.into_iter().enumerate().map(|(i, bm)| {
                                                            let label = bm.label.clone();
                                                            div()
                                                                .id(format!("remote-bm-{i}"))
                                                                .flex()
                                                                .items_center()
                                                                .px_1()
                                                                .child(
                                                                    Button::new(format!("remote-bm-btn-{i}"))
                                                                        .ghost()
                                                                        .xsmall()
                                                                        .label(label)
                                                                        .on_click(cx.listener(move |this, _, window, cx| {
                                                                            this.remote_apply_bookmark(i, cx);
                                                                            this.sync_session_to_remote_inputs(window, cx);
                                                                        })),
                                                                )
                                                                .child(
                                                                    Button::new(format!("remote-bm-x-{i}"))
                                                                        .ghost()
                                                                        .xsmall()
                                                                        .label("×")
                                                                        .on_click(cx.listener(move |this, _, _, cx| {
                                                                            this.remote_delete_bookmark(i, cx);
                                                                        })),
                                                                )
                                                        })),
                                                ),
                                        )
                                        .child(
                                            div()
                                                .flex_1()
                                                .min_w_0()
                                                .h_full()
                                                .flex()
                                                .flex_col()
                                                .child(
                                                    div()
                                                        .flex()
                                                        .items_center()
                                                        .gap_1()
                                                        .px_2()
                                                        .h(PATH_BAR_HEIGHT)
                                                        .border_b_1()
                                                        .border_color(cx.theme().border)
                                                        .child(div().text_xs().text_color(cx.theme().muted_foreground).child("cwd"))
                                                        .children(
                                                            yazi_remote::remote_breadcrumb(&cwd).into_iter().enumerate().map(|(i, (lab, target))| {
                                                                let t = target.clone();
                                                                Button::new(format!("remote-crumb-{i}"))
                                                                    .ghost()
                                                                    .xsmall()
                                                                    .label(lab)
                                                                    .on_click(cx.listener(move |this, _, window, cx| {
                                                                        this.remote_session.cwd = t.clone();
                                                                        this.remote_path_input.update(cx, |s, cx| {
                                                                            s.set_value(t.clone(), window, cx);
                                                                        });
                                                                        this.remote_refresh(cx);
                                                                    }))
                                                            }),
                                                        )
                                                        .child(div().flex_1())
                                                        .child(div().text_xs().truncate().child(cwd.clone())),
                                                )
                                                .child(
                                                    div()
                                                        .id("remote-list")
                                                        .flex_1()
                                                        .min_h_0()
                                                        .overflow_y_scrollbar()
                                                        .flex()
                                                        .flex_col()
                                                        .child(
                                                            div()
                                                                .w_full()
                                                                .h(FILE_ROW_HEIGHT)
                                                                .px_2()
                                                                .flex()
                                                                .items_center()
                                                                .bg(tab_bar_bg(cx))
                                                                .child(div().w(px(280.)).text_xs().child("名称"))
                                                                .child(div().w(px(90.)).text_xs().child("大小"))
                                                                .child(div().flex_1().text_xs().child("修改时间")),
                                                        )
                                                        .children(entries.into_iter().enumerate().map(|(i, e)| {
                                                            let path = e.path.clone();
                                                            let path2 = e.path.clone();
                                                            let on = selected.as_ref().map(|s| s == &e.path).unwrap_or(false);
                                                            let name = format!(
                                                                "{} {}",
                                                                if e.is_dir { "📁" } else { "📄" },
                                                                e.name
                                                            );
                                                            let size = yazi_remote::format_size(e.size, e.is_dir);
                                                            let mtime = e.mtime.clone();
                                                            div()
                                                                .id(format!("remote-row-{i}"))
                                                                .w_full()
                                                                .h(FILE_ROW_HEIGHT)
                                                                .px_2()
                                                                .flex()
                                                                .items_center()
                                                                .when(on, |d| d.bg(pane_selected_bg(cx)))
                                                                .hover(|s| s.bg(pane_hover_bg(cx)))
                                                                .child(div().w(px(280.)).text_xs().truncate().child(name))
                                                                .child(div().w(px(90.)).text_xs().child(size))
                                                                .child(div().flex_1().text_xs().text_color(cx.theme().muted_foreground).child(mtime))
                                                                .on_mouse_down(
                                                                    MouseButton::Left,
                                                                    cx.listener(move |this, _, _, cx| {
                                                                        this.remote_selected = Some(path.clone());
                                                                        cx.notify();
                                                                    }),
                                                                )
                                                                .on_double_click(cx.listener(move |this, _, _, cx| {
                                                                    this.remote_selected = Some(path2.clone());
                                                                    this.remote_enter_selected(cx);
                                                                }))
                                                        })),
                                                ),
                                        ),
                                )
                                .child(
                                    div()
                                        .px_2()
                                        .py_1()
                                        .border_t_1()
                                        .border_color(cx.theme().border)
                                        .text_xs()
                                        .text_color(cx.theme().muted_foreground)
                                        .child(status),
                                ),
                        ),
                )
            })

.when(self.bulk_rename_open, |el| {
                let pattern = self.bulk_rename_pattern.clone();
                let names: Vec<String> = self
                    .selected_paths(cx)
                    .iter()
                    .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
                    .collect();
                let preview = yazi_ops::preview_bulk_rename(&names, &pattern);
                el.child(
                    div()
                        .id("bulk-rename-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000088))
                        .child(
                            div()
                                .w(px(560.))
                                .max_h(px(520.))
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_3()
                                .rounded(px(0.))
                                .border_1()
                                .border_color(cx.theme().border)
                                .bg(pane_surface_bg(cx))
                                .child(div().text_sm().child("批量重命名"))
                                .child(div().text_xs().text_color(cx.theme().muted_foreground).child(
                                    format!("模式：{pattern}  （{{name}} {{stem}} {{ext}} {{index}}/{{i}} {{index:03}}）")
                                ))
                                .child(
                                    div()
                                        .flex()
                                        .flex_wrap()
                                        .gap_1()
                                        .children(
                                            [
                                                "{stem}_{i}.{ext}",
                                                "{stem}_{index:03}.{ext}",
                                                "{i}_{name}",
                                                "{stem}-copy.{ext}",
                                            ]
                                                .into_iter()
                                                .enumerate()
                                                .map(|(i, pat)| {
                                                    Button::new(format!("bulk-pat-{i}"))
                                                        .ghost()
                                                        .xsmall()
                                                        .label(pat)
                                                        .on_click(cx.listener(move |this, _, _, cx| {
                                                            this.bulk_rename_pattern = pat.to_string();
                                                            cx.notify();
                                                        }))
                                                }),
                                        ),
                                )
                                .child(
                                    div()
                                        .id("bulk-preview-table")
                                        .max_h(px(280.))
                                        .overflow_y_scrollbar()
                                        .flex()
                                        .flex_col()
                                        .gap_0()
                                        .border_1()
                                        .border_color(cx.theme().border)
                                        .child(
                                            div()
                                                .flex()
                                                .w_full()
                                                .px_2()
                                                .py_1()
                                                .bg(cx.theme().secondary)
                                                .child(div().w(px(240.)).text_xs().child("原名"))
                                                .child(div().flex_1().text_xs().child("新名")),
                                        )
                                        .children(preview.into_iter().enumerate().map(|(i, (old, newn))| {
                                            div()
                                                .id(format!("bulk-row-{i}"))
                                                .flex()
                                                .w_full()
                                                .px_2()
                                                .py_1()
                                                .border_t_1()
                                                .border_color(cx.theme().border)
                                                .child(
                                                    div()
                                                        .w(px(240.))
                                                        .text_xs()
                                                        .font_family(mono.clone())
                                                        .truncate()
                                                        .child(old),
                                                )
                                                .child(
                                                    div()
                                                        .flex_1()
                                                        .text_xs()
                                                        .font_family(mono.clone())
                                                        .truncate()
                                                        .child(newn),
                                                )
                                        })),
                                )
                                .when(names.is_empty(), |el| {
                                    el.child(
                                        div()
                                            .text_xs()
                                            .text_color(cx.theme().muted_foreground)
                                            .child("请先多选文件（空格 / 可视模式 / Shift+点击）"),
                                    )
                                })
                                .child(
                                    div()
                                        .flex()
                                        .gap_2()
                                        .child(
                                            Button::new("bulk-apply")
                                                .label("应用")
                                                .on_click(cx.listener(|this, _, _, cx| this.bulk_rename_apply(cx))),
                                        )
                                        .child(
                                            Button::new("bulk-cancel")
                                                .label("取消")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.bulk_rename_open = false;
                                                    cx.notify();
                                                })),
                                        ),
                                ),
                        ),
                )
            })
            .when(self.confirm_prompt.is_some(), |el| {
                let (title, body) = self
                    .confirm_prompt
                    .as_ref()
                    .map(|p| (p.title.to_string(), p.body.to_string()))
                    .unwrap_or_default();
                el.child(
                    div()
                        .id("confirm-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000088))
                        .child(
                            div()
                                .w(px(420.))
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_4()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(cx.theme().border)
                                .bg(pane_surface_bg(cx))
                                .child(div().text_sm().child(title))
                                .child(div().text_xs().text_color(cx.theme().muted_foreground).child(body))
                                .child(
                                    div()
                                        .flex()
                                        .gap_2()
                                        .child(
                                            Button::new("confirm-yes")
                                                .label("确定")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.resolve_confirm(true, cx)
                                                })),
                                        )
                                        .child(
                                            Button::new("confirm-no")
                                                .label("取消")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.resolve_confirm(false, cx)
                                                })),
                                        ),
                                ),
                        ),
                )
            })
            .when(self.pick_prompt.is_some(), |el| {
                let (title, items, index) = self
                    .pick_prompt
                    .as_ref()
                    .map(|p| (p.title.to_string(), p.items.clone(), p.index))
                    .unwrap_or_else(|| (String::new(), Vec::new(), 0));
                let rows: Vec<_> = items
                    .iter()
                    .enumerate()
                    .take(40)
                    .map(|(i, it)| {
                        let selected = i == index;
                        div()
                            .id(format!("pick-row-{i}"))
                            .w_full()
                            .px_2()
                            .py_1()
                            .when(selected, |d| d.bg(pane_selected_bg(cx)))
                            .child(div().text_xs().child(it.to_string()))
                    })
                    .collect();
                el.child(
                    div()
                        .id("pick-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000088))
                        .child(
                            div()
                                .w(px(480.))
                                .max_h(px(420.))
                                .overflow_y_scrollbar()
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_4()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(rgb(0x38bdf8))
                                .bg(pane_surface_bg(cx))
                                .child(div().text_sm().child(title))
                                .children(rows)
                                .child(
                                    div()
                                        .flex()
                                        .gap_2()
                                        .child(
                                            Button::new("pick-ok")
                                                .label("跳转")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.activate_pick(cx)
                                                })),
                                        )
                                        .child(
                                            Button::new("pick-cancel")
                                                .label("取消")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.pick_prompt = None;
                                                    cx.notify();
                                                })),
                                        ),
                                ),
                        ),
                )
            })
            .when(self.quick_look_open, |el| {
                let path_s = self
                    .selected_path(cx)
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let muted = cx.theme().muted_foreground;
                let mono = cx.theme().mono_font_family.clone();
                let body = if path_s.is_empty() {
                    "未选中文件".to_string()
                } else {
                    let path = PathBuf::from(&path_s);
                    let class = yazi_preview::classify_name(&path_s);
                    match class {
                        yazi_preview::PreviewClass::Text => {
                            yazi_preview::read_text_preview(&path, yazi_preview::MAX_TEXT_BYTES)
                                .map(|(t, trunc)| if trunc { format!("{t}\n…") } else { t })
                                .unwrap_or_else(|e| e)
                        }
                        yazi_preview::PreviewClass::Image => {
                            if yazi_preview::image_exceeds_bound(&path) {
                                yazi_preview::image_bound_message(&path)
                            } else {
                                format!("图片 · {}\n（完整渲染见右侧预览栏）", path_s)
                            }
                        }
                        yazi_preview::PreviewClass::Pdf => {
                            yazi_preview::read_pdf_summary_for_preview(&path, false)
                                .unwrap_or_else(|e| e)
                        }
                        yazi_preview::PreviewClass::Video => {
                            yazi_preview::read_video_summary_for_preview(&path, false)
                                .unwrap_or_else(|e| e)
                        }
                        yazi_preview::PreviewClass::Font => {
                            yazi_preview::read_font_summary(&path).unwrap_or_else(|e| e)
                        }
                        _ => format!("快速预览 · {:?}\n{path_s}", class),
                    }
                };
                el.child(
                    div()
                        .id("quick-look-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000099))
                        .on_mouse_down(
                            MouseButton::Left,
                            cx.listener(|this, _, _, cx| {
                                this.quick_look_open = false;
                                cx.notify();
                            }),
                        )
                        .child(
                            div()
                                .id("quick-look-panel")
                                .w(px(560.))
                                .max_h(px(480.))
                                .overflow_y_scrollbar()
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_4()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(rgb(0xf59e0b))
                                .bg(pane_surface_bg(cx))
                                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                .child(div().text_sm().child("快速预览 · Esc / 点击外部关闭"))
                                .child(div().text_xs().text_color(muted).child(path_s))
                                .child(
                                    div()
                                        .text_xs()
                                        .font_family(mono)
                                        .child(body),
                                ),
                        ),
                )
            })
            .when(self.help_open, |el| {
                let rows: &[(&str, &str)] = &[
                    ("j / k · ↑/↓", "上下移动"),
                    ("Shift+↑/↓", "可视范围扩展"),
                    ("h / l", "上级 / 进入"),
                    ("Space", "切换选中"),
                    ("v", "可视模式"),
                    ("y / x / p", "复制 / 剪切 / 粘贴"),
                    ("d / Delete", "删除到应用回收站"),
                    ("Shift+Delete", "永久删除"),
                    ("/ · Ctrl+G", "过滤"),
                    ("? · n/N · F3", "查找 / 下一个 / 上一个"),
                    ("1-9", "切换页签"),
                    ("{ } · Ctrl+Shift+PgUp/Dn", "交换页签"),
                    ("Ctrl+Shift+C", "复制完整路径"),
                    ("_", "相对符号链接"),
                    ("Shift+A", "批量新建"),
                    ("Ctrl+Shift+E", "解压 zip"),
                    ("Ctrl+Shift+B", "清空回收站"),
                    ("F1 · Ctrl+/", "本帮助"),
                    ("Ctrl+Shift+P", "快速预览 Quick Look"),
                    ("z", "zoxide 常用目录"),
                    (";", "which-key"),
                    ("Ctrl+Shift+T", "任务面板"),
                ];
                let chips: Vec<_> = rows
                    .iter()
                    .enumerate()
                    .map(|(i, (k, v))| {
                        div()
                            .id(format!("help-row-{i}"))
                            .w_full()
                            .flex()
                            .gap_3()
                            .child(
                                div()
                                    .w(px(220.))
                                    .text_sm()
                                    .font_family(cx.theme().mono_font_family.clone())
                                    .child((*k).to_string()),
                            )
                            .child(div().text_sm().text_color(cx.theme().muted_foreground).child((*v).to_string()))
                    })
                    .collect();
                el.child(
                    div()
                        .id("help-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000088))
                        .on_mouse_down(
                            MouseButton::Left,
                            cx.listener(|this, _, _, cx| {
                                this.help_open = false;
                                cx.notify();
                            }),
                        )
                        .child(
                            div()
                                .id("help-panel")
                                .w(px(520.))
                                .max_h(px(520.))
                                .overflow_y_scrollbar()
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_4()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(rgb(0x38bdf8))
                                .bg(pane_surface_bg(cx))
                                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                                .child(div().text_sm().child("快捷键帮助 · Esc / F1 关闭"))
                                .children(chips)
                                .child(
                                    Button::new("help-close")
                                        .label("关闭")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.help_open = false;
                                            cx.notify();
                                        })),
                                ),
                        ),
                )
            })
            .when(self.bulk_create_open, |el| {
                let draft = self.bulk_create_draft.clone();
                let title = if self.bulk_create_is_dir {
                    "批量新建文件夹"
                } else {
                    "批量新建文件"
                };
                el.child(
                    div()
                        .id("bulk-create-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000088))
                        .child(
                            div()
                                .w(px(420.))
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_4()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(cx.theme().border)
                                .bg(pane_surface_bg(cx))
                                .child(div().text_sm().child(title))
                                .child(
                                    div()
                                        .text_xs()
                                        .text_color(cx.theme().muted_foreground)
                                        .child("输入数量（如 5）或每行一个名称，Enter 创建 · Esc 取消"),
                                )
                                .child(
                                    div()
                                        .min_h(px(80.))
                                        .w_full()
                                        .p_2()
                                        .border_1()
                                        .border_color(rgb(0x38bdf8))
                                        .font_family(cx.theme().mono_font_family.clone())
                                        .child(if draft.is_empty() {
                                            "（等待输入…）".to_string()
                                        } else {
                                            draft
                                        }),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .gap_2()
                                        .child(
                                            Button::new("bulk-create-files")
                                                .label("模式:文件")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.bulk_create_is_dir = false;
                                                    cx.notify();
                                                })),
                                        )
                                        .child(
                                            Button::new("bulk-create-dirs")
                                                .label("模式:文件夹")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.bulk_create_is_dir = true;
                                                    cx.notify();
                                                })),
                                        )
                                        .child(
                                            Button::new("bulk-create-ok")
                                                .label("创建")
                                                .on_click(cx.listener(|this, _, window, cx| {
                                                    this.apply_bulk_create(window, cx);
                                                })),
                                        )
                                        .child(
                                            Button::new("bulk-create-cancel")
                                                .label("取消")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.bulk_create_open = false;
                                                    this.bulk_create_draft.clear();
                                                    cx.notify();
                                                })),
                                        ),
                                ),
                        ),
                )
            })
            .when(self.conflict_prompt.is_some(), |el| {
                let names = self
                    .conflict_prompt
                    .as_ref()
                    .map(|p| p.colliding.join(", "))
                    .unwrap_or_default();
                el.child(
                    div()
                        .id("conflict-overlay")
                        .absolute()
                        .inset_0()
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000088))
                        .child(
                            div()
                                .w(px(440.))
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_4()
                                .rounded(px(12.))
                                .border_1()
                                .border_color(cx.theme().border)
                                .bg(pane_surface_bg(cx))
                                .child(div().text_sm().child(format!("粘贴冲突：{names}")))
                                .child(div().text_xs().text_color(cx.theme().muted_foreground).child("默认：重命名"))
                                .child(
                                    div()
                                        .flex()
                                        .gap_2()
                                        .child(
                                            Button::new("conflict-skip")
                                                .label("跳过")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.resolve_paste_conflict(PasteConflictPolicy::Skip, cx)
                                                })),
                                        )
                                        .child(
                                            Button::new("conflict-overwrite")
                                                .label("覆盖")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.resolve_paste_conflict(PasteConflictPolicy::Overwrite, cx)
                                                })),
                                        )
                                        .child(
                                            Button::new("conflict-rename")
                                                .label("重命名（默认）")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.resolve_paste_conflict(PasteConflictPolicy::Rename, cx)
                                                })),
                                        )
                                        .child(
                                            Button::new("conflict-cancel")
                                                .label("取消")
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.conflict_prompt = None;
                                                    cx.notify();
                                                })),
                                        ),
                                ),
                        ),
                )
            })
            

            .when({
                let n = self.search_input.read(cx).value();
                self.search_hits_open && !n.trim().is_empty()
            }, |el| {
                let needle = self.search_input.read(cx).value().to_string();
                let hits = self.search_hits.clone();
                let muted = cx.theme().muted_foreground;
                let hit_count = hits.len();
                let search_busy = self.search_busy;
                let truncated = hit_count >= yazi_search::MAX_RESULTS;
                let hit_rows: Vec<_> = hits
                    .into_iter()
                    .enumerate()
                    .take(120)
                    .map(|(i, hit)| {
                        let path_click = hit.path.clone();
                        let is_dir = hit.is_directory;
                        let name = hit.display_name.clone();
                        let path_s = hit.path.to_string_lossy().to_string();
                        let needle = needle.clone();
                        div()
                            .id(format!("search-hit-{i}"))
                            .w_full()
                            .flex_shrink_0()
                            .px_2()
                            .py_1()
                            .rounded(px(4.))
                            .hover(|s| s.bg(pane_hover_bg(cx)))
                            .cursor_pointer()
                            .flex()
                            .items_start()
                            .gap_2()
                            .child(
                                div()
                                    .pt(px(2.))
                                    .text_sm()
                                    .child(if is_dir { "📁" } else { "📄" }),
                            )
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .flex()
                                    .flex_col()
                                    .gap_0()
                                    .child(
                                        div()
                                            .text_sm()
                                            .truncate()
                                            .child(highlight_keyword_spans(&name, &needle)),
                                    )
                                    .child(
                                        div()
                                            .text_xs()
                                            .text_color(muted)
                                            .truncate()
                                            .child(path_s),
                                    ),
                            )
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.navigate_search_hit(path_click.clone(), is_dir, cx);
                            }))
                    })
                    .collect();
                // Right-aligned under search; only the panel captures clicks (no dismiss-on-outside).
                // Scroll pattern matches gpui Scrollable FlexItemScrollableTest:
                // fixed-h column → header flex_shrink_0 → body flex_1 + overflow_y_scrollbar,
                // each row flex_shrink_0. occlude() so wheel hits us, not the pane behind.
                el.child(
                    div()
                        .id("search-hits-layer")
                        .absolute()
                        .top(CHROME_TITLE_HEIGHT + CHROME_TOOLBAR_HEIGHT)
                        .right(px(8.))
                        .child(
                            div()
                                .id("search-hits-popover")
                                .w(px(360.))
                                .h(px(340.))
                                .flex()
                                .flex_col()
                                .flex_shrink_0()
                                .gap_0()
                                .rounded(px(4.))
                                .border_1()
                                .border_color(cx.theme().border)
                                .bg(pane_surface_bg(cx))
                                .on_mouse_down(
                                    MouseButton::Left,
                                    cx.listener(|_, _, _, cx| {
                                        cx.stop_propagation();
                                    }),
                                )
                                .child(
                                    div()
                                        .flex_shrink_0()
                                        .flex()
                                        .items_center()
                                        .justify_between()
                                        .px_2()
                                        .py_1()
                                        .border_b_1()
                                        .border_color(cx.theme().border)
                                        .child(div().text_sm().child({
                                            if search_busy {
                                                format!("搜索中… {hit_count}")
                                            } else if truncated {
                                                format!("结果 {hit_count}+")
                                            } else {
                                                format!("结果 {hit_count}")
                                            }
                                        }))
                                        .child(
                                            Button::new("search-hits-close")
                                                .ghost()
                                                .xsmall()
                                                .icon(IconName::Close)
                                                .on_click(cx.listener(|this, _, _, cx| {
                                                    this.search_hits_open = false;
                                                    cx.notify();
                                                })),
                                        ),
                                )
                                .child(
                                    div()
                                        .id("search-hits-scroll")
                                        .flex_1()
                                        .min_h_0()
                                        .w_full()
                                        .overflow_y_scrollbar()
                                        .flex()
                                        .flex_col()
                                        .when(hit_count == 0, |d| {
                                            d.child(
                                                div()
                                                    .px_2()
                                                    .py_2()
                                                    .flex_shrink_0()
                                                    .text_sm()
                                                    .text_color(muted)
                                                    .child(if search_busy {
                                                        "搜索中…"
                                                    } else {
                                                        "无结果"
                                                    }),
                                            )
                                        })
                                        .children(hit_rows),
                                ),
                        ),
                )
            })
            .children(sheet_layer)
            .children(dialog_layer)
            .children(notification_layer)
    }
}



fn app_trash_root_local() -> Result<PathBuf, String> {
    let base = std::env::temp_dir().join("duckcommander-app-trash");
    std::fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    Ok(base)
}

fn copy_dir_recursive_local(src: &PathBuf, dest: &PathBuf) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for ent in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let ent = ent.map_err(|e| e.to_string())?;
        let to = dest.join(ent.file_name());
        if ent.path().is_dir() {
            copy_dir_recursive_local(&ent.path(), &to)?;
        } else {
            std::fs::copy(ent.path(), &to).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Soft-delete into app trash (undoable). Deploy-safe (lives in main.rs).
fn recycle_path_local(path: &PathBuf) -> Result<PathBuf, String> {
    if !path.exists() {
        return Err("路径不存在".into());
    }
    let trash_root = app_trash_root_local()?;
    let id = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let slot = trash_root.join(&id);
    std::fs::create_dir_all(&slot).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| std::ffi::OsString::from("item"));
    let staged = slot.join(&name);
    std::fs::rename(path, &staged).or_else(|_| {
        if path.is_dir() {
            copy_dir_recursive_local(path, &staged)?;
            std::fs::remove_dir_all(path).map_err(|e| e.to_string())?;
        } else {
            std::fs::copy(path, &staged).map_err(|e| e.to_string())?;
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        Ok::<(), String>(())
    })?;
    let meta = slot.join("original_path.txt");
    let _ = std::fs::write(&meta, path.to_string_lossy().as_bytes());
    Ok(staged)
}

fn restore_from_trash_local(staged: &PathBuf, original: &PathBuf) -> Result<(), String> {
    if let Some(parent) = original.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if original.exists() {
        return Err(format!("目标已存在: {}", original.display()));
    }
    std::fs::rename(staged, original).or_else(|_| {
        if staged.is_dir() {
            copy_dir_recursive_local(staged, original)?;
            std::fs::remove_dir_all(staged).map_err(|e| e.to_string())?;
        } else {
            std::fs::copy(staged, original).map_err(|e| e.to_string())?;
            std::fs::remove_file(staged).map_err(|e| e.to_string())?;
        }
        Ok::<(), String>(())
    })?;
    if let Some(slot) = staged.parent() {
        let _ = std::fs::remove_dir_all(slot);
    }
    Ok(())
}

/// Flatten search hits into an indented tree (ancestors included) for the dropdown.
fn search_hit_tree_rows(
    hits: &[yazi_search::SearchHit],
    root: Option<&Path>,
) -> Vec<(u32, String, PathBuf, bool)> {
    use std::collections::BTreeMap;
    let mut map: BTreeMap<String, (PathBuf, bool)> = BTreeMap::new();
    let root_s = root.map(|r| {
        r.to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .replace('/', "\\")
    });

    for h in hits {
        let full = h.path.to_string_lossy().replace('/', "\\");
        let rel = if let Some(ref rs) = root_s {
            if let Some(rest) = full.strip_prefix(rs) {
                rest.trim_start_matches('\\').to_string()
            } else {
                full.clone()
            }
        } else {
            full.clone()
        };
        if rel.is_empty() {
            continue;
        }
        let parts: Vec<&str> = rel.split('\\').filter(|p| !p.is_empty()).collect();
        let mut acc_rel = String::new();
        let mut acc_full = if let Some(ref rs) = root_s {
            rs.clone()
        } else {
            String::new()
        };
        for (i, part) in parts.iter().enumerate() {
            if !acc_rel.is_empty() {
                acc_rel.push('\\');
            }
            acc_rel.push_str(part);
            if acc_full.is_empty() {
                acc_full = (*part).to_string();
            } else if acc_full.ends_with(':') {
                acc_full.push('\\');
                acc_full.push_str(part);
            } else {
                acc_full.push('\\');
                acc_full.push_str(part);
            }
            let is_last = i + 1 == parts.len();
            let is_dir = if is_last { h.is_directory } else { true };
            map.entry(acc_rel.clone())
                .and_modify(|e| {
                    if is_dir {
                        e.1 = true;
                    }
                })
                .or_insert((PathBuf::from(&acc_full), is_dir));
        }
    }

    let mut rows = Vec::new();
    for (rel, (full, is_dir)) in map {
        let depth = if rel.is_empty() {
            0
        } else {
            rel.matches('\\').count() as u32
        };
        let name = rel
            .rsplit('\\')
            .next()
            .unwrap_or(rel.as_str())
            .to_string();
        rows.push((depth, name, full, is_dir));
    }
    rows
}

fn highlight_keyword_spans(name: &str, needle: &str) -> AnyElement {
    let needle = needle.trim();
    if needle.is_empty() {
        return div().child(name.to_string()).into_any_element();
    }
    let lower = name.to_ascii_lowercase();
    let needle_l = needle.to_ascii_lowercase();
    let mut row = div().flex().flex_wrap().items_center();
    let mut rest = name;
    let mut rest_l = lower.as_str();
    while let Some(pos) = rest_l.find(&needle_l) {
        let (before, after) = rest.split_at(pos);
        if !before.is_empty() {
            row = row.child(div().child(before.to_string()));
        }
        let match_len = needle_l.len().min(after.len());
        let matched = &after[..match_len];
        let tail = &after[match_len..];
        // Light gray bg + normal foreground (readable; not accent/near-white).
        row = row.child(
            div()
                .bg(rgb(0xe8e8e8))
                .child(matched.to_string()),
        );
        rest = tail;
        rest_l = &rest_l[pos + needle_l.len()..];
    }
    if !rest.is_empty() {
        row = row.child(div().child(rest.to_string()));
    }
    row.into_any_element()
}

fn main() {
    let app = gpui_kit::application().with_assets(Assets);

    app.run(move |cx| {
        init(cx);
        open_new(cx, |_, _, _| {}).detach();
    });
}
