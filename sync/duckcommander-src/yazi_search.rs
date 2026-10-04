//! Bounded recursive name/content search.
//! Prefers bundled `<exe>/tools/{fd,rg}.exe` (Yazi's search stack), then PATH; else walker.

// Search-provider seam; fd/rg fallbacks kept for future sources.
#![allow(dead_code)]

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;

/// Soft caps so a huge tree cannot pin the UI thread's consumer forever.
pub const MAX_DEPTH: u32 = 12;
pub const MAX_RESULTS: usize = 200;
pub const MAX_VISITS: usize = 5_000;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SearchHit {
    pub display_name: String,
    pub path: PathBuf,
    pub is_directory: bool,
}

#[derive(Clone, Debug, Default)]
pub struct SearchOutcome {
    pub hits: Vec<SearchHit>,
    pub visits: usize,
    pub truncated: bool,
    /// "fd" | "rg" | "walker"
    pub backend: String,
}

/// Progressive batch from a live search (UI can paint early).
#[derive(Clone, Debug)]
pub struct SearchBatch {
    pub hits: Vec<SearchHit>,
    pub truncated: bool,
    pub backend: String,
    pub done: bool,
}

fn which(cmd: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let cand = dir.join(cmd);
        if cand.is_file() {
            return Some(cand);
        }
        let exe = dir.join(format!("{cmd}.exe"));
        if exe.is_file() {
            return Some(exe);
        }
    }
    None
}

/// Embedded at build time (extracted under `%APPDATA%/OwlCommander/runtime/search-tools`),
/// then tools next to exe, then PATH.
fn bundled_tool(name: &str) -> Option<PathBuf> {
    if let Some(p) = crate::embedded_tools::tool_path(name) {
        return Some(p);
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let candidates = [
        dir.join("tools").join(format!("{name}.exe")),
        dir.join("tools").join(name),
        dir.join(format!("{name}.exe")),
        dir.join(name),
    ];
    candidates.into_iter().find(|p| p.is_file())
}

pub fn fd_available() -> bool {
    fd_bin().is_some()
}

pub fn rg_available() -> bool {
    rg_bin().is_some()
}

fn fd_bin() -> Option<PathBuf> {
    bundled_tool("fd")
        .or_else(|| which("fd"))
        .or_else(|| which("fdfind"))
}

fn rg_bin() -> Option<PathBuf> {
    bundled_tool("rg").or_else(|| which("rg"))
}

fn apply_no_window(cmd: &mut Command) {
    crate::win_spawn::quiet(cmd);
}

fn hit_from_path(path: PathBuf) -> SearchHit {
    // Prefer dir metadata without following links; fall back to "file".
    let is_directory = std::fs::symlink_metadata(&path)
        .map(|m| m.file_type().is_dir())
        .unwrap_or(false);
    let display_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());
    SearchHit {
        display_name,
        path,
        is_directory,
    }
}

/// Name search under root (prefer fd).
pub fn search_names(root: &Path, needle: &str) -> SearchOutcome {
    search_names_with_budget(root, needle, MAX_VISITS, MAX_DEPTH)
}

/// Same as [`search_names`], with custom walker budget (all-disk uses a larger cap).
pub fn search_names_with_budget(
    root: &Path,
    needle: &str,
    max_visits: usize,
    max_depth: u32,
) -> SearchOutcome {
    let needle = needle.trim();
    if needle.is_empty() || !root.is_dir() {
        return SearchOutcome::default();
    }
    if let Some(fd) = fd_bin() {
        if let Some(out) =
            search_names_fd(&fd, &[root.to_path_buf()], needle, max_depth, None, None)
        {
            return out;
        }
    }
    let mut out = search_names_walker_budget(root, needle, max_visits, max_depth);
    out.backend = "walker".into();
    out
}

/// Fast multi-root name search (one `fd` process). Streams batches when `tx` is set.
pub fn search_names_roots_streaming(
    roots: &[PathBuf],
    needle: &str,
    max_depth: u32,
    cancel: Option<Arc<AtomicBool>>,
    tx: Option<Sender<SearchBatch>>,
) -> SearchOutcome {
    let needle = needle.trim();
    if needle.is_empty() || roots.is_empty() {
        return SearchOutcome::default();
    }
    if let Some(fd) = fd_bin() {
        if let Some(out) =
            search_names_fd(&fd, roots, needle, max_depth, cancel.clone(), tx.clone())
        {
            return out;
        }
    }
    // Walker fallback: sequential roots, still stream if possible.
    let mut hits = Vec::new();
    let mut truncated = false;
    for root in roots {
        if cancel.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
            break;
        }
        if hits.len() >= MAX_RESULTS {
            truncated = true;
            break;
        }
        let out = search_names_walker_budget(root, needle, MAX_VISITS, max_depth);
        truncated |= out.truncated;
        for h in out.hits {
            hits.push(h);
            if hits.len() >= MAX_RESULTS {
                truncated = true;
                break;
            }
        }
        if let Some(ref tx) = tx {
            let _ = tx.send(SearchBatch {
                hits: hits.clone(),
                truncated,
                backend: "walker".into(),
                done: false,
            });
        }
    }
    let out = SearchOutcome {
        visits: hits.len(),
        hits: hits.clone(),
        truncated,
        backend: "walker".into(),
    };
    if let Some(tx) = tx {
        let _ = tx.send(SearchBatch {
            hits,
            truncated,
            backend: "walker".into(),
            done: true,
        });
    }
    out
}

