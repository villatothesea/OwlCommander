//! Instant multi-drive filename index (decision 0061).
//!
//! A read-only, compact in-memory index of file and folder names that answers
//! `search.run` name queries in milliseconds once a root is indexed.
//!
//! Two sources feed the same [`VolumeIndex`] format:
//!
//! * **`mft-usn`** — when `\\.\X:` can be opened (elevated / permitted) on an
//!   NTFS volume, the MFT is enumerated with `FSCTL_ENUM_USN_DATA`, the USN
//!   journal position is recorded with `FSCTL_QUERY_USN_JOURNAL`, and later
//!   changes are applied incrementally with `FSCTL_READ_USN_JOURNAL`.
//! * **`fast-scan`** — the standard non-admin case (`ERROR_ACCESS_DENIED` on
//!   the volume handle), non-NTFS fixed drives and folder scopes: a
//!   multi-threaded directory traversal builds the same index in the
//!   background; watched folders are reconciled incrementally.
//!
//! The service never writes to indexed volumes and never goes through the
//! write dispatcher; its only output is its own cache under
//! `%LOCALAPPDATA%\OwlCommander\search-index-v1\`.

#![allow(unsafe_code)]

use crate::content_search::{CandidateSource, ContentFilter};
use crate::fs_provider::{
    classify_extension, format_bytes, list_windows_drives, local_path_string, normalize_local_path,
};
use crate::mft_scan::{self, MftSnapshot};
use crate::protocol::SearchHitDto;
use crate::tools::{SKIP_DIRS, SearchOptions, format_unix_short};
use anyhow::{Context as _, Result, bail};
use regex::{Regex, RegexBuilder};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::Write as _;
use std::os::windows::ffi::OsStrExt as _;
use std::os::windows::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use windows::Win32::Foundation::{CloseHandle, GENERIC_READ, HANDLE};
use windows::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAGS_AND_ATTRIBUTES,
    FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, GetFileInformationByHandle,
    GetVolumeInformationW, OPEN_EXISTING,
};
use windows::Win32::System::IO::DeviceIoControl;
use windows::core::PCWSTR;

// --- Record layout ---------------------------------------------------------

/// No parent / no entry.
pub const NONE: u32 = u32::MAX;
pub const FLAG_DIR: u16 = 1;
pub const FLAG_HIDDEN: u16 = 2;
pub const FLAG_DELETED: u16 = 4;
/// `size` / `mtime` columns hold real values (fast-scan); MFT records do not.
pub const FLAG_META: u16 = 8;

const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

/// One indexed name: 20 bytes. Paths are reconstructed from `parent`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(C)]
struct Rec {
    name_off: u32,
    fold_off: u32,
    parent: u32,
    name_len: u16,
    fold_len: u16,
    flags: u16,
    _pad: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IndexMode {
    MftUsn,
    FastScan,
}

impl IndexMode {
    pub fn as_str(self) -> &'static str {
        match self {
            IndexMode::MftUsn => "mft-usn",
            IndexMode::FastScan => "fast-scan",
        }
    }
    fn code(self) -> u8 {
        match self {
            IndexMode::MftUsn => 1,
            IndexMode::FastScan => 2,
        }
    }
    fn from_code(c: u8) -> Option<Self> {
        match c {
            1 => Some(IndexMode::MftUsn),
            2 => Some(IndexMode::FastScan),
            _ => None,
        }
    }
}

#[inline]
fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// Parent-to-child O(1) lookup index (`(parent_id, fold_hash) -> doc_id`) plus
/// adjacency lists for O(subtree) BFS tombstoning (R-100 Defenses #1 & #2).
#[derive(Default)]
struct ChildIndex {
    single: HashMap<(u32, u64), u32>,
    multi: HashMap<(u32, u64), Vec<u32>>,
    by_parent: HashMap<u32, Vec<u32>>,
}

impl ChildIndex {
    fn insert(&mut self, parent: u32, hash: u64, doc: u32) {
        self.by_parent.entry(parent).or_default().push(doc);
        let key = (parent, hash);
        if let Some(bucket) = self.multi.get_mut(&key) {
            if !bucket.contains(&doc) {
                bucket.push(doc);
            }
            return;
        }
        match self.single.entry(key) {
            std::collections::hash_map::Entry::Vacant(v) => {
                v.insert(doc);
            }
            std::collections::hash_map::Entry::Occupied(o) => {
                let first = *o.get();
                if first != doc {
                    o.remove();
                    self.multi.insert(key, vec![first, doc]);
                }
            }
        }
    }
}

/// Compact name index for one root (a drive such as `C:\` or a folder scope).
///
/// Entry `0` is always the root directory itself.
pub struct VolumeIndex {
    pub root: String,
    pub mode: IndexMode,
    arena: Vec<u8>,
    recs: Vec<Rec>,
    size: Vec<u64>,
    mtime: Vec<i64>,
    /// NTFS file reference numbers (empty for fast-scan volumes).
    frn: Vec<u64>,
    frn_map: Option<HashMap<u64, u32>>,
    pub journal_id: u64,
    pub next_usn: i64,
    pub built_at: u64,
    pub scan_ms: u64,
    pub denied_dirs: u64,
    pub fallback_reason: Option<String>,
    live: usize,
    /// Runtime-only: open volume handle for lock-free USN ticks.
    volume: Option<Arc<VolumeHandle>>,
    last_tick: Mutex<Option<Instant>>,
    pub usn_note: Option<String>,
    /// Runtime-only: `find_path` results, validated on every hit.
    path_cache: Mutex<HashMap<String, u32>>,
    /// Runtime-only: lazy `(parent, fold_hash) -> doc_id` index eliminating O(N) path scans.
    child_index: Mutex<Option<ChildIndex>>,
}

/// Bound on cached `find_path` lookups per volume.
const PATH_CACHE_MAX: usize = 4096;

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn trim_root(root: &str) -> &str {
    let t = root.trim_end_matches(['\\', '/']);
    if t.is_empty() { root } else { t }
}

impl VolumeIndex {
    pub fn new(root: &str, mode: IndexMode) -> Self {
        let root_norm = local_path_string(&normalize_local_path(root));
        let mut v = Self {
            root: root_norm.clone(),
            mode,
            arena: Vec::new(),
            recs: Vec::new(),
            size: Vec::new(),
            mtime: Vec::new(),
            frn: Vec::new(),
            frn_map: None,
            journal_id: 0,
            next_usn: 0,
            built_at: now_unix(),
            scan_ms: 0,
            denied_dirs: 0,
            fallback_reason: None,
            live: 0,
            volume: None,
            last_tick: Mutex::new(None),
            usn_note: None,
            path_cache: Mutex::new(HashMap::new()),
            child_index: Mutex::new(None),
        };
        v.push(trim_root(&root_norm), NONE, FLAG_DIR, 0, 0, 0);
        v
    }

    /// Number of live (non-deleted) entries, excluding the root.
    pub fn len(&self) -> usize {
        self.live.saturating_sub(1)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    #[inline]
    pub(crate) fn raw_record_count(&self) -> usize {
        self.recs.len()
    }

    #[inline]
    pub(crate) fn raw_flags(&self, i: usize) -> u16 {
        self.recs[i].flags
    }

    #[inline]
    pub(crate) fn raw_parent(&self, i: usize) -> u32 {
        self.recs[i].parent
    }

    #[inline]
    pub(crate) fn raw_size(&self, i: usize) -> u64 {
        self.size[i]
    }

    #[inline]
    pub(crate) fn raw_mtime(&self, i: usize) -> i64 {
        self.mtime[i]
    }

    /// Append one entry and return its index.
    pub fn push(
        &mut self,
        name: &str,
        parent: u32,
        flags: u16,
        size: u64,
        mtime: i64,
        frn: u64,
    ) -> u32 {
        let idx = self.recs.len() as u32;
        let (name_off, name_len, fold_off, fold_len) = self.store_name(name);
        self.recs.push(Rec {
            name_off,
            fold_off,
            parent,
            name_len,
            fold_len,
            flags,
            _pad: 0,
        });
        self.size.push(size);
        self.mtime.push(mtime);
        if self.mode == IndexMode::MftUsn {
            self.frn.push(frn);
            if let Some(map) = self.frn_map.as_mut() {
                map.insert(frn, idx);
            }
        }
        if flags & FLAG_DELETED == 0 {
            self.live += 1;
            if parent != NONE
                && let Ok(mut ci_guard) = self.child_index.lock()
                && let Some(ci) = ci_guard.as_mut()
            {
                let h =
                    fnv1a_64(&self.arena[fold_off as usize..fold_off as usize + fold_len as usize]);
                ci.insert(parent, h, idx);
            }
        }
        idx
    }

    fn invalidate_child_index(&self) {
        if let Ok(mut ci) = self.child_index.lock() {
            *ci = None;
        }
    }

    fn store_name(&mut self, name: &str) -> (u32, u16, u32, u16) {
        let name = if name.len() > u16::MAX as usize {
            &name[..name.floor_char_boundary(u16::MAX as usize)]
        } else {
            name
        };
        let name_off = self.arena.len() as u32;
        self.arena.extend_from_slice(name.as_bytes());
        let needs_fold = if name.is_ascii() {
            name.bytes().any(|b| b.is_ascii_uppercase())
        } else {
            name.chars().any(|c| c.is_uppercase())
        };
        if !needs_fold {
            return (name_off, name.len() as u16, name_off, name.len() as u16);
        }
        let fold = name.to_lowercase();
        let fold = &fold[..fold.floor_char_boundary(u16::MAX as usize)];
        let fold_off = self.arena.len() as u32;
        self.arena.extend_from_slice(fold.as_bytes());
        (name_off, name.len() as u16, fold_off, fold.len() as u16)
    }

    fn rename(&mut self, idx: u32, name: &str) {
        let (no, nl, fo, fl) = self.store_name(name);
        let r = &mut self.recs[idx as usize];
        r.name_off = no;
        r.name_len = nl;
        r.fold_off = fo;
        r.fold_len = fl;
        self.invalidate_child_index();
    }

    fn mark_deleted(&mut self, idx: u32) {
        let r = &mut self.recs[idx as usize];
        if r.flags & FLAG_DELETED == 0 {
            r.flags |= FLAG_DELETED;
            self.live = self.live.saturating_sub(1);
        }
    }

    fn name_bytes(&self, r: &Rec) -> &[u8] {
        &self.arena[r.name_off as usize..r.name_off as usize + r.name_len as usize]
    }

    fn fold_bytes(&self, r: &Rec) -> &[u8] {
        &self.arena[r.fold_off as usize..r.fold_off as usize + r.fold_len as usize]
    }

    pub fn name(&self, idx: u32) -> &str {
        std::str::from_utf8(self.name_bytes(&self.recs[idx as usize])).unwrap_or("")
    }

    fn fold(&self, idx: u32) -> &str {
        std::str::from_utf8(self.fold_bytes(&self.recs[idx as usize])).unwrap_or("")
    }

    pub fn is_dir(&self, idx: u32) -> bool {
        self.recs[idx as usize].flags & FLAG_DIR != 0
    }

    /// Reconstruct the absolute path of `idx` from the parent chain.
    pub fn path_of(&self, idx: u32) -> String {
        if idx == 0 {
            return self.root.clone();
        }
        let mut parts: Vec<u32> = Vec::with_capacity(16);
        let mut cur = idx;
        let mut guard = 0;
        while cur != 0 && cur != NONE && (cur as usize) < self.recs.len() && guard < 512 {
            parts.push(cur);
            cur = self.recs[cur as usize].parent;
            guard += 1;
        }
        let mut s = String::with_capacity(self.root.len() + parts.len() * 16);
        s.push_str(trim_root(&self.root));
        for p in parts.iter().rev() {
            s.push('\\');
            s.push_str(self.name(*p));
        }
        s
    }

    /// True if `ancestor` lies on the parent chain of `idx` (or equals it).
    fn is_within(&self, idx: u32, ancestor: u32) -> bool {
        if ancestor == 0 {
            return true;
        }
        let mut cur = idx;
        let mut guard = 0;
        while cur != NONE && (cur as usize) < self.recs.len() && guard < 512 {
            if cur == ancestor {
                return true;
            }
            if cur == 0 {
                return false;
            }
            cur = self.recs[cur as usize].parent;
            guard += 1;
        }
        false
    }

    /// Resolve an absolute directory path under this root to its entry index.
    ///
    /// Search scopes repeat on every keystroke, so resolved paths are cached;
    /// a cached entry is re-validated (alive, same reconstructed path) before
    /// use, which makes renames / deletes / reuse of the slot safe.
    pub fn find_path(&self, path: &str) -> Option<u32> {
        let norm = local_path_string(&normalize_local_path(path));
        let low = norm.to_lowercase();
        let key = trim_root(&low).to_string();
        let cached = self
            .path_cache
            .lock()
            .ok()
            .and_then(|c| c.get(&key).copied());
        if let Some(idx) = cached {
            if (idx as usize) < self.recs.len()
                && self.recs[idx as usize].flags & FLAG_DELETED == 0
                && self.path_of(idx).to_lowercase() == key
            {
                return Some(idx);
            }
            if let Ok(mut c) = self.path_cache.lock() {
                c.remove(&key);
            }
        }
        let found = self.find_path_indexed(&low)?;
        if found != 0
            && let Ok(mut c) = self.path_cache.lock()
        {
            if c.len() >= PATH_CACHE_MAX {
                c.clear();
            }
            c.insert(key, found);
        }
        Some(found)
    }

    fn build_child_index(&self) -> ChildIndex {
        let mut ci = ChildIndex {
            single: HashMap::with_capacity(self.live),
            multi: HashMap::new(),
            by_parent: HashMap::new(),
        };
        for (i, r) in self.recs.iter().enumerate().skip(1) {
            if r.flags & FLAG_DELETED != 0 || r.parent == NONE {
                continue;
            }
            let h = fnv1a_64(self.fold_bytes(r));
            ci.insert(r.parent, h, i as u32);
        }
        ci
    }

    /// O(depth) component-by-component lookup via `(parent, fold_hash) -> doc_id` index
    /// (zero O(N) full-table scan).
    fn find_path_indexed(&self, low: &str) -> Option<u32> {
        let root_t = trim_root(&self.root).to_lowercase();
        let rest = low.strip_prefix(&root_t)?;
        let rest = rest.trim_matches('\\');
        if rest.is_empty() {
            return Some(0);
        }
        let mut ci_guard = self.child_index.lock().ok()?;
        let ci = ci_guard.get_or_insert_with(|| self.build_child_index());

        let mut cur = 0u32;
        for comp in rest.split('\\').filter(|c| !c.is_empty()) {
            let key = (cur, fnv1a_64(comp.as_bytes()));
            let mut next = None;
            if let Some(&cand) = ci.single.get(&key) {
                let r = &self.recs[cand as usize];
                if r.flags & FLAG_DELETED == 0
                    && r.parent == cur
                    && self.fold_bytes(r) == comp.as_bytes()
                {
                    next = Some(cand);
                }
            } else if let Some(bucket) = ci.multi.get(&key) {
                for &cand in bucket {
                    let r = &self.recs[cand as usize];
                    if r.flags & FLAG_DELETED == 0
                        && r.parent == cur
                        && self.fold_bytes(r) == comp.as_bytes()
                    {
                        next = Some(cand);
                        break;
                    }
                }
            }
            cur = next?;
        }
        Some(cur)
    }

    fn ensure_frn_map(&mut self) {
        if self.frn_map.is_some() || self.mode != IndexMode::MftUsn {
            return;
        }
        let mut map = HashMap::with_capacity(self.frn.len());
        for (i, f) in self.frn.iter().enumerate() {
            if self.recs[i].flags & FLAG_DELETED == 0 {
                map.insert(*f, i as u32);
            }
        }
        self.frn_map = Some(map);
    }

    /// Tombstone every live descendant of a deleted directory in O(subtree) via BFS
    /// over the `by_parent` adjacency list (eliminates O(depth * N) full-volume loops).
    fn tombstone_descendants(&mut self, dir: u32) {
        if (dir as usize) >= self.recs.len() {
            return;
        }
        // Build or reuse the parent -> children adjacency list once, then walk ONLY `dir`'s subtree.
        let to_delete: Vec<u32> = {
            let mut ci_guard = self.child_index.lock().unwrap_or_else(|p| p.into_inner());
            let ci = ci_guard.get_or_insert_with(|| self.build_child_index());
            let mut out = Vec::new();
            let mut visited: HashSet<u32> = HashSet::new();
            let mut queue: VecDeque<u32> = VecDeque::new();
            visited.insert(dir);
            queue.push_back(dir);
            while let Some(cur) = queue.pop_front() {
                out.push(cur);
                if let Some(children) = ci.by_parent.get(&cur) {
                    for &c in children {
                        if (c as usize) < self.recs.len()
                            && self.recs[c as usize].flags & FLAG_DELETED == 0
                            && self.recs[c as usize].parent == cur
                            && visited.insert(c)
                        {
                            queue.push_back(c);
                        }
                    }
                }
            }
            out
        };
        for id in to_delete {
            self.mark_deleted(id);
        }
    }
}

// --- Query -----------------------------------------------------------------

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum KindFilter {
    #[default]
    Any,
    Files,
    Dirs,
}

/// A compiled filename query.
#[derive(Clone, Debug, Default)]
pub struct IndexQuery {
    pub tokens: Vec<String>,
    pub case_sensitive: bool,
    pub regex: Option<Regex>,
    pub exts: Vec<String>,
    pub min_size: Option<u64>,
    pub max_size: Option<u64>,
    pub modified_after: Option<i64>,
    pub kind: KindFilter,
    pub max_hits: usize,
    /// `*` lists everything (walker parity); an empty query matches nothing.
    pub match_all: bool,
}

impl IndexQuery {
    pub fn from_options(opts: &SearchOptions) -> Result<Self> {
        let q = opts.query.trim();
        let wildcard = q.is_empty() || q == "*";
        let regex = if !wildcard && opts.use_regex {
            Some(
                RegexBuilder::new(q)
                    .case_insensitive(!opts.case_sensitive)
                    .build()?,
            )
        } else {
            None
        };
        let tokens = if wildcard || regex.is_some() {
            Vec::new()
        } else if opts.case_sensitive {
            q.split_whitespace().map(String::from).collect()
        } else {
            q.to_lowercase()
                .split_whitespace()
                .map(String::from)
                .collect()
        };
        let exts = opts
            .extensions
            .iter()
            .map(|s| {
                s.trim()
                    .trim_start_matches("*.")
                    .trim_start_matches('.')
                    .to_lowercase()
            })
            .filter(|s| !s.is_empty() && s != "*")
            .collect();
        let modified_after = opts
            .modified_within_days
            .map(|d| now_unix() as i64 - (d.saturating_mul(86_400)) as i64);
        Ok(Self {
            tokens,
            case_sensitive: opts.case_sensitive,
            regex,
            exts,
            min_size: opts.min_size_bytes,
            max_size: opts.max_size_bytes,
            modified_after,
            kind: KindFilter::Any,
            max_hits: opts.max_hits.clamp(1, 2000),
            match_all: q == "*",
        })
    }

    pub(crate) fn has_meta_filter(&self) -> bool {
        self.min_size.is_some() || self.max_size.is_some() || self.modified_after.is_some()
    }

