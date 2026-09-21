//! Command palette entries (standalone).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaletteAction {
    NewTab, CloseTab, Up, Refresh, SelectAll, ClearSelection,
    CopySelection, CutSelection, PasteClipboard, DeleteSelection,
    RenameSelection, OpenSelection, HardLinkSelection, SymlinkSelection,
    OpenRecycleBin, ToggleTheme, ToggleShowHidden, ToggleSortDirFirst,
    OpenKeymap, OpenSettings, OpenRemote, ConfirmChooser, CancelChooser,
    NewFile, NewFolder, BulkRename, FocusSearch,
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
        item("新建页签", "Ctrl+T", "tab new", PaletteAction::NewTab),
        item("关闭页签", "Ctrl+W", "tab close", PaletteAction::CloseTab),
        item("上级目录", "Backspace", "up parent", PaletteAction::Up),
        item("刷新", "Ctrl+R", "refresh", PaletteAction::Refresh),
        item("全选", "Ctrl+A", "select all", PaletteAction::SelectAll),
        item("清除选择", "Esc", "clear selection", PaletteAction::ClearSelection),
        item("复制", "Ctrl+C", "copy", PaletteAction::CopySelection),
        item("剪切", "Ctrl+X", "cut", PaletteAction::CutSelection),
        item("粘贴", "Ctrl+V", "paste", PaletteAction::PasteClipboard),
        item("删除", "Delete", "delete trash", PaletteAction::DeleteSelection),
        item("重命名", "F2", "rename", PaletteAction::RenameSelection),
        item("批量重命名", "", "bulk rename pattern", PaletteAction::BulkRename),
        item("打开", "Enter", "open", PaletteAction::OpenSelection),
        item("硬链接", "", "hardlink", PaletteAction::HardLinkSelection),
        item("符号链接", "", "symlink", PaletteAction::SymlinkSelection),
        item("新建文件", "", "new file", PaletteAction::NewFile),
        item("新建文件夹", "", "new folder mkdir", PaletteAction::NewFolder),
        item("打开回收站", "", "recycle bin trash", PaletteAction::OpenRecycleBin),
        item("切换主题", "", "theme dark light", PaletteAction::ToggleTheme),
        item("显示/隐藏隐藏项", "", "show hidden dotfiles", PaletteAction::ToggleShowHidden),
        item("目录优先排序", "", "sort dir first", PaletteAction::ToggleSortDirFirst),
        item("快捷键一览", "", "keymap", PaletteAction::OpenKeymap),
        item("设置", "", "settings config yazi", PaletteAction::OpenSettings),
        item("远程 / SFTP", "", "remote sftp ssh scp", PaletteAction::OpenRemote),
        item("聚焦搜索", "Ctrl+F", "search find", PaletteAction::FocusSearch),
        item("确认选择器", "Enter", "chooser confirm", PaletteAction::ConfirmChooser),
        item("取消选择器", "Esc", "chooser cancel", PaletteAction::CancelChooser),
    ]
}

fn item(label: &'static str, shortcut: &'static str, keywords: &'static str, action: PaletteAction) -> PaletteItem {
    PaletteItem { label, shortcut, keywords, action }
}

pub fn filter_palette(items: &[PaletteItem], q: &str) -> Vec<PaletteItem> {
    let q = q.trim().to_ascii_lowercase();
    if q.is_empty() {
        return items.to_vec();
    }
    items.iter().filter(|it| {
        it.label.to_ascii_lowercase().contains(&q)
            || it.keywords.to_ascii_lowercase().contains(&q)
            || it.shortcut.to_ascii_lowercase().contains(&q)
    }).cloned().collect()
}
