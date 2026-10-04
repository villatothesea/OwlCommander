mod chooser;
mod config;
mod dds;
mod dock_panels;
mod keymap;
mod lua_stub;
mod operations;
mod palette;
mod preview;
mod search;

use chooser::ChooserMode;
use config::{
    YaziConfigSummary, entry_is_dotfile, format_summary, load_yazi_config, write_user_mgr_overrides,
};
use dds::InProcessBus;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Enter, Input, InputEvent, InputState};
use gpui_kit::component::scroll::{ScrollableElement, ScrollbarAxis};
use gpui_kit::component::separator::Separator;
use gpui_kit::component::status_bar::StatusBar;
use gpui_kit::component::tab::{Tab, TabBar};
use gpui_kit::component::*;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::*;
use keymap::{
    KeymapEntry, SingleKey, WiredCommand, build_single_key_map, load_mgr_keymap, lookup_binding,
    user_keymap_path,
};
use lua_stub::LuaHostStub;
use operations::{
    ClipboardPayload, apply_bulk_rename_pattern, location_file_name, unique_child_path,
};
use palette::{PaletteAction, PaletteItem, builtin_palette_items, filter_palette_items};
use preview::{
    MAX_TEXT_BYTES, PreviewClass, PreviewState, classify_name, read_archive_summary,
    read_font_summary, read_pdf_summary, read_text_preview, read_video_summary,
};
use search::{SearchHit, search_names};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    path::{Path, PathBuf},
    rc::Rc,
    sync::Arc,
    time::Duration,
};
use yazi_gui_application::{AppAction, TabId, WindowSession, parent_location};
use yazi_gui_bridge::{
    Bridge, DispatchRouter, FolderSnapshot, NormalizedTaskEvent, OperationKind, SelectionModel,
    TaskCenter, WatchReconciler, WatchedFolderSession,
};
use yazi_gui_engine::{Entry, LocalFileEngine, Location};
use yazi_gui_platform_windows::{
    WindowsDirectoryWatchFactory, WindowsShellExecutor, clipboard_get_hdrop, clipboard_set_hdrop,
    drag_location_to_explorer, locations_to_paths, paths_to_locations, shell_open_location,
    shell_open_recycle_bin,
};
use yazi_gui_storage::LayoutStore;

gpui_kit::actions!(
    shell,
    [
        NewWindow,
        NewTab,
        CloseTab,
        Back,
        Forward,
        Up,
        Refresh,
        FocusAddress,
        ToggleSidebar,
        TogglePreview,
        ToggleTasks,
        ToggleTheme,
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
        ToggleCommandPalette,
        ToggleKeymapBrowser,
        ToggleConfigPanel,
        ToggleParentPane,
        ConfirmChooser,
        CancelChooser,
        PaletteMoveUp,
        PaletteMoveDown,
        CloseOverlay
    ]
);

#[derive(Clone)]
struct ConflictPrompt {
    kind: yazi_gui_bridge::OperationKind,
    sources: Vec<Location>,
    destination: Location,
    colliding: Vec<String>,
}

/// Phase-C desktop shell. It intentionally has no filesystem APIs: listings
/// and directory notifications are requested only through bridge sessions.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum SidebarMode {
    Favorites,
    Parent,
}

// chrome-align-dock-demo-v9
pub(crate) struct DesktopShell {
    state: WindowSession,
    bridge: Bridge,
    watches: BTreeMap<TabId, WatchedFolderSession>,
    parent_watch: WatchedFolderSession,
    parent_location: Option<Location>,
    selections: BTreeMap<TabId, SelectionModel>,
    watcher_factory: WindowsDirectoryWatchFactory,
    reconciler: WatchReconciler,
    message: String,
    external_drop_summary: String,
    filter_input: Entity<InputState>,
    address_input: Entity<InputState>,
    rename_input: Entity<InputState>,
    shell_executor: Arc<WindowsShellExecutor>,
    dispatch_router: DispatchRouter,
    task_center: TaskCenter,
    task_log: VecDeque<String>,
    clipboard: Option<ClipboardPayload>,
    awaiting_permanent_delete: bool,
    last_failed_plan: Option<yazi_gui_bridge::OperationPlan>,
    /// Owns shell-level shortcuts such as Ctrl+A. Inputs bind the same chord
    /// for text selection while focused, so the file list must reclaim focus
    /// on startup and when interacting with the viewport.
    focus_handle: FocusHandle,
    virtual_sizes: Rc<Vec<gpui_kit::Size<Pixels>>>,
    virtual_scroll: VirtualListScrollHandle,
    rubber_band: Option<RubberBand>,
    thumbnail_cache: Entity<ThumbnailCache>,
    thumbnail_location: String,
    preview: PreviewState,
    preview_key: Option<String>,
    preview_debounce: u64,
    preview_generation: u64,
    search_input: Entity<InputState>,
    search_generation: u64,
    search_status: String,
    search_hits: Vec<SearchHit>,
    /// Favorites | Parent mode for the left sidebar (P1 / 0023).
    sidebar_mode: SidebarMode,
    favorites: Vec<(String, String)>,
    /// When true, title-bar search runs recursive; else filters current dir names via SetFilter.
    search_recursive: bool,
    /// false = click selects / double-click opens (default); true = single click opens.
    open_on_single_click: bool,
    pinned_tabs: std::collections::BTreeSet<TabId>,

    palette_open: bool,
    keymap_open: bool,
    palette_input: Entity<InputState>,
    palette_items: Vec<PaletteItem>,
    palette_index: usize,
    keymap_entries: Vec<KeymapEntry>,
    keymap_filter: String,
    keymap_bindings: std::collections::HashMap<SingleKey, WiredCommand>,
    config_open: bool,
    yazi_config: YaziConfigSummary,
    lua_host: LuaHostStub,
    dds_bus: InProcessBus,
    conflict_prompt: Option<ConflictPrompt>,
    bulk_rename_active: bool,
    chooser: ChooserMode,
    _subscriptions: Vec<Subscription>,
    layout_store: LayoutStore,
    _watcher_tick: Option<Task<()>>,
    dock_area: Entity<gpui_kit::component::dock::DockArea>,
    dock_skin: std::rc::Rc<gpui_kit::component::dock::DockSkin>,
    favorites_panel: Entity<dock_panels::FavoritesPanel>,
    parent_panel: Entity<dock_panels::ParentPanel>,
    files_panel: Entity<dock_panels::FilesPanel>,
    preview_panel: Entity<dock_panels::PreviewPanel>,
}

#[derive(Clone, Copy)]
struct RubberBand {
    start: Point<Pixels>,
    additive: bool,
}

/// A deliberately small, window-local cache for grid thumbnails. Dropping an
/// `ImageCacheItem` cancels a pending asset load; dropping a completed image
/// also releases its GPU texture through GPUI. Only rows materialized by the
/// virtual list call `load`, so off-screen directory entries do no image I/O.
const THUMBNAIL_CACHE_CAPACITY: usize = 128;

struct ThumbnailCache {
    capacity: usize,
    entries: HashMap<u64, ImageCacheItem>,
    least_recent: VecDeque<u64>,
}

impl ThumbnailCache {
    fn new(capacity: usize, cx: &mut Context<Self>) -> Self {
        cx.on_release(|cache, cx| cache.release_all(None, cx))
            .detach();
        Self {
            capacity,
            entries: HashMap::with_capacity(capacity),
            least_recent: VecDeque::with_capacity(capacity),
        }
    }

    fn touch(&mut self, key: u64) {
        self.least_recent.retain(|existing| *existing != key);
        self.least_recent.push_back(key);
    }

    fn release_all(&mut self, mut window: Option<&mut Window>, cx: &mut App) {
        for (_, item) in std::mem::take(&mut self.entries) {
            if let Some(Ok(image)) = item.get() {
                cx.drop_image(image, window.as_deref_mut());
            }
        }
        self.least_recent.clear();
    }

    fn clear(&mut self, window: &mut Window, cx: &mut App) {
        self.release_all(Some(window), cx);
    }
}

impl ImageCache for ThumbnailCache {
    fn load(
        &mut self,
        resource: &Resource,
        window: &mut Window,
        cx: &mut App,
    ) -> Option<Result<Arc<RenderImage>, ImageCacheError>> {
        let key = hash(resource);
        if self.entries.contains_key(&key) {
            self.touch(key);
            return self
                .entries
                .get(&key)
                .expect("cache membership was checked")
                .use_image(window);
        }

        if self.entries.len() == self.capacity {
            let oldest = self
                .least_recent
                .pop_front()
                .expect("recency list matches cache entries");
            if let Some(item) = self.entries.remove(&oldest)
                && let Some(Ok(image)) = item.get()
            {
                cx.drop_image(image, Some(window));
            }
        }
        let item = ImageCacheItem::new(resource, cx);
        let result = item.use_image(window);
        self.entries.insert(key, item);
        self.least_recent.push_back(key);
        result
    }
}

