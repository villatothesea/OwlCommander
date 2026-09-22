//! DuckCommander — file manager UI (GPUI dock step1 wire).
//! Official product name: DuckCommander (deploy as DuckCommander.exe).
//! Left/right docks under toolbar; center has workspace tabs + two panes.
//! Path bar: tab_bar gray; root `>` drive picker (no 50px slot). UI 14px mono.
//! Left dock: 收藏 only. Right dock tabs: 预览 / 父级 / 磁盘.

mod win_shell_icon;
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
mod session;
mod fs_watch;
mod win_dir_watch;
mod ui_float_win;
mod app_settings;

use anyhow::{Context as _, Result};
use gpui_kit::component::tab::{Tab, TabBar, TabVariant};
use gpui_kit::component::{
    ActiveTheme as _, Colorize as _, Icon, IconName, Root, Selectable as _, Sizable, Theme, ThemeMode, TitleBar,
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
    tooltip::Tooltip,
};
use gpui_kit::base::InteractiveElementExt as _;
use gpui_kit::prelude::FluentBuilder;
use gpui_kit::*;
use gpui_kit::MouseButton;
use gpui_kit::{Animation, MouseMoveEvent, MouseUpEvent, relative};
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

/// Light → black; dark → light gray (visible on dark chrome).
fn tab_underline_color(cx: &App) -> Hsla {
    if cx.theme().mode.is_dark() {
        rgb(0xd0d0d0).into()
    } else {
        rgb(0x000000).into()
    }
}

/// Tab / path / dock track gray — intentionally different from toolbar.
/// Toolbar uses `app_settings.colors.toolbar` (#f3f3f3 light / #252526 dark); do NOT force-merge.
/// Light #f5f5f5; dark #2a2a2a (explicitly a bit lighter than typical dark chrome).
fn tab_bar_bg(cx: &App) -> Hsla {
    if cx.theme().mode.is_dark() {
        rgb(0x2a2a2a).into()
    } else {
        rgb(0xf5f5f5).into()
    }
}

/// Pane / list row hover — light gray (never theme accent / secondary blue).
/// Light #f5f5f5; dark #2e2e2e (slightly lighter than typical dark chrome).
fn pane_hover_bg(cx: &App) -> Hsla {
    if cx.theme().mode.is_dark() {
        rgb(0x2e2e2e).into()
    } else {
        rgb(0xf5f5f5).into()
    }
}

/// Pane / list row selected — deeper gray than hover (all greys, no blue).
/// Light #e8e8e8 (noticeably darker than hover #f5f5f5); dark #454545 (above hover #2e2e2e).
fn pane_selected_bg(cx: &App) -> Hsla {
    if cx.theme().mode.is_dark() {
        rgb(0x454545).into()
    } else {
        rgb(0xe8e8e8).into()
    }
}

/// Breadcrumb / path-segment hover — white (light) / elevated gray (dark), like top tabs.
fn crumb_hover_bg(cx: &App) -> Hsla {
    if cx.theme().mode.is_dark() {
        rgb(0x3a3a3a).into()
    } else {
        rgb(0xffffff).into()
    }
}

