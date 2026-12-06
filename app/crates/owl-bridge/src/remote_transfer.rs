//! Cross-protocol copy / move (roadmap v0.2.02 item 1, ADR 0077).
//!
//! The dispatcher's remote (VFS) executor calls into this module for every
//! Copy / Move whose source or destination is a remote URL (SFTP — tailcat
//! peers included — FTP/FTPS/FTPES, WebDAV(S), and OwlPeer hosts). SMB is a UNC path and never
//! reaches it. All remote I/O goes through [`RemoteTransport`]; the real
//! implementation reuses the `remote.rs` plumbing (OpenSSH `sftp`/`scp`,
//! `curl -K` temp configs), tests use an in-memory fake.
//!
//! Work happens in two phases:
//! 1. [`build_plan`] expands each top-level source into directories and files
//!    (with sizes) and resolves the destination name with the conflict policy.
//! 2. [`execute_plan`] creates directories and transfers files one at a time,
//!    checking the cancel flag between files and reporting progress. A Move
//!    removes a top-level source only after every one of its files arrived.

use crate::fs_provider::{format_system_time, local_path_string, normalize_local_path};
use crate::protocol::ConflictItemDto;
use crate::remote::{self, RemoteItem};
use anyhow::{Context as _, Result, anyhow, bail};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

/// Deepest directory nesting a transfer follows (guards symlink loops).
const MAX_DEPTH: usize = 64;

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/// Remote I/O used by a transfer. URLs are full remote item URLs.
pub trait RemoteTransport: Send + Sync {
    fn list(&self, dir_url: &str) -> Result<Vec<RemoteItem>>;
    fn download_file(&self, url: &str, local: &Path) -> Result<()>;
    fn upload_file(&self, local: &Path, url: &str) -> Result<()>;
    /// Create one directory; an existing one is not an error.
    fn mkdir(&self, url: &str) -> Result<()>;
    /// Delete one file, or one *empty* directory.
    fn delete(&self, url: &str, is_dir: bool) -> Result<()>;
    /// Server-side rename (same server only).
    fn rename(&self, from: &str, to: &str) -> Result<()>;
    /// Download that may stop mid-file when `cancel` is raised (chunked
    /// transports); the default transfers the whole file.
    fn download_file_cancellable(
        &self,
        url: &str,
        local: &Path,
        _cancel: Option<&AtomicBool>,
    ) -> Result<()> {
        self.download_file(url, local)
    }
    /// Upload counterpart of [`RemoteTransport::download_file_cancellable`].
    fn upload_file_cancellable(
        &self,
        local: &Path,
        url: &str,
        _cancel: Option<&AtomicBool>,
    ) -> Result<()> {
        self.upload_file(local, url)
    }
}

/// The real transport: OpenSSH for SFTP, system `curl` for FTP and WebDAV,
/// and the in-process E2EE OwlPeer channel (256 KiB chunks, cancellable).
pub struct RealTransport;

impl RemoteTransport for RealTransport {
    fn list(&self, dir_url: &str) -> Result<Vec<RemoteItem>> {
        remote::list_remote_items(dir_url)
    }
    fn download_file(&self, url: &str, local: &Path) -> Result<()> {
        remote::download_file(url, local, None)
    }
    fn upload_file(&self, local: &Path, url: &str) -> Result<()> {
        remote::upload_file(local, url)
    }
    fn mkdir(&self, url: &str) -> Result<()> {
        remote::make_remote_dir(url)
    }
    fn delete(&self, url: &str, is_dir: bool) -> Result<()> {
        remote::delete_remote_entry(url, is_dir)
    }
    fn rename(&self, from: &str, to: &str) -> Result<()> {
        remote::rename_remote(from, to, None)
    }
    fn download_file_cancellable(
        &self,
        url: &str,
        local: &Path,
        cancel: Option<&AtomicBool>,
    ) -> Result<()> {
        if crate::owlpeer::is_owlpeer_url(url) {
            return crate::owlpeer::vfs_download(url, local, cancel);
        }
        self.download_file(url, local)
    }
    fn upload_file_cancellable(
        &self,
        local: &Path,
        url: &str,
        cancel: Option<&AtomicBool>,
    ) -> Result<()> {
        if crate::owlpeer::is_owlpeer_url(url) {
            return crate::owlpeer::vfs_upload(local, url, cancel);
        }
        self.upload_file(local, url)
    }
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

/// One side of a transfer: a local path or a remote item URL.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Endpoint {
    Local(PathBuf),
    Remote(String),
}

/// Canonical remote URL: decoded path, no trailing slash (except the root).
pub fn normalize_remote_url(raw: &str) -> Result<String> {
    let mut t = remote::parse_remote_url(raw)?;
    let trimmed = t.path.trim_end_matches('/');
    t.path = if trimmed.is_empty() {
        "/".into()
    } else {
        trimmed.to_string()
    };
    Ok(remote::format_remote_url(&t))
}

impl Endpoint {
    /// `sftp://…` / `ftp://…` / `webdav://…` → remote; `file://…`, drive and
    /// UNC paths → local.
    pub fn parse(raw: &str) -> Result<Self> {
        let s = raw.trim();
        if remote::is_remote_url(s) {
            return Ok(Endpoint::Remote(normalize_remote_url(s)?));
        }
        if let Some(rest) = s.strip_prefix("file://") {
            let loc = yazi_gui_engine::Location::file(rest).map_err(|e| anyhow!(e.to_string()))?;
            let p = loc.file_path().map_err(|e| anyhow!(e.to_string()))?;
            return Ok(Endpoint::Local(normalize_local_path(&p.to_string_lossy())));
        }
        if s.contains("://") {
            bail!("Not a transferable location: {s}");
        }
        Ok(Endpoint::Local(normalize_local_path(s)))
    }