impl DesktopShell {
    fn is_thumbnail_candidate(entry: &Entry) -> bool {
        !entry.is_directory
            && Path::new(&entry.display_name)
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| {
                    matches!(
                        extension.to_ascii_lowercase().as_str(),
                        "avif"
                            | "bmp"
                            | "dds"
                            | "exr"
                            | "gif"
                            | "hdr"
                            | "ico"
                            | "jpeg"
                            | "jpg"
                            | "png"
                            | "qoi"
                            | "svg"
                            | "tga"
                            | "tif"
                            | "tiff"
                            | "webp"
                    )
                })
    }

    fn dispatch(&mut self, action: AppAction, cx: &mut Context<Self>) {
        let is_task_dock_toggle = matches!(action, AppAction::ToggleTaskDock);
        let layout_changed = matches!(
            action,
            AppAction::ToggleSidebar
                | AppAction::TogglePreview
                | AppAction::ToggleTaskDock
                | AppAction::ToggleParentPane
                | AppAction::ResetLayout
        );
        let changed = self.state.reduce(action);
        if changed {
            self.ensure_active_session();
            self.refresh_active();
            self.refresh_parent_pane();
        }
        if layout_changed {
            if is_task_dock_toggle {
                self.message = if self.state.layout.task_dock_visible {
                    "Task Dock shown".into()
                } else {
                    "Task Dock hidden".into()
                };
            }
            if self.state.layout.preview_visible {
                self.refresh_preview(cx);
            }
            if let Err(error) = self.layout_store.save(&self.state.layout) {
                self.message = format!("Failed to save layout: {error}");
            }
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

    /// Returns true only after a watcher event produced a new folder snapshot.
    /// The scheduler must not repaint an idle window just to poll its channels.
    fn poll_watchers(&mut self) -> bool {
        let mut tab_observed = false;
        for session in self.watches.values_mut() {
            if !session.poll(&mut self.reconciler).is_empty() {
                tab_observed = true;
            }
        }
        let parent_observed = self.state.layout.parent_pane_visible
            && !self.parent_watch.poll(&mut self.reconciler).is_empty();
        if !tab_observed && !parent_observed {
            return false;
        }
        if tab_observed {
            for session in self.watches.values_mut() {
                let _ = session.refresh(&mut self.bridge);
                // Drop self-triggered ReadDirectoryChanges noise from the refresh itself.
                let _ = session.poll(&mut self.reconciler);
            }
        }
        if parent_observed || (tab_observed && self.state.layout.parent_pane_visible) {
            let _ = self.parent_watch.refresh(&mut self.bridge);
            let _ = self.parent_watch.poll(&mut self.reconciler);
        }
        true
    }

    fn active_snapshot(&self) -> Option<&FolderSnapshot> {
        self.watches
            .get(&self.state.active_id())
            .and_then(WatchedFolderSession::snapshot)
    }

    fn active_selection(&mut self) -> &mut SelectionModel {
        self.selections.entry(self.state.active_id()).or_default()
    }

    fn select_entry(
        &mut self,
        entry: &Entry,
        visible_keys: &[String],
        modifiers: Modifiers,
        click_count: usize,
        cx: &mut Context<Self>,
    ) {
        let selection = self.active_selection();
        if modifiers.shift {
            selection.select_range(&entry.stable_key, visible_keys);
        } else if modifiers.control {
            selection.toggle(&entry.stable_key, visible_keys);
        } else {
            selection.select_only(&entry.stable_key, visible_keys);
        }

        let open_now = if self.open_on_single_click {
            click_count >= 1 && !modifiers.shift && !modifiers.control
        } else {
            click_count >= 2
        };
        if open_now {
            if entry.is_directory {
                self.dispatch(
                    AppAction::Navigate {
                        location: entry.location.clone(),
                    },
                    cx,
                );
            } else {
                self.open_selection(cx);
            }
        } else {
            self.schedule_preview_refresh(cx);
            cx.notify();
        }
    }

    fn select_all_visible(&mut self, visible_keys: &[String], cx: &mut Context<Self>) {
        self.active_selection().select_all_visible(visible_keys);
        let n = visible_keys.len();
        self.message = format!("{n} items selected");
        if self.state.layout.preview_visible {
            self.preview_key = None;
            self.preview = PreviewState::Hint(format!(
                "{n} items selected; select a single file to preview"
            ));
        }
        cx.notify();
    }

    fn run_recursive_search(&mut self, cx: &mut Context<Self>) {
        let needle = self.search_input.read(cx).value().trim().to_string();
        if needle.is_empty() {
            self.search_hits.clear();
            self.search_status = "Search: enter a keyword".into();
            cx.notify();
            return;
        }
        let Ok(root) = self.state.active_tab().location.file_path() else {
            self.search_status = "Search: current directory is not a local path".into();
            cx.notify();
            return;
        };
        self.search_generation = self.search_generation.wrapping_add(1);
        let generation = self.search_generation;
        self.search_status = format!("Searching: {needle}…");
        self.search_hits.clear();
        cx.notify();
        cx.spawn(async move |this, cx| {
            let outcome = cx
                .background_executor()
                .spawn(async move { search_names(&root, &needle) })
                .await;
            this.update(cx, |shell, cx| {
                if shell.search_generation != generation {
                    return;
                }
                let n = outcome.hits.len();
                shell.search_status = if outcome.truncated {
                    format!("{n} hits (limit reached; results may be incomplete)")
                } else {
                    format!("{n} hits")
                };
                shell.search_hits = outcome.hits;
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    #[allow(dead_code)]
    fn open_search_hit(&mut self, hit: SearchHit, cx: &mut Context<Self>) {
        let Ok(location) = Location::file(hit.path.to_string_lossy()) else {
            self.message = format!("Cannot open search result: {}", hit.path.display());
            cx.notify();
            return;
        };
        if hit.is_directory {
            self.dispatch(AppAction::Navigate { location }, cx);
            return;
        }
        let Some(parent) = hit.path.parent() else {
            self.message = format!("Cannot locate: {}", hit.path.display());
            cx.notify();
            return;
        };
        let Ok(parent_loc) = Location::file(parent.to_string_lossy()) else {
            self.message = format!("Cannot open parent directory: {}", parent.display());
            cx.notify();
            return;
        };
        self.dispatch(
            AppAction::Navigate {
                location: parent_loc,
            },
            cx,
        );
        self.message = format!("Opened containing folder: {}", hit.display_name);
        cx.notify();
    }

    fn spawn_summary_preview<F>(
        &mut self,
        kind: &'static str,
        label: String,
        path: PathBuf,
        reader: F,
        cx: &mut Context<Self>,
    ) where
        F: FnOnce(&Path) -> Result<String, String> + Send + 'static,
    {
        self.preview_generation = self.preview_generation.wrapping_add(1);
        let generation = self.preview_generation;
        self.preview = PreviewState::Loading {
            label: label.clone(),
        };
        cx.spawn(async move |this, cx| {
            let loaded = cx
                .background_executor()
                .spawn(async move { reader(&path) })
                .await;
            this.update(cx, |shell, cx| {
                if shell.preview_generation != generation {
                    return;
                }
                shell.preview = match loaded {
                    Ok(summary) => PreviewState::Summary {
                        kind,
                        label,
                        summary,
                    },
                    Err(message) => PreviewState::Error { label, message },
                };
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn schedule_preview_refresh(&mut self, cx: &mut Context<Self>) {
        if !self.state.layout.preview_visible {
            return;
        }
        self.preview_debounce = self.preview_debounce.wrapping_add(1);
        let token = self.preview_debounce;
        cx.spawn(async move |this, cx| {
            cx.background_executor()
                .timer(Duration::from_millis(40))
                .await;
            this.update(cx, |shell, cx| {
                if shell.preview_debounce != token {
                    return;
                }
                shell.refresh_preview(cx);
                cx.notify();
            })
            .ok();
        })
        .detach();
    }

    fn refresh_preview(&mut self, cx: &mut Context<Self>) {
        if !self.state.layout.preview_visible {
            return;
        }
        let count = self.selected_count();
        if count == 0 {
            self.preview_key = None;
            self.preview = PreviewState::Hint("Select a file to preview".into());
            return;
        }
        if count > 1 {
            self.preview_key = None;
            self.preview = PreviewState::Hint(format!(
                "{count} items selected; select a single file to preview"
            ));
            return;
        }
        let entries = self.selected_entries();
        match entries.as_slice() {
            [] => {
                self.preview_key = None;
                self.preview = PreviewState::Hint("Select a file to preview".into());
            }
            [entry] if entry.is_directory => {
                self.preview_key = Some(entry.stable_key.clone());
                self.preview = PreviewState::Hint(format!(
                    "Folder: {}\n(directory preview to be wired later)",
                    entry.display_name
                ));
            }
            [entry] => {
                let Ok(path) = entry.location.file_path() else {
                    self.preview_key = Some(entry.stable_key.clone());
                    self.preview = PreviewState::Error {
                        label: entry.display_name.clone(),
                        message: "Current item is not a local file path".into(),
                    };
                    return;
                };
                let key = path.to_string_lossy().to_string();
                let already = self.preview_key.as_deref() == Some(key.as_str())
                    && !matches!(self.preview, PreviewState::Loading { .. });
                if already {
                    return;
                }
                self.preview_key = Some(key.clone());
                let label = entry.display_name.clone();
                match classify_name(&entry.display_name) {
                    PreviewClass::Image => {
                        self.preview = PreviewState::Image {
                            label,
                            path: path.clone(),
                        };
                    }
                    PreviewClass::Text => {
                        self.preview_generation = self.preview_generation.wrapping_add(1);
                        let generation = self.preview_generation;
                        self.preview = PreviewState::Loading {
                            label: label.clone(),
                        };
                        let read_path = path.clone();
                        cx.spawn(async move |this, cx| {
                            let loaded = cx
                                .background_executor()
                                .spawn(async move { read_text_preview(&read_path, MAX_TEXT_BYTES) })
                                .await;
                            this.update(cx, |shell, cx| {
                                if shell.preview_generation != generation {
                                    return;
                                }
                                shell.preview = match loaded {
                                    Ok((body, truncated)) => PreviewState::Text {
                                        label,
                                        body,
                                        truncated,
                                    },
                                    Err(message) => PreviewState::Error { label, message },
                                };
                                cx.notify();
                            })
                            .ok();
                        })
                        .detach();
                    }
                    PreviewClass::Pdf => {
                        self.spawn_summary_preview("PDF", label, path, read_pdf_summary, cx);
                    }
                    PreviewClass::Video => {
                        self.spawn_summary_preview("Media", label, path, read_video_summary, cx);
                    }
                    PreviewClass::Archive => {
                        self.spawn_summary_preview(
                            "Archive",
                            label,
                            path,
                            read_archive_summary,
                            cx,
                        );
                    }
                    PreviewClass::Font => {
                        self.spawn_summary_preview("Font", label, path, read_font_summary, cx);
                    }
                    PreviewClass::Other => {
                        self.preview = PreviewState::Unsupported {
                            label,
                            detail: format!(
                                "Path: {}\nthis type cannot be previewed yet (F0)",
                                path.display()
                            ),
                        };
                    }
                }
            }
            _ => {
                self.preview_key = None;
                self.preview = PreviewState::Hint(format!(
                    "{} items selected; select a single file to preview",
                    self.selected_count()
                ));
            }
        }
    }

    fn clear_selection(&mut self, cx: &mut Context<Self>) {
        self.active_selection().clear();
        self.message = "Selection cleared".into();
        self.refresh_preview(cx);
        cx.notify();
    }

    #[allow(dead_code)]
    fn drag_selection_to_explorer(&mut self, cx: &mut Context<Self>) {
        let selected = self.active_selection().selected().clone();
        let Some(entry) = self.active_snapshot().and_then(|snapshot| {
            snapshot
                .entries()
                .into_iter()
                .find(|entry| selected.contains(&entry.stable_key))
        }) else {
            self.message = "Select a local file or folder first".into();
            cx.notify();
            return;
        };
        self.message = match drag_location_to_explorer(&entry.location) {
            Ok(()) => "Explorer drag-out finished".into(),
            Err(error) => format!("Cannot drag to Explorer: {error:#}"),
        };
        cx.notify();
    }

    fn selected_count(&self) -> usize {
        self.selections
            .get(&self.state.active_id())
            .map(|selection| selection.selected().len())
            .unwrap_or(0)
    }

    fn selected_entries(&self) -> Vec<Entry> {
        let Some(selection) = self.selections.get(&self.state.active_id()) else {
            return Vec::new();
        };
        let selected = selection.selected();
        if selected.is_empty() {
            return Vec::new();
        }
        let Some(snapshot) = self.active_snapshot() else {
            return Vec::new();
        };
        if selected.len() == 1 {
            let key = selected.iter().next().expect("len checked");
            return snapshot
                .entries()
                .into_iter()
                .find(|entry| entry.stable_key == *key)
                .cloned()
                .into_iter()
                .collect();
        }
        snapshot
            .entries()
            .into_iter()
            .filter(|entry| selected.contains(&entry.stable_key))
            .cloned()
            .collect()
    }

    fn push_task_line(&mut self, line: String) {
        self.task_log.push_front(line);
        while self.task_log.len() > 12 {
            self.task_log.pop_back();
        }
        self.state.layout.task_dock_visible = true;
    }

    fn describe_events(events: &[NormalizedTaskEvent]) -> String {
        events
            .last()
            .map(|event| match event {
                NormalizedTaskEvent::Queued { task } => format!("Task #{} queued", task.0),
                NormalizedTaskEvent::Running { task } => format!("Task #{} running", task.0),
                NormalizedTaskEvent::Progress {
                    task,
                    completed,
                    total,
                } => match total {
                    Some(total) => format!("Task #{} progress {completed}/{total}", task.0),
                    None => format!("Task #{} progress {completed}", task.0),
                },
                NormalizedTaskEvent::WaitingForConflict { task } => {
                    format!("Task #{} awaiting conflict resolution", task.0)
                }
                NormalizedTaskEvent::Cancelled { task } => format!("Task #{} cancelled", task.0),
                NormalizedTaskEvent::Succeeded { task } => format!("Task #{} succeeded", task.0),
                NormalizedTaskEvent::Failed { task, message } => {
                    format!("Task #{} failed: {message}", task.0)
                }
            })
            .unwrap_or_else(|| "No task events".into())
    }

    fn run_windows_plan(&mut self, plan: yazi_gui_bridge::OperationPlan, cx: &mut Context<Self>) {
        let kind = format!("{:?}", plan.kind);
        match self.dispatch_router.execute_windows_into_task_center(
            plan.clone(),
            self.shell_executor.as_ref(),
            &mut self.task_center,
        ) {
            Ok(executed) => {
                let summary = Self::describe_events(&executed.events);
                let failed = executed
                    .events
                    .iter()
                    .any(|event| matches!(event, NormalizedTaskEvent::Failed { .. }));
                self.push_task_line(format!("{kind} · {summary}"));
                self.message = summary.clone();
                if failed {
                    self.last_failed_plan = Some(plan);
                } else {
                    self.last_failed_plan = None;
                    self.refresh_active();
                }
            }
            Err(error) => {
                self.push_task_line(format!("{kind} · dispatch failed: {error:?}"));
                self.message = format!("Cannot execute operation: {error:?}");
                self.last_failed_plan = Some(plan);
            }
        }
        cx.notify();
    }

    fn plan_and_run(
        &mut self,
        kind: OperationKind,
        sources: Vec<Location>,
        destination: Option<Location>,
        cx: &mut Context<Self>,
    ) {
        match self.dispatch_router.plan(kind, sources, destination) {
            Ok(plan) => self.run_windows_plan(plan, cx),
            Err(error) => {
                self.message = format!("Cannot build operation plan: {error:?}");
                cx.notify();
            }
        }
    }

    fn copy_selection(&mut self, cx: &mut Context<Self>) {
        let locations: Vec<_> = self
            .selected_entries()
            .into_iter()
            .map(|entry| entry.location)
            .collect();
        if locations.is_empty() {
            self.message = "Select items to copy first".into();
            cx.notify();
            return;
        }
        let n = locations.len();
        self.clipboard = Some(ClipboardPayload::Copy(locations));
        let paths = locations_to_paths(self.clipboard.as_ref().unwrap().locations());
        match clipboard_set_hdrop(&paths) {
            Ok(()) => {
                self.message = format!("Copied {} items (incl. system clipboard)", paths.len())
            }
            Err(error) => self.message = format!("Copied in-app; system clipboard failed: {error}"),
        }

        self.message = "Copied to clipboard (in-app)".into();
        self.push_task_line(format!("Copied {n} items"));
        cx.notify();
    }

    fn cut_selection(&mut self, cx: &mut Context<Self>) {
        let locations: Vec<_> = self
            .selected_entries()
            .into_iter()
            .map(|entry| entry.location)
            .collect();
        if locations.is_empty() {
            self.message = "Select items to cut first".into();
            cx.notify();
            return;
        }
        let n = locations.len();
        self.clipboard = Some(ClipboardPayload::Cut(locations));
        let paths = locations_to_paths(self.clipboard.as_ref().unwrap().locations());
        match clipboard_set_hdrop(&paths) {
            Ok(()) => self.message = format!("Cut {} items (incl. system clipboard)", paths.len()),
            Err(error) => self.message = format!("Cut in-app; system clipboard failed: {error}"),
        }

        self.message = "Cut to clipboard (in-app)".into();
        self.push_task_line(format!("Cut {n} items"));
        cx.notify();
    }

    fn paste_clipboard(&mut self, cx: &mut Context<Self>) {
        let clipboard = if let Some(clipboard) = self.clipboard.clone() {
            clipboard
        } else {
            match clipboard_get_hdrop() {
                Ok(paths) if !paths.is_empty() => {
                    let locs = paths_to_locations(&paths);
                    if locs.is_empty() {
                        self.message = "System clipboard path cannot be resolved".into();
                        cx.notify();
                        return;
                    }
                    self.message =
                        format!("Pasting {} items from the system clipboard", locs.len());
                    ClipboardPayload::Copy(locs)
                }
                _ => {
                    self.message = "Clipboard is empty".into();
                    cx.notify();
                    return;
                }
            }
        };
        let Ok(dir) = self.state.active_tab().location.file_path() else {
            self.message = "Current directory is not a local path; cannot paste".into();
            cx.notify();
            return;
        };
        let Ok(destination) = Location::file(dir.to_string_lossy()) else {
            self.message = "Cannot resolve destination directory".into();
            cx.notify();
            return;
        };
        let kind = if clipboard.is_cut() {
            OperationKind::Move
        } else {
            OperationKind::Copy
        };
        let sources = clipboard.locations().to_vec();
        let dest_dir = match destination.file_path() {
            Ok(p) => p,
            Err(_) => {
                self.message = "Cannot resolve paste target".into();
                cx.notify();
                return;
            }
        };
        let mut colliding = Vec::new();
        for loc in &sources {
            let Some(name) = location_file_name(loc) else {
                continue;
            };
            if dest_dir.join(&name).exists() {
                colliding.push(name);
            }
        }
        if !colliding.is_empty() {
            self.conflict_prompt = Some(ConflictPrompt {
                kind,
                sources,
                destination,
                colliding,
            });
            self.message = "Same-named items exist: choose Replace / Keep both / Cancel".into();
            cx.notify();
            return;
        }
        self.plan_and_run(kind, sources, Some(destination), cx);
        if clipboard.is_cut() {
            self.clipboard = None;
        }
    }

    fn delete_selection(&mut self, cx: &mut Context<Self>) {
        let locations: Vec<_> = self
            .selected_entries()
            .into_iter()
            .map(|entry| entry.location)
            .collect();
        if locations.is_empty() {
            self.message = "Select items to delete first".into();
            cx.notify();
            return;
        }
        self.awaiting_permanent_delete = false;
        self.plan_and_run(OperationKind::Delete, locations, None, cx);
    }

    fn permanent_delete_selection(&mut self, cx: &mut Context<Self>) {
        let locations: Vec<_> = self
            .selected_entries()
            .into_iter()
            .map(|entry| entry.location)
            .collect();
        if locations.is_empty() {
            self.message = "Select items to permanently delete first".into();
            cx.notify();
            return;
        }
        if !self.awaiting_permanent_delete {
            self.awaiting_permanent_delete = true;
            self.message =
                "Click \"Permanently delete\" again to confirm (unrecoverable). Esc/other actions cancel.".into();
            cx.notify();
            return;
        }
        self.awaiting_permanent_delete = false;
        match self
            .dispatch_router
            .plan(OperationKind::PermanentDelete, locations, None)
        {
            Ok(plan) => match self.dispatch_router.confirm(plan) {
                Ok(plan) => self.run_windows_plan(plan, cx),
                Err(error) => {
                    self.message = format!("Cannot confirm permanent delete: {error:?}");
                    cx.notify();
                }
            },
            Err(error) => {
                self.message = format!("Cannot build permanent-delete plan: {error:?}");
                cx.notify();
            }
        }
    }

    fn rename_selection(&mut self, cx: &mut Context<Self>) {
        let entries = self.selected_entries();
        let new_name = self.rename_input.read(cx).value().trim().to_string();
        if new_name.is_empty() {
            self.message = "Enter a new name or a bulk template".into();
            cx.notify();
            return;
        }
        // Bulk: template with {stem}/{ext}/{i}/{name} and 2+ selection
        let is_bulk = entries.len() >= 2
            && (new_name.contains("{stem}")
                || new_name.contains("{ext}")
                || new_name.contains("{i}")
                || new_name.contains("{name}"));
        if is_bulk {
            let parent = match self.state.active_tab().location.file_path() {
                Ok(p) => p,
                Err(_) => {
                    self.message = "Current directory is invalid".into();
                    cx.notify();
                    return;
                }
            };
            let mut ok = 0usize;
            let mut errors = Vec::new();
            for (i, entry) in entries.iter().enumerate() {
                let old_name = entry.display_name.clone();
                let renamed = apply_bulk_rename_pattern(&old_name, &new_name, i + 1);
                if renamed.is_empty() || renamed.contains(['/', '\\']) {
                    errors.push(format!("{old_name}: illegal name"));
                    continue;
                }
                if renamed == old_name {
                    continue;
                }
                let dest_path = parent.join(&renamed);
                if dest_path.exists() {
                    errors.push(format!("{old_name} -> {renamed} already exists"));
                    continue;
                }
                let Ok(destination) = Location::file(dest_path.to_string_lossy()) else {
                    errors.push(format!("{old_name}: invalid target"));
                    continue;
                };
                self.plan_and_run(
                    OperationKind::Rename,
                    vec![entry.location.clone()],
                    Some(destination),
                    cx,
                );
                ok += 1;
            }
            self.bulk_rename_active = false;
            if errors.is_empty() {
                self.message = format!("Bulk rename submitted {ok} items");
            } else {
                self.message = format!("Bulk rename submitted {ok}; issues: {}", errors.join("; "));
            }
            cx.notify();
            return;
        }
        if entries.len() != 1 {
            self.message = "Select one item to rename, or select several and use the {stem}-{i}.{ext} template".into();
            cx.notify();
            return;
        }
        let entry = &entries[0];
        if new_name.contains(['/', '\\']) {
            self.message = "New name must not contain path separators".into();
            cx.notify();
            return;
        }
        let Ok(parent) = entry.location.file_path().map(|path| {
            path.parent()
                .map(std::path::Path::to_path_buf)
                .unwrap_or_else(|| path.clone())
        }) else {
            self.message = "Cannot resolve parent path".into();
            cx.notify();
            return;
        };
        let dest_path = parent.join(&new_name);
        let Ok(destination) = Location::file(dest_path.to_string_lossy()) else {
            self.message = "Cannot build rename target".into();
            cx.notify();
            return;
        };
        self.plan_and_run(
            OperationKind::Rename,
            vec![entry.location.clone()],
            Some(destination),
            cx,
        );
    }

    fn open_selection(&mut self, cx: &mut Context<Self>) {
        let entries = self.selected_entries();
        let Some(entry) = entries.first() else {
            self.message = "Select items to open first".into();
            cx.notify();
            return;
        };
        if entry.is_directory {
            self.dispatch(
                AppAction::Navigate {
                    location: entry.location.clone(),
                },
                cx,
            );
            return;
        }
        self.message = match shell_open_location(&entry.location) {
            Ok(()) => "Opened with the system default".into(),
            Err(error) => format!("Open failed: {error:#}"),
        };
        cx.notify();
    }

    fn link_selection(&mut self, hard: bool, cx: &mut Context<Self>) {
        let entries = self.selected_entries();
        if entries.len() != 1 {
            self.message = "Select exactly one item to link".into();
            cx.notify();
            return;
        }
        let entry = &entries[0];
        let Ok(dir) = self.state.active_tab().location.file_path() else {
            self.message = "Current directory is not a local path".into();
            cx.notify();
            return;
        };
        let Some(name) = location_file_name(&entry.location) else {
            self.message = "Cannot read file name".into();
            cx.notify();
            return;
        };
        let prefix = if hard { "Hardlink - " } else { "Symlink - " };
        let target = unique_child_path(&dir, &format!("{prefix}{name}"));
        let Ok(destination) = Location::file(target.to_string_lossy()) else {
            self.message = "Cannot build link target".into();
            cx.notify();
            return;
        };
        let kind = if hard {
            OperationKind::HardLink
        } else {
            OperationKind::Symlink
        };
        self.plan_and_run(kind, vec![entry.location.clone()], Some(destination), cx);
    }

    #[allow(dead_code)]
    fn clear_queued_ops(&mut self, cx: &mut Context<Self>) {
        self.last_failed_plan = None;
        self.conflict_prompt = None;
        self.message = "Cleared retry plan/conflict notice (a running Shell operation cannot be cancelled mid-flight)".into();
        cx.notify();
    }

    fn open_recycle_bin(&mut self, cx: &mut Context<Self>) {
        self.message = match shell_open_recycle_bin() {
            Ok(()) => "Opened the Recycle Bin (restore via Explorer)".into(),
            Err(error) => format!("Cannot open the Recycle Bin: {error:#}"),
        };
        cx.notify();
    }

    fn retry_last_operation(&mut self, cx: &mut Context<Self>) {
        let Some(plan) = self.last_failed_plan.clone() else {
            self.message = "No failed tasks to retry".into();
            cx.notify();
            return;
        };
        let retry = self.dispatch_router.retry(&plan);
        if retry.kind == OperationKind::PermanentDelete {
            match self.dispatch_router.confirm(retry) {
                Ok(plan) => self.run_windows_plan(plan, cx),
                Err(error) => {
                    self.message = format!("Retry confirmation failed: {error:?}");
                    cx.notify();
                }
            }
        } else {
            self.run_windows_plan(retry, cx);
        }
    }

    fn ingest_external_drop(&mut self, paths: &[std::path::PathBuf], cx: &mut Context<Self>) {
        if paths.is_empty() {
            self.external_drop_summary = "Received an empty Explorer drop".into();
            cx.notify();
            return;
        }
        let Ok(dir) = self.state.active_tab().location.file_path() else {
            self.external_drop_summary =
                "Current directory is not a local path; cannot accept drop-in copy".into();
            cx.notify();
            return;
        };
        let Ok(destination) = Location::file(dir.to_string_lossy()) else {
            self.external_drop_summary = "Cannot resolve current directory".into();
            cx.notify();
            return;
        };
        let mut sources = Vec::new();
        for path in paths {
            match Location::file(path.to_string_lossy()) {
                Ok(location) => sources.push(location),
                Err(error) => {
                    self.external_drop_summary = format!("Invalid dropped path: {error}");
                    cx.notify();
                    return;
                }
            }
        }
        self.external_drop_summary = format!(
            "Received {} Explorer drop items; building copy plan",
            sources.len()
        );
        self.plan_and_run(OperationKind::Copy, sources, Some(destination), cx);
    }

    fn icon_tool(id: impl Into<ElementId>, icon: IconName, tip: impl Into<SharedString>) -> Button {
        Button::new(id).ghost().icon(icon).tooltip(tip)
    }

    fn format_size_label(entry: &Entry) -> String {
        if entry.is_directory {
            return "—".into();
        }
        let Some(n) = entry.size_bytes else {
            return "?".into();
        };
        const KB: f64 = 1024.0;
        const MB: f64 = KB * 1024.0;
        const GB: f64 = MB * 1024.0;
        let n = n as f64;
        if n >= GB {
            format!("{:.1} GB", n / GB)
        } else if n >= MB {
            format!("{:.1} MB", n / MB)
        } else if n >= KB {
            format!("{:.1} KB", n / KB)
        } else {
            format!("{n:.0} B")
        }
    }

    fn entry_row(
        &mut self,
        index: usize,
        entry: &Entry,
        visible_keys: &[String],
        view_mode: yazi_gui_application::ViewMode,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let selected = self.active_selection().is_selected(&entry.stable_key);
        let label = if entry.is_directory {
            format!("📁 {}", entry.display_name)
        } else {
            format!("📄 {}", entry.display_name)
        };
        let metadata = if entry.is_directory { "Folder" } else { "File" };
        let click_entry = entry.clone();
        let click_keys = visible_keys.to_vec();
        let thumbnail_path = entry.location.file_path().ok();
        let show_thumbnail = matches!(view_mode, yazi_gui_application::ViewMode::Grid)
            && Self::is_thumbnail_candidate(entry)
            && thumbnail_path.is_some();
        let thumbnail_cache = self.thumbnail_cache.clone();
        div()
            .id(("entry", index))
            .px_2()
            .py_1()
            .cursor_pointer()
            .when(selected, |row| row.bg(rgb(0x1d4ed8)))
            .when(
                matches!(view_mode, yazi_gui_application::ViewMode::Grid),
                |row| {
                    row.w(px(176.))
                        .h(px(104.))
                        .p_2()
                        .border_1()
                        .border_color(cx.theme().border)
                },
            )
            .when(
                matches!(view_mode, yazi_gui_application::ViewMode::Details),
                |row| row.flex().gap_2().items_center(),
            )
            .when(show_thumbnail, |row| {
                row.child(
                    img(thumbnail_path.expect("thumbnail path was checked"))
                        .image_cache(&thumbnail_cache)
                        .id(("thumbnail", index))
                        .w(px(72.))
                        .h(px(72.))
                        .with_loading(|| {
                            div()
                                .w(px(72.))
                                .h(px(72.))
                                .child("Loading…")
                                .into_any_element()
                        })
                        .with_fallback(|| {
                            div()
                                .w(px(72.))
                                .h(px(72.))
                                .child("Image unavailable")
                                .into_any_element()
                        }),
                )
            })
            .child(div().flex_1().child(label))
            .when(
                matches!(view_mode, yazi_gui_application::ViewMode::Details),
                |row| {
                    row.child(
                        div()
                            .w(px(72.))
                            .text_sm()
                            .child(Self::format_size_label(entry)),
                    )
                    .child(div().w(px(64.)).text_sm().child(metadata))
                },
            )
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    this.focus_handle.focus(window, cx);
                    this.select_entry(
                        &click_entry,
                        &click_keys,
                        event.modifiers,
                        event.click_count,
                        cx,
                    );
                    cx.stop_propagation();
                }),
            )
    }

    fn begin_rubber_band(&mut self, event: &MouseDownEvent, cx: &mut Context<Self>) {
        self.rubber_band = Some(RubberBand {
            start: event.position,
            additive: event.modifiers.control,
        });
        self.message = "Band-selecting…".into();
        cx.notify();
    }

    fn update_rubber_band(
        &mut self,
        point: Point<Pixels>,
        visible_keys: &[String],
        view_mode: yazi_gui_application::ViewMode,
        cx: &mut Context<Self>,
    ) {
        let Some(band) = self.rubber_band else {
            return;
        };
        let hit_keys = rubber_band_hit_keys(
            visible_keys,
            view_mode,
            band.start,
            point,
            self.virtual_scroll.bounds(),
            self.virtual_scroll.offset(),
        );
        self.active_selection()
            .select_hit_keys(&hit_keys, band.additive);
        self.message = format!("Band-selecting {} items", hit_keys.len());
        cx.notify();
    }

    fn end_rubber_band(&mut self, cx: &mut Context<Self>) {
        if self.rubber_band.take().is_some() {
            self.message = "Band selection finished".into();
            cx.notify();
        }
    }

    fn confirm_chooser(&mut self, cx: &mut Context<Self>) {
        if !self.chooser.enabled() {
            return;
        }
        let paths: Vec<std::path::PathBuf> = self
            .selected_entries()
            .into_iter()
            .filter_map(|entry| entry.location.file_path().ok())
            .collect();
        if paths.is_empty() && self.chooser.file.is_some() {
            self.message = "Chooser: select at least one local item first".into();
            cx.notify();
            return;
        }
        let cwd = self.state.active_tab().location.file_path().ok();
        match self.chooser.write_selection(&paths, cwd.as_deref()) {
            Ok(()) => {
                self.message = format!("Chooser: wrote {} path(s), quitting", paths.len());
                cx.notify();
                cx.quit();
            }
            Err(error) => {
                self.message = error;
                cx.notify();
            }
        }
    }

    fn cancel_chooser(&mut self, cx: &mut Context<Self>) {
        if !self.chooser.enabled() {
            return;
        }
        self.message = "Chooser: cancelled".into();
        cx.notify();
        cx.quit();
    }

    fn refresh_parent_pane(&mut self) {
        if !self.state.layout.parent_pane_visible {
            self.parent_location = None;
            return;
        }
        let Some(parent) = parent_location(&self.state.active_tab().location) else {
            self.parent_location = None;
            return;
        };
        match self
            .parent_watch
            .navigate(&mut self.bridge, &self.watcher_factory, parent.clone())
        {
            Ok(_) => self.parent_location = Some(parent),
            Err(error) => {
                self.parent_location = None;
                self.message = format!("parent pane: {error:?}");
            }
        }
    }

    fn reload_yazi_config(&mut self) {
        self.yazi_config = load_yazi_config();
        let warn = if self.yazi_config.warnings.is_empty() {
            String::new()
        } else {
            format!(" · {}", self.yazi_config.warnings.join("; "))
        };
        self.message = format!(
            "Config: show_hidden={} · sort={}{}{}",
            self.yazi_config.show_hidden,
            self.yazi_config.sort_by,
            if self.yazi_config.sort_reverse {
                " desc"
            } else {
                ""
            },
            warn
        );
    }

    fn save_user_config(&mut self, cx: &mut Context<Self>) {
        match write_user_mgr_overrides(&self.yazi_config) {
            Ok(path) => {
                self.message = format!("Wrote back {}", path.display());
                self.dds_bus
                    .publish("config/written", path.display().to_string());
            }
            Err(error) => self.message = format!("Write-back failed: {error}"),
        }
        cx.notify();
    }

    fn resolve_conflict_keep_both(&mut self, cx: &mut Context<Self>) {
        let Some(prompt) = self.conflict_prompt.take() else {
            return;
        };
        // Keep both: default Shell RenameNew / collision rename path.
        self.plan_and_run(prompt.kind, prompt.sources, Some(prompt.destination), cx);
    }

    fn resolve_conflict_cancel(&mut self, cx: &mut Context<Self>) {
        self.conflict_prompt = None;
        self.message = "Paste cancelled (conflict)".into();
        cx.notify();
    }

    fn resolve_conflict_replace(&mut self, cx: &mut Context<Self>) {
        let Some(prompt) = self.conflict_prompt.take() else {
            return;
        };
        let dest_path = match prompt.destination.file_path() {
            Ok(p) => p,
            Err(_) => {
                self.message = "Cannot resolve destination directory".into();
                cx.notify();
                return;
            }
        };
        for name in &prompt.colliding {
            let child = dest_path.join(name);
            let result = if child.is_dir() {
                std::fs::remove_dir_all(&child)
            } else {
                std::fs::remove_file(&child)
            };
            if let Err(error) = result {
                self.message = format!("Delete-before-replace failed {name}: {error}");
                // put prompt back? continue best-effort
            }
        }
        self.plan_and_run(prompt.kind, prompt.sources, Some(prompt.destination), cx);
    }

    fn open_config_panel(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.palette_open = false;
        self.keymap_open = false;
        self.config_open = true;
        self.reload_yazi_config();
        let _ = self.lua_host.eval_string("-- yazi gpui host probe");
        self.dds_bus.subscribe("config/written", "config-panel");
        self.message = format!(
            "{} · {} · {}",
            self.message,
            self.lua_host.status_line(),
            self.dds_bus.status_line()
        );
        self.focus_handle.focus(window, cx);
        cx.notify();
    }

    fn toggle_show_hidden(&mut self, cx: &mut Context<Self>) {
        self.yazi_config.show_hidden = !self.yazi_config.show_hidden;
        self.message = format!(
            "show_hidden = {} (this session only; yazi.toml write-back deferred)",
            self.yazi_config.show_hidden
        );
        cx.notify();
    }

    fn toggle_sort_reverse(&mut self, cx: &mut Context<Self>) {
        self.yazi_config.sort_reverse = !self.yazi_config.sort_reverse;
        self.message = format!(
            "sort_reverse = {} (this session only)",
            self.yazi_config.sort_reverse
        );
        cx.notify();
    }

    fn toggle_sort_dir_first(&mut self, cx: &mut Context<Self>) {
        self.yazi_config.sort_dir_first = !self.yazi_config.sort_dir_first;
        self.message = format!(
            "sort_dir_first = {} (this session only)",
            self.yazi_config.sort_dir_first
        );
        cx.notify();
    }

    fn reload_keymap_bindings(&mut self) {
        self.keymap_entries = load_mgr_keymap();
        self.keymap_bindings = build_single_key_map(&self.keymap_entries);
        let user = user_keymap_path()
            .map(|p| format!(" · user {}", p.display()))
            .unwrap_or_default();
        self.message = format!(
            "Keymap: {} entries · {} single keys wired{}",
            self.keymap_entries.len(),
            self.keymap_bindings.len(),
            user
        );
    }

    fn input_captures_keys(&self, window: &Window, cx: &App) -> bool {
        let focused =
            |input: &Entity<InputState>| input.read(cx).focus_handle(cx).is_focused(window);
        focused(&self.address_input)
            || focused(&self.filter_input)
            || focused(&self.rename_input)
            || focused(&self.search_input)
            || focused(&self.palette_input)
    }

    fn should_handle_yazi_keys(&self, window: &Window, cx: &App) -> bool {
        if self.palette_open || self.input_captures_keys(window, cx) {
            return false;
        }
        self.focus_handle.is_focused(window)
    }

    fn visible_entry_keys(&self) -> Vec<String> {
        self.active_snapshot()
            .map(|snapshot| {
                viewport_entries(
                    snapshot,
                    &self.state.active_tab().filter,
                    self.yazi_config.show_hidden,
                    self.yazi_config.sort_dir_first,
                    self.yazi_config.sort_reverse,
                )
                .into_iter()
                .map(|entry| entry.stable_key.clone())
                .collect()
            })
            .unwrap_or_default()
    }

    fn move_selection(&mut self, delta: isize, cx: &mut Context<Self>) {
        let keys = self.visible_entry_keys();
        if keys.is_empty() {
            return;
        }
        let selected = self.active_selection().selected().clone();
        let current = selected
            .iter()
            .next()
            .and_then(|key| keys.iter().position(|k| k == key))
            .unwrap_or(0);
        let next = if delta < 0 {
            current.saturating_sub((-delta) as usize)
        } else {
            (current + delta as usize).min(keys.len() - 1)
        };
        let key = keys[next].clone();
        self.active_selection().select_only(&key, &keys);
        self.refresh_preview(cx);
        cx.notify();
    }

    fn select_edge(&mut self, top: bool, cx: &mut Context<Self>) {
        let keys = self.visible_entry_keys();
        let Some(key) = (if top { keys.first() } else { keys.last() }).cloned() else {
            return;
        };
        self.active_selection().select_only(&key, &keys);
        self.refresh_preview(cx);
        cx.notify();
    }

    fn run_wired_command(
        &mut self,
        command: WiredCommand,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match command {
            WiredCommand::Escape => {
                if self.keymap_open {
                    self.close_overlays(window, cx);
                } else {
                    self.clear_selection(cx);
                }
            }
            WiredCommand::QuitHint => {
                self.message =
                    "In the GUI, close the window to quit (q does not force-kill)".into();
                cx.notify();
            }
            WiredCommand::CloseTab => {
                let tab = self.state.active_id();
                self.dispatch(AppAction::CloseTab { tab }, cx);
            }
            WiredCommand::Leave => self.dispatch(AppAction::Up, cx),
            WiredCommand::EnterOrOpen | WiredCommand::Open => self.open_selection(cx),
            WiredCommand::Yank => self.copy_selection(cx),
            WiredCommand::YankCut => self.cut_selection(cx),
            WiredCommand::Paste => self.paste_clipboard(cx),
            WiredCommand::Remove => self.delete_selection(cx),
            WiredCommand::RemovePermanent => self.permanent_delete_selection(cx),
            WiredCommand::Rename => self.rename_selection(cx),
            WiredCommand::Refresh => {
                self.refresh_active();
                cx.notify();
            }
            WiredCommand::Back => self.dispatch(AppAction::Back, cx),
            WiredCommand::Forward => self.dispatch(AppAction::Forward, cx),
            WiredCommand::ArrowPrev => self.move_selection(-1, cx),
            WiredCommand::ArrowNext => self.move_selection(1, cx),
            WiredCommand::ArrowTop => self.select_edge(true, cx),
            WiredCommand::ArrowBot => self.select_edge(false, cx),
            WiredCommand::NewTab => {
                let location = self.state.active_tab().location.clone();
                self.dispatch(AppAction::NewTab { location }, cx);
            }
        }
    }

    fn close_overlays(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.palette_open = false;
        self.keymap_open = false;
        self.config_open = false;
        self.focus_handle.focus(window, cx);
        cx.notify();
    }

    fn open_command_palette(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.keymap_open = false;
        self.config_open = false;
        self.palette_open = true;
        self.palette_index = 0;
        self.palette_input.update(cx, |input, cx| {
            input.set_value("", window, cx);
            input.focus(window, cx);
        });
        self.message = "Command palette: type to filter, Enter runs, Esc closes".into();
        cx.notify();
    }

    fn open_keymap_browser(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.palette_open = false;
        self.config_open = false;
        self.keymap_open = true;
        self.keymap_filter.clear();
        self.reload_keymap_bindings();
        self.focus_handle.focus(window, cx);
        cx.notify();
    }

    fn filtered_palette<'a>(&'a self, cx: &App) -> Vec<&'a PaletteItem> {
        let query = self.palette_input.read(cx).value().to_string();
        filter_palette_items(&self.palette_items, &query)
    }

    fn move_palette_selection(&mut self, delta: isize, cx: &mut Context<Self>) {
        let len = self.filtered_palette(cx).len();
        if len == 0 {
            self.palette_index = 0;
            cx.notify();
            return;
        }
        let cur = self.palette_index.min(len - 1) as isize;
        let next = (cur + delta).rem_euclid(len as isize) as usize;
        self.palette_index = next;
        cx.notify();
    }

    fn run_palette_action(
        &mut self,
        action: PaletteAction,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match action {
            PaletteAction::NewTab => {
                let location = self.state.active_tab().location.clone();
                self.dispatch(AppAction::NewTab { location }, cx);
            }
            PaletteAction::CloseTab => {
                let tab = self.state.active_id();
                self.dispatch(AppAction::CloseTab { tab }, cx);
            }
            PaletteAction::Back => self.dispatch(AppAction::Back, cx),
            PaletteAction::Forward => self.dispatch(AppAction::Forward, cx),
            PaletteAction::Up => self.dispatch(AppAction::Up, cx),
            PaletteAction::FocusAddress => self.focus_address(window, cx),
            PaletteAction::Refresh => {
                self.refresh_active();
                cx.notify();
            }
            PaletteAction::ToggleSidebar => self.dispatch(AppAction::ToggleSidebar, cx),
            PaletteAction::TogglePreview => self.dispatch(AppAction::TogglePreview, cx),
            PaletteAction::ToggleTaskDock => self.dispatch(AppAction::ToggleTaskDock, cx),
            PaletteAction::DetailsView => self.dispatch(
                AppAction::SetViewMode(yazi_gui_application::ViewMode::Details),
                cx,
            ),
            PaletteAction::ListView => self.dispatch(
                AppAction::SetViewMode(yazi_gui_application::ViewMode::List),
                cx,
            ),
            PaletteAction::GridView => self.dispatch(
                AppAction::SetViewMode(yazi_gui_application::ViewMode::Grid),
                cx,
            ),
            PaletteAction::SelectAll => {
                let visible_keys = self
                    .active_snapshot()
                    .map(|snapshot| {
                        snapshot
                            .filtered_entries(&self.state.active_tab().filter)
                            .into_iter()
                            .map(|entry| entry.stable_key.clone())
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                self.select_all_visible(&visible_keys, cx);
            }
            PaletteAction::ClearSelection => self.clear_selection(cx),
            PaletteAction::CopySelection => self.copy_selection(cx),
            PaletteAction::CutSelection => self.cut_selection(cx),
            PaletteAction::PasteClipboard => self.paste_clipboard(cx),
            PaletteAction::DeleteSelection => self.delete_selection(cx),
            PaletteAction::PermanentDeleteSelection => self.permanent_delete_selection(cx),
            PaletteAction::RenameSelection => self.rename_selection(cx),
            PaletteAction::OpenSelection => self.open_selection(cx),
            PaletteAction::HardLinkSelection => self.link_selection(true, cx),
            PaletteAction::SymlinkSelection => self.link_selection(false, cx),
            PaletteAction::OpenRecycleBin => self.open_recycle_bin(cx),
            PaletteAction::RetryLastOperation => self.retry_last_operation(cx),
            PaletteAction::ToggleTheme => {
                let next = if cx.theme().mode.is_dark() {
                    ThemeMode::Light
                } else {
                    ThemeMode::Dark
                };
                Theme::change(next, Some(window), cx);
                cx.refresh_windows();
            }
            PaletteAction::OpenKeymapBrowser => {
                self.open_keymap_browser(window, cx);
                return;
            }
            PaletteAction::OpenConfigPanel => {
                self.open_config_panel(window, cx);
                return;
            }
            PaletteAction::ToggleShowHidden => {
                self.toggle_show_hidden(cx);
            }
            PaletteAction::ConfirmChooser => {
                self.confirm_chooser(cx);
                return;
            }
            PaletteAction::CancelChooser => {
                self.cancel_chooser(cx);
                return;
            }
        }
        self.close_overlays(window, cx);
    }

    fn confirm_palette(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let items: Vec<PaletteAction> = self
            .filtered_palette(cx)
            .into_iter()
            .map(|item| item.action)
            .collect();
        if items.is_empty() {
            self.message = "Command palette: no matches".into();
            cx.notify();
            return;
        }
        let index = self.palette_index.min(items.len() - 1);
        let action = items[index];
        self.run_palette_action(action, window, cx);
    }

    fn focus_address(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.address_input
            .update(cx, |input, cx| input.focus(window, cx));
    }

    /// The input component propagates its primary Enter action. Handle that
    /// action at the shell boundary (rather than relying on a cross-entity
    /// event subscription) so a focused address field always follows the
    /// same path as the visible "Go to" button.
    fn submit_focused_address(&mut self, window: &Window, cx: &mut Context<Self>) {
        if self
            .address_input
            .read(cx)
            .focus_handle(cx)
            .is_focused(window)
        {
            let value = self.address_input.read(cx).value().to_string();
            self.navigate_address(value, cx);
        }
    }

    /// Submit the address bar through one path so keyboard and pointer input
    /// cannot drift apart. This deliberately accepts both ordinary Windows
    /// paths (for example `D:\\`) and provider URIs.
    fn navigate_address(&mut self, value: String, cx: &mut Context<Self>) {
        let value = value.trim();
        if value.is_empty() {
            self.message = "Enter an address".into();
            cx.notify();
            return;
        }

        let location = if value.contains("://") {
            Location::parse(value)
        } else {
            Location::file(value)
        };
        match location {
            Ok(location) => {
                self.message = format!("Navigating to: {}", location.as_str());
                self.dispatch(AppAction::Navigate { location }, cx);
                // Local listing is reduced synchronously by the bridge today.
                // Do not leave a completed navigation looking like a stalled
                // request; errors are set by `refresh_active` and remain
                // visible instead.
                if self
                    .active_snapshot()
                    .is_some_and(|snapshot| !snapshot.loading() && snapshot.error().is_none())
                {
                    self.message = format!("Opened: {}", self.state.active_tab().location.as_str());
                    cx.notify();
                }
            }
            Err(error) => {
                self.message = format!("Invalid address: {error}");
                cx.notify();
            }
        }
    }

    fn render_files_pane(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let entries = self
            .active_snapshot()
            .map(|snapshot| {
                viewport_entries(
                    snapshot,
                    &self.state.active_tab().filter,
                    self.yazi_config.show_hidden,
                    self.yazi_config.sort_dir_first,
                    self.yazi_config.sort_reverse,
                )
            })
            .unwrap_or_default();
        let directory_entry_count = self
            .active_snapshot()
            .map(FolderSnapshot::entry_count)
            .unwrap_or_default();
        let visible_keys = entries
            .iter()
            .map(|entry| entry.stable_key.clone())
            .collect::<Vec<_>>();
        let directory_keys = self
            .active_snapshot()
            .map(FolderSnapshot::entries)
            .unwrap_or_default()
            .into_iter()
            .map(|entry| entry.stable_key.clone())
            .collect::<Vec<_>>();
        let active_location = self.state.active_tab().location.as_str().to_owned();
        if self.thumbnail_location != active_location {
            self.thumbnail_cache
                .update(cx, |cache, cx| cache.clear(window, cx));
            self.thumbnail_location.clone_from(&active_location);
        }
        self.active_selection()
            .reconcile_directory_keys(&directory_keys);
        let _selected_keys = self.active_selection().selected().clone();
        let view_mode = self.state.active_tab().view_mode;
        let (virtual_item_count, virtual_item_height) =
            virtual_list_metrics(entries.len(), view_mode);
        // Match the phase-A 100k POC: real width + fixed row height, not a 1px stub.
        if self.virtual_sizes.len() != virtual_item_count {
            self.virtual_sizes = Rc::new(vec![
                size(px(800.), px(virtual_item_height));
                virtual_item_count
            ]);
        }
        // Height comes from the flex chain (root v_flex → middle flex_1/min_h_0 →
        // viewport flex_1/min_h_0 → frame flex_1/min_h_0). A fixed window-300px
        // height overflowed after Phase E/F toolbars and clipped scroll.
        let entries = Rc::new(entries);
        let rubber_keys = Rc::new(visible_keys.clone());
        let render_keys = rubber_keys.clone();
        let virtual_entries = entries.clone();
        let list =
            if matches!(view_mode, yazi_gui_application::ViewMode::Grid) {
                gpui_kit::base::v_virtual_list(
                    cx.entity(),
                    "file-viewport-grid",
                    self.virtual_sizes.clone(),
                    move |this, range, _, cx| {
                        range
                            .map(|row_index| {
                                let start = row_index * 4;
                                let end = (start + 4).min(virtual_entries.len());
                                div().h(px(112.)).flex().gap_2().children((start..end).map(
                                    |index| {
                                        this.entry_row(
                                            index,
                                            &virtual_entries[index],
                                            render_keys.as_ref(),
                                            view_mode,
                                            cx,
                                        )
                                    },
                                ))
                            })
                            .collect::<Vec<_>>()
                    },
                )
                .track_scroll(&self.virtual_scroll)
            } else {
                gpui_kit::base::v_virtual_list(
                    cx.entity(),
                    "file-viewport-rows",
                    self.virtual_sizes.clone(),
                    move |this, range, _, cx| {
                        range
                            .map(|index| {
                                this.entry_row(
                                    index,
                                    &virtual_entries[index],
                                    render_keys.as_ref(),
                                    view_mode,
                                    cx,
                                )
                            })
                            .collect::<Vec<_>>()
                    },
                )
                .track_scroll(&self.virtual_scroll)
            };
        let details_header =
            matches!(view_mode, yazi_gui_application::ViewMode::Details).then(|| {
                div()
                    .flex()
                    .gap_2()
                    .px_2()
                    .py_1()
                    .border_b_1()
                    .border_color(cx.theme().border)
                    .child(
                        div()
                            .flex_1()
                            .child(format!("Name ({directory_entry_count} items received)")),
                    )
                    .child(div().w(px(72.)).child("Size"))
                    .child(div().w(px(64.)).child("Type"))
            });
        let up_row = Button::new("parent-up-row")
            .ghost()
            .icon(IconName::ArrowUp)
            .label("…")
            .on_click(cx.listener(|this, _, _, cx| {
                this.dispatch(AppAction::Up, cx);
            }));
        div()
            .id("file-viewport")
            .flex_1()
            .min_h_0()
            .min_w_0()
            .overflow_hidden()
            .border_1()
            .border_color(cx.theme().border)
            .flex()
            .flex_col()
            .child(up_row)
            .children(details_header)
            .child(
                // Same contract as yazi-gui-poc: definite height wrapper, then
                // v_flex().size_full() + virtual list + scrollbar.
                div()
                    .id("file-viewport-frame")
                    .w_full()
                    .flex_1()
                    .min_h_0()
                    .relative()
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|this, event: &MouseDownEvent, window, cx| {
                            this.focus_handle.focus(window, cx);
                            this.begin_rubber_band(event, cx)
                        }),
                    )
                    .on_mouse_move(cx.listener({
                        let rubber_keys = rubber_keys.clone();
                        move |this, event: &MouseMoveEvent, _, cx| {
                            this.update_rubber_band(
                                event.position,
                                rubber_keys.as_ref(),
                                view_mode,
                                cx,
                            )
                        }
                    }))
                    .on_mouse_up(
                        MouseButton::Left,
                        cx.listener(|this, _, _, cx| this.end_rubber_band(cx)),
                    )
                    .child(
                        v_flex()
                            .size_full()
                            .child(list)
                            .scrollbar(&self.virtual_scroll, ScrollbarAxis::Vertical),
                    ),
            )
            .into_any_element()
    }

    #[allow(dead_code)]
    fn render_sidebar_pane(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let mode = self.sidebar_mode;
        let fav_btn = Button::new("side-fav")
            .label("Favorites")
            .selected(matches!(mode, SidebarMode::Favorites))
            .on_click(cx.listener(|this, _, _, cx| {
                this.sidebar_mode = SidebarMode::Favorites;
                cx.notify();
            }));
        let parent_btn = Button::new("side-parent")
            .label("Parent")
            .selected(matches!(mode, SidebarMode::Parent))
            .on_click(cx.listener(|this, _, _, cx| {
                this.sidebar_mode = SidebarMode::Parent;
                this.state.layout.parent_pane_visible = true;
                this.refresh_parent_pane();
                cx.notify();
            }));
        let body: AnyElement = match mode {
            SidebarMode::Favorites => {
                let items = self.favorites.clone();
                div()
                    .id("fav-list")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scrollbar()
                    .children(items.into_iter().enumerate().map(|(index, (label, path))| {
                        Button::new(("fav", index as u64))
                            .label(label)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.navigate_address(path.clone(), cx);
                            }))
                    }))
                    .into_any_element()
            }
            SidebarMode::Parent => {
                let parent_loc = self.parent_location.clone();
                let current = self.state.active_tab().location.as_str().to_string();
                let mut entries = self
                    .parent_watch
                    .snapshot()
                    .map(|snap| snap.entries().to_vec())
                    .unwrap_or_default();
                const PARENT_LIST_CAP: usize = 400;
                if entries.len() > PARENT_LIST_CAP {
                    entries.truncate(PARENT_LIST_CAP);
                }
                let title = parent_loc
                    .as_ref()
                    .map(|l| format!("Parent · {}", l.as_str()))
                    .unwrap_or_else(|| "Parent · (none)".into());
                div()
                    .id("side-parent-list")
                    .flex_1()
                    .min_h_0()
                    .gap_1()
                    .child(div().text_sm().child(title))
                    .child(div().flex_1().min_h_0().overflow_y_scrollbar().children(
                        entries.into_iter().enumerate().map(|(index, entry)| {
                            let loc = entry.location.clone();
                            let highlight = {
                                let norm = |s: &str| {
                                    s.replace('/', "\\")
                                        .trim_end_matches('\\')
                                        .to_ascii_lowercase()
                                };
                                let cur = norm(&current);
                                let loc_s = norm(loc.as_str());
                                cur == loc_s
                                    || std::path::Path::new(&current)
                                        .file_name()
                                        .and_then(|n| n.to_str())
                                        .is_some_and(|name| {
                                            name.eq_ignore_ascii_case(&entry.display_name)
                                        })
                            };
                            let label = if entry.is_directory {
                                format!("[D] {}", entry.display_name)
                            } else {
                                entry.display_name.clone()
                            };
                            Button::new(("parent-entry", index as u64))
                                .label(label)
                                .selected(highlight)
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.dispatch(
                                        AppAction::Navigate {
                                            location: loc.clone(),
                                        },
                                        cx,
                                    );
                                }))
                        }),
                    ))
                    .into_any_element()
            }
        };
        let hits = self.search_hits.clone();
        div()
            .id("sidebar-pane")
            .size_full()
            .min_h_0()
            .flex()
            .flex_col()
            .p_1()
            .gap_1()
            .child(div().flex().gap_1().child(fav_btn).child(parent_btn))
            .child(body)
            .when(!hits.is_empty(), |el| {
                el.child(div().text_sm().child("Search results")).children(
                    hits.into_iter().enumerate().take(30).map(|(index, hit)| {
                        let label = if hit.is_directory {
                            format!("[dir] {}", hit.path.display())
                        } else {
                            format!("{}", hit.path.display())
                        };
                        Button::new(("search-hit", index as u64))
                            .label(label)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.open_search_hit(hit.clone(), cx);
                            }))
                    }),
                )
            })
            .into_any_element()
    }

    fn render_preview_pane(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> AnyElement {
        let thumbnail_cache = self.thumbnail_cache.clone();
        let preview_body = match &self.preview {
            PreviewState::Idle => div().child("Preview"),
            PreviewState::Hint(text) => div().text_sm().child(text.clone()),
            PreviewState::Loading { label } => div().text_sm().child(format!("Loading {label}…")),
            PreviewState::Text {
                label,
                body,
                truncated,
            } => {
                let mut text = format!("Text · {label}\n\n{body}");
                if *truncated {
                    text.push_str("\n\n…truncated to 64 KiB.");
                }
                div().text_sm().child(text)
            }
            PreviewState::Summary {
                kind,
                label,
                summary,
            } => div()
                .text_sm()
                .child(format!("{kind} · {label}\n\n{summary}")),
            PreviewState::Image { label, path } => div()
                .gap_2()
                .child(div().text_sm().child(format!("Image · {label}")))
                .child(
                    img(path.clone())
                        .image_cache(&thumbnail_cache)
                        .id("preview-image")
                        .w(px((self.state.layout.preview_width as f32 - 24.0).max(64.0)))
                        .h(px(240.))
                        .with_loading(|| {
                            div()
                                .w(px(120.))
                                .h(px(120.))
                                .child("Loading…")
                                .into_any_element()
                        })
                        .with_fallback(|| {
                            div()
                                .w(px(120.))
                                .h(px(120.))
                                .child("Image unavailable")
                                .into_any_element()
                        }),
                ),
            PreviewState::Unsupported { label, detail } => {
                div().text_sm().child(format!("{label}\n{detail}"))
            }
            PreviewState::Error { label, message } => {
                div().text_sm().child(format!("{label}\n{message}"))
            }
        };
        div()
            .id("preview-pane")
            .size_full()
            .min_h_0()
            .flex()
            .flex_col()
            .p_2()
            .gap_1()
            .child(div().child("Preview"))
            .child(
                div()
                    .id("preview-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scrollbar()
                    .child(preview_body),
            )
            .into_any_element()
    }

    pub(crate) fn render_favorites_pane(
        &mut self,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        self.sidebar_mode = SidebarMode::Favorites;
        let items = self.favorites.clone();
        div()
            .id("fav-list")
            .size_full()
            .flex()
            .flex_col()
            .min_h_0()
            .p_1()
            .child(
                div()
                    .id("fav-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scrollbar()
                    .children(items.into_iter().enumerate().map(|(index, (label, path))| {
                        Button::new(("fav", index as u64))
                            .label(label)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.navigate_address(path.clone(), cx);
                            }))
                    })),
            )
            .into_any_element()
    }

    pub(crate) fn render_parent_pane(
        &mut self,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        self.sidebar_mode = SidebarMode::Parent;
        self.state.layout.parent_pane_visible = true;
        self.refresh_parent_pane();
        let parent_loc = self.parent_location.clone();
        let current = self.state.active_tab().location.as_str().to_string();
        let mut entries = self
            .parent_watch
            .snapshot()
            .map(|snap| snap.entries().to_vec())
            .unwrap_or_default();
        const PARENT_LIST_CAP: usize = 400;
        if entries.len() > PARENT_LIST_CAP {
            entries.truncate(PARENT_LIST_CAP);
        }
        let title = parent_loc
            .as_ref()
            .map(|l| format!("Parent · {}", l.as_str()))
            .unwrap_or_else(|| "Parent · (none)".into());
        div()
            .id("side-parent-list")
            .size_full()
            .flex()
            .flex_col()
            .min_h_0()
            .p_1()
            .gap_1()
            .child(div().text_sm().child(title))
            .child(div().flex_1().min_h_0().overflow_y_scrollbar().children(
                entries.into_iter().enumerate().map(|(index, entry)| {
                    let loc = entry.location.clone();
                    let highlight = {
                        let norm = |s: &str| {
                            s.replace('/', "\\")
                                .trim_end_matches('\\')
                                .to_ascii_lowercase()
                        };
                        let cur = norm(&current);
                        let loc_s = norm(loc.as_str());
                        cur == loc_s
                            || std::path::Path::new(&current)
                                .file_name()
                                .and_then(|n| n.to_str())
                                .is_some_and(|name| name.eq_ignore_ascii_case(&entry.display_name))
                    };
                    let label = if entry.is_directory {
                        format!("[D] {}", entry.display_name)
                    } else {
                        entry.display_name.clone()
                    };
                    Button::new(("parent-entry", index as u64))
                        .label(label)
                        .selected(highlight)
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.dispatch(
                                AppAction::Navigate {
                                    location: loc.clone(),
                                },
                                cx,
                            );
                        }))
                }),
            ))
            .into_any_element()
    }

    pub(crate) fn render_center_shell(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let tab_items: Vec<Tab> = self
            .state
            .tabs()
            .map(|tab| {
                let id = tab.id;
                let active = id == self.state.active_id();
                let pinned = self.pinned_tabs.contains(&id);
                let short = std::path::Path::new(tab.location.as_str())
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(tab.location.as_str())
                    .to_string();
                let label = if pinned {
                    format!("📌 {short}")
                } else {
                    short
                };
                Tab::new()
                    .label(label)
                    .selected(active)
                    .suffix(
                        h_flex()
                            .gap_1()
                            .child(
                                Button::new(("tab-pin", tab.id.0))
                                    .ghost()
                                    .xsmall()
                                    .icon(if pinned {
                                        IconName::StarFill
                                    } else {
                                        IconName::Star
                                    })
                                    .tooltip(if pinned { "Unpin" } else { "Pin" })
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        if this.pinned_tabs.contains(&id) {
                                            this.pinned_tabs.remove(&id);
                                        } else {
                                            this.pinned_tabs.insert(id);
                                        }
                                        cx.notify();
                                    })),
                            )
                            .child(
                                Button::new(("tab-close", tab.id.0))
                                    .ghost()
                                    .xsmall()
                                    .icon(IconName::Close)
                                    .tooltip("Close")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        if this.pinned_tabs.contains(&id) {
                                            this.message =
                                                "Pinned tabs must be unpinned first".into();
                                            cx.notify();
                                            return;
                                        }
                                        this.pinned_tabs.remove(&id);
                                        this.dispatch(AppAction::CloseTab { tab: id }, cx);
                                    })),
                            ),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.dispatch(AppAction::SelectTab { tab: id }, cx);
                    }))
            })
            .collect();
        let tabs_bar = TabBar::new("workspace-tabs")
            .segmented()
            .w_full()
            .children(tab_items)
            .suffix(
                Button::new("tab-add")
                    .ghost()
                    .icon(IconName::Plus)
                    .tooltip("New tab")
                    .on_click(cx.listener(|this, _, _, cx| {
                        let location = this.state.active_tab().location.clone();
                        this.dispatch(AppAction::NewTab { location }, cx);
                    })),
            );
        let border = cx.theme().border;
        let drive_label = {
            let v = self.address_input.read(cx).value();
            let s = v.to_string();
            let drive = s.chars().take(2).collect::<String>();
            if drive.ends_with(':') {
                SharedString::from(drive)
            } else {
                SharedString::from("C:")
            }
        };
        let path_left = h_flex()
            .id("path-bar-left")
            .h(px(30.))
            .w_full()
            .items_center()
            .gap_0()
            .px_0()
            .border_b_1()
            .border_color(border)
            .child(
                div()
                    .pl_2()
                    .pr_2()
                    .h_full()
                    .flex()
                    .items_center()
                    .justify_start()
                    .child(
                        Button::new("drive-left")
                            .ghost()
                            .small()
                            .selected(true)
                            .label(drive_label.clone()),
                    ),
            )
            .child(div().h_full().w(px(1.)).bg(border).flex_shrink_0())
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .px_2()
                    .h_full()
                    .flex()
                    .items_center()
                    .child(Input::new(&self.address_input).id("address-input").flex_1()),
            );
        let path_right = h_flex()
            .id("path-bar-right")
            .h(px(30.))
            .w_full()
            .items_center()
            .gap_0()
            .px_0()
            .border_b_1()
            .border_color(border)
            .child(
                div()
                    .pl_2()
                    .pr_2()
                    .h_full()
                    .flex()
                    .items_center()
                    .justify_start()
                    .child(
                        Button::new("drive-right")
                            .ghost()
                            .small()
                            .selected(true)
                            .label(drive_label),
                    ),
            )
            .child(div().h_full().w(px(1.)).bg(border).flex_shrink_0())
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .px_2()
                    .h_full()
                    .flex()
                    .items_center()
                    .text_sm()
                    .truncate()
                    .child(self.address_input.read(cx).value().to_string()),
            );
        let files_left = self.render_files_pane(window, cx);
        let mid_left = div()
            .id("mid-left")
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .border_r_1()
            .border_color(border)
            .child(path_left)
            .child(div().flex_1().min_h_0().min_w_0().child(files_left));
        let mid_right = div()
            .id("mid-right")
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .h_full()
            .child(path_right)
            .child(div().flex_1().min_h_0());
        div()
            .id("center-shell")
            .flex()
            .flex_col()
            .size_full()
            .min_h_0()
            .min_w_0()
            .child(tabs_bar)
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .w_full()
                    .child(mid_left)
                    .child(mid_right),
            )
            .into_any_element()
    }

    fn sync_workspace_docks(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        dock_panels::sync_docks_to_layout(
            &self.dock_area,
            self.state.layout.sidebar_visible,
            self.state.layout.preview_visible,
            self.state.layout.task_dock_visible,
            window,
            cx,
        );
    }

    #[allow(dead_code)]
    pub(crate) fn render_tasks_pane(
        &mut self,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> AnyElement {
        let lines = if self.task_log.is_empty() {
            vec!["Task Dock: no operations yet".to_owned()]
        } else {
            self.task_log.iter().cloned().collect::<Vec<_>>()
        };
        div()
            .id("tasks-pane")
            .size_full()
            .min_h_0()
            .flex()
            .flex_col()
            .p_2()
            .gap_1()
            .child(div().text_sm().child("Tasks"))
            .child(
                div()
                    .id("tasks-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scrollbar()
                    .children(lines.into_iter().map(|line| div().text_sm().child(line))),
            )
            .into_any_element()
    }
}

impl Render for DesktopShell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.sync_workspace_docks(window, cx);
        let selected_keys = self.active_selection().selected().clone();
        let view_mode = self.state.active_tab().view_mode;
        let _location = self.state.active_tab().location.as_str().to_owned();
        let loading = self.active_snapshot().is_some_and(FolderSnapshot::loading);
        let error = self
            .active_snapshot()
            .and_then(FolderSnapshot::error)
            .unwrap_or("")
            .to_owned();
        let status = if loading {
            "Loading…".to_owned()
        } else if !error.is_empty() {
            error
        } else {
            let selection_count = selected_keys.len();
            let selection = if selection_count > 0 {
                format!("{selection_count} items selected")
            } else {
                String::new()
            };
            if !self.message.is_empty() && self.message != "Ready" {
                if selection.is_empty() {
                    self.message.clone()
                } else {
                    format!("{selection} · {}", self.message)
                }
            } else if !selection.is_empty() {
                selection
            } else {
                self.message.clone()
            }
        };
        v_flex()
            .size_full()
            .track_focus(&self.focus_handle)
            .on_key_down(cx.listener(|this, event: &KeyDownEvent, window, cx| {
                if !this.should_handle_yazi_keys(window, cx) {
                    return;
                }
                let keystroke = &event.keystroke;
                let Some(command) = lookup_binding(
                    &this.keymap_bindings,
                    keystroke.key.as_str(),
                    keystroke.modifiers.shift,
                    keystroke.modifiers.control,
                    keystroke.modifiers.alt,
                    keystroke.modifiers.platform,
                ) else {
                    return;
                };
                this.run_wired_command(command, window, cx);
                cx.stop_propagation();
            }))
            .on_drop(cx.listener(|this, paths: &ExternalPaths, _, cx| {
                this.ingest_external_drop(paths.paths(), cx);
            }))
            .on_action(cx.listener(|_, _: &NewWindow, _, cx| {
                open_desktop_window(cx);
            }))
            .on_action(cx.listener(|this, _: &NewTab, _, cx| {
                let location = this.state.active_tab().location.clone();
                this.dispatch(AppAction::NewTab { location }, cx);
            }))
            .on_action(cx.listener(|this, _: &CloseTab, _, cx| {
                this.dispatch(
                    AppAction::CloseTab {
                        tab: this.state.active_id(),
                    },
                    cx,
                );
            }))
            .on_action(cx.listener(|this, _: &Back, _, cx| this.dispatch(AppAction::Back, cx)))
            .on_action(
                cx.listener(|this, _: &Forward, _, cx| this.dispatch(AppAction::Forward, cx)),
            )
            .on_action(cx.listener(|this, _: &Up, _, cx| this.dispatch(AppAction::Up, cx)))
            .on_action(cx.listener(|this, _: &Refresh, _, cx| {
                this.refresh_active();
                cx.notify();
            }))
            .on_action(
                cx.listener(|this, _: &FocusAddress, window, cx| this.focus_address(window, cx)),
            )
            .on_action(cx.listener(|this, _: &Enter, window, cx| {
                this.submit_focused_address(window, cx);
            }))
            .on_action(cx.listener(|this, _: &ToggleSidebar, _, cx| {
                this.dispatch(AppAction::ToggleSidebar, cx)
            }))
            .on_action(cx.listener(|this, _: &ToggleParentPane, _, cx| {
                this.dispatch(AppAction::ToggleParentPane, cx);
                this.refresh_parent_pane();
            }))
            .on_action(cx.listener(|this, _: &TogglePreview, _, cx| {
                this.dispatch(AppAction::TogglePreview, cx)
            }))
            .on_action(cx.listener(|this, _: &ToggleTasks, _, cx| {
                this.dispatch(AppAction::ToggleTaskDock, cx)
            }))
            .on_action(cx.listener(|_, _: &ToggleTheme, window, cx| {
                let next = if cx.theme().mode.is_dark() {
                    ThemeMode::Light
                } else {
                    ThemeMode::Dark
                };
                Theme::change(next, Some(window), cx);
                cx.refresh_windows();
            }))
            .on_action(cx.listener(|this, _: &DetailsView, _, cx| {
                this.dispatch(
                    AppAction::SetViewMode(yazi_gui_application::ViewMode::Details),
                    cx,
                )
            }))
            .on_action(cx.listener(|this, _: &ListView, _, cx| {
                this.dispatch(
                    AppAction::SetViewMode(yazi_gui_application::ViewMode::List),
                    cx,
                )
            }))
            .on_action(cx.listener(|this, _: &GridView, _, cx| {
                this.dispatch(
                    AppAction::SetViewMode(yazi_gui_application::ViewMode::Grid),
                    cx,
                )
            }))
            .on_action(cx.listener(|this, _: &SelectAll, _, cx| {
                let visible_keys = this
                    .active_snapshot()
                    .map(|snapshot| {
                        snapshot
                            .filtered_entries(&this.state.active_tab().filter)
                            .into_iter()
                            .map(|entry| entry.stable_key.clone())
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                this.select_all_visible(&visible_keys, cx);
            }))
            .on_action(cx.listener(|this, _: &ClearSelection, window, cx| {
                if this.palette_open || this.keymap_open || this.config_open {
                    this.close_overlays(window, cx);
                    return;
                }
                this.clear_selection(cx);
            }))
            .on_action(cx.listener(|this, _: &CopySelection, _, cx| this.copy_selection(cx)))
            .on_action(cx.listener(|this, _: &CutSelection, _, cx| this.cut_selection(cx)))
            .on_action(cx.listener(|this, _: &PasteClipboard, _, cx| this.paste_clipboard(cx)))
            .on_action(cx.listener(|this, _: &DeleteSelection, _, cx| this.delete_selection(cx)))
            .on_action(cx.listener(|this, _: &PermanentDeleteSelection, _, cx| {
                this.permanent_delete_selection(cx)
            }))
            .on_action(cx.listener(|this, _: &RenameSelection, _, cx| this.rename_selection(cx)))
            .on_action(cx.listener(|this, _: &OpenSelection, window, cx| {
                // Global Enter is bound to OpenSelection. Inputs also use Enter,
                // but the keymap action wins and would otherwise swallow commit.
                // Route by focus: palette confirms; address navigates; search runs;
                // filter/rename ignore; shell focus opens the selection.
                if this.palette_open {
                    this.confirm_palette(window, cx);
                    return;
                }
                if this
                    .address_input
                    .read(cx)
                    .focus_handle(cx)
                    .is_focused(window)
                {
                    let value = this.address_input.read(cx).value().to_string();
                    this.navigate_address(value, cx);
                    return;
                }
                if this
                    .search_input
                    .read(cx)
                    .focus_handle(cx)
                    .is_focused(window)
                {
                    this.run_recursive_search(cx);
                    return;
                }
                if this
                    .filter_input
                    .read(cx)
                    .focus_handle(cx)
                    .is_focused(window)
                    || this
                        .rename_input
                        .read(cx)
                        .focus_handle(cx)
                        .is_focused(window)
                    || this
                        .palette_input
                        .read(cx)
                        .focus_handle(cx)
                        .is_focused(window)
                {
                    return;
                }
                this.open_selection(cx);
            }))
            .on_action(cx.listener(|this, _: &ToggleCommandPalette, window, cx| {
                if this.palette_open {
                    this.close_overlays(window, cx);
                } else {
                    this.open_command_palette(window, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &ToggleKeymapBrowser, window, cx| {
                if this.keymap_open {
                    this.close_overlays(window, cx);
                } else {
                    this.open_keymap_browser(window, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &ToggleConfigPanel, window, cx| {
                if this.config_open {
                    this.close_overlays(window, cx);
                } else {
                    this.open_config_panel(window, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &ConfirmChooser, _, cx| {
                this.confirm_chooser(cx)
            }))
            .on_action(cx.listener(|this, _: &CancelChooser, _, cx| {
                this.cancel_chooser(cx)
            }))
            .on_action(cx.listener(|this, _: &PaletteMoveUp, _, cx| {
                if this.palette_open {
                    this.move_palette_selection(-1, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &PaletteMoveDown, _, cx| {
                if this.palette_open {
                    this.move_palette_selection(1, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &CloseOverlay, window, cx| {
                if this.palette_open || this.keymap_open || this.config_open {
                    this.close_overlays(window, cx);
                }
            }))
            .on_action(cx.listener(|this, _: &HardLinkSelection, _, cx| {
                this.link_selection(true, cx)
            }))
            .on_action(cx.listener(|this, _: &SymlinkSelection, _, cx| {
                this.link_selection(false, cx)
            }))
            .on_action(cx.listener(|this, _: &OpenRecycleBin, _, cx| this.open_recycle_bin(cx)))
            .on_action(cx.listener(|this, _: &RetryLastOperation, _, cx| {
                this.retry_last_operation(cx)
            }))
            .size_full()
            .flex_col()
            .p_3()
            .gap_2()
            .child(div().text_size(px(18.)).child("YaziGPUI — Desktop Shell"))
            .when(self.chooser.enabled(), |element| {
                element.child(
                    div()
                        .id("chooser-banner")
                        .border_1()
                        .border_color(rgb(0xfbbf24))
                        .bg(rgb(0x422006))
                        .p_2()
                        .gap_1()
                        .child(div().child("Chooser: select items, then Confirm to write paths and quit"))
                        .child(
                            div()
                                .flex()
                                .gap_1()
                                .child(
                                    Button::new("chooser-confirm")
                                        .label("Confirm selection")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.confirm_chooser(cx)
                                        })),
                                )
                                .child(
                                    Button::new("chooser-cancel")
                                        .label("Cancel")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.cancel_chooser(cx)
                                        })),
                                ),
                        ),
                )
            })
            .child(
                TitleBar::new().child(
                    h_flex()
                        .id("chrome-titlebar")
                        .items_center()
                        .justify_between()
                        .gap_2()
                        .px_2()
                        .w_full()
                        .child(div().text_sm().child("YaziGPUI"))
                        .child(
                            Self::icon_tool("open-settings-p1", IconName::Settings, "Settings").on_click(
                                cx.listener(|this, _, _, cx| {
                                    this.config_open = true;
                                    cx.notify();
                                }),
                            ),
                        ),
                ),
            )
            .child(
                h_flex()
                    .id("toolbar-nav")
                    .items_center()
                    .gap_1()
                    .px_1()
                    .flex_wrap()
                    .child(
                        Self::icon_tool("back", IconName::ArrowLeft, "Back")
                            .disabled(!self.state.active_tab().can_go_back())
                            .on_click(cx.listener(|this, _, _, cx| this.dispatch(AppAction::Back, cx))),
                    )
                    .child(
                        Self::icon_tool("forward", IconName::ArrowRight, "Forward")
                            .disabled(!self.state.active_tab().can_go_forward())
                            .on_click(cx.listener(|this, _, _, cx| this.dispatch(AppAction::Forward, cx))),
                    )
                    .child(
                        Self::icon_tool("up", IconName::ArrowUp, "Up")
                            .on_click(cx.listener(|this, _, _, cx| this.dispatch(AppAction::Up, cx))),
                    )
                    .child(
                        Self::icon_tool("refresh", IconName::RotateCw, "Refresh").on_click(
                            cx.listener(|this, _, _, cx| {
                                this.refresh_active();
                                cx.notify();
                            }),
                        ),
                    )
                    .child(Separator::vertical())
                    .child(Self::icon_tool("op-copy", IconName::Copy, "Copy").on_click(cx.listener(|this, _, _, cx| this.copy_selection(cx))))
                    .child(Self::icon_tool("op-cut", IconName::Replace, "Cut").on_click(cx.listener(|this, _, _, cx| this.cut_selection(cx))))
                    .child(Self::icon_tool("op-paste", IconName::Inbox, "Paste").on_click(cx.listener(|this, _, _, cx| this.paste_clipboard(cx))))
                    .child(Self::icon_tool("op-delete", IconName::Delete, "Delete").on_click(cx.listener(|this, _, _, cx| this.delete_selection(cx))))
                    .child(Self::icon_tool("op-open", IconName::ExternalLink, "Open").on_click(cx.listener(|this, _, _, cx| this.open_selection(cx))))
                    .child(
                        Self::icon_tool("op-rename", IconName::FileText, "Rename").on_click(cx.listener(|this, _, window, cx| {
                            let name = this.selected_entries().into_iter().next().map(|e| e.display_name).unwrap_or_default();
                            this.rename_input.update(cx, |input, cx| input.set_value(&name, window, cx));
                            this.message = "Name filled in; click the check to apply".into();
                            cx.notify();
                        })),
                    )
                    .child(Self::icon_tool("op-rename-apply", IconName::Check, "Apply rename").on_click(cx.listener(|this, _, _, cx| this.rename_selection(cx))))
                    .child(Separator::vertical())
                    .child(
                        Self::icon_tool("details-view", IconName::Menu, "Details")
                            .selected(matches!(view_mode, yazi_gui_application::ViewMode::Details))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.dispatch(AppAction::SetViewMode(yazi_gui_application::ViewMode::Details), cx)
                            })),
                    )
                    .child(
                        Self::icon_tool("list-view", IconName::EllipsisVertical, "List")
                            .selected(matches!(view_mode, yazi_gui_application::ViewMode::List))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.dispatch(AppAction::SetViewMode(yazi_gui_application::ViewMode::List), cx)
                            })),
                    )
                    .child(
                        Self::icon_tool("grid-view", IconName::GalleryVerticalEnd, "Grid")
                            .selected(matches!(view_mode, yazi_gui_application::ViewMode::Grid))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.dispatch(AppAction::SetViewMode(yazi_gui_application::ViewMode::Grid), cx)
                            })),
                    )
                    .child(
                        Self::icon_tool("toggle-theme", IconName::Sun, "Theme").on_click(cx.listener(|_, _, window, cx| {
                            let next = if cx.theme().mode.is_dark() { ThemeMode::Light } else { ThemeMode::Dark };
                            Theme::change(next, Some(window), cx);
                            cx.refresh_windows();
                        })),
                    )
                    .child(Input::new(&self.rename_input).id("rename-input").w(px(140.)))
                    .child(div().flex_1())
                    .child(
                        Button::new("toggle-recursive")
                            .ghost()
                            .icon(IconName::FolderOpen)
                            .selected(self.search_recursive)
                            .tooltip(if self.search_recursive {
                                "Recursive search: on"
                            } else {
                                "Recursive search: off"
                            })
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.search_recursive = !this.search_recursive;
                                cx.notify();
                            })),
                    )
                    .child(
                        div()
                            .w(px(260.))
                            .child(
                                Input::new(&self.search_input)
                                    .id("folder-search")
                                    .prefix(
                                        Icon::new(IconName::Search)
                                            .text_color(cx.theme().muted_foreground),
                                    )
                                    .cleanable(true),
                            ),
                    )
                    .child(
                        Self::icon_tool("run-search", IconName::Search, "Search").on_click(
                            cx.listener(|this, _, _, cx| {
                                if this.search_recursive {
                                    this.run_recursive_search(cx);
                                } else {
                                    let needle = this.search_input.read(cx).value().to_string();
                                    this.dispatch(AppAction::SetFilter(needle), cx);
                                    cx.notify();
                                }
                            }),
                        ),
                    ),
            )

            .when(self.palette_open, |element| {
                let query = self.palette_input.read(cx).value().to_string();
                let filtered = filter_palette_items(&self.palette_items, &query);
                let selected = if filtered.is_empty() {
                    0
                } else {
                    self.palette_index.min(filtered.len() - 1)
                };
                let rows = filtered
                    .into_iter()
                    .enumerate()
                    .take(12)
                    .map(|(index, item)| {
                        let action = item.action;
                        let label = format!("{}    {}", item.label, item.shortcut);
                        Button::new(("palette-item", index as u64))
                            .label(label)
                            .selected(index == selected)
                            .on_click(cx.listener(move |this, _, window, cx| {
                                this.run_palette_action(action, window, cx);
                            }))
                    })
                    .collect::<Vec<_>>();
                element.child(
                    div()
                        .id("command-palette")
                        .border_1()
                        .border_color(rgb(0x38bdf8))
                        .bg(rgb(0x0f172a))
                        .p_2()
                        .gap_1()
                        .child(div().child("Command palette (Ctrl+Shift+K)"))
                        .child(Input::new(&self.palette_input).id("command-palette-input"))
                        .child(
                            div()
                                .flex()
                                .gap_1()
                                .child(
                                    Button::new("palette-up")
                                        .label("Previous")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.move_palette_selection(-1, cx)
                                        })),
                                )
                                .child(
                                    Button::new("palette-down")
                                        .label("Next")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.move_palette_selection(1, cx)
                                        })),
                                )
                                .child(
                                    Button::new("palette-run")
                                        .label("Run")
                                        .on_click(cx.listener(|this, _, window, cx| {
                                            this.confirm_palette(window, cx)
                                        })),
                                ),
                        )
                        .children(rows)
                        .child(
                            Button::new("palette-close")
                                .label("Close")
                                .on_click(cx.listener(|this, _, window, cx| {
                                    this.close_overlays(window, cx)
                                })),
                        ),
                )
            })
            .when(self.keymap_open, |element| {
                let wired = self.keymap_entries.iter().filter(|e| e.wired).count();
                let total = self.keymap_entries.len();
                let rows = self
                    .keymap_entries
                    .iter()
                    .take(40)
                    .enumerate()
                    .map(|(index, entry)| {
                        let mark = if entry.wired { "wired" } else { "unwired" };
                        div()
                            .id(("keymap-row", index as u64))
                            .text_sm()
                            .child(format!(
                                "[{}] {}  →  {}  ({})  {}",
                                entry.source.label(),
                                entry.on,
                                entry.run,
                                mark,
                                entry.desc
                            ))
                    })
                    .collect::<Vec<_>>();
                element.child(
                    div()
                        .id("keymap-browser")
                        .h(px(220.))
                        .border_1()
                        .border_color(rgb(0xa78bfa))
                        .bg(rgb(0x0f172a))
                        .p_2()
                        .gap_1()
                        .child(div().child(format!(
                            "Yazi keymap (Ctrl+Shift+M) · showing first 40 of {total} · wired marks {wired}"
                        )))
                        .child(
                            div()
                                .id("keymap-scroll")
                                .flex_1()
                                .min_h_0()
                                .overflow_y_scrollbar()
                                .children(rows),
                        )
                        .child(
                            div()
                                .flex()
                                .gap_1()
                                .child(
                                    Button::new("keymap-reload")
                                        .label("Reload")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.reload_keymap_bindings();
                                            cx.notify();
                                        })),
                                )
                                .child(
                                    Button::new("keymap-close")
                                        .label("Close")
                                        .on_click(cx.listener(|this, _, window, cx| {
                                            this.close_overlays(window, cx)
                                        })),
                                ),
                        ),
                )
            })
            .when(self.conflict_prompt.is_some(), |element| {
                        let names = self
                            .conflict_prompt
                            .as_ref()
                            .map(|p| p.colliding.join(", "))
                            .unwrap_or_default();
                        element.child(
                            div()
                                .id("conflict-prompt")
                                .absolute()
                                .inset_0()
                                .flex()
                                .items_center()
                                .justify_center()
                                .bg(gpui::rgba(0x00000080))
                                .child(
                                    div()
                                        .w(px(420.))
                                        .p_4()
                                        .gap_2()
                                        .border_1()
                                        .border_color(cx.theme().border)
                                        .bg(cx.theme().background)
                                        .child(div().text_sm().child(format!("Paste conflict: {names}")))
                                        .child(
                                            div()
                                                .flex()
                                                .gap_2()
                                                .child(
                                                    Button::new("conflict-replace")
                                                        .label("Replace")
                                                        .on_click(cx.listener(|this, _, _, cx| {
                                                            this.resolve_conflict_replace(cx)
                                                        })),
                                                )
                                                .child(
                                                    Button::new("conflict-keep")
                                                        .label("Keep both")
                                                        .on_click(cx.listener(|this, _, _, cx| {
                                                            this.resolve_conflict_keep_both(cx)
                                                        })),
                                                )
                                                .child(
                                                    Button::new("conflict-cancel")
                                                        .label("Cancel")
                                                        .on_click(cx.listener(|this, _, _, cx| {
                                                            this.resolve_conflict_cancel(cx)
                                                        })),
                                                ),
                                        ),
                                ),
                        )
                    })
