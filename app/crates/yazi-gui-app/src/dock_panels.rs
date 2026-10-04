//! step1 Dock shell: Left=Favorites|Parent, Center=tabs+two panes, Right=preview. No bottom.

use std::rc::Rc;

use gpui_kit::component::dock::{
    BasePanel, DockArea, DockLayout, DockPlacement, DockSkin, Panel, PanelEvent, panel_handle,
};
use gpui_kit::*;

use crate::DesktopShell;

pub struct FavoritesPanel {
    shell: WeakEntity<DesktopShell>,
    focus_handle: FocusHandle,
}

pub struct ParentPanel {
    shell: WeakEntity<DesktopShell>,
    focus_handle: FocusHandle,
}

/// Center = step1 CenterShell (workspace tabs + mid-left/mid-right).
pub struct FilesPanel {
    shell: WeakEntity<DesktopShell>,
    focus_handle: FocusHandle,
}

pub struct PreviewPanel {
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

panel_new_observe!(FavoritesPanel);
panel_new_observe!(ParentPanel);
panel_new_observe!(FilesPanel);
panel_new_observe!(PreviewPanel);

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

impl_panel_boilerplate!(FavoritesPanel, "yazigpui.favorites", "Favorites");
impl_panel_boilerplate!(ParentPanel, "yazigpui.parent", "Parent");
impl_panel_boilerplate!(FilesPanel, "yazigpui.center", "");
impl_panel_boilerplate!(PreviewPanel, "yazigpui.preview", "Preview");

impl Render for FavoritesPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("Favorites").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_favorites_pane(window, cx))
    }
}

impl Render for ParentPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("Parent").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_parent_pane(window, cx))
    }
}

impl Render for FilesPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("Files").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_center_shell(window, cx))
    }
}

impl Render for PreviewPanel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(shell) = self.shell.upgrade() else {
            return div().child("Preview").into_any_element();
        };
        shell.update(cx, |shell, cx| shell.render_preview_pane(window, cx))
    }
}

pub struct WorkspaceDock {
    pub dock_area: Entity<DockArea>,
    pub skin: Rc<DockSkin>,
    pub favorites: Entity<FavoritesPanel>,
    pub parent: Entity<ParentPanel>,
    pub files: Entity<FilesPanel>,
    pub preview: Entity<PreviewPanel>,
}

/// Match step1 reset_default_layout: left 200 Favorites|Parent, center shell, right 260, no bottom.
#[allow(clippy::too_many_arguments)]
pub fn build_workspace_dock(
    shell: WeakEntity<DesktopShell>,
    _sidebar_width: f32,
    _preview_width: f32,
    sidebar_open: bool,
    preview_open: bool,
    _tasks_open: bool,
    window: &mut Window,
    cx: &mut App,
) -> WorkspaceDock {
    let favorites = FavoritesPanel::new(shell.clone(), cx);
    let parent = ParentPanel::new(shell.clone(), cx);
    let files = FilesPanel::new(shell.clone(), cx);
    let preview = PreviewPanel::new(shell, cx);
    let (dock_area, skin) = DockSkin::dock_area("yazigpui-workspace", Some(4), window, cx);
    skin.set_toggle_button_visible(false, cx);

    let favorites_h = panel_handle(favorites.clone());
    let parent_h = panel_handle(parent.clone());
    let files_h = panel_handle(files.clone());
    let preview_h = panel_handle(preview.clone());

    let left_panels = DockLayout::tabs()
        .panel_view(favorites_h, cx)
        .panel_view(parent_h, cx);
    let center = DockLayout::tabs().panel_view(files_h, cx);
    let right_panels = DockLayout::tabs().panel_view(preview_h, cx);

    dock_area.update(cx, |area, cx| {
        area.set_center(center, window, cx);
        area.set_dock(DockPlacement::Left, left_panels, window, cx);
        area.set_dock_size(DockPlacement::Left, px(200.), window, cx);
        area.set_dock_collapsible(DockPlacement::Left, true, window, cx);
        area.set_dock(DockPlacement::Right, right_panels, window, cx);
        area.set_dock_size(DockPlacement::Right, px(260.), window, cx);
        area.set_dock_collapsible(DockPlacement::Right, true, window, cx);
        if area.has_dock(DockPlacement::Bottom) {
            area.remove_dock(DockPlacement::Bottom, window, cx);
        }
        if !sidebar_open && area.is_dock_open(DockPlacement::Left) {
            area.toggle_dock(DockPlacement::Left, window, cx);
        }
        if !preview_open && area.is_dock_open(DockPlacement::Right) {
            area.toggle_dock(DockPlacement::Right, window, cx);
        }
    });

    WorkspaceDock {
        dock_area,
        skin,
        favorites,
        parent,
        files,
        preview,
    }
}

pub fn sync_docks_to_layout(
    dock_area: &Entity<DockArea>,
    sidebar_visible: bool,
    preview_visible: bool,
    _tasks_visible: bool,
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
