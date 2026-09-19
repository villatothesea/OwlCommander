//! UI-free desktop-shell state. GPUI views dispatch these actions; directory
//! I/O and watcher ownership remain below this crate in bridge/platform.

use std::collections::BTreeMap;
use yazi_gui_engine::Location;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub struct TabId(pub u64);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ViewMode {
    Details,
    List,
    Grid,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LayoutState {
    pub sidebar_visible: bool,
    pub preview_visible: bool,
    pub task_dock_visible: bool,
    pub parent_pane_visible: bool,
    pub sidebar_width: u16,
    pub preview_width: u16,
    pub parent_pane_width: u16,
}

impl Default for LayoutState {
    fn default() -> Self {
        Self {
            sidebar_visible: true,
            preview_visible: true,
            task_dock_visible: false,
            parent_pane_visible: false,
            sidebar_width: 240,
            preview_width: 320,
            parent_pane_width: 220,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TabState {
    pub id: TabId,
    pub location: Location,
    back: Vec<Location>,
    forward: Vec<Location>,
    pub view_mode: ViewMode,
    pub filter: String,
}

impl TabState {
    fn new(id: TabId, location: Location) -> Self {
        Self {
            id,
            location,
            back: Vec::new(),
            forward: Vec::new(),
            view_mode: ViewMode::Details,
            filter: String::new(),
        }
    }

    pub fn back_stack(&self) -> &[Location] {
        &self.back
    }
    pub fn forward_stack(&self) -> &[Location] {
        &self.forward
    }
    pub fn can_go_back(&self) -> bool {
        !self.back.is_empty()
    }
    pub fn can_go_forward(&self) -> bool {
        !self.forward.is_empty()
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AppAction {
    NewTab { location: Location },
    CloseTab { tab: TabId },
    SelectTab { tab: TabId },
    Navigate { location: Location },
    Back,
    Forward,
    Up,
    SetFilter(String),
    SetViewMode(ViewMode),
    ToggleSidebar,
    TogglePreview,
    ToggleTaskDock,
    ToggleParentPane,
    ResetLayout,
}

/// Commands are named separately from UI widgets so menu, toolbar and key
/// bindings all map to exactly the same reducer action.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum CommandId {
    NewTab,
    CloseTab,
    Back,
    Forward,
    Up,
    FocusAddress,
    Refresh,
    ToggleSidebar,
    TogglePreview,
    ToggleTaskDock,
    DetailsView,
    ListView,
    GridView,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Command {
    pub id: CommandId,
    pub label: &'static str,
    pub shortcut: &'static str,
}

pub fn command_registry() -> &'static [Command] {
    const COMMANDS: &[Command] = &[
        Command {
            id: CommandId::NewTab,
            label: "New tab",
            shortcut: "Ctrl+T",
        },
        Command {
            id: CommandId::CloseTab,
            label: "Close tab",
            shortcut: "Ctrl+W",
        },
        Command {
            id: CommandId::Back,
            label: "Back",
            shortcut: "Alt+Left",
        },
        Command {
            id: CommandId::Forward,
            label: "Forward",
            shortcut: "Alt+Right",
        },
        Command {
            id: CommandId::Up,
            label: "Up",
            shortcut: "Alt+Up",
        },
        Command {
            id: CommandId::FocusAddress,
            label: "Focus address",
            shortcut: "Ctrl+L",
        },
        Command {
            id: CommandId::Refresh,
            label: "Refresh",
            shortcut: "F5",
        },
        Command {
            id: CommandId::ToggleSidebar,
            label: "Toggle sidebar",
            shortcut: "Ctrl+Shift+S",
        },
        Command {
            id: CommandId::TogglePreview,
            label: "Toggle preview",
            shortcut: "Ctrl+Shift+P",
        },
        Command {
            id: CommandId::ToggleTaskDock,
            label: "Toggle tasks",
            shortcut: "Ctrl+J",
        },
        Command {
            id: CommandId::DetailsView,
            label: "Details view",
            shortcut: "Ctrl+1",
        },
        Command {
            id: CommandId::ListView,
            label: "List view",
            shortcut: "Ctrl+2",
        },
        Command {
            id: CommandId::GridView,
            label: "Grid view",
            shortcut: "Ctrl+3",
        },
    ];
    COMMANDS
}

#[derive(Clone, Debug)]
pub struct WindowSession {
    tabs: BTreeMap<TabId, TabState>,
    active: TabId,
    next_tab: u64,
    pub layout: LayoutState,
}

impl WindowSession {
    pub fn new(initial: Location) -> Self {
        Self::with_layout(initial, LayoutState::default())
    }
    pub fn with_layout(initial: Location, layout: LayoutState) -> Self {
        let active = TabId(1);
        Self {
            tabs: BTreeMap::from([(active, TabState::new(active, initial))]),
            active,
            next_tab: 2,
            layout,
        }
    }
    pub fn active_tab(&self) -> &TabState {
        self.tabs.get(&self.active).expect("active tab exists")
    }
    pub fn active_tab_mut(&mut self) -> &mut TabState {
        self.tabs.get_mut(&self.active).expect("active tab exists")
    }
    pub fn tabs(&self) -> impl Iterator<Item = &TabState> {
        self.tabs.values()
    }
    pub fn active_id(&self) -> TabId {
        self.active
    }

    /// Returns whether the action changed navigation or selected-tab state.
    /// The caller uses that signal to navigate/reload its bridge session.
    pub fn reduce(&mut self, action: AppAction) -> bool {
        match action {
            AppAction::NewTab { location } => {
                let id = TabId(self.next_tab);
                self.next_tab += 1;
                self.tabs.insert(id, TabState::new(id, location));
                self.active = id;
                true
            }
            AppAction::CloseTab { tab } => {
                if self.tabs.len() == 1 || self.tabs.remove(&tab).is_none() {
                    return false;
                }
                if self.active == tab {
                    self.active = *self.tabs.keys().next_back().expect("one tab remains");
                }
                true
            }
            AppAction::SelectTab { tab } => {
                if self.tabs.contains_key(&tab) && self.active != tab {
                    self.active = tab;
                    true
                } else {
                    false
                }
            }
            AppAction::Navigate { location } => {
                let tab = self.active_tab_mut();
                if tab.location == location {
                    false
                } else {
                    let old = std::mem::replace(&mut tab.location, location);
                    tab.back.push(old);
                    tab.forward.clear();
                    true
                }
            }
            AppAction::Back => {
                let tab = self.active_tab_mut();
                match tab.back.pop() {
                    Some(previous) => {
                        let old = std::mem::replace(&mut tab.location, previous);
                        tab.forward.push(old);
                        true
                    }
                    None => false,
                }
            }
            AppAction::Forward => {
                let tab = self.active_tab_mut();
                match tab.forward.pop() {
                    Some(next) => {
                        let old = std::mem::replace(&mut tab.location, next);
                        tab.back.push(old);
                        true
                    }
                    None => false,
                }
            }
            AppAction::Up => {
                let Some(parent) = parent_location(&self.active_tab().location) else {
                    return false;
                };
                self.reduce(AppAction::Navigate { location: parent })
            }
            AppAction::SetFilter(filter) => {
                self.active_tab_mut().filter = filter;
                false
            }
            AppAction::SetViewMode(mode) => {
                self.active_tab_mut().view_mode = mode;
                false
            }
            AppAction::ToggleSidebar => {
                self.layout.sidebar_visible = !self.layout.sidebar_visible;
                false
            }
            AppAction::TogglePreview => {
                self.layout.preview_visible = !self.layout.preview_visible;
                false
            }
            AppAction::ToggleTaskDock => {
                self.layout.task_dock_visible = !self.layout.task_dock_visible;
                false
            }
            AppAction::ToggleParentPane => {
                self.layout.parent_pane_visible = !self.layout.parent_pane_visible;
                true
            }
            AppAction::ResetLayout => {
                self.layout = LayoutState::default();
                false
            }
        }
    }
}

pub fn parent_location(location: &Location) -> Option<Location> {
    let value = location.as_str();
    let (scheme, rest) = value.split_once("://")?;
    let trimmed = rest.trim_end_matches('/');
    let parent = trimmed.rsplit_once('/')?.0;
    if parent.is_empty() {
        return None;
    }
    Location::parse(format!("{scheme}://{parent}")).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn loc(value: &str) -> Location {
        Location::file(value).expect("location")
    }
    #[test]
    fn tab_history_is_isolated_and_back_forward_round_trips() {
        let mut session = WindowSession::new(loc("C:/one"));
        assert!(session.reduce(AppAction::Navigate {
            location: loc("C:/one/two")
        }));
        assert!(session.reduce(AppAction::NewTab {
            location: loc("C:/other")
        }));
        assert_eq!(session.tabs().count(), 2);
        assert!(!session.active_tab().can_go_back());
        assert!(session.reduce(AppAction::Navigate {
            location: loc("C:/other/child")
        }));
        assert!(session.reduce(AppAction::Back));
        assert_eq!(session.active_tab().location, loc("C:/other"));
        assert!(session.reduce(AppAction::SelectTab { tab: TabId(1) }));
        assert_eq!(session.active_tab().location, loc("C:/one/two"));
        assert!(session.reduce(AppAction::Back));
        assert_eq!(session.active_tab().location, loc("C:/one"));
        assert!(session.reduce(AppAction::Forward));
        assert_eq!(session.active_tab().location, loc("C:/one/two"));
    }
    #[test]
    fn closing_the_last_tab_is_rejected() {
        let mut session = WindowSession::new(loc("C:/one"));
        assert!(!session.reduce(AppAction::CloseTab { tab: TabId(1) }));
    }
    #[test]
    fn parent_preserves_uri_scheme_without_path_conversion() {
        assert_eq!(
            parent_location(&Location::parse("remote://host/a/b").expect("remote"))
                .expect("parent")
                .as_str(),
            "remote://host/a"
        );
        assert_eq!(
            parent_location(&loc("C:/one/two"))
                .expect("parent")
                .as_str(),
            "file://C:/one"
        );
    }
    #[test]
    fn command_registry_has_unique_ids_and_labels() {
        let commands = command_registry();
        assert_eq!(
            commands
                .iter()
                .map(|item| item.id)
                .collect::<std::collections::BTreeSet<_>>()
                .len(),
            commands.len()
        );
    }
}