.when(self.config_open, |element| {
                let body = format_summary(&self.yazi_config);
                element.child(
                    div()
                        .id("config-panel")
                        .border_1()
                        .border_color(rgb(0x34d399))
                        .bg(rgb(0x0f172a))
                        .p_2()
                        .gap_1()
                        .child(div().child("Yazi config (Ctrl+Shift+,)"))
                        .child(
                            div()
                                .id("config-scroll")
                                .h(px(160.))
                                .overflow_y_scrollbar()
                                .child(div().text_sm().child(body)),
                        )
                        .child(
                            div()
                                .flex()
                                .gap_1()
                                .child(
                                    Button::new("config-toggle-hidden")
                                        .label(if self.yazi_config.show_hidden {
                                            "Hide . items"
                                        } else {
                                            "Show . items"
                                        })
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.toggle_show_hidden(cx)
                                        })),
                                )
                                .child(
                                    Button::new("config-toggle-reverse")
                                        .label(if self.yazi_config.sort_reverse {
                                            "Ascending"
                                        } else {
                                            "Descending"
                                        })
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.toggle_sort_reverse(cx)
                                        })),
                                )
                                .child(
                                    Button::new("config-toggle-dir-first")
                                        .label(if self.yazi_config.sort_dir_first {
                                            "Dirs not first"
                                        } else {
                                            "Dirs first"
                                        })
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.toggle_sort_dir_first(cx)
                                        })),
                                )
                                .child(
                                    Button::new("config-reload")
                                        .label("Reload")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.reload_yazi_config();
                                            cx.notify();
                                        })),
                                )
                                .child(
                                    Button::new("config-save")
                                        .label("Write back yazi.toml")
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.save_user_config(cx)
                                        })),
                                )
                                .child(
                                    Button::new("config-open-gesture")
                                        .label(if self.open_on_single_click {
                                            "Open: single-click open"
                                        } else {
                                            "Open: single-click select / double-click open"
                                        })
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.open_on_single_click = !this.open_on_single_click;
                                            this.message = if this.open_on_single_click {
                                                "Switched: single-click open".into()
                                            } else {
                                                "Switched: single-click select / double-click open".into()
                                            };
                                            cx.notify();
                                        })),
                                )