    pub fn is_remote(&self) -> bool {
        matches!(self, Endpoint::Remote(_))
    }

    pub fn child(&self, name: &str) -> Result<Endpoint> {
        Ok(match self {
            Endpoint::Local(p) => Endpoint::Local(p.join(name)),
            Endpoint::Remote(u) => Endpoint::Remote(remote::remote_child_url(u, name)?),
        })
    }

    pub fn name(&self) -> String {
        match self {
            Endpoint::Local(p) => p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            Endpoint::Remote(u) => remote::remote_leaf(u).unwrap_or_default(),
        }
    }

    pub fn display(&self) -> String {
        match self {
            Endpoint::Local(p) => local_path_string(p),
            Endpoint::Remote(u) => u.clone(),
        }
    }
}

/// Whether a source/destination pair needs the remote executor at all.
pub fn involves_remote(sources: &[String], dest_dir: &str) -> bool {
    remote::is_remote_url(dest_dir.trim())
        || sources.iter().any(|s| remote::is_remote_url(s.trim()))
}

// ---------------------------------------------------------------------------
// Conflict policy & names
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConflictPolicy {
    Rename,
    Replace,
    Skip,
}

impl ConflictPolicy {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "replace" | "overwrite" => ConflictPolicy::Replace,
            "skip" => ConflictPolicy::Skip,
            _ => ConflictPolicy::Rename,
        }
    }
}

/// `name (2).ext`, `name (3).ext`, … — the first free name (Windows style).
pub fn unique_name(name: &str, is_dir: bool, taken: &dyn Fn(&str) -> bool) -> String {
    if !taken(name) {
        return name.to_string();
    }
    let (stem, ext) = if is_dir {
        (name, "")
    } else {
        match name.rfind('.') {
            Some(i) if i > 0 => (&name[..i], &name[i..]),
            _ => (name, ""),
        }
    };
    (2..10_000)
        .map(|n| format!("{stem} ({n}){ext}"))
        .find(|c| !taken(c))
        .unwrap_or_else(|| format!("{stem} ({}){ext}", std::process::id()))
}

/// One existing item in a destination directory.
#[derive(Clone, Debug)]
struct Existing {
    name: String,
    is_dir: bool,
    size: u64,
    modified: String,
}

fn list_dir(t: &dyn RemoteTransport, dir: &Endpoint) -> Result<Vec<Existing>> {
    match dir {
        Endpoint::Local(p) => {
            let mut out = Vec::new();
            if !p.exists() {
                return Ok(out);
            }
            for e in fs::read_dir(p).with_context(|| format!("Read {}", p.display()))? {
                let e = e?;
                let md = e.metadata()?;
                out.push(Existing {
                    name: e.file_name().to_string_lossy().into_owned(),
                    is_dir: md.is_dir(),
                    size: if md.is_dir() { 0 } else { md.len() },
                    modified: format_system_time(md.modified().ok()).0,
                });
            }
            Ok(out)
        }
        Endpoint::Remote(u) => Ok(t
            .list(u)?
            .into_iter()
            .map(|i| Existing {
                name: i.name,
                is_dir: i.is_dir,
                size: i.size,
                modified: i.modified,
            })
            .collect()),
    }
}

fn names_match(dir: &Endpoint, a: &str, b: &str) -> bool {
    match dir {
        // Windows file systems are case-insensitive.
        Endpoint::Local(_) => a.eq_ignore_ascii_case(b),
        Endpoint::Remote(_) => a == b,
    }
}

/// `(is_dir, size, modified)` of a source, or an error when it is missing.
fn stat(t: &dyn RemoteTransport, ep: &Endpoint) -> Result<(bool, u64, String)> {
    match ep {
        Endpoint::Local(p) => {
            let md =
                fs::metadata(p).with_context(|| format!("Source not found: {}", p.display()))?;
            Ok((
                md.is_dir(),
                if md.is_dir() { 0 } else { md.len() },
                format_system_time(md.modified().ok()).0,
            ))
        }
        Endpoint::Remote(u) => {
            let leaf = remote::remote_leaf(u)?;
            if leaf.is_empty() {
                return Ok((true, 0, String::new()));
            }
            let parent = remote::remote_parent_url(u)?;
            let item = t
                .list(&parent)?
                .into_iter()
                .find(|i| i.name == leaf)
                .ok_or_else(|| anyhow!("Remote source not found: {u}"))?;
            Ok((item.is_dir, item.size, item.modified))
        }
    }
}

