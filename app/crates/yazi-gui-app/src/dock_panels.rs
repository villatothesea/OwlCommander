//! Native gpui-component Dock panels — shell matches official example-dock:
//! TitleBar / tabs / toolbar sit above; DockArea fills the middle with
//! Left = 收藏|Parent, Center = files, Right = preview, Bottom = tasks.

use std::rc::Rc;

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

pub struct TasksPanel {
    shell: WeakEntity<DesktopShell>,
    focus_handle: FocusHandle,
}

macro_rules! panel_new_observe {
    ($ty:ident) => {
        impl $ty {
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
    };
}

panel_new_observe!(SidebarPanel);
panel_new_observe!(FilesPanel);
panel_new_observe!(PreviewPanel);
panel_new_observe!(TasksPanel);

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

impl_panel_boilerplate!(SidebarPanel, "yazigpui.sidebar", "收藏 | Parent");
impl_panel_boilerplate!(FilesPanel, "yazigpui.files", "文件");
impl_panel_boilerplate!(PreviewPanel, "yazigpui.preview", "预览");
impl_panel_boilerplate!(TasksPanel, "yazigpui.tasks", "任务");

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

impl Render for TasksPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("任务").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_tasks_pane(window, cx))
    }
}

pub struct WorkspaceDock {
    pub dock_area: Entity<DockArea>,
    pub skin: Rc<DockSkin>,
    pub sidebar: Entity<SidebarPanel>,
    pub files: Entity<FilesPanel>,
    pub preview: Entity<PreviewPanel>,
    pub tasks: Entity<TasksPanel>,
}

/// Same placement shape as official example-dock: Left / Center / Right / Bottom.
pub fn build_workspace_dock(
    shell: WeakEntity<DesktopShell>,
    sidebar_width: f32,
    preview_width: f32,
    sidebar_open: bool,
    preview_open: bool,
    tasks_open: bool,
    window: &mut Window,
    cx: &mut App,
) -> WorkspaceDock {
    let sidebar = SidebarPanel::new(shell.clone(), cx);
    let files = FilesPanel::new(shell.clone(), cx);
    let preview = PreviewPanel::new(shell.clone(), cx);
    let tasks = TasksPanel::new(shell, cx);
    let (dock_area, skin) = DockSkin::dock_area("yazigpui-workspace", Some(2), window, cx);
    skin.set_toggle_button_visible(false, cx); // StatusBar owns toggles (HTML 底栏)

    let left_size = px(sidebar_width.max(160.0));
    let right_size = px(preview_width.max(200.0));
    let bottom_size = px(140.);

    let sidebar_h = panel_handle(sidebar.clone());
    let files_h = panel_handle(files.clone());
    let preview_h = panel_handle(preview.clone());
    let tasks_h = panel_handle(tasks.clone());

    dock_area.update(cx, |area, cx| {
        area.set_center(DockLayout::tabs().panel_view(files_h, cx), window, cx);
        for (placement, layout, size) in [
            (
                DockPlacement::Left,
                DockLayout::tabs().panel_view(sidebar_h, cx),
                left_size,
            ),
            (
                DockPlacement::Right,
                DockLayout::tabs().panel_view(preview_h, cx),
                right_size,
            ),
            (
                DockPlacement::Bottom,
                DockLayout::tabs().panel_view(tasks_h, cx),
                bottom_size,
            ),
        ] {
            area.set_dock(placement, layout, window, cx);
            area.set_dock_size(placement, size, window, cx);
            area.set_dock_collapsible(placement, true, window, cx);
        }
        if !sidebar_open && area.is_dock_open(DockPlacement::Left) {
            area.toggle_dock(DockPlacement::Left, window, cx);
        }
        if !preview_open && area.is_dock_open(DockPlacement::Right) {
            area.toggle_dock(DockPlacement::Right, window, cx);
        }
        if !tasks_open && area.is_dock_open(DockPlacement::Bottom) {
            area.toggle_dock(DockPlacement::Bottom, window, cx);
        }
    });

    WorkspaceDock {
        dock_area,
        skin,
        sidebar,
        files,
        preview,
        tasks,
    }
}

pub fn sync_docks_to_layout(
    dock_area: &Entity<DockArea>,
    sidebar_visible: bool,
    preview_visible: bool,
    tasks_visible: bool,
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
        if area.is_dock_open(DockPlacement::Bottom) != tasks_visible {
            area.toggle_dock(DockPlacement::Bottom, window, cx);
        }
    });
}