.child(
                                    Button::new("config-theme")
                                        .label("Toggle dark/light")
                                        .on_click(cx.listener(|_, _, window, cx| {
                                            let next = if cx.theme().mode.is_dark() {
                                                ThemeMode::Light
                                            } else {
                                                ThemeMode::Dark
                                            };
                                            Theme::change(next, Some(window), cx);
                                            cx.refresh_windows();
                                        })),
                                )
                                .child(
                                    Button::new("config-close")
                                        .label("Close")
                                        .on_click(cx.listener(|this, _, window, cx| {
                                            this.close_overlays(window, cx)
                                        })),
                                ),
                        ),
                )
            })

            .child(
                div()
                    .id("workspace-dock")
                    .flex_1()
                    .min_h_0()
                    .min_w_0()
                    .child(self.dock_area.clone()),
            )

            .child(
                StatusBar::new()
                    .left(
                        Button::new("toggle-left-dock")
                            .ghost()
                            .icon(IconName::PanelLeft)
                            .tooltip("Sidebar")
                            .selected(self.state.layout.sidebar_visible)
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.dispatch(AppAction::ToggleSidebar, cx);
                            })),
                    )
                    .left(
                        Button::new("toggle-bottom-dock")
                            .ghost()
                            .icon(IconName::PanelBottom)
                            .tooltip("Tasks")
                            .selected(self.state.layout.task_dock_visible)
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.dispatch(AppAction::ToggleTaskDock, cx);
                            })),
                    )
                    .child(format!("{status} · {}", self.external_drop_summary))
                    .right(
                        Button::new("toggle-right-dock")
                            .ghost()
                            .icon(IconName::PanelRight)
                            .tooltip("Preview")
                            .selected(self.state.layout.preview_visible)
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.dispatch(AppAction::TogglePreview, cx);
                            })),
                    ),
            )
    }
}

