//! Command palette entries for phase G0.

use yazi_gui_application::{Command, command_registry};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaletteAction {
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
    SelectAll,
    ClearSelection,
    CopySelection,
    CutSelection,
    PasteClipboard,
    DeleteSelection,
    PermanentDeleteSelection,
    RenameSelection,
    OpenSelection,
    HardLinkSelection,
    SymlinkSelection,
    OpenRecycleBin,
    RetryLastOperation,
    ToggleTheme,
    OpenKeymapBrowser,
    OpenConfigPanel,
    ToggleShowHidden,
    ConfirmChooser,
    CancelChooser,
}

#[derive(Clone, Debug)]
pub struct PaletteItem {
    pub label: String,
    pub shortcut: String,
    pub keywords: String,
    pub action: PaletteAction,
}

pub fn builtin_palette_items() -> Vec<PaletteItem> {
    let mut items: Vec<PaletteItem> = command_registry().iter().filter_map(map_registry).collect();
    items.extend([
        item(
            "Select all",
            "Ctrl+A",
            "select all",
            PaletteAction::SelectAll,
        ),
        item(
            "Clear selection",
            "Esc",
            "clear selection escape",
            PaletteAction::ClearSelection,
        ),
        item("Copy", "Ctrl+C", "copy yank", PaletteAction::CopySelection),
        item("Cut", "Ctrl+X", "cut yank", PaletteAction::CutSelection),
        item("Paste", "Ctrl+V", "paste", PaletteAction::PasteClipboard),
        item(
            "Delete to recycle bin",
            "Delete",
            "delete trash recycle",
            PaletteAction::DeleteSelection,
        ),
        item(
            "Permanent delete",
            "Shift+Delete",
            "permanent delete destroy",
            PaletteAction::PermanentDeleteSelection,
        ),
        item("Rename", "F2", "rename", PaletteAction::RenameSelection),
        item("Open", "Enter", "open enter", PaletteAction::OpenSelection),
        item(
            "Hard link",
            "Ctrl+Shift+H",
            "hardlink hard link",
            PaletteAction::HardLinkSelection,
        ),
        item(
            "Symbolic link",
            "Ctrl+Shift+L",
            "symlink symbolic link",
            PaletteAction::SymlinkSelection,
        ),
        item(
            "Open recycle bin",
            "Ctrl+Shift+R",
            "recycle bin trash",
            PaletteAction::OpenRecycleBin,
        ),
        item(
            "Retry last operation",
            "Ctrl+Y",
            "retry",
            PaletteAction::RetryLastOperation,
        ),
        item(
            "Toggle theme",
            "Ctrl+Shift+T",
            "theme dark light",
            PaletteAction::ToggleTheme,
        ),
        item(
            "Browse Yazi keymap",
            "Ctrl+Shift+M",
            "keymap yazi bindings",
            PaletteAction::OpenKeymapBrowser,
        ),
        item(
            "Yazi config panel",
            "Ctrl+Shift+,",
            "config yazi.toml theme show_hidden",
            PaletteAction::OpenConfigPanel,
        ),
        item(
            "Toggle show hidden",
            "",
            "show_hidden dotfiles",
            PaletteAction::ToggleShowHidden,
        ),
        item(
            "Chooser confirm",
            "Ctrl+Enter",
            "chooser confirm write",
            PaletteAction::ConfirmChooser,
        ),
        item(
            "Chooser cancel",
            "Ctrl+Shift+Esc",
            "chooser cancel quit",
            PaletteAction::CancelChooser,
        ),
    ]);
    items
}

pub fn filter_palette_items<'a>(items: &'a [PaletteItem], query: &str) -> Vec<&'a PaletteItem> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return items.iter().collect();
    }
    items
        .iter()
        .filter(|item| {
            item.label.to_ascii_lowercase().contains(&q)
                || item.shortcut.to_ascii_lowercase().contains(&q)
                || item.keywords.to_ascii_lowercase().contains(&q)
        })
        .collect()
}

fn map_registry(command: &Command) -> Option<PaletteItem> {
    use yazi_gui_application::CommandId;
    let action = match command.id {
        CommandId::NewTab => PaletteAction::NewTab,
        CommandId::CloseTab => PaletteAction::CloseTab,
        CommandId::Back => PaletteAction::Back,
        CommandId::Forward => PaletteAction::Forward,
        CommandId::Up => PaletteAction::Up,
        CommandId::FocusAddress => PaletteAction::FocusAddress,
        CommandId::Refresh => PaletteAction::Refresh,
        CommandId::ToggleSidebar => PaletteAction::ToggleSidebar,
        CommandId::TogglePreview => PaletteAction::TogglePreview,
        CommandId::ToggleTaskDock => PaletteAction::ToggleTaskDock,
        CommandId::DetailsView => PaletteAction::DetailsView,
        CommandId::ListView => PaletteAction::ListView,
        CommandId::GridView => PaletteAction::GridView,
    };
    Some(PaletteItem {
        label: command.label.to_string(),
        shortcut: command.shortcut.to_string(),
        keywords: format!("{} {}", command.label, command.shortcut).to_ascii_lowercase(),
        action,
    })
}

fn item(label: &str, shortcut: &str, keywords: &str, action: PaletteAction) -> PaletteItem {
    PaletteItem {
        label: label.to_string(),
        shortcut: shortcut.to_string(),
        keywords: keywords.to_string(),
        action,
    }
}