/// Content search (rg). Falls back to empty + truncated note if rg missing.
pub fn search_content(root: &Path, needle: &str) -> SearchOutcome {
    let needle = needle.trim();
    if needle.is_empty() || !root.is_dir() {
        return SearchOutcome::default();
    }
    if let Some(rg) = rg_bin() {
        return search_content_rg(&rg, root, needle);
    }
    SearchOutcome {
        backend: "none".into(),
        truncated: true,
        ..SearchOutcome::default()
    }
}

fn search_names_fd(
    fd: &Path,
    roots: &[PathBuf],
    needle: &str,
    max_depth: u32,
    cancel: Option<Arc<AtomicBool>>,
    tx: Option<Sender<SearchBatch>>,
) -> Option<SearchOutcome> {
    let roots: Vec<&Path> = roots
        .iter()
        .map(|p| p.as_path())
        .filter(|p| p.is_dir())
        .collect();
    if roots.is_empty() {
        return Some(SearchOutcome::default());
    }

    let depth = max_depth.to_string();
    let max_results = MAX_RESULTS.to_string();
    let mut cmd = Command::new(fd);
    // No --hidden: scanning every hidden AppData tree is what makes "all disks" feel slower
    // than Explorer (which leans on the Windows Search index).
    cmd.args([
        "--color=never",
        "--max-depth",
        &depth,
        "--max-results",
        &max_results,
        // Follow the same default ignore rules as a normal fd (gitignore etc.) for speed.
        "--",
        needle,
    ]);
    for r in &roots {
        cmd.arg(r.as_os_str());
    }
    apply_no_window(&mut cmd);
    cmd.stdout(Stdio::piped()).stderr(Stdio::null());

    let mut child = cmd.spawn().ok()?;
    let stdout = child.stdout.take()?;
    let reader = BufReader::new(stdout);
    let mut hits = Vec::new();
    let mut last_emit = 0usize;

    for line in reader.lines() {
        if cancel.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        let Ok(line) = line else { break };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let path = PathBuf::from(line);
        hits.push(hit_from_path(path));
        if hits.len() >= MAX_RESULTS {
            break;
        }
        // Paint early: first hit ASAP, then every 16 hits.
        if let Some(ref tx) = tx {
            if hits.len() == 1 || hits.len() - last_emit >= 16 {
                last_emit = hits.len();
                let _ = tx.send(SearchBatch {
                    hits: hits.clone(),
                    truncated: false,
                    backend: "fd".into(),
                    done: false,
                });
            }
        }
    }

    // If we stopped early due to max results, kill fd so it doesn't keep walking.
    let _ = child.kill();
    let _ = child.wait();

    let truncated = hits.len() >= MAX_RESULTS;
    let out = SearchOutcome {
        visits: hits.len(),
        hits: hits.clone(),
        truncated,
        backend: "fd".into(),
    };
    if let Some(tx) = tx {
        let _ = tx.send(SearchBatch {
            hits,
            truncated,
            backend: "fd".into(),
            done: true,
        });
    }
    Some(out)
}

fn search_content_rg(rg: &Path, root: &Path, needle: &str) -> SearchOutcome {
    let mut cmd = Command::new(rg);
    cmd.args([
        "--color=never",
        "--line-number",
        "--max-count",
        "1",
        "--max-filesize",
        "2M",
        "-l",
        "--",
        needle,
    ])
    .current_dir(root);
    apply_no_window(&mut cmd);
    let output = cmd.output();
    let Ok(output) = output else {
        return SearchOutcome {
            backend: "rg-error".into(),
            ..SearchOutcome::default()
        };
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let mut hits = Vec::new();
    for line in text.lines().take(MAX_RESULTS) {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let path = if Path::new(line).is_absolute() {
            PathBuf::from(line)
        } else {
            root.join(line)
        };
        hits.push(hit_from_path(path));
    }
    let truncated = hits.len() >= MAX_RESULTS;
    SearchOutcome {
        visits: hits.len(),
        hits,
        truncated,
        backend: "rg".into(),
    }
}

fn search_names_walker(root: &Path, needle: &str) -> SearchOutcome {
    search_names_walker_budget(root, needle, MAX_VISITS, MAX_DEPTH)
}

fn search_names_walker_budget(
    root: &Path,
    needle: &str,
    max_visits: usize,
    max_depth: u32,
) -> SearchOutcome {
    let needle_l = needle.to_ascii_lowercase();
    let mut out = SearchOutcome {
        backend: "walker".into(),
        ..SearchOutcome::default()
    };
    let mut stack: Vec<(PathBuf, u32)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if out.visits >= max_visits || out.hits.len() >= MAX_RESULTS {
            out.truncated = true;
            break;
        }
        let read = match std::fs::read_dir(&dir) {
            Ok(read) => read,
            Err(_) => continue,
        };
        for entry in read.flatten() {
            out.visits += 1;
            if out.visits >= max_visits || out.hits.len() >= MAX_RESULTS {
                out.truncated = true;
                break;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if name.to_ascii_lowercase().contains(&needle_l) {
                out.hits.push(SearchHit {
                    display_name: name.clone(),
                    path: path.clone(),
                    is_directory: is_dir,
                });
            }
            if is_dir && depth < max_depth {
                stack.push((path, depth + 1));
            }
        }
    }
    out.hits.sort_by(|a, b| {
        a.path
            .to_string_lossy()
            .to_ascii_lowercase()
            .cmp(&b.path.to_string_lossy().to_ascii_lowercase())
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_nested_names() {
        let root =
            std::env::temp_dir().join(format!("duckcommander-search-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::write(root.join("a/b/hello-target.txt"), b"x").unwrap();
        fs::write(root.join("other.txt"), b"y").unwrap();
        let out = search_names_walker(&root, "target");
        assert_eq!(out.hits.len(), 1);
        assert!(out.hits[0].display_name.contains("target"));
        let _ = fs::remove_dir_all(&root);
    }
}