fn dirs_desktop() -> String {
    std::env::var("USERPROFILE")
        .map(|h| format!("{h}\\Desktop"))
        .unwrap_or_else(|_| "C:\\".into())
}
fn dirs_documents() -> String {
    std::env::var("USERPROFILE")
        .map(|h| format!("{h}\\Documents"))
        .unwrap_or_else(|_| "C:\\".into())
}
fn dirs_downloads() -> String {
    std::env::var("USERPROFILE")
        .map(|h| format!("{h}\\Downloads"))
        .unwrap_or_else(|_| "C:\\".into())
}

fn build_desktop_shell(window: &mut Window, cx: &mut App) -> Entity<Root> {
    let initial = Location::file(
        std::env::current_dir()
            .expect("current directory")
            .to_string_lossy(),
    )
    .expect("current directory location");
    let filter_input =
        cx.new(|cx| InputState::new(window, cx).placeholder("Filter current folder (live)"));
    let address_input = cx.new(|cx| {
        InputState::new(window, cx)
            .placeholder("Enter an absolute path or provider URI, Enter to navigate")
    });
    let layout_store = LayoutStore::user_default();
    let layout = layout_store.load();
    let rename_input =
        cx.new(|cx| InputState::new(window, cx).placeholder("Enter a new name, then click Rename"));
    let search_input = cx.new(|cx| {
        InputState::new(window, cx)
            .placeholder("Search (filters current folder; recursive searches the subtree)")
    });
    let palette_input = cx.new(|cx| InputState::new(window, cx).placeholder("Filter commands..."));
    let shell_executor = Arc::new(WindowsShellExecutor::start().expect("Windows Shell executor"));
    let capabilities = shell_executor.clone();
    let view = cx.new(|cx| {
        let focus_handle = cx.focus_handle().tab_stop(true);
        let subscription = cx.subscribe(
            &filter_input,
            |this: &mut DesktopShell, input, event, cx| {
                if matches!(event, InputEvent::Change) {
                    this.dispatch(AppAction::SetFilter(input.read(cx).value().to_string()), cx);
                }
            },
        );
        let palette_subscription =
            cx.subscribe(&palette_input, |this: &mut DesktopShell, _, event, cx| {
                if matches!(event, InputEvent::Change) {
                    this.palette_index = 0;
                    cx.notify();
                }
            });
        let weak_shell = cx.weak_entity();
        let workspace_dock = dock_panels::build_workspace_dock(
            weak_shell,
            layout.sidebar_width as f32,
            layout.preview_width as f32,
            layout.sidebar_visible,
            layout.preview_visible,
            layout.task_dock_visible,
            window,
            cx,
        );
        let dock_area = workspace_dock.dock_area;
        let dock_skin = workspace_dock.skin;
        let favorites_panel = workspace_dock.favorites;
        let parent_panel = workspace_dock.parent;
        let files_panel = workspace_dock.files;
        let preview_panel = workspace_dock.preview;
        let mut shell = DesktopShell {
            state: WindowSession::with_layout(initial, layout),
            bridge: Bridge::new(Arc::new(LocalFileEngine), capabilities.clone()),
            watches: BTreeMap::new(),
            parent_watch: WatchedFolderSession::default(),
            parent_location: None,
            selections: BTreeMap::new(),
            watcher_factory: WindowsDirectoryWatchFactory,
            reconciler: WatchReconciler::default(),
            message: "Ready".into(),
            external_drop_summary: "No external drop received".into(),
            filter_input,
            address_input,
            rename_input,
            shell_executor: shell_executor.clone(),
            dispatch_router: DispatchRouter::new(capabilities),
            task_center: TaskCenter::default(),
            task_log: VecDeque::new(),
            clipboard: None,
            awaiting_permanent_delete: false,
            last_failed_plan: None,
            focus_handle: focus_handle.clone(),
            virtual_sizes: Rc::new(Vec::new()),
            virtual_scroll: VirtualListScrollHandle::new(),
            rubber_band: None,
            thumbnail_cache: cx.new(|cx| ThumbnailCache::new(THUMBNAIL_CACHE_CAPACITY, cx)),
            thumbnail_location: String::new(),
            preview: PreviewState::Hint("Select a file to preview".into()),
            preview_key: None,
            preview_debounce: 0,
            preview_generation: 0,
            search_input,
            search_generation: 0,
            search_status: "Search: type a keyword and press Enter".into(),
            search_hits: Vec::new(),
            sidebar_mode: SidebarMode::Favorites,
            favorites: vec![
                ("Desktop".into(), dirs_desktop()),
                ("Documents".into(), dirs_documents()),
                ("Downloads".into(), dirs_downloads()),
            ],
            search_recursive: false,
            open_on_single_click: false,
            pinned_tabs: std::collections::BTreeSet::new(),
            palette_open: false,
            keymap_open: false,
            palette_input,
            palette_items: builtin_palette_items(),
            palette_index: 0,
            keymap_entries: Vec::new(),
            keymap_filter: String::new(),
            keymap_bindings: std::collections::HashMap::new(),
            config_open: false,
            yazi_config: YaziConfigSummary::default(),
            lua_host: LuaHostStub::default(),
            dds_bus: InProcessBus::default(),
            conflict_prompt: None,
            bulk_rename_active: false,
            chooser: ChooserMode::parse_args(std::env::args()),
            _subscriptions: vec![subscription, palette_subscription],
            layout_store,
            _watcher_tick: None,
            dock_area,
            dock_skin,
            favorites_panel,
            parent_panel,
            files_panel,
            preview_panel,
        };
        shell.reload_keymap_bindings();
        shell.reload_yazi_config();
        shell.ensure_active_session();
        shell.refresh_parent_pane();
        if shell.chooser.enabled() {
            shell.message = format!(
                "Chooser mode on (file={:?} cwd={:?})",
                shell.chooser.file, shell.chooser.cwd
            );
        }
        // Prefer the shell over the first autofocused Input so Ctrl+A selects
        // directory entries immediately after launch, not an empty text field.
        window.focus(&shell.focus_handle, cx);
        shell._watcher_tick = Some(cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(250))
                    .await;
                if !cx.update(|cx| {
                    this.update(cx, |shell, cx| {
                        if shell.poll_watchers() {
                            cx.notify();
                        }
                    })
                    .is_ok()
                }) {
                    break;
                }
            }
        }));
        shell
    });
    view.update(cx, |shell, cx| {
        let entity = cx.entity();
        shell
            .favorites_panel
            .update(cx, |panel, cx| panel.observe_shell(&entity, cx));
        shell
            .parent_panel
            .update(cx, |panel, cx| panel.observe_shell(&entity, cx));
        shell
            .files_panel
            .update(cx, |panel, cx| panel.observe_shell(&entity, cx));
        shell
            .preview_panel
            .update(cx, |panel, cx| panel.observe_shell(&entity, cx));
        let _ = &shell.dock_skin;
    });
    cx.new(|cx| Root::new(view, window, cx).bg(cx.theme().background))
}

