//! Headless NDJSON JSON-RPC backend bridge (`owl-bridge`) for OwlCommander NSH.
//!
//! Reads one JSON request per line from stdin, writes JSON responses and push
//! events (`watch.changed`, `task.update`, `shell.output`) to stdout. All file
//! writes flow exclusively through `BridgeDispatcher` (`DispatchRouter` +
//! `WindowsShellExecutor` STA COM `IFileOperation` or `VfsOperationExecutor`).

mod app_update;
mod archive;
mod dispatcher;
mod fs_provider;
mod preview;
mod protocol;
mod recycle;
mod remote;
mod shell_win;
mod storage;
mod tools;
mod win_icon;

use crate::dispatcher::BridgeDispatcher;
use crate::fs_provider::{WatchManager, normalize_local_path};
use crate::protocol::{
    RemoteBookmarkDto, RpcEvent, RpcRequest, RpcResponse, TaskUpdateDto, YaziMgrConfigDto,
};
use crate::remote::SftpTarget;
use anyhow::{Context as _, Result, bail};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use yazi_gui_platform_windows::WindowsShellExecutor;

struct BridgeState {
    shell: Arc<WindowsShellExecutor>,
    dispatcher: Arc<BridgeDispatcher>,
    watcher: Arc<WatchManager>,
    dir_size_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    stdout: Arc<Mutex<io::Stdout>>,
}

impl BridgeState {
    fn emit_event(&self, event: &str, data: Value) {
        let msg = RpcEvent {
            event: event.to_string(),
            data,
        };
        if let Ok(line) = serde_json::to_string(&msg) {
            let mut out = self.stdout.lock().unwrap();
            let _ = writeln!(out, "{line}");
            let _ = out.flush();
        }
    }

    fn send_response(&self, resp: RpcResponse) {
        if let Ok(line) = serde_json::to_string(&resp) {
            let mut out = self.stdout.lock().unwrap();
            let _ = writeln!(out, "{line}");
            let _ = out.flush();
        }
    }

    fn emit_task(&self, task: TaskUpdateDto) {
        if let Ok(v) = serde_json::to_value(task) {
            self.emit_event("task.update", v);
        }
    }
}

fn str_param(p: &Value, key: &str) -> Result<String> {
    p.get(key)
        .and_then(|v| v.as_str())
        .map(String::from)
        .with_context(|| format!("Missing string parameter '{key}'"))
}

fn str_opt(p: &Value, key: &str) -> Option<String> {
    p.get(key).and_then(|v| v.as_str()).map(String::from)
}