    pub(crate) fn is_empty_query(&self) -> bool {
        !self.match_all
            && self.tokens.is_empty()
            && self.regex.is_none()
            && self.exts.is_empty()
            && !self.has_meta_filter()
    }
}

/// Byte substring test tuned for short names (no searcher setup cost).
#[inline]
fn contains_bytes(hay: &[u8], needle: &[u8]) -> bool {
    let n = needle.len();
    if n == 0 {
        return true;
    }
    if n > hay.len() {
        return false;
    }
    let first = needle[0];
    let last = hay.len() - n;
    let mut i = 0;
    while i <= last {
        if hay[i] == first && &hay[i..i + n] == needle {
            return true;
        }
        i += 1;
    }
    false
}

#[derive(Clone, Copy)]
enum MetaCheck {
    Pass,
    Fail,
    /// Metadata unknown (MFT record): verify with a `stat` after the scan.
    Deferred,
}

impl VolumeIndex {
    #[inline]
    fn match_rec(&self, i: usize, q: &IndexQuery, tok_bytes: &[&[u8]]) -> Option<MetaCheck> {
        let r = &self.recs[i];
        if r.flags & FLAG_DELETED != 0 {
            return None;
        }
        let is_dir = r.flags & FLAG_DIR != 0;
        match q.kind {
            KindFilter::Files if is_dir => return None,
            KindFilter::Dirs if !is_dir => return None,
            _ => {}
        }
        if (!q.exts.is_empty() || q.min_size.is_some() || q.max_size.is_some()) && is_dir {
            return None;
        }
        let hay = if q.case_sensitive {
            self.name_bytes(r)
        } else {
            self.fold_bytes(r)
        };
        for t in tok_bytes {
            if !contains_bytes(hay, t) {
                return None;
            }
        }
        if !q.exts.is_empty() {
            let fold = self.fold_bytes(r);
            let dot = fold.iter().rposition(|b| *b == b'.')?;
            let ext = &fold[dot + 1..];
            if !q.exts.iter().any(|e| e.as_bytes() == ext) {
                return None;
            }
        }
        if let Some(rx) = &q.regex {
            let name = std::str::from_utf8(self.name_bytes(r)).ok()?;
            if !rx.is_match(name) {
                return None;
            }
        }
        if !q.has_meta_filter() {
            return Some(MetaCheck::Pass);
        }
        if r.flags & FLAG_META == 0 {
            return Some(MetaCheck::Deferred);
        }
        Some(meta_passes(q, self.size[i], self.mtime[i], is_dir))
    }

    /// Scan the index and return matching entry indices (bounded).
    ///
    /// Returns `(hits, truncated)`. `scope` restricts to descendants of an
    /// entry; `limit` bounds the candidate set for early exit.
    pub fn query(
        &self,
        q: &IndexQuery,
        scope: u32,
        limit: usize,
        cancel: &AtomicBool,
    ) -> (Vec<(u32, bool)>, bool) {
        let n = self.recs.len();
        if n <= 1 || q.is_empty_query() {
            return (Vec::new(), false);
        }
        let tok_bytes: Vec<&[u8]> = q.tokens.iter().map(|t| t.as_bytes()).collect();
        let found = AtomicUsize::new(0);
        let truncated = AtomicBool::new(false);
        let threads = if n < 60_000 {
            1
        } else {
            std::thread::available_parallelism()
                .map(|p| p.get().clamp(2, 16))
                .unwrap_or(4)
        };
        let chunk = n.div_ceil(threads);
        let scan = |start: usize, end: usize| -> Vec<(u32, bool)> {
            let mut out = Vec::new();
            let mut i = start.max(1);
            while i < end {
                if (i & 0xfff) == 0
                    && (cancel.load(Ordering::Relaxed) || found.load(Ordering::Relaxed) >= limit)
                {
                    if found.load(Ordering::Relaxed) >= limit {
                        truncated.store(true, Ordering::Relaxed);
                    }
                    break;
                }
                if let Some(mc) = self.match_rec(i, q, &tok_bytes)
                    && !matches!(mc, MetaCheck::Fail)
                    && (scope == 0 || self.is_within(i as u32, scope))
                {
                    if found.fetch_add(1, Ordering::Relaxed) >= limit {
                        truncated.store(true, Ordering::Relaxed);
                        break;
                    }
                    out.push((i as u32, matches!(mc, MetaCheck::Deferred)));
                }
                i += 1;
            }
            out
        };
        let mut hits: Vec<(u32, bool)> = if threads == 1 {
            scan(0, n)
        } else {
            std::thread::scope(|s| {
                let handles: Vec<_> = (0..threads)
                    .map(|t| {
                        let start = t * chunk;
                        let end = ((t + 1) * chunk).min(n);
                        let scan = &scan;
                        s.spawn(move || scan(start, end))
                    })
                    .collect();
                handles
                    .into_iter()
                    .flat_map(|h| h.join().unwrap_or_default())
                    .collect()
            })
        };
        if hits.len() > limit {
            hits.truncate(limit);
            truncated.store(true, Ordering::Relaxed);
        }
        (hits, truncated.load(Ordering::Relaxed))
    }

    /// Rank key: exact name 0, prefix 1, substring 2; then shorter names.
    fn rank(&self, idx: u32, q: &IndexQuery) -> (u8, u16, u32) {
        let r = &self.recs[idx as usize];
        let hay = if q.case_sensitive {
            self.name_bytes(r)
        } else {
            self.fold_bytes(r)
        };
        let score = match q.tokens.first() {
            Some(t) if q.tokens.len() == 1 && hay == t.as_bytes() => 0,
            Some(t) if hay.starts_with(t.as_bytes()) => 1,
            _ => 2,
        };
        (score, r.name_len, idx)
    }

    fn hit_dto(&self, idx: u32) -> SearchHitDto {
        let r = self.recs[idx as usize];
        let is_dir = r.flags & FLAG_DIR != 0;
        let name = self.name(idx).to_string();
        let path = self.path_of(idx);
        let dir_path = if r.parent == 0 || r.parent == NONE {
            self.root.clone()
        } else {
            self.path_of(r.parent)
        };
        let (size, mtime) = if r.flags & FLAG_META != 0 {
            (self.size[idx as usize], Some(self.mtime[idx as usize]))
        } else {
            match fs::symlink_metadata(&path) {
                Ok(m) => (if is_dir { 0 } else { m.len() }, meta_mtime(&m)),
                Err(_) => (0, None),
            }
        };
        let (_, type_label, _, _) = classify_extension(&name, is_dir);
        SearchHitDto {
            name,
            path,
            dir_path,
            is_dir,
            size_bytes: size,
            size_label: if is_dir {
                "—".into()
            } else {
                format_bytes(size).into()
            },
            type_label: type_label.into(),
            modified: mtime
                .filter(|t| *t > 0)
                .map(|t| format_unix_short(t as u64).into()),
            line: None,
            group: None,
        }
    }
}

fn meta_passes(q: &IndexQuery, size: u64, mtime: i64, is_dir: bool) -> MetaCheck {
    if !is_dir && (q.min_size.is_some_and(|m| size < m) || q.max_size.is_some_and(|m| size > m)) {
        return MetaCheck::Fail;
    }
    if q.modified_after.is_some_and(|c| mtime < c) {
        return MetaCheck::Fail;
    }
    MetaCheck::Pass
}

fn meta_mtime(m: &fs::Metadata) -> Option<i64> {
    filetime_to_unix(m.last_write_time())
}

fn filetime_to_unix(ft: u64) -> Option<i64> {
    if ft == 0 {
        return None;
    }
    Some((ft / 10_000_000) as i64 - 11_644_473_600)
}

/// Run `q` over `vol` and materialise ranked hits.
pub fn query_hits(
    vol: &VolumeIndex,
    q: &IndexQuery,
    scope: u32,
    cancel: &AtomicBool,
) -> (Vec<SearchHitDto>, bool) {
    let limit = (q.max_hits * 4).clamp(q.max_hits, 8000);
    let (mut cand, mut truncated) = vol.query(q, scope, limit, cancel);
    cand.sort_by_key(|(i, _)| vol.rank(*i, q));
    let mut out = Vec::with_capacity(q.max_hits.min(cand.len()));
    for (idx, deferred) in cand {
        if out.len() >= q.max_hits {
            truncated = true;
            break;
        }
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        if deferred {
            let path = vol.path_of(idx);
            let Ok(m) = fs::symlink_metadata(&path) else {
                continue;
            };
            let mt = meta_mtime(&m).unwrap_or(0);
            if matches!(meta_passes(q, m.len(), mt, m.is_dir()), MetaCheck::Fail) {
                continue;
            }
        }
        out.push(vol.hit_dto(idx));
    }
    (out, truncated)
}

// --- Persistence -----------------------------------------------------------

const MAGIC: &[u8; 8] = b"OWLIDX01";
const FORMAT_VERSION: u32 = 1;

fn put_u16(b: &mut Vec<u8>, v: u16) {
    b.extend_from_slice(&v.to_le_bytes());
}
fn put_u32(b: &mut Vec<u8>, v: u32) {
    b.extend_from_slice(&v.to_le_bytes());
}
fn put_u64(b: &mut Vec<u8>, v: u64) {
    b.extend_from_slice(&v.to_le_bytes());
}
fn put_str(b: &mut Vec<u8>, s: &str) {
    put_u32(b, s.len() as u32);
    b.extend_from_slice(s.as_bytes());
}

struct Cursor<'a> {
    b: &'a [u8],
    pos: usize,
}

impl<'a> Cursor<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self.pos.checked_add(n).context("index file overflow")?;
        if end > self.b.len() {
            bail!("index file truncated");
        }
        let s = &self.b[self.pos..end];
        self.pos = end;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16> {
        Ok(u16::from_le_bytes(self.take(2)?.try_into()?))
    }
    fn u32(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into()?))
    }
    fn u64(&mut self) -> Result<u64> {
        Ok(u64::from_le_bytes(self.take(8)?.try_into()?))
    }
    fn string(&mut self) -> Result<String> {
        let n = self.u32()? as usize;
        Ok(String::from_utf8(self.take(n)?.to_vec())?)
    }
}

impl VolumeIndex {
    /// Serialise to the compact binary format (decision 0061 §4).
    pub fn to_bytes(&self) -> Vec<u8> {
        let n = self.recs.len();
        let mut b = Vec::with_capacity(64 + self.arena.len() + n * 40);
        b.extend_from_slice(MAGIC);
        put_u32(&mut b, FORMAT_VERSION);
        b.push(self.mode.code());
        put_str(&mut b, &self.root);
        put_u64(&mut b, self.journal_id);
        put_u64(&mut b, self.next_usn as u64);
        put_u64(&mut b, self.built_at);
        put_u64(&mut b, self.scan_ms);
        put_u64(&mut b, self.denied_dirs);
        put_str(&mut b, self.fallback_reason.as_deref().unwrap_or(""));
        put_u64(&mut b, self.live as u64);
        put_u64(&mut b, n as u64);
        put_u64(&mut b, self.arena.len() as u64);
        b.extend_from_slice(&self.arena);
        for r in &self.recs {
            put_u32(&mut b, r.name_off);
            put_u32(&mut b, r.fold_off);
            put_u32(&mut b, r.parent);
            put_u16(&mut b, r.name_len);
            put_u16(&mut b, r.fold_len);
            put_u16(&mut b, r.flags);
        }
        for s in &self.size {
            put_u64(&mut b, *s);
        }
        for m in &self.mtime {
            put_u64(&mut b, *m as u64);
        }
        put_u64(&mut b, self.frn.len() as u64);
        for f in &self.frn {
            put_u64(&mut b, *f);
        }
        let crc = crc32fast::hash(&b);
        put_u32(&mut b, crc);
        b
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self> {
        if bytes.len() < MAGIC.len() + 8 || &bytes[..MAGIC.len()] != MAGIC {
            bail!("not an OwlCommander search index");
        }
        let (body, crc_bytes) = bytes.split_at(bytes.len() - 4);
        let crc = u32::from_le_bytes(crc_bytes.try_into()?);
        if crc32fast::hash(body) != crc {
            bail!("search index checksum mismatch");
        }
        let mut c = Cursor {
            b: body,
            pos: MAGIC.len(),
        };
        if c.u32()? != FORMAT_VERSION {
            bail!("unsupported search index version");
        }
        let mode = IndexMode::from_code(c.u8()?).context("bad index mode")?;
        let root = c.string()?;
        let journal_id = c.u64()?;
        let next_usn = c.u64()? as i64;
        let built_at = c.u64()?;
        let scan_ms = c.u64()?;
        let denied_dirs = c.u64()?;
        let fallback = c.string()?;
        let live = c.u64()? as usize;
        let n = c.u64()? as usize;
        let arena_len = c.u64()? as usize;
        let arena = c.take(arena_len)?.to_vec();
        if n.checked_mul(18).is_none_or(|need| need > body.len()) {
            bail!("index record count out of range");
        }
        let mut recs = Vec::with_capacity(n);
        for _ in 0..n {
            let r = Rec {
                name_off: c.u32()?,
                fold_off: c.u32()?,
                parent: c.u32()?,
                name_len: c.u16()?,
                fold_len: c.u16()?,
                flags: c.u16()?,
                _pad: 0,
            };
            if r.name_off as usize + r.name_len as usize > arena.len()
                || r.fold_off as usize + r.fold_len as usize > arena.len()
                || (r.parent != NONE && r.parent as usize >= n)
            {
                bail!("index record out of bounds");
            }
            recs.push(r);
        }
        let mut size = Vec::with_capacity(n);
        for _ in 0..n {
            size.push(c.u64()?);
        }
        let mut mtime = Vec::with_capacity(n);
        for _ in 0..n {
            mtime.push(c.u64()? as i64);
        }
        let frn_n = c.u64()? as usize;
        if frn_n != 0 && frn_n != n {
            bail!("index frn column length mismatch");
        }
        let mut frn = Vec::with_capacity(frn_n);
        for _ in 0..frn_n {
            frn.push(c.u64()?);
        }
        Ok(Self {
            root,
            mode,
            arena,
            recs,
            size,
            mtime,
            frn,
            frn_map: None,
            journal_id,
            next_usn,
            built_at,
            scan_ms,
            denied_dirs,
            fallback_reason: (!fallback.is_empty()).then_some(fallback),
            live,
            volume: None,
            last_tick: Mutex::new(None),
            usn_note: None,
            path_cache: Mutex::new(HashMap::new()),
            child_index: Mutex::new(None),
        })
    }

    pub fn save(&self, dir: &Path) -> Result<PathBuf> {
        fs::create_dir_all(dir)
            .with_context(|| format!("create search index dir {}", dir.display()))?;
        let path = dir.join(index_file_name(&self.root));
        let tmp = path.with_extension("tmp");
        {
            let mut f = fs::File::create(&tmp)?;
            f.write_all(&self.to_bytes())?;
            f.sync_all().ok();
        }
        fs::rename(&tmp, &path)?;
        Ok(path)
    }

    pub fn load(path: &Path) -> Result<Self> {
        let bytes = fs::read(path)?;
        Self::from_bytes(&bytes)
    }
}

pub fn index_file_name(root: &str) -> String {
    format!(
        "idx-{:08x}.bin",
        crc32fast::hash(root.to_lowercase().as_bytes())
    )
}

/// `%LOCALAPPDATA%\OwlCommander\search-index-v1` (portable: `Data\search-index-v1`).
pub fn default_index_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("OWL_SEARCH_INDEX_DIR")
        && !dir.trim().is_empty()
    {
        return PathBuf::from(dir);
    }
    crate::data_paths::cache_dir().join("search-index-v1")
}

// --- Fast-scan builder (non-elevated fallback) -----------------------------

struct ChildInfo {
    name: String,
    flags: u16,
    size: u64,
    mtime: i64,
    recurse: bool,
}

fn read_children(dir: &Path) -> std::io::Result<Vec<ChildInfo>> {
    let mut out = Vec::new();
    for ent in fs::read_dir(dir)?.flatten() {
        let Ok(meta) = ent.metadata() else { continue };
        let attrs = meta.file_attributes();
        let is_dir = attrs & FILE_ATTRIBUTE_DIRECTORY != 0;
        let name = ent.file_name().to_string_lossy().into_owned();
        let mut flags = FLAG_META;
        if is_dir {
            flags |= FLAG_DIR;
        }
        if attrs & FILE_ATTRIBUTE_HIDDEN != 0 {
            flags |= FLAG_HIDDEN;
        }
        let skip = is_dir && SKIP_DIRS.contains(&name.to_ascii_lowercase().as_str());
        if skip {
            continue;
        }
        out.push(ChildInfo {
            recurse: is_dir && attrs & FILE_ATTRIBUTE_REPARSE_POINT == 0,
            size: if is_dir { 0 } else { meta.len() },
            mtime: meta_mtime(&meta).unwrap_or(0),
            name,
            flags,
        });
    }
    Ok(out)
}

struct ScanQueue {
    jobs: VecDeque<(PathBuf, u32)>,
    active: usize,
}

/// Build a fast-scan index of `root` with parallel directory traversal.
///
/// `progress(indexed)` is called about four times per second from the calling
/// thread. Returns `Err` if cancelled or the root cannot be read.
pub fn fast_scan(
    root: &str,
    cancel: &AtomicBool,
    progress: &dyn Fn(u64),
    reason: Option<String>,
) -> Result<VolumeIndex> {
    let started = Instant::now();
    let root_path = normalize_local_path(root);
    fs::read_dir(&root_path).with_context(|| format!("Cannot read {}", root_path.display()))?;
    let mut vol = VolumeIndex::new(&local_path_string(&root_path), IndexMode::FastScan);
    vol.fallback_reason = reason;
    let builder = Mutex::new(vol);
    let queue = Mutex::new(ScanQueue {
        jobs: VecDeque::from([(root_path, 0u32)]),
        active: 0,
    });
    let cv = Condvar::new();
    let indexed = AtomicU64::new(0);
    let denied = AtomicU64::new(0);
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 8))
        .unwrap_or(4);
    let background = LOW_PRIORITY.with(|l| l.get());

    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| {
                if background {
                    enter_background_mode();
                }
                loop {
                    let job = {
                        let mut q = queue.lock().unwrap_or_else(|p| p.into_inner());
                        loop {
                            if cancel.load(Ordering::Relaxed) {
                                q.jobs.clear();
                                cv.notify_all();
                                break None;
                            }
                            if let Some(j) = q.jobs.pop_front() {
                                q.active += 1;
                                break Some(j);
                            }
                            if q.active == 0 {
                                cv.notify_all();
                                break None;
                            }
                            q = cv
                                .wait_timeout(q, Duration::from_millis(50))
                                .map(|(g, _)| g)
                                .unwrap_or_else(|p| p.into_inner().0);
                        }
                    };
                    let Some((dir, dir_idx)) = job else { break };
                    let children = match read_children(&dir) {
                        Ok(c) => c,
                        Err(_) => {
                            denied.fetch_add(1, Ordering::Relaxed);
                            Vec::new()
                        }
                    };
                    let mut subdirs = Vec::new();
                    {
                        let mut b = builder.lock().unwrap_or_else(|p| p.into_inner());
                        for c in &children {
                            let idx = b.push(&c.name, dir_idx, c.flags, c.size, c.mtime, 0);
                            if c.recurse {
                                subdirs.push((dir.join(&c.name), idx));
                            }
                        }
                    }
                    indexed.fetch_add(children.len() as u64, Ordering::Relaxed);
                    let mut q = queue.lock().unwrap_or_else(|p| p.into_inner());
                    let added = subdirs.len();
                    q.jobs.extend(subdirs);
                    q.active -= 1;
                    if (q.jobs.is_empty() && q.active == 0) || added > 1 {
                        cv.notify_all();
                    } else if added == 1 {
                        cv.notify_one();
                    }
                }
            });
        }
        // Progress reporter on the calling thread.
        loop {
            let done = {
                let q = queue.lock().unwrap_or_else(|p| p.into_inner());
                (q.jobs.is_empty() && q.active == 0) || cancel.load(Ordering::Relaxed)
            };
            if done {
                break;
            }
            progress(indexed.load(Ordering::Relaxed));
            std::thread::sleep(Duration::from_millis(250));
        }
    });

    if cancel.load(Ordering::Relaxed) {
        bail!("index build cancelled");
    }
    let mut vol = builder.into_inner().unwrap_or_else(|p| p.into_inner());
    vol.denied_dirs = denied.load(Ordering::Relaxed);
    vol.scan_ms = started.elapsed().as_millis() as u64;
    vol.built_at = now_unix();
    progress(vol.len() as u64);
    Ok(vol)
}