/// Row count and row height for the FileViewport virtual list.
fn virtual_list_metrics(
    entry_count: usize,
    view_mode: yazi_gui_application::ViewMode,
) -> (usize, f32) {
    if matches!(view_mode, yazi_gui_application::ViewMode::Grid) {
        (entry_count.div_ceil(4), 112.)
    } else {
        (entry_count, 32.)
    }
}

/// Same entry projection `DesktopShell::render` feeds into `.children(rows)`.
/// Keep this helper as the single collection path so render-path tests cannot
/// drift from the live FileViewport.
fn viewport_entries(
    snapshot: &FolderSnapshot,
    filter: &str,
    show_hidden: bool,
    sort_dir_first: bool,
    sort_reverse: bool,
) -> Vec<Entry> {
    let mut entries: Vec<Entry> = snapshot
        .filtered_entries(filter)
        .into_iter()
        .filter(|entry| show_hidden || !entry_is_dotfile(&entry.display_name))
        .cloned()
        .collect();
    entries.sort_by(|left, right| {
        let by_dir = if sort_dir_first {
            right.is_directory.cmp(&left.is_directory)
        } else {
            std::cmp::Ordering::Equal
        };
        let by_name = left
            .display_name
            .to_lowercase()
            .cmp(&right.display_name.to_lowercase())
            .then_with(|| left.stable_key.cmp(&right.stable_key));
        let by_name = if sort_reverse {
            by_name.reverse()
        } else {
            by_name
        };
        by_dir.then(by_name)
    });
    entries
}

