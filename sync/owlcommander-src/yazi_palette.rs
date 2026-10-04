//! Command palette entries (standalone).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaletteAction {
    NewTab,
    CloseTab,
    Up,
    Refresh,
    SelectAll,
    ClearSelection,
    CopySelection,
    CutSelection,
    PasteClipboard,
    DeleteSelection,
    RenameSelection,
    OpenSelection,
    OpenWith,
    HardLinkSelection,
    SymlinkSelection,
    OpenRecycleBin,
    ToggleTheme,
    ToggleShowHidden,
    ToggleSortDirFirst,
    OpenKeymap,
    OpenSettings,
    OpenerRules,
    OpenRemote,
    ConfirmChooser,
    CancelChooser,
    NewFile,
    NewFolder,
    BulkRename,
    FocusSearch,
    CopyFullPath,
    CopyParentPath,
    CopyFileName,
    CopyFileUrl,
    ToggleHelp,
    ToggleQuickLook,
    EmptyRecycleBin,
    RelSymlink,
    BulkCreate,
    ExtractArchive,
    OpenSpotter,
    InvertSelection,
    Unyank,
    PasteOverwrite,
    CopyNameStem,
    CopyDirUrl,
    FollowSymlink,
    RevealInExplorer,
    RenameTab,
    TabSwapPrev,
    TabSwapNext,
    TabPrev,
    TabNext,
    CancelSearch,
    FindNext,
    FindPrev,
    CycleLinemode,
    ToggleSortReverse,
    ToggleSortSensitive,
    RunShellCommand,
    RunShellCommandBlock,
    ToggleTasksPanel,
    EmitDdsRefresh,
    SpotFileDetails,
}

#[derive(Clone, Debug)]
pub struct PaletteItem {
    pub label: &'static str,
    pub shortcut: &'static str,
    pub keywords: &'static str,
    pub action: PaletteAction,
}