impl VolumeIndex {
    /// Reconcile one directory's direct children with the filesystem
    /// (fast-scan incremental update for watched folders).
    ///
    /// Returns the number of changed entries.
    pub fn refresh_dir(&mut self, dir_path: &str) -> usize {
        let Some(dir_idx) = self.find_path(dir_path) else {
            return 0;
        };
        let Ok(children) = read_children(&normalize_local_path(dir_path)) else {
            return 0;
        };
        let mut existing: HashMap<String, u32> = HashMap::new();
        for (i, r) in self.recs.iter().enumerate().skip(1) {
            if r.parent == dir_idx && r.flags & FLAG_DELETED == 0 {
                existing.insert(self.name(i as u32).to_string(), i as u32);
            }
        }
        let mut changed = 0;
        for c in children {
            if let Some(idx) = existing.remove(&c.name) {
                let i = idx as usize;
                if self.size[i] != c.size
                    || self.mtime[i] != c.mtime
                    || self.recs[i].flags != c.flags
                {
                    self.size[i] = c.size;
                    self.mtime[i] = c.mtime;
                    self.recs[i].flags = c.flags;
                    changed += 1;
                }
            } else {
                let idx = self.push(&c.name, dir_idx, c.flags, c.size, c.mtime, 0);
                changed += 1;
                if c.recurse {
                    changed += self.scan_new_subtree(idx, &Path::new(dir_path).join(&c.name));
                }
            }
        }
        for (_, idx) in existing {
            if self.is_dir(idx) {
                self.tombstone_descendants(idx);
            } else {
                self.mark_deleted(idx);
            }
            changed += 1;
        }
        changed
    }

    /// Index a newly-created folder (bounded, depth-first).
    fn scan_new_subtree(&mut self, idx: u32, path: &Path) -> usize {
        const CAP: usize = 20_000;
        let mut added = 0;
        let mut stack = vec![(path.to_path_buf(), idx)];
        while let Some((dir, di)) = stack.pop() {
            let Ok(children) = read_children(&dir) else {
                continue;
            };
            for c in children {
                let ci = self.push(&c.name, di, c.flags, c.size, c.mtime, 0);
                added += 1;
                if c.recurse {
                    stack.push((dir.join(&c.name), ci));
                }
                if added >= CAP {
                    return added;
                }
            }
        }
        added
    }
}

// --- NTFS MFT + USN journal fast path --------------------------------------

const FSCTL_ENUM_USN_DATA: u32 = 0x0009_00b3;
const FSCTL_QUERY_USN_JOURNAL: u32 = 0x0009_00f4;
const FSCTL_READ_USN_JOURNAL: u32 = 0x0009_00bb;

const USN_REASON_FILE_CREATE: u32 = 0x0000_0100;
const USN_REASON_FILE_DELETE: u32 = 0x0000_0200;
const USN_REASON_RENAME_OLD_NAME: u32 = 0x0000_1000;

const HR_ACCESS_DENIED: u32 = 0x8007_0005;
const HR_HANDLE_EOF: u32 = 0x8007_0026;
const HR_JOURNAL_DELETE_IN_PROGRESS: u32 = 0x8007_049A;
const HR_JOURNAL_NOT_ACTIVE: u32 = 0x8007_049B;
const HR_JOURNAL_ENTRY_DELETED: u32 = 0x8007_049D;

/// `MFT_ENUM_DATA_V0`.
#[repr(C)]
struct MftEnumDataV0 {
    start_file_reference_number: u64,
    low_usn: i64,
    high_usn: i64,
}

/// `READ_USN_JOURNAL_DATA_V0`.
#[repr(C)]
struct ReadUsnJournalDataV0 {
    start_usn: i64,
    reason_mask: u32,
    return_only_on_close: u32,
    timeout: u64,
    bytes_to_wait_for: u64,
    usn_journal_id: u64,
}

/// Parsed `USN_JOURNAL_DATA_V0`.
#[derive(Clone, Copy, Debug, Default)]
pub struct UsnJournalInfo {
    pub journal_id: u64,
    pub first_usn: i64,
    pub next_usn: i64,
}

/// One parsed `USN_RECORD_V2` / `V3`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UsnRecord {
    pub frn: u64,
    pub parent_frn: u64,
    pub usn: i64,
    pub reason: u32,
    pub attributes: u32,
    pub name: String,
}

fn le_u16(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}
fn le_u32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}
fn le_u64(b: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_le_bytes(b.get(at..at + 8)?.try_into().ok()?))
}

/// Parse a packed sequence of USN records (safe, bounds-checked).
pub fn parse_usn_records(buf: &[u8]) -> Vec<UsnRecord> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos + 8 <= buf.len() {
        let Some(len) = le_u32(buf, pos).map(|l| l as usize) else {
            break;
        };
        if len < 8 || pos + len > buf.len() {
            break;
        }
        let rec = &buf[pos..pos + len];
        let major = le_u16(rec, 4).unwrap_or(0);
        let parsed = match major {
            2 => (|| {
                let frn = le_u64(rec, 8)?;
                let parent = le_u64(rec, 16)?;
                let usn = le_u64(rec, 24)? as i64;
                let reason = le_u32(rec, 40)?;
                let attrs = le_u32(rec, 52)?;
                let name_len = le_u16(rec, 56)? as usize;
                let name_off = le_u16(rec, 58)? as usize;
                Some((frn, parent, usn, reason, attrs, name_off, name_len))
            })(),
            3 => (|| {
                // 128-bit FILE_ID_128: NTFS uses the low 64 bits.
                let frn = le_u64(rec, 8)?;
                let parent = le_u64(rec, 24)?;
                let usn = le_u64(rec, 40)? as i64;
                let reason = le_u32(rec, 56)?;
                let attrs = le_u32(rec, 68)?;
                let name_len = le_u16(rec, 72)? as usize;
                let name_off = le_u16(rec, 74)? as usize;
                Some((frn, parent, usn, reason, attrs, name_off, name_len))
            })(),
            _ => None,
        };
        if let Some((frn, parent_frn, usn, reason, attributes, off, nlen)) = parsed
            && let Some(raw) = rec.get(off..off + nlen)
        {
            let wide: Vec<u16> = raw
                .as_chunks::<2>()
                .0
                .iter()
                .map(|c| u16::from_le_bytes(*c))
                .collect();
            out.push(UsnRecord {
                frn,
                parent_frn,
                usn,
                reason,
                attributes,
                name: String::from_utf16_lossy(&wide),
            });
        }
        pos += len;
    }
    out
}

/// Serialise a `USN_RECORD_V2` (used by tests to build synthetic buffers).
pub fn encode_usn_record_v2(r: &UsnRecord) -> Vec<u8> {
    let name: Vec<u16> = r.name.encode_utf16().collect();
    let name_bytes = name.len() * 2;
    let len = (60 + name_bytes).next_multiple_of(8);
    let mut b = vec![0u8; len];
    b[0..4].copy_from_slice(&(len as u32).to_le_bytes());
    b[4..6].copy_from_slice(&2u16.to_le_bytes());
    b[8..16].copy_from_slice(&r.frn.to_le_bytes());
    b[16..24].copy_from_slice(&r.parent_frn.to_le_bytes());
    b[24..32].copy_from_slice(&r.usn.to_le_bytes());
    b[40..44].copy_from_slice(&r.reason.to_le_bytes());
    b[52..56].copy_from_slice(&r.attributes.to_le_bytes());
    b[56..58].copy_from_slice(&(name_bytes as u16).to_le_bytes());
    b[58..60].copy_from_slice(&60u16.to_le_bytes());
    for (i, w) in name.iter().enumerate() {
        b[60 + i * 2..62 + i * 2].copy_from_slice(&w.to_le_bytes());
    }
    b
}

fn usn_flags(attrs: u32) -> u16 {
    let mut f = 0;
    if attrs & FILE_ATTRIBUTE_DIRECTORY != 0 {
        f |= FLAG_DIR;
    }
    if attrs & FILE_ATTRIBUTE_HIDDEN != 0 {
        f |= FLAG_HIDDEN;
    }
    f
}

/// Build an index from a raw `$MFT` snapshot (decision 0064 reader):
/// names, real sizes and last-write times in one pass, so metadata filters
/// never need a deferred `stat`.
pub fn build_from_mft_snapshot(root: &str, snap: &MftSnapshot) -> VolumeIndex {
    let mut vol = VolumeIndex::new(root, IndexMode::MftUsn);
    let top = snap.root_node();
    vol.frn[0] = top.frn;
    vol.mtime[0] = filetime_to_unix(top.modified).unwrap_or(0);
    let mut map: HashMap<u64, u32> = HashMap::with_capacity(snap.nodes.len());
    map.insert(top.frn, 0);
    let mut stack: Vec<(u32, u32)> = vec![(snap.root_idx, 0)];
    while let Some((node, idx)) = stack.pop() {
        for &c in snap.children(node) {
            let n = &snap.nodes[c as usize];
            let mut flags = FLAG_META;
            if n.dir {
                flags |= FLAG_DIR;
            }
            if n.attrs & FILE_ATTRIBUTE_HIDDEN != 0 {
                flags |= FLAG_HIDDEN;
            }
            let size = if n.dir { 0 } else { n.logical };
            let mtime = filetime_to_unix(n.modified).unwrap_or(0);
            let i = vol.push(&n.name, idx, flags, size, mtime, n.frn);
            map.entry(n.frn).or_insert(i);
            if n.dir && !snap.children(c).is_empty() {
                stack.push((c, i));
            }
        }
    }
    vol.frn_map = Some(map);
    vol
}

/// Build an index from MFT enumeration records.
pub fn build_from_usn_records(root: &str, root_frn: u64, records: &[UsnRecord]) -> VolumeIndex {
    let mut vol = VolumeIndex::new(root, IndexMode::MftUsn);
    vol.frn[0] = root_frn;
    let mut parents: Vec<u64> = vec![0];
    let mut map: HashMap<u64, u32> = HashMap::with_capacity(records.len() + 1);
    map.insert(root_frn, 0);
    for r in records {
        if r.frn == root_frn || map.contains_key(&r.frn) {
            continue;
        }
        let idx = vol.push(&r.name, NONE, usn_flags(r.attributes), 0, 0, r.frn);
        map.insert(r.frn, idx);
        parents.push(r.parent_frn);
    }
    for (i, pf) in parents.iter().enumerate().skip(1) {
        vol.recs[i].parent = map.get(pf).copied().unwrap_or(0);
    }
    vol.frn_map = Some(map);
    vol
}

impl VolumeIndex {
    /// Apply USN journal records (create / rename / delete) incrementally.
    pub fn apply_usn(&mut self, records: &[UsnRecord]) -> usize {
        self.apply_usn_with_meta(records, None)
    }

    /// Apply USN journal records using optional lock-free prefetched file metadata
    /// (avoiding disk `symlink_metadata` syscalls while holding the write lock).
    fn apply_usn_with_meta(
        &mut self,
        records: &[UsnRecord],
        prefetched_meta: Option<&HashMap<u64, (u16, u64, i64)>>,
    ) -> usize {
        self.ensure_frn_map();
        let mut changed = 0;
        let mut parent_changed = false;
        for r in records {
            self.next_usn = self.next_usn.max(r.usn);
            let existing = self.frn_map.as_ref().and_then(|m| m.get(&r.frn).copied());
            if r.reason & USN_REASON_FILE_DELETE != 0 {
                if let Some(idx) = existing {
                    if self.is_dir(idx) {
                        self.tombstone_descendants(idx);
                    } else {
                        self.mark_deleted(idx);
                    }
                    if let Some(m) = self.frn_map.as_mut() {
                        m.remove(&r.frn);
                    }
                    changed += 1;
                }
                continue;
            }
            if r.reason & USN_REASON_RENAME_OLD_NAME != 0 && r.reason & USN_REASON_FILE_CREATE == 0
            {
                continue;
            }
            let parent = self
                .frn_map
                .as_ref()
                .and_then(|m| m.get(&r.parent_frn).copied())
                .unwrap_or(0);
            let flags = usn_flags(r.attributes);
            match existing {
                Some(idx) => {
                    if self.name(idx) != r.name {
                        self.rename(idx, &r.name);
                        changed += 1;
                    }
                    let rec = &mut self.recs[idx as usize];
                    if rec.parent != parent || rec.flags & (FLAG_DIR | FLAG_HIDDEN) != flags {
                        if rec.parent != parent {
                            parent_changed = true;
                        }
                        rec.parent = parent;
                        rec.flags = (rec.flags & !(FLAG_DIR | FLAG_HIDDEN)) | flags;
                        changed += 1;
                    }
                }
                None => {
                    let (mflags, sz, mt) = if let Some(map) = prefetched_meta {
                        map.get(&r.frn).copied().unwrap_or((flags, 0, 0))
                    } else {
                        let full = if parent == 0 {
                            format!("{}\\{}", self.root.trim_end_matches(['\\', '/']), r.name)
                        } else {
                            format!("{}\\{}", self.path_of(parent), r.name)
                        };
                        match fs::symlink_metadata(&full) {
                            Ok(m) => (
                                flags | FLAG_META,
                                if flags & FLAG_DIR != 0 { 0 } else { m.len() },
                                meta_mtime(&m).unwrap_or(0),
                            ),
                            Err(_) => (flags, 0, 0),
                        }
                    };
                    self.push(&r.name, parent, mflags, sz, mt, r.frn);
                    changed += 1;
                }
            }
        }
        if parent_changed {
            self.invalidate_child_index();
        }
        changed
    }
}

/// Owned volume handle (`\\.\X:`); closed on drop.
struct VolumeHandle(HANDLE);

// SAFETY: a kernel file handle is a process-wide value with no thread
// affinity (unlike COM pointers); it is only used through `&self`.
unsafe impl Send for VolumeHandle {}
unsafe impl Sync for VolumeHandle {}

impl Drop for VolumeHandle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn wide(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

/// Result of probing `\\.\X:`.
#[derive(Debug, PartialEq, Eq)]
pub enum VolumeAccess {
    Granted,
    Denied,
    NotNtfs(String),
    Failed(String),
}

fn drive_letter(root: &str) -> Option<char> {
    let t = trim_root(root);
    let mut chars = t.chars();
    let c = chars.next()?;
    (c.is_ascii_alphabetic() && chars.next() == Some(':') && chars.next().is_none())
        .then(|| c.to_ascii_uppercase())
}

fn filesystem_name(letter: char) -> Option<String> {
    let root = wide(&format!("{letter}:\\"));
    let mut fs_name = [0u16; 64];
    unsafe {
        GetVolumeInformationW(
            PCWSTR(root.as_ptr()),
            None,
            None,
            None,
            None,
            Some(&mut fs_name),
        )
        .ok()?;
    }
    let end = fs_name
        .iter()
        .position(|c| *c == 0)
        .unwrap_or(fs_name.len());
    Some(String::from_utf16_lossy(&fs_name[..end]))
}

fn open_volume(letter: char) -> std::result::Result<VolumeHandle, VolumeAccess> {
    match filesystem_name(letter) {
        Some(fs) if fs.eq_ignore_ascii_case("NTFS") => {}
        Some(fs) => return Err(VolumeAccess::NotNtfs(fs)),
        None => return Err(VolumeAccess::Failed("GetVolumeInformationW failed".into())),
    }
    let path = wide(&format!("\\\\.\\{letter}:"));
    let res = unsafe {
        CreateFileW(
            PCWSTR(path.as_ptr()),
            GENERIC_READ.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(0),
            None,
        )
    };
    match res {
        Ok(h) if !h.is_invalid() => Ok(VolumeHandle(h)),
        Ok(_) => Err(VolumeAccess::Failed("invalid volume handle".into())),
        Err(e) if e.code().0 as u32 == HR_ACCESS_DENIED => Err(VolumeAccess::Denied),
        Err(e) => Err(VolumeAccess::Failed(e.message())),
    }
}

/// Open `\\.\X:` read-only as a `File` for the raw `$MFT` reader
/// (decision 0064). Uses the same NTFS check and `VolumeAccess` vocabulary
/// as the search index so both features report access identically.
pub(crate) fn open_volume_file(letter: char) -> std::result::Result<fs::File, VolumeAccess> {
    use std::os::windows::io::FromRawHandle as _;
    let h = open_volume(letter)?;
    let raw = h.0.0;
    std::mem::forget(h);
    // SAFETY: `raw` is a freshly opened, owned volume handle whose
    // ownership moves into the `File` (the `VolumeHandle` was forgotten).
    Ok(unsafe { fs::File::from_raw_handle(raw) })
}

/// Probe whether the MFT fast path is available for a drive root.
pub fn probe_volume_access(root: &str) -> VolumeAccess {
    let Some(letter) = drive_letter(root) else {
        return VolumeAccess::Failed("not a drive root".into());
    };
    match open_volume(letter) {
        Ok(_) => VolumeAccess::Granted,
        Err(e) => e,
    }
}

fn root_frn(letter: char) -> Option<u64> {
    let path = wide(&format!("{letter}:\\"));
    let h = unsafe {
        CreateFileW(
            PCWSTR(path.as_ptr()),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
        .ok()?
    };
    let h = VolumeHandle(h);
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(h.0, &mut info).ok()? };
    Some(((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64)
}

fn query_journal(h: &VolumeHandle) -> std::result::Result<UsnJournalInfo, u32> {
    let mut out = [0u64; 8];
    let mut ret = 0u32;
    let res = unsafe {
        DeviceIoControl(
            h.0,
            FSCTL_QUERY_USN_JOURNAL,
            None,
            0,
            Some(out.as_mut_ptr().cast()),
            std::mem::size_of_val(&out) as u32,
            Some(&mut ret),
            None,
        )
    };
    match res {
        Ok(()) => Ok(UsnJournalInfo {
            journal_id: out[0],
            first_usn: out[1] as i64,
            next_usn: out[2] as i64,
        }),
        Err(e) => Err(e.code().0 as u32),
    }
}

const IO_BUF_WORDS: usize = 128 * 1024; // 1 MiB, 8-byte aligned

fn enumerate_mft(
    h: &VolumeHandle,
    high_usn: i64,
    cancel: &AtomicBool,
    progress: &dyn Fn(u64),
) -> Result<Vec<UsnRecord>> {
    let mut buf = vec![0u64; IO_BUF_WORDS];
    let mut input = MftEnumDataV0 {
        start_file_reference_number: 0,
        low_usn: 0,
        high_usn,
    };
    let mut all = Vec::new();
    let mut last_report = Instant::now();
    loop {
        if cancel.load(Ordering::Relaxed) {
            bail!("index build cancelled");
        }
        let mut ret = 0u32;
        let res = unsafe {
            DeviceIoControl(
                h.0,
                FSCTL_ENUM_USN_DATA,
                Some((&raw const input).cast()),
                std::mem::size_of::<MftEnumDataV0>() as u32,
                Some(buf.as_mut_ptr().cast()),
                (buf.len() * 8) as u32,
                Some(&mut ret),
                None,
            )
        };
        if let Err(e) = res {
            if e.code().0 as u32 == HR_HANDLE_EOF {
                break;
            }
            bail!("FSCTL_ENUM_USN_DATA failed: {}", e.message());
        }
        let ret = ret as usize;
        if ret <= 8 {
            break;
        }
        let bytes: &[u8] = unsafe {
            std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), ret.min(buf.len() * 8))
        };
        input.start_file_reference_number = le_u64(bytes, 0).unwrap_or(0);
        all.extend(parse_usn_records(&bytes[8..]));
        if last_report.elapsed() >= Duration::from_millis(250) {
            progress(all.len() as u64);
            last_report = Instant::now();
        }
    }
    Ok(all)
}

/// Read pending journal records after `start`. `Err(true)` = rebuild needed.
fn read_journal(
    h: &VolumeHandle,
    journal_id: u64,
    start: i64,
) -> std::result::Result<(Vec<UsnRecord>, i64), bool> {
    let mut buf = vec![0u64; IO_BUF_WORDS];
    let mut input = ReadUsnJournalDataV0 {
        start_usn: start,
        reason_mask: u32::MAX,
        return_only_on_close: 0,
        timeout: 0,
        bytes_to_wait_for: 0,
        usn_journal_id: journal_id,
    };
    let mut out = Vec::new();
    for _ in 0..64 {
        let mut ret = 0u32;
        let res = unsafe {
            DeviceIoControl(
                h.0,
                FSCTL_READ_USN_JOURNAL,
                Some((&raw const input).cast()),
                std::mem::size_of::<ReadUsnJournalDataV0>() as u32,
                Some(buf.as_mut_ptr().cast()),
                (buf.len() * 8) as u32,
                Some(&mut ret),
                None,
            )
        };
        if let Err(e) = res {
            let code = e.code().0 as u32;
            let rebuild = matches!(
                code,
                HR_JOURNAL_ENTRY_DELETED | HR_JOURNAL_NOT_ACTIVE | HR_JOURNAL_DELETE_IN_PROGRESS
            );
            return Err(rebuild);
        }
        let ret = ret as usize;
        let bytes: &[u8] = unsafe {
            std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), ret.min(buf.len() * 8))
        };
        let next = le_u64(bytes, 0)
            .map(|v| v as i64)
            .unwrap_or(input.start_usn);
        if ret > 8 {
            out.extend(parse_usn_records(&bytes[8..]));
        }
        if ret <= 8 || next == input.start_usn {
            input.start_usn = next;
            break;
        }
        input.start_usn = next;
    }
    Ok((out, input.start_usn))
}

