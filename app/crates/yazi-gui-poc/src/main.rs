#[cfg(test)]
mod broker;
#[cfg(test)]
mod shell_drag;
#[cfg(test)]
mod thumbnail_cache;

use gpui_kit::component::button::Button;
use gpui_kit::component::scroll::ScrollableElement;
use gpui_kit::component::*;
use gpui_kit::*;
use std::{collections::BTreeMap, sync::Arc};
use yazi_gui_application::{AppAction, TabId, WindowSession};
use yazi_gui_bridge::{Bridge, FolderSnapshot, WatchReconciler, WatchedFolderSession};
use yazi_gui_engine::{LocalFileEngine, Location};
use yazi_gui_platform_windows::{WindowsDirectoryWatchFactory, WindowsShellExecutor};

/// Phase-C desktop shell. It intentionally has no filesystem APIs: listings
/// and directory notifications are requested only through bridge sessions.
struct DesktopShell {
    state: WindowSession,
    bridge: Bridge,
    watches: BTreeMap<TabId, WatchedFolderSession>,
    watcher_factory: WindowsDirectoryWatchFactory,
    reconciler: WatchReconciler,
    message: String,
}

impl DesktopShell {
    fn dispatch(&mut self, action: AppAction, cx: &mut Context<Self>) {
        let changed = self.state.reduce(action);
        if changed {
            self.ensure_active_session();
            self.refresh_active();
        }
        cx.notify();
    }

    fn ensure_active_session(&mut self) {
        let id = self.state.active_id();
        if self.watches.contains_key(&id) {
            return;
        }
        let location = self.state.active_tab().location.clone();
        let mut session = WatchedFolderSession::default();
        match session.navigate(&mut self.bridge, &self.watcher_factory, location) {
            Ok(_) => {
                self.watches.insert(id, session);
            }
            Err(error) => self.message = format!("{error:?}"),
        }
    }

    fn refresh_active(&mut self) {
        let id = self.state.active_id();
        let location = self.state.active_tab().location.clone();
        if let Some(session) = self.watches.get_mut(&id)
            && let Err(error) = session.navigate(&mut self.bridge, &self.watcher_factory, location)
        {
            self.message = format!("{error:?}");
        }
    }

    fn pump_watchers(&mut self) {
        for session in self.watches.values_mut() {
            let changes = session.pump(&mut self.bridge, &mut self.reconciler);
            if !changes.is_empty() {
                self.message = "目录内容已自动刷新".into();
            }
        }
    }

    fn active_snapshot(&self) -> Option<&FolderSnapshot> {
        self.watches
            .get(&self.state.active_id())
            .and_then(WatchedFolderSession::snapshot)
    }
}

impl Render for DesktopShell {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.pump_watchers();
        let tabs = self
            .state
            .tabs()
            .map(|tab| {
                let id = tab.id;
                let active = id == self.state.active_id();
                Button::new(("tab", tab.id.0))
                    .label(tab.location.as_str())
                    .selected(active)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.dispatch(AppAction::SelectTab { tab: id }, cx);
                    }))
            })
            .collect::<Vec<_>>();
        let entries = self
            .active_snapshot()
            .map(|snapshot| {
                snapshot
                    .filtered_entries(&self.state.active_tab().filter)
                    .into_iter()
                    .enumerate()
                    .map(|(index, entry)| {
                        let location = entry.location.clone();
                        let is_directory = entry.is_directory;
                        let label = if is_directory {
                            format!("📁 {}", entry.display_name)
                        } else {
                            format!("📄 {}", entry.display_name)
                        };
                        div()
                            .id(("entry", index))
                            .p_2()
                            .cursor_pointer()
                            .child(label)
                            .on_mouse_down(
                                MouseButton::Left,
                                cx.listener(move |this, _, _, cx| {
                                    if is_directory {
                                        this.dispatch(
                                            AppAction::Navigate {
                                                location: location.clone(),
                                            },
                                            cx,
                                        );
                                    }
                                }),
                            )
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let location = self.state.active_tab().location.as_str().to_owned();
        let loading = self.active_snapshot().is_some_and(FolderSnapshot::loading);
        let error = self
            .active_snapshot()
            .and_then(FolderSnapshot::error)
            .unwrap_or("")
            .to_owned();
        let status = if loading {
            "正在加载…".to_owned()
        } else if !error.is_empty() {
            error
        } else {
            self.message.clone()
        };
        div()
            .size_full()
            .flex_col()
            .p_3()
            .gap_2()
            .child(div().text_size(px(18.)).child("YaziGPUI — Desktop Shell"))
            .child(
                div()
                    .flex()
                    .gap_1()
                    .child(
                        Button::new("back")
                            .label("← 后退")
                            .disabled(!self.state.active_tab().can_go_back())
                            .on_click(
                                cx.listener(|this, _, _, cx| this.dispatch(AppAction::Back, cx)),
                            ),
                    )
                    .child(
                        Button::new("forward")
                            .label("前进 →")
                            .disabled(!self.state.active_tab().can_go_forward())
                            .on_click(
                                cx.listener(|this, _, _, cx| this.dispatch(AppAction::Forward, cx)),
                            ),
                    )
                    .child(
                        Button::new("up").label("↑ 上级").on_click(
                            cx.listener(|this, _, _, cx| this.dispatch(AppAction::Up, cx)),
                        ),
                    )
                    .child(Button::new("refresh").label("刷新").on_click(cx.listener(
                        |this, _, _, cx| {
                            this.refresh_active();
                            cx.notify();
                        },
                    )))
                    .child(
                        Button::new("new-tab")
                            .label("+ 新标签")
                            .on_click(cx.listener(|this, _, _, cx| {
                                let location = this.state.active_tab().location.clone();
                                this.dispatch(AppAction::NewTab { location }, cx);
                            })),
                    ),
            )
            .child(
                div()
                    .p_2()
                    .border_1()
                    .border_color(rgb(0x64748b))
                    .child(format!("地址：{location}")),
            )
            .child(div().flex().gap_1().children(tabs))
            .child(
                div()
                    .flex_1()
                    .overflow_y_scrollbar()
                    .border_1()
                    .border_color(rgb(0x64748b))
                    .children(entries),
            )
            .child(div().text_sm().child(status))
    }
}

fn main() {
    gpui_kit::application().run(|cx| {
        gpui_kit::init(cx);
        cx.spawn(async move |cx| {
            cx.open_window(WindowOptions::default(), |window, cx| {
                let initial = Location::file(
                    std::env::current_dir()
                        .expect("current directory")
                        .to_string_lossy(),
                )
                .expect("current directory location");
                // The executor supplies capability facts only. Actual write
                // plans remain phase-E UI work and never originate here.
                let capabilities =
                    Arc::new(WindowsShellExecutor::start().expect("Windows Shell executor"));
                let mut shell = DesktopShell {
                    state: WindowSession::new(initial),
                    bridge: Bridge::new(Arc::new(LocalFileEngine), capabilities),
                    watches: BTreeMap::new(),
                    watcher_factory: WindowsDirectoryWatchFactory,
                    reconciler: WatchReconciler::default(),
                    message: "就绪".into(),
                };
                shell.ensure_active_session();
                let view = cx.new(|_| shell);
                cx.new(|cx| Root::new(view, window, cx).bg(cx.theme().background))
            })
            .expect("open desktop shell window");
        })
        .detach();
    });
}
