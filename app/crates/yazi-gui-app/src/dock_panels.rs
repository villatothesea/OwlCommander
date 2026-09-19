//! Native gpui-component Dock panels for the YaziGPUI workspace body.
//! Left = favorites/Parent, center = file list, right = preview.

use gpui_kit::component::dock::{
    panel_handle, BasePanel, DockArea, DockLayout, DockPlacement, DockSkin, Panel, PanelEvent,
};
use gpui_kit::*;

use crate::DesktopShell;

pub struct SidebarPanel {
    shell: WeakEntity<DesktopShell>,
    focus_handle: FocusHandle,
}

pub struct FilesPanel {
    shell: WeakEntity<DesktopShell>,
    focus_handle: FocusHandle,
}

pub struct PreviewPanel {
    shell: WeakEntity<DesktopShell>,
    focus_handle: FocusHandle,
}

impl SidebarPanel {
    pub fn new(shell: WeakEntity<DesktopShell>, cx: &mut App) -> Entity<Self> {
        cx.new(|cx| Self {
            shell,
            focus_handle: cx.focus_handle(),
        })
    }

    pub fn observe_shell(&mut self, shell: &Entity<DesktopShell>, cx: &mut Context<Self>) {
        cx.observe(shell, |_, _, cx| cx.notify()).detach();
    }
}

impl FilesPanel {
    pub fn new(shell: WeakEntity<DesktopShell>, cx: &mut App) -> Entity<Self> {
        cx.new(|cx| Self {
            shell,
            focus_handle: cx.focus_handle(),
        })
    }

    pub fn observe_shell(&mut self, shell: &Entity<DesktopShell>, cx: &mut Context<Self>) {
        cx.observe(shell, |_, _, cx| cx.notify()).detach();
    }
}

impl PreviewPanel {
    pub fn new(shell: WeakEntity<DesktopShell>, cx: &mut App) -> Entity<Self> {
        cx.new(|cx| Self {
            shell,
            focus_handle: cx.focus_handle(),
        })
    }

    pub fn observe_shell(&mut self, shell: &Entity<DesktopShell>, cx: &mut Context<Self>) {
        cx.observe(shell, |_, _, cx| cx.notify()).detach();
    }
}

macro_rules! impl_panel_boilerplate {
    ($ty:ty, $name:expr, $title:expr) => {
        impl BasePanel for $ty {
            fn panel_name(&self) -> &'static str {
                $name
            }

            fn closable(&self, _: &App) -> bool {
                false
            }

            fn zoomable(&self, _: &App) -> bool {
                false
            }
        }

        impl Panel for $ty {
            fn title(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
                $title
            }

            fn zoom_control(&self, _: &App) -> Option<gpui_kit::component::dock::PanelControl> {
                None
            }

            fn inner_padding(&self, _: &App) -> bool {
                false
            }
        }

        impl EventEmitter<PanelEvent> for $ty {}

        impl Focusable for $ty {
            fn focus_handle(&self, _: &App) -> FocusHandle {
                self.focus_handle.clone()
            }
        }
    };
}

impl_panel_boilerplate!(SidebarPanel, "sidebar", "侧栏");
impl_panel_boilerplate!(FilesPanel, "files", "文件");
impl_panel_boilerplate!(PreviewPanel, "preview", "预览");

impl Render for SidebarPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("侧栏").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_sidebar_pane(window, cx))
    }
}

impl Render for FilesPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("文件").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_files_pane(window, cx))
    }
}

impl Render for PreviewPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("预览").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_preview_pane(window, cx))
    }
}

/// Build a DockSkin area: left sidebar, center files, right preview.
pub fn build_workspace_dock(
    shell: WeakEntity<DesktopShell>,
    sidebar_width: f32,
    preview_width: f32,
    sidebar_open: bool,
    preview_open: bool,
    window: &mut Window,
    cx: &mut App,
) -> (
    Entity<DockArea>,
    Entity<SidebarPanel>,
    Entity<FilesPanel>,
    Entity<PreviewPanel>,
) {
    let sidebar = SidebarPanel::new(shell.clone(), cx);
    let files = FilesPanel::new(shell.clone(), cx);
    let preview = PreviewPanel::new(shell, cx);
    let (dock_area, _skin) = DockSkin::dock_area("yazigpui-workspace", Some(1), window, cx);

    let left_size = px(sidebar_width.max(120.0));
    let right_size = px(preview_width.max(160.0));
    let sidebar_h = panel_handle(sidebar.clone());
    let files_h = panel_handle(files.clone());
    let preview_h = panel_handle(preview.clone());

    dock_area.update(cx, |area, cx| {
        area.set_dock(
            DockPlacement::Left,
            DockLayout::tabs().panel_view(sidebar_h, cx),
            window,
            cx,
        );
        area.set_center(DockLayout::tabs().panel_view(files_h, cx), window, cx);
        area.set_dock(
            DockPlacement::Right,
            DockLayout::tabs().panel_view(preview_h, cx),
            window,
            cx,
        );
        area.set_dock_size(DockPlacement::Left, left_size, window, cx);
        area.set_dock_size(DockPlacement::Right, right_size, window, cx);
        area.set_dock_collapsible(DockPlacement::Left, true, window, cx);
        area.set_dock_collapsible(DockPlacement::Right, true, window, cx);
        if !sidebar_open && area.is_dock_open(DockPlacement::Left) {
            area.toggle_dock(DockPlacement::Left, window, cx);
        }
        if !preview_open && area.is_dock_open(DockPlacement::Right) {
            area.toggle_dock(DockPlacement::Right, window, cx);
        }
    });

    (dock_area, sidebar, files, preview)
}

pub fn sync_docks_to_layout(
    dock_area: &Entity<DockArea>,
    sidebar_visible: bool,
    preview_visible: bool,
    window: &mut Window,
    cx: &mut App,
) {
    dock_area.update(cx, |area, cx| {
        if area.is_dock_open(DockPlacement::Left) != sidebar_visible {
            area.toggle_dock(DockPlacement::Left, window, cx);
        }
        if area.is_dock_open(DockPlacement::Right) != preview_visible {
            area.toggle_dock(DockPlacement::Right, window, cx);
        }
    });
}