/// Supplies a read-only `\\.\X:` handle from the elevated worker (UAC
/// handle donation, decision 0064). Must never prompt for elevation.
pub type VolumeDonor = Arc<dyn Fn(char) -> Result<fs::File> + Send + Sync>;

/// Open `\\.\X:` directly, else through the donor. `bool` = donated.
fn open_volume_donated(
    letter: char,
    donor: Option<&VolumeDonor>,
) -> std::result::Result<(VolumeHandle, bool), String> {
    use std::os::windows::io::IntoRawHandle as _;
    match open_volume(letter) {
        Ok(h) => Ok((h, false)),
        Err(VolumeAccess::Denied) => match donor.map(|d| d(letter)) {
            Some(Ok(f)) => Ok((VolumeHandle(HANDLE(f.into_raw_handle())), true)),
            _ => Err("volume handle denied (not elevated)".into()),
        },
        Err(VolumeAccess::NotNtfs(fs)) => Err(format!("{fs} volume is not NTFS")),
        Err(VolumeAccess::Failed(m)) => Err(format!("volume open failed: {m}")),
        Err(VolumeAccess::Granted) => Err("volume probe inconsistent".into()),
    }
}

/// Build an index for a drive root through the MFT, or explain why not.
///
/// The raw `$MFT` reader (`FSCTL_GET_NTFS_VOLUME_DATA` + sequential record
/// read) is tried first because it also yields sizes and times; the
/// `FSCTL_ENUM_USN_DATA` enumeration (names only) is the fallback.
fn build_mft(
    root: &str,
    cancel: &AtomicBool,
    progress: &dyn Fn(u64),
    donor: Option<&VolumeDonor>,
) -> std::result::Result<Result<VolumeIndex>, String> {
    let Some(letter) = drive_letter(root) else {
        return Err("folder scope (MFT requires a drive root)".into());
    };
    let (h, _donated) = open_volume_donated(letter, donor)?;
    let started = Instant::now();
    let (journal, note) = match query_journal(&h) {
        Ok(j) => (Some(j), None),
        Err(code) => (
            None,
            Some(format!(
                "USN journal unavailable (0x{code:08X}); rescans only"
            )),
        ),
    };
    let high = journal.map(|j| j.next_usn).unwrap_or(i64::MAX);
    Ok((|| {
        let raw = {
            use std::os::windows::io::FromRawHandle as _;
            // SAFETY: a borrowed view of `h`; `ManuallyDrop` keeps the handle
            // owned (and closed) by `h` alone.
            let file = std::mem::ManuallyDrop::new(unsafe { fs::File::from_raw_handle(h.0.0) });
            mft_scan::scan_volume_all(&file, &format!("{letter}:\\"), cancel, &|ev: Value| {
                progress(ev["files"].as_u64().unwrap_or(0) + ev["dirs"].as_u64().unwrap_or(0));
            })
        };
        let mut vol = match raw {
            Ok(snap) if snap.cancelled => bail!("index build cancelled"),
            Ok(snap) => build_from_mft_snapshot(root, &snap),
            Err(_) if cancel.load(Ordering::Relaxed) => bail!("index build cancelled"),
            Err(e) => {
                let records = enumerate_mft(&h, high, cancel, progress)?;
                let rf = root_frn(letter).unwrap_or(0x0005_0000_0000_0005);
                let mut v = build_from_usn_records(root, rf, &records);
                v.fallback_reason = Some(format!(
                    "raw $MFT read unavailable ({e:#}); names via FSCTL_ENUM_USN_DATA"
                ));
                v
            }
        };
        if let Some(j) = journal {
            vol.journal_id = j.journal_id;
            vol.next_usn = j.next_usn;
        }
        vol.usn_note = note;
        vol.scan_ms = started.elapsed().as_millis() as u64;
        vol.built_at = now_unix();
        vol.volume = Some(Arc::new(h));
        progress(vol.len() as u64);
        Ok(vol)
    })())
}

/// Build the best available index for `root`: MFT+USN, else fast scan.
pub fn build_index(root: &str, cancel: &AtomicBool, progress: &dyn Fn(u64)) -> Result<VolumeIndex> {
    build_index_with(root, cancel, progress, None)
}

/// [`build_index`] with an optional elevated-worker handle donor.
pub fn build_index_with(
    root: &str,
    cancel: &AtomicBool,
    progress: &dyn Fn(u64),
    donor: Option<&VolumeDonor>,
) -> Result<VolumeIndex> {
    match build_mft(root, cancel, progress, donor) {
        Ok(res) => res,
        Err(reason) => fast_scan(root, cancel, progress, Some(reason)),
    }
}

/// Lock-free USN journal tick for a volume (R-100 Defense #2):
/// executes `open_volume_donated`, `DeviceIoControl(FSCTL_READ_USN_JOURNAL)`,
/// and `fs::symlink_metadata` completely outside the `RwLock` write lock,
/// taking the write lock only for microsecond in-memory record application.
/// Returns `Some(root_to_rebuild)` if the journal reset or FastScan is stale.
fn tick_volume_lockfree(
    vol: &Arc<RwLock<VolumeIndex>>,
    donor: Option<&VolumeDonor>,
) -> Option<(String, bool)> {
    // Stage 1: brief read lock to inspect mode, throttle, and snapshot cursor + handle.
    let (root, mode, journal_id, next_usn, existing_handle, built_at) = {
        let g = vol.read().ok()?;
        let root = g.root.clone();
        if g.mode == IndexMode::FastScan {
            let stale = now_unix().saturating_sub(g.built_at) > STALE_SECS;
            return Some((root, stale));
        }
        if g.journal_id == 0 {
            return Some((root, false));
        }
        if let Ok(mut lt) = g.last_tick.lock() {
            if lt.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) {
                return Some((root, false));
            }
            *lt = Some(Instant::now());
        }
        (
            root,
            g.mode,
            g.journal_id,
            g.next_usn,
            g.volume.clone(),
            g.built_at,
        )
    };
    let _ = (mode, built_at);

    // Stage 2: completely lock-free handle open + FSCTL_READ_USN_JOURNAL I/O.
    let mut newly_opened = None;
    let handle = match existing_handle {
        Some(h) => h,
        None => {
            let Some(letter) = drive_letter(&root) else {
                return Some((root, false));
            };
            match open_volume_donated(letter, donor) {
                Ok((h, _)) => {
                    let arc = Arc::new(h);
                    newly_opened = Some(Arc::clone(&arc));
                    arc
                }
                Err(_) => {
                    if let Ok(mut g) = vol.write() {
                        g.usn_note = Some("USN journal not readable (not elevated)".into());
                    }
                    return Some((root, false));
                }
            }
        }
    };

    let (records, next) = match read_journal(&handle, journal_id, next_usn) {
        Ok(res) => res,
        Err(rebuild) => return Some((root, rebuild)),
    };

    // Stage 3: resolve newly-created paths under a short read lock, then stat outside any lock.
    let stat_targets: Vec<(u64, u16, String)> = if records.is_empty() {
        Vec::new()
    } else if let Ok(g) = vol.read() {
        let mut out = Vec::new();
        for r in &records {
            if r.reason & USN_REASON_FILE_DELETE != 0 {
                continue;
            }
            if r.reason & USN_REASON_RENAME_OLD_NAME != 0 && r.reason & USN_REASON_FILE_CREATE == 0
            {
                continue;
            }
            let exists = g.frn_map.as_ref().is_some_and(|m| m.contains_key(&r.frn));
            if exists {
                continue;
            }
            let parent = g
                .frn_map
                .as_ref()
                .and_then(|m| m.get(&r.parent_frn).copied())
                .unwrap_or(0);
            let full = if parent == 0 {
                format!("{}\\{}", g.root.trim_end_matches(['\\', '/']), r.name)
            } else {
                format!("{}\\{}", g.path_of(parent), r.name)
            };
            out.push((r.frn, usn_flags(r.attributes), full));
        }
        out
    } else {
        Vec::new()
    };

    let mut prefetched_meta: HashMap<u64, (u16, u64, i64)> =
        HashMap::with_capacity(stat_targets.len());
    for (frn, flags, full) in stat_targets {
        let meta = match fs::symlink_metadata(&full) {
            Ok(m) => (
                flags | FLAG_META,
                if flags & FLAG_DIR != 0 { 0 } else { m.len() },
                meta_mtime(&m).unwrap_or(0),
            ),
            Err(_) => (flags, 0, 0),
        };
        prefetched_meta.insert(frn, meta);
    }

    // Stage 4: microsecond write lock for pure in-memory application.
    if let Ok(mut g) = vol.write() {
        if let Some(h) = newly_opened {
            g.volume = Some(h);
        }
        if !records.is_empty() {
            g.apply_usn_with_meta(&records, Some(&prefetched_meta));
        }
        g.next_usn = next;
        g.usn_note = None;
    }
    Some((root, false))
}

// --- Service ---------------------------------------------------------------

pub type IndexEventFn = Arc<dyn Fn(&str, Value) + Send + Sync>;

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn GetCurrentThread() -> *mut std::ffi::c_void;
    fn SetThreadPriority(thread: *mut std::ffi::c_void, priority: i32) -> i32;
}

/// `THREAD_MODE_BACKGROUND_BEGIN`: low CPU *and* low I/O priority.
const THREAD_MODE_BACKGROUND_BEGIN: i32 = 0x0001_0000;

thread_local! {
    /// Set on warm-up build threads; fast-scan workers inherit it.
    static LOW_PRIORITY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Put the calling thread in background processing mode (warm-up builds).
fn enter_background_mode() {
    LOW_PRIORITY.with(|l| l.set(true));
    // SAFETY: pseudo-handle of the calling thread; no ownership involved.
    unsafe {
        SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
    }
}

/// `OWL_SEARCH_AUTO_INDEX` override: `0/false/off/no` disables background
/// warm-up, `1/true/on/yes` enables it; anything else keeps `default`.
pub fn parse_auto_index(value: Option<&str>, default: bool) -> bool {
    match value.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        Some("0" | "false" | "off" | "no") => false,
        Some("1" | "true" | "on" | "yes") => true,
        _ => default,
    }
}

/// Auto warm-up default: on in the app, off in unit tests (deterministic).
pub fn auto_index_default() -> bool {
    parse_auto_index(
        std::env::var("OWL_SEARCH_AUTO_INDEX").ok().as_deref(),
        !cfg!(test),
    )
}

/// Drive letter of an absolute local path (`C:\x` → `C`).
fn path_drive_letter(path: &str) -> Option<char> {
    let mut c = path.chars();
    let l = c.next()?;
    (l.is_ascii_alphabetic() && c.next() == Some(':')).then(|| l.to_ascii_uppercase())
}

/// True only for bare drive roots (`C:` or `C:\`), NOT arbitrary subfolders on a drive.
fn is_drive_root(path: &str) -> bool {
    let t = trim_root(path);
    t.len() == 2 && t.as_bytes()[0].is_ascii_alphabetic() && t.as_bytes()[1] == b':'
}

pub(crate) fn is_skip_content_dir(name_low: &str, scope_in_windows: bool) -> bool {
    SKIP_DIRS.contains(&name_low) || (!scope_in_windows && name_low == "windows")
}

/// Index-backed content-search candidates (decision 0061 addendum).
pub struct ContentCandidates {
    source: ContentCandidatesSource,
    pub mode: String,
}

enum ContentCandidatesSource {
    V1 {
        vols: Vec<Arc<RwLock<VolumeIndex>>>,
        ids: Vec<(u32, u32)>,
    },
    V3 {
        vols: Vec<Arc<crate::owl_index_v3::MappedVolumeV3>>,
        ids: Vec<(u32, u32)>,
        extra_paths: Vec<PathBuf>,
    },
}

impl CandidateSource for ContentCandidates {
    fn len(&self) -> usize {
        match &self.source {
            ContentCandidatesSource::V1 { ids, .. } => ids.len(),
            ContentCandidatesSource::V3 {
                ids, extra_paths, ..
            } => ids.len() + extra_paths.len(),
        }
    }

    fn fill(&self, start: usize, end: usize, out: &mut Vec<PathBuf>) {
        match &self.source {
            ContentCandidatesSource::V1 { vols, ids } => {
                let mut cur: Option<(u32, std::sync::RwLockReadGuard<'_, VolumeIndex>)> = None;
                for &(v, i) in &ids[start..end.min(ids.len())] {
                    if cur.as_ref().map(|c| c.0) != Some(v) {
                        drop(cur.take());
                        cur = vols[v as usize].read().ok().map(|g| (v, g));
                    }
                    if let Some((_, g)) = &cur
                        && (i as usize) < g.recs.len()
                        && g.recs[i as usize].flags & FLAG_DELETED == 0
                    {
                        out.push(PathBuf::from(g.path_of(i)));
                    }
                }
            }
            ContentCandidatesSource::V3 {
                vols,
                ids,
                extra_paths,
            } => {
                let total = ids.len() + extra_paths.len();
                let end = end.min(total);
                for idx in start..end {
                    if idx < ids.len() {
                        let (v, doc) = ids[idx];
                        if let Some(mv) = vols.get(v as usize) {
                            out.push(PathBuf::from(mv.path_of(doc)));
                        }
                    } else if let Some(p) = extra_paths.get(idx - ids.len()) {
                        out.push(p.clone());
                    }
                }
            }
        }
    }
}

impl VolumeIndex {
    /// Live files under `scope` that pass the content name/meta filters,
    /// excluding `SKIP_DIRS` (and `Windows` unless the scope is inside it)
    /// below the scope — the same rules as the content walk.
    fn content_ids(
        &self,
        scope: u32,
        scope_in_windows: bool,
        filter: &ContentFilter,
        cancel: &AtomicBool,
    ) -> Vec<u32> {
        const UNKNOWN: u8 = 0;
        const INSIDE: u8 = 1;
        const OUTSIDE: u8 = 2;
        let n = self.recs.len();
        if scope as usize >= n {
            return Vec::new();
        }
        let mut state = vec![UNKNOWN; n];
        state[0] = if scope == 0 { INSIDE } else { OUTSIDE };
        state[scope as usize] = INSIDE;
        let mut out = Vec::new();
        let mut chain: Vec<u32> = Vec::with_capacity(64);
        for i in 1..n {
            if i & 0xffff == 0 && cancel.load(Ordering::Relaxed) {
                break;
            }
            let r = &self.recs[i];
            if r.flags & (FLAG_DIR | FLAG_DELETED) != 0 {
                continue;
            }
            if !filter.accept_name(self.name(i as u32)) {
                continue;
            }
            if r.flags & FLAG_META != 0
                && filter.has_meta_filter()
                && !filter.accept_meta(self.size[i], self.mtime[i])
            {
                continue;
            }
            chain.clear();
            let mut cur = r.parent;
            let mut st = loop {
                if cur == NONE || cur as usize >= n || chain.len() > 512 {
                    break OUTSIDE;
                }
                let s = state[cur as usize];
                if s != UNKNOWN {
                    break s;
                }
                chain.push(cur);
                cur = self.recs[cur as usize].parent;
            };
            for &d in chain.iter().rev() {
                if st == INSIDE {
                    let fold = self.fold(d);
                    if self.recs[d as usize].flags & FLAG_DELETED != 0
                        || SKIP_DIRS.contains(&fold)
                        || (!scope_in_windows && fold == "windows")
                    {
                        st = OUTSIDE;
                    }
                }
                state[d as usize] = st;
            }
            if st == INSIDE {
                out.push(i as u32);
            }
        }
        out
    }
}

/// Fast-scan full-drive indexes older than this are refreshed in the background.
/// Active folders stay live in real time via `watch.changed` -> v3 `DeltaOverlay`,
/// so full-drive non-elevated scans must not thrash disk every 30 minutes on launch.
const STALE_SECS: u64 = 24 * 3600;

#[derive(Clone, Debug, Default)]
struct Progress {
    root: String,
    indexed: u64,
    started: Option<Instant>,
}

/// Bridge-owned search index (lazy load, background builds, queries).
pub struct SearchIndexService {
    dir: PathBuf,
    volumes: RwLock<Vec<Arc<RwLock<VolumeIndex>>>>,
    v3_snapshot: arc_swap::ArcSwap<Vec<Arc<crate::owl_index_v3::MappedVolumeV3>>>,
    loaded: Mutex<bool>,
    loaded_flag: AtomicBool,
    building: AtomicBool,
    progress: Mutex<Progress>,
    last_query: Mutex<Option<(f64, String)>>,
    last_error: Mutex<Option<String>>,
    emit: IndexEventFn,
    /// Background warm-up allowed (`OWL_SEARCH_AUTO_INDEX`, off in tests).
    auto: AtomicBool,
    /// Set by [`SearchIndexService::shutdown`]; no new builds afterwards.
    stopping: AtomicBool,
    /// Cancel flag of the running build (shutdown / preemption).
    build_cancel: Mutex<Option<Arc<AtomicBool>>>,
    /// The running build is a low-priority warm-up (preemptible).
    build_low: AtomicBool,
    threads: Mutex<Vec<JoinHandle<()>>>,
    /// Warm-up targets already attempted this session.
    warm_tried: Mutex<HashSet<String>>,
    donor: RwLock<Option<VolumeDonor>>,
    /// Foreground `$MFT` disk scans in flight; warm-ups wait for them.
    foreground_scans: AtomicUsize,
    /// A warm-up was cancelled for a foreground scan; re-warm afterwards.
    warm_preempted: AtomicBool,
}

/// Held while a foreground Disk Scanner `$MFT` read runs (ADR 0066): no
/// index warm-up reads the same `$MFT` concurrently; a preempted warm-up is
/// restarted when the last guard drops.
pub struct ForegroundScanGuard(Arc<SearchIndexService>);

impl Drop for ForegroundScanGuard {
    fn drop(&mut self) {
        let svc = &self.0;
        if svc.foreground_scans.fetch_sub(1, Ordering::SeqCst) == 1
            && svc.warm_preempted.swap(false, Ordering::SeqCst)
        {
            svc.warm_tried
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .clear();
            svc.boot_warm();
        }
    }
}

/// Outcome of an index-backed `search.run`.
pub struct IndexedSearch {
    pub hits: Vec<SearchHitDto>,
    pub truncated: bool,
    pub elapsed_ms: f64,
    pub mode: String,
}

impl SearchIndexService {
    pub fn new(dir: PathBuf, emit: IndexEventFn) -> Arc<Self> {
        Arc::new(Self {
            dir,
            volumes: RwLock::new(Vec::new()),
            v3_snapshot: arc_swap::ArcSwap::from_pointee(Vec::new()),
            loaded: Mutex::new(false),
            loaded_flag: AtomicBool::new(false),
            building: AtomicBool::new(false),
            progress: Mutex::new(Progress::default()),
            last_query: Mutex::new(None),
            last_error: Mutex::new(None),
            emit,
            auto: AtomicBool::new(auto_index_default()),
            stopping: AtomicBool::new(false),
            build_cancel: Mutex::new(None),
            build_low: AtomicBool::new(false),
            threads: Mutex::new(Vec::new()),
            warm_tried: Mutex::new(HashSet::new()),
            donor: RwLock::new(None),
            foreground_scans: AtomicUsize::new(0),
            warm_preempted: AtomicBool::new(false),
        })
    }