/// Maps a rubber-band rectangle onto visible entry keys using the same row
/// geometry the non-virtual FileViewport paints (32px rows, 112px grid rows of 4).
fn rubber_band_hit_keys(
    visible_keys: &[String],
    view_mode: yazi_gui_application::ViewMode,
    start: Point<Pixels>,
    end: Point<Pixels>,
    bounds: Bounds<Pixels>,
    offset: Point<Pixels>,
) -> Vec<String> {
    let row_height = if matches!(view_mode, yazi_gui_application::ViewMode::Grid) {
        px(112.)
    } else {
        px(32.)
    };
    let to_row = |position: Point<Pixels>| {
        ((position.y - bounds.top() - offset.y) / row_height)
            .floor()
            .max(0.) as usize
    };
    let first = to_row(start);
    let last = to_row(end);
    let (first, last) = if first <= last {
        (first, last)
    } else {
        (last, first)
    };
    let hit = if matches!(view_mode, yazi_gui_application::ViewMode::Grid) {
        let start = first.saturating_mul(4);
        let end = ((last + 1).saturating_mul(4)).min(visible_keys.len());
        visible_keys.get(start..end).unwrap_or_default()
    } else {
        let end = (last + 1).min(visible_keys.len());
        visible_keys.get(first..end).unwrap_or_default()
    };
    hit.to_vec()
}