pub fn builtin_palette_items() -> Vec<PaletteItem> {
    vec![
        item("New tab", "Ctrl+T", "tab new", PaletteAction::NewTab),
        item("Close tab", "Ctrl+W", "tab close", PaletteAction::CloseTab),
        item("Parent directory", "Backspace", "up parent", PaletteAction::Up),
        item("Refresh", "Ctrl+R", "refresh", PaletteAction::Refresh),
        item("Select all", "Ctrl+A", "select all", PaletteAction::SelectAll),
        item(
            "Clear selection",
            "Esc",
            "clear selection",
            PaletteAction::ClearSelection,
        ),
        item("Copy", "Ctrl+C", "copy", PaletteAction::CopySelection),
        item("Cut", "Ctrl+X", "cut", PaletteAction::CutSelection),
        item("Paste", "Ctrl+V", "paste", PaletteAction::PasteClipboard),
        item(
            "Delete",
            "Delete",
            "delete trash",
            PaletteAction::DeleteSelection,
        ),
        item("Rename", "F2", "rename", PaletteAction::RenameSelection),
        item(
            "Bulk rename",
            "",
            "bulk rename pattern",
            PaletteAction::BulkRename,
        ),
        item("Open", "Enter", "open", PaletteAction::OpenSelection),
        item(
            "Open with...",
            "O",
            "open with interactive",
            PaletteAction::OpenWith,
        ),
        item("Hard link", "", "hardlink", PaletteAction::HardLinkSelection),
        item("Symlink", "", "symlink", PaletteAction::SymlinkSelection),
        item(
            "Relative symlink",
            "_",
            "relative symlink",
            PaletteAction::RelSymlink,
        ),
        item("New file", "", "new file", PaletteAction::NewFile),
        item(
            "New folder",
            "",
            "new folder mkdir",
            PaletteAction::NewFolder,
        ),
        item(
            "Bulk create",
            "Shift+A",
            "bulk create",
            PaletteAction::BulkCreate,
        ),
        item(
            "Opener rules",
            "",
            "opener rules open with",
            PaletteAction::OpenerRules,
        ),
        item(
            "Open Recycle Bin",
            "",
            "recycle bin trash",
            PaletteAction::OpenRecycleBin,
        ),
        item(
            "Empty Recycle Bin",
            "Ctrl+Shift+B",
            "empty recycle",
            PaletteAction::EmptyRecycleBin,
        ),
        item(
            "Extract zip",
            "Ctrl+Shift+E",
            "extract archive zip",
            PaletteAction::ExtractArchive,
        ),
        item(
            "Copy full path",
            "Ctrl+Shift+C",
            "copy path full",
            PaletteAction::CopyFullPath,
        ),
        item(
            "Copy parent directory",
            "",
            "copy parent dirpath",
            PaletteAction::CopyParentPath,
        ),
        item(
            "Copy file name",
            "",
            "copy filename name",
            PaletteAction::CopyFileName,
        ),
        item(
            "Copy file URL",
            "",
            "copy url file://",
            PaletteAction::CopyFileUrl,
        ),
        item(
            "Quick look",
            "Ctrl+Shift+P",
            "quick look peek preview",
            PaletteAction::ToggleQuickLook,
        ),
        item(
            "Quick jump",
            "Ctrl+Shift+O",
            "spotter zoxide cd jump",
            PaletteAction::OpenSpotter,
        ),
        item("Keyboard help", "F1", "help keymap", PaletteAction::ToggleHelp),
        item(
            "Toggle theme",
            "",
            "theme dark light",
            PaletteAction::ToggleTheme,
        ),
        item(
            "Show/hide hidden items",
            "",
            "show hidden dotfiles",
            PaletteAction::ToggleShowHidden,
        ),
        item(
            "Directories first",
            "",
            "sort dir first",
            PaletteAction::ToggleSortDirFirst,
        ),
        item("Keymap", "", "keymap", PaletteAction::OpenKeymap),
        item(
            "Settings",
            "",
            "settings config yazi",
            PaletteAction::OpenSettings,
        ),
        item(
            "Remote / SFTP",
            "",
            "remote sftp ssh scp",
            PaletteAction::OpenRemote,
        ),
        item(
            "Focus search",
            "Ctrl+F",
            "search find",
            PaletteAction::FocusSearch,
        ),
        item(
            "Confirm picker",
            "Enter",
            "chooser confirm",
            PaletteAction::ConfirmChooser,
        ),
        item(
            "Cancel picker",
            "Esc",
            "chooser cancel",
            PaletteAction::CancelChooser,
        ),
        item(
            "Invert selection",
            "",
            "invert selection toggle all",
            PaletteAction::InvertSelection,
        ),
        item(
            "Cancel copy/cut staging",
            "Y",
            "unyank cancel clipboard",
            PaletteAction::Unyank,
        ),
        item(
            "Force paste (overwrite)",
            "",
            "paste force overwrite",
            PaletteAction::PasteOverwrite,
        ),
        item(
            "Copy file name (no extension)",
            "",
            "copy name stem without ext",
            PaletteAction::CopyNameStem,
        ),
        item(
            "Copy directory URL",
            "",
            "copy dir url file://",
            PaletteAction::CopyDirUrl,
        ),
        item(
            "Go to link target",
            "F",
            "follow symlink target",
            PaletteAction::FollowSymlink,
        ),
        item(
            "Show in Explorer",
            "",
            "reveal explorer shell",
            PaletteAction::RevealInExplorer,
        ),
        item(
            "Rename tab",
            "",
            "tab rename title",
            PaletteAction::RenameTab,
        ),
        item(
            "Move tab left",
            "{",
            "tab swap prev left",
            PaletteAction::TabSwapPrev,
        ),
        item(
            "Move tab right",
            "}",
            "tab swap next right",
            PaletteAction::TabSwapNext,
        ),
        item("Previous tab", "[", "tab prev", PaletteAction::TabPrev),
        item("Next tab", "]", "tab next", PaletteAction::TabNext),
        item(
            "Cancel search",
            "",
            "cancel stop search escape",
            PaletteAction::CancelSearch,
        ),
        item(
            "Find next",
            "n",
            "find next arrow",
            PaletteAction::FindNext,
        ),
        item(
            "Find previous",
            "N",
            "find prev previous arrow",
            PaletteAction::FindPrev,
        ),
        item(
            "Cycle row info",
            "",
            "linemode size mtime btime permissions owner",
            PaletteAction::CycleLinemode,
        ),
        item(
            "Reverse sort order",
            "S",
            "sort reverse asc desc",
            PaletteAction::ToggleSortReverse,
        ),
        item(
            "Toggle case-sensitive sort",
            "",
            "sort sensitive case",
            PaletteAction::ToggleSortSensitive,
        ),
        item(
            "Run command",
            ";",
            "shell run command exec",
            PaletteAction::RunShellCommand,
        ),
        item(
            "Run command (capture output)",
            ":",
            "shell run block output",
            PaletteAction::RunShellCommandBlock,
        ),
        item(
            "Task panel",
            "w",
            "tasks jobs inspect cancel",
            PaletteAction::ToggleTasksPanel,
        ),
        item(
            "Broadcast DDS refresh",
            "",
            "dds emit refresh broadcast",
            PaletteAction::EmitDdsRefresh,
        ),
        item(
            "File details",
            "",
            "spot details metadata info",
            PaletteAction::SpotFileDetails,
        ),
    ]
}

fn item(
    label: &'static str,
    shortcut: &'static str,
    keywords: &'static str,
    action: PaletteAction,
) -> PaletteItem {
    PaletteItem {
        label,
        shortcut,
        keywords,
        action,
    }
}

pub fn filter_palette(items: &[PaletteItem], q: &str) -> Vec<PaletteItem> {
    let q = q.trim().to_ascii_lowercase();
    if q.is_empty() {
        return items.to_vec();
    }
    items
        .iter()
        .filter(|it| {
            it.label.to_ascii_lowercase().contains(&q)
                || it.keywords.to_ascii_lowercase().contains(&q)
                || it.shortcut.to_ascii_lowercase().contains(&q)
        })
        .cloned()
        .collect()
}