    /// A foreground Disk Scanner `$MFT` read is starting: cancel a running
    /// low-priority warm-up (two full `$MFT` reads would fight for the disk
    /// and the cores) and keep new warm-ups off until the guard drops.
    pub fn begin_foreground_scan(self: &Arc<Self>) -> ForegroundScanGuard {
        self.foreground_scans.fetch_add(1, Ordering::SeqCst);
        if self.is_building() && self.build_low.load(Ordering::SeqCst) {
            if let Some(c) = self
                .build_cancel
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .as_ref()
            {
                c.store(true, Ordering::SeqCst);
            }
            self.warm_preempted.store(true, Ordering::SeqCst);
        }
        ForegroundScanGuard(Arc::clone(self))
    }

    /// Foreground `$MFT` scans currently holding warm-ups off.
    pub fn foreground_scans(&self) -> usize {
        self.foreground_scans.load(Ordering::SeqCst)
    }

    /// Enable / disable background warm-up (tests, settings).
    pub fn set_auto_index(&self, on: bool) {
        self.auto.store(on, Ordering::SeqCst);
    }

    pub fn auto_index_enabled(&self) -> bool {
        self.auto.load(Ordering::SeqCst)
    }

    /// Register the elevated-worker handle donor (never prompts).
    pub fn set_donor(&self, donor: VolumeDonor) {
        *self.donor.write().unwrap_or_else(|p| p.into_inner()) = Some(donor);
    }

    fn donor(&self) -> Option<VolumeDonor> {
        self.donor.read().ok().and_then(|d| d.clone())
    }

    /// True when `\\.\X:` opens directly or through the donor.
    fn mft_available(&self, letter: char) -> bool {
        match open_volume(letter) {
            Ok(_) => true,
            Err(VolumeAccess::Denied) => self.donor().is_some_and(|d| d(letter).is_ok()),
            Err(_) => false,
        }
    }

    fn track_thread(&self, h: JoinHandle<()>) {
        let mut ts = self.threads.lock().unwrap_or_else(|p| p.into_inner());
        ts.retain(|t| !t.is_finished());
        ts.push(h);
    }

    /// Cancel any build, stop warm-ups and join every service thread.
    /// Idempotent; later builds and warm-ups are refused.
    pub fn shutdown(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        if let Some(c) = self
            .build_cancel
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_ref()
        {
            c.store(true, Ordering::SeqCst);
        }
        let handles = std::mem::take(&mut *self.threads.lock().unwrap_or_else(|p| p.into_inner()));
        for h in handles {
            let _ = h.join();
        }
    }

    /// Resolve an absolute path to (volume, scope entry): the most specific
    /// covering volume whose index contains the path.
    fn resolve(&self, norm: &str) -> Option<(Arc<RwLock<VolumeIndex>>, u32)> {
        let low = norm.to_lowercase();
        let mut vols: Vec<(usize, Arc<RwLock<VolumeIndex>>)> = self
            .volumes
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .filter_map(|v| {
                let g = v.read().ok()?;
                covers(&g.root, &low).then(|| (g.root.len(), Arc::clone(v)))
            })
            .collect();
        vols.sort_by_key(|(len, _)| std::cmp::Reverse(*len));
        vols.into_iter()
            .find_map(|(_, v)| v.read().ok()?.find_path(norm).map(|s| (Arc::clone(&v), s)))
    }

    /// Low-priority background warm-up for `roots` not yet covered.
    ///
    /// A drive whose `$MFT` is readable (directly or via the elevated
    /// worker) is indexed whole; otherwise just the requested folder is
    /// fast-scanned so the next keystrokes hit the index. Returns `true`
    /// when a build was started. No-op when disabled, shutting down, or a
    /// build is already running.
    pub fn warm(self: &Arc<Self>, roots: &[String]) -> bool {
        if !self.auto_index_enabled() || self.stopping.load(Ordering::SeqCst) {
            return false;
        }
        if self.foreground_scans.load(Ordering::SeqCst) > 0 {
            // Re-warm once the Disk Scanner's `$MFT` read is done.
            self.warm_preempted.store(true, Ordering::SeqCst);
            return false;
        }
        self.ensure_loaded();
        if self.is_building() {
            return false;
        }
        let mut targets: Vec<String> = Vec::new();
        let snap = self.v3_snapshot.load();
        {
            let mut tried = self.warm_tried.lock().unwrap_or_else(|p| p.into_inner());
            for raw in roots {
                let norm = local_path_string(&normalize_local_path(raw));
                if norm.starts_with("\\\\")
                    || !Path::new(&norm).is_dir()
                    || Self::resolve_v3(&snap, &norm).is_some()
                    || self.resolve(&norm).is_some()
                {
                    continue;
                }
                let target = match path_drive_letter(&norm) {
                    Some(l) if self.mft_available(l) => format!("{l}:\\"),
                    _ => norm,
                };
                if tried.insert(target.to_lowercase()) {
                    targets.push(target);
                }
            }
        }
        if targets.is_empty() {
            return false;
        }
        let keys: Vec<String> = targets.iter().map(|t| t.to_lowercase()).collect();
        let started = self.start_build(
            targets,
            Arc::new(AtomicBool::new(false)),
            Box::new(|| {}),
            true,
        );
        if !started {
            let mut tried = self.warm_tried.lock().unwrap_or_else(|p| p.into_inner());
            for k in keys {
                tried.remove(&k);
            }
        }
        started
    }