fn open_desktop_window(cx: &mut App) {
    // 800x600, background; TitleBar owns drag / double-click.
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::centered(size(px(800.), px(600.)), cx)),
        focus: false,
        show: true,
        ..TitleBar::window_options()
    };
    cx.spawn(async move |cx| {
        cx.open_window(options, build_desktop_shell)
            .expect("open desktop shell window");
    })
    .detach();
}

fn main() {
    // GPUI render with Phase E toolbar can exceed the default Windows main-thread stack.
    std::thread::Builder::new()
        .name("yazi-gui-main".into())
        .stack_size(16 * 1024 * 1024)
        .spawn(|| {
            gpui_kit::application()
                .with_assets(gpui_kit::assets::Assets)
                .run(|cx| {
                    gpui_kit::init(cx);
                    cx.bind_keys([
                        KeyBinding::new("ctrl-n", NewWindow, None),
                        KeyBinding::new("ctrl-t", NewTab, None),
                        KeyBinding::new("ctrl-w", CloseTab, None),
                        KeyBinding::new("alt-left", Back, None),
                        KeyBinding::new("alt-right", Forward, None),
                        KeyBinding::new("alt-up", Up, None),
                        KeyBinding::new("f5", Refresh, None),
                        KeyBinding::new("ctrl-l", FocusAddress, None),
                        KeyBinding::new("ctrl-shift-s", ToggleSidebar, None),
                        KeyBinding::new("ctrl-shift-0", ToggleParentPane, None),
                        KeyBinding::new("ctrl-shift-p", TogglePreview, None),
                        KeyBinding::new("ctrl-j", ToggleTasks, None),
                        KeyBinding::new("ctrl-shift-t", ToggleTheme, None),
                        KeyBinding::new("ctrl-1", DetailsView, None),
                        KeyBinding::new("ctrl-2", ListView, None),
                        KeyBinding::new("ctrl-3", GridView, None),
                        KeyBinding::new("ctrl-a", SelectAll, None),
                        KeyBinding::new("escape", ClearSelection, None),
                        KeyBinding::new("ctrl-c", CopySelection, None),
                        KeyBinding::new("ctrl-x", CutSelection, None),
                        KeyBinding::new("ctrl-v", PasteClipboard, None),
                        KeyBinding::new("delete", DeleteSelection, None),
                        KeyBinding::new("shift-delete", PermanentDeleteSelection, None),
                        KeyBinding::new("f2", RenameSelection, None),
                        KeyBinding::new("enter", OpenSelection, None),
                        KeyBinding::new("ctrl-shift-h", HardLinkSelection, None),
                        KeyBinding::new("ctrl-shift-l", SymlinkSelection, None),
                        KeyBinding::new("ctrl-shift-r", OpenRecycleBin, None),
                        KeyBinding::new("ctrl-y", RetryLastOperation, None),
                        KeyBinding::new("ctrl-shift-k", ToggleCommandPalette, None),
                        KeyBinding::new("ctrl-shift-m", ToggleKeymapBrowser, None),
                        KeyBinding::new("ctrl-shift-,", ToggleConfigPanel, None),
                        KeyBinding::new("ctrl-enter", ConfirmChooser, None),
                        KeyBinding::new("ctrl-shift-escape", CancelChooser, None),
                    ]);
                    open_desktop_window(cx);
                });
        })
        .expect("spawn main UI thread")
        .join()
        .expect("main UI thread panicked");
}

#[cfg(test)]
mod viewport_render_path_tests {
    use super::viewport_entries;
    use yazi_gui_bridge::FolderSnapshot;
    use yazi_gui_engine::{
        CancellationToken, Entry, ListEvent, ListRequest, Location, LocationRevision, RequestId,
    };

    fn request() -> ListRequest {
        ListRequest {
            id: RequestId(1),
            location: Location::file("C:/fixture").expect("location"),
            revision: LocationRevision(1),
            cancellation: CancellationToken::default(),
        }
    }

    fn entry(key: &str, name: &str) -> Entry {
        Entry {
            stable_key: key.into(),
            location: Location::file(format!("C:/fixture/{name}")).expect("entry location"),
            display_name: name.into(),
            is_directory: false,
            size_bytes: None,
        }
    }

    #[test]
    fn desktop_shell_viewport_projection_keeps_all_four_fixture_entries() {
        let request = request();
        let mut snapshot = FolderSnapshot::new(request.clone());
        assert!(snapshot.apply(ListEvent::Started {
            request: request.clone()
        }));
        assert!(snapshot.apply(ListEvent::Entries {
            request: request.clone(),
            entries: vec![
                entry("d", "delta.txt"),
                entry("a", "alpha.txt"),
                entry("c", "charlie.txt"),
                entry("b", "bravo.txt"),
            ],
        }));
        assert!(snapshot.apply(ListEvent::Finished { request }));

        // This is the exact collection `DesktopShell::render` turns into rows.
        let rows = viewport_entries(&snapshot, "", true, true, false);
        assert_eq!(snapshot.entry_count(), 4);
        assert_eq!(rows.len(), 4, "render path must keep every fixture entry");
        assert_eq!(
            rows.iter()
                .map(|entry| entry.display_name.as_str())
                .collect::<Vec<_>>(),
            ["alpha.txt", "bravo.txt", "charlie.txt", "delta.txt"]
        );
    }

    #[test]
    fn rubber_band_hit_keys_selects_list_rows_by_geometry() {
        use super::rubber_band_hit_keys;
        use gpui_kit::{Bounds, Point, Size, px};
        use yazi_gui_application::ViewMode;

        let keys = ["a", "b", "c", "d"]
            .into_iter()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let bounds = Bounds {
            origin: Point {
                x: px(0.),
                y: px(100.),
            },
            size: Size {
                width: px(200.),
                height: px(200.),
            },
        };
        let offset = Point {
            x: px(0.),
            y: px(0.),
        };
        let hit = rubber_band_hit_keys(
            &keys,
            ViewMode::List,
            Point {
                x: px(10.),
                y: px(100.),
            },
            Point {
                x: px(10.),
                y: px(150.),
            },
            bounds,
            offset,
        );
        assert_eq!(hit, vec!["a".to_owned(), "b".to_owned()]);
    }

    #[test]
    fn virtual_list_metrics_covers_every_entry() {
        use super::virtual_list_metrics;
        use yazi_gui_application::ViewMode;

        assert_eq!(virtual_list_metrics(11, ViewMode::Details), (11, 32.));
        assert_eq!(virtual_list_metrics(5000, ViewMode::Grid), (1250, 112.));
    }
}