/// Conflicts a Copy/Move of `sources` into `dest_dir` would hit (remote
/// destination listed, or local targets stat'ed for remote sources).
pub fn find_conflicts(
    t: &dyn RemoteTransport,
    sources: &[String],
    dest_dir: &str,
) -> Result<Vec<ConflictItemDto>> {
    let dest = Endpoint::parse(dest_dir)?;
    let existing = list_dir(t, &dest)?;
    let mut out = Vec::new();
    for raw in sources {
        let src = Endpoint::parse(raw)?;
        let name = src.name();
        let Some(hit) = existing.iter().find(|e| names_match(&dest, &e.name, &name)) else {
            continue;
        };
        let target = dest.child(&hit.name)?;
        if target == src {
            continue;
        }
        let (_, s_size, s_mod) = stat(t, &src).unwrap_or((false, 0, String::new()));
        out.push(ConflictItemDto {
            name,
            source_path: src.display(),
            target_path: target.display(),
            source_size: s_size,
            target_size: hit.size,
            source_modified: s_mod,
            target_modified: hit.modified.clone(),
        });
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

/// One item below a top-level source (path components relative to it).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanEntry {
    pub rel: Vec<String>,
    pub is_dir: bool,
    pub size: u64,
}

/// One top-level source and where it goes.
#[derive(Clone, Debug)]
pub struct TopPlan {
    pub src: Endpoint,
    pub dst: Endpoint,
    pub is_dir: bool,
    /// Pre-order: every directory before its contents.
    pub entries: Vec<PlanEntry>,
    pub size: u64,
    /// Skipped by the `skip` conflict policy.
    pub skip: bool,
    /// An existing destination item the `replace` policy removes first.
    pub replace_existing: Option<bool>,
    /// Same-server remote Move: one server-side rename.
    pub server_rename: bool,
}

#[derive(Clone, Debug)]
pub struct TransferPlan {
    pub tops: Vec<TopPlan>,
    pub files_total: u64,
    pub bytes_total: u64,
}

fn expand(
    t: &dyn RemoteTransport,
    root: &Endpoint,
    rel: &mut Vec<String>,
    out: &mut Vec<PlanEntry>,
    depth: usize,
) -> Result<()> {
    if depth > MAX_DEPTH {
        bail!(
            "Folder nesting deeper than {MAX_DEPTH} levels: {}",
            root.display()
        );
    }
    let mut dir = root.clone();
    for c in rel.iter() {
        dir = dir.child(c)?;
    }
    let mut children = list_dir(t, &dir)?;
    children.sort_by_key(|c| c.name.to_lowercase());
    for c in children {
        rel.push(c.name.clone());
        out.push(PlanEntry {
            rel: rel.clone(),
            is_dir: c.is_dir,
            size: c.size,
        });
        if c.is_dir {
            expand(t, root, rel, out, depth + 1)?;
        }
        rel.pop();
    }
    Ok(())
}

/// Expand sources, resolve destination names with `policy`.
pub fn build_plan(
    t: &dyn RemoteTransport,
    is_move: bool,
    sources: &[Endpoint],
    dest: &Endpoint,
    policy: ConflictPolicy,
) -> Result<TransferPlan> {
    if sources.is_empty() {
        bail!("No source items selected");
    }
    let mut existing = list_dir(t, dest)?;
    let mut tops = Vec::new();
    let mut files_total = 0u64;
    let mut bytes_total = 0u64;
    for src in sources {
        if !src.is_remote() && !dest.is_remote() {
            bail!("Local-to-local transfers belong to the Windows Shell executor");
        }
        let name = src.name();
        if name.is_empty() {
            bail!("Cannot transfer a root: {}", src.display());
        }
        let (is_dir, size, _) = stat(t, src)?;
        // A folder into itself or its own subtree.
        if is_dir {
            let s = src.display().to_lowercase();
            let d = dest.display().to_lowercase();
            let sep = if src.is_remote() { "/" } else { "\\" };
            if src.is_remote() == dest.is_remote()
                && (d == s || d.starts_with(&format!("{s}{sep}")))
            {
                bail!("Cannot copy a folder into itself: {}", src.display());
            }
        }
        let clash = existing
            .iter()
            .find(|e| names_match(dest, &e.name, &name))
            .cloned();
        let mut final_name = name.clone();
        let mut skip = false;
        let mut replace_existing = None;
        if let Some(hit) = &clash {
            let same_item = dest.child(&hit.name)? == *src;
            match policy {
                ConflictPolicy::Skip => skip = true,
                ConflictPolicy::Replace if !same_item => replace_existing = Some(hit.is_dir),
                _ => {
                    let taken = |c: &str| existing.iter().any(|e| names_match(dest, &e.name, c));
                    final_name = unique_name(&name, is_dir, &taken);
                }
            }
        }
        let dst = dest.child(&final_name)?;
        let server_rename = is_move
            && !skip
            && matches!((src, dest), (Endpoint::Remote(a), Endpoint::Remote(b)) if remote::same_remote_server(a, b));
        let mut entries = Vec::new();
        if is_dir && !skip && !server_rename {
            expand(t, src, &mut Vec::new(), &mut entries, 0)?;
        }
        let top_files = if is_dir {
            entries.iter().filter(|e| !e.is_dir).count() as u64
        } else {
            1
        };
        let top_bytes = if is_dir {
            entries.iter().filter(|e| !e.is_dir).map(|e| e.size).sum()
        } else {
            size
        };
        if !skip {
            files_total += if server_rename { 1 } else { top_files };
            bytes_total += if server_rename { 0 } else { top_bytes };
            // Later sources must not reuse the name this one takes.
            if replace_existing.is_none() {
                existing.push(Existing {
                    name: final_name.clone(),
                    is_dir,
                    size: top_bytes,
                    modified: String::new(),
                });
            }
        }
        tops.push(TopPlan {
            src: src.clone(),
            dst,
            is_dir,
            entries,
            size: top_bytes,
            skip,
            replace_existing,
            server_rename,
        });
    }
    Ok(TransferPlan {
        tops,
        files_total,
        bytes_total,
    })
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/// Progress after each file.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TransferProgress {
    pub files_done: u64,
    pub files_total: u64,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub current: String,
}

impl TransferProgress {
    pub fn percent(&self) -> u8 {
        let frac = if self.bytes_total > 0 {
            self.bytes_done as f64 / self.bytes_total as f64
        } else if self.files_total > 0 {
            self.files_done as f64 / self.files_total as f64
        } else {
            1.0
        };
        (frac.clamp(0.0, 1.0) * 100.0).round() as u8
    }
}

pub type ProgressFn = Arc<dyn Fn(&TransferProgress) + Send + Sync>;

/// Policy, cancel flag and progress sink the dispatcher hands the executor.
#[derive(Clone)]
pub struct TransferControl {
    pub policy: ConflictPolicy,
    pub cancel: Option<Arc<AtomicBool>>,
    pub progress: Option<ProgressFn>,
}

impl Default for TransferControl {
    fn default() -> Self {
        Self {
            policy: ConflictPolicy::Rename,
            cancel: None,
            progress: None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TransferReport {
    pub items: usize,
    pub skipped: usize,
    pub files: u64,
    pub bytes: u64,
}

/// Bridge-private staging for remote → remote hops.
pub fn staging_root() -> PathBuf {
    std::env::temp_dir()
        .join("OwlCommander")
        .join("xfer-staging")
}

struct Staging {
    dir: Option<PathBuf>,
}

impl Staging {
    fn file(&mut self) -> Result<PathBuf> {
        static NONCE: AtomicU64 = AtomicU64::new(0);
        if self.dir.is_none() {
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let d = staging_root().join(format!("{}-{nanos}", std::process::id()));
            fs::create_dir_all(&d).context("Create transfer staging folder")?;
            self.dir = Some(d);
        }
        let n = NONCE.fetch_add(1, Ordering::Relaxed);
        Ok(self
            .dir
            .as_ref()
            .expect("staging dir")
            .join(format!("part-{n}")))
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        if let Some(d) = &self.dir {
            let _ = fs::remove_dir_all(d);
        }
    }
}

fn make_dir(t: &dyn RemoteTransport, ep: &Endpoint) -> Result<()> {
    match ep {
        Endpoint::Local(p) => {
            fs::create_dir_all(p).with_context(|| format!("Create {}", p.display()))
        }
        Endpoint::Remote(u) => t.mkdir(u),
    }
}

fn copy_file(
    t: &dyn RemoteTransport,
    staging: &mut Staging,
    src: &Endpoint,
    dst: &Endpoint,
    cancel: Option<&AtomicBool>,
) -> Result<()> {
    match (src, dst) {
        (Endpoint::Local(p), Endpoint::Remote(u)) => t.upload_file_cancellable(p, u, cancel),
        (Endpoint::Remote(u), Endpoint::Local(p)) => {
            if let Some(parent) = p.parent() {
                fs::create_dir_all(parent).ok();
            }
            t.download_file_cancellable(u, p, cancel)
        }
        (Endpoint::Remote(a), Endpoint::Remote(b)) => {
            let tmp = staging.file()?;
            let res = t
                .download_file_cancellable(a, &tmp, cancel)
                .and_then(|_| t.upload_file_cancellable(&tmp, b, cancel));
            let _ = fs::remove_file(&tmp);
            res
        }
        (Endpoint::Local(_), Endpoint::Local(_)) => {
            bail!("Local-to-local transfers belong to the Windows Shell executor")
        }
    }
}

/// Remove an item tree. Remote trees go files first, then directories deepest first.
fn delete_tree(
    t: &dyn RemoteTransport,
    ep: &Endpoint,
    is_dir: bool,
    entries: Option<&[PlanEntry]>,
) -> Result<()> {
    match ep {
        Endpoint::Local(p) => if is_dir {
            fs::remove_dir_all(p)
        } else {
            fs::remove_file(p)
        }
        .with_context(|| format!("Remove {}", p.display())),
        Endpoint::Remote(u) => {
            if !is_dir {
                return t.delete(u, false);
            }
            let owned;
            let list = match entries {
                Some(e) => e,
                None => {
                    let mut v = Vec::new();
                    expand(t, ep, &mut Vec::new(), &mut v, 0)?;
                    owned = v;
                    &owned
                }
            };
            for e in list.iter().filter(|e| !e.is_dir) {
                t.delete(&rel_endpoint(ep, &e.rel)?.display(), false)?;
            }
            let mut dirs: Vec<&PlanEntry> = list.iter().filter(|e| e.is_dir).collect();
            dirs.sort_by_key(|e| std::cmp::Reverse(e.rel.len()));
            for d in dirs {
                t.delete(&rel_endpoint(ep, &d.rel)?.display(), true)?;
            }
            t.delete(u, true)
        }
    }
}

fn rel_endpoint(root: &Endpoint, rel: &[String]) -> Result<Endpoint> {
    let mut ep = root.clone();
    for c in rel {
        ep = ep.child(c)?;
    }
    Ok(ep)
}

fn cancelled(ctl: &TransferControl) -> bool {
    ctl.cancel
        .as_ref()
        .is_some_and(|c| c.load(Ordering::SeqCst))
}

/// Run a plan. Errors name every top-level item that failed; their sources
/// are left in place. Cancel stops before the next file.
pub fn execute_plan(
    t: &dyn RemoteTransport,
    plan: &TransferPlan,
    is_move: bool,
    ctl: &TransferControl,
) -> Result<TransferReport> {
    let mut staging = Staging { dir: None };
    let mut progress = TransferProgress {
        files_total: plan.files_total,
        bytes_total: plan.bytes_total,
        ..Default::default()
    };
    let mut report = TransferReport::default();
    let mut failures: Vec<String> = Vec::new();
    let report_progress = |p: &TransferProgress| {
        if let Some(cb) = &ctl.progress {
            cb(p);
        }
    };

    for top in &plan.tops {
        if top.skip {
            report.skipped += 1;
            continue;
        }
        if cancelled(ctl) {
            bail!(
                "Cancelled after {} of {} item(s); unfinished sources were left in place",
                report.items,
                plan.tops.len() - report.skipped
            );
        }
        let label = top.src.name();
        let result = (|| -> Result<()> {
            if let Some(existing_is_dir) = top.replace_existing {
                delete_tree(t, &top.dst, existing_is_dir, None)
                    .with_context(|| format!("Could not replace {}", top.dst.display()))?;
            }
            if top.server_rename {
                let (Endpoint::Remote(a), Endpoint::Remote(b)) = (&top.src, &top.dst) else {
                    bail!("server rename needs remote endpoints");
                };
                t.rename(a, b)?;
                progress.files_done += 1;
                progress.current = label.clone();
                report_progress(&progress);
                return Ok(());
            }
            if !top.is_dir {
                if let Endpoint::Local(p) = &top.dst
                    && let Some(parent) = p.parent()
                {
                    fs::create_dir_all(parent).ok();
                }
                copy_file(t, &mut staging, &top.src, &top.dst, ctl.cancel.as_deref())?;
                progress.files_done += 1;
                progress.bytes_done += top.size;
                progress.current = label.clone();
                report_progress(&progress);
                report.files += 1;
                report.bytes += top.size;
                return Ok(());
            }
            make_dir(t, &top.dst)?;
            for e in &top.entries {
                if cancelled(ctl) {
                    bail!("cancelled");
                }
                let dst = rel_endpoint(&top.dst, &e.rel)?;
                if e.is_dir {
                    make_dir(t, &dst)?;
                    continue;
                }
                let src = rel_endpoint(&top.src, &e.rel)?;
                copy_file(t, &mut staging, &src, &dst, ctl.cancel.as_deref())
                    .with_context(|| e.rel.join("/"))?;
                progress.files_done += 1;
                progress.bytes_done += e.size;
                progress.current = e.rel.join("/");
                report_progress(&progress);
                report.files += 1;
                report.bytes += e.size;
            }
            Ok(())
        })();
        match result {
            Ok(()) => {
                report.items += 1;
                if is_move && !top.server_rename {
                    // Only now: every file of this item has arrived.
                    if let Err(e) = delete_tree(t, &top.src, top.is_dir, Some(&top.entries)) {
                        failures.push(format!(
                            "{label}: copied, but the source could not be removed ({e:#})"
                        ));
                    }
                }
            }
            Err(e) if cancelled(ctl) => {
                bail!("Cancelled during {label} ({e:#}); unfinished sources were left in place");
            }
            Err(e) => failures.push(format!("{label}: {e:#}")),
        }
    }
    if !failures.is_empty() {
        bail!(
            "{} of {} item(s) failed; their sources were left in place: {}",
            failures.len(),
            plan.tops.len() - report.skipped,
            failures.join("; ")
        );
    }
    Ok(report)
}

/// Plan + execute (the executor's single entry).
pub fn transfer(
    t: &dyn RemoteTransport,
    is_move: bool,
    sources: &[String],
    dest_dir: &str,
    ctl: &TransferControl,
) -> Result<TransferReport> {
    let srcs = sources
        .iter()
        .map(|s| Endpoint::parse(s))
        .collect::<Result<Vec<_>>>()?;
    let dest = Endpoint::parse(dest_dir)?;
    let plan = build_plan(t, is_move, &srcs, &dest, ctl.policy)?;
    execute_plan(t, &plan, is_move, ctl)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
pub(crate) mod fake {
    use super::*;
    use std::collections::{BTreeMap, HashSet};
    use std::sync::Mutex;

    /// In-memory remote server keyed by normalized URL.
    #[derive(Default)]
    pub struct FakeRemote {
        pub nodes: Mutex<BTreeMap<String, Option<Vec<u8>>>>, // None = directory
        pub fail_upload: Mutex<HashSet<String>>,
        pub fail_download: Mutex<HashSet<String>>,
        pub log: Mutex<Vec<String>>,
        /// Set the flag after this many uploads/downloads.
        pub cancel_after: Mutex<Option<(usize, Arc<AtomicBool>)>>,
        pub transfers: Mutex<usize>,
    }

    fn norm(u: &str) -> String {
        normalize_remote_url(u).expect("url")
    }

    impl FakeRemote {
        pub fn dir(&self, u: &str) {
            self.nodes.lock().unwrap().insert(norm(u), None);
        }
        pub fn file(&self, u: &str, body: &[u8]) {
            self.nodes
                .lock()
                .unwrap()
                .insert(norm(u), Some(body.to_vec()));
        }
        pub fn get(&self, u: &str) -> Option<Option<Vec<u8>>> {
            self.nodes.lock().unwrap().get(&norm(u)).cloned()
        }
        pub fn has(&self, u: &str) -> bool {
            self.get(u).is_some()
        }
        fn tick(&self) {
            let mut n = self.transfers.lock().unwrap();
            *n += 1;
            if let Some((after, flag)) = self.cancel_after.lock().unwrap().as_ref()
                && *n >= *after
            {
                flag.store(true, Ordering::SeqCst);
            }
        }
    }

    impl RemoteTransport for FakeRemote {
        fn list(&self, dir_url: &str) -> Result<Vec<RemoteItem>> {
            let d = norm(dir_url);
            let nodes = self.nodes.lock().unwrap();
            if d != norm(&remote::remote_parent_url(&d)?) && !matches!(nodes.get(&d), Some(None)) {
                bail!("no such directory {d}");
            }
            Ok(nodes
                .iter()
                .filter(|(k, _)| {
                    **k != d
                        && remote::remote_parent_url(k).map(|p| norm(&p)).ok() == Some(d.clone())
                })
                .map(|(k, v)| RemoteItem {
                    name: remote::remote_leaf(k).unwrap(),
                    is_dir: v.is_none(),
                    size: v.as_ref().map(|b| b.len() as u64).unwrap_or(0),
                    ..Default::default()
                })
                .collect())
        }
        fn download_file(&self, url: &str, local: &Path) -> Result<()> {
            self.log.lock().unwrap().push(format!("get {url}"));
            if self.fail_download.lock().unwrap().contains(&norm(url)) {
                bail!("download refused");
            }
            let body = self
                .get(url)
                .flatten()
                .ok_or_else(|| anyhow!("no such file {url}"))?;
            fs::write(local, body)?;
            self.tick();
            Ok(())
        }
        fn upload_file(&self, local: &Path, url: &str) -> Result<()> {
            self.log.lock().unwrap().push(format!("put {url}"));
            if self.fail_upload.lock().unwrap().contains(&norm(url)) {
                bail!("upload refused");
            }
            let parent = norm(&remote::remote_parent_url(url)?);
            let root = norm(&remote::remote_parent_url(&parent)?) == parent;
            if !root && !matches!(self.get(&parent), Some(None)) {
                bail!("parent missing for {url}");
            }
            let body = fs::read(local)?;
            self.file(url, &body);
            self.tick();
            Ok(())
        }
        fn mkdir(&self, url: &str) -> Result<()> {
            self.log.lock().unwrap().push(format!("mkdir {url}"));
            self.dir(url);
            Ok(())
        }
        fn delete(&self, url: &str, is_dir: bool) -> Result<()> {
            self.log
                .lock()
                .unwrap()
                .push(format!("rm{} {url}", if is_dir { "dir" } else { "" }));
            let key = norm(url);
            let mut nodes = self.nodes.lock().unwrap();
            if is_dir
                && nodes
                    .keys()
                    .any(|k| *k != key && k.starts_with(&format!("{key}/")))
            {
                bail!("directory not empty");
            }
            nodes
                .remove(&key)
                .map(|_| ())
                .ok_or_else(|| anyhow!("missing {url}"))
        }
        fn rename(&self, from: &str, to: &str) -> Result<()> {
            self.log.lock().unwrap().push(format!("rename {from} {to}"));
            let (f, t) = (norm(from), norm(to));
            let mut nodes = self.nodes.lock().unwrap();
            let moved: Vec<String> = nodes
                .keys()
                .filter(|k| **k == f || k.starts_with(&format!("{f}/")))
                .cloned()
                .collect();
            for k in moved {
                let v = nodes.remove(&k).unwrap();
                nodes.insert(format!("{t}{}", &k[f.len()..]), v);
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fake::FakeRemote;
    use super::*;
    use std::collections::HashSet;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "owl-xfer-test-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn ctl(policy: ConflictPolicy) -> TransferControl {
        TransferControl {
            policy,
            ..Default::default()
        }
    }

    const SRV: &str = "sftp://me@peer";

    fn s(p: &str) -> String {
        format!("{SRV}{p}")
    }

    #[test]
    fn endpoints_parse_local_remote_and_file_urls() {
        assert!(
            Endpoint::parse("sftp://me@peer/home/x/")
                .unwrap()
                .is_remote()
        );
        assert_eq!(
            Endpoint::parse("sftp://me@peer/home/x/").unwrap(),
            Endpoint::Remote("sftp://me@peer/home/x".into())
        );
        assert!(!Endpoint::parse(r"C:\Temp\a.txt").unwrap().is_remote());
        assert!(!Endpoint::parse("file://C:/Temp/a.txt").unwrap().is_remote());
        assert!(!Endpoint::parse(r"\\nas\share\a").unwrap().is_remote());
        assert!(Endpoint::parse("archive://C:/x.zip").is_err());
        assert_eq!(
            Endpoint::parse("ftp://h/dir/a b.txt").unwrap().name(),
            "a b.txt"
        );
        assert!(involves_remote(&["C:\\a".into()], "webdav://h/x"));
        assert!(involves_remote(&["ftps://h/a".into()], "C:\\x"));
        assert!(!involves_remote(&["C:\\a".into()], r"\\nas\s"));
    }

    #[test]
    fn unique_names_follow_the_windows_pattern() {
        let taken: HashSet<&str> = ["a.txt", "a (2).txt", "dir", "x.tar.gz"]
            .into_iter()
            .collect();
        let f = |c: &str| taken.contains(c);
        assert_eq!(unique_name("a.txt", false, &f), "a (3).txt");
        assert_eq!(unique_name("dir", true, &f), "dir (2)");
        assert_eq!(unique_name("x.tar.gz", false, &f), "x.tar (2).gz");
        assert_eq!(unique_name("new.txt", false, &f), "new.txt");
        assert_eq!(unique_name(".env", false, &|c| c == ".env"), ".env (2)");
        assert_eq!(ConflictPolicy::parse("skip"), ConflictPolicy::Skip);
        assert_eq!(ConflictPolicy::parse("replace"), ConflictPolicy::Replace);
        assert_eq!(ConflictPolicy::parse("whatever"), ConflictPolicy::Rename);
    }

    #[test]
    fn uploads_a_folder_tree_with_progress() {
        let local = tmp("up");
        fs::create_dir_all(local.join("proj/src/deep")).unwrap();
        fs::write(local.join("proj/readme.md"), b"hello").unwrap();
        fs::write(local.join("proj/src/main.rs"), b"fn main(){}").unwrap();
        fs::write(local.join("proj/src/deep/x.bin"), vec![7u8; 100]).unwrap();
        let fake = FakeRemote::default();
        fake.dir(&s("/home"));
        let seen = Arc::new(std::sync::Mutex::new(Vec::<TransferProgress>::new()));
        let sink = Arc::clone(&seen);
        let c = TransferControl {
            policy: ConflictPolicy::Rename,
            cancel: None,
            progress: Some(Arc::new(move |p: &TransferProgress| {
                sink.lock().unwrap().push(p.clone())
            })),
        };
        let rep = transfer(
            &fake,
            false,
            &[local.join("proj").to_string_lossy().into_owned()],
            &s("/home"),
            &c,
        )
        .unwrap();
        assert_eq!(rep.files, 3);
        assert_eq!(rep.bytes, 5 + 11 + 100);
        assert_eq!(
            fake.get(&s("/home/proj/src/deep/x.bin")),
            Some(Some(vec![7u8; 100]))
        );
        assert_eq!(fake.get(&s("/home/proj/src")), Some(None));
        let p = seen.lock().unwrap();
        assert_eq!(p.len(), 3);
        assert_eq!(p.last().unwrap().percent(), 100);
        assert!(p.windows(2).all(|w| w[0].bytes_done <= w[1].bytes_done));
        assert!(
            local.join("proj/readme.md").exists(),
            "copy keeps the source"
        );
        let _ = fs::remove_dir_all(local);
    }

    #[test]
    fn downloads_files_and_folders_into_a_local_directory() {
        let fake = FakeRemote::default();
        fake.dir(&s("/srv"));
        fake.dir(&s("/srv/photos"));
        fake.file(&s("/srv/photos/a.jpg"), b"AAAA");
        fake.dir(&s("/srv/photos/raw"));
        fake.file(&s("/srv/photos/raw/b.cr2"), b"BB");
        fake.file(&s("/srv/notes.txt"), b"note");
        let local = tmp("down");
        let rep = transfer(
            &fake,
            false,
            &[s("/srv/photos"), s("/srv/notes.txt")],
            &local.to_string_lossy(),
            &ctl(ConflictPolicy::Rename),
        )
        .unwrap();
        assert_eq!(rep.items, 2);
        assert_eq!(fs::read(local.join("photos/raw/b.cr2")).unwrap(), b"BB");
        assert_eq!(fs::read(local.join("notes.txt")).unwrap(), b"note");
        assert!(fake.has(&s("/srv/notes.txt")));
        let _ = fs::remove_dir_all(local);
    }

    #[test]
    fn conflicts_rename_skip_and_replace_at_the_destination() {
        let local = tmp("conf");
        fs::write(local.join("a.txt"), b"new").unwrap();
        let src = local.join("a.txt").to_string_lossy().into_owned();
        let fake = FakeRemote::default();
        fake.dir(&s("/d"));
        fake.file(&s("/d/a.txt"), b"old");

        let conflicts = find_conflicts(&fake, std::slice::from_ref(&src), &s("/d")).unwrap();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].target_size, 3);
        assert_eq!(conflicts[0].target_path, s("/d/a.txt"));

        transfer(
            &fake,
            false,
            std::slice::from_ref(&src),
            &s("/d"),
            &ctl(ConflictPolicy::Rename),
        )
        .unwrap();
        assert_eq!(fake.get(&s("/d/a (2).txt")), Some(Some(b"new".to_vec())));
        assert_eq!(fake.get(&s("/d/a.txt")), Some(Some(b"old".to_vec())));

        let rep = transfer(
            &fake,
            false,
            std::slice::from_ref(&src),
            &s("/d"),
            &ctl(ConflictPolicy::Skip),
        )
        .unwrap();
        assert_eq!((rep.items, rep.skipped), (0, 1));
        assert_eq!(fake.get(&s("/d/a.txt")), Some(Some(b"old".to_vec())));

        transfer(
            &fake,
            false,
            std::slice::from_ref(&src),
            &s("/d"),
            &ctl(ConflictPolicy::Replace),
        )
        .unwrap();
        assert_eq!(fake.get(&s("/d/a.txt")), Some(Some(b"new".to_vec())));

        // Remote source into a local folder that already has the name.
        let c2 = find_conflicts(&fake, &[s("/d/a.txt")], &local.to_string_lossy()).unwrap();
        assert_eq!(c2.len(), 1);
        let _ = fs::remove_dir_all(local);
    }

    #[test]
    fn move_removes_each_source_only_after_all_its_files_arrived() {
        let local = tmp("mv");
        fs::create_dir_all(local.join("good")).unwrap();
        fs::write(local.join("good/1.txt"), b"1").unwrap();
        fs::create_dir_all(local.join("bad")).unwrap();
        fs::write(local.join("bad/ok.txt"), b"ok").unwrap();
        fs::write(local.join("bad/zz.txt"), b"fails").unwrap();
        let fake = FakeRemote::default();
        fake.dir(&s("/t"));
        fake.fail_upload
            .lock()
            .unwrap()
            .insert(normalize_remote_url(&s("/t/bad/zz.txt")).unwrap());
        let err = transfer(
            &fake,
            true,
            &[
                local.join("good").to_string_lossy().into_owned(),
                local.join("bad").to_string_lossy().into_owned(),
            ],
            &s("/t"),
            &ctl(ConflictPolicy::Rename),
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("1 of 2 item(s) failed"), "{err}");
        assert!(err.contains("bad"), "{err}");
        assert!(!local.join("good").exists(), "fully moved item is removed");
        assert!(
            local.join("bad/zz.txt").exists(),
            "failed item keeps its source"
        );
        assert!(local.join("bad/ok.txt").exists());
        assert!(fake.has(&s("/t/good/1.txt")));
        let _ = fs::remove_dir_all(local);
    }

    #[test]
    fn remote_move_deletes_remote_sources_after_download() {
        let fake = FakeRemote::default();
        fake.dir(&s("/r"));
        fake.dir(&s("/r/dir"));
        fake.file(&s("/r/dir/f.txt"), b"F");
        let local = tmp("rmv");
        transfer(
            &fake,
            true,
            &[s("/r/dir")],
            &local.to_string_lossy(),
            &ctl(ConflictPolicy::Rename),
        )
        .unwrap();
        assert_eq!(fs::read(local.join("dir/f.txt")).unwrap(), b"F");
        assert!(!fake.has(&s("/r/dir/f.txt")));
        assert!(!fake.has(&s("/r/dir")));
        let log = fake.log.lock().unwrap().clone();
        let get = log.iter().position(|l| l.starts_with("get")).unwrap();
        let rm = log.iter().position(|l| l.starts_with("rm")).unwrap();
        assert!(get < rm, "{log:?}");
        let _ = fs::remove_dir_all(local);
    }

    #[test]
    fn same_server_move_is_one_rename_and_cross_server_copy_is_staged() {
        let fake = FakeRemote::default();
        fake.dir(&s("/a"));
        fake.dir(&s("/b"));
        fake.file(&s("/a/x.txt"), b"X");
        transfer(
            &fake,
            true,
            &[s("/a/x.txt")],
            &s("/b"),
            &ctl(ConflictPolicy::Rename),
        )
        .unwrap();
        assert!(fake.has(&s("/b/x.txt")) && !fake.has(&s("/a/x.txt")));
        assert!(
            fake.log
                .lock()
                .unwrap()
                .iter()
                .any(|l| l.starts_with("rename"))
        );

        // Copy within / across servers: download into staging, then upload.
        fake.dir("ftp://other/in");
        transfer(
            &fake,
            false,
            &[s("/b/x.txt")],
            "ftp://other/in",
            &ctl(ConflictPolicy::Rename),
        )
        .unwrap();
        assert_eq!(fake.get("ftp://other/in/x.txt"), Some(Some(b"X".to_vec())));
        assert!(fake.has(&s("/b/x.txt")));
    }

    #[test]
    fn cancel_stops_between_files_and_keeps_move_sources() {
        let local = tmp("cancel");
        fs::create_dir_all(local.join("many")).unwrap();
        for i in 0..5 {
            fs::write(local.join(format!("many/{i}.txt")), b"x").unwrap();
        }
        let fake = FakeRemote::default();
        fake.dir(&s("/c"));
        let flag = Arc::new(AtomicBool::new(false));
        *fake.cancel_after.lock().unwrap() = Some((2, Arc::clone(&flag)));
        let c = TransferControl {
            policy: ConflictPolicy::Rename,
            cancel: Some(flag),
            progress: None,
        };
        let err = transfer(
            &fake,
            true,
            &[local.join("many").to_string_lossy().into_owned()],
            &s("/c"),
            &c,
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("Cancelled"), "{err}");
        assert_eq!(*fake.transfers.lock().unwrap(), 2);
        assert_eq!(
            fs::read_dir(local.join("many")).unwrap().count(),
            5,
            "move sources intact"
        );
        let _ = fs::remove_dir_all(local);
    }

    #[test]
    fn refuses_roots_local_to_local_and_folder_into_itself() {
        let fake = FakeRemote::default();
        fake.dir(&s("/p"));
        fake.dir(&s("/p/sub"));
        assert!(
            transfer(
                &fake,
                false,
                &[s("/p")],
                &s("/p/sub"),
                &ctl(ConflictPolicy::Rename)
            )
            .is_err()
        );
        assert!(
            transfer(
                &fake,
                false,
                &[s("/")],
                "C:\\x",
                &ctl(ConflictPolicy::Rename)
            )
            .is_err()
        );
        let local = tmp("ll");
        fs::write(local.join("a"), b"").unwrap();
        assert!(
            transfer(
                &fake,
                false,
                &[local.join("a").to_string_lossy().into_owned()],
                &local.to_string_lossy(),
                &ctl(ConflictPolicy::Rename)
            )
            .is_err()
        );
        assert!(
            transfer(
                &fake,
                false,
                &[s("/missing.txt")],
                "C:\\x",
                &ctl(ConflictPolicy::Rename)
            )
            .is_err()
        );
        let _ = fs::remove_dir_all(local);
    }

    /// Live check against a real SFTP endpoint (e.g. a tailcat peer):
    /// `OWL_TEST_SFTP_URL=sftp://user@host:port/writable/dir cargo test -- --ignored live_sftp`
    #[test]
    #[ignore = "needs a reachable SFTP server in OWL_TEST_SFTP_URL"]
    fn live_sftp_round_trip() {
        let Ok(base) = std::env::var("OWL_TEST_SFTP_URL") else {
            return;
        };
        let local = tmp("live");
        fs::write(local.join("owl-live.txt"), b"owl").unwrap();
        let t = RealTransport;
        transfer(
            &t,
            false,
            &[local.join("owl-live.txt").to_string_lossy().into_owned()],
            &base,
            &ctl(ConflictPolicy::Replace),
        )
        .unwrap();
        let back = tmp("live-back");
        let url = remote::remote_child_url(&base, "owl-live.txt").unwrap();
        transfer(
            &t,
            true,
            &[url],
            &back.to_string_lossy(),
            &ctl(ConflictPolicy::Replace),
        )
        .unwrap();
        assert_eq!(fs::read(back.join("owl-live.txt")).unwrap(), b"owl");
        let _ = fs::remove_dir_all(local);
        let _ = fs::remove_dir_all(back);
    }
}