/// Chrome bar hover (toolbar / titlebar glyphs on tab_bar grey) — white (light) / #3a3a3a (dark).
/// Distinct from pane_hover_bg (#f5f5f5) which equals tab_bar_bg and was invisible on the toolbar.
fn chrome_hover_bg(cx: &App) -> Hsla {
    if cx.theme().mode.is_dark() {
        rgb(0x3a3a3a).into()
    } else {
        rgb(0xffffff).into()
    }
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

/// Tabler outline pin (pinned.svg) — stroke currentColor; tinted red on pinned tabs.
const PINNED_SVG: &[u8] = br#"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="none" d="M0 0h24v24H0z" fill="none"/><path d="M9 4v6l-2 4v2h10v-2l-2 -4v-6"/><path d="M12 16l0 5"/><path d="M8 4l8 0"/></svg>"#;

const DUCK_TITLEBAR_DARK: &[u8] = &[
    0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0x00,0x00,0x00,0x0d,0x49,0x48,0x44,0x52,
    0x00,0x00,0x00,0x40,0x00,0x00,0x00,0x40,0x08,0x06,0x00,0x00,0x00,0xaa,0x69,0x71,
    0xde,0x00,0x00,0x0c,0x98,0x49,0x44,0x41,0x54,0x78,0xda,0xe5,0x5b,0x6b,0x6c,0x54,
    0x65,0x1a,0x7e,0xbe,0x73,0x4e,0x3b,0xbd,0x0c,0x74,0x5a,0x0a,0x2d,0x06,0x0b,0x58,
    0x50,0x5c,0x2a,0x15,0x84,0xc5,0x45,0x51,0x10,0x4c,0xb4,0x02,0xbb,0x45,0x8a,0xd7,
    0x44,0x4d,0xbc,0x90,0x28,0x84,0x35,0xc0,0xe2,0xfe,0x30,0x11,0xc1,0xc4,0x05,0xb9,
    0x28,0x65,0x63,0x96,0xb5,0x40,0xd9,0x80,0x46,0x14,0x15,0x0d,0xe0,0x8a,0xa1,0x80,
    0x16,0xab,0x44,0x44,0x69,0x50,0x8a,0x48,0x87,0x82,0x30,0x4c,0xaf,0xd3,0xce,0x9c,
    0xdb,0xb3,0x3f,0x66,0xce,0x61,0x2e,0x2d,0xbd,0x4e,0xa9,0xee,0x97,0x9c,0xb4,0x73,
    0xce,0x77,0xbe,0x73,0xde,0xfb,0xf3,0xbe,0xdf,0x7b,0x04,0xc2,0x86,0x2c,0xcb,0x00,
    0x00,0xc3,0x30,0x20,0x00,0xf0,0xf2,0x25,0xe2,0xb7,0x39,0x44,0xc4,0x0f,0x21,0x20,
    0x84,0x80,0x69,0x9a,0xf6,0x39,0xa5,0xad,0x3b,0xf9,0xdb,0x26,0x3c,0x5a,0x70,0xa2,
    0xad,0x09,0x4a,0x3b,0x37,0xfe,0x5e,0x46,0x9b,0x8c,0x90,0x7a,0x8b,0x78,0x21,0x44,
    0x5f,0x62,0x44,0x9b,0x0c,0x88,0x9b,0xe4,0x49,0xf6,0x35,0x6d,0x88,0x61,0x00,0x7f,
    0x6f,0x7a,0xdf,0x11,0x26,0x48,0x6d,0xba,0xcc,0xff,0x93,0x21,0xfd,0x4e,0x9d,0x5e,
    0x87,0xb5,0x40,0xea,0xb3,0x01,0x5c,0x08,0x1b,0x97,0xc4,0x5b,0x03,0xfa,0x94,0xf4,
    0x25,0x21,0x41,0x96,0x65,0x90,0x0c,0x02,0xb2,0xf8,0x46,0x0f,0xf6,0x19,0x0d,0x90,
    0xa4,0x20,0xe1,0x26,0x4d,0x18,0x86,0x81,0xcc,0xcc,0x4c,0x14,0x16,0x16,0x82,0x64,
    0xdc,0x43,0x28,0xad,0x43,0x96,0x65,0xca,0xb2,0xcc,0xf0,0x73,0xf1,0x3e,0x24,0x49,
    0x8a,0x78,0x66,0x4e,0x4e,0x0e,0x57,0xac,0x58,0x41,0xb7,0xdb,0x4d,0x92,0xbc,0xff,
    0xfe,0xd9,0xf6,0xbb,0x75,0xf7,0x59,0x42,0x08,0x4a,0x92,0x14,0x7d,0xfe,0xea,0x30,
    0x20,0x9a,0xf0,0x51,0xa3,0x46,0x71,0xf5,0xea,0xd5,0xac,0xad,0xad,0xa5,0x35,0x34,
    0x4d,0xe7,0x2f,0xa7,0x7f,0x61,0x66,0xe6,0x00,0x4a,0x92,0x44,0x21,0x44,0x9c,0x19,
    0x20,0xc5,0x9f,0x01,0xd1,0x84,0x8f,0x1e,0x3d,0x9a,0x1b,0x37,0x6e,0x64,0x73,0x73,
    0x73,0x18,0xe1,0x1a,0x49,0x52,0x55,0x83,0x7f,0x4b,0x4a,0x4a,0x7a,0x44,0x0b,0xda,
    0x65,0x40,0xf4,0xcb,0xc5,0x93,0xf0,0x71,0xe3,0xc6,0xb1,0xb4,0xb4,0x94,0x2d,0xfe,
    0x16,0x9b,0x70,0xbf,0x3f,0x40,0x55,0x0d,0xd0,0xef,0xf7,0xd3,0xe3,0xf1,0x50,0xd3,
    0x34,0xfa,0xfd,0x7e,0x92,0xe4,0x3d,0xf7,0xdc,0xd3,0x6d,0x26,0x5c,0x15,0x13,0x90,
    0x24,0x11,0xb1,0x66,0x7e,0x7e,0x3e,0x4b,0x4a,0x4a,0x6c,0x29,0xd3,0x24,0x55,0x55,
    0xa5,0x69,0x98,0x36,0x23,0xf6,0x97,0x95,0xb1,0xa8,0xa8,0x88,0xe1,0xa3,0xaa,0xaa,
    0x8a,0x69,0xae,0x34,0x0a,0x21,0xba,0x6c,0x0a,0xbd,0xca,0x00,0x21,0x04,0x95,0x28,
    0x1b,0xdf,0xf8,0xaf,0x8d,0x54,0x55,0xf5,0xb2,0xaa,0xab,0x1a,0x4d,0xc3,0xa4,0x61,
    0x18,0x34,0x4d,0xf2,0xbb,0x63,0xc7,0xb8,0x68,0xd1,0x22,0xde,0x7a,0xeb,0xad,0x4c,
    0x50,0x64,0xce,0x9f,0x3f,0x9f,0x1f,0x7d,0xf8,0x11,0x49,0xf2,0xc7,0x1f,0x7f,0x64,
    0x4a,0x6a,0x8a,0xbd,0x76,0x9f,0x65,0x40,0x34,0xe1,0x43,0x87,0x0e,0xe5,0xfa,0xf5,
    0xeb,0xe9,0xf3,0xf9,0x42,0x12,0x37,0xa9,0xa9,0x5a,0x88,0x68,0xd3,0x3e,0x74,0x5d,
    0xa7,0xd7,0xeb,0xe5,0xec,0x90,0xd7,0x57,0x64,0x99,0x43,0x87,0xe6,0xf0,0x9b,0xaf,
    0xbf,0x21,0x49,0xae,0x5c,0xb9,0x32,0x78,0x5e,0x51,0xe2,0xe9,0x03,0x64,0xca,0x52,
    0xd7,0x19,0x10,0xce,0xbc,0x8c,0x8c,0x0c,0x2e,0x5b,0xb6,0x8c,0x97,0x2e,0x5d,0x8a,
    0x94,0x78,0x18,0xd1,0xf6,0x61,0x98,0xb6,0x49,0x54,0x54,0x54,0xd8,0x6b,0x3c,0xfa,
    0xc8,0xa3,0xf6,0xbd,0x77,0xdf,0x7d,0x77,0x2f,0xf8,0x80,0x2e,0x46,0x81,0x70,0x07,
    0x27,0x2b,0x32,0x9f,0x7a,0xea,0x29,0x9e,0x3e,0x7d,0x3a,0xc2,0xab,0x87,0x13,0x4c,
    0x93,0x91,0x0c,0x08,0xcd,0x31,0x74,0x83,0xc5,0xc5,0xc5,0x7c,0xed,0xb5,0xd7,0x78,
    0xf0,0xe0,0x41,0x3e,0xf9,0xe4,0x93,0x6c,0x6a,0x6a,0xa2,0xdb,0xed,0x66,0xff,0xfe,
    0xfd,0xbb,0xa5,0xfe,0x71,0x61,0x80,0x10,0x22,0x42,0x25,0xa7,0x4f,0x9f,0xce,0xc3,
    0x87,0x0f,0x47,0x10,0x6e,0xe8,0x46,0xeb,0x52,0x37,0x83,0xb6,0xaf,0xeb,0x3a,0x35,
    0x4d,0xa3,0xae,0x69,0x34,0xf4,0x20,0x73,0xa2,0xc7,0xa6,0x4d,0x9b,0xe2,0x16,0x06,
    0x15,0x74,0x31,0x1f,0x96,0x65,0x19,0x86,0x61,0x40,0xd7,0x75,0xe4,0x8e,0x18,0x81,
    0x97,0x97,0x2d,0xc3,0x43,0x0f,0x3d,0x04,0x00,0xd0,0x34,0x1d,0xb2,0x2c,0x41,0x56,
    0xe4,0x98,0x4c,0xc3,0x30,0x0d,0x90,0x80,0x2c,0x09,0x48,0x52,0x6c,0xb2,0x73,0xfe,
    0xfc,0x79,0x54,0x56,0x56,0xe2,0xfb,0xef,0x7f,0xc0,0x89,0x13,0x95,0x38,0x75,0xea,
    0x67,0x94,0x7f,0xf9,0x85,0x0d,0x97,0x49,0x46,0x14,0x35,0x7b,0x1d,0x0a,0x0b,0x71,
    0x39,0xac,0x39,0x1c,0x0e,0x2e,0x5a,0xb4,0x88,0x5e,0xaf,0x97,0x24,0x6d,0x89,0x46,
    0x48,0x59,0x37,0xa8,0x69,0xda,0xe5,0xb0,0x17,0x36,0xea,0xeb,0xeb,0x79,0xf8,0xf0,
    0x61,0xae,0x5d,0xbb,0x8e,0x45,0x73,0xe6,0x30,0x37,0x37,0xb7,0xd5,0x67,0x0e,0x1d,
    0x9a,0xc3,0x24,0x87,0x23,0x46,0xf3,0x3a,0x6b,0x0e,0xad,0x69,0x40,0x44,0xf5,0x3b,
    0xbc,0x2c,0xde,0xde,0x98,0x32,0x65,0x0a,0x56,0xaf,0x5e,0x83,0xb1,0x63,0x6f,0x8e,
    0x90,0xba,0x10,0x22,0x4c,0x4a,0x02,0x8a,0x72,0x59,0xca,0x7e,0xbf,0x1f,0xc7,0x8f,
    0x1f,0xc7,0xbe,0xcf,0x3f,0xc7,0xa7,0x7b,0xf7,0xa2,0xbc,0xfc,0x4b,0x34,0x34,0x34,
    0xda,0xd7,0xb3,0xb3,0xb3,0x31,0x66,0x4c,0x3e,0xc6,0x8d,0x1b,0x8b,0xb1,0x63,0x6f,
    0xc6,0xc8,0x91,0xd7,0x63,0xf0,0x35,0xd7,0x20,0x3d,0xcd,0x85,0xaa,0x53,0x55,0x78,
    0x77,0xc7,0x0e,0xbc,0xff,0xde,0x7b,0xf8,0xf6,0xdb,0x6f,0x5b,0xad,0x7f,0xb7,0x97,
    0xd6,0xb6,0x56,0x16,0xef,0xb0,0x06,0x58,0x00,0x64,0xd8,0xb0,0x61,0xdc,0xba,0xf5,
    0x3f,0xb6,0x14,0x03,0x81,0x80,0x1d,0xd2,0x2c,0x7b,0x0e,0x1f,0x17,0x2e,0x5c,0xe0,
    0xbb,0x3b,0xde,0xe5,0x13,0x4f,0x3c,0xc1,0x9c,0x9c,0x6b,0x23,0xd6,0xbc,0xf1,0xc6,
    0x1b,0xf9,0xd4,0xd3,0x4f,0xb3,0xb4,0xb4,0x94,0x3f,0xfc,0x70,0x9c,0x4d,0x4d,0x3e,
    0xb6,0x36,0x4c,0x33,0xd2,0x31,0x54,0x54,0x54,0xf0,0x85,0x17,0x5e,0x60,0x5e,0x5e,
    0x1e,0x65,0x59,0xee,0xb0,0x26,0x74,0x09,0x07,0x88,0x30,0x4f,0x2f,0x84,0xe0,0xa4,
    0x3f,0x4d,0xe2,0xbe,0x7d,0xfb,0xd8,0xe4,0xf3,0x45,0x24,0x2d,0xe1,0xc3,0xe3,0xf1,
    0x70,0xfb,0xf6,0xed,0x9c,0x5b,0x34,0x97,0x4e,0xa7,0xd3,0x5e,0x6b,0x40,0xc6,0x00,
    0x16,0xcd,0x2d,0xe2,0xc6,0x8d,0xff,0x66,0xd5,0xc9,0x93,0xec,0xec,0x68,0x6e,0x6e,
    0x66,0x5d,0x6d,0x1d,0x7f,0xfd,0xf5,0x57,0x1e,0xfb,0xfe,0x18,0x57,0xbc,0xf2,0x0a,
    0x9d,0x4e,0x67,0x87,0xd1,0x61,0xe7,0x4d,0xe0,0x0a,0x7a,0x35,0x72,0xe4,0x48,0x3c,
    0xf8,0xe0,0x83,0x28,0x2a,0x9a,0x8b,0x9b,0x6e,0xca,0x03,0x00,0xec,0xdf,0xbf,0x1f,
    0xdb,0xb7,0x6d,0xc3,0xbb,0x3b,0x76,0xc0,0xe3,0xf1,0x00,0x00,0x86,0x0c,0x19,0x82,
    0x59,0xb3,0x66,0xa1,0xb0,0xb0,0x10,0x13,0x26,0x4c,0x40,0x5a,0x5a,0x1a,0x00,0xc0,
    0xd7,0xdc,0x8c,0x2f,0x0e,0x1d,0x42,0xcd,0xd9,0xb3,0x38,0x77,0xfe,0x3c,0xbc,0xb5,
    0x5e,0xf8,0x9a,0x7c,0xf0,0xf9,0x7c,0xf0,0xfb,0xfd,0x68,0x69,0x69,0x41,0x20,0x10,
    0x80,0xae,0xeb,0x30,0x0d,0x1d,0xcd,0x2d,0x2d,0x68,0x6c,0x6c,0x42,0x6d,0x6d,0x2d,
    0xbc,0x97,0x2e,0x21,0xa0,0xaa,0x5d,0xaa,0x32,0x45,0x9b,0x40,0xa7,0x7d,0x80,0x24,
    0x05,0x6b,0x28,0xd6,0x22,0x09,0x09,0x0a,0xa6,0x4d,0x9b,0x06,0xaf,0xb7,0x16,0x5f,
    0x7d,0xf5,0x15,0x00,0x20,0x25,0x25,0x05,0xb3,0x67,0xcf,0xc6,0x23,0x8f,0x3e,0x8a,
    0xdb,0x6f,0x9b,0x0c,0xa7,0x33,0x25,0x66,0x1d,0x55,0x55,0x71,0xe6,0xcc,0x19,0x5c,
    0xb8,0x70,0x01,0x1e,0x8f,0x07,0x6e,0xb7,0x1b,0x67,0xce,0x9c,0x81,0xdb,0xed,0x86,
    0xdb,0xed,0xc6,0xc5,0x8b,0x17,0x71,0xd1,0x73,0x11,0xde,0x4b,0xde,0x56,0xdf,0x47,
    0x08,0x01,0x49,0x08,0x18,0x9d,0x88,0x08,0x3d,0xc2,0x80,0x70,0x46,0x48,0x92,0x04,
    0x5d,0xd7,0xed,0x73,0x59,0x83,0xb2,0xb0,0xf4,0xef,0x4b,0x31,0xbb,0x70,0x36,0x72,
    0x72,0x72,0x82,0x8c,0x32,0x00,0x4d,0x53,0xe1,0x48,0x4a,0x04,0x00,0x94,0x95,0x95,
    0xa1,0xb8,0xb8,0x18,0xf5,0xf5,0xf5,0x48,0x4f,0x4f,0x87,0xc3,0xe1,0x40,0x6a,0x6a,
    0x2a,0xfa,0xf7,0xef,0x8f,0x94,0xd4,0x54,0xf4,0x73,0x3a,0x91,0xe6,0x4a,0x83,0xd3,
    0xd9,0x0f,0x49,0x0e,0x07,0x24,0x49,0x42,0x53,0x53,0x50,0xf2,0xe7,0xce,0x9d,0xc3,
    0xba,0x75,0xeb,0xd0,0xd0,0xd0,0xd0,0xa5,0xbd,0x86,0x76,0x9d,0xa0,0xd4,0x05,0x24,
    0x28,0x84,0x60,0x62,0x62,0x22,0x25,0x49,0xb2,0x13,0x17,0x92,0x54,0x03,0x01,0x06,
    0x02,0x01,0xfb,0xf7,0x81,0x03,0x07,0x6d,0x38,0xdb,0xb9,0xf5,0x41,0x97,0xcb,0xc5,
    0x1b,0x46,0xdd,0xc0,0x3b,0xef,0xbc,0x93,0xfd,0xfa,0x39,0xbb,0x8c,0x08,0xe3,0x02,
    0x85,0xad,0xf9,0x33,0x66,0xcc,0xb4,0xa3,0x82,0x1e,0xe6,0x14,0xcb,0xcb,0xcb,0x39,
    0x6d,0xda,0x34,0x02,0x60,0x62,0x62,0x22,0x1f,0x7f,0xfc,0x71,0x6e,0xde,0xbc,0x99,
    0x83,0x06,0x0e,0xa4,0x2c,0xcb,0x54,0x14,0x25,0xf6,0x08,0x9d,0x17,0x42,0x30,0x37,
    0x77,0x04,0xb3,0xb3,0xb3,0x7b,0x2c,0x43,0xed,0xd1,0x6c,0xd0,0xf2,0xbe,0x0e,0x87,
    0x83,0x47,0xbf,0x3d,0x4a,0xd3,0x0c,0x26,0x35,0x86,0x61,0xf0,0xeb,0xaf,0xbf,0xe6,
    0x9c,0x39,0x73,0x38,0x60,0xc0,0x00,0x4e,0x9b,0x3e,0x9d,0xa5,0xa5,0xa5,0xbc,0x78,
    0xf1,0xa2,0xcd,0x98,0xbb,0xa6,0xdd,0x15,0x01,0xaa,0x62,0xf2,0x0b,0x39,0xf8,0xa2,
    0x87,0x0e,0x1d,0xe2,0xdb,0x6f,0xbf,0x6d,0x03,0xaf,0x38,0xe7,0x02,0x9d,0xab,0x08,
    0x59,0x73,0x0b,0xff,0x52,0x18,0x2a,0x61,0xa9,0x34,0x4d,0x93,0x6e,0x77,0x35,0xe7,
    0xce,0x9d,0xcb,0x95,0x2b,0x57,0xb2,0xba,0xba,0x3a,0x22,0x94,0xb5,0xb4,0xf8,0xa9,
    0xeb,0x3a,0x97,0xbd,0xbc,0x8c,0x00,0x98,0xd0,0x4a,0x7a,0x2b,0x49,0x12,0x65,0x49,
    0xe2,0xe0,0xc1,0x83,0xd9,0xd8,0xd8,0x48,0x9f,0xcf,0xc7,0xeb,0x72,0xaf,0x0b,0xce,
    0x4f,0x48,0xe8,0x3b,0xc9,0x90,0xb5,0xd8,0xce,0xf7,0x77,0xda,0xd2,0x0f,0xaf,0xe9,
    0xd9,0x38,0x21,0x04,0x90,0x2c,0xa8,0x4c,0x92,0xdf,0x1d,0xfd,0x2e,0x46,0xf3,0x14,
    0xe5,0xf2,0x5f,0x00,0x5c,0xfa,0xb7,0xa5,0x24,0x49,0x5d,0xd3,0x79,0xe4,0xc8,0x11,
    0x0e,0x19,0x32,0x24,0x62,0x7e,0x4f,0x40,0xe1,0x2e,0x9b,0x80,0xf5,0xf0,0x81,0x03,
    0x07,0xf2,0x92,0xe7,0x92,0x9d,0x0b,0x58,0xd9,0x9c,0x61,0x18,0x54,0x55,0x35,0xa6,
    0xf0,0x61,0x21,0x46,0x92,0x5c,0xb3,0x66,0x0d,0x93,0x93,0x93,0x5b,0x5d,0xff,0xbe,
    0xfb,0x66,0xb0,0xa1,0xa1,0x21,0xb8,0x66,0x68,0x9c,0x3a,0x75,0x8a,0x33,0x66,0xce,
    0x8c,0xd1,0x42,0x45,0x51,0x28,0xcb,0x72,0xbb,0x95,0xe3,0x1e,0xc9,0x05,0xac,0x1b,
    0xac,0x6c,0x70,0xd6,0xcc,0x3f,0xe3,0x83,0x0f,0x77,0x42,0xd3,0x34,0x24,0x28,0x4a,
    0x58,0x27,0x82,0x08,0x85,0x18,0x5e,0x31,0x2c,0x9d,0x3c,0x79,0x12,0xc7,0x2b,0x2b,
    0xd1,0x50,0x5f,0x0f,0xc3,0x30,0x91,0x9c,0x9c,0x84,0xdc,0xdc,0x5c,0xdc,0x72,0xcb,
    0x2d,0x21,0xbc,0x41,0xec,0xdd,0xbb,0x1b,0xd7,0x0e,0xc9,0xc1,0xe8,0xbc,0xd1,0x00,
    0x80,0x5d,0xbb,0x76,0xa1,0xb8,0xb8,0x18,0x65,0x65,0x65,0x68,0x6e,0x6e,0x6e,0x35,
    0x44,0x9b,0xa6,0x19,0x83,0xe3,0xba,0x95,0x0b,0xb4,0x65,0xff,0xcf,0xff,0xf5,0x79,
    0x6e,0xde,0xbc,0x99,0xcd,0xbe,0x66,0x1a,0x86,0xd9,0x66,0xe1,0x23,0xa6,0x08,0x62,
    0x9a,0x11,0xd1,0x22,0x7a,0x18,0x86,0x61,0x9b,0xd2,0x86,0x0d,0x1b,0x38,0x76,0xdc,
    0x58,0x56,0x55,0x55,0xc5,0x68,0xc4,0xd6,0xad,0x5b,0xf9,0xdc,0x73,0xcf,0x71,0xca,
    0x94,0x29,0x1c,0x39,0x72,0x24,0x13,0x12,0x13,0x7a,0x2f,0x0a,0x28,0x8a,0xc2,0x8c,
    0x8c,0x0c,0x2e,0x98,0xbf,0x20,0xc2,0x09,0x5e,0x89,0xe8,0x98,0xa2,0x88,0x95,0x2e,
    0xab,0x1a,0x55,0x55,0xa5,0xdf,0xef,0x0f,0x86,0x52,0x5d,0xa7,0xae,0xeb,0x34,0xf4,
    0x20,0xc1,0xb5,0xb5,0xb5,0xac,0xaf,0x6f,0x08,0xfa,0x1a,0x55,0xa3,0xa6,0xeb,0xad,
    0xe6,0x0a,0x95,0x95,0x95,0x9c,0x3a,0x75,0x8a,0xed,0xd4,0x3b,0x57,0x10,0x61,0xc7,
    0x8b,0x22,0x16,0x24,0xf6,0x7a,0xbd,0xc8,0xcf,0x1f,0x13,0x54,0xb9,0xa8,0x3d,0xbc,
    0xb6,0xd4,0x5f,0x40,0x04,0xaf,0x09,0x40,0x48,0x02,0x32,0xe4,0x2b,0xb6,0xd1,0x90,
    0x80,0xcb,0xe5,0x02,0x09,0x18,0x86,0x0e,0x08,0x80,0xa6,0x09,0xd5,0x34,0xc0,0x50,
    0xda,0xed,0x48,0x74,0x20,0x39,0x39,0x19,0xa3,0x46,0x8d,0x42,0x56,0x56,0xb6,0xa5,
    0xf3,0xed,0xd2,0xd1,0xe5,0x8a,0x90,0x69,0x9a,0x90,0x24,0x09,0x8a,0xa2,0xe0,0xe6,
    0x9b,0xc7,0x86,0x60,0xb1,0x01,0x52,0x87,0x2c,0xcb,0x6d,0x12,0x63,0x13,0x1f,0xde,
    0x8a,0x16,0x82,0xb4,0x8d,0x8d,0x8d,0x38,0x7d,0xfa,0x34,0x5a,0x5a,0x5a,0x20,0x2b,
    0x0a,0xfa,0x39,0x9d,0x70,0xb9,0x5c,0x48,0x49,0x49,0x81,0xd3,0xe9,0x84,0x10,0x02,
    0x8a,0xd2,0x7a,0x5f,0x57,0x5d,0x5d,0x1d,0xca,0xcb,0xcb,0xb1,0x76,0xed,0x3a,0xec,
    0xd9,0xb3,0x1b,0x42,0x88,0x0e,0x41,0x7a,0xa5,0x73,0x58,0x3a,0x28,0x8d,0xe4,0xe4,
    0x64,0xe4,0xe4,0xe4,0xe0,0xc4,0x89,0x13,0x00,0x80,0x0d,0xff,0xdc,0x80,0x85,0x0b,
    0x17,0x22,0x2f,0x2f,0xcf,0x9e,0xab,0xeb,0x7a,0x50,0xba,0x42,0xb6,0x09,0x8e,0x20,
    0x3e,0x4c,0xe3,0x2c,0xe7,0xf4,0xce,0x3b,0xef,0x60,0xe1,0xc2,0x85,0xf0,0xf9,0x7c,
    0xa1,0x44,0x2b,0x01,0xa9,0xa9,0xa9,0x70,0x3a,0x9d,0xc8,0xcc,0x1c,0x80,0xec,0xec,
    0xc1,0x70,0xb9,0x5c,0x21,0xa6,0x24,0x43,0xd3,0x74,0x78,0xbd,0x5e,0x9c,0x75,0xbb,
    0xf1,0xe3,0x4f,0x3f,0xa1,0xa6,0xa6,0xc6,0xd6,0xa4,0xce,0xe4,0x09,0x61,0x3e,0xa0,
    0x7d,0x20,0x24,0xc9,0x32,0x13,0x12,0x12,0x58,0xbc,0x7e,0x3d,0xf7,0xec,0xd9,0xcd,
    0x29,0x53,0xa7,0xda,0xa1,0x67,0xf2,0xe4,0xdb,0xb9,0xa5,0x74,0x0b,0xeb,0xea,0xeb,
    0x63,0x9c,0x99,0x1d,0x22,0xa3,0xfc,0x82,0x61,0x18,0xf4,0xfb,0xfd,0x5c,0xb2,0x64,
    0x09,0x93,0x93,0x53,0x28,0xcb,0x5d,0xdf,0x04,0x6d,0x6f,0x6b,0xaf,0x47,0x9c,0xa0,
    0x14,0x7a,0xb9,0x8c,0x8c,0x0c,0xd6,0xd5,0xd5,0x91,0x24,0xab,0xab,0xab,0xb9,0x72,
    0xd5,0x2a,0x0e,0x1f,0x3e,0x8c,0x00,0xe8,0x74,0x3a,0xb9,0x60,0xc1,0x02,0x1e,0x3d,
    0x7a,0x34,0x12,0x10,0x69,0x5a,0x4c,0xcd,0x50,0xd7,0x75,0xb6,0xb4,0xb4,0x70,0xde,
    0xbc,0x79,0xb6,0x63,0x15,0x22,0x12,0x6a,0x5b,0x84,0xb5,0x95,0x3b,0x74,0x14,0x14,
    0xf5,0x58,0x14,0xb0,0xe6,0xcc,0x9a,0x39,0x8b,0x8c,0x2a,0x57,0x95,0x95,0x95,0xf1,
    0x81,0x07,0x1e,0xb0,0xe7,0x4e,0x9c,0x38,0x91,0xa5,0xa5,0xa5,0x6c,0x6a,0x6a,0xb2,
    0xe7,0x04,0x4b,0x67,0x7a,0x44,0xa8,0x3b,0xf6,0xfd,0xb1,0x2e,0xa1,0xbb,0xb8,0x23,
    0x41,0xd1,0x46,0x8a,0x6a,0xcd,0xdb,0x54,0xb2,0x89,0x24,0xf9,0xf3,0xcf,0x3f,0x73,
    0xdf,0xbe,0x7d,0x11,0xb5,0xc0,0x57,0xff,0xf1,0x2a,0x73,0x43,0x18,0x3e,0xdd,0x95,
    0xce,0x25,0x4b,0x16,0xf3,0xc4,0x89,0x13,0x31,0x5a,0x61,0x18,0x06,0x1b,0x1a,0x1a,
    0x39,0x2c,0xa4,0x41,0x8a,0x22,0xb7,0xf6,0xa2,0x7d,0x2b,0x1b,0x14,0x22,0x98,0xb0,
    0x64,0x65,0x65,0xd1,0xed,0x76,0xb3,0xae,0xae,0x8e,0xc3,0x86,0x0f,0x63,0x7e,0x7e,
    0x3e,0x5f,0x7f,0xfd,0xf5,0x88,0x2d,0xb1,0x5d,0xbb,0x3e,0x66,0xc1,0x7d,0x05,0xf6,
    0xbd,0x05,0x05,0xf7,0xf2,0x93,0x4f,0x3e,0xb1,0x21,0xb1,0xe5,0x2b,0x1e,0x7e,0xf8,
    0x61,0xc6,0x73,0xb7,0xba,0xfd,0xbd,0xc1,0xce,0x02,0xa1,0xd0,0xdc,0x82,0x7b,0x0b,
    0x48,0x92,0x6f,0xbc,0xf1,0xc6,0xe5,0x02,0xe8,0x80,0x0c,0x3e,0xf6,0xd8,0x63,0x3c,
    0x70,0xe0,0x40,0xc4,0x16,0xf7,0xe2,0xc5,0x8b,0xed,0x6d,0xae,0xe1,0xc3,0x87,0x73,
    0xd5,0xaa,0x55,0x3c,0x7f,0xfe,0x3c,0x49,0x72,0xdb,0xb6,0x6d,0x04,0xc0,0x11,0x23,
    0x46,0xf0,0x0f,0xa3,0x47,0xc7,0x68,0x5d,0x9f,0x6c,0x91,0xb1,0xe6,0x6f,0xd9,0xb2,
    0x85,0xaa,0xaa,0x32,0x73,0x60,0x66,0xcc,0x0e,0xee,0xe4,0xc9,0xb7,0xf3,0xad,0xb7,
    0xde,0xb2,0xed,0xdd,0xe7,0x6b,0xe6,0x9b,0x6f,0xbe,0xc9,0xfc,0x31,0x63,0xec,0x3c,
    0xff,0xd9,0x67,0x9f,0xe5,0x96,0x2d,0x9b,0x29,0x84,0xe0,0x4b,0x2f,0xbd,0xc4,0x40,
    0x20,0xc0,0xd2,0xd2,0x52,0xde,0x71,0xe7,0x1d,0x4c,0x4c,0x4c,0xa4,0x90,0x44,0xdf,
    0x64,0x80,0xb5,0x68,0x5a,0x9a,0x8b,0x1e,0x8f,0x87,0x2f,0xbe,0xf8,0xa2,0x9d,0xb7,
    0xcb,0xb2,0x6c,0x47,0x0d,0x4b,0xb2,0xcb,0x97,0x2f,0xe7,0xb9,0x9a,0x73,0xb6,0x56,
    0x7c,0xfa,0xe9,0xa7,0x2c,0x28,0x28,0x88,0x80,0xd7,0x9f,0xfd,0xf7,0x33,0xfb,0x7a,
    0x43,0x43,0x03,0xb3,0xb2,0xb2,0xba,0xbd,0x31,0x1a,0xd7,0xfe,0x00,0x6b,0xd1,0xf1,
    0xe3,0xc7,0xf3,0xe0,0xc1,0x83,0x74,0xb9,0x5c,0x76,0x08,0xb3,0x1c,0x66,0xe4,0xd6,
    0x79,0x3a,0xe7,0xcd,0x9b,0xc7,0xe3,0xc7,0x8f,0xdb,0x84,0x7e,0x55,0x51,0xc1,0x8c,
    0x8c,0x74,0xa6,0xa6,0xa4,0xb2,0xfa,0x4c,0xb5,0x1d,0x22,0x4b,0x4a,0x7a,0x66,0x63,
    0x34,0xee,0x0d,0x12,0xd6,0x7d,0xb7,0xdd,0x76,0x1b,0xa7,0x4e,0xbd,0xcb,0x4e,0x46,
    0xc2,0x6d,0x37,0x18,0xcf,0x2f,0x9b,0x47,0x62,0x42,0x22,0x0f,0x94,0x1d,0xb0,0x33,
    0xbc,0x99,0xa1,0x5c,0x7f,0xe7,0xfb,0x3b,0xed,0x1d,0xa1,0x9e,0xe8,0x0b,0xe8,0xb5,
    0x0e,0x11,0x6b,0xf1,0xa4,0x24,0x47,0xbb,0xcc,0x52,0x14,0x85,0xc3,0x87,0x0d,0x67,
    0x5d,0x5d,0x5d,0x30,0xeb,0x33,0x0c,0x2e,0x5f,0xb1,0x9c,0x00,0xf8,0xcc,0x33,0xcf,
    0x90,0x24,0x8f,0x1c,0x39,0x12,0xb4,0x7f,0x21,0x5a,0x0d,0xc7,0x3d,0xc1,0x80,0x1e,
    0xed,0x14,0xb5,0x32,0x42,0xbf,0x3f,0xd0,0x4e,0x3b,0xac,0x80,0xae,0xeb,0x28,0x2c,
    0x2c,0x44,0x5a,0x5a,0x1a,0x34,0x4d,0x83,0x24,0x49,0xf8,0xe3,0x84,0x89,0xc1,0xbd,
    0x83,0xfd,0xfb,0x01,0x00,0xdb,0xb6,0x6d,0x87,0xaa,0xaa,0xc1,0xd6,0xd9,0xdf,0x4b,
    0xa7,0xa8,0xe5,0x1b,0x92,0x92,0x92,0x58,0x55,0x75,0x2a,0x58,0x28,0xf5,0xb7,0xd0,
    0x34,0x4d,0xd6,0xd4,0xd4,0x30,0x23,0xdd,0x45,0x59,0x92,0xb8,0x7b,0xcf,0x1e,0x5e,
    0x7f,0xfd,0xf5,0x76,0xa7,0x59,0x9f,0x2c,0x8b,0x77,0x87,0x01,0x0e,0x87,0x83,0x0b,
    0x16,0x2c,0xe0,0xd9,0xb3,0x6e,0xdb,0xde,0x35,0x4d,0xe3,0xa4,0x49,0x93,0xec,0x9d,
    0xe3,0xee,0x34,0x44,0x75,0x86,0x01,0xb8,0x9a,0xbd,0xc2,0x83,0x06,0x0d,0xe2,0x9a,
    0xd5,0xab,0xed,0x2e,0xb2,0xf9,0xf3,0xe7,0xf7,0x66,0x2e,0x80,0xab,0xca,0x80,0xf0,
    0x67,0xe5,0xe5,0xe5,0xf1,0x93,0x8f,0x3f,0xe6,0x07,0x1f,0x7e,0x48,0x49,0x92,0x22,
    0xb2,0xc2,0xde,0x60,0x00,0x3a,0xdc,0x22,0xd3,0xd5,0x87,0x77,0xa0,0xe5,0x06,0x00,
    0xc7,0x4f,0x18,0x6f,0x6f,0x7e,0x08,0x11,0x0b,0x81,0xbb,0xc3,0x94,0x28,0x06,0xc4,
    0x14,0xc1,0xd8,0x99,0xdd,0xe1,0x78,0x7c,0x2f,0x40,0xb2,0xdd,0x4a,0x8e,0x55,0x95,
    0xea,0xea,0x57,0x28,0x61,0x65,0x71,0x11,0xfd,0xc9,0x4c,0xaf,0x7f,0x33,0x25,0xa2,
    0x42,0x28,0x49,0xbb,0xd8,0xda,0x66,0xc8,0x62,0xcf,0x3e,0x3a,0xea,0x69,0xec,0x55,
    0x26,0xb0,0x0d,0x2c,0xd1,0x8b,0x7c,0x8f,0x66,0x80,0x80,0xe8,0xa3,0x5f,0xcf,0x89,
    0x38,0x2d,0xa3,0xb4,0x21,0x15,0x71,0x05,0x21,0x5d,0x95,0xc1,0x1e,0x20,0xbc,0x35,
    0xf3,0x52,0x5a,0xed,0xbd,0x91,0x24,0xab,0xae,0x2f,0x42,0x4e,0xe9,0xaa,0x31,0xa2,
    0x3b,0x4e,0xcf,0x22,0x5c,0x08,0x61,0xfd,0x13,0xe3,0x64,0xff,0x07,0x23,0x5d,0xc6,
    0xd4,0x5d,0x32,0x4d,0x24,0x00,0x00,0x00,0x00,0x49,0x45,0x4e,0x44,0xae,0x42,0x60,
    0x82,
];

const DUCK_TITLEBAR_LIGHT: &[u8] = &[
    0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0x00,0x00,0x00,0x0d,0x49,0x48,0x44,0x52,
    0x00,0x00,0x00,0x40,0x00,0x00,0x00,0x40,0x08,0x06,0x00,0x00,0x00,0xaa,0x69,0x71,
    0xde,0x00,0x00,0x0c,0xd4,0x49,0x44,0x41,0x54,0x78,0xda,0xe5,0x5b,0x7b,0x70,0x54,
    0xd5,0x1d,0xfe,0xce,0x7d,0xec,0x66,0x77,0x49,0x36,0xd9,0x04,0x04,0xb2,0xa5,0x10,
    0x45,0x0c,0x22,0x0a,0xd2,0x40,0x21,0xc0,0x60,0x2d,0xd6,0x4a,0x8b,0x95,0x0e,0x62,
    0x09,0x10,0x4b,0xc7,0x19,0x8d,0x16,0x28,0xd4,0x4e,0xa1,0x30,0xe3,0x38,0x63,0x45,
    0xc6,0x0e,0xa0,0x33,0x68,0x9d,0x51,0x67,0xaa,0x23,0x0f,0x25,0x1a,0x4c,0x9d,0x91,
    0x67,0x55,0xaa,0x2d,0x45,0x82,0x44,0x45,0x13,0x9e,0x3a,0x10,0x30,0x21,0x09,0xd9,
    0x24,0xbb,0xd9,0x7b,0xcf,0xd7,0x3f,0x76,0xef,0xcd,0x6e,0x36,0x21,0x0f,0x76,0x63,
    0x5a,0xcf,0xcc,0x9d,0x64,0x77,0xcf,0x3d,0xf7,0xfc,0x1e,0xe7,0xf7,0xfb,0x7e,0xdf,
    0x39,0x57,0x90,0x84,0xd5,0x4c,0xd3,0x04,0x00,0xa8,0xaa,0x0a,0x02,0x10,0xf6,0x2f,
    0x68,0xef,0xf4,0xbf,0xd5,0x44,0xec,0x07,0x92,0x20,0x09,0x45,0x51,0xec,0xef,0xb4,
    0x6e,0xee,0xfc,0x5f,0x15,0xbc,0xa3,0xe1,0x44,0x57,0x1d,0xb4,0x6e,0x6e,0xfc,0x7f,
    0x69,0x5d,0x2a,0x42,0xe9,0x2f,0xe1,0x63,0x97,0xda,0x00,0x50,0x44,0x97,0x0a,0x48,
    0xd9,0x2c,0x85,0x10,0x03,0xcd,0x1b,0x12,0x14,0x40,0x81,0xef,0x4c,0x63,0xa7,0x1e,
    0x40,0x7c,0xf7,0x9a,0xf2,0x1d,0x96,0x9d,0x5d,0x05,0xc1,0x81,0x31,0x3b,0xd2,0xc6,
    0x25,0xa9,0xf6,0x80,0x01,0x65,0x7d,0x49,0x09,0xd3,0x34,0x21,0x84,0x88,0x00,0xb2,
    0xd4,0x66,0x0f,0x0e,0x18,0x0f,0x90,0x32,0x22,0xb8,0x22,0x14,0xa8,0xaa,0x8a,0xda,
    0xda,0x5a,0x94,0x96,0x96,0x42,0x08,0x91,0x5a,0x25,0x30,0xa6,0x19,0x86,0x41,0xc3,
    0x30,0xd8,0x9f,0xcd,0x34,0xcd,0xb8,0x67,0x9e,0x39,0x73,0x86,0xab,0x57,0xaf,0x66,
    0x6e,0x6e,0x2e,0x01,0xf0,0xf5,0xd7,0xdf,0xb0,0xe7,0x76,0xb5,0x4d,0x4a,0x49,0xd3,
    0x34,0xe3,0xbe,0xfb,0xd6,0x14,0xd0,0x51,0xf0,0xcf,0x3f,0xff,0x9c,0x2b,0x56,0xac,
    0x60,0x66,0x66,0x26,0xa3,0xcb,0x92,0x9a,0xa6,0x72,0xc4,0xf7,0x47,0xf0,0x9b,0x6f,
    0x6a,0x69,0x9a,0x26,0xa5,0x94,0x29,0x56,0x80,0x99,0x7a,0x05,0x74,0x14,0xbc,0xb2,
    0xb2,0x92,0x4b,0x97,0x2e,0xa5,0xcb,0xe5,0x8a,0x11,0x5c,0x23,0x00,0xea,0x7a,0xe4,
    0x6f,0x71,0x71,0x71,0x52,0xbc,0xa0,0x5b,0x05,0x74,0x9c,0x5c,0x2a,0x05,0x3f,0x7c,
    0xf8,0x30,0x8b,0x8a,0x8a,0x98,0xe6,0x4c,0xb3,0x05,0x77,0x3a,0x1d,0xd4,0x75,0x07,
    0x9d,0x4e,0x27,0xb3,0xb3,0xb3,0xa9,0x69,0x1a,0x9d,0x4e,0x27,0x01,0xf0,0x9d,0x77,
    0xde,0xb9,0x6a,0x25,0x7c,0x2b,0x4b,0xc0,0x34,0x65,0xdc,0x98,0x15,0x15,0x15,0x2c,
    0x2e,0x2e,0xb6,0xad,0x0c,0x01,0xea,0xba,0x4e,0xa1,0x08,0x5b,0x11,0x33,0xa6,0x4f,
    0xe7,0xf6,0xed,0xdb,0xed,0xcf,0x00,0x98,0x97,0x97,0xc7,0x86,0xfa,0x06,0x4a,0x29,
    0xfb,0xbc,0x14,0xfa,0x55,0x01,0x52,0x4a,0x86,0x3b,0xac,0xf1,0xa5,0xbf,0x59,0x4a,
    0x5d,0xd7,0xdb,0x5d,0x5d,0xd7,0x28,0x14,0x41,0x45,0x51,0x28,0x04,0x78,0xd3,0xb8,
    0x71,0xdc,0xb0,0x61,0x03,0x3f,0xfc,0xf0,0x43,0xb6,0x85,0x0d,0x6e,0xde,0xbc,0x99,
    0x73,0x7e,0x36,0x87,0x00,0x38,0x7a,0xf4,0x68,0x36,0x07,0x9a,0xed,0xb1,0x07,0xac,
    0x02,0x3a,0x0a,0x7e,0xfa,0xf4,0x69,0x96,0x94,0x94,0xd0,0xed,0x76,0x47,0x2d,0x2e,
    0xa8,0xe9,0x5a,0x54,0x68,0x61,0x5f,0xaa,0xaa,0x32,0x2b,0x2b,0x8b,0x6f,0x44,0xa3,
    0x7e,0xd8,0x30,0x78,0xfa,0xf4,0x19,0x4e,0xbc,0x75,0x22,0x01,0x70,0xd5,0xaa,0x55,
    0x91,0xef,0xc3,0xe1,0x54,0xc6,0x00,0x83,0x86,0xd9,0x77,0x05,0xc4,0x2a,0xaf,0xae,
    0xae,0x8e,0x6b,0xd7,0xae,0xa5,0xcf,0xe7,0x8b,0xb7,0x78,0x8c,0xd0,0xf6,0xa5,0x08,
    0x7b,0x49,0x4c,0x9a,0x34,0xc9,0x1e,0xe3,0x6f,0xaf,0xfc,0xcd,0xbe,0xf7,0xdd,0x77,
    0xdf,0x4d,0x49,0x0c,0x48,0x2c,0x86,0xd8,0x77,0x10,0xa3,0xaa,0x2a,0x4c,0xc3,0xc4,
    0x0b,0x2f,0xbc,0x80,0x89,0x13,0x27,0xe2,0xf1,0xc7,0x1f,0xc7,0xa5,0x4b,0x97,0xa0,
    0x69,0x1a,0x84,0x10,0x30,0x0d,0x33,0xfa,0x1c,0x76,0x84,0x7f,0x11,0x58,0xaa,0x2a,
    0x28,0x28,0x28,0xc0,0xca,0x95,0x2b,0x51,0x58,0x58,0x88,0x60,0x6b,0x10,0x1e,0x8f,
    0x07,0xb9,0xb9,0xb9,0x98,0x3c,0x79,0x72,0xa4,0x8f,0xa2,0xa4,0x10,0x08,0xf5,0x32,
    0x0d,0x4a,0x29,0xe3,0x5c,0x72,0xf7,0xee,0xdd,0x2c,0x28,0x28,0x88,0x4b,0x67,0x8a,
    0xaa,0x74,0x6e,0x75,0x11,0x59,0xfb,0xaa,0xaa,0x52,0xd3,0x34,0xaa,0x9a,0x46,0x45,
    0x15,0x84,0x40,0x5c,0xf0,0x03,0xc0,0x25,0x4b,0x96,0xa4,0x2c,0x0d,0x6a,0x7d,0xa5,
    0x43,0x2c,0x8b,0x6b,0x9a,0x86,0x13,0xd5,0xd5,0x58,0xbb,0x6e,0x1d,0x5e,0x7b,0xed,
    0x35,0x00,0x80,0xae,0x6b,0x30,0x4d,0x19,0xb1,0x78,0x07,0x92,0x41,0x55,0x54,0x08,
    0x01,0x98,0x92,0x90,0x32,0xb1,0xd8,0x19,0x3a,0x74,0x28,0xf2,0xf3,0xf3,0x31,0x6e,
    0xdc,0x8d,0x18,0x33,0x26,0x1f,0x79,0x79,0xa3,0x30,0xe5,0x87,0x53,0x6d,0x4f,0x13,
    0x42,0x24,0xd7,0x0b,0x7a,0x1b,0x04,0xa5,0x6c,0x4f,0x6b,0xc1,0x60,0x90,0x1b,0x36,
    0x6c,0x60,0x56,0x56,0x16,0x01,0xd8,0x16,0x8d,0xb3,0xb2,0xaa,0x50,0xd3,0xb4,0xf6,
    0xb4,0x17,0x73,0x65,0x64,0x64,0xb0,0xa0,0xa0,0x80,0xcb,0x96,0xfd,0x96,0xdb,0x77,
    0xec,0x60,0x75,0x75,0x75,0xa7,0xcf,0x3c,0x7d,0xfa,0x0c,0x5b,0x83,0xc1,0x04,0xcf,
    0xeb,0x6d,0x36,0xe8,0xcc,0x03,0x04,0x63,0x2a,0x8d,0x58,0x5a,0xbc,0xbb,0x76,0xe0,
    0xc0,0x01,0xfc,0xee,0x77,0x2b,0x70,0xe4,0x48,0x45,0x9c,0xd5,0x49,0xc6,0x58,0x89,
    0x30,0x8c,0x76,0x2b,0xa7,0xa5,0xa5,0x61,0xec,0xd8,0xb1,0xb8,0x6d,0xd6,0x2c,0xfc,
    0x78,0xf6,0x6c,0x4c,0x99,0xf2,0x43,0x64,0x64,0xa4,0xdb,0xbf,0xd7,0xd4,0xd4,0xe0,
    0x93,0x4f,0x8e,0xe2,0xe3,0x8f,0x8f,0xe0,0xc8,0x91,0x0a,0x54,0x55,0x7d,0x89,0xf3,
    0xe7,0xce,0xa1,0xbe,0xb1,0x01,0xd7,0xe6,0x5d,0x8b,0x5f,0xce,0x9b,0x87,0x5f,0xdc,
    0x73,0x0f,0x6e,0xb9,0xe5,0x96,0x4e,0x8b,0x7b,0xd1,0x83,0x12,0xbb,0x23,0x2d,0xde,
    0x63,0x0f,0xb0,0x00,0xc8,0xa9,0x53,0xa7,0xb8,0x70,0xe1,0xaf,0x6c,0x2b,0x3a,0x1c,
    0x0e,0x3b,0xa5,0x59,0xeb,0x39,0xd6,0xca,0x83,0x07,0x0f,0xe6,0xbc,0x7b,0xe6,0xf1,
    0xc5,0x17,0x5f,0xe4,0x99,0x33,0x67,0xe3,0xc6,0xfc,0xec,0xb3,0xcf,0xf8,0xd7,0xe7,
    0x9f,0x67,0x51,0x51,0x11,0xc7,0x8e,0xcd,0xa7,0xc7,0xe3,0x4e,0xf0,0x12,0x00,0x14,
    0x42,0xc4,0x7d,0x9e,0x34,0x69,0x12,0x9f,0x78,0xe2,0x09,0x1e,0x3b,0x76,0x8c,0x86,
    0x61,0xf4,0xd8,0x13,0xfa,0x84,0x03,0x64,0x0c,0x94,0x95,0x52,0xf2,0xe0,0x3f,0x0f,
    0x72,0xd6,0xac,0x59,0xf4,0xb8,0xdd,0x71,0x45,0x4b,0xec,0x04,0xb3,0xb3,0xb3,0x79,
    0xef,0xbd,0xf7,0x72,0xdb,0xf6,0x6d,0x6c,0x6a,0x6a,0xb2,0xc7,0xaa,0xad,0xab,0xe5,
    0xf6,0x6d,0xdb,0xb9,0x74,0xe9,0xaf,0x99,0x77,0xed,0xb5,0x9d,0x0a,0x7b,0xa5,0xcb,
    0xe5,0x72,0xd1,0x9b,0xe9,0xe5,0x90,0x21,0x43,0x38,0xee,0xc6,0x71,0x5c,0xfd,0xc7,
    0x3f,0xb2,0xa9,0xa9,0xa9,0xc7,0xe8,0xb0,0xf7,0x4b,0xe0,0x0a,0x7e,0x55,0x55,0x55,
    0x85,0xad,0x5b,0xb7,0x62,0xc7,0x8e,0xed,0x38,0x76,0xac,0x12,0x00,0x30,0x73,0xe6,
    0x4c,0x2c,0xb8,0xef,0x3e,0xfc,0x72,0xde,0x3c,0xe4,0xe4,0xe4,0x00,0x00,0xbe,0xfe,
    0xfa,0x6b,0x94,0x95,0x95,0xa1,0xb4,0xb4,0x14,0x87,0x0e,0x1d,0x42,0x63,0x63,0x23,
    0x00,0xc0,0xe3,0x76,0x63,0xea,0xb4,0x69,0x18,0x9e,0x9b,0x8b,0x61,0x43,0x87,0xc2,
    0x97,0xe5,0x83,0x67,0x90,0x07,0x1e,0x8f,0x07,0x69,0x69,0x69,0x70,0xb9,0x5c,0x70,
    0x3a,0x9d,0xd0,0x34,0x0d,0x8a,0xaa,0xc1,0xed,0x72,0x21,0x3d,0x7d,0x10,0xb2,0xb2,
    0xb2,0xe0,0xcb,0xce,0x86,0xd3,0xe1,0xe8,0x13,0xcb,0xd4,0x71,0x09,0xf4,0x3a,0x06,
    0x48,0x29,0xe3,0xf2,0x71,0x38,0x6c,0x60,0xef,0xde,0xbd,0xf0,0xf9,0xb2,0x50,0x50,
    0x50,0x00,0x00,0x68,0x69,0x69,0xc1,0xce,0x9d,0x3b,0xf1,0xea,0x2b,0xaf,0xe0,0x83,
    0x83,0xef,0x23,0x10,0x68,0x49,0x18,0xc7,0xe1,0x70,0x60,0xc4,0x88,0x11,0x18,0x32,
    0x64,0x08,0x72,0x72,0x72,0xe0,0xf7,0xfb,0x31,0x62,0xc4,0x08,0xf8,0xfd,0x7e,0xf8,
    0xfd,0x7e,0x0c,0x1e,0x3c,0x18,0x83,0x73,0x06,0xc3,0x97,0xed,0xeb,0x74,0x3e,0x24,
    0x21,0x49,0xa8,0xbd,0xc8,0x08,0x49,0x51,0x40,0xac,0x22,0xa4,0x94,0xd0,0xb4,0xf6,
    0x4c,0x7a,0xe1,0xe2,0x05,0x3c,0xf9,0xc4,0x93,0xd8,0x59,0xba,0x13,0x67,0xcf,0x9e,
    0x8d,0x82,0x1b,0x40,0xd7,0x1d,0x08,0x05,0xdb,0x00,0x00,0x33,0x66,0xcc,0x40,0x49,
    0x49,0x09,0xbc,0x5e,0x2f,0xea,0xeb,0xeb,0x11,0x0a,0x85,0xd0,0xdc,0xdc,0x8c,0xcb,
    0x97,0x2f,0xa3,0xa5,0xb9,0x19,0x4d,0x81,0x00,0x1a,0x1b,0x1a,0x11,0x08,0x34,0x21,
    0x18,0x0a,0x41,0x4a,0x89,0x41,0x83,0x22,0x96,0x1f,0x36,0x6c,0x18,0x96,0x2d,0x5b,
    0x86,0x8c,0x8c,0x8c,0x3e,0xed,0x35,0x74,0x1b,0x04,0xcd,0x3e,0xf0,0x01,0x52,0x4a,
    0x86,0x42,0x21,0x9a,0xa6,0x69,0x17,0x2e,0x00,0xa8,0x3b,0x1c,0x74,0x38,0x1c,0xf6,
    0xe7,0xc2,0xc2,0x69,0x36,0x9c,0xed,0xdd,0xf8,0x64,0x7d,0x7d,0x3d,0x8f,0x7f,0x7e,
    0x9c,0x07,0x0e,0x1c,0xe0,0xe5,0xcb,0x4d,0x7d,0x2e,0x88,0x52,0x42,0x88,0x58,0xfd,
    0x77,0xed,0x2a,0xb3,0xb3,0x82,0x1a,0x13,0x14,0x27,0x4f,0x9e,0xcc,0x3d,0x7b,0xf6,
    0x90,0x24,0x43,0xa1,0x10,0x5f,0x7a,0xe9,0x25,0x2e,0x5e,0xbc,0x98,0x17,0x2e,0x5e,
    0xa4,0x61,0x18,0x0c,0x87,0xc3,0x89,0x57,0xf4,0x7b,0x29,0x25,0xab,0xab,0xab,0x78,
    0xfe,0xfc,0xf9,0xa4,0x55,0xa8,0x49,0xad,0x06,0xad,0xe8,0x1b,0x0c,0x06,0x39,0xfe,
    0xe6,0xf1,0x14,0x22,0x52,0xd4,0x28,0x8a,0xc2,0x5b,0x6f,0xbd,0x95,0x3b,0x76,0xec,
    0x60,0x6d,0x6d,0x2d,0xf7,0xec,0xde,0xcd,0xa2,0xa2,0x22,0xe6,0xe4,0xe4,0xd8,0x8a,
    0xd9,0xbb,0x67,0x6f,0x1c,0xa8,0x4a,0xe0,0x11,0x8c,0xc8,0x44,0xa7,0x4e,0x9d,0xca,
    0xf9,0xf3,0xe7,0xdb,0xc0,0xeb,0x6a,0x68,0xb1,0x1e,0x78,0x40,0xef,0x18,0x21,0xab,
    0xef,0xce,0xd2,0x9d,0x51,0x0a,0x4b,0xa7,0x10,0x82,0xb9,0xb9,0x7e,0x6e,0xdb,0xb6,
    0x8d,0xab,0x56,0xad,0xa2,0xdf,0xef,0x8f,0x4b,0x65,0x69,0x69,0x4e,0xaa,0xaa,0xca,
    0xb5,0x7f,0x5a,0x4b,0x92,0x6c,0xeb,0xa4,0xbc,0x35,0x4d,0x93,0x86,0x69,0xf2,0xdc,
    0xb9,0x73,0x1c,0x34,0x68,0x10,0xdd,0x6e,0x37,0x4f,0x54,0x9f,0x88,0xf4,0x6f,0x6b,
    0x1b,0x38,0x9c,0xa0,0x35,0xd8,0xdc,0xbb,0xe7,0xda,0xd6,0x8f,0xe5,0xf4,0x6c,0x9c,
    0x10,0x05,0x48,0x16,0x54,0x06,0xc0,0x9b,0xc6,0xdf,0x94,0xe0,0x79,0xe1,0x70,0xfb,
    0x5f,0x92,0xfc,0xf3,0x93,0x7f,0x26,0x00,0xaa,0x9a,0xca,0x09,0x13,0x26,0xf0,0xab,
    0xaf,0xbe,0x8a,0xeb,0x9f,0x0c,0x28,0xdc,0xe7,0x25,0x60,0x3d,0xfc,0xe2,0xc5,0x8b,
    0xf4,0x65,0xfb,0xec,0x5a,0xc0,0xaa,0xe6,0x14,0x45,0xa1,0xae,0xeb,0x09,0xc4,0x87,
    0x85,0x18,0x01,0x70,0xf9,0xf2,0xe5,0x6c,0x69,0x69,0xe9,0x74,0xfc,0xb7,0xdf,0xde,
    0xc5,0xf4,0xf4,0xf4,0xc8,0x98,0x51,0x45,0x8e,0x1a,0x35,0x8a,0xbb,0xca,0xca,0x12,
    0xbc,0x30,0x1c,0x0e,0xd3,0x30,0x8c,0x6e,0x99,0xe3,0xa4,0xd4,0x02,0x16,0x36,0xb2,
    0xaa,0xc1,0xb2,0x5d,0x6f,0x61,0xee,0xcf,0xef,0x86,0xae,0xeb,0x08,0x1b,0x86,0x8d,
    0x9b,0xac,0x9a,0x5f,0x5c,0x01,0xa1,0x93,0xc4,0x75,0xd7,0x5d,0x87,0xb1,0xf9,0xf9,
    0xc8,0xf0,0x7a,0xa1,0xaa,0x0a,0x5a,0x5b,0x83,0x38,0x71,0xe2,0x04,0x0e,0x1f,0x3e,
    0x1c,0xc5,0x1b,0x02,0xb3,0x67,0xff,0x04,0x5f,0x7d,0x7d,0x16,0x9f,0x56,0x7e,0x0a,
    0x00,0x98,0x33,0x67,0x0e,0x4a,0x4a,0x4a,0x30,0x63,0xc6,0x0c,0xb8,0xdd,0xee,0x4e,
    0x53,0xb4,0xa2,0x28,0x09,0x38,0xee,0xaa,0x6a,0x81,0xae,0xd6,0xff,0xd3,0x7f,0x79,
    0x9a,0x8b,0x17,0x2f,0xa6,0xcb,0xed,0xa2,0xa2,0xc4,0x5b,0x1a,0x02,0x9d,0xfe,0x6f,
    0x7b,0x42,0x07,0x08,0x1d,0x7b,0x29,0x8a,0x62,0x2f,0xa5,0x07,0x1f,0x7c,0x90,0x1f,
    0x1f,0xfe,0x98,0x79,0x79,0x79,0x09,0x1e,0xb1,0x70,0xe1,0x42,0x3e,0xf3,0xcc,0x33,
    0xdc,0xbf,0x7f,0x3f,0xbf,0xfc,0xf2,0x4b,0xb6,0x85,0xda,0xfa,0x2f,0x0b,0x84,0xc3,
    0x61,0xd6,0xd5,0xd5,0x71,0xd3,0xe6,0x4d,0x71,0x41,0xf0,0x4a,0x42,0x27,0x90,0x22,
    0x56,0xb9,0xac,0x6b,0xd4,0x75,0x9d,0x4e,0xa7,0x33,0x92,0x4a,0x55,0x95,0xaa,0xaa,
    0x52,0x51,0x23,0x02,0x67,0x66,0x66,0x32,0x23,0x23,0x3d,0x12,0x6b,0x74,0x8d,0x9a,
    0xaa,0x76,0x5a,0x2b,0xdc,0x70,0xc3,0x0d,0xdc,0xb7,0x6f,0xbf,0x1d,0xd4,0x7b,0x47,
    0x88,0x88,0x9e,0x93,0x22,0x16,0x24,0xf6,0xf9,0x7c,0x38,0x7a,0xf4,0x93,0x88,0xcb,
    0x75,0xd8,0xc3,0xeb,0xca,0xfd,0x09,0x46,0x7e,0x23,0x40,0x49,0x98,0x30,0xaf,0x78,
    0x8c,0x46,0x08,0xa0,0xa1,0xa1,0x01,0x42,0x00,0xaa,0xaa,0x01,0x04,0x84,0xa2,0xc0,
    0xa1,0xa8,0x10,0xd1,0xb2,0x3b,0xd4,0x16,0x42,0x6b,0x6b,0x2b,0x8e,0x1f,0x3f,0x8e,
    0x0b,0x17,0x6a,0x2c,0xf7,0xee,0x56,0x8e,0x3e,0x33,0x42,0x8a,0xa2,0x40,0x4a,0x09,
    0xc3,0x30,0x50,0x51,0x71,0x24,0x0a,0x8b,0x55,0x08,0xa1,0xc1,0x34,0xcd,0x2e,0x85,
    0xb1,0x85,0x8f,0x39,0xb2,0x64,0x41,0xda,0xf4,0xf4,0x74,0x8c,0x1c,0x39,0x12,0x2e,
    0x97,0x0b,0xa6,0x61,0xa0,0x29,0x10,0x40,0x43,0x43,0x03,0x5a,0x5a,0x5a,0x10,0x08,
    0x04,0x40,0x12,0x86,0x61,0x74,0x3a,0x6e,0x66,0x66,0x26,0xa6,0x4c,0x99,0x82,0xe5,
    0xcb,0x97,0xe1,0x8e,0x3b,0x7e,0x02,0x92,0x3d,0x82,0xf4,0x5a,0xef,0xb0,0x74,0xc4,
    0x1a,0xad,0xad,0xad,0x38,0x7b,0xf6,0x2c,0xc6,0x8c,0x19,0x03,0x00,0x78,0xe8,0xc1,
    0x87,0xb0,0x71,0xe3,0x46,0x54,0x56,0x56,0xb6,0x0f,0xac,0x69,0x11,0xeb,0xd2,0xb4,
    0x05,0x8e,0x13,0x3e,0xc6,0xe3,0xac,0xe0,0x34,0x7f,0xfe,0x7c,0x6c,0xdc,0xb8,0x11,
    0x1e,0x8f,0x27,0x5a,0x68,0x85,0xd1,0xdc,0xdc,0x8c,0x40,0x20,0x80,0xda,0xda,0x3a,
    0xd4,0xd4,0x9c,0x47,0x43,0x43,0x43,0x54,0x29,0xad,0xd0,0x75,0x0d,0x3e,0x9f,0x0f,
    0xb9,0x7e,0x3f,0xae,0x1f,0x3d,0x1a,0xc3,0x87,0x0f,0xb7,0x3d,0xa9,0xc7,0x75,0x42,
    0x7c,0x0c,0xe8,0x1e,0x08,0x99,0x86,0xc1,0xb6,0xb6,0x36,0x3e,0x54,0x52,0xc2,0xd9,
    0xb3,0xef,0xe0,0xfe,0x7d,0xfb,0xec,0xd4,0xf3,0xde,0x7b,0xef,0x73,0x51,0xd1,0x22,
    0x7a,0x33,0x32,0x12,0x82,0x99,0x9d,0x22,0x3b,0xc4,0x05,0x45,0x51,0xe8,0x74,0x3a,
    0xb9,0x7e,0xfd,0x7a,0xb6,0xb4,0x34,0xd3,0x30,0xfa,0xbe,0x09,0xda,0xdd,0xd6,0x5e,
    0x52,0x82,0xa0,0x19,0x9d,0x5c,0x5d,0x5d,0x1d,0xbd,0x5e,0x2f,0x01,0xd0,0xef,0xf7,
    0x73,0xd5,0xca,0x95,0x3c,0x79,0xf2,0x14,0x49,0xb2,0xa9,0xa9,0x89,0x9b,0x36,0x6d,
    0xe2,0xf8,0xf1,0xe3,0xe3,0x01,0x91,0xa6,0x25,0x70,0x86,0xaa,0xaa,0x32,0x2d,0x2d,
    0x8d,0x5b,0xb6,0x6c,0xb1,0x03,0xab,0x25,0xbf,0x05,0xb5,0x2d,0xc1,0xba,0xaa,0x1d,
    0x7a,0x0a,0x8a,0x92,0x96,0x05,0xac,0x3e,0x6f,0x95,0xbd,0x45,0x74,0xa0,0xab,0xa6,
    0x4f,0x9f,0xce,0xad,0x5b,0xb7,0xda,0x7d,0x3f,0xfa,0xe8,0x23,0x16,0x15,0x15,0xd1,
    0xe3,0xf1,0xd8,0x7d,0x22,0xd4,0x99,0x1a,0x97,0xea,0xc6,0xdd,0x38,0xae,0x4f,0xe8,
    0x2e,0xe5,0x48,0x50,0x76,0x51,0xa2,0x5a,0xfd,0x96,0x14,0x2f,0x21,0x00,0x8e,0x1c,
    0x39,0x92,0xb3,0x66,0xcd,0x8a,0xe3,0x02,0x1f,0xfd,0xfd,0xa3,0xac,0x8e,0x62,0xf8,
    0x4b,0xf5,0x97,0xb8,0x7e,0xfd,0x53,0xbc,0xfe,0xfa,0xeb,0x13,0xbc,0x42,0x51,0x14,
    0xa6,0xa7,0x0f,0xe2,0xa9,0xa8,0x07,0x85,0xc3,0x46,0xc2,0x44,0x07,0x5c,0x35,0x28,
    0x65,0xa4,0x60,0xa9,0xa9,0xa9,0x61,0x6e,0x6e,0x2e,0xbd,0x5e,0x2f,0x4f,0x9d,0x3c,
    0xc5,0x8a,0x8a,0x0a,0x3e,0xf2,0xc8,0x23,0x71,0x5b,0x62,0x77,0xdd,0xf5,0x53,0x96,
    0xbf,0x5d,0x6e,0xdf,0x5b,0x5e,0xfe,0x77,0xde,0x79,0xe7,0x9d,0x36,0x24,0xb6,0x62,
    0xc5,0xab,0xaf,0xbe,0xca,0x54,0xee,0x56,0x77,0xbf,0x37,0xd8,0x5b,0x20,0x14,0xed,
    0x5b,0xfe,0xf7,0x72,0x02,0xe0,0xc3,0x0f,0x3f,0xdc,0x4e,0x80,0xd6,0xd6,0xf1,0xe5,
    0x97,0x5f,0x66,0x61,0x61,0x61,0xdc,0x16,0xf7,0x53,0x4f,0x3d,0xc5,0xc6,0xc6,0x46,
    0x92,0xe4,0xc9,0x93,0x27,0xb9,0x72,0xe5,0x4a,0x5e,0x73,0xcd,0x35,0x04,0xc0,0x05,
    0x0b,0x16,0x90,0x24,0xab,0xaa,0xaa,0xf8,0x69,0x65,0x65,0x82,0xd7,0x0d,0xc8,0x23,
    0x32,0x56,0xff,0x45,0x8b,0x16,0x51,0xd7,0x75,0x7e,0x73,0xf1,0x9b,0x84,0x1d,0xdc,
    0xf7,0xde,0x7b,0x9f,0xf7,0xdf,0x7f,0xbf,0xbd,0xde,0xdd,0x6e,0x17,0x1f,0x78,0xe0,
    0x01,0x56,0x1c,0x3d,0x6a,0xd7,0xf9,0xcf,0x3e,0xfb,0x2c,0x17,0x2d,0x5a,0x4c,0x29,
    0x25,0xd7,0xad,0x5b,0x47,0x87,0xc3,0xc1,0xa2,0xa2,0x22,0xfe,0xe3,0xc0,0x3f,0x18,
    0x0a,0x85,0x28,0x4d,0x39,0x30,0x15,0x60,0x0d,0xda,0xd0,0x50,0xcf,0xec,0xec,0x6c,
    0x3e,0xf6,0xd8,0x63,0x76,0xdd,0x6e,0x18,0x86,0x9d,0x35,0x2c,0xcb,0xae,0x59,0xb3,
    0x86,0x43,0x87,0x0d,0xb5,0xbd,0xe2,0xf6,0xdb,0x6f,0x67,0x79,0x79,0x79,0x1c,0xbc,
    0xbe,0xed,0x47,0xb7,0xd9,0xbf,0xa7,0xa7,0xa7,0xb3,0xa6,0xa6,0xe6,0xaa,0xce,0x05,
    0xa4,0xfc,0x7c,0x80,0x35,0xe8,0xa1,0x43,0x87,0x38,0x6d,0xda,0x34,0xd6,0xd7,0xd7,
    0xdb,0x29,0xcc,0x0a,0x98,0xf1,0x5b,0xe7,0x97,0xb8,0x65,0xcb,0x16,0xe6,0xe7,0xe7,
    0xdb,0x82,0xfe,0x60,0xd2,0x24,0xd6,0xd5,0x5d,0x62,0xa0,0x39,0x40,0xff,0xf7,0xfc,
    0x76,0x8a,0x2c,0x2e,0x4e,0xce,0xc6,0x68,0xca,0x0f,0x48,0x58,0xf7,0x7d,0xf0,0xc1,
    0x07,0xdc,0xb7,0x6f,0xaf,0x5d,0x8c,0xc4,0x1a,0x2d,0x92,0xcf,0xdb,0x97,0x47,0xa8,
    0x2d,0xc4,0xc2,0xe9,0x85,0x76,0x85,0x57,0x16,0xad,0xf5,0xe7,0xde,0x3d,0xd7,0xde,
    0x11,0x4a,0xc6,0xb9,0x80,0x7e,0x3b,0x21,0x62,0x0d,0xde,0xda,0x1a,0xec,0x56,0x59,
    0xe1,0x70,0x98,0x27,0x4f,0x9d,0xa4,0xd7,0xeb,0x8d,0x54,0x7d,0x8a,0xc2,0x35,0xab,
    0xd7,0x90,0x24,0x9f,0x7b,0xee,0x39,0x02,0xe0,0x84,0x09,0x13,0x22,0xeb,0x5f,0x4a,
    0xca,0x14,0x65,0x81,0xa4,0x9e,0x36,0xb0,0x2a,0xc2,0xb4,0x34,0x67,0x37,0xc7,0x61,
    0x09,0x4d,0xd3,0x50,0x5a,0x5a,0x8a,0xc6,0xc6,0x46,0xe8,0xba,0x0e,0x29,0x25,0xfe,
    0x7d,0xe8,0x5f,0x91,0xbd,0x83,0x99,0x33,0x01,0x00,0xf7,0xdd,0xb7,0x00,0x0e,0x87,
    0x23,0x72,0x74,0xf6,0xff,0xe5,0xa4,0xa8,0x15,0x1b,0x5a,0x5b,0x5b,0x99,0x97,0x37,
    0x2a,0x42,0x94,0x3a,0xd3,0x28,0x84,0xe0,0xb0,0x61,0xc3,0x58,0x77,0xa9,0x9e,0x86,
    0x69,0xf2,0x8e,0xd9,0xb3,0xf9,0xc5,0x17,0x5f,0xd8,0x27,0xcd,0x06,0x24,0x2d,0x7e,
    0x35,0x0a,0x08,0x06,0x83,0xdc,0xb4,0x69,0x13,0x87,0x0f,0xcf,0xb5,0xd7,0xbb,0xa6,
    0x69,0x3c,0x78,0xf0,0xa0,0xbd,0x73,0x7c,0x35,0x07,0xa2,0x7a,0xa3,0x00,0xf4,0xa7,
    0x02,0x3a,0xb6,0x0b,0x17,0x2e,0x70,0xf9,0x8a,0x15,0xf6,0x29,0xb2,0xcd,0x9b,0x37,
    0xf7,0x67,0x2d,0x00,0x11,0x25,0x2e,0xd8,0xdb,0xbd,0xc1,0x64,0x34,0x8b,0x58,0x05,
    0x80,0xca,0xca,0x4a,0x3c,0xfa,0x87,0x3f,0x40,0x57,0x55,0x94,0xbe,0xf9,0x26,0xa4,
    0x94,0x50,0x55,0x0d,0xc9,0x7c,0xd5,0xa8,0x13,0x52,0x54,0x88,0x18,0xe6,0x86,0xbd,
    0x61,0x85,0xfb,0xf2,0x7a,0x86,0xe8,0x62,0x52,0x11,0x61,0x23,0xcf,0xfc,0xcf,0xa1,
    0xff,0xe0,0xe6,0x5b,0x6e,0x86,0xae,0xeb,0x36,0xa3,0x15,0xab,0x04,0x8b,0x94,0x49,
    0x82,0x02,0x84,0xb5,0x3b,0xdc,0x2b,0x05,0xa4,0xf2,0x7d,0x01,0x21,0x44,0xb7,0x4c,
    0x4e,0xb2,0x15,0xa0,0x74,0xa0,0x44,0xbf,0xb5,0xf7,0xd7,0x14,0x45,0x81,0x10,0xc2,
    0x26,0x5b,0xbb,0x7e,0xfd,0x2e,0x39,0x6f,0xf1,0x75,0xf1,0xde,0x60,0xff,0xbe,0xdc,
    0x27,0xba,0xc0,0x12,0xfd,0xf9,0x58,0x25,0x91,0xb3,0xc5,0x80,0x7c,0x7d,0x90,0x29,
    0xd2,0xb9,0xd6,0x45,0x0f,0x31,0xd0,0x5e,0xa7,0x13,0x49,0xb8,0xbd,0xb3,0xe5,0xa5,
    0x75,0x15,0x95,0xa3,0xc1,0x51,0x44,0x83,0xd2,0xb7,0xa6,0x88,0xab,0x09,0x7a,0x96,
    0xe0,0x64,0x74,0xa7,0xb2,0x13,0xba,0xfc,0xbf,0xc2,0xbe,0x05,0x77,0x6a,0x69,0x52,
    0x77,0x00,0x00,0x00,0x00,0x49,0x45,0x4e,0x44,0xae,0x42,0x60,0x82,
];

/// Theme-aware titlebar duck (round-rect plate):
/// light UI → black duck on white (`duck-titlebar-light`); dark UI → white duck on black (`duck-titlebar-dark`).
fn titlebar_logo_img(is_dark: bool) -> AnyElement {
    use std::sync::OnceLock;
    static PATH_FOR_DARK_UI: OnceLock<PathBuf> = OnceLock::new();
    static PATH_FOR_LIGHT_UI: OnceLock<PathBuf> = OnceLock::new();
    let p = if is_dark {
        // dark theme → white duck on black plate
        PATH_FOR_DARK_UI.get_or_init(|| {
            let p = std::env::temp_dir().join("yazigpui-duck-titlebar-dark-rr.png");
            let _ = std::fs::write(&p, DUCK_TITLEBAR_DARK);
            p
        })
    } else {
        // light theme → black duck on white plate
        PATH_FOR_LIGHT_UI.get_or_init(|| {
            let p = std::env::temp_dir().join("yazigpui-duck-titlebar-light-rr.png");
            let _ = std::fs::write(&p, DUCK_TITLEBAR_LIGHT);
            p
        })
    };
    img(p.clone())
        .w(px(30.))
        .h(px(30.))
        .flex_shrink_0()
        .into_any_element()
}





pub fn init(cx: &mut App) {
    cx.on_action(|_action: &Open, _cx: &mut App| {});
    cx.set_menus(vec![]);
    gpui_component_story::init(cx);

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
        KeyBinding::new("ctrl-a", SelectAllFiles, None),
        KeyBinding::new("ctrl-c", CopyFiles, None),
        KeyBinding::new("ctrl-x", CutFiles, None),
        KeyBinding::new("ctrl-v", PasteFiles, None),
        KeyBinding::new("delete", DeleteFiles, None),
        KeyBinding::new("shift-delete", PermanentDeleteFiles, None),
        KeyBinding::new("f2", RenameFile, None),
        KeyBinding::new("enter", OpenSelected, None),
        KeyBinding::new("ctrl-f", FocusFind, None),
        KeyBinding::new("ctrl-z", UndoEdit, None),
        KeyBinding::new("ctrl-y", RedoEdit, None),
        KeyBinding::new("h", LeaveDir, None),
        KeyBinding::new("l", EnterOrOpen, None),
        KeyBinding::new("j", ArrowNextFile, None),
        KeyBinding::new("k", ArrowPrevFile, None),
        KeyBinding::new("escape", EscapeOverlay, None),
        KeyBinding::new("alt-left", NavBack, None),
        KeyBinding::new("backspace", NavBack, None),
        KeyBinding::new("alt-right", NavForward, None),
        KeyBinding::new("ctrl-shift-o", ToggleSpotter, None),
        KeyBinding::new(";", LeaderWhichKey, None),
        KeyBinding::new("y", WiredYank, None),
        KeyBinding::new("x", WiredYankCut, None),
        KeyBinding::new("p", WiredPaste, None),
        KeyBinding::new("d", WiredRemove, None),
        KeyBinding::new("r", WiredRename, None),
        KeyBinding::new("o", WiredOpen, None),
        KeyBinding::new("q", WiredCloseTab, None),
        KeyBinding::new("u", NavBack, None),
        KeyBinding::new("i", NavForward, None),
        KeyBinding::new("t", WiredNewTab, None),
        KeyBinding::new("ctrl-t", WiredNewTab, None),
        KeyBinding::new("a", WiredSelectAll, None),
        KeyBinding::new("shift-r", WiredRefresh, None),
        KeyBinding::new(".", WiredToggleHidden, None),
        KeyBinding::new("/", WiredFind, None),
        KeyBinding::new("ctrl-g", WiredFind, None),
        KeyBinding::new("f", WiredSearch, None),
        KeyBinding::new("g", WiredCd, None),
        KeyBinding::new("s", WiredSort, None),
        KeyBinding::new("v", WiredToggleVisual, None),
        KeyBinding::new("space", WiredToggleSelect, None),
        KeyBinding::new("ctrl-shift-t", ToggleTasksOverlay, None),
        KeyBinding::new("ctrl-shift-r", ReloadYaziConfig, None),
        KeyBinding::new("[", PreviewPagePrev, None),
        KeyBinding::new("]", PreviewPageNext, None),
    ];
    // Overlay user keymap.toml single-key chords where they map to known WiredCommands.
    for (chord, cmd) in yazi_keymap::dynamic_keybinding_specs() {
        let action_bound = match cmd {
            yazi_keymap::WiredCommand::Find | yazi_keymap::WiredCommand::FocusFilter => {
                keys.push(KeyBinding::new(chord.as_str(), WiredFind, None));
                true
            }
            yazi_keymap::WiredCommand::Search => {
                keys.push(KeyBinding::new(chord.as_str(), WiredSearch, None));
                true
            }
            yazi_keymap::WiredCommand::Cd => {
                keys.push(KeyBinding::new(chord.as_str(), WiredCd, None));
                true
            }
            yazi_keymap::WiredCommand::Sort => {
                keys.push(KeyBinding::new(chord.as_str(), WiredSort, None));
                true
            }
            yazi_keymap::WiredCommand::ToggleVisual => {
                keys.push(KeyBinding::new(chord.as_str(), WiredToggleVisual, None));
                true
            }
            yazi_keymap::WiredCommand::ToggleSelect => {
                keys.push(KeyBinding::new(chord.as_str(), WiredToggleSelect, None));
                true
            }
            yazi_keymap::WiredCommand::ToggleHidden => {
                keys.push(KeyBinding::new(chord.as_str(), WiredToggleHidden, None));
                true
            }
            yazi_keymap::WiredCommand::Back => {
                keys.push(KeyBinding::new(chord.as_str(), NavBack, None));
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

    cx.activate(true);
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


fn path_key_eq(a: &Path, b: &Path) -> bool {
    let aa = a.to_string_lossy().trim_end_matches(['\\', '/']).to_ascii_lowercase();
    let bb = b.to_string_lossy().trim_end_matches(['\\', '/']).to_ascii_lowercase();
    aa == bb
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
    PaneBg { pane: &'static str },
    Folder { pane: &'static str, path: PathBuf },
}

struct PaneSelection {
    active: &'static str,
    /// File drag: source pane + paths.
    drag_from: Option<&'static str>,
    drag_paths: Vec<PathBuf>,
    drag_start: Option<(f32, f32)>,
    dragging: bool,
    /// Live cursor while dragging (ghost overlay).
    drag_cursor: Option<(f32, f32)>,
    /// Display name for drag ghost.
    drag_label: Option<SharedString>,
    /// First drag path + is_dir for ghost icon (shell icon when available).
    drag_icon_path: Option<String>,
    drag_icon_is_dir: bool,
    /// Current drop target under cursor.
    drop_target: Option<DropTarget>,
    /// Status line message from mid-pane shell ops (drop); StoryWorkspace drains this.
    shell_op_status: Option<SharedString>,
    /// One-shot: both mid panes should refresh (async shell op finished).
    pending_refresh_mids: bool,
}

impl PaneSelection {
    fn new(cx: &mut App) -> Entity<Self> {
        cx.new(|_| Self {
            active: "mid-left",
            drag_from: None,
            drag_paths: Vec::new(),
            drag_start: None,
            dragging: false,
            drag_cursor: None,
            drag_label: None,
            drag_icon_path: None,
            drag_icon_is_dir: false,
            drop_target: None,
            shell_op_status: None,
            pending_refresh_mids: false,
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
        self.active == name
    }

    fn set_active(&mut self, name: &'static str, cx: &mut Context<Self>) {
        if self.active != name {
            self.active = name;
            cx.notify();
            cx.emit(());
        }
    }

    fn begin_file_drag(&mut self, from: &'static str, paths: Vec<PathBuf>, x: f32, y: f32, cx: &mut Context<Self>) {
        if paths.is_empty() {
            return;
        }
        let label = paths
            .first()
            .and_then(|p| p.file_name())
            .map(|n| SharedString::from(n.to_string_lossy().into_owned()))
            .unwrap_or_else(|| SharedString::from("文件"));
        let label = if paths.len() > 1 {
            SharedString::from(format!("{label} 等 {} 项", paths.len()))
        } else {
            label
        };
        let (icon_path, icon_is_dir) = paths
            .first()
            .map(|p| {
                let is_dir = p.is_dir();
                (p.to_string_lossy().into_owned(), is_dir)
            })
            .unwrap_or_else(|| (String::new(), false));
        self.drag_from = Some(from);
        self.drag_paths = paths;
        self.drag_start = Some((x, y));
        self.drag_cursor = Some((x, y));
        self.drag_label = Some(label);
        self.drag_icon_path = if icon_path.is_empty() { None } else { Some(icon_path) };
        self.drag_icon_is_dir = icon_is_dir;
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
        onto: &'static str,
        cross_mode_copy: bool,
        cx: &mut Context<Self>,
    ) -> Option<(Vec<PathBuf>, PathBuf, bool)> {
        if !self.dragging {
            self.clear_drag(cx);
            return None;
        }
        let from = match self.drag_from {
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
                    // Explorer: drop onto a folder always moves into it.
                    Some((paths, path, true))
                }
            }
            Some(DropTarget::PaneBg { pane }) if pane != from => {
                let _ = (pane, onto);
                Some((paths, PathBuf::new(), !cross_mode_copy))
            }
            Some(DropTarget::PaneBg { pane }) if pane == from => None,
            None if from != onto => Some((paths, PathBuf::new(), !cross_mode_copy)),
            _ => None,
        }
    }

    fn clear_drag(&mut self, cx: &mut Context<Self>) {
        self.drag_from = None;
        self.drag_paths.clear();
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
    media_note: String,
}

impl PreviewPanel {
    fn new(
        pane_sel: Entity<PaneSelection>,
        mid_left: Entity<MidColumnPanel>,
        mid_right: Entity<MidColumnPanel>,
        cx: &mut App,
    ) -> Entity<Self> {
        cx.new(|cx| {
            cx.observe(&mid_left, |_, _, cx| cx.notify()).detach();
            cx.observe(&mid_right, |_, _, cx| cx.notify()).detach();
            cx.observe(&pane_sel, |_, _, cx| cx.notify()).detach();
            Self {
                pane_sel,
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
                media_note: String::new(),
            }
        })
    }

    fn active_selected(&self, cx: &App) -> Option<SharedString> {
        let name = self.pane_sel.read(cx).active;
        let mid = if name == "mid-right" {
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
            self.media_note.clear();
            let pb = PathBuf::from(path_s);
            self.pdf_pages = yazi_preview::pdf_page_count(&pb).unwrap_or(1).max(1);
        }
    }

    fn page_prev(&mut self, cx: &mut Context<Self>) {
        if self.pdf_page > 1 {
            self.pdf_page -= 1;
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
        cx.notify();
    }

    fn active_mid_weak(&self, cx: &App) -> WeakEntity<MidColumnPanel> {
        if self.pane_sel.read(cx).active == "mid-right" {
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
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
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
                    yazi_preview::PreviewClass::Image => div()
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
                        .into_any_element(),
                    yazi_preview::PreviewClass::Text => {
                        let body = match yazi_preview::read_text_preview(&path, yazi_preview::MAX_TEXT_BYTES) {
                            Ok((text, trunc)) => {
                                if trunc { format!("{text}\n\n…(已截断)") } else { text }
                            }
                            Err(e) => e,
                        };
                        div()
                            .size_full()
                            .flex()
                            .flex_col()
                            .p_2()
                            .gap_1()
                            .child(div().text_xs().text_color(muted).truncate().child(path_s))
                            .child(
                                div()
                                    .id("preview-text")
                                    .flex_1()
                                    .min_h_0()
                                    .overflow_y_scroll()
                                    .text_xs()
                                    .font_family(mono)
                                    .child(body),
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
                                            .overflow_y_scroll()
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
                .overflow_y_scroll()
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

        let disk_body: AnyElement = {
            let mid = self.active_mid_weak(cx);
            let drives = list_drives_labeled();
            div()
                .id("right-disk-body")
                .flex_1()
                .min_h_0()
                .overflow_y_scroll()
                .p_1()
                .flex()
                .flex_col()
                .items_start()
                .w_full()
                .children(drives.into_iter().enumerate().map(|(i, (letter, display))| {
                    let mid = mid.clone();
                    let letter2 = letter.clone();
                    let letter_menu = letter.clone();
                    div()
                        .id(format!("right-disk-row-{i}"))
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
                        .child(file_row_icon(&format!("{letter}\\"), true))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .text_sm()
                                .truncate()
                                .child(display),
                        )
                        .on_mouse_down(MouseButton::Right, move |_, _, cx| {
                            cx.stop_propagation();
                            let root = {
                                let s = letter_menu.as_ref();
                                // letter is like "C:" → drive root "C:\"
                                let drive = s.trim_end_matches(['\\', '/']);
                                std::path::PathBuf::from(format!("{drive}\\"))
                            };
                            let (sx, sy) = win_shell_menu::cursor_pos();
                            let _ = win_shell_menu::show_shell_context_menu(&[root], sx, sy);
                        })
                        .on_click(move |_, _, cx| {
                            if let Some(mid) = mid.upgrade() {
                                mid.update(cx, |panel, cx| {
                                    panel.set_drive(letter2.clone(), cx);
                                });
                            }
                        })
                }))
                .child(
                    div()
                        .mt_2()
                        .px_1()
                        .text_xs()
                        .text_color(muted)
                        .child("预留：磁盘空间扫描与分布"),
                )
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
                                            .hover(|s| s.bg(pane_hover_bg(cx)))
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
                    div().flex_1().min_h_0().child(body_el).into_any_element()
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
                    .overflow_y_scroll()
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
                    .overflow_y_scroll()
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
                    .overflow_y_scroll()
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
                .overflow_y_scroll()
                .text_xs()
                .font_family(mono)
                .child(summary.to_string()),
        )
        .into_any_element()
}

struct LeftDockShell {
    mid: WeakEntity<MidColumnPanel>,
    focus_handle: FocusHandle,
}

impl LeftDockShell {
    fn new(mid: WeakEntity<MidColumnPanel>, cx: &mut App) -> Entity<Self> {
        cx.new(|cx| Self {
            mid,
            focus_handle: cx.focus_handle(),
        })
    }
}

impl EventEmitter<PanelEvent> for LeftDockShell {}

impl Focusable for LeftDockShell {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl BasePanel for LeftDockShell {
    fn panel_name(&self) -> &'static str {
        "left-dock"
    }

    fn closable(&self, _: &App) -> bool {
        false
    }

    fn zoomable(&self, _: &App) -> bool {
        false
    }
}

impl Panel for LeftDockShell {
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

impl Render for LeftDockShell {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let border = cx.theme().border;
        let tab_bg = tab_bar_bg(cx);
        let items = favorite_places();
        let mid = self.mid.clone();
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .id("left-dock-header")
                    .h(PATH_BAR_HEIGHT)
                    .w_full()
                    .flex_shrink_0()
                    .relative()
                    .flex()
                    .items_center()
                    .justify_center()
                    .bg(tab_bg)
                    .border_b_1()
                    .border_color(border)
                    .cursor_default()
                    .child(div().text_sm().child("收藏")),
            )
            .child(
                div()
                    .id("left-fav-body")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .p_1()
                    .flex()
                    .flex_col()
                    .items_start()
                    .w_full()
                    .on_mouse_down(
                        MouseButton::Right,
                        {
                            let mid = mid.clone();
                            move |_, _, cx| {
                                if let Some(m) = mid.upgrade() {
                                    let dir = PathBuf::from(m.read(cx).path.as_ref());
                                    let (sx, sy) = win_shell_menu::cursor_pos();
                                    let _ = win_shell_menu::show_shell_background_menu(&dir, sx, sy);
                                }
                            }
                        },
                    )
                    .children(items.into_iter().enumerate().map(|(i, (label, path))| {
                        let mid = mid.clone();
                        let path_icon = path.to_string();
                        div()
                            .id(format!("fav-{i}"))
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
                            .child(file_row_icon(&path_icon, true))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .text_sm()
                                    .truncate()
                                    .child(label),
                            )
                            .on_mouse_down(MouseButton::Right, |_, _, cx| {
                                cx.stop_propagation();
                            })
                            .on_click(move |_, _, cx| {
                                if let Some(mid) = mid.upgrade() {
                                    mid.update(cx, |panel, cx| {
                                        panel.navigate_to(path.clone(), cx);
                                    });
                                }
                            })
                    })),
            )
    }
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

struct MidColumnPanel {
    name: &'static str,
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
    /// Inline rename: path being renamed + draft name (stem when ext split).
    renaming_path: Option<SharedString>,
    rename_draft: String,
    rename_original: String,
    /// Extension without leading dot when renaming a file with ext; None for dirs/dotfiles.
    rename_ext: Option<String>,
    /// Stem is visually selected; first printable key replaces stem.
    rename_stem_selected: bool,
    pane_sel: Entity<PaneSelection>,
    focus_handle: FocusHandle,
    /// Poll fingerprint for auto-refresh.
    fs_fingerprint: u64,
    /// Visual mode (v): j/k extends selection from visual_anchor.
    visual_mode: bool,
    visual_anchor: Option<SharedString>,
    /// Inline filter bar focused ( / or Ctrl+G ).
    filter_focused: bool,
    /// Native dir watch generation (Windows) — optional.
    dir_watch_gen: u64,
    /// Single-click opens (from app settings).
    single_click_open: bool,
    /// Use Windows shell context menu (true) or custom PopupMenu.
    menu_system: bool,
    /// When settings float is open — skip row tooltips (bleed).
    suppress_tooltips: bool,
    custom_menu_items: Vec<app_settings::MenuItem>,
    /// Optional selection highlight override (0xRRGGBB).
    selection_rgb: Option<u32>,
    /// Cross-pane background drop: copy (default) or move.
    cross_pane_copy: bool,
}

impl MidColumnPanel {
    fn new(name: &'static str, pane_sel: Entity<PaneSelection>, cx: &mut App) -> Entity<Self> {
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
            col_w_size: 72.,
            col_w_mtime: 120.,
            col_w_kind: 56.,
            col_drag: None,
            renaming_path: None,
            rename_draft: String::new(),
            rename_original: String::new(),
            rename_ext: None,
            rename_stem_selected: false,
            pane_sel,
            focus_handle: cx.focus_handle(),
            fs_fingerprint: 0,
            visual_mode: false,
            visual_anchor: None,
            filter_focused: false,
            dir_watch_gen: 0,
            single_click_open: false,
            menu_system: true,
            suppress_tooltips: false,
            custom_menu_items: Vec::new(),
            selection_rgb: None,
            cross_pane_copy: true,
        })
    }

    fn begin_inline_rename(&mut self, path: SharedString, cx: &mut Context<Self>) {
        let pb = PathBuf::from(path.as_ref());
        let name = pb
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string());
        let is_dir = pb.is_dir();
        let (stem, ext) = split_rename_stem_ext(&name, is_dir);
        self.renaming_path = Some(path.clone());
        self.rename_original = name;
        self.rename_draft = stem;
        self.rename_ext = ext;
        self.rename_stem_selected = true;
        self.select_one(path, cx);
    }

    fn cancel_inline_rename(&mut self, cx: &mut Context<Self>) {
        self.renaming_path = None;
        self.rename_draft.clear();
        self.rename_original.clear();
        self.rename_ext = None;
        self.rename_stem_selected = false;
        cx.notify();
    }

    fn rename_final_name(&self) -> String {
        let stem = self.rename_draft.trim();
        match &self.rename_ext {
            Some(ext) if !ext.is_empty() => format!("{stem}.{ext}"),
            _ => stem.to_string(),
        }
    }

    fn apply_inline_rename(&mut self, cx: &mut Context<Self>) {
        let Some(old_path) = self.renaming_path.clone() else {
            return;
        };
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
        if self.visual_mode || self.filter_focused {
            self.visual_mode = false;
            self.visual_anchor = None;
            if self.filter_focused {
                self.filter_focused = false;
            }
            cx.notify();
        }
    }

    fn focus_filter(&mut self, cx: &mut Context<Self>) {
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


    fn try_accept_file_drop(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let onto = self.name;
        let pane_dest = PathBuf::from(self.path.as_ref());
        let _ = window;
        let cross_copy = self.cross_pane_copy;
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
    }

    fn activate(&mut self, cx: &mut Context<Self>) {
        let name = self.name;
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

    fn navigate_to(&mut self, path: impl Into<String>, cx: &mut Context<Self>) {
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
        cx.notify();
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
        self.name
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
        let path = self.path.clone();
        let segments = path_breadcrumb_segments(path.as_str());
        let active = self.pane_sel.read(cx).is_active(self.name);
        let at_root = is_drive_root(path.as_str());
        // Path bar: border_b only (no active black fill).

        div()
            .flex()
            .flex_col()
            .size_full()
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| this.activate(cx)),
            )
            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                let x = f32::from(event.position.x);
                let y = f32::from(event.position.y);
                this.pane_sel.update(cx, |sel, cx| {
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
                let drives = self.drives.clone();
                let entity = cx.entity().clone();
                let tab_bg = tab_bar_bg(cx);
                // Root drive segment + interactive `>` drive picker; remaining crumbs normal.
                let mut crumb_segments = segments;
                let root = if crumb_segments.is_empty() {
                    None
                } else {
                    Some(crumb_segments.remove(0))
                };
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
                    .child(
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
                                            .items_center()
                                            .justify_center()
                                            .px(pad)
                                            .py(px(1.))
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(crumb_hov))
                                            .text_sm()
                                            .child(drive_lab)
                                            .on_click(cx.listener(move |this, _, _, cx| {
                                                this.activate(cx);
                                                this.navigate_to(target_root.clone(), cx);
                                            }))
                                            .into_any_element(),
                                    );
                                    let drives_m = drives.clone();
                                    let entity_m = entity.clone();
                                    let crumb_hov_btn = crumb_hov;
                                    row.push(
                                        Button::new(format!("path-drive-pick-{}", self.name))
                                            .custom(
                                                ButtonCustomVariant::new(cx)
                                                    .color(cx.theme().transparent)
                                                    .hover(crumb_hov_btn)
                                                    .active(crumb_hov_btn)
                                                    .foreground(cx.theme().foreground),
                                            )
                                            .rounded(px(4.))
                                            .px(pad)
                                            .label(">")
                                            .tooltip("选择盘符")
                                            .cursor_default()
                                            .dropdown_menu(move |menu, window, _cx| {
                                                let mut menu = menu;
                                                for d in drives_m.clone() {
                                                    let d2 = d.clone();
                                                    let entity = entity_m.clone();
                                                    menu = menu.item(
                                                        PopupMenuItem::new(d.to_string()).on_click(
                                                            window.listener_for(
                                                                &entity,
                                                                move |this, _, _, cx| {
                                                                    this.set_drive(d2.clone(), cx);
                                                                },
                                                            ),
                                                        ),
                                                    );
                                                }
                                                menu
                                            })
                                            .into_any_element(),
                                    );
                                }
                                // Remaining path segments + chevrons (same light pad / hover).
                                for (si, (label, target)) in crumb_segments.into_iter().enumerate() {
                                    // Drive already owns the first `>`; only separate remaining segments.
                                    if si > 0 {
                                        row.push(
                                            div()
                                                .id(format!("path-chevron-{}-{}", self.name, si))
                                                .flex()
                                                .items_center()
                                                .justify_center()
                                                .px(pad)
                                                .py(px(1.))
                                                .rounded(px(4.))
                                                .cursor_default()
                                                .hover(|s| s.bg(crumb_hov))
                                                .text_sm()
                                                .child(">")
                                                .into_any_element(),
                                        );
                                    }
                                    let target_c = target.clone();
                                    row.push(
                                        div()
                                            .id(format!("path-seg-{}-{}", self.name, si))
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .px(pad)
                                            .py(px(1.))
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(crumb_hov))
                                            .text_sm()
                                            .child(label)
                                            .on_click(cx.listener(move |this, _, _, cx| {
                                                this.activate(cx);
                                                this.navigate_to(target_c.clone(), cx);
                                            }))
                                            .into_any_element(),
                                    );
                                }
                                row
                            }),
                    )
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
                        .when(!focused, |t| t.border_color(border).bg(cx.theme().background))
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
            .child({
                let mut entries = list_dir_entries(self.path.as_str(), &self.filter, self.show_hidden, self.sort_dir_first);
                sort_entries(&mut entries, self.sort_col, self.sort_asc, self.sort_dir_first);
                let selected = self.selected.clone();
                let selected_set = self.selected_set.clone();
                let name = self.name;
                let mid_entity = cx.entity().clone();
                div()
                    .id(format!("files-{}", self.name))
                    .flex_1()
                    .min_h_0()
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
                        let arrow = |col: u8| -> SharedString {
                            if sort_col != col {
                                SharedString::from("")
                            } else if sort_asc {
                                SharedString::from(" ↑")
                            } else {
                                SharedString::from(" ↓")
                            }
                        };
                        let sep = |ix: u8, id: String| {
                            div()
                                .id(id)
                                .w(px(5.))
                                .h_full()
                                .flex_shrink_0()
                                .cursor_default()
                                .on_mouse_down(
                                    MouseButton::Left,
                                    cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                                        cx.stop_propagation();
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
                        };
                        div()
                            .id(format!("cols-{}", name))
                            .w_full()
                            .h(FILE_ROW_HEIGHT)
                            .flex_shrink_0()
                            .flex()
                            .items_center()
                            .justify_start()
                            .border_b_1()
                            .border_color(border)
                            .text_xs()
                            .text_color(muted)
                            .on_mouse_move(cx.listener(|this, event: &MouseMoveEvent, _, cx| {
                                let Some((ix, start_x, start_w)) = this.col_drag else {
                                    return;
                                };
                                let dx = f32::from(event.position.x) - start_x;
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
                                cx.listener(|this, _, _, cx| {
                                    if this.col_drag.take().is_some() {
                                        cx.notify();
                                    }
                                }),
                            )
                            .child(
                                div()
                                    .id(format!("{name}-col-name"))
                                    .w(px(w_name))
                                    .min_w(px(80.))
                                    .flex_1()
                                    .flex_shrink_0()
                                    .px_1()
                                    .flex()
                                    .items_center()
                                    .cursor_default()
                                    .child(format!("名称{}", arrow(0)))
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
                            .child(sep(0, format!("{name}-sep-0")))
                            .child(
                                div()
                                    .id(format!("{name}-col-size"))
                                    .w(px(w_size))
                                    .min_w(px(40.))
                                    .flex_shrink_0()
                                    .cursor_default()
                                    .child(format!("大小{}", arrow(1)))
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
                            .child(sep(1, format!("{name}-sep-1")))
                            .child(
                                div()
                                    .id(format!("{name}-col-mtime"))
                                    .w(px(w_mtime))
                                    .min_w(px(40.))
                                    .flex_shrink_0()
                                    .cursor_default()
                                    .child(format!("修改时间{}", arrow(2)))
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
                            .child(sep(2, format!("{name}-sep-2")))
                            .child(
                                div()
                                    .id(format!("{name}-col-kind"))
                                    .w(px(w_kind))
                                    .min_w(px(40.))
                                    .flex_shrink_0()
                                    .cursor_default()
                                    .child(format!(
                                        "{}{}",
                                        if win_owner::linemode_wants_attrs(&self.linemode) {
                                            "类型/属性"
                                        } else {
                                            "类型"
                                        },
                                        arrow(3)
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

                                        .child(
                        div()
                            .id(format!("files-scroll-{}", name))
                            .flex_1()
                            .min_h_0()
                            .overflow_y_scroll()
                            .flex()
                            .flex_col()
                            .on_mouse_move(cx.listener(|this, _ev: &MouseMoveEvent, _, cx| {
                                let pane = this.name;
                                this.pane_sel.update(cx, |sel, cx| {
                                    if sel.dragging || sel.drag_from.is_some() {
                                        sel.set_drop_target(DropTarget::PaneBg { pane }, cx);
                                    }
                                });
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
                                MouseButton::Right,
                                cx.listener(|this, _ev: &MouseDownEvent, _, cx| {
                                    cx.stop_propagation();
                                    this.activate(cx);
                                    // System scheme → always native shell bg menu (STA thread).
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
                            .gap_1()
                            .when(active && up_on, |this| this.bg(pane_selected_bg(cx)))
                            .when(!up_on, |this| this.hover(|s| s.bg(pane_hover_bg(cx))))
                            .when(!up_enabled, |this| this.text_color(muted))
                            .child(Icon::new(IconName::ArrowUp).text_color(if up_enabled {
                                cx.theme().foreground
                            } else {
                                muted
                            }))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w(px(self.col_w_name.max(80.)))
                                    .text_sm()
                                    .child(".."),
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
                        let rename_ext = self.rename_ext.clone();
                        let rename_stem_selected = self.rename_stem_selected;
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
                            let stem_bg: Hsla = if rename_stem_selected {
                                rgb(0x38bdf8).into()
                            } else {
                                rgba(0x00000000).into()
                            };
                            let stem_fg: Hsla = if rename_stem_selected {
                                rgb(0xffffff).into()
                            } else {
                                cx.theme().foreground
                            };
                            let mut stem_row = div()
                                .flex_1()
                                .min_w_0()
                                .px_1()
                                .border_1()
                                .border_color(rgb(0x38bdf8))
                                .rounded(px(4.))
                                .text_sm()
                                .flex()
                                .items_center()
                                .child(
                                    div()
                                        .when(rename_stem_selected, |d| d.bg(stem_bg).text_color(stem_fg))
                                        .child(if rename_draft.is_empty() {
                                            SharedString::from(" ")
                                        } else {
                                            SharedString::from(rename_draft.clone())
                                        }),
                                );
                            if let Some(ref ext) = rename_ext {
                                stem_row = stem_row
                                    .child(
                                        div()
                                            .text_color(muted)
                                            .child(format!(".{ext}")),
                                    );
                            }
                            div()
                                .flex_1()
                                .min_w(px(w_name.max(80.)))
                                .h_full()
                                .flex()
                                .items_center()
                                .child(stem_row)
                                .into_any_element()
                        } else {
                            div()
                                .flex_1()
                                .min_w(px(w_name.max(80.)))
                                .min_w_0()
                                .text_sm()
                                .truncate()
                                .child(e.name.clone())
                                .into_any_element()
                        };
                        let row = div()
                            .id(format!("{name}-row-{i}"))
                            .w_full()
                            .h(FILE_ROW_HEIGHT)
                            .flex_shrink_0()
                            .px_1()
                            .flex()
                            .items_center()
                            .justify_start()
                            .gap_1()
                            .when(active && on, |this| {
                                // Always pane grey — never settings selection_rgb (legacy blue).
                                this.bg(pane_selected_bg(cx))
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
                            .child(name_el)
                            .child(
                                div()
                                    .w(px(5.))
                                    .flex_shrink_0(),
                            )
                            .child(
                                div()
                                    .w(px(w_size))
                                    .min_w(px(40.))
                                    .flex_shrink_0()
                                    .text_xs()
                                    .text_color(muted)
                                    .child(size_s),
                            )
                            .child(
                                div()
                                    .w(px(5.))
                                    .flex_shrink_0(),
                            )
                            .child(
                                div()
                                    .w(px(w_mtime))
                                    .min_w(px(40.))
                                    .flex_shrink_0()
                                    .text_xs()
                                    .text_color(muted)
                                    .child(mtime_s),
                            )
                            .child(
                                div()
                                    .w(px(5.))
                                    .flex_shrink_0(),
                            )
                            .child(
                                div()
                                    .w(px(w_kind))
                                    .min_w(px(40.))
                                    .flex_shrink_0()
                                    .text_xs()
                                    .text_color(muted)
                                    .truncate()
                                    .child(kind_s),
                            )
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                                    cx.stop_propagation();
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
                                    let was_inactive = !this.pane_sel.read(cx).is_active(this.name);
                                    let mods = window.modifiers();
                                    if was_inactive {
                                        this.range_anchor = Some(path.clone());
                                        this.select_one(path, cx);
                                    } else if mods.shift {
                                        this.select_range_to(path, cx);
                                    } else if mods.control {
                                        this.range_anchor = Some(path.clone());
                                        this.toggle_select(path, cx);
                                    } else {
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
                                    let from = this.name;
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
                                    let pane = this.name;
                                    this.pane_sel.update(cx, |sel, cx| {
                                        if sel.drag_from.is_none() {
                                            return;
                                        }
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
                                    // System scheme: no auto shell menu here — GPUI .context_menu
                                    // below always offers 重命名 → begin_inline_rename (+ 完整系统菜单).
                                    let _ = (window, this.menu_system);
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
                                    id: "rename".into(),
                                    label: "重命名".into(),
                                    kind: app_settings::MenuItemKind::Rename,
                                    visible: true,
                                    group: "file".into(),
                                }]
                            } else {
                                custom_menu_items.clone()
                            };
                            let full_menu = full2.clone();
                            let is_dir_menu = is_dir;
                            let entity = cx.entity();
                            let _menu_system = menu_system;
                            row.context_menu(move |menu, window, _cx| {
                                let mut menu = menu;
                                for it in items.iter() {
                                    match &it.kind {
                                        app_settings::MenuItemKind::Separator => {
                                            menu = menu.separator();
                                        }
                                        app_settings::MenuItemKind::GroupHeader => {
                                            menu = menu.item(PopupMenuItem::new(it.label.clone()));
                                        }
                                        app_settings::MenuItemKind::Open => {
                                            let p = full_menu.clone();
                                            let d = is_dir_menu;
                                            let ent = entity.clone();
                                            menu = menu.item(PopupMenuItem::new(it.label.clone()).on_click({
                                                window.listener_for(&ent, move |this, _, _, cx| {
                                                    this.open_path(p.clone(), d, cx);
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::Rename => {
                                            let p = SharedString::from(full_menu.clone());
                                            let ent = entity.clone();
                                            menu = menu.item(PopupMenuItem::new(it.label.clone()).on_click({
                                                window.listener_for(&ent, move |this, _, window, cx| {
                                                    this.begin_inline_rename(p.clone(), cx);
                                                    this.focus_handle.focus(window, cx);
                                                    cx.notify();
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::Copy | app_settings::MenuItemKind::Cut => {
                                            let cut = matches!(it.kind, app_settings::MenuItemKind::Cut);
                                            let ent = entity.clone();
                                            menu = menu.item(PopupMenuItem::new(it.label.clone()).on_click({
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
                                            menu = menu.item(PopupMenuItem::new(it.label.clone()).on_click({
                                                window.listener_for(&ent, move |_this, _, _, cx| {
                                                    // Paste is handled best from workspace; keep shell verb fallback note.
                                                    let _ = cx;
                                                })
                                            }));
                                        }
                                        app_settings::MenuItemKind::Delete => {
                                            let ent = entity.clone();
                                            menu = menu.item(PopupMenuItem::new(it.label.clone()).on_click({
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
                                            menu = menu.item(PopupMenuItem::new(it.label.clone()).on_click(move |_, _, _| {
                                                let p = PathBuf::from(paths_r.as_str());
                                                if verb.eq_ignore_ascii_case("properties") {
                                                    open_shell_properties(paths_r.as_str());
                                                } else {
                                                    let paths = vec![p];
                                                    let (sx, sy) = win_shell_menu::cursor_pos();
                                                    let _ = win_shell_menu::show_shell_context_menu(&paths, sx, sy);
                                                }
                                            }));
                                        }
                                    }
                                }
                                // Trailing system menu entry
                                let paths_sys = full_menu.clone();
                                menu = menu.separator().item(PopupMenuItem::new("完整系统菜单…").on_click(move |_, _, _| {
                                    let paths = vec![PathBuf::from(paths_sys.as_str())];
                                    let (sx, sy) = win_shell_menu::cursor_pos();
                                    let _ = win_shell_menu::show_shell_context_menu(&paths, sx, sy);
                                }));
                                menu
                            })
                            .into_any_element()
                        }
                        })
                    })
                    ) // files-scroll
            })
    }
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
    /// Per-tab mid pane paths (keyed by tab id).
    tab_states: std::collections::HashMap<usize, TabPaneState>,
    active_tab: usize,
    tab_anim_from: usize,
    tab_anim_epoch: u64,
    next_tab_id: usize,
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
        cx.new(|cx| Self {
            workspace_tabs: vec![
                (1, SharedString::from("页签1")),
                (2, SharedString::from("页签2")),
                (3, SharedString::from("页签3")),
            ],
            pinned_tabs: std::collections::HashSet::new(),
            tab_states,
            active_tab: 0,
            tab_anim_from: 0,
            tab_anim_epoch: 0,
            next_tab_id: 4,
            mid_left,
            mid_right,
            focus_handle: cx.focus_handle(),
        })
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
        let border = cx.theme().border;
        // Workspace tabs live in the window title bar (StoryWorkspace chrome).
        div()
            .flex()
            .flex_col()
            .size_full()
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .w_full()
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .h_full()
                            .border_r_1()
                            .border_color(border)
                            .child(self.mid_left.clone()),
                    )
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .h_full()
                            .child(self.mid_right.clone()),
                    ),
            )
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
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
    conflict_prompt: Option<PasteConflict>,
    search_hits: Vec<yazi_search::SearchHit>,
    search_hits_open: bool,
    search_needle: String,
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
    /// Spotter (fuzzy jump) overlay.
    spotter_open: bool,
    spotter_input: Entity<InputState>,
    spotter_index: usize,
    /// which-key leader hint.
    which_key_open: bool,
    _which_key_task: Option<Task<()>>,
    /// Debounced session persist.
    _session_save_task: Option<Task<()>>,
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
        let center_shell =
            Self::reset_default_layout(weak_dock_area, pane_sel.clone(), window, cx);
        let mid_left = center_shell.read(cx).mid_left.clone();
        let mid_right = center_shell.read(cx).mid_right.clone();
        let search_input =
            cx.new(|cx| InputState::new(window, cx).placeholder("搜索"));
        cx.subscribe(&search_input, |this, input, event, cx| {
            if matches!(event, InputEvent::Change) {
                if this.recursive_search {
                    this.apply_search_filter(cx);
                } else {
                    let needle = input.read(cx).value().to_string();
                    this.search_hits.clear();
                    this.search_hits_open = false;
                    this.active_mid(cx).update(cx, |p, cx| {
                        p.filter = needle;
                        p.refresh(cx);
                    });
                }
            }
        })
        .detach();
        cx.subscribe(&pane_sel, |this, sel, _, cx| {
            let (status, do_refresh) = sel.update(cx, |s, _| {
                (s.shell_op_status.take(), std::mem::take(&mut s.pending_refresh_mids))
            });
            if let Some(msg) = status {
                this.status_msg = msg;
            }
            if do_refresh {
                this.mid_left.update(cx, |m, cx| {
                    m.fs_fingerprint = m.fs_fingerprint.wrapping_add(1);
                    cx.notify();
                });
                this.mid_right.update(cx, |m, cx| {
                    m.fs_fingerprint = m.fs_fingerprint.wrapping_add(1);
                    cx.notify();
                });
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
            conflict_prompt: None,
            search_hits: Vec::new(),
            search_hits_open: false,
            search_needle: String::new(),
            bg_tasks: Vec::new(),
            next_task_id: 1,
            tasks_open: false,
            layout_cycle: 0,
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            tab_rename_ix: None,
            tab_rename_draft: String::new(),
            tab_rename_selected: false,
            spotter_open: false,
            spotter_input: cx.new(|cx| InputState::new(window, cx).placeholder("快速跳转…")),
            settings_theme_input: cx.new(|cx| InputState::new(window, cx).placeholder("主题名称")),
            remote_host_input: cx.new(|cx| InputState::new(window, cx).placeholder("主机")),
            remote_port_input: cx.new(|cx| InputState::new(window, cx).placeholder("22")),
            remote_user_input: cx.new(|cx| InputState::new(window, cx).placeholder("用户")),
            remote_key_input: cx.new(|cx| InputState::new(window, cx).placeholder("密钥路径")),
            remote_pass_input: cx.new(|cx| InputState::new(window, cx).placeholder("密码")),
            remote_path_input: cx.new(|cx| InputState::new(window, cx).placeholder("远程路径")),
            spotter_index: 0,
            which_key_open: false,
            _which_key_task: None,
            _session_save_task: None,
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
        for mid in [&self.mid_left, &self.mid_right] {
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

    fn active_mid(&self, cx: &App) -> Entity<MidColumnPanel> {
        if self.pane_sel.read(cx).active == "mid-right" {
            self.mid_right.clone()
        } else {
            self.mid_left.clone()
        }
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
    ) -> Entity<CenterShell> {
        let center_shell = CenterShell::new(pane_sel.clone(), cx);
        let mid_left_e = center_shell.read(cx).mid_left.clone();
        let mid_right_e = center_shell.read(cx).mid_right.clone();
        let left = LeftDockShell::new(mid_left_e.downgrade(), cx);
        let preview = PreviewPanel::new(pane_sel, mid_left_e, mid_right_e, cx);

        let left_panels = DockLayout::tabs().panel_view(panel_handle(left), cx);

        let center = DockLayout::tabs().panel_view(panel_handle(center_shell.clone()), cx);
        let right_panels = DockLayout::tabs().panel_view(panel_handle(preview), cx);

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
        center_shell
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
                    window.activate_window();
                    let title = if yazi_chooser::ChooserMode::parse_args(std::env::args()).enabled() {
                        "DuckCommander [Chooser]"
                    } else {
                        "DuckCommander"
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
        let paths = self.selected_paths(cx);
        if paths.is_empty() {
            self.set_status("未选中文件", cx);
            return;
        }
        let dest_dir = PathBuf::from(self.active_mid(cx).read(cx).path.as_ref());
        let mut ok = 0usize;
        let mut err = String::new();
        for src in paths {
            let name = src.file_name().map(|n| n.to_os_string()).unwrap_or_default();
            let dest = yazi_ops::unique_child_path(&dest_dir, &name.to_string_lossy());
            #[cfg(windows)]
            let res = if symbolic {
                std::os::windows::fs::symlink_file(&src, &dest)
                    .or_else(|_| std::os::windows::fs::symlink_dir(&src, &dest))
            } else {
                std::fs::hard_link(&src, &dest)
            };
            #[cfg(not(windows))]
            let res = if symbolic {
                std::os::unix::fs::symlink(&src, &dest)
            } else {
                std::fs::hard_link(&src, &dest)
            };
            match res {
                Ok(()) => ok += 1,
                Err(e) => {
                    if !err.is_empty() { err.push_str("; "); }
                    err.push_str(&format!("{e}"));
                }
            }
        }
        if err.is_empty() {
            self.set_status(format!("已创建 {ok} 个{}", if symbolic { "符号链接" } else { "硬链接" }), cx);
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
            RenameSelection => self.rename_selection(cx),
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
            NewFile => self.create_in_active(false, cx),
            NewFolder => self.create_in_active(true, cx),
            BulkRename => { self.bulk_rename_open = true; cx.notify(); }
            FocusSearch => {
                self.set_status("请点击标题栏搜索框", cx);
                let _ = window;
            }
        }
        cx.notify();
    }

    fn create_in_active(&mut self, is_dir: bool, cx: &mut Context<Self>) {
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
                    mid.begin_inline_rename(path, cx);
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
                    this.mid_left.update(cx, |m, cx| {
                        m.fs_fingerprint = m.fs_fingerprint.wrapping_add(1);
                        cx.notify();
                    });
                    this.mid_right.update(cx, |m, cx| {
                        m.fs_fingerprint = m.fs_fingerprint.wrapping_add(1);
                        cx.notify();
                    });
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
            self.mid_left.update(cx, |_m, cx| cx.notify());
            self.mid_right.update(cx, |_m, cx| cx.notify());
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

    fn rename_selection(&mut self, cx: &mut Context<Self>) {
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
            m.begin_inline_rename(s, cx);
        });
        self.set_status("重命名中：Enter 确认 / Esc 取消", cx);
    }

    fn begin_tab_rename(&mut self, ix: usize, cx: &mut Context<Self>) {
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
        self.tab_rename_draft = title;
        self.tab_rename_selected = true;
        cx.notify();
    }

    fn apply_tab_rename(&mut self, cx: &mut Context<Self>) {
        let Some(ix) = self.tab_rename_ix.take() else {
            return;
        };
        let draft = self.tab_rename_draft.trim().to_string();
        self.tab_rename_draft.clear();
        self.tab_rename_selected = false;
        if !draft.is_empty() {
            self.center_shell.update(cx, |shell, cx| {
                shell.rename_workspace_tab(ix, draft, cx);
            });
        }
        cx.notify();
    }

    fn cancel_tab_rename(&mut self, cx: &mut Context<Self>) {
        self.tab_rename_ix = None;
        self.tab_rename_draft.clear();
        self.tab_rename_selected = false;
        cx.notify();
    }

    /// If tab inline rename is active, consume `ch` into the draft and return true.
    fn try_tab_rename_type(&mut self, ch: &str, cx: &mut Context<Self>) -> bool {
        if self.tab_rename_ix.is_none() {
            return false;
        }
        if ch == "\x08" {
            if self.tab_rename_selected {
                self.tab_rename_draft.clear();
                self.tab_rename_selected = false;
            } else {
                self.tab_rename_draft.pop();
            }
        } else {
            let printable: String = ch.chars().filter(|c| !c.is_control()).collect();
            if printable.is_empty() {
                return true;
            }
            if self.tab_rename_selected {
                self.tab_rename_draft = printable;
                self.tab_rename_selected = false;
            } else {
                self.tab_rename_draft.push_str(&printable);
            }
        }
        cx.notify();
        true
    }

    fn open_recycle_bin(&mut self, cx: &mut Context<Self>) {
        let r = std::process::Command::new("explorer")
            .arg("shell:RecycleBinFolder")
            .spawn();
        match r {
            Ok(_) => self.set_status("已打开回收站", cx),
            Err(e) => self.set_status(format!("打开回收站失败: {e}"), cx),
        }
    }

    fn apply_search_filter(&mut self, cx: &mut Context<Self>) {
        let needle = self.search_input.read(cx).value().to_string();
        self.search_needle = needle.clone();
        if self.recursive_search && !needle.trim().is_empty() {
            let mut hits = Vec::new();
            let mut truncated = false;
            let drives = list_drive_letters();
            for d in drives {
                if hits.len() >= yazi_search::MAX_RESULTS {
                    truncated = true;
                    break;
                }
                let root = PathBuf::from(format!("{}\\", d));
                let out = yazi_search::search_names(&root, &needle);
                truncated |= out.truncated;
                for h in out.hits {
                    hits.push(h);
                    if hits.len() >= yazi_search::MAX_RESULTS {
                        truncated = true;
                        break;
                    }
                }
            }
            let n = hits.len();
            self.search_hits = hits;
            self.search_hits_open = !self.search_hits.is_empty();
            self.active_mid(cx).update(cx, |p, cx| {
                p.filter = String::new();
                cx.notify();
            });
            self.set_status(
                format!(
                    "全局搜索 {} 条{}",
                    n,
                    if truncated { "（已截断）" } else { "" }
                ),
                cx,
            );
        } else {
            self.search_hits.clear();
            self.search_hits_open = false;
            self.active_mid(cx).update(cx, |p, cx| {
                p.filter = needle;
                cx.notify();
            });
            self.set_status("已应用当前目录过滤", cx);
        }
    }

    fn navigate_search_hit(&mut self, path: PathBuf, is_dir: bool, cx: &mut Context<Self>) {
        self.active_mid(cx).update(cx, |m, cx| {
            if is_dir {
                m.navigate_to(path.to_string_lossy().to_string(), cx);
            } else if let Some(parent) = path.parent() {
                m.navigate_to(parent.to_string_lossy().to_string(), cx);
                m.select_one(
                    SharedString::from(path.to_string_lossy().to_string()),
                    cx,
                );
            } else {
                m.navigate_to(path.to_string_lossy().to_string(), cx);
            }
        });
        self.search_hits_open = false;
        cx.notify();
    }


    fn overlays_block_keys(&self, cx: &App) -> bool {
        if self.palette_open
            || self.keymap_open
            || self.settings_open
            || self.settings_float.open
            || self.remote_open
            || self.bulk_rename_open
            || self.search_hits_open
            || self.spotter_open
            || self.tab_rename_ix.is_some()
        {
            return true;
        }
        self.active_mid(cx).read(cx).renaming_path.is_some()
    }

    /// Block single-letter wired keys while typing in overlays/inputs (which-key itself OK).
    fn block_wired_letter(&self, cx: &App) -> bool {
        if self.overlays_block_keys(cx) {
            return true;
        }
        self.active_mid(cx).read(cx).filter_focused
    }

    /// If pane filter is focused, consume `ch` into the filter and return true.
    fn try_filter_type(&mut self, ch: &str, cx: &mut Context<Self>) -> bool {
        let focused = self.active_mid(cx).read(cx).filter_focused;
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
            Rename => self.rename_selection(cx),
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
                self.set_status("搜索：请在标题栏搜索框输入（全局）", cx);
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
                    left_path: shell.mid_left.read(cx).path.to_string(),
                    right_path: shell.mid_right.read(cx).path.to_string(),
                }
            } else if let Some(s) = shell.tab_states.get(id) {
                session::SessionTab {
                    id: *id,
                    title: title.to_string(),
                    pinned: shell.pinned_tabs.contains(id),
                    left_path: s.left_path.to_string(),
                    right_path: s.right_path.to_string(),
                }
            } else {
                session::SessionTab {
                    id: *id,
                    title: title.to_string(),
                    pinned: shell.pinned_tabs.contains(id),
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
        self.set_status(
            if next {
                "预览下一页/帧（预览面板「下一页」或 ]）"
            } else {
                "预览上一页/帧（预览面板「上一页」或 [）"
            },
            cx,
        );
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
        self.save_session_now(cx);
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
            }
            shell.workspace_tabs = workspace_tabs;
            shell.tab_states = tab_states;
            shell.pinned_tabs = pinned;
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
                        // Poll fingerprints + native generation bumps.
                        for (mid, is_left) in [(&this.mid_left, true), (&this.mid_right, false)] {
                            mid.update(cx, |m, cx| {
                                if m.renaming_path.is_some() {
                                    return;
                                }
                                let native_bump = if is_left {
                                    left_gen.map(|g| g != m.dir_watch_gen).unwrap_or(false)
                                } else {
                                    right_gen.map(|g| g != m.dir_watch_gen).unwrap_or(false)
                                };
                                if let Some(g) = if is_left { left_gen } else { right_gen } {
                                    m.dir_watch_gen = g;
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
        let mut entries = list_dir_entries(mid.path.as_str(), "", mid.show_hidden, mid.sort_dir_first);
        // Shallow one-level into subdirs (cheap cap).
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
        entries
            .into_iter()
            .take(80)
            .map(|e| (e.name, e.full, e.is_dir))
            .collect()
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
        if app_settings::migrate_legacy_selection_blue(&mut self.app_settings) {
            let _ = app_settings::save(&self.app_settings);
        }
        let single = matches!(self.app_settings.pane_click, app_settings::PaneClickMode::Open);
        let system = self.app_settings.is_system_menu();
        let items = self.app_settings.visible_custom_items();
        // Keep selection_rgb for settings UI; mid panes always paint pane_selected_bg (grey).
        let sel = app_settings::parse_hex_u32(&self.app_settings.colors.selection);
        let cross_copy = matches!(
            self.app_settings.cross_pane_drag,
            app_settings::CrossPaneDragMode::Copy
        );
        for mid in [&self.mid_left, &self.mid_right] {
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
        let _ = app_settings::save(&self.app_settings);
        let _ = cx;
    }

    fn set_mids_suppress_tooltips(&mut self, on: bool, cx: &mut Context<Self>) {
        for mid in [&self.mid_left, &self.mid_right] {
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
                                let _ = app_settings::save(&this.app_settings);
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
        // Switch default palette colors when matching builtin
        if mode == "dark" {
            if self.app_settings.active_theme.as_deref() == Some("Default Light") {
                let _ = self.app_settings.apply_named_theme("Default Dark");
            }
        } else if self.app_settings.active_theme.as_deref() == Some("Default Dark") {
            let _ = self.app_settings.apply_named_theme("Default Light");
        }
        let _ = app_settings::save(&self.app_settings);
        self.schedule_session_save(cx);
        self.refresh_color_pickers_from_settings(window, cx);
        cx.notify();
    }

    fn apply_settings_theme(&mut self, name: &str, window: &mut Window, cx: &mut Context<Self>) {
        if !self.app_settings.apply_named_theme(name) {
            return;
        }
        let mode = self.app_settings.appearance.clone();
        self.appearance = mode.clone();
        let next = if mode == "dark" { ThemeMode::Dark } else { ThemeMode::Light };
        Theme::change(next, Some(window), cx);
        let _ = app_settings::save(&self.app_settings);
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
        let _ = app_settings::save(&self.app_settings);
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
        let _ = app_settings::save(&self.app_settings);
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
        let _ = app_settings::save(&self.app_settings);
        self.sync_app_settings_to_mids(cx);
        cx.notify();
    }

    fn menu_item_insert_sep_after(&mut self, index: usize, cx: &mut Context<Self>) {
        let scheme_id = self.app_settings.active_menu_scheme.clone();
        if let Some(s) = self.app_settings.menu_schemes.iter_mut().find(|s| s.id == scheme_id) {
            let id = format!("sep-{}", s.items.len() + 1);
            let item = app_settings::MenuItem {
                id,
                label: String::new(),
                kind: app_settings::MenuItemKind::Separator,
                visible: true,
                group: String::new(),
            };
            let at = (index + 1).min(s.items.len());
            s.items.insert(at, item);
        }
        let _ = app_settings::save(&self.app_settings);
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
                id, label: String::new(), kind: app_settings::MenuItemKind::Separator,
                visible: true, group: String::new(),
            },
            "open" => app_settings::MenuItem {
                id, label: "打开".into(), kind: app_settings::MenuItemKind::Open,
                visible: true, group: "file".into(),
            },
            "rename" => app_settings::MenuItem {
                id, label: "重命名".into(), kind: app_settings::MenuItemKind::Rename,
                visible: true, group: "file".into(),
            },
            "copy" => app_settings::MenuItem {
                id, label: "复制".into(), kind: app_settings::MenuItemKind::Copy,
                visible: true, group: "edit".into(),
            },
            "cut" => app_settings::MenuItem {
                id, label: "剪切".into(), kind: app_settings::MenuItemKind::Cut,
                visible: true, group: "edit".into(),
            },
            "paste" => app_settings::MenuItem {
                id, label: "粘贴".into(), kind: app_settings::MenuItemKind::Paste,
                visible: true, group: "edit".into(),
            },
            "delete" => app_settings::MenuItem {
                id, label: "删除".into(), kind: app_settings::MenuItemKind::Delete,
                visible: true, group: "file".into(),
            },
            _ => return,
        };
        s.items.push(item);
        let _ = app_settings::save(&self.app_settings);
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
        self.search_hits_open = false;
        self.spotter_open = false;
        self.which_key_open = false;
        self._which_key_task = None;
        self.tab_rename_ix = None;
        self.tab_rename_draft.clear();
        self.tab_rename_selected = false;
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
        match yazi_remote::download_file(&self.remote_session, &sel, &local) {
            Ok(dest) => {
                self.remote_status = SharedString::from(format!("已下载 → {}", dest.display()));
                self.active_mid(cx).update(cx, |m, cx| m.refresh(cx));
                self.set_status(format!("远程下载完成: {}", dest.display()), cx);
            }
            Err(e) => self.remote_status = SharedString::from(e),
        }
        cx.notify();
    }

    fn remote_upload_local_selection(&mut self, cx: &mut Context<Self>) {
        let paths = self.selected_paths(cx);
        let Some(src) = paths.first() else {
            self.remote_status = SharedString::from("请先在本地窗格选中要上传的文件");
            cx.notify();
            return;
        };
        if src.is_dir() {
            self.remote_status = SharedString::from("首版仅支持上传单个文件（非目录）");
            cx.notify();
            return;
        }
        match yazi_remote::upload_file(&self.remote_session, src, &self.remote_session.cwd) {
            Ok(remote) => {
                self.remote_status = SharedString::from(format!("已上传 → {remote}"));
                self.remote_refresh(cx);
                self.set_status(format!("远程上传完成: {remote}"), cx);
            }
            Err(e) => {
                self.remote_status = SharedString::from(e);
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
        let chrome_border = app_settings::parse_hex_u32(&self.app_settings.colors.border)
            .map(rgb)
            .unwrap_or_else(|| border.into());
        // Titlebar / chrome glyph color: light theme → dark glyph; dark → light. No Button gray hover.
        let icon_fg: Hsla = if cx.theme().mode.is_dark() {
            rgb(0xf0f0f0).into()
        } else {
            rgb(0x222222).into()
        };

        div()
            .id("story-workspace")
            .relative()
            .size_full()
            .flex()
            .flex_col()
            .font_family(mono.clone())
            .text_size(px(14.))
            .on_mouse_move(cx.listener(|this, ev: &MouseMoveEvent, _, cx| {
                let x = f32::from(ev.position.x);
                let y = f32::from(ev.position.y);
                this.pane_sel.update(cx, |sel, cx| {
                    if sel.drag_from.is_some() {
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
            .on_action(cx.listener(|this, _: &CopyFiles, _, cx| this.copy_selection(false, cx)))
            .on_action(cx.listener(|this, _: &CutFiles, _, cx| this.copy_selection(true, cx)))
            .on_action(cx.listener(|this, _: &PasteFiles, _, cx| this.paste_clipboard(cx)))
            .on_action(cx.listener(|this, _: &DeleteFiles, _, cx| this.delete_selection(cx)))
            .on_action(cx.listener(|this, _: &PermanentDeleteFiles, _, cx| {
                this.permanent_delete_selection(cx)
            }))
            .on_action(cx.listener(|this, _: &UndoEdit, _, cx| this.undo_edit(cx)))
            .on_action(cx.listener(|this, _: &RedoEdit, _, cx| this.redo_edit(cx)))
            .on_action(cx.listener(|this, _: &RenameFile, window, cx| {
                this.rename_selection(cx);
                this.active_mid(cx).read(cx).focus_handle(cx).focus(window, cx);
            }))
            .on_action(cx.listener(|this, _: &OpenSelected, window, cx| {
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
                let renaming = this.active_mid(cx).read(cx).renaming_path.is_some();
                if renaming {
                    this.active_mid(cx).update(cx, |m, cx| m.apply_inline_rename(cx));
                    return;
                }
                this.enter_or_open_selection(cx);
            }))
            .on_action(cx.listener(|this, _: &FocusFind, window, cx| {
                // Ctrl+F: title search; also enable pane filter as Yazi-like find.
                this.active_mid(cx).update(cx, |m, cx| m.focus_filter(cx));
                this.search_input.read(cx).focus_handle(cx).focus(window, cx);
                this.set_status("过滤/搜索已聚焦（窗格过滤 + 标题栏搜索）", cx);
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
                    || this.search_hits_open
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
                if this.try_tab_rename_type("\x08", cx) {
                    return;
                }
                if this.active_mid(cx).read(cx).renaming_path.is_some() {
                    this.active_mid(cx).update(cx, |m, cx| m.append_rename_char("\x08", cx));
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
                        .child({
                let shell = self.center_shell.read(cx);
                let active = shell.active_tab;
                let tabs = shell.workspace_tabs.clone();
                let pinned = shell.pinned_tabs.clone();
                TitleBar::new()
                    .h(CHROME_TITLE_HEIGHT)
                    .bg(title_bg)
                    .child(
                        div()
                            .id("chrome-titlebar")
                            .h(CHROME_TITLE_HEIGHT)
                            .w_full()
                            .flex()
                            .items_center()
                            .min_w_0()
                            // LOGO: counteract TitleBar TITLE_BAR_LEFT_PADDING (12) → 5px from window edge
                            .child(
                                div()
                                    .ml(px(-7.))
                                    .pl(px(0.))
                                    .pr(px(8.))
                                    .h_full()
                                    .flex()
                                    .items_center()
                                    .flex_shrink_0()
                                    .child(titlebar_logo_img(cx.theme().mode.is_dark())),
                            )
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
                                    .selected_index(active)
                                    .on_click(cx.listener(|this, ix: &usize, _, cx| {
                                        let ix = *ix;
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
                                    // Pinned: red Tabler pin SVG prefix + plain title (no 📌 emoji).
                                    let mut tab = if renaming_this {
                                        // Highlight characters only via prefix text chip (no border/chrome).
                                        Tab::new()
                                            .min_w(px(100.))
                                            .prefix(
                                                div()
                                                    .when(tab_ren_sel, |d| d.bg(tab_sel_bg))
                                                    .child(label_ss.clone()),
                                            )
                                            .label("")
                                    } else if is_pinned {
                                        Tab::new()
                                            .min_w(px(100.))
                                            .prefix(
                                                Icon::default()
                                                    .data(PINNED_SVG)
                                                    .w(px(14.))
                                                    .h(px(14.))
                                                    .text_color(rgb(0xe11d48)),
                                            )
                                            .label(label_ss)
                                    } else {
                                        Tab::new().min_w(px(100.)).label(label_ss)
                                    };
                                    // Selected unpinned: close X. muted_foreground = dark X on
                                    // Segmented's light raised segment (kit demo parity).
                                    // Selected pinned / renaming: still no close X.
                                    if is_sel && !is_pinned && !renaming_this {
                                        tab = tab.suffix(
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
                                        );
                                    }
                                    let ctx_tab_ix2 = ctx_tab_ix.clone();
                                    tab = tab
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(move |this, ev: &MouseDownEvent, _, cx| {
                                                if ev.click_count >= 2 {
                                                    this.begin_tab_rename(ix, cx);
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
                                let tabs_for_menu = self.center_shell.read(cx).workspace_tabs.clone();
                                div()
                                    .flex()
                                    .items_center()
                                    .min_w_0()
                                    .h_full()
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
                                            .h_full()
                                            .child(tab_bar)
                                            .context_menu({
                                                let ctx_tab_ix = ctx_tab_ix.clone();
                                                move |menu, window, _cx| {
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
                                                    if is_pinned {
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
                                                            window.listener_for(&entity, move |this, _, _, cx| {
                                                                this.begin_tab_rename(ix, cx);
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
                                                    }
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
                            .child(div().flex_1())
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
                                            .id("github")
                                            .size(px(28.))
                                            .flex()
                                            .items_center()
                                            .justify_center()
                                            .rounded(px(4.))
                                            .cursor_default()
                                            .hover(|s| s.bg(chrome_hover_bg(cx)))
                                            .tooltip(|window, cx| {
                                                Tooltip::new("GitHub").build(window, cx)
                                            })
                                            .child(
                                                Icon::new(IconName::Github).text_color(icon_fg),
                                            )
                                            .on_mouse_down(MouseButton::Left, |_, _, cx| {
                                                cx.stop_propagation();
                                                cx.open_url("https://github.com/longbridge/gpui-kit");
                                            }),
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
                                            .tooltip(|window, cx| {
                                                Tooltip::new("主题").build(window, cx)
                                            })
                                            .child(
                                                Icon::new(IconName::Sun).text_color(icon_fg),
                                            )
                                            .on_mouse_down(
                                                MouseButton::Left,
                                                cx.listener(|this, _, window, cx| {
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
                                            .tooltip(|window, cx| {
                                                Tooltip::new("设置").build(window, cx)
                                            })
                                            .child(
                                                Icon::new(IconName::Settings2).text_color(icon_fg),
                                            )
                                            .on_mouse_down(
                                                MouseButton::Left,
                                                cx.listener(|this, _, window, cx| {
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
                    .bg(tab_bar_bg(cx))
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
                                this.rename_selection(cx);
                                this.active_mid(cx).read(cx).focus_handle(cx).focus(window, cx);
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
                            cx.listener(|this, _, _, cx| {
                                this.create_in_active(false, cx);
                            }),
                        ),
                    )
                    .child(
                        Self::tool_btn("new-folder", IconName::Folder, "新建文件夹", cx).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.create_in_active(true, cx);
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
                    .child(Separator::vertical().h(px(20.)))
                    .child(
                        Self::tool_btn("layout", IconName::LayoutDashboard, "布局切换", cx).on_click(
                            cx.listener(|this, _, window, cx| this.cycle_layout(window, cx)),
                        ),
                    )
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
                    .child(
                        Button::new("recursive-search")
                            .ghost()
                            .icon(IconName::FolderOpen)
                            .selected(self.recursive_search)
                            .tooltip("全局搜索")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.recursive_search = !this.recursive_search;
                                if this.recursive_search {
                                    this.apply_search_filter(cx);
                                } else {
                                    this.search_hits.clear();
                                    this.search_hits_open = false;
                                    this.search_needle.clear();
                                }
                                cx.notify();
                            })),
                    )
                    .child(
                        div()
                            .id("chrome-search")
                            .w(px(260.))
                            .border_1()
                            .border_color(rgb(0xd0d0d0))
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(|this, _, window, cx| {
                                    cx.stop_propagation();
                                    this.search_input.read(cx).focus_handle(cx).focus(window, cx);
                                }),
                            )
                            .child(
                                Input::new(&self.search_input)
                                    .appearance(false)
                                    .prefix(
                                        Icon::new(IconName::Search)
                                            .text_color(cx.theme().muted_foreground),
                                    )
                                    .cleanable(true),
                            ),
                    )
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
            .child(div().flex_1().min_h_0().child(self.dock_area.clone()))
            .child({
                let task_n = self.bg_tasks.len();
                let tasks_open = self.tasks_open;
                let tasks = self.bg_tasks.clone();
                div()
                    .relative()
                    .w_full()
                    .child(
                        StatusBar::new()
                            .border_color(border)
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
                                    }),
                            )
                            .child(
                                div()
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
                                        if nsel > 1 {
                                            s.push_str(&format!("已选 {nsel} · "));
                                        } else if nsel == 1 {
                                            s.push_str("已选 1 · ");
                                        }
                                        let _ = mid;
                                        s.push_str(self.status_msg.as_ref());
                                        SharedString::from(s)
                                    }),
                            )
                            .right(
                                Button::new("toggle-right")
                                    .ghost()
                                    .xsmall()
                                    .icon(IconName::PanelRight)
                                    .on_click(cx.listener(|this, _, window, cx| {
                                        this.dock_area.update(cx, |dock, cx| {
                                            dock.toggle_dock(DockPlacement::Right, window, cx);
                                        });
                                    })),
                            ),
                    )
                    .when(tasks_open, |this| {
                        this.child(
                            div()
                                .id("bg-tasks-popover")
                                .absolute()
                                .left(px(8.))
                                .bottom(px(36.))
                                .w(px(400.))
                                .max_h(px(320.))
                                .overflow_y_scroll()
                                .flex()
                                .flex_col()
                                .gap_2()
                                .p_3()
                                .rounded(px(0.))
                                .border_1()
                                .border_color(cx.theme().border)
                                .bg(cx.theme().background)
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
                                        .bg(cx.theme().background)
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
                                .bg(cx.theme().background)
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
                                        .overflow_y_scroll()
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
                                .bg(cx.theme().background)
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
                let label = sel
                    .drag_label
                    .clone()
                    .unwrap_or_else(|| SharedString::from("文件"));
                let from = sel.drag_from;
                let cross_other = match (&from, &sel.drop_target) {
                    (Some(src), Some(DropTarget::PaneBg { pane })) => *src != *pane,
                    _ => false,
                };
                let over_folder = matches!(sel.drop_target, Some(DropTarget::Folder { .. }));
                // Dark grey badge: move = IconName::Replace (toolbar cut); copy = white +.
                let show_badge = over_folder || cross_other;
                let move_badge = over_folder
                    || (cross_other
                        && matches!(
                            self.app_settings.cross_pane_drag,
                            app_settings::CrossPaneDragMode::Move
                        ));
                let icon_path = sel.drag_icon_path.clone().unwrap_or_default();
                let icon_is_dir = sel.drag_icon_is_dir;
                let ghost_bg: Hsla = if cx.theme().mode.is_dark() {
                    rgb(0x1e1e1e).into()
                } else {
                    rgb(0xffffff).into()
                };
                let badge_bg: Hsla = rgb(0x5a5a5a).into();
                let badge_fg: Hsla = rgb(0xffffff).into();
                el.child(
                    div()
                        .id("drag-ghost")
                        .absolute()
                        .left(px(gx + 14.))
                        .top(px(gy + 14.))
                        .h(px(28.))
                        .px_2()
                        .flex()
                        .items_center()
                        .gap_1()
                        .rounded(px(4.))
                        .border_1()
                        .border_color(rgb(0xf5f5f5))
                        .bg(ghost_bg)
                        .child(
                            div().when(show_badge, |d| {
                                let chip = d
                                    .absolute()
                                    .left(px(-6.))
                                    .top(px(-8.))
                                    .w(px(16.))
                                    .h(px(16.))
                                    .flex()
                                    .items_center()
                                    .justify_center()
                                    .rounded(px(3.))
                                    .bg(badge_bg)
                                    .text_color(badge_fg);
                                if move_badge {
                                    chip.child(
                                        Icon::new(IconName::Replace).text_color(badge_fg),
                                    )
                                } else {
                                    chip.text_xs().child("+")
                                }
                            }),
                        )
                        .child(file_row_icon(&icon_path, icon_is_dir))
                        .child(div().text_xs().truncate().max_w(px(180.)).child(label)),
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
                                    let name2 = t.name.clone();
                                    let on = active_theme.as_deref() == Some(name.as_str());
                                    div()
                                        .id(format!("settings-theme-row-{i}"))
                                        .w_full()
                                        .h(px(32.))
                                        .px_2()
                                        .flex()
                                        .items_center()
                                        .rounded(px(0.))
                                        .when(on, |d| d.bg(sel_bg))
                                        .hover(|s| s.bg(hover_bg))
                                        .cursor_default()
                                        .child(div().text_sm().child(name))
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(move |this, _, window, cx| {
                                                this.settings_appearance_page = Some(name2.clone());
                                                this.apply_settings_theme(&name2, window, cx);
                                                this.ensure_settings_color_pickers(window, cx);
                                                cx.notify();
                                            }),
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
                                                let _ = app_settings::save(&this.app_settings);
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
                                        .child("点击主题名称以应用并编辑颜色。"),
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
                                                let _ = app_settings::save(&this.app_settings);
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
                                                let _ = app_settings::save(&this.app_settings);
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
                                                let _ = app_settings::save(&this.app_settings);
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
                                                let _ = app_settings::save(&this.app_settings);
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
                        // Menus
                        if let Some(ref scheme_id) = menu_page {
                            let scheme = schemes
                                .iter()
                                .find(|s| s.id == *scheme_id)
                                .cloned()
                                .unwrap_or_else(|| {
                                    app_settings::active_menu_scheme(&self.app_settings)
                                });
                            let items = scheme.items.clone();
                            let is_system = scheme.is_system;
                            let scheme_title = scheme.name.clone();
                            let item_rows: Vec<AnyElement> = items
                                .into_iter()
                                .enumerate()
                                .map(|(i, it)| {
                                    let vis = it.visible;
                                    let is_sep = matches!(
                                        it.kind,
                                        app_settings::MenuItemKind::Separator
                                    );
                                    let label: String = if is_sep {
                                        if vis {
                                            "—— 分隔 ——".into()
                                        } else {
                                            "—— 分隔（隐藏）——".into()
                                        }
                                    } else if !vis {
                                        format!("（隐藏）{}", it.label)
                                    } else {
                                        it.label.clone()
                                    };
                                    let muted = cx.theme().muted_foreground;
                                    div()
                                        .id(format!("settings-mi-{i}"))
                                        .w_full()
                                        .h(px(32.))
                                        .px_1()
                                        .flex()
                                        .items_center()
                                        .gap_1()
                                        .rounded(px(0.))
                                        .hover(|s| s.bg(hover_bg))
                                        .cursor_default()
                                        .child(
                                            div()
                                                .flex_1()
                                                .text_sm()
                                                .when(!vis, |d| d.text_color(muted))
                                                .child(label),
                                        )
                                        .child(
                                            Button::new(format!("settings-mi-up-{i}"))
                                                .ghost()
                                                .xsmall()
                                                .icon(IconName::ArrowUp)
                                                .tooltip("上移")
                                                .cursor_default()
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    this.menu_item_move(i, -1, cx);
                                                })),
                                        )
                                        .child(
                                            Button::new(format!("settings-mi-dn-{i}"))
                                                .ghost()
                                                .xsmall()
                                                .icon(IconName::ArrowDown)
                                                .tooltip("下移")
                                                .cursor_default()
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    this.menu_item_move(i, 1, cx);
                                                })),
                                        )
                                        .child({
                                            if vis {
                                                Button::new(format!("settings-mi-hide-{i}"))
                                                    .ghost()
                                                    .xsmall()
                                                    .icon(IconName::EyeOff)
                                                    .tooltip("不显示")
                                                    .cursor_default()
                                                    .on_click(cx.listener(move |this, _, _, cx| {
                                                        this.menu_item_set_visible(i, false, cx);
                                                    }))
                                                    .into_any_element()
                                            } else {
                                                Button::new(format!("settings-mi-show-{i}"))
                                                    .ghost()
                                                    .xsmall()
                                                    .icon(IconName::Eye)
                                                    .tooltip("显示")
                                                    .cursor_default()
                                                    .on_click(cx.listener(move |this, _, _, cx| {
                                                        this.menu_item_set_visible(i, true, cx);
                                                    }))
                                                    .into_any_element()
                                            }
                                        })
                                        .child(
                                            Button::new(format!("settings-mi-del-{i}"))
                                                .ghost()
                                                .xsmall()
                                                .icon(IconName::Close)
                                                .tooltip("从列表移除")
                                                .cursor_default()
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    this.menu_item_remove(i, cx);
                                                })),
                                        )
                                        .child(
                                            Button::new(format!("settings-mi-sep-{i}"))
                                                .ghost()
                                                .xsmall()
                                                .icon(IconName::Minus)
                                                .tooltip("在下方添加分割线")
                                                .cursor_default()
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    this.menu_item_insert_sep_after(i, cx);
                                                })),
                                        )
                                        .into_any_element()
                                })
                                .collect();
                            div()
                                .id("settings-menu-editor")
                                .flex()
                                .flex_col()
                                .gap_2()
                                .w_full()
                                .child(
                                    div()
                                        .id("settings-menu-back")
                                        .flex()
                                        .items_center()
                                        .gap_1()
                                        .px_1()
                                        .py_1()
                                        .rounded(px(0.))
                                        .hover(|s| s.bg(hover_bg))
                                        .cursor_default()
                                        .child(div().text_sm().child("← 方案列表"))
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(|this, _, _, cx| {
                                                this.settings_menu_page = None;
                                                cx.notify();
                                            }),
                                        ),
                                )
                                .child(
                                    div()
                                        .text_sm()
                                        .px_1()
                                        .child(format!("方案：{scheme_title}")),
                                )
                                .when(is_system, |b| {
                                    b.child(
                                        div()
                                            .text_xs()
                                            .text_color(cx.theme().muted_foreground)
                                            .px_1()
                                            .child(
                                                "系统菜单：全部显示时用资源管理器菜单；隐藏任一项后改用自定义可见列表（可「完整系统菜单…」）。",
                                            ),
                                    )
                                })
                                .children(item_rows)
                                .into_any_element()
                        } else {
                            let mut rows: Vec<AnyElement> = schemes
                                .into_iter()
                                .enumerate()
                                .map(|(i, s)| {
                                    let id = s.id.clone();
                                    let id2 = s.id.clone();
                                    let name = s.name.clone();
                                    let on = active_scheme == id;
                                    div()
                                        .id(format!("settings-menu-scheme-row-{i}"))
                                        .w_full()
                                        .h(px(32.))
                                        .px_2()
                                        .flex()
                                        .items_center()
                                        .rounded(px(0.))
                                        .when(on, |d| d.bg(sel_bg))
                                        .hover(|s| s.bg(hover_bg))
                                        .cursor_default()
                                        .child(div().text_sm().child(name))
                                        .on_mouse_down(
                                            MouseButton::Left,
                                            cx.listener(move |this, _, _, cx| {
                                                this.app_settings.active_menu_scheme = id2.clone();
                                                // Ensure system scheme has editable items.
                                                if let Some(sch) = this
                                                    .app_settings
                                                    .menu_schemes
                                                    .iter_mut()
                                                    .find(|m| m.id == id2)
                                                {
                                                    if sch.is_system && sch.items.is_empty() {
                                                        sch.items =
                                                            app_settings::system_menu_verbs();
                                                    }
                                                }
                                                this.settings_menu_page = Some(id2.clone());
                                                let _ = app_settings::save(&this.app_settings);
                                                this.sync_app_settings_to_mids(cx);
                                                cx.notify();
                                            }),
                                        )
                                        .into_any_element()
                                })
                                .collect();
                            rows.push(
                                Button::new("settings-menu-new")
                                    .ghost()
                                    .label("+ 自定义方案")
                                    .cursor_default()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        let id = format!(
                                            "custom-{}",
                                            this.app_settings.menu_schemes.len() + 1
                                        );
                                        this.app_settings.menu_schemes.push(
                                            app_settings::MenuScheme {
                                                id: id.clone(),
                                                name: format!(
                                                    "自定义 {}",
                                                    this.app_settings.menu_schemes.len()
                                                ),
                                                is_system: false,
                                                items: app_settings::common_menu_verbs(),
                                            },
                                        );
                                        this.app_settings.active_menu_scheme = id.clone();
                                        this.settings_menu_page = Some(id);
                                        let _ = app_settings::save(&this.app_settings);
                                        this.sync_app_settings_to_mids(cx);
                                        cx.notify();
                                    }))
                                    .into_any_element(),
                            );
                            div()
                                .id("settings-menu-list")
                                .flex()
                                .flex_col()
                                .gap_1()
                                .w_full()
                                .child(div().text_sm().px_1().child("菜单方案"))
                                .child(
                                    div()
                                        .text_xs()
                                        .text_color(cx.theme().muted_foreground)
                                        .px_1()
                                        .child("点击方案进入编辑。"),
                                )
                                .children(rows)
                                .into_any_element()
                        }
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
                                                    [("外观", 0u8), ("操作", 1), ("菜单", 2), ("快捷键", 3)]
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
                                                .overflow_y_scroll()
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
                                .bg(cx.theme().background)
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
                                                        .overflow_y_scroll()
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
                                                        .overflow_y_scroll()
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
                                .bg(cx.theme().background)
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
                                        .overflow_y_scroll()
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
                                .bg(cx.theme().background)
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
            .when(self.search_hits_open && !self.search_hits.is_empty(), |el| {
                let hits = self.search_hits.clone();
                let needle = self.search_needle.clone();
                let muted = cx.theme().muted_foreground;
                let rows: Vec<_> = hits
                    .into_iter()
                    .enumerate()
                    .take(80)
                    .map(|(i, hit)| {
                        let path = hit.path.clone();
                        let is_dir = hit.is_directory;
                        let name = hit.display_name.clone();
                        let path_s = hit.path.to_string_lossy().to_string();
                        div()
                            .id(format!("search-hit-{i}"))
                            .w_full()
                            .px_2()
                            .py_1()
                            .rounded(px(6.))
                            .hover(|s| s.bg(pane_hover_bg(cx)))
                            .cursor_pointer()
                            .flex()
                            .flex_col()
                            .gap_0()
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_1()
                                    .text_sm()
                                    .child(if is_dir { "📁" } else { "📄" })
                                    .child(highlight_keyword_spans(&name, &needle)),
                            )
                            .child(
                                div()
                                    .text_xs()
                                    .text_color(muted)
                                    .truncate()
                                    .child(path_s),
                            )
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.navigate_search_hit(path.clone(), is_dir, cx);
                            }))
                    })
                    .collect();
                el.child(
                    div()
                        .id("search-hits-popover")
                        .absolute()
                        .right(px(12.))
                        .top(px(90.))
                        .w(px(420.))
                        .max_h(px(360.))
                        .overflow_y_scroll()
                        .flex()
                        .flex_col()
                        .gap_1()
                        .p_2()
                        .rounded(px(12.))
                        .border_1()
                        .border_color(cx.theme().border)
                        .bg(cx.theme().background)
                        .child(
                            div()
                                .flex()
                                .items_center()
                                .justify_between()
                                .child(div().text_sm().child(format!("搜索结果 {}", self.search_hits.len())))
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
                        .children(rows),
                )
            })
            .children(sheet_layer)
            .children(dialog_layer)
            .children(notification_layer)
    }
}



fn app_trash_root_local() -> Result<PathBuf, String> {
    let base = std::env::temp_dir().join("yazigpui-app-trash");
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