fn str_vec(p: &Value, key: &str) -> Vec<String> {
    p.get(key)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

fn handle_request(state: &Arc<BridgeState>, req: &RpcRequest) -> Result<Value> {
    let p = &req.params;
    match req.method.as_str() {
        "bridge.ping" => Ok(json!({
            "version": env!("CARGO_PKG_VERSION"),
            "pid": std::process::id(),
            "arch": std::env::consts::ARCH,
            "os": std::env::consts::OS,
            "staBroker": "active",
            "systemColorMode": if shell_win::windows_prefers_dark() { "dark" } else { "light" },
            "cwd": std::env::current_dir().ok().map(|d| d.to_string_lossy().into_owned()),
            "home": std::env::var("USERPROFILE").ok(),
            "configDir": storage::config_dir().to_string_lossy(),
            "yaziTomlPath": storage::yazi_toml_path().to_string_lossy(),
            "keymapPath": storage::keymap_toml_path().to_string_lossy(),
        })),
        "system.theme" => Ok(json!({
            "mode": if shell_win::windows_prefers_dark() { "dark" } else { "light" },
        })),

        // --- Navigation & Providers ---
        "fs.drives" => Ok(serde_json::to_value(fs_provider::list_windows_drives())?),
        "fs.places" => Ok(serde_json::to_value(fs_provider::list_system_places())?),
        "fs.dirSize" => {
            let scope = str_opt(p, "scope").unwrap_or_else(|| "folder".to_string());
            let mut raw_paths = str_vec(p, "paths");
            if raw_paths.is_empty()
                && let Some(single) = str_opt(p, "path")
            {
                raw_paths.push(single);
            }
            let max_entries = p
                .get("maxEntries")
                .and_then(|v| v.as_u64())
                .unwrap_or(500_000)
                .clamp(1_000, 1_000_000);
            let cancel = Arc::new(AtomicBool::new(false));
            if let Ok(mut guard) = state.dir_size_cancels.lock()
                && let Some(prev) = guard.insert(scope, Arc::clone(&cancel))
            {
                prev.store(true, Ordering::Relaxed);
            }
            let local_paths: Vec<std::path::PathBuf> = raw_paths
                .into_iter()
                .filter(|s| {
                    let t = s.trim();
                    !t.is_empty()
                        && !t.starts_with("trash://")
                        && !t.starts_with("archive://")
                        && !t.starts_with("sftp://")
                        && !t.starts_with("ssh://")
                        && !t.starts_with("search://")
                })
                .map(|s| normalize_local_path(&s))
                .collect();
            let out = fs_provider::compute_paths_size(&local_paths, &cancel, max_entries);
            Ok(json!({
                "bytes": out.bytes,
                "files": out.files,
                "truncated": out.truncated,
                "cancelled": out.cancelled,
            }))
        }
        "fs.list" => {
            let path = str_param(p, "path")?;
            let res = if path.starts_with("trash://") {
                recycle::list_recycle_bin()?
            } else if path.starts_with("archive://") {
                archive::list_archive_dir(&path)?
            } else if path.starts_with("sftp://") || path.starts_with("ssh://") {
                remote::list_remote_dir(&path, str_opt(p, "keyPath"))?
            } else {
                fs_provider::list_local_dir(&path, state.shell.as_ref())?
            };
            Ok(serde_json::to_value(res)?)
        }
        "fs.subdirs" => {
            let path = str_param(p, "path")?;
            let dirs = fs_provider::list_subdirs(&path)?;
            let items: Vec<Value> = dirs
                .into_iter()
                .map(|(name, full)| json!({ "name": name, "path": full }))
                .collect();
            Ok(json!({ "items": items }))
        }
        "fs.watch" => {
            let pane_id = str_param(p, "paneId")?;
            let path = str_param(p, "path")?;
            let state_ev = Arc::clone(state);
            state.watcher.watch_pane(
                pane_id,
                path,
                Arc::new(move |ev, data| state_ev.emit_event(ev, data)),
            );
            Ok(json!({ "watching": true }))
        }

        // --- Recycle Bin ---
        "trash.restore" => {
            let bin_paths = str_vec(p, "binPaths");
            let count = recycle::restore_items(&bin_paths)?;
            Ok(json!({ "restored": count }))
        }
        "trash.purge" => {
            let bin_paths = str_vec(p, "binPaths");
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !confirmed {
                bail!("Purging items from Recycle Bin requires explicit confirmation");
            }
            let sources: Vec<String> = bin_paths
                .into_iter()
                .map(|bp| format!("trash://{bp}"))
                .collect();
            let task_id = state.dispatcher.dispatch_delete(&sources, true, true)?;
            Ok(json!({ "taskId": task_id, "purged": sources.len() }))
        }
        "trash.empty" => {
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !confirmed {
                bail!("Emptying Recycle Bin requires explicit confirmation");
            }
            recycle::empty_recycle_bin()?;
            Ok(json!({ "emptied": true }))
        }

        // --- Dispatched File Operations ---
        "ops.checkConflicts" => {
            let sources = str_vec(p, "sources");
            let dest_dir = str_param(p, "destDir")?;
            let conflicts = state.dispatcher.check_conflicts(&sources, &dest_dir)?;
            Ok(serde_json::to_value(conflicts)?)
        }
        "ops.copy" | "ops.move" => {
            let is_move = req.method == "ops.move";
            let sources = str_vec(p, "sources");
            let dest_dir = str_param(p, "destDir")?;
            let conflict_policy = str_opt(p, "conflictPolicy").unwrap_or_else(|| "rename".into());
            let task_key = format!("op-{}", req.id);
            state.emit_task(TaskUpdateDto {
                id: task_key.clone(),
                title: format!(
                    "{} {} item(s)",
                    if is_move { "Moving" } else { "Copying" },
                    sources.len()
                ),
                detail: dest_dir.clone(),
                progress: 25,
                speed: "IFileOperation".into(),
                eta: "working".into(),
                status: "running".into(),
            });
            let res = state.dispatcher.dispatch_copy_or_move(
                is_move,
                &sources,
                &dest_dir,
                &conflict_policy,
            );
            match res {
                Ok((task_id, count)) => {
                    state.emit_task(TaskUpdateDto {
                        id: task_key,
                        title: format!(
                            "{} {count} item(s)",
                            if is_move { "Moved" } else { "Copied" }
                        ),
                        detail: dest_dir,
                        progress: 100,
                        speed: "Done".into(),
                        eta: "0s".into(),
                        status: "done".into(),
                    });
                    let (u, r) = state.dispatcher.undo_redo_counts();
                    Ok(
                        json!({ "taskId": task_id, "count": count, "canUndo": u > 0, "canRedo": r > 0 }),
                    )
                }
                Err(e) => {
                    state.emit_task(TaskUpdateDto {
                        id: task_key,
                        title: format!("{} failed", if is_move { "Move" } else { "Copy" }),
                        detail: e.to_string(),
                        progress: 100,
                        speed: "Error".into(),
                        eta: "—".into(),
                        status: "failed".into(),
                    });
                    Err(e)
                }
            }
        }
        "ops.rename" => {
            let source = str_param(p, "source")?;
            let new_name = str_param(p, "newName")?;
            let task_id = state.dispatcher.dispatch_rename(&source, &new_name)?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "taskId": task_id, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.bulkRename" => {
            let pairs = p
                .get("pairs")
                .and_then(|v| v.as_array())
                .context("Missing 'pairs' array")?;
            let mut renamed = 0usize;
            for item in pairs {
                let src = item.get("source").and_then(|v| v.as_str()).unwrap_or("");
                let dst = item.get("newName").and_then(|v| v.as_str()).unwrap_or("");
                if !src.is_empty() && !dst.is_empty() {
                    state.dispatcher.dispatch_rename(src, dst)?;
                    renamed += 1;
                }
            }
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "renamed": renamed, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.delete" => {
            let sources = str_vec(p, "sources");
            let permanent = p
                .get("permanent")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let confirmed = p
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let task_id = state
                .dispatcher
                .dispatch_delete(&sources, permanent, confirmed)?;
            Ok(json!({ "taskId": task_id, "count": sources.len(), "permanent": permanent }))
        }
        "ops.create" => {
            let dir_path = str_param(p, "dirPath")?;
            let names = str_vec(p, "names");
            let is_folder = p.get("isFolder").and_then(|v| v.as_bool()).unwrap_or(false);
            let created = state
                .dispatcher
                .create_items(&dir_path, &names, is_folder)?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "created": created, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.link" => {
            let source = str_param(p, "source")?;
            let dest_dir = str_param(p, "destDir")?;
            let link_name = str_param(p, "linkName")?;
            let kind = str_opt(p, "kind").unwrap_or_else(|| "symlink".into());
            let task_id = state
                .dispatcher
                .dispatch_link(&source, &dest_dir, &link_name, &kind)?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "taskId": task_id, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.undo" => {
            let msg = state.dispatcher.undo()?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "message": msg, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "ops.redo" => {
            let msg = state.dispatcher.redo()?;
            let (u, r) = state.dispatcher.undo_redo_counts();
            Ok(json!({ "message": msg, "canUndo": u > 0, "canRedo": r > 0 }))
        }
        "task.cancel" => {
            let task_id = str_param(p, "taskId")?;
            let cancelled = state.dispatcher.cancel_task(&task_id);
            Ok(json!({ "cancelled": cancelled }))
        }

        // --- Archives ---
        "archive.pack" => {
            let sources: Vec<_> = str_vec(p, "sources")
                .into_iter()
                .map(|s| normalize_local_path(&s))
                .collect();
            let output_path = normalize_local_path(&str_param(p, "outputPath")?);
            let format = str_opt(p, "format").unwrap_or_else(|| "ZIP".into());
            let count = archive::pack_files(&sources, &output_path, &format)?;
            Ok(json!({ "packed": count, "outputPath": output_path.to_string_lossy() }))
        }
        "archive.extract" => {
            let archive_path = normalize_local_path(&str_param(p, "archivePath")?);
            let dest_dir = normalize_local_path(&str_param(p, "destDir")?);
            let count = archive::extract_zip(&archive_path, &dest_dir)?;
            Ok(json!({ "extracted": count, "destDir": dest_dir.to_string_lossy() }))
        }

        // --- Previews & Editor ---
        "preview.read" => {
            let path = str_param(p, "path")?;
            let limit_kb = p.get("limitKb").and_then(|v| v.as_u64()).unwrap_or(256) as usize;
            let include_full = p
                .get("includeFullText")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let res = preview::read_preview(&path, limit_kb, include_full)?;
            Ok(serde_json::to_value(res)?)
        }
        "preview.save" => {
            let path = str_param(p, "path")?;
            let content = str_param(p, "content")?;
            let bytes = preview::save_text_file(&path, &content)?;
            Ok(json!({ "saved": true, "bytes": bytes }))
        }

        // --- Native Shell & OS Clipboard & Icon Branding ---
        "shell.open" => {
            shell_win::shell_open(&str_param(p, "path")?)?;
            Ok(json!({ "opened": true }))
        }
        "shell.reveal" => {
            shell_win::reveal_in_explorer(&str_param(p, "path")?)?;
            Ok(json!({ "revealed": true }))
        }
        "shell.properties" => {
            shell_win::show_properties(&str_param(p, "path")?)?;
            Ok(json!({ "opened": true }))
        }
        "shell.contextMenu" => {
            shell_win::show_shell_context_menu(&str_param(p, "path")?)?;
            Ok(json!({ "opened": true }))
        }
        "update.check" => {
            let info = app_update::check_for_update()?;
            Ok(serde_json::to_value(info)?)
        }
        "update.apply" => {
            let res = app_update::apply_update()?;
            Ok(serde_json::to_value(res)?)
        }
        "shell.openWithList" => {
            let apps = shell_win::list_open_with_apps(&str_param(p, "path")?);
            Ok(serde_json::to_value(apps)?)
        }
        "shell.openWithInvoke" => {
            let path = str_param(p, "path")?;
            let prog_id = str_opt(p, "progId");
            let invoke_name = str_opt(p, "invokeName").unwrap_or_default();
            let make_default = p
                .get("makeDefault")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if p.get("systemDialog")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                shell_win::open_with_system_dialog(&path)?;
            } else {
                shell_win::invoke_open_with(&path, prog_id.as_deref(), &invoke_name, make_default)?;
            }
            Ok(json!({ "invoked": true }))
        }
        "shell.openTerminal" => {
            let dir = str_param(p, "dir")?;
            let kind = str_opt(p, "kind").unwrap_or_else(|| "powershell".into());
            shell_win::open_terminal_at(&dir, &kind)?;
            Ok(json!({ "opened": true }))
        }
        "shell.ejectDrive" => {
            let path = str_param(p, "path")?;
            shell_win::eject_drive(&path)?;
            Ok(json!({ "ejected": true }))
        }
        "clipboard.setFiles" => {
            shell_win::set_clipboard_files(&str_vec(p, "paths"))?;
            Ok(json!({ "ok": true }))
        }
        "clipboard.getFiles" => {
            let paths = shell_win::get_clipboard_files();
            Ok(json!({ "paths": paths }))
        }
        "clipboard.setText" => {
            shell_win::set_clipboard_text(&str_param(p, "text")?)?;
            Ok(json!({ "ok": true }))
        }
        "window.applyIcon" => {
            let ico_path = str_param(p, "icoPath")?;
            let title = str_opt(p, "titleContains").unwrap_or_else(|| "OwlCommander".into());
            let matched = shell_win::apply_window_icon(&ico_path, &title)?;
            Ok(json!({ "matched": matched }))
        }

        // --- SFTP Remote ---
        "remote.test" => {
            let target = SftpTarget {
                user: str_param(p, "user")?,
                host: str_param(p, "host")?,
                port: p.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16,
                path: str_opt(p, "remotePath").unwrap_or_else(|| "/".into()),
                key_path: str_opt(p, "keyPath"),
            };
            let msg = remote::test_connection(&target)?;
            Ok(json!({ "message": msg, "url": remote::format_sftp_url(&target) }))
        }
        "remote.bookmarks.list" => Ok(serde_json::to_value(storage::load_remote_bookmarks())?),
        "remote.bookmarks.save" => {
            let bookmarks: Vec<RemoteBookmarkDto> =
                serde_json::from_value(p.get("bookmarks").cloned().unwrap_or_else(|| json!([])))?;
            storage::save_remote_bookmarks(&bookmarks)?;
            Ok(json!({ "saved": bookmarks.len() }))
        }

        // --- Tools ---
        "checksums.compute" => {
            let paths = str_vec(p, "paths");
            let algo = str_opt(p, "algo").unwrap_or_else(|| "SHA-256".into());
            let write_dir = str_opt(p, "writeManifestDir");
            let task_id = format!("chk-{}", req.id);
            let cancel = state.dispatcher.register_cancel(&task_id);
            let res = tools::compute_checksums(&paths, &algo, write_dir.as_deref(), &cancel);
            state.dispatcher.unregister_cancel(&task_id);
            let (rows, manifest_path) = res?;
            Ok(json!({ "rows": rows, "manifestPath": manifest_path }))
        }
        "checksums.verify" => {
            let manifest = str_param(p, "manifestPath")?;
            let algo = str_opt(p, "algo");
            let task_id = format!("ver-{}", req.id);
            let cancel = state.dispatcher.register_cancel(&task_id);
            let res = tools::verify_checksum_manifest(&manifest, algo.as_deref(), &cancel);
            state.dispatcher.unregister_cancel(&task_id);
            let rows = res?;
            Ok(json!({ "rows": rows }))
        }
        "sync.compare" => {
            let left = str_param(p, "leftDir")?;
            let right = str_param(p, "rightDir")?;
            let rows = tools::compare_directories(&left, &right)?;
            Ok(json!({ "rows": rows }))
        }
        "sync.execute" => {
            let actions = p
                .get("actions")
                .and_then(|v| v.as_array())
                .context("Missing 'actions' array")?;
            let mut synced = 0usize;
            for act in actions {
                let src = act.get("source").and_then(|v| v.as_str()).unwrap_or("");
                let dst_dir = act.get("destDir").and_then(|v| v.as_str()).unwrap_or("");
                if !src.is_empty() && !dst_dir.is_empty() {
                    let _ = std::fs::create_dir_all(normalize_local_path(dst_dir));
                    state.dispatcher.dispatch_copy_or_move(
                        false,
                        &[src.to_string()],
                        dst_dir,
                        "replace",
                    )?;
                    synced += 1;
                }
            }
            Ok(json!({ "synced": synced }))
        }
        "diff.compare" => {
            let left = str_param(p, "leftPath")?;
            let right = str_param(p, "rightPath")?;
            let lines = tools::diff_files(&left, &right)?;
            Ok(json!({ "lines": lines }))
        }
        "split.split" => {
            let source = str_param(p, "sourcePath")?;
            let part_bytes = p
                .get("partSizeBytes")
                .and_then(|v| v.as_u64())
                .unwrap_or(10 * 1024 * 1024);
            let parts = tools::split_file(&source, part_bytes)?;
            Ok(json!({ "parts": parts }))
        }
        "split.combine" => {
            let first = str_param(p, "firstPartPath")?;
            let (output_path, parts_count, crc_ok) = tools::combine_files(&first)?;
            Ok(json!({ "outputPath": output_path, "partsCount": parts_count, "crcOk": crc_ok }))
        }
        "search.run" => {
            let mut roots = str_vec(p, "roots");
            if roots.is_empty()
                && let Some(single) = str_opt(p, "root")
            {
                roots.push(single);
            }
            if roots.is_empty() {
                bail!("Missing 'root' or 'roots' parameter");
            }
            let query = str_opt(p, "query").unwrap_or_default();
            let search_content = p
                .get("searchContent")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let use_regex = p.get("useRegex").and_then(|v| v.as_bool()).unwrap_or(false);
            let case_sensitive = p
                .get("caseSensitive")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let extensions = str_vec(p, "extensions");
            let min_size_bytes = p.get("minSizeBytes").and_then(|v| v.as_u64());
            let max_size_bytes = p.get("maxSizeBytes").and_then(|v| v.as_u64());
            let modified_within_days = p.get("modifiedWithinDays").and_then(|v| v.as_u64());
            let max_hits = p.get("maxHits").and_then(|v| v.as_u64()).unwrap_or(200) as usize;
            let task_id = str_opt(p, "taskId").unwrap_or_else(|| format!("search-{}", req.id));
            let cancel = state.dispatcher.register_cancel(&task_id);
            let opts = tools::SearchOptions {
                roots,
                query,
                search_content,
                use_regex,
                case_sensitive,
                extensions,
                min_size_bytes,
                max_size_bytes,
                modified_within_days,
                max_hits,
            };
            let res = tools::search_files_advanced(&opts, &cancel);
            state.dispatcher.unregister_cancel(&task_id);
            let (hits, truncated) = res?;
            Ok(json!({ "hits": hits, "truncated": truncated, "taskId": task_id }))
        }
        "dupes.find" => {
            let root = str_param(p, "root")?;
            let by_name = p.get("byName").and_then(|v| v.as_bool()).unwrap_or(false);
            let by_size = p.get("bySize").and_then(|v| v.as_bool()).unwrap_or(true);
            let by_content = p.get("byContent").and_then(|v| v.as_bool()).unwrap_or(true);
            let task_id = str_opt(p, "taskId").unwrap_or_else(|| format!("dupes-{}", req.id));
            let cancel = state.dispatcher.register_cancel(&task_id);
            let res = tools::find_duplicates(&root, by_name, by_size, by_content, &cancel);
            state.dispatcher.unregister_cancel(&task_id);
            let hits = res?;
            Ok(json!({ "hits": hits, "taskId": task_id }))
        }
        "shell.exec" => {
            let command = str_param(p, "command")?;
            let cwd = str_param(p, "cwd")?;
            let selected = str_vec(p, "selectedPaths");
            let run_id = str_opt(p, "runId").unwrap_or_else(|| format!("sh-{}", req.id));
            let state_ev = Arc::clone(state);
            let (exit_code, lines) = tools::run_shell_command(
                &command,
                &cwd,
                &selected,
                run_id,
                Arc::new(move |ev, data| state_ev.emit_event(ev, data)),
            )?;
            Ok(json!({ "exitCode": exit_code, "lines": lines }))
        }

        // --- Persistence & Config & Environment Probes ---
        "icon.get" => {
            let path = str_param(p, "path")?;
            let is_dir = p.get("isDir").and_then(|v| v.as_bool()).unwrap_or(false);
            let size = p.get("size").and_then(|v| v.as_u64()).unwrap_or(64) as u32;
            let (uri, accent) = match win_icon::get_icon_with_accent(&path, is_dir, size) {
                Some((u, a)) => (Some(u), a),
                None => (None, None),
            };
            Ok(json!({ "uri": uri, "accent": accent }))
        }
        "icon.batch" => {
            let items = p
                .get("items")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let mut map = serde_json::Map::new();
            let mut accents = serde_json::Map::new();
            for item in items {
                let Some(path) = item.get("path").and_then(|v| v.as_str()) else {
                    continue;
                };
                let is_dir = item.get("isDir").and_then(|v| v.as_bool()).unwrap_or(false);
                let size = item.get("size").and_then(|v| v.as_u64()).unwrap_or(64) as u32;
                let key = item
                    .get("key")
                    .and_then(|v| v.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| path.to_string());
                if let Some((uri, accent)) = win_icon::get_icon_with_accent(path, is_dir, size) {
                    map.insert(key.clone(), Value::String(uri));
                    if let Some(hex) = accent {
                        accents.insert(key, Value::String(hex));
                    }
                }
            }
            Ok(json!({ "icons": Value::Object(map), "accents": Value::Object(accents) }))
        }
        "deps.check" => {
            let items = tools::probe_dependencies();
            Ok(json!({ "items": items }))
        }
        "config.openDir" => {
            let dir = storage::config_dir();
            shell_win::shell_open(&dir.to_string_lossy())?;
            Ok(json!({ "opened": true, "path": dir.to_string_lossy() }))
        }
        "config.openKeymap" => {
            let path = storage::ensure_keymap_toml()?;
            let reveal = p.get("reveal").and_then(|v| v.as_bool()).unwrap_or(false);
            if reveal {
                shell_win::reveal_in_explorer(&path.to_string_lossy())?;
            } else {
                shell_win::shell_open(&path.to_string_lossy())?;
            }
            Ok(json!({ "opened": true, "path": path.to_string_lossy() }))
        }
        "config.importLegacy" => {
            let custom = str_opt(p, "path").map(std::path::PathBuf::from);
            let force = p.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
            let payload = storage::import_legacy_config(custom.as_deref(), force)?;
            Ok(serde_json::to_value(payload)?)
        }
        "config.yazi.load" => {
            storage::auto_import_legacy_if_needed();
            let cfg = storage::load_yazi_mgr_config();
            Ok(serde_json::to_value(cfg)?)
        }
        "config.yazi.save" => {
            let cfg: YaziMgrConfigDto = serde_json::from_value(p.clone())?;
            let path = storage::save_yazi_mgr_config(&cfg)?;
            Ok(json!({ "saved": true, "path": path }))
        }
        "storage.load" => {
            let key = str_param(p, "key")?;
            if key == "settings" || key == "session" || key == "searches" {
                storage::auto_import_legacy_if_needed();
            }
            let file = format!("{key}.json");
            let val = storage::load_json(&file).unwrap_or(Value::Null);
            Ok(json!({ "value": val }))
        }
        "storage.save" => {
            let key = str_param(p, "key")?;
            let file = format!("{key}.json");
            let val = p.get("value").cloned().unwrap_or(Value::Null);
            let saved_path = storage::save_json(&file, &val)?;
            Ok(json!({ "saved": true, "path": saved_path }))
        }

        other => bail!("Unknown RPC method: {other}"),
    }
}

fn main() -> Result<()> {
    let shell = Arc::new(WindowsShellExecutor::start().context("Start WindowsShellExecutor STA")?);
    let dispatcher = Arc::new(BridgeDispatcher::new(Arc::clone(&shell)));
    let watcher = Arc::new(WatchManager::new());
    let state = Arc::new(BridgeState {
        shell,
        dispatcher,
        watcher,
        dir_size_cancels: Mutex::new(HashMap::new()),
        stdout: Arc::new(Mutex::new(io::stdout())),
    });

    let shutdown_flag = Arc::new(AtomicBool::new(false));
    let drive_monitor = {
        let state_drv = Arc::clone(&state);
        let stop = Arc::clone(&shutdown_flag);
        std::thread::Builder::new()
            .name("owl-drive-monitor".into())
            .spawn(move || {
                let mut last_mask = fs_provider::logical_drives_bitmask();
                let mut last_drives = fs_provider::list_windows_drives();
                while !stop.load(Ordering::Relaxed) {
                    for _ in 0..15 {
                        if stop.load(Ordering::Relaxed) {
                            return;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(100));
                    }
                    let mask = fs_provider::logical_drives_bitmask();
                    let next_drives = fs_provider::list_windows_drives();
                    if mask != last_mask || next_drives != last_drives {
                        last_mask = mask;
                        last_drives = next_drives.clone();
                        if let Ok(val) = serde_json::to_value(&next_drives) {
                            state_drv.emit_event("drives.changed", json!({ "drives": val }));
                        }
                    }
                }
            })
            .ok()
    };

    let stdin = io::stdin();
    let mut workers: Vec<std::thread::JoinHandle<()>> = Vec::new();
    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: RpcRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                state.send_response(RpcResponse {
                    id: 0,
                    ok: false,
                    result: None,
                    error: Some(format!("Malformed JSON request: {e}")),
                });
                continue;
            }
        };

        workers.retain(|h| !h.is_finished());

        // Run each request on a lightweight worker thread so long scans/shell
        // commands never stall fast directory listings or cancellation requests.
        let state_bg = Arc::clone(&state);
        workers.push(std::thread::spawn(move || {
            let resp = match handle_request(&state_bg, &req) {
                Ok(result) => RpcResponse {
                    id: req.id,
                    ok: true,
                    result: Some(result),
                    error: None,
                },
                Err(e) => RpcResponse {
                    id: req.id,
                    ok: false,
                    result: None,
                    error: Some(format!("{e:#}")),
                },
            };
            state_bg.send_response(resp);
        }));
    }
    shutdown_flag.store(true, Ordering::Relaxed);
    if let Some(h) = drive_monitor {
        let _ = h.join();
    }
    for h in workers {
        let _ = h.join();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::AtomicBool;

    fn temp_fixture(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("owl-bridge-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp fixture");
        dir
    }

    #[test]
    fn dispatcher_plans_and_executes_local_create_rename_copy_and_undo() {
        let dir = temp_fixture("ops");
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(Arc::clone(&shell));

        let created = disp
            .create_items(&dir.to_string_lossy(), &["alpha.txt".into()], false)
            .expect("create alpha");
        assert_eq!(created, vec!["alpha.txt"]);
        let alpha = dir.join("alpha.txt");
        fs::write(&alpha, "hello owl").expect("write alpha");

        disp.dispatch_rename(&alpha.to_string_lossy(), "beta.txt")
            .expect("rename via IFileOperation");
        let beta = dir.join("beta.txt");
        assert!(beta.exists() && !alpha.exists());

        let msg = disp.undo().expect("undo rename");
        assert!(msg.contains("Undid rename"));
        assert!(alpha.exists() && !beta.exists());

        let sub = dir.join("dest");
        fs::create_dir_all(&sub).expect("create dest");
        let (_tid, count) = disp
            .dispatch_copy_or_move(
                false,
                &[alpha.to_string_lossy().into_owned()],
                &sub.to_string_lossy(),
                "rename",
            )
            .expect("copy via IFileOperation");
        assert_eq!(count, 1);
        assert!(sub.join("alpha.txt").exists());

        // Conflict detection sees existing destination file
        let conflicts = disp
            .check_conflicts(
                &[alpha.to_string_lossy().into_owned()],
                &sub.to_string_lossy(),
            )
            .expect("check conflicts");
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].name, "alpha.txt");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn permanent_delete_requires_confirmation_and_archive_rejects_delete() {
        let dir = temp_fixture("safety");
        let f = dir.join("secret.txt");
        fs::write(&f, "data").expect("write file");
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(Arc::clone(&shell));

        // Unconfirmed permanent delete MUST fail
        let err = disp
            .dispatch_delete(&[f.to_string_lossy().into_owned()], true, false)
            .unwrap_err();
        assert!(err.to_string().contains("confirmation"));
        assert!(f.exists());

        // Read-only archive MUST reject delete
        let arc_err = disp
            .dispatch_delete(&["archive://C:/fake.zip!/a.txt".into()], false, false)
            .unwrap_err();
        assert!(arc_err.to_string().contains("read-only"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn zip_pack_browse_preview_and_extract_round_trip() {
        let dir = temp_fixture("zip");
        let src_file = dir.join("hello.txt");
        fs::write(&src_file, "OwlCommander ZIP test\nline 2\n").expect("write source");
        let zip_path = dir.join("bundle.zip");

        let packed = archive::pack_files(&[src_file], &zip_path, "ZIP").expect("pack zip");
        assert_eq!(packed, 1);

        let url = archive::archive_url(&zip_path, "");
        let listed = archive::list_archive_dir(&url).expect("list zip");
        assert_eq!(listed.provider, "archive");
        assert_eq!(listed.delete_capability, "unsupported");
        assert_eq!(listed.entries.len(), 1);
        assert_eq!(listed.entries[0].name, "hello.txt");

        let entry_url = archive::archive_url(&zip_path, "hello.txt");
        let prev = preview::read_preview(&entry_url, 64, true).expect("preview zip entry");
        assert_eq!(prev.kind, "text");
        assert!(prev.full_text.unwrap().contains("OwlCommander ZIP test"));

        let out_dir = dir.join("extracted");
        let n = archive::extract_zip(&zip_path, &out_dir).expect("extract zip");
        assert_eq!(n, 1);
        assert_eq!(
            fs::read_to_string(out_dir.join("hello.txt")).expect("read extracted"),
            "OwlCommander ZIP test\nline 2\n"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checksums_diff_split_combine_search_and_dupes_work_on_real_files() {
        let dir = temp_fixture("tools");
        let a = dir.join("a.txt");
        let b = dir.join("b.txt");
        let dup = dir.join("a_copy.txt");
        fs::write(&a, "line1\nline2\nline3\n").expect("write a");
        fs::write(&b, "line1\nline2_mod\nline3\n").expect("write b");
        fs::write(&dup, "line1\nline2\nline3\n").expect("write dup");

        let cancel = AtomicBool::new(false);

        // Checksums + verify
        let (rows, manifest) = tools::compute_checksums(
            &[a.to_string_lossy().into_owned()],
            "SHA-256",
            Some(&dir.to_string_lossy()),
            &cancel,
        )
        .expect("compute sha256");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].hash.len(), 64);
        let ver = tools::verify_checksum_manifest(&manifest.expect("manifest"), None, &cancel)
            .expect("verify manifest");
        assert_eq!(ver.len(), 1);
        assert_eq!(ver[0].status, "ok");

        // Diff
        let diff = tools::diff_files(&a.to_string_lossy(), &b.to_string_lossy()).expect("diff");
        assert!(diff.iter().any(|l| l.kind == "del" && l.left == "line2"));
        assert!(
            diff.iter()
                .any(|l| l.kind == "add" && l.right == "line2_mod")
        );

        // Split & Combine
        let big = dir.join("payload.bin");
        fs::write(&big, vec![42u8; 150_000]).expect("write big");
        let parts = tools::split_file(&big.to_string_lossy(), 64 * 1024).expect("split");
        assert!(parts.len() >= 3); // .001, .002, .003, .crc
        fs::remove_file(&big).expect("remove original before combine");
        let (combined_path, count, crc_ok) = tools::combine_files(&parts[0]).expect("combine");
        assert!(count >= 2);
        assert!(crc_ok);
        assert_eq!(fs::metadata(combined_path).expect("meta").len(), 150_000);

        // Search
        let (hits, _) = tools::search_files(
            &dir.to_string_lossy(),
            "line2_mod",
            true,
            false,
            50,
            &cancel,
        )
        .expect("content search");
        assert!(hits.iter().any(|h| h.name == "b.txt"));

        // Duplicates
        let dupes = tools::find_duplicates(&dir.to_string_lossy(), false, true, true, &cancel)
            .expect("find dupes");
        assert!(dupes.len() >= 2);

        // Shell template expansion
        let expanded =
            tools::expand_shell_template("echo $0 $@", &["C:\\a.txt".into(), "C:\\b.txt".into()]);
        assert_eq!(expanded, "echo \"C:\\a.txt\" \"C:\\a.txt\" \"C:\\b.txt\"");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deps_probe_returns_structured_entries_and_version_is_bumped() {
        assert_eq!(env!("CARGO_PKG_VERSION"), "0.2.0");
        let items = tools::probe_dependencies();
        assert_eq!(items.len(), 3);
        let ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, vec!["pdftoppm", "ffmpeg", "openssh"]);
        for item in &items {
            assert!(!item.name.is_empty());
            assert!(!item.purpose.is_empty());
            assert!(!item.hint.is_empty());
        }
    }

    fn assert_hidpi_png_uri(uri: &str, min_px: u32, label: &str) {
        use base64::Engine as _;
        let b64 = uri
            .strip_prefix("data:image/png;base64,")
            .unwrap_or_else(|| panic!("{label}: missing PNG data URI prefix"));
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .unwrap_or_else(|e| panic!("{label}: invalid base64 PNG: {e}"));
        assert!(
            bytes.len() >= 24 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "{label}: invalid PNG header"
        );
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        assert!(
            w >= min_px && h >= min_px,
            "{label}: expected >= {min_px}x{min_px}, got {w}x{h}"
        );
    }

    #[test]
    fn native_shell_icon_extracts_valid_png_data_uris() {
        let dir_uri = win_icon::get_icon_data_uri("C:\\Windows", true, 64)
            .expect("Windows directory shell icon");
        assert_hidpi_png_uri(&dir_uri, 48, "C:\\Windows (64px bucket)");

        let dir_large_uri = win_icon::get_icon_data_uri("C:\\Windows", true, 128)
            .expect("Windows directory 128px shell icon");
        assert_hidpi_png_uri(&dir_large_uri, 64, "C:\\Windows (128px bucket)");

        let txt_uri = win_icon::get_icon_data_uri("sample.txt", false, 64)
            .expect("text file extension shell icon");
        assert_hidpi_png_uri(&txt_uri, 48, "sample.txt extension fallback");

        let trash_uri = win_icon::get_icon_data_uri("trash://", true, 64)
            .expect("recycle bin stock shell icon");
        assert_hidpi_png_uri(&trash_uri, 48, "trash:// stock icon");

        assert_eq!(win_icon::icon_bucket(16), 64);
        assert_eq!(win_icon::icon_bucket(64), 64);
        assert_eq!(win_icon::icon_bucket(128), 128);
    }

    #[test]
    fn dir_size_recursive_computes_nested_bytes_and_respects_cancel() {
        let dir = temp_fixture("dirsize");
        let sub = dir.join("nested");
        fs::create_dir_all(&sub).expect("create nested dir");
        fs::write(dir.join("a.bin"), vec![1u8; 1024]).expect("write a.bin");
        fs::write(sub.join("b.bin"), vec![2u8; 2048]).expect("write b.bin");

        let cancel = AtomicBool::new(false);
        let out = fs_provider::compute_paths_size(&[dir.clone()], &cancel, 50_000);
        assert!(!out.cancelled);
        assert!(!out.truncated);
        assert_eq!(out.files, 2);
        assert_eq!(out.bytes, 3072);

        let cancel_now = AtomicBool::new(true);
        let cancelled = fs_provider::compute_paths_size(&[dir.clone()], &cancel_now, 50_000);
        assert!(cancelled.cancelled);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn windows_drive_classification_and_open_with_enumeration_work() {
        assert_eq!(fs_provider::classify_win_drive_type(2), "removable");
        assert_eq!(fs_provider::classify_win_drive_type(3), "fixed");
        assert_eq!(fs_provider::classify_win_drive_type(4), "remote");
        assert_eq!(fs_provider::classify_win_drive_type(5), "cdrom");
        assert_eq!(fs_provider::classify_win_drive_type(6), "ramdisk");

        let drives = fs_provider::list_windows_drives();
        assert!(!drives.is_empty(), "Expected at least one Windows drive");
        for d in &drives {
            assert!(
                matches!(
                    d.drive_type.as_str(),
                    "fixed" | "removable" | "cdrom" | "remote" | "ramdisk"
                ),
                "Unexpected drive_type: {}",
                d.drive_type
            );
        }

        let handlers = shell_win::list_open_with_apps("sample.txt");
        assert!(
            !handlers.is_empty(),
            "Expected Windows SHAssocEnumHandlers to return handlers for .txt"
        );
        assert!(
            handlers
                .iter()
                .any(|h| !h.name.is_empty() && !h.invoke_name.is_empty()),
            "Expected populated handler UI & invoke names"
        );
    }

    #[test]
    fn dominant_icon_hex_extracts_saturated_brand_color_and_ignores_neutrals() {
        // 4x4 icon: mostly neutral white/gray background + 6 Android-green (#3ddc84) pixels
        let mut rgba = Vec::with_capacity(16 * 4);
        for i in 0..16 {
            if i < 6 {
                rgba.extend_from_slice(&[0x3d, 0xdc, 0x84, 255]);
            } else if i < 10 {
                rgba.extend_from_slice(&[250, 250, 250, 255]); // white bg
            } else if i < 13 {
                rgba.extend_from_slice(&[128, 128, 128, 255]); // neutral gray
            } else {
                rgba.extend_from_slice(&[255, 0, 0, 32]); // nearly transparent (alpha < 96)
            }
        }
        let hex = win_icon::dominant_icon_hex(&rgba).expect("expected saturated green accent");
        assert_eq!(hex, "#3ddc84");

        // Monochrome gray icon must return None
        let mut gray = Vec::with_capacity(16 * 4);
        for _ in 0..16 {
            gray.extend_from_slice(&[110, 112, 114, 255]);
        }
        assert_eq!(win_icon::dominant_icon_hex(&gray), None);
    }

    #[test]
    fn classify_extension_maps_curated_iconic_file_types() {
        assert_eq!(
            fs_provider::classify_extension("app.apk", false),
            (
                "apk".into(),
                "Android Package".into(),
                "app".into(),
                "APK".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("WizTree64.exe", false),
            (
                "exe".into(),
                "Application".into(),
                "app".into(),
                "EXE".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("report.docx", false),
            (
                "docx".into(),
                "Word Document".into(),
                "doc".into(),
                "DOCX".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("budget.xlsx", false),
            (
                "xlsx".into(),
                "Excel Spreadsheet".into(),
                "sheet".into(),
                "XLSX".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("deck.pptx", false),
            (
                "pptx".into(),
                "PowerPoint Deck".into(),
                "slide".into(),
                "PPTX".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("clip.mp4", false),
            (
                "mp4".into(),
                "MP4 Video".into(),
                "video".into(),
                "MP4".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("win11.iso", false),
            (
                "iso".into(),
                "ISO Disk Image".into(),
                "disc".into(),
                "ISO".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("logo.svg", false),
            (
                "svg".into(),
                "SVG Vector".into(),
                "design".into(),
                "SVG".into()
            )
        );
        assert_eq!(
            fs_provider::classify_extension("font.woff2", false),
            (
                "woff2".into(),
                "Web Font 2".into(),
                "font".into(),
                "WOFF2".into()
            )
        );
    }

    #[test]
    fn fast_parallel_search_handles_tokens_unicode_gitignored_and_cancel() {
        let dir = temp_fixture("fast-search");
        // Simulate a git repository with .gitignore + ignored directory + node_modules junk
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join(".git").join("dumping_ground_git.txt"), "skip me").unwrap();
        fs::write(dir.join(".gitignore"), "*.bak\nignored_dir/\n").unwrap();
        fs::create_dir_all(dir.join("ignored_dir")).unwrap();
        fs::create_dir_all(dir.join("node_modules").join("pkg")).unwrap();
        fs::write(
            dir.join("node_modules")
                .join("pkg")
                .join("dumping_ground.js"),
            "skip me",
        )
        .unwrap();

        fs::write(dir.join("dumping ground.txt"), "a").unwrap();
        fs::write(dir.join("ignored_dir").join("dumping_ground.md"), "b").unwrap();
        fs::write(dir.join("DumpingGround.log"), "0123456789").unwrap();
        fs::write(dir.join("secret_米米.bak"), "cjk").unwrap();
        fs::write(dir.join("über_notes.txt"), "unicode").unwrap();

        let root_s = dir.to_string_lossy().to_string();
        let cancel = AtomicBool::new(false);

        // 1. Multi-word token matching finds space, underscore, and CamelCase variants (including gitignored!)
        let (hits, truncated) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "dumping ground".into(),
                max_hits: 100,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert!(!truncated);
        let mut names: Vec<String> = hits.into_iter().map(|h| h.name).collect();
        names.sort();
        assert_eq!(
            names,
            vec![
                "DumpingGround.log",
                "dumping ground.txt",
                "dumping_ground.md"
            ]
        );

        // 2. CJK and Unicode case-folding work even on .gitignored *.bak files
        let (cjk_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "米米".into(),
                max_hits: 50,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(cjk_hits.len(), 1);
        assert_eq!(cjk_hits[0].name, "secret_米米.bak");

        let (uni_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "ÜBER".into(),
                max_hits: 50,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(uni_hits.len(), 1);
        assert_eq!(uni_hits[0].name, "über_notes.txt");

        // 3. Size filter applied cleanly after filename match
        let (sized_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s.clone()],
                query: "dumping ground".into(),
                min_size_bytes: Some(5),
                max_hits: 50,
                ..Default::default()
            },
            &cancel,
        )
        .unwrap();
        assert_eq!(sized_hits.len(), 1);
        assert_eq!(sized_hits[0].name, "DumpingGround.log");

        // 4. Cancellation flag via BridgeDispatcher aborts search immediately
        let shell = Arc::new(WindowsShellExecutor::start().expect("start STA shell"));
        let disp = BridgeDispatcher::new(shell);
        let task_cancel = disp.register_cancel("search-cancel-test");
        assert!(disp.cancel_task("search-cancel-test"));
        assert!(task_cancel.load(Ordering::Relaxed));
        let (cancelled_hits, _) = tools::search_files_advanced(
            &tools::SearchOptions {
                roots: vec![root_s],
                query: "dumping ground".into(),
                max_hits: 50,
                ..Default::default()
            },
            &task_cancel,
        )
        .unwrap();
        assert!(cancelled_hits.is_empty());
        disp.unregister_cancel("search-cancel-test");

        let _ = fs::remove_dir_all(&dir);
    }
}