    /// Bridge start: after a short delay, catch up USN journals of loaded
    /// MFT indexes and warm every fixed drive whose `$MFT` is readable.
    pub fn boot_warm(self: &Arc<Self>) {
        if !self.auto_index_enabled() {
            return;
        }
        let svc = Arc::clone(self);
        let spawned = std::thread::Builder::new()
            .name("owl-search-warm".into())
            .spawn(move || {
                for _ in 0..30 {
                    if svc.stopping.load(Ordering::SeqCst) {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                enter_background_mode();
                svc.ensure_loaded();
                svc.tick();
                let roots: Vec<String> = default_roots()
                    .into_iter()
                    .filter(|r| drive_letter(r).is_some_and(|l| svc.mft_available(l)))
                    .collect();
                if !roots.is_empty() && !svc.stopping.load(Ordering::SeqCst) {
                    svc.warm(&roots);
                }
            });
        if let Ok(h) = spawned {
            self.track_thread(h);
        }
    }

    /// Content-search candidates from the index when every root is covered.
    /// Uses live in-memory v1 volumes when present, otherwise enumerates directly
    /// from the zero-heap `OwlIndex v3` mmap snapshot.
    pub fn content_candidates(
        self: &Arc<Self>,
        opts: &SearchOptions,
        cancel: &AtomicBool,
    ) -> Option<ContentCandidates> {
        if !opts.search_content || opts.roots.is_empty() {
            return None;
        }
        self.ensure_loaded();
        let filter = ContentFilter::from_options(opts);

        // If every root is covered by an in-memory v1 volume (e.g. small fast-scan),
        // use it directly; otherwise answer straight from v3 mmap with zero v1 heap load.
        let mut v1_targets = Vec::new();
        let mut all_v1 = true;
        for raw in &opts.roots {
            let norm = local_path_string(&normalize_local_path(raw));
            if let Some(hit) = self.resolve(&norm) {
                v1_targets.push(hit);
            } else {
                all_v1 = false;
                break;
            }
        }
        if all_v1 && !v1_targets.is_empty() {
            self.tick();
            let mut vols: Vec<Arc<RwLock<VolumeIndex>>> = Vec::new();
            let mut ids: Vec<(u32, u32)> = Vec::new();
            let mut modes: Vec<&'static str> = Vec::new();
            for (vol, scope) in v1_targets {
                let vi = match vols.iter().position(|v| Arc::ptr_eq(v, &vol)) {
                    Some(i) => i,
                    None => {
                        vols.push(Arc::clone(&vol));
                        vols.len() - 1
                    }
                } as u32;
                let g = vol.read().ok()?;
                if !modes.contains(&g.mode.as_str()) {
                    modes.push(g.mode.as_str());
                }
                let scope_low = g.path_of(scope).to_lowercase();
                let in_windows = scope_low.contains("\\windows") || scope_low.ends_with(":windows");
                ids.extend(
                    g.content_ids(scope, in_windows, &filter, cancel)
                        .into_iter()
                        .map(|i| (vi, i)),
                );
            }
            ids.sort_unstable();
            ids.dedup();
            let mode = if modes.len() == 1 {
                modes[0].to_string()
            } else {
                "mixed".to_string()
            };
            return Some(ContentCandidates {
                source: ContentCandidatesSource::V1 { vols, ids },
                mode,
            });
        }

        let snap = self.v3_snapshot.load();
        if snap.is_empty() {
            return None;
        }
        let mut v3_targets = Vec::with_capacity(opts.roots.len());
        for raw in &opts.roots {
            let norm = local_path_string(&normalize_local_path(raw));
            v3_targets.push(Self::resolve_v3(&snap, &norm)?);
        }
        let mut vols: Vec<Arc<crate::owl_index_v3::MappedVolumeV3>> = Vec::new();
        let mut ids: Vec<(u32, u32)> = Vec::new();
        let mut extra_paths: Vec<PathBuf> = Vec::new();
        let mut modes: Vec<&'static str> = Vec::new();
        for (mv, scope) in v3_targets {
            let vi = match vols.iter().position(|v| Arc::ptr_eq(v, &mv)) {
                Some(i) => i,
                None => {
                    vols.push(Arc::clone(&mv));
                    vols.len() - 1
                }
            } as u32;
            if !modes.contains(&mv.mode.as_str()) {
                modes.push(mv.mode.as_str());
            }
            let scope_low = mv.path_of(scope).to_lowercase();
            let in_windows = scope_low.contains("\\windows") || scope_low.ends_with(":windows");
            let (vol_ids, delta_paths) = mv.content_ids(scope, in_windows, &filter, cancel);
            ids.extend(vol_ids.into_iter().map(|i| (vi, i)));
            extra_paths.extend(delta_paths);
        }
        ids.sort_unstable();
        ids.dedup();
        let mode = if modes.len() == 1 {
            modes[0].to_string()
        } else {
            "mixed".to_string()
        };
        Some(ContentCandidates {
            source: ContentCandidatesSource::V3 {
                vols,
                ids,
                extra_paths,
            },
            mode,
        })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    #[cfg(test)]
    pub(crate) fn loaded_v1_count(&self) -> usize {
        self.volumes.read().unwrap_or_else(|p| p.into_inner()).len()
    }

    #[cfg(test)]
    pub(crate) fn v3_volumes(&self) -> Vec<Arc<crate::owl_index_v3::MappedVolumeV3>> {
        (**self.v3_snapshot.load()).clone()
    }

    /// Lock-free check: every requested root is already mapped in the hot v3 snapshot
    /// (zero disk I/O, zero locks).
    pub fn has_hot_v3_coverage(&self, roots: &[String]) -> bool {
        if roots.is_empty() {
            return false;
        }
        let snap = self.v3_snapshot.load();
        if snap.is_empty() {
            return false;
        }
        roots.iter().all(|r| {
            let norm = trim_root(r);
            Self::resolve_v3(&snap, norm).is_some()
        })
    }

    fn resolve_v3(
        snap: &[Arc<crate::owl_index_v3::MappedVolumeV3>],
        norm: &str,
    ) -> Option<(Arc<crate::owl_index_v3::MappedVolumeV3>, u32)> {
        let low = norm.to_lowercase();
        let mut best: Option<(usize, Arc<crate::owl_index_v3::MappedVolumeV3>, u32)> = None;
        for v in snap {
            if !covers(&v.root, &low) {
                continue;
            }
            if let Some(scope) = v.find_path(norm) {
                let spec = v.root.len();
                if best.as_ref().is_none_or(|(b, _, _)| spec > *b) {
                    best = Some((spec, Arc::clone(v), scope));
                }
            }
        }
        best.map(|(_, v, s)| (v, s))
    }

    pub fn is_loaded(&self) -> bool {
        self.loaded_flag.load(Ordering::Acquire)
    }

    /// Lock-free status snapshot for Fast-Path `search.index_status` RPCs (zero disk I/O / USN tick).
    pub fn status_snapshot(&self) -> Value {
        self.status_value()
    }

    /// Load persisted indexes once (first `search.*` request).
    ///
    /// Mounts the newest versioned `.v3.bin` mmap per root (cleaning up any stale generations,
    /// crash-orphaned `.tmp` files, and retired legacy v1 `idx-*.bin` files once v3 covers them)
    /// — avoiding eager multi-hundred-MB v1 heap deserialization on startup.
    fn ensure_loaded(&self) {
        if self.loaded_flag.load(Ordering::Acquire) {
            return;
        }
        let mut loaded = self.loaded.lock().unwrap_or_else(|p| p.into_inner());
        if *loaded {
            return;
        }
        *loaded = true;
        let Ok(rd) = fs::read_dir(&self.dir) else {
            self.loaded_flag.store(true, Ordering::Release);
            return;
        };

        let mut v3_by_prefix: HashMap<String, Vec<(String, PathBuf)>> = HashMap::new();
        let mut v1_paths: Vec<(String, PathBuf)> = Vec::new();

        for ent in rd.flatten() {
            let p = ent.path();
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.ends_with(".v3.tmp") || name.ends_with(".v3.bin.tmp") {
                let _ = fs::remove_file(&p);
                continue;
            }
            if name.ends_with(".v3.bin") {
                let prefix = name
                    .split('.')
                    .next()
                    .map(|s| format!("{s}."))
                    .unwrap_or_else(|| name.to_string());
                v3_by_prefix
                    .entry(prefix)
                    .or_default()
                    .push((name.to_string(), p));
            } else if p.extension().is_some_and(|e| e == "bin") {
                v1_paths.push((name.to_string(), p));
            }
        }

        let mut v3_vols: Vec<Arc<crate::owl_index_v3::MappedVolumeV3>> = Vec::new();
        let mut v3_roots: HashSet<String> = HashSet::new();
        let mut v3_v1_names: HashSet<String> = HashSet::new();

        for (_, mut group) in v3_by_prefix {
            // Sort descending: versioned `idx-XXXXXXXX.gen-<hex>.v3.bin` sorts newest first,
            // ahead of unversioned legacy `idx-XXXXXXXX.v3.bin`.
            group.sort_by(|a, b| {
                let a_ver = a.0.contains(".gen-");
                let b_ver = b.0.contains(".gen-");
                b_ver.cmp(&a_ver).then_with(|| b.0.cmp(&a.0))
            });
            let mut mounted = false;
            for (_, p) in group {
                if !mounted {
                    if let Ok(mv) = crate::owl_index_v3::MappedVolumeV3::open_mmap(&p) {
                        v3_v1_names.insert(index_file_name(&mv.root));
                        v3_roots.insert(mv.root.to_lowercase());
                        v3_vols.push(Arc::new(mv));
                        mounted = true;
                        continue;
                    }
                    // Corrupt v3 file: remove so v1 migration or rebuild can recreate cleanly.
                    let _ = fs::remove_file(&p);
                } else {
                    // Superseded older v3 generation left behind by an earlier crash: delete now.
                    let _ = fs::remove_file(&p);
                }
            }
        }

        // Only load a legacy v1 `.bin` when NO v3 snapshot exists for that volume yet.
        // Once covered or migrated to a versioned `.v3.bin` mmap, retire & delete the dead v1 `.bin`
        // file so it no longer wastes ~200 MiB of disk space (R-100 Defense #2).
        let mut fallback_vols = Vec::new();
        for (fname, p) in v1_paths {
            if v3_v1_names.contains(&fname) {
                let _ = fs::remove_file(&p);
                continue;
            }
            if let Ok(v) = VolumeIndex::load(&p) {
                let rk = v.root.to_lowercase();
                if v3_roots.contains(&rk) {
                    let _ = fs::remove_file(&p);
                    continue;
                }
                match crate::owl_index_v3::MappedVolumeV3::save_versioned_from_volume(&v, &self.dir)
                {
                    Ok(mv) => {
                        v3_v1_names.insert(index_file_name(&mv.root));
                        v3_roots.insert(rk);
                        v3_vols.push(Arc::new(mv));
                        let _ = fs::remove_file(&p);
                    }
                    Err(_) => {
                        if let Ok(mv) = crate::owl_index_v3::MappedVolumeV3::from_volume(&v) {
                            v3_roots.insert(rk);
                            v3_vols.push(Arc::new(mv));
                        }
                        fallback_vols.push(Arc::new(RwLock::new(v)));
                    }
                }
            }
        }
        fallback_vols.sort_by_key(|v| v.read().map(|g| g.root.to_lowercase()).unwrap_or_default());
        *self.volumes.write().unwrap_or_else(|p| p.into_inner()) = fallback_vols;

        // Prune redundant subfolder indexes (e.g. `C:\$Recycle.Bin`) already strictly covered
        // by a wider mounted drive root (e.g. `C:\`) so they do not waste status/rebuild work.
        let wider_roots: Vec<String> = v3_vols.iter().map(|v| v.root.clone()).collect();
        let mut pruned_v3 = Vec::with_capacity(v3_vols.len());
        for mv in v3_vols {
            let r_low = mv.root.to_lowercase();
            let subsumed = wider_roots.iter().any(|w| {
                let w_low = w.to_lowercase();
                w_low != r_low && covers(w, &r_low)
            });
            if subsumed {
                mv.mark_obsolete();
                let _ = fs::remove_file(self.dir.join(index_file_name(&mv.root)));
            } else {
                pruned_v3.push(mv);
            }
        }
        pruned_v3.sort_by_key(|v| v.root.to_lowercase());
        self.v3_snapshot.store(Arc::new(pruned_v3));
        self.loaded_flag.store(true, Ordering::Release);
    }

    fn insert_volume_cancelable(&self, vol: VolumeIndex, cancel: &AtomicBool) {
        const MAX_INMEM_V1_RETAIN: usize = 50_000;
        let key = vol.root.to_lowercase();
        let new_v3 =
            match crate::owl_index_v3::MappedVolumeV3::save_versioned_from_volume_cancelable(
                &vol, &self.dir, cancel,
            ) {
                Ok(mv) => {
                    // Reclaim any legacy v1 `idx-*.bin` once v3 is safely persisted.
                    let _ = fs::remove_file(self.dir.join(index_file_name(&vol.root)));
                    Some(Arc::new(mv))
                }
                Err(_) if cancel.load(Ordering::Relaxed) => return,
                Err(_) => crate::owl_index_v3::MappedVolumeV3::from_volume(&vol)
                    .ok()
                    .map(Arc::new),
            };

        let keep_v1 = new_v3.is_none() || vol.len() <= MAX_INMEM_V1_RETAIN;
        let mut vols = self.volumes.write().unwrap_or_else(|p| p.into_inner());
        vols.retain(|v| {
            let Ok(g) = v.read() else { return true };
            let r = g.root.to_lowercase();
            if r == key {
                return false;
            }
            // A folder index the new, wider index fully contains is redundant.
            if covers(&vol.root, &r) && vol.find_path(&g.root).is_some() {
                let _ = fs::remove_file(self.dir.join(index_file_name(&g.root)));
                return false;
            }
            true
        });
        if keep_v1 {
            vols.push(Arc::new(RwLock::new(vol)));
            vols.sort_by_key(|v| v.read().map(|g| g.root.to_lowercase()).unwrap_or_default());
        }
        drop(vols);

        if let Some(mv) = new_v3 {
            let old_snap = self.v3_snapshot.load_full();
            let mut next: Vec<Arc<crate::owl_index_v3::MappedVolumeV3>> =
                Vec::with_capacity(old_snap.len() + 1);
            for existing in old_snap.iter() {
                let r = existing.root.to_lowercase();
                let replaced =
                    r == key || (covers(&mv.root, &r) && mv.find_path(&existing.root).is_some());
                if replaced {
                    // Mark superseded snapshot so its Windows mmap file is deleted right after
                    // the last reader drops its `Arc` and unmaps the handle.
                    existing.mark_obsolete();
                    if r != key {
                        let _ = fs::remove_file(self.dir.join(index_file_name(&existing.root)));
                    }
                } else {
                    next.push(Arc::clone(existing));
                }
            }
            next.push(mv);
            next.sort_by_key(|v| v.root.to_lowercase());
            self.v3_snapshot.store(Arc::new(next));
        }
    }

    pub fn is_building(&self) -> bool {
        self.building.load(Ordering::Relaxed)
    }

    /// Apply USN ticks / schedule stale rebuilds before answering.
    fn tick(self: &Arc<Self>) {
        let vols = self
            .volumes
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        let mut rebuild = Vec::new();
        let mut seen_roots: HashSet<String> = HashSet::new();
        let donor = self.donor();
        for v in vols {
            if let Some((root, needs_rebuild)) = tick_volume_lockfree(&v, donor.as_ref()) {
                seen_roots.insert(root.to_lowercase());
                if needs_rebuild {
                    rebuild.push(root);
                }
            }
        }
        let snap = self.v3_snapshot.load();
        for mv in snap.iter() {
            if seen_roots.contains(&mv.root.to_lowercase()) {
                continue;
            }
            if (mv.mode == IndexMode::FastScan
                && now_unix().saturating_sub(mv.built_at) > STALE_SECS)
                || mv.delta_len() >= crate::owl_index_v3::DELTA_COMPACT_THRESHOLD
            {
                rebuild.push(mv.root.clone());
            }
        }
        if !rebuild.is_empty() && self.auto_index_enabled() && !self.is_building() {
            let flag = Arc::new(AtomicBool::new(false));
            self.start_build(rebuild, flag, Box::new(|| {}), true);
        }
    }

    pub fn status(self: &Arc<Self>) -> Value {
        self.ensure_loaded();
        self.tick();
        self.status_value()
    }

    fn status_value(&self) -> Value {
        let mut entries = 0usize;
        let mut last_scan = 0u64;
        let mut modes: Vec<&'static str> = Vec::new();
        let mut list: Vec<Value> = Vec::new();
        let mut seen_roots: HashSet<String> = HashSet::new();

        // Primary source of truth: lock-free v3 mmap snapshot (requires zero v1 heap).
        let snap = self.v3_snapshot.load();
        for mv in snap.iter() {
            seen_roots.insert(mv.root.to_lowercase());
            entries += mv.len();
            last_scan = last_scan.max(mv.scan_ms);
            if !modes.contains(&mv.mode.as_str()) {
                modes.push(mv.mode.as_str());
            }
            list.push(json!({
                "root": mv.root,
                "mode": mv.mode.as_str(),
                "entries": mv.len(),
                "lastScanMs": mv.scan_ms,
                "builtAt": mv.built_at,
                "deniedDirs": mv.denied_dirs,
                "fallbackReason": Value::Null,
                "journalId": mv.journal_id,
                "nextUsn": mv.next_usn,
                "usnNote": Value::Null,
                "v3Mmap": mv.is_mmap(),
                "deltaEntries": mv.delta_len(),
            }));
        }

        // Include any v1-only volumes that are not in v3 snapshot.
        let vols = self.volumes.read().unwrap_or_else(|p| p.into_inner());
        for v in vols.iter() {
            let Ok(g) = v.read() else { continue };
            if seen_roots.contains(&g.root.to_lowercase()) {
                continue;
            }
            entries += g.len();
            last_scan = last_scan.max(g.scan_ms);
            if !modes.contains(&g.mode.as_str()) {
                modes.push(g.mode.as_str());
            }
            list.push(json!({
                "root": g.root,
                "mode": g.mode.as_str(),
                "entries": g.len(),
                "lastScanMs": g.scan_ms,
                "builtAt": g.built_at,
                "deniedDirs": g.denied_dirs,
                "fallbackReason": g.fallback_reason,
                "journalId": g.journal_id,
                "nextUsn": g.next_usn,
                "usnNote": g.usn_note,
            }));
        }
        let building = self.is_building();
        let state = if building {
            "indexing"
        } else if list.is_empty() {
            "empty"
        } else {
            "ready"
        };
        let mode = match modes.as_slice() {
            [] => "none",
            [one] => one,
            _ => "mixed",
        };
        let prog = self.progress.lock().map(|p| p.clone()).unwrap_or_default();
        let last_query = self.last_query.lock().ok().and_then(|g| g.clone());
        json!({
            "state": state,
            "mode": mode,
            "entries": entries,
            "lastScanMs": last_scan,
            "volumes": list,
            "indexDir": local_path_string(&self.dir),
            "building": building,
            "progress": if building {
                json!({
                    "root": prog.root,
                    "indexed": prog.indexed,
                    "elapsedMs": prog.started.map(|s| s.elapsed().as_millis() as u64).unwrap_or(0),
                })
            } else {
                Value::Null
            },
            "lastQueryMs": last_query.as_ref().map(|q| q.0),
            "lastQuerySource": last_query.map(|q| q.1),
            "lastError": self.last_error.lock().ok().and_then(|g| g.clone()),
            "autoIndex": self.auto_index_enabled(),
            "warming": building && self.build_low.load(Ordering::Relaxed),
        })
    }

    /// Start a background rebuild of `roots` (all local fixed drives if
    /// empty). An explicit rebuild preempts a low-priority warm-up; returns
    /// `false` if another explicit build is already running.
    pub fn start_reindex(
        self: &Arc<Self>,
        roots: Vec<String>,
        cancel: Arc<AtomicBool>,
        on_done: Box<dyn FnOnce() + Send>,
    ) -> bool {
        if self.is_building() && self.build_low.load(Ordering::SeqCst) {
            if let Some(c) = self
                .build_cancel
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .as_ref()
            {
                c.store(true, Ordering::SeqCst);
            }
            let deadline = Instant::now() + Duration::from_secs(10);
            while self.is_building() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        self.start_build(roots, cancel, on_done, false)
    }

    fn start_build(
        self: &Arc<Self>,
        roots: Vec<String>,
        cancel: Arc<AtomicBool>,
        on_done: Box<dyn FnOnce() + Send>,
        low_priority: bool,
    ) -> bool {
        self.ensure_loaded();
        if self.stopping.load(Ordering::SeqCst) || self.building.swap(true, Ordering::SeqCst) {
            on_done();
            return false;
        }
        {
            let mut bc = self.build_cancel.lock().unwrap_or_else(|p| p.into_inner());
            if self.stopping.load(Ordering::SeqCst) {
                self.building.store(false, Ordering::SeqCst);
                drop(bc);
                on_done();
                return false;
            }
            *bc = Some(Arc::clone(&cancel));
        }
        self.build_low.store(low_priority, Ordering::SeqCst);
        let roots = if roots.is_empty() {
            default_roots()
        } else {
            roots
        };
        let svc = Arc::clone(self);
        let spawned = std::thread::Builder::new()
            .name("owl-search-index".into())
            .spawn(move || {
                if low_priority {
                    enter_background_mode();
                }
                svc.run_build(&roots, &cancel);
                *svc.build_cancel.lock().unwrap_or_else(|p| p.into_inner()) = None;
                svc.build_low.store(false, Ordering::SeqCst);
                svc.building.store(false, Ordering::SeqCst);
                on_done();
                (svc.emit)("search.index_status", svc.status_value());
            });
        match spawned {
            Ok(h) => self.track_thread(h),
            Err(_) => {
                *self.build_cancel.lock().unwrap_or_else(|p| p.into_inner()) = None;
                self.building.store(false, Ordering::SeqCst);
                return false;
            }
        }
        (self.emit)("search.index_status", self.status_value());
        true
    }

    fn run_build(&self, roots: &[String], cancel: &AtomicBool) {
        for root in roots {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            if let Ok(mut p) = self.progress.lock() {
                *p = Progress {
                    root: root.clone(),
                    indexed: 0,
                    started: Some(Instant::now()),
                };
            }
            let started = Instant::now();
            let report = |n: u64| {
                if let Ok(mut p) = self.progress.lock() {
                    p.indexed = n;
                }
                (self.emit)(
                    "search.index_progress",
                    json!({
                        "root": root,
                        "indexed": n,
                        "elapsedMs": started.elapsed().as_millis() as u64,
                    }),
                );
            };
            let donor = self.donor();
            match build_index_with(root, cancel, &report, donor.as_ref()) {
                Ok(vol) => {
                    // Dead v1 `idx-*.bin` persistence is retired (R-100 Defense #2):
                    // stream-write `OWLIDX03` directly and atomically swap the mmap snapshot.
                    self.insert_volume_cancelable(vol, cancel);
                }
                Err(e) => {
                    if let Ok(mut le) = self.last_error.lock() {
                        *le = Some(format!("{root}: {e:#}"));
                    }
                }
            }
        }
    }

    /// Incrementally reconcile a changed folder (`watch.changed`) into the v3 delta overlay
    /// in `O(direct_children)` — NEVER synchronously rebuilding the full v3 mmap file!
    /// Schedules a non-blocking background compaction only if delta grows past threshold.
    pub fn refresh_dir(self: &Arc<Self>, path: &str) -> usize {
        if !*self.loaded.lock().unwrap_or_else(|p| p.into_inner()) || self.is_building() {
            return 0;
        }
        let low = local_path_string(&normalize_local_path(path))
            .trim_end_matches(['\\', '/'])
            .to_lowercase();
        let mut changed = 0usize;
        let mut compact_roots: Vec<String> = Vec::new();

        // Primary path: incremental O(dir) v3 delta overlay update.
        let snap = self.v3_snapshot.load();
        for mv in snap.iter() {
            if covers(&mv.root, &low) {
                let n = mv.refresh_dir_delta(path);
                changed += n;
                if mv.delta_len() >= crate::owl_index_v3::DELTA_COMPACT_THRESHOLD {
                    compact_roots.push(mv.root.clone());
                }
            }
        }

        // Also keep any small in-memory v1 fallback volume in sync (no synchronous v3 rebuild).
        let vols = self
            .volumes
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        for v in vols {
            let Ok(mut g) = v.write() else { continue };
            if g.mode == IndexMode::FastScan && covers(&g.root, &low) {
                changed += g.refresh_dir(path);
            }
        }

        if !compact_roots.is_empty() && !self.is_building() && !self.stopping.load(Ordering::SeqCst)
        {
            self.start_build(
                compact_roots,
                Arc::new(AtomicBool::new(false)),
                Box::new(|| {}),
                true,
            );
        }
        changed
    }

    /// Answer a name search from the lock-free `OwlIndex v3` snapshot if every root is covered.
    /// Zero `tick()`, zero `RwLock::write()`, zero thread spawn, zero disk `stat()`.
    pub fn try_search(
        self: &Arc<Self>,
        opts: &SearchOptions,
        cancel: &AtomicBool,
    ) -> Option<Result<IndexedSearch>> {
        if opts.search_content {
            return None;
        }
        self.ensure_loaded();
        let started = Instant::now();
        if opts.roots.is_empty() {
            return None;
        }
        let q = match IndexQuery::from_options(opts) {
            Ok(q) => q,
            Err(e) => return Some(Err(e)),
        };

        // Lock-free OwlIndex v3 snapshot path (supports partial drive coverage & multi-drive ranking).
        let snap = self.v3_snapshot.load();
        if !snap.is_empty() {
            let mut v3_targets: Vec<(Arc<crate::owl_index_v3::MappedVolumeV3>, u32)> =
                Vec::with_capacity(opts.roots.len());
            let mut uncovered: Vec<String> = Vec::new();
            for raw in &opts.roots {
                let norm = local_path_string(&normalize_local_path(raw));
                if let Some(hit) = Self::resolve_v3(&snap, &norm) {
                    v3_targets.push(hit);
                } else {
                    uncovered.push(norm);
                }
            }
            if !v3_targets.is_empty() {
                let mut hits = Vec::new();
                let mut truncated = false;
                let mut modes: Vec<&'static str> = Vec::new();
                // Query EVERY covered volume (each takes microseconds) so exact matches on D:\ / E:\
                // are never hidden behind 60 substring hits from C:\!
                for (vol, scope) in &v3_targets {
                    if cancel.load(Ordering::Relaxed) {
                        break;
                    }
                    if !modes.contains(&vol.mode.as_str()) {
                        modes.push(vol.mode.as_str());
                    }
                    let (h, t) = vol.query_hits(&q, *scope, cancel);
                    truncated |= t;
                    hits.extend(h);
                }
                if !uncovered.is_empty() {
                    // Kick off background warming for uncovered drives/folders without blocking
                    // on a multi-minute full-drive walk while indexed drives already have hits.
                    let _ = self.warm(&uncovered);
                    if !self.is_building() {
                        // Only synchronously walk small non-drive subfolders that are not yet indexed.
                        let small_uncovered: Vec<String> = uncovered
                            .iter()
                            .filter(|r| !is_drive_root(r))
                            .cloned()
                            .collect();
                        if !small_uncovered.is_empty() && !cancel.load(Ordering::Relaxed) {
                            let mut sub_opts = opts.clone();
                            sub_opts.roots = small_uncovered;
                            if let Ok((walk_hits, walk_trunc)) =
                                crate::tools::search_files_advanced(&sub_opts, cancel)
                            {
                                truncated |= walk_trunc;
                                hits.extend(walk_hits);
                            }
                        }
                    }
                }
                if v3_targets.len() > 1 || !uncovered.is_empty() {
                    hits.sort_by(|a, b| {
                        hit_match_rank(&a.name, &q)
                            .cmp(&hit_match_rank(&b.name, &q))
                            .then_with(|| a.name.len().cmp(&b.name.len()))
                            .then_with(|| a.path.cmp(&b.path))
                    });
                }
                if hits.len() > q.max_hits {
                    hits.truncate(q.max_hits);
                    truncated = true;
                }
                let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
                let mode = if modes.len() == 1 {
                    modes[0].to_string()
                } else {
                    "mixed".to_string()
                };
                self.record_query(elapsed_ms, "index");
                return Some(Ok(IndexedSearch {
                    hits,
                    truncated,
                    elapsed_ms,
                    mode,
                }));
            }
        }

        // Fallback to v1 volumes if a volume wasn't present in v3 snapshot.
        let mut targets: Vec<(Arc<RwLock<VolumeIndex>>, u32)> = Vec::new();
        for raw in &opts.roots {
            let norm = local_path_string(&normalize_local_path(raw));
            targets.push(self.resolve(&norm)?);
        }
        let mut hits = Vec::new();
        let mut truncated = false;
        let mut modes: Vec<&'static str> = Vec::new();
        for (vol, scope) in targets {
            if cancel.load(Ordering::Relaxed) || hits.len() >= q.max_hits {
                break;
            }
            let g = vol.read().ok()?;
            if !modes.contains(&g.mode.as_str()) {
                modes.push(g.mode.as_str());
            }
            let (h, t) = query_hits(&g, &q, scope, cancel);
            truncated |= t;
            hits.extend(h);
        }
        if hits.len() > q.max_hits {
            hits.truncate(q.max_hits);
            truncated = true;
        }
        let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
        let mode = if modes.len() == 1 {
            modes[0].to_string()
        } else {
            "mixed".to_string()
        };
        self.record_query(elapsed_ms, "index");
        Some(Ok(IndexedSearch {
            hits,
            truncated,
            elapsed_ms,
            mode,
        }))
    }

    pub fn record_query(&self, ms: f64, source: &str) {
        if let Ok(mut g) = self.last_query.lock() {
            *g = Some(((ms * 100.0).round() / 100.0, source.to_string()));
        }
    }
}

fn hit_match_rank(name: &str, q: &IndexQuery) -> u8 {
    let Some(t0) = q.tokens.first() else {
        return 2;
    };
    if q.tokens.len() == 1 {
        if q.case_sensitive {
            if name == t0 {
                0
            } else if name.starts_with(t0.as_str()) {
                1
            } else {
                2
            }
        } else {
            let low = name.to_lowercase();
            if low == *t0 {
                0
            } else if low.starts_with(t0.as_str()) {
                1
            } else {
                2
            }
        }
    } else if q.case_sensitive {
        if name.starts_with(t0.as_str()) { 1 } else { 2 }
    } else if name.to_lowercase().starts_with(t0.as_str()) {
        1
    } else {
        2
    }
}

fn covers(root: &str, path_low: &str) -> bool {
    let r = trim_root(root).to_lowercase();
    path_low == r
        || path_low
            .strip_prefix(&r)
            .is_some_and(|rest| rest.starts_with('\\'))
}

/// Local fixed drives (the default reindex scope).
pub fn default_roots() -> Vec<String> {
    list_windows_drives()
        .into_iter()
        .filter(|d| d.drive_type == "fixed")
        .map(|d| d.path)
        .collect()
}

// --- Tests -----------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "owl-ntfs-index-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn opts(root: &str, query: &str) -> SearchOptions {
        SearchOptions {
            roots: vec![root.to_string()],
            query: query.to_string(),
            max_hits: 200,
            ..Default::default()
        }
    }

    fn q(query: &str) -> IndexQuery {
        IndexQuery::from_options(&opts("C:\\", query)).unwrap()
    }

    /// 1,000 folders × 1,000 entries with ASCII, mixed-case and CJK names.
    fn synthetic(n_dirs: u32, per_dir: u32) -> VolumeIndex {
        let mut v = VolumeIndex::new("Z:\\", IndexMode::FastScan);
        let words = [
            "Report", "invoice", "Photo", "notes", "Budget", "项目", "报告", "設計",
        ];
        for d in 0..n_dirs {
            let dir = v.push(&format!("Folder_{d:04}"), 0, FLAG_DIR | FLAG_META, 0, 0, 0);
            for f in 0..per_dir.saturating_sub(1) {
                let w = words[((d + f) % words.len() as u32) as usize];
                let ext = ["txt", "rs", "docx", "png"][(f % 4) as usize];
                v.push(
                    &format!("{w}_{d}_{f}.{ext}"),
                    dir,
                    FLAG_META,
                    u64::from(f) * 100,
                    1_700_000_000,
                    0,
                );
            }
        }
        v
    }

    #[test]
    fn query_over_one_million_records_is_well_under_270ms() {
        let build = Instant::now();
        let v = synthetic(1000, 1000);
        let build_ms = build.elapsed().as_millis();
        assert_eq!(v.len(), 1_000_000);
        let cancel = AtomicBool::new(false);

        // Warm-up (page in the arena), then measure several query shapes.
        let _ = query_hits(&v, &q("report"), 0, &cancel);
        let shapes = [
            ("multi-token rare", "report 777_"),
            ("single token", "budget_42_"),
            ("cjk", "报告 99_"),
            ("no match", "zzzz-not-there"),
            ("broad (top-N early exit)", "photo"),
        ];
        let mut worst = 0f64;
        for (label, query) in shapes {
            let iq = q(query);
            let t = Instant::now();
            let (hits, _) = query_hits(&v, &iq, 0, &cancel);
            let ms = t.elapsed().as_secs_f64() * 1000.0;
            worst = worst.max(ms);
            println!(
                "[bench] 1,000,000 records · {label:<26} \"{query}\" -> {} hits in {ms:.2} ms",
                hits.len()
            );
            assert!(ms < 270.0, "{label} query took {ms:.2} ms");
        }
        println!("[bench] synthetic build {build_ms} ms, worst query {worst:.2} ms");
        let (hits, _) = query_hits(&v, &q("report 777_"), 0, &cancel);
        assert!(!hits.is_empty());
        assert!(hits.iter().all(|h| {
            let n = h.name.to_lowercase();
            n.contains("report") && n.contains("777_")
        }));
        assert!(hits[0].path.starts_with("Z:\\Folder_"));
    }

    #[test]
    fn binary_index_round_trips_and_rejects_corruption() {
        let mut v = synthetic(20, 50);
        v.mode = IndexMode::FastScan;
        v.journal_id = 42;
        v.next_usn = 9_001;
        v.scan_ms = 1234;
        v.denied_dirs = 3;
        v.fallback_reason = Some("volume handle denied (not elevated)".into());
        let idx = v.push("Renamed File.TXT", 1, FLAG_META, 77, 1_700_000_001, 0);
        v.rename(idx, "最终 Final.TXT");
        v.mark_deleted(2);

        let dir = temp_dir("persist");
        let path = v.save(&dir).unwrap();
        assert_eq!(
            path.file_name().unwrap().to_string_lossy(),
            index_file_name("Z:\\")
        );
        let loaded = VolumeIndex::load(&path).unwrap();
        assert_eq!(loaded.root, v.root);
        assert_eq!(loaded.mode, v.mode);
        assert_eq!(loaded.recs, v.recs);
        assert_eq!(loaded.arena, v.arena);
        assert_eq!(loaded.size, v.size);
        assert_eq!(loaded.mtime, v.mtime);
        assert_eq!(loaded.len(), v.len());
        assert_eq!(loaded.journal_id, 42);
        assert_eq!(loaded.next_usn, 9_001);
        assert_eq!(loaded.scan_ms, 1234);
        assert_eq!(loaded.denied_dirs, 3);
        assert_eq!(loaded.fallback_reason, v.fallback_reason);
        assert_eq!(loaded.path_of(idx), "Z:\\Folder_0000\\最终 Final.TXT");

        // MFT volumes also persist the FRN column.
        let mft = build_from_usn_records(
            "Y:\\",
            5,
            &[UsnRecord {
                frn: 100,
                parent_frn: 5,
                usn: 1,
                reason: 0,
                attributes: FILE_ATTRIBUTE_DIRECTORY,
                name: "Docs".into(),
            }],
        );
        let back = VolumeIndex::from_bytes(&mft.to_bytes()).unwrap();
        assert_eq!(back.frn, vec![5, 100]);
        assert_eq!(back.mode, IndexMode::MftUsn);

        // Corruption and truncation are rejected, never half-loaded.
        let mut bytes = fs::read(&path).unwrap();
        let mid = bytes.len() / 2;
        bytes[mid] ^= 0xFF;
        assert!(VolumeIndex::from_bytes(&bytes).is_err());
        let good = fs::read(&path).unwrap();
        assert!(VolumeIndex::from_bytes(&good[..good.len() - 9]).is_err());
        assert!(VolumeIndex::from_bytes(b"not an index at all").is_err());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn fast_scan_fallback_handles_tokens_cjk_filters_cancel_and_refresh() {
        let dir = temp_dir("scan");
        fs::create_dir_all(dir.join("src").join("深层 目录")).unwrap();
        fs::create_dir_all(dir.join("node_modules").join("pkg")).unwrap();
        fs::write(dir.join("Quarterly Report 2026.docx"), b"x").unwrap();
        fs::write(dir.join("report-draft.txt"), b"hello").unwrap();
        fs::write(dir.join("src").join("main.rs"), b"fn main() {}").unwrap();
        fs::write(
            dir.join("src").join("深层 目录").join("季度报告 最终版.md"),
            b"# hi",
        )
        .unwrap();
        fs::write(dir.join("node_modules").join("pkg").join("report.js"), b"").unwrap();
        fs::write(dir.join("big.bin"), vec![0u8; 4096]).unwrap();

        let root = local_path_string(&dir);
        let cancel = AtomicBool::new(false);
        let reports = AtomicUsize::new(0);
        let vol = fast_scan(
            &root,
            &cancel,
            &|_| {
                reports.fetch_add(1, Ordering::Relaxed);
            },
            Some("folder scope (MFT requires a drive root)".into()),
        )
        .unwrap();
        assert_eq!(vol.mode, IndexMode::FastScan);
        assert!(reports.load(Ordering::Relaxed) >= 1);
        // node_modules is skipped like the walker search.
        assert!(
            vol.recs
                .iter()
                .all(|r| vol.fold_bytes(r) != b"node_modules")
        );

        let run = |query: &str, f: &dyn Fn(&mut SearchOptions)| {
            let mut o = opts(&root, query);
            f(&mut o);
            let iq = IndexQuery::from_options(&o).unwrap();
            let (hits, _) = query_hits(&vol, &iq, 0, &cancel);
            let mut names: Vec<String> = hits.into_iter().map(|h| h.name).collect();
            names.sort();
            names
        };
        // Multi-token, any order, case-insensitive.
        assert_eq!(
            run("2026 REPORT", &|_| {}),
            vec!["Quarterly Report 2026.docx"]
        );
        assert_eq!(
            run("report", &|_| {}),
            vec!["Quarterly Report 2026.docx", "report-draft.txt"]
        );
        // CJK tokens and CJK folder names.
        assert_eq!(run("报告 最终", &|_| {}), vec!["季度报告 最终版.md"]);
        assert_eq!(run("深层", &|_| {}), vec!["深层 目录"]);
        // Extension and size filters.
        assert_eq!(
            run("report", &|o| o.extensions = vec!["*.txt".into()]),
            vec!["report-draft.txt"]
        );
        assert_eq!(run("", &|o| o.min_size_bytes = Some(1000)), vec!["big.bin"]);
        // `*` lists everything like the walker; an empty query lists nothing.
        assert_eq!(run("*", &|_| {}).len(), vol.len());
        assert!(run("", &|_| {}).is_empty());
        // Case-sensitive and regex.
        assert!(run("REPORT", &|o| o.case_sensitive = true).is_empty());
        assert_eq!(run(r"^main\.rs$", &|o| o.use_regex = true), vec!["main.rs"]);
        // Paths are reconstructed under the scanned root.
        let iq = q("main.rs");
        let (hits, _) = query_hits(&vol, &iq, 0, &cancel);
        assert_eq!(hits[0].path, format!("{root}\\src\\main.rs"));
        assert_eq!(hits[0].dir_path, format!("{root}\\src"));
        assert_eq!(hits[0].size_bytes, 12);
        // Scope restriction to a sub-folder.
        let src = vol.find_path(&format!("{root}\\src")).unwrap();
        let (scoped, _) = query_hits(&vol, &q("report"), src, &cancel);
        assert!(scoped.is_empty());

        // Cancellation: a pre-cancelled query and build return nothing.
        let stop = AtomicBool::new(true);
        let (none, _) = query_hits(&vol, &q("report"), 0, &stop);
        assert!(none.is_empty());
        assert!(fast_scan(&root, &stop, &|_| {}, None).is_err());

        // Incremental refresh of a watched folder: add, delete.
        let mut vol = vol;
        fs::write(dir.join("src").join("新しい report.rs"), b"").unwrap();
        fs::remove_file(dir.join("report-draft.txt")).unwrap();
        assert!(vol.refresh_dir(&format!("{root}\\src")) >= 1);
        assert!(vol.refresh_dir(&root) >= 1);
        let after: Vec<String> = query_hits(&vol, &q("report"), 0, &cancel)
            .0
            .into_iter()
            .map(|h| h.name)
            .collect();
        assert!(after.contains(&"新しい report.rs".to_string()));
        assert!(!after.contains(&"report-draft.txt".to_string()));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn non_elevated_volume_access_falls_back_to_fast_scan_with_reason() {
        // On a standard (non-admin) token `\\.\C:` is denied; elevated runs
        // may be granted. Either way the classification must be explicit.
        let access = probe_volume_access("C:\\");
        match &access {
            VolumeAccess::Denied => {
                let err = build_mft("C:\\", &AtomicBool::new(true), &|_| {}, None)
                    .err()
                    .expect("denied volume must report a fallback reason");
                assert!(err.contains("denied"), "{err}");
                // A donor without a running worker falls back the same way.
                let donor: VolumeDonor = Arc::new(|_| anyhow::bail!("elevated worker not running"));
                let err = build_mft("C:\\", &AtomicBool::new(true), &|_| {}, Some(&donor))
                    .err()
                    .expect("failed donation must report a fallback reason");
                assert!(err.contains("denied"), "{err}");
            }
            VolumeAccess::Granted | VolumeAccess::NotNtfs(_) | VolumeAccess::Failed(_) => {}
        }
        println!("[probe] \\\\.\\C: access = {access:?}");

        // Folder scopes always use the fast-scan fallback and say why.
        let dir = temp_dir("fallback");
        fs::write(dir.join("alpha.txt"), b"a").unwrap();
        let root = local_path_string(&dir);
        let vol = build_index(&root, &AtomicBool::new(false), &|_| {}).unwrap();
        assert_eq!(vol.mode, IndexMode::FastScan);
        assert!(
            vol.fallback_reason
                .as_deref()
                .is_some_and(|r| r.contains("folder scope"))
        );
        assert_eq!(vol.len(), 1);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn usn_records_parse_and_apply_create_rename_delete() {
        let rec = |frn, parent, usn, reason, attrs, name: &str| UsnRecord {
            frn,
            parent_frn: parent,
            usn,
            reason,
            attributes: attrs,
            name: name.into(),
        };
        let enum_recs = vec![
            rec(10, 5, 1, 0, FILE_ATTRIBUTE_DIRECTORY, "Users"),
            rec(11, 10, 2, 0, FILE_ATTRIBUTE_DIRECTORY, "demo"),
            rec(12, 11, 3, 0, 0, "notes.txt"),
            rec(13, 999, 4, 0, FILE_ATTRIBUTE_HIDDEN, "orphan.sys"),
        ];
        let mut buf = Vec::new();
        for r in &enum_recs {
            buf.extend(encode_usn_record_v2(r));
        }
        let parsed = parse_usn_records(&buf);
        assert_eq!(parsed, enum_recs);
        // Truncated trailing record is ignored, not misread.
        assert_eq!(parse_usn_records(&buf[..buf.len() - 3]).len(), 3);

        let mut v = build_from_usn_records("C:\\", 5, &parsed);
        assert_eq!(v.len(), 4);
        let notes = v.find_path("C:\\Users\\demo").unwrap();
        assert_eq!(v.name(notes), "demo");
        let cancel = AtomicBool::new(false);
        let hit = &query_hits(&v, &q("notes"), 0, &cancel).0[0];
        assert_eq!(hit.path, "C:\\Users\\demo\\notes.txt");
        // Orphans attach to the root rather than disappearing.
        assert_eq!(
            query_hits(&v, &q("orphan"), 0, &cancel).0[0].path,
            "C:\\orphan.sys"
        );

        let journal = vec![
            rec(20, 11, 10, USN_REASON_FILE_CREATE, 0, "新建 报告.docx"),
            rec(12, 11, 11, USN_REASON_RENAME_OLD_NAME, 0, "notes.txt"),
            rec(12, 10, 12, 0x2000, 0, "renamed-notes.md"),
            rec(13, 999, 13, USN_REASON_FILE_DELETE, 0, "orphan.sys"),
        ];
        let mut jbuf = Vec::new();
        for r in &journal {
            jbuf.extend(encode_usn_record_v2(r));
        }
        let changed = v.apply_usn(&parse_usn_records(&jbuf));
        assert!(changed >= 3);
        assert_eq!(v.next_usn, 13);
        let names = |v: &VolumeIndex, s: &str| -> Vec<String> {
            query_hits(v, &q(s), 0, &cancel)
                .0
                .into_iter()
                .map(|h| h.path)
                .collect()
        };
        assert_eq!(names(&v, "报告"), vec!["C:\\Users\\demo\\新建 报告.docx"]);
        assert_eq!(names(&v, "renamed"), vec!["C:\\Users\\renamed-notes.md"]);
        assert!(names(&v, "notes.txt").is_empty());
        assert!(names(&v, "orphan").is_empty());
        assert_eq!(v.len(), 4);
    }

    #[test]
    fn service_reindexes_scope_answers_search_and_reports_status() {
        let dir = temp_dir("svc");
        let idx_dir = temp_dir("svc-cache");
        fs::create_dir_all(dir.join("docs")).unwrap();
        fs::write(dir.join("docs").join("Owl Search Plan.md"), b"plan").unwrap();
        let root = local_path_string(&dir);
        let events: Arc<Mutex<Vec<String>>> = Arc::default();
        let ev = Arc::clone(&events);
        let svc = SearchIndexService::new(
            idx_dir.clone(),
            Arc::new(move |name, _| ev.lock().unwrap().push(name.to_string())),
        );
        assert_eq!(svc.status()["state"], "empty");
        assert!(
            svc.try_search(&opts(&root, "plan"), &AtomicBool::new(false))
                .is_none()
        );

        let (tx, rx) = std::sync::mpsc::channel();
        assert!(svc.start_reindex(
            vec![root.clone()],
            Arc::new(AtomicBool::new(false)),
            Box::new(move || {
                let _ = tx.send(());
            }),
        ));
        rx.recv_timeout(Duration::from_secs(30)).unwrap();
        // Wait for the build thread to publish the final status.
        let deadline = Instant::now() + Duration::from_secs(5);
        while svc.is_building() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        let st = svc.status();
        assert_eq!(st["state"], "ready");
        assert_eq!(st["mode"], "fast-scan");
        assert_eq!(st["entries"], 2);
        // Dead v1 `idx-*.bin` is retired (R-100 Defense #2); only versioned `.v3.bin` is written.
        assert!(!idx_dir.join(index_file_name(&root)).exists());
        assert!(
            fs::read_dir(&idx_dir)
                .unwrap()
                .flatten()
                .any(|e| e.file_name().to_string_lossy().ends_with(".v3.bin"))
        );

        let res = svc
            .try_search(
                &opts(&format!("{root}\\docs"), "owl plan"),
                &AtomicBool::new(false),
            )
            .expect("covered scope uses the index")
            .unwrap();
        assert_eq!(res.hits.len(), 1);
        assert_eq!(res.mode, "fast-scan");
        assert!(res.elapsed_ms < 270.0);
        assert_eq!(svc.status()["lastQuerySource"], "index");
        // Content search is never answered from the name index.
        let mut content = opts(&root, "plan");
        content.search_content = true;
        assert!(svc.try_search(&content, &AtomicBool::new(false)).is_none());

        // A fresh service loads the persisted index lazily.
        let svc2 = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        assert_eq!(svc2.status()["entries"], 2);
        let ev = events.lock().unwrap();
        assert!(ev.iter().any(|e| e == "search.index_status"));
        drop(ev);
        fs::remove_dir_all(&dir).ok();
        fs::remove_dir_all(&idx_dir).ok();
    }

    fn wait_idle(svc: &Arc<SearchIndexService>, within: Duration) {
        let deadline = Instant::now() + within;
        while svc.is_building() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!svc.is_building(), "index build did not finish");
    }

    #[test]
    fn raw_mft_snapshot_index_carries_sizes_times_and_hidden_flags() {
        use crate::mft_scan::tests::{REC, SECTOR, synthetic_mft};
        let raw = synthetic_mft();
        let snap = mft_scan::scan_stream_with(
            &mut std::io::Cursor::new(raw.clone()),
            (raw.len() / REC) as u64,
            REC,
            SECTOR,
            "Z:\\",
            0,
            0,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let vol = build_from_mft_snapshot("Z:\\", &snap);
        assert_eq!(vol.mode, IndexMode::MftUsn);
        let users = vol.find_path("Z:\\Users").expect("Users dir");
        assert!(vol.is_dir(users));
        // The search index keeps reparse points the disk scanner skips.
        assert!(vol.find_path("Z:\\Junction").is_some());
        let a = (0..vol.recs.len() as u32)
            .find(|i| vol.name(*i) == "a.bin")
            .unwrap();
        let r = vol.recs[a as usize];
        assert_ne!(r.flags & FLAG_META, 0, "sizes come from the MFT, no stat");
        assert_eq!(vol.size[a as usize], 5000);
        assert_eq!(vol.path_of(a), "Z:\\Users\\a.bin");
        assert_eq!(vol.frn[a as usize] & 0xffff_ffff_ffff, 17);
        // Hard link: both names indexed.
        let links = (0..vol.recs.len() as u32)
            .filter(|i| vol.name(*i) == "link.dat")
            .count();
        assert_eq!(links, 2);
        // A size filter is answered from the index without touching Z:\.
        let mut o = opts("Z:\\", "a");
        o.min_size_bytes = Some(4000);
        let q = IndexQuery::from_options(&o).unwrap();
        let (hits, _) = query_hits(&vol, &q, 0, &AtomicBool::new(false));
        let names: Vec<&str> = hits.iter().map(|h| h.name.as_str()).collect();
        assert!(names.contains(&"a.bin"), "{names:?}");
        assert!(names.contains(&"fragmented.vhd"), "{names:?}");
        let a_hit = hits.iter().find(|h| h.name == "a.bin").unwrap();
        assert_eq!(a_hit.size_bytes, 5000);
        // Last-write time decoded from `$STANDARD_INFORMATION` (+8).
        assert_eq!(vol.mtime[users as usize], 1_655_526_400);
    }

    #[test]
    fn find_path_cache_is_validated_after_rename_and_delete() {
        let mut vol = VolumeIndex::new("Z:\\", IndexMode::FastScan);
        let a = vol.push("Alpha", 0, FLAG_DIR | FLAG_META, 0, 0, 0);
        let b = vol.push("Beta", a, FLAG_DIR | FLAG_META, 0, 0, 0);
        assert_eq!(vol.find_path("Z:\\alpha\\BETA"), Some(b));
        assert_eq!(vol.path_cache.lock().unwrap().len(), 1);
        assert_eq!(vol.find_path("z:\\Alpha\\Beta\\"), Some(b), "cache hit");
        vol.rename(b, "Gamma");
        assert_eq!(
            vol.find_path("Z:\\Alpha\\Beta"),
            None,
            "stale entry rejected"
        );
        assert_eq!(vol.find_path("Z:\\Alpha\\Gamma"), Some(b));
        vol.mark_deleted(b);
        assert_eq!(vol.find_path("Z:\\Alpha\\Gamma"), None);
        assert_eq!(vol.find_path("Z:\\"), Some(0));
    }

    fn content_fixture(tag: &str) -> PathBuf {
        let dir = temp_dir(tag);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("node_modules").join("dep")).unwrap();
        fs::create_dir_all(dir.join("Windows")).unwrap();
        fs::write(
            dir.join("src").join("main.rs"),
            "fn main() {\n    owl_token();\n}\n",
        )
        .unwrap();
        fs::write(dir.join("notes.md"), "# 笔记\n猫头鹰 owl_token\n").unwrap();
        fs::write(dir.join("lib.dll"), "owl_token").unwrap();
        fs::write(
            dir.join("node_modules").join("dep").join("x.js"),
            "owl_token",
        )
        .unwrap();
        fs::write(dir.join("Windows").join("w.txt"), "owl_token").unwrap();
        dir
    }

    #[test]
    fn content_candidates_follow_walk_rules_and_feed_the_pool() {
        let dir = content_fixture("cc");
        let idx_dir = temp_dir("cc-cache");
        let root = local_path_string(&dir);
        let svc = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        let mut o = opts(&root, "OWL_TOKEN");
        o.search_content = true;
        assert!(
            svc.content_candidates(&o, &AtomicBool::new(false))
                .is_none()
        );
        assert!(svc.start_reindex(
            vec![root.clone()],
            Arc::new(AtomicBool::new(false)),
            Box::new(|| {})
        ));
        wait_idle(&svc, Duration::from_secs(30));
        // fast_scan already drops node_modules; add it back to prove the
        // candidate filter applies SKIP_DIRS itself (MFT indexes keep them).
        {
            let vols = svc.volumes.read().unwrap();
            let mut g = vols[0].write().unwrap();
            let nm = g.push("node_modules", 0, FLAG_DIR | FLAG_META, 0, 0, 0);
            g.push("x.js", nm, FLAG_META, 9, 0, 0);
        }
        let cands = svc
            .content_candidates(&o, &AtomicBool::new(false))
            .expect("covered root");
        let mut paths = Vec::new();
        cands.fill(0, cands.len(), &mut paths);
        let mut names: Vec<String> = paths
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, vec!["main.rs", "notes.md"]);
        assert_eq!(cands.mode, "fast-scan");
        let (hits, _) =
            crate::content_search::search_candidates(&o, &cands, &AtomicBool::new(false)).unwrap();
        let mut lines: Vec<String> = hits.iter().filter_map(|h| h.line.clone()).collect();
        lines.sort();
        assert_eq!(lines, vec!["L2: owl_token();", "L2: 猫头鹰 owl_token"]);
        // A scope inside `Windows` searches it.
        let mut w = o.clone();
        w.roots = vec![format!("{root}\\Windows")];
        let c = svc.content_candidates(&w, &AtomicBool::new(false)).unwrap();
        assert_eq!(c.len(), 1);
        // An explicit extension filter re-admits binary-listed types.
        let mut d = o.clone();
        d.extensions = vec!["dll".into()];
        assert_eq!(
            svc.content_candidates(&d, &AtomicBool::new(false))
                .unwrap()
                .len(),
            1
        );
        // Name search is unaffected.
        assert!(
            svc.content_candidates(&opts(&root, "x"), &AtomicBool::new(false))
                .is_none()
        );
        svc.shutdown();
        fs::remove_dir_all(&dir).ok();
        fs::remove_dir_all(&idx_dir).ok();
    }

    #[test]
    fn auto_index_env_override_parses() {
        assert!(!parse_auto_index(Some("0"), true));
        assert!(!parse_auto_index(Some(" off "), true));
        assert!(!parse_auto_index(Some("FALSE"), true));
        assert!(parse_auto_index(Some("1"), false));
        assert!(parse_auto_index(Some("yes"), false));
        assert!(parse_auto_index(None, true));
        assert!(!parse_auto_index(Some("maybe"), false));
        // Unit tests are deterministic: no background warm-up by default
        // (unless the developer explicitly forces it on).
        if std::env::var("OWL_SEARCH_AUTO_INDEX").is_err() {
            assert!(!auto_index_default());
        }
    }

    #[test]
    fn warm_indexes_an_unindexed_folder_and_respects_disable_and_shutdown() {
        let dir = content_fixture("warm");
        let idx_dir = temp_dir("warm-cache");
        let root = local_path_string(&dir);
        let svc = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        svc.set_auto_index(false);
        assert!(!svc.warm(std::slice::from_ref(&root)), "disabled → no-op");
        assert!(!svc.is_building());

        svc.set_auto_index(true);
        let sub = format!("{root}\\src");
        assert!(svc.warm(std::slice::from_ref(&sub)));
        assert_eq!(svc.status()["autoIndex"], true);
        wait_idle(&svc, Duration::from_secs(30));
        let res = svc
            .try_search(&opts(&sub, "main"), &AtomicBool::new(false))
            .expect("warmed folder answers from the index")
            .unwrap();
        assert_eq!(res.hits.len(), 1);
        assert!(!svc.warm(std::slice::from_ref(&sub)), "already covered");
        // Remote / missing paths are never warmed.
        assert!(!svc.warm(&["sftp://host/x".into(), format!("{root}\\missing")]));

        // Warming the parent replaces the now-redundant child index.
        assert!(svc.warm(std::slice::from_ref(&root)));
        wait_idle(&svc, Duration::from_secs(30));
        let roots: Vec<String> = svc.status()["volumes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["root"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(roots, vec![root.clone()]);

        svc.shutdown();
        assert!(!svc.warm(std::slice::from_ref(&root)));
        assert!(!svc.start_reindex(
            vec![root.clone()],
            Arc::new(AtomicBool::new(false)),
            Box::new(|| {})
        ));
        fs::remove_dir_all(&dir).ok();
        fs::remove_dir_all(&idx_dir).ok();
    }

    #[test]
    fn shutdown_cancels_a_running_build_promptly() {
        // A synthetic tree large enough that a fast scan is still running.
        let dir = temp_dir("stop");
        for d in 0..60 {
            let sub = dir.join(format!("d{d}"));
            fs::create_dir_all(&sub).unwrap();
            for f in 0..60 {
                fs::write(sub.join(format!("f{f}.txt")), b"x").unwrap();
            }
        }
        let idx_dir = temp_dir("stop-cache");
        let svc = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        svc.set_auto_index(true);
        assert!(svc.warm(&[local_path_string(&dir)]));
        let t = Instant::now();
        svc.shutdown();
        assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
        assert!(!svc.is_building());
        assert_eq!(svc.threads.lock().unwrap().len(), 0);
        fs::remove_dir_all(&dir).ok();
        fs::remove_dir_all(&idx_dir).ok();
    }

    #[test]
    fn foreground_disk_scan_preempts_and_holds_off_index_warmups() {
        let dir = temp_dir("fg-scan-src");
        for d in 0..40 {
            let sub = dir.join(format!("d{d}"));
            fs::create_dir_all(&sub).unwrap();
            for f in 0..40 {
                fs::write(sub.join(format!("f{f}.txt")), b"x").unwrap();
            }
        }
        let idx_dir = temp_dir("fg-scan-cache");
        let svc = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        svc.set_auto_index(true);
        let root = local_path_string(&dir);
        assert!(svc.warm(std::slice::from_ref(&root)));
        let guard = svc.begin_foreground_scan();
        assert_eq!(svc.foreground_scans(), 1);
        wait_idle(&svc, Duration::from_secs(30));
        // No new warm-up may start while the Disk Scanner reads the `$MFT`.
        svc.warm_tried.lock().unwrap().clear();
        assert!(!svc.warm(std::slice::from_ref(&root)));
        assert!(!svc.is_building());
        assert!(svc.warm_preempted.load(Ordering::SeqCst));
        // Stop first so the guard's re-warm cannot touch real drives.
        svc.shutdown();
        drop(guard);
        assert_eq!(svc.foreground_scans(), 0);
        assert!(!svc.warm_preempted.load(Ordering::SeqCst));
        fs::remove_dir_all(&dir).ok();
        fs::remove_dir_all(&idx_dir).ok();
    }

    #[test]
    fn v3_cold_boot_skips_v1_heap_watch_uses_delta_and_reindex_swaps_versioned_mmap() {
        let dir = temp_dir("v3-lifecycle-root");
        let sub_a = dir.join("sub_a");
        let sub_b = dir.join("sub_b");
        fs::create_dir_all(&sub_a).unwrap();
        fs::create_dir_all(&sub_b).unwrap();
        fs::write(sub_a.join("initial_a.rs"), "needle_v3_content").unwrap();
        fs::write(sub_b.join("initial_b.txt"), "other").unwrap();

        let idx_dir = temp_dir("v3-lifecycle-cache");
        let root = local_path_string(&dir);

        // 1. Initial index build writes ONLY versioned `.v3.bin` mmap (no dead v1 `.bin`).
        let svc1 = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        assert!(svc1.start_reindex(
            vec![root.clone()],
            Arc::new(AtomicBool::new(false)),
            Box::new(|| {})
        ));
        wait_idle(&svc1, Duration::from_secs(30));
        let v3_gen1 = svc1.v3_volumes();
        assert_eq!(v3_gen1.len(), 1);
        assert!(v3_gen1[0].is_mmap(), "initial v3 must be file-backed mmap");
        let gen1_path = v3_gen1[0].file_path().unwrap().to_path_buf();
        assert!(
            !idx_dir.join(index_file_name(&root)).exists(),
            "dead v1 .bin must NOT be written during reindex"
        );
        assert!(gen1_path.exists());
        // Seed a stale legacy v1 `.bin` to verify cold boot reclaims it once v3 covers the volume.
        let stale_v1 = idx_dir.join(index_file_name(&root));
        fs::write(&stale_v1, b"legacy-v1-stale").unwrap();
        svc1.shutdown();
        drop(v3_gen1);
        drop(svc1);

        // 2. Cold boot on fresh SearchIndexService: mounts `.v3.bin` mmap, skips v1 heap, and reclaims stale v1 `.bin`!
        let svc2 = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        let st = svc2.status();
        assert_eq!(st["state"], "ready");
        assert!(
            !stale_v1.exists(),
            "cold boot must reclaim stale v1 .bin already covered by v3"
        );
        assert_eq!(
            svc2.loaded_v1_count(),
            0,
            "cold boot with v3 ready must NEVER eagerly load legacy v1 heap"
        );
        let v3_loaded = svc2.v3_volumes();
        assert_eq!(v3_loaded.len(), 1);
        assert!(v3_loaded[0].is_mmap());
        assert_eq!(v3_loaded[0].file_path().unwrap(), gen1_path.as_path());
        drop(v3_loaded);

        // Content search also works directly from v3 mmap with 0 v1 heap!
        let mut co = opts(&root, "needle_v3_content");
        co.search_content = true;
        let cands = svc2
            .content_candidates(&co, &AtomicBool::new(false))
            .expect("v3 content candidates");
        assert_eq!(svc2.loaded_v1_count(), 0);
        let (chits, _) =
            crate::content_search::search_candidates(&co, &cands, &AtomicBool::new(false)).unwrap();
        assert_eq!(chits.len(), 1);
        assert_eq!(chits[0].name, "initial_a.rs");

        // 3. watch.changed (`refresh_dir`) updates v3 delta overlay IN-PLACE (zero full v3 rebuild!)
        fs::write(sub_a.join("live_watch_new.toml"), "hello world").unwrap();
        fs::remove_file(sub_a.join("initial_a.rs")).unwrap();
        let sub_a_str = local_path_string(&sub_a);
        let refreshed = svc2.refresh_dir(&sub_a_str);
        assert!(refreshed > 0);
        assert_eq!(
            svc2.v3_volumes()[0].file_path().unwrap(),
            gen1_path.as_path(),
            "watch.changed must update v3 delta overlay without rebuilding the v3 mmap file"
        );

        // New file is immediately searchable; deleted file is suppressed; scope & exts enforced on delta!
        let hit_new = svc2
            .try_search(&opts(&root, "live_watch_new"), &AtomicBool::new(false))
            .unwrap()
            .unwrap();
        assert_eq!(hit_new.hits.len(), 1);
        assert_eq!(hit_new.hits[0].name, "live_watch_new.toml");

        let hit_del = svc2
            .try_search(&opts(&root, "initial_a"), &AtomicBool::new(false))
            .unwrap()
            .unwrap();
        assert!(
            hit_del.hits.is_empty(),
            "deleted base file must be suppressed by delta overlay"
        );

        let sub_b_str = local_path_string(&sub_b);
        let hit_wrong_scope = svc2
            .try_search(&opts(&sub_b_str, "live_watch_new"), &AtomicBool::new(false))
            .unwrap()
            .unwrap();
        assert!(
            hit_wrong_scope.hits.is_empty(),
            "delta entry in sub_a must not leak into sub_b scope"
        );

        // 4. Live reindex while gen1 is actively mapped on Windows -> new versioned mmap + old file deleted!
        assert!(svc2.start_reindex(
            vec![root.clone()],
            Arc::new(AtomicBool::new(false)),
            Box::new(|| {})
        ));
        wait_idle(&svc2, Duration::from_secs(30));
        let v3_gen2 = svc2.v3_volumes();
        assert_eq!(v3_gen2.len(), 1);
        assert!(
            v3_gen2[0].is_mmap(),
            "live reindex on Windows must stay file-backed mmap (never Owned heap fallback)"
        );
        let gen2_path = v3_gen2[0].file_path().unwrap().to_path_buf();
        assert_ne!(gen1_path, gen2_path);
        assert!(gen2_path.exists());
        // While an earlier reader (`cands`) still holds an `Arc<MappedVolumeV3>` to gen1,
        // gen1 stays safely mapped and alive; the instant the last reader drops it, Drop unmaps
        // and deletes the superseded gen1 file cleanly on Windows!
        assert!(gen1_path.exists());
        drop(cands);
        assert!(
            !gen1_path.exists(),
            "superseded gen1 mmap file must be cleaned up after last reader unmaps"
        );

        svc2.shutdown();
        drop(v3_gen2);
        drop(svc2);
        fs::remove_dir_all(&dir).ok();
        fs::remove_dir_all(&idx_dir).ok();
    }

    #[test]
    fn c009_v1_upgrade_case_insensitive_anna_partial_coverage_and_multidrive_ranking() {
        let dir_a = temp_dir("c009-drv-a");
        let dir_b = temp_dir("c009-drv-b");
        let dir_c_unindexed = temp_dir("c009-drv-c");
        let sub_a = dir_a.join("nested");
        fs::create_dir_all(&sub_a).unwrap();
        // Drive A: 70 prefix/substring hits (`anna_extra_00.txt` .. `anna_extra_69.txt`)
        for i in 0..70 {
            fs::write(sub_a.join(format!("anna_extra_{i:02}.txt")), "a").unwrap();
        }
        // Drive B: exact-name match `ANNA` + mixed-case `Anna_Report.md`
        fs::write(dir_b.join("ANNA"), "exact").unwrap();
        fs::write(dir_b.join("Anna_Report.md"), "report").unwrap();
        // Unindexed folder C: has one extra match (short name so it ranks inside top 60)
        fs::write(dir_c_unindexed.join("anna_c.txt"), "u").unwrap();

        let root_a = local_path_string(&dir_a);
        let root_b = local_path_string(&dir_b);
        let root_c = local_path_string(&dir_c_unindexed);
        let sub_a_str = local_path_string(&sub_a);

        let idx_dir = temp_dir("c009-cache");

        // 1. Seed legacy v1 `.bin` files (including a redundant subfolder v1 index `sub_a` AND a
        // 2-hour-old FastScan timestamp that used to trigger a 165s rebuild under 30-min STALE_SECS).
        let mut vol_a = fast_scan(&root_a, &AtomicBool::new(false), &|_| {}, None).unwrap();
        vol_a.built_at = now_unix().saturating_sub(2 * 3600);
        vol_a.save(&idx_dir).unwrap();
        let mut vol_sub = fast_scan(&sub_a_str, &AtomicBool::new(false), &|_| {}, None).unwrap();
        vol_sub.built_at = now_unix().saturating_sub(2 * 3600);
        vol_sub.save(&idx_dir).unwrap();
        let mut vol_b = fast_scan(&root_b, &AtomicBool::new(false), &|_| {}, None).unwrap();
        vol_b.built_at = now_unix().saturating_sub(2 * 3600);
        vol_b.save(&idx_dir).unwrap();

        // 2. Cold upgrade boot on fresh SearchIndexService:
        //    - migrates v1 -> v3 mmap
        //    - prunes redundant `sub_a` covered by `root_a`
        //    - does NOT trigger a stale background rebuild for a 2h-old FastScan index!
        let svc = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        svc.set_auto_index(true);
        let st = svc.status();
        assert_eq!(st["state"], "ready");
        assert_eq!(
            st["building"], false,
            "2h-old FastScan index must NOT trigger an immediate full-disk rebuild on startup"
        );
        assert_eq!(svc.loaded_v1_count(), 0);
        let v3_vols = svc.v3_volumes();
        assert_eq!(
            v3_vols.len(),
            2,
            "redundant subfolder index sub_a must be pruned when root_a covers it"
        );
        drop(v3_vols);

        // 3. Multi-root search for uppercase `ANNA` (caseSensitive: false):
        //    - MUST find exact match `ANNA` from Drive B at rank 0 even though Drive A has 70 hits!
        let mut multi = opts(&root_a, "ANNA");
        multi.roots = vec![root_a.clone(), root_b.clone()];
        multi.max_hits = 60;
        let res = svc
            .try_search(&multi, &AtomicBool::new(false))
            .expect("indexed multi-root search")
            .unwrap();
        assert_eq!(res.hits.len(), 60);
        assert_eq!(
            res.hits[0].name, "ANNA",
            "exact match ANNA from second root must rank #1 across all roots"
        );

        // 4. Partial coverage (`roots = [root_a, root_b, root_c_unindexed]`):
        //    MUST NOT discard indexed roots or return 0 hits!
        svc.set_auto_index(false);
        let mut partial = opts(&root_a, "ANNA");
        partial.roots = vec![root_a.clone(), root_b.clone(), root_c.clone()];
        partial.max_hits = 60;
        let res_partial = svc
            .try_search(&partial, &AtomicBool::new(false))
            .expect("partial coverage must still serve ready indexed roots")
            .unwrap();
        assert!(
            res_partial.hits.iter().any(|h| h.name == "ANNA"),
            "partial coverage search must return ready indexed hits immediately"
        );
        assert!(
            res_partial.hits.iter().any(|h| h.name == "anna_c.txt"),
            "small uncovered subfolder must be merged cleanly"
        );

        svc.shutdown();
        fs::remove_dir_all(&dir_a).ok();
        fs::remove_dir_all(&dir_b).ok();
        fs::remove_dir_all(&dir_c_unindexed).ok();
        fs::remove_dir_all(&idx_dir).ok();
    }

    /// Before/after timings on this checkout (`--ignored --nocapture`).
    #[test]
    #[ignore]
    fn bench_indexed_search_checkout() {
        let root = local_path_string(&normalize_local_path(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "\\..\\..\\.."
        )));
        for q in ["mft_scan", "ntfs index", "zz_no_such_token_qq"] {
            let t = Instant::now();
            let (hits, _) =
                crate::tools::search_files_advanced(&opts(&root, q), &AtomicBool::new(false))
                    .unwrap();
            println!(
                "[bench-walk] name {q:<22} -> {} hits in {:.2} ms",
                hits.len(),
                t.elapsed().as_secs_f64() * 1000.0
            );
        }
        let idx_dir = temp_dir("bench-cache");
        let svc = SearchIndexService::new(idx_dir.clone(), Arc::new(|_, _| {}));
        svc.set_auto_index(true);
        let t = Instant::now();
        assert!(svc.warm(std::slice::from_ref(&root)));
        wait_idle(&svc, Duration::from_secs(600));
        println!(
            "[bench-index] warm {} entries in {} ms",
            svc.status()["entries"],
            t.elapsed().as_millis()
        );
        for q in ["mft_scan", "ntfs index", "zz_no_such_token_qq"] {
            let t = Instant::now();
            let r = svc
                .try_search(&opts(&root, q), &AtomicBool::new(false))
                .unwrap()
                .unwrap();
            println!(
                "[bench-index] name {q:<22} -> {} hits in {:.2} ms",
                r.hits.len(),
                t.elapsed().as_secs_f64() * 1000.0
            );
        }
        for q in ["FSCTL_GET_NTFS_VOLUME_DATA", "zz_no_such_token_qq"] {
            let mut o = opts(&root, q);
            o.search_content = true;
            let t = Instant::now();
            let c = svc.content_candidates(&o, &AtomicBool::new(false)).unwrap();
            let n = c.len();
            let (hits, _) =
                crate::content_search::search_candidates(&o, &c, &AtomicBool::new(false)).unwrap();
            println!(
                "[bench-index] content {q:<28} -> {} hits over {n} candidates in {} ms",
                hits.len(),
                t.elapsed().as_millis()
            );
        }
        svc.shutdown();
        fs::remove_dir_all(&idx_dir).ok();
    }
}
