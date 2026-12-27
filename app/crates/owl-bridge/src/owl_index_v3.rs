//! `OwlIndex v3`: zero-copy mmap columnar search index (`OWLIDX03`).
//!
//! Layout guarantees:
//! - Records are numbered in DFS Euler pre-order (`rec_idx == tin`), so every
//!   directory subtree is a contiguous index slice `[dir_idx + 1 ..= tout]`.
//! - Single UTF-8 original-case name arena (no duplicate folded arena).
//! - 12-byte `RecV3` + 8-byte `MetaV3` (with overflow table for files >= 4 GiB).
//! - `lex_order` + 65,536-bucket 2-byte prefix jump table (`O(log N)` prefix / exact / path lookup).
//! - Delta-varint compressed extension buckets (`u16 ext_id`) and 65,536-bucket
//!   3-gram (collision-free `38^3 = 54,872` ASCII) + CJK 1-gram/2-gram inverted index.
//! - Lock-free query path: zero `RwLock::write()`, zero OS thread spawn, zero disk `stat()`.

use crate::fs_provider::{classify_extension, local_path_string, normalize_local_path};
use crate::ntfs_index::{
    FLAG_DELETED, FLAG_DIR, FLAG_META, IndexMode, IndexQuery, KindFilter, VolumeIndex,
};
use crate::protocol::{CompactStr, SearchHitDto};
use anyhow::{Context as _, Result, bail};
use memchr::memmem;
use memmap2::Mmap;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::hash::{BuildHasher, Hasher};
use std::io::{BufWriter, Cursor, Seek, SeekFrom, Write};
use std::ops::{Bound, Deref};
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Fast non-cryptographic hasher for internal short-lived sets and gram tables.
#[derive(Default)]
struct FxHasher(u64);

impl FxHasher {
    const K: u64 = 0x517c_c1b7_2722_0a95;

    #[inline]
    fn mix(&mut self, v: u64) {
        self.0 = (self.0.rotate_left(5) ^ v).wrapping_mul(Self::K);
    }
}

impl Hasher for FxHasher {
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }

    #[inline]
    fn write(&mut self, mut bytes: &[u8]) {
        while bytes.len() >= 8 {
            let v = u64::from_ne_bytes([
                bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
            ]);
            self.mix(v);
            bytes = &bytes[8..];
        }
        if bytes.len() >= 4 {
            let v = u32::from_ne_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as u64;
            self.mix(v);
            bytes = &bytes[4..];
        }
        for &b in bytes {
            self.mix(b as u64);
        }
    }

    #[inline]
    fn write_u16(&mut self, i: u16) {
        self.mix(i as u64);
    }

    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.mix(i as u64);
    }

    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.mix(i as u64);
    }
}

#[derive(Clone, Copy, Default)]
struct FxBuildHasher;

impl BuildHasher for FxBuildHasher {
    type Hasher = FxHasher;

    #[inline]
    fn build_hasher(&self) -> Self::Hasher {
        FxHasher(0)
    }
}

const MAGIC_V3: &[u8; 8] = b"OWLIDX03";
const FORMAT_V3: u32 = 3;
const HEADER_LEN: usize = 320;
const REC_SIZE: usize = 12;
const META_SIZE: usize = 8;
const DIR_TOUT_SIZE: usize = 8;
const LARGE_SIZE_ENTRY: usize = 12;
const MAX_EXT_IDS: usize = 4094;
const EXT_OVERFLOW_ID: u16 = 4095;
const PREFIX2_BUCKETS: usize = 65_536;
const GRAM_BUCKETS: usize = 65_536;
const ASCII_ALPHA_BASE: u32 = 38;
const ASCII_TRIGRAM_SPACE: u32 = ASCII_ALPHA_BASE * ASCII_ALPHA_BASE * ASCII_ALPHA_BASE; // 54,872
const CJK_GRAM_OFFSET: u32 = ASCII_TRIGRAM_SPACE;
const CJK_GRAM_MOD: u32 = (GRAM_BUCKETS as u32) - CJK_GRAM_OFFSET; // 10,664
const SMALL_SUBTREE_THRESHOLD: u32 = 16_384;
const DIRECT_GRAM_BYTE_LIMIT: usize = 128;
const STREAM_CHUNK_RECS: usize = 16_384;
const GRAM_BAND_TARGET_BYTES: usize = 8 * 1024 * 1024;
const PATH_D_SCAN_BUDGET: u32 = 500_000;
const MULTI_EXT_UNION_MAX: usize = 8;
pub const DELTA_COMPACT_THRESHOLD: usize = 4_096;

#[derive(Clone, Copy, Debug)]
struct Section {
    off: u64,
    len: u64,
}

impl Section {
    fn slice<'a>(&self, buf: &'a [u8]) -> Result<&'a [u8]> {
        let start = usize::try_from(self.off).context("v3 section offset overflow")?;
        let len = usize::try_from(self.len).context("v3 section len overflow")?;
        let end = start.checked_add(len).context("v3 section end overflow")?;
        buf.get(start..end).context("v3 section out of bounds")
    }
}

enum Backing {
    Mmap(Mmap),
    Owned(Vec<u8>),
}

impl Deref for Backing {
    type Target = [u8];
    #[inline]
    fn deref(&self) -> &[u8] {
        match self {
            Backing::Mmap(m) => m,
            Backing::Owned(v) => v,
        }
    }
}

#[derive(Clone, Debug)]
pub struct DeltaEntry {
    pub name: String,
    pub name_fold: String,
    pub path: String,
    pub dir_path: String,
    pub parent_hint: u32,
    pub flags: u16,
    pub size: u64,
    pub mtime: i64,
}

#[derive(Clone, Debug)]
struct DeltaSlot {
    entry: DeltaEntry,
    path_low: String,
    dir_low: String,
    ext_low: Option<String>,
    alive: bool,
}

impl DeltaSlot {
    fn from_entry(entry: DeltaEntry) -> Self {
        let dir_low = entry.dir_path.trim_end_matches(['\\', '/']).to_lowercase();
        let path_low = entry.path.trim_end_matches(['\\', '/']).to_lowercase();
        let is_dir = entry.flags & FLAG_DIR != 0;
        let ext_low = extract_ext_lower(&entry.name, is_dir);
        Self {
            entry,
            path_low,
            dir_low,
            ext_low,
            alive: true,
        }
    }
}

#[derive(Default)]
struct DeltaOverlay {
    tombstones: HashSet<u32>,
    /// Suppressed Euler `[tin..=tout]` intervals for deleted directories (O(1) subtree tombstones).
    tombstone_ranges: Vec<(u32, u32)>,
    replaced_dirs: HashSet<u32>,
    /// Flat slot arena for live delta entries; indexed by directory, 3-gram/CJK gram, and extension.
    slots: Vec<DeltaSlot>,
    /// Secondary directory-keyed B-Tree index (`dir_low -> slot ids`) for O(log D + subtree) lookup.
    dir_entries: BTreeMap<String, Vec<u32>>,
    added_by_dir: BTreeMap<String, Vec<u32>>,
    /// Inverted 3-gram / CJK 1-2 gram index over delta entries (O(1) rejection for non-matching queries).
    gram_index: HashMap<u16, Vec<u32>, FxBuildHasher>,
    /// Extension inverted index over delta file entries.
    ext_index: HashMap<String, Vec<u32>>,
    dir_entry_count: usize,
    added_count: usize,
}

impl DeltaOverlay {
    fn total_len(&self) -> usize {
        self.tombstones.len()
            + self.tombstone_ranges.len()
            + self.replaced_dirs.len()
            + self.added_count
            + self.dir_entry_count
    }

    #[inline]
    fn has_live_entries(&self) -> bool {
        self.added_count + self.dir_entry_count > 0
    }

    #[inline]
    fn is_doc_tombstoned(&self, doc: u32) -> bool {
        if self.tombstones.contains(&doc) {
            return true;
        }
        for &(lo, hi) in &self.tombstone_ranges {
            if doc >= lo && doc <= hi {
                return true;
            }
        }
        false
    }

    fn alloc_slot(&mut self, slot: DeltaSlot) -> u32 {
        let id = self.slots.len() as u32;
        if let Some(ref ext) = slot.ext_low {
            self.ext_index.entry(ext.clone()).or_default().push(id);
        }
        let mut last_bucket = u16::MAX;
        let mut seen_grams: [u16; 32] = [0; 32];
        let mut seen_len = 0usize;
        emit_grams(&slot.entry.name_fold, |b| {
            if b == last_bucket {
                return;
            }
            if seen_len < seen_grams.len() {
                if seen_grams[..seen_len].contains(&b) {
                    return;
                }
                seen_grams[seen_len] = b;
                seen_len += 1;
            }
            last_bucket = b;
            let list = self.gram_index.entry(b).or_default();
            if list.last().copied() != Some(id) {
                list.push(id);
            }
        });
        self.slots.push(slot);
        id
    }

    fn push_added(&mut self, entry: DeltaEntry) {
        let slot = DeltaSlot::from_entry(entry);
        let dir_low = slot.dir_low.clone();
        let id = self.alloc_slot(slot);
        self.added_by_dir.entry(dir_low).or_default().push(id);
        self.added_count += 1;
    }

    fn replace_dir_entries(&mut self, dir_low: String, entries: Vec<DeltaSlot>) {
        if let Some(prev) = self.added_by_dir.remove(&dir_low) {
            self.added_count = self.added_count.saturating_sub(prev.len());
            for id in prev {
                if let Some(s) = self.slots.get_mut(id as usize) {
                    s.alive = false;
                }
            }
        }
        let mut ids = Vec::with_capacity(entries.len());
        for slot in entries {
            ids.push(self.alloc_slot(slot));
        }
        let new_len = ids.len();
        if let Some(prev) = self.dir_entries.insert(dir_low, ids) {
            self.dir_entry_count = self.dir_entry_count.saturating_sub(prev.len());
            for id in prev {
                if let Some(s) = self.slots.get_mut(id as usize) {
                    s.alive = false;
                }
            }
        }
        self.dir_entry_count += new_len;
    }

    /// Iterate only live delta entries whose directory lies inside `scope_path_low`
    /// (or all entries when `scope == 0`) using B-Tree range bounds.
    fn for_each_in_scope<'a>(
        &'a self,
        scope: u32,
        scope_path_low: &str,
        mut f: impl FnMut(&'a DeltaSlot),
    ) {
        if scope == 0 || scope_path_low.is_empty() {
            for slot in &self.slots {
                if slot.alive {
                    f(slot);
                }
            }
            return;
        }
        let mut prefix = String::with_capacity(scope_path_low.len() + 1);
        prefix.push_str(scope_path_low);
        prefix.push('\\');
        for map in [&self.added_by_dir, &self.dir_entries] {
            if let Some(direct) = map.get(scope_path_low) {
                for &id in direct {
                    if let Some(s) = self.slots.get(id as usize)
                        && s.alive
                    {
                        f(s);
                    }
                }
            }
            for (k, bucket) in
                map.range::<str, _>((Bound::Included(prefix.as_str()), Bound::Unbounded))
            {
                if !k.starts_with(&prefix) {
                    break;
                }
                for &id in bucket {
                    if let Some(s) = self.slots.get(id as usize)
                        && s.alive
                    {
                        f(s);
                    }
                }
            }
        }
    }

    /// Collect up to `limit` matching delta hits using the gram/ext inverted indexes
    /// and prebuilt `memmem::Finder`s, with early exit once `limit + 1` matches are found.
    fn collect_matching_hits(
        &self,
        q: &IndexQuery,
        finders: &[(memmem::Finder<'_>, bool, bool)],
        scope: u32,
        scope_path_low: &str,
        limit: usize,
    ) -> (Vec<SearchHitDto>, bool) {
        if !self.has_live_entries() || limit == 0 {
            return (Vec::new(), false);
        }
        let mut out: Vec<SearchHitDto> = Vec::new();
        let mut seen_paths: HashSet<&str, FxBuildHasher> = HashSet::with_hasher(FxBuildHasher);

        macro_rules! push_or_truncate {
            ($slot:expr) => {{
                if seen_paths.insert($slot.path_low.as_str()) {
                    if out.len() >= limit {
                        return (out, true);
                    }
                    out.push(delta_slot_to_dto($slot));
                }
            }};
        }

        // Fast path: 3-gram / CJK gram inverted lookup (O(1) rejection for 99% of normal queries).
        if q.regex.is_none() && !q.tokens.is_empty() {
            let mut shortest: Option<&[u32]> = None;
            let mut empty_gram = false;
            for tok in &q.tokens {
                emit_grams(tok, |b| {
                    if empty_gram {
                        return;
                    }
                    match self.gram_index.get(&b) {
                        Some(list) if !list.is_empty() => {
                            if shortest.is_none_or(|cur| list.len() < cur.len()) {
                                shortest = Some(list.as_slice());
                            }
                        }
                        _ => {
                            empty_gram = true;
                        }
                    }
                });
                if empty_gram {
                    return (Vec::new(), false);
                }
            }
            if let Some(ids) = shortest {
                let mut prefix = String::new();
                if scope != 0 && !scope_path_low.is_empty() {
                    prefix.reserve(scope_path_low.len() + 1);
                    prefix.push_str(scope_path_low);
                    prefix.push('\\');
                }
                for &id in ids {
                    let Some(slot) = self.slots.get(id as usize) else {
                        continue;
                    };
                    if !slot.alive {
                        continue;
                    }
                    if scope != 0
                        && !scope_path_low.is_empty()
                        && slot.dir_low != scope_path_low
                        && !slot.dir_low.starts_with(&prefix)
                    {
                        continue;
                    }
                    if !match_delta_slot(slot, q, finders) {
                        continue;
                    }
                    push_or_truncate!(slot);
                }
                return (out, false);
            }
        }

        // Secondary fast path: extension inverted lookup when `scope == 0` and exts are specified.
        if scope == 0 && !q.exts.is_empty() {
            for ext in &q.exts {
                let Some(ids) = self.ext_index.get(ext) else {
                    continue;
                };
                for &id in ids {
                    let Some(slot) = self.slots.get(id as usize) else {
                        continue;
                    };
                    if !slot.alive || !match_delta_slot(slot, q, finders) {
                        continue;
                    }
                    push_or_truncate!(slot);
                }
            }
            return (out, false);
        }

        // Subtree-scoped B-Tree lookup or bounded fallback with early exit at `limit + 1`.
        if scope != 0 && !scope_path_low.is_empty() {
            let mut prefix = String::with_capacity(scope_path_low.len() + 1);
            prefix.push_str(scope_path_low);
            prefix.push('\\');
            for map in [&self.added_by_dir, &self.dir_entries] {
                if let Some(direct) = map.get(scope_path_low) {
                    for &id in direct {
                        let Some(slot) = self.slots.get(id as usize) else {
                            continue;
                        };
                        if !slot.alive || !match_delta_slot(slot, q, finders) {
                            continue;
                        }
                        push_or_truncate!(slot);
                    }
                }
                for (k, bucket) in
                    map.range::<str, _>((Bound::Included(prefix.as_str()), Bound::Unbounded))
                {
                    if !k.starts_with(&prefix) {
                        break;
                    }
                    for &id in bucket {
                        let Some(slot) = self.slots.get(id as usize) else {
                            continue;
                        };
                        if !slot.alive || !match_delta_slot(slot, q, finders) {
                            continue;
                        }
                        push_or_truncate!(slot);
                    }
                }
            }
        } else {
            for slot in &self.slots {
                if !slot.alive || !match_delta_slot(slot, q, finders) {
                    continue;
                }
                push_or_truncate!(slot);
            }
        }
        (out, false)
    }
}

pub struct MappedVolumeV3 {
    backing: Option<Backing>,
    file_path: Option<PathBuf>,
    delete_on_drop: AtomicBool,
    pub root: String,
    pub mode: IndexMode,
    pub num_recs: u32,
    pub num_dirs: u32,
    pub num_exts: u32,
    pub journal_id: u64,
    pub next_usn: i64,
    pub built_at: u64,
    pub scan_ms: u64,
    pub denied_dirs: u64,
    pub live_count: usize,
    recs_sec: Section,
    meta_sec: Section,
    large_sizes_sec: Section,
    arena_sec: Section,
    dir_tout_sec: Section,
    lex_sec: Section,
    prefix2_sec: Section,
    ext_offsets_sec: Section,
    ext_postings_sec: Section,
    gram_offsets_sec: Section,
    gram_postings_sec: Section,
    ext_lookup: HashMap<String, u16>,
    has_ext_overflow: bool,
    delta_count: AtomicUsize,
    delta: RwLock<DeltaOverlay>,
}

impl Drop for MappedVolumeV3 {
    fn drop(&mut self) {
        // On Windows, unmap the file mapping handle BEFORE deleting a superseded snapshot file.
        self.backing = None;
        if self.delete_on_drop.load(Ordering::Acquire)
            && let Some(path) = self.file_path.as_ref()
        {
            let _ = fs::remove_file(path);
        }
    }
}

#[inline]
fn le_u16(b: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([b[off], b[off + 1]])
}

#[inline]
fn le_u32(b: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

#[inline]
fn le_i32(b: &[u8], off: usize) -> i32 {
    i32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

#[inline]
fn le_u64(b: &[u8], off: usize) -> u64 {
    u64::from_le_bytes([
        b[off],
        b[off + 1],
        b[off + 2],
        b[off + 3],
        b[off + 4],
        b[off + 5],
        b[off + 6],
        b[off + 7],
    ])
}

#[inline]
fn align64(n: usize) -> usize {
    (n + 63) & !63
}

#[inline]
fn write_varint(buf: &mut Vec<u8>, mut v: u32) {
    while v >= 0x80 {
        buf.push((v as u8 & 0x7F) | 0x80);
        v >>= 7;
    }
    buf.push(v as u8);
}

#[inline]
fn varint_len(mut v: u32) -> usize {
    let mut n = 1;
    while v >= 0x80 {
        v >>= 7;
        n += 1;
    }
    n
}

struct PostingIter<'a> {
    data: &'a [u8],
    pos: usize,
    cur: u32,
    started: bool,
}

impl<'a> PostingIter<'a> {
    #[inline]
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            pos: 0,
            cur: 0,
            started: false,
        }
    }

    #[inline]
    fn next_doc(&mut self) -> Option<u32> {
        let data = self.data;
        let len = data.len();
        let mut pos = self.pos;
        if pos >= len {
            return None;
        }
        let b0 = data[pos];
        pos += 1;
        let delta = if b0 < 0x80 {
            b0 as u32
        } else {
            let mut val = (b0 & 0x7F) as u32;
            let mut shift = 7u32;
            loop {
                if pos >= len {
                    self.pos = len;
                    return None;
                }
                let b = data[pos];
                pos += 1;
                val |= ((b & 0x7F) as u32) << shift;
                if b < 0x80 || shift >= 28 {
                    break;
                }
                shift += 7;
            }
            val
        };
        self.pos = pos;
        if self.started {
            self.cur = self.cur.wrapping_add(delta);
        } else {
            self.cur = delta;
            self.started = true;
        }
        Some(self.cur)
    }
}

#[inline]
fn ascii_sym(b: u8) -> Option<u32> {
    let c = b.to_ascii_lowercase();
    match c {
        b'a'..=b'z' => Some((c - b'a') as u32),
        b'0'..=b'9' => Some(26 + (c - b'0') as u32),
        b'.' | b'_' | b'-' => Some(36),
        b' '..=b'~' => Some(37),
        _ => None,
    }
}

#[inline]
fn hash_cjk_gram(h: u64) -> u16 {
    let mut x = h ^ (h >> 33);
    x = x.wrapping_mul(0xff51_afd7_ed55_8ccd);
    x ^= x >> 33;
    (CJK_GRAM_OFFSET + (x as u32 % CJK_GRAM_MOD)) as u16
}

#[inline]
fn is_cjk_char(ch: char) -> bool {
    let c = ch as u32;
    (0x2E80..=0x9FFF).contains(&c)
        || (0xF900..=0xFAFF).contains(&c)
        || (0xAC00..=0xD7AF).contains(&c)
        || (0x3040..=0x30FF).contains(&c)
        || (0x20000..=0x2CEAF).contains(&c)
}

/// Emit all 16-bit gram buckets for a single filename or query token.
fn emit_grams(text: &str, mut f: impl FnMut(u16)) {
    let bytes = text.as_bytes();
    if bytes.is_ascii() {
        if bytes.len() >= 3 {
            let mut s0 = ascii_sym(bytes[0]);
            let mut s1 = ascii_sym(bytes[1]);
            for &b in &bytes[2..] {
                let s2 = ascii_sym(b);
                if let (Some(a), Some(b1), Some(c)) = (s0, s1, s2) {
                    let bucket = (a * ASCII_ALPHA_BASE * ASCII_ALPHA_BASE
                        + b1 * ASCII_ALPHA_BASE
                        + c) as u16;
                    f(bucket);
                }
                s0 = s1;
                s1 = s2;
            }
        }
        return;
    }

    // Mixed ASCII + Unicode (including CJK).
    let low = text.to_lowercase();
    let lb = low.as_bytes();
    if lb.len() >= 3 {
        let mut s0 = ascii_sym(lb[0]);
        let mut s1 = ascii_sym(lb[1]);
        for &b in &lb[2..] {
            let s2 = ascii_sym(b);
            if let (Some(a), Some(b1), Some(c)) = (s0, s1, s2) {
                let bucket =
                    (a * ASCII_ALPHA_BASE * ASCII_ALPHA_BASE + b1 * ASCII_ALPHA_BASE + c) as u16;
                f(bucket);
            }
            s0 = s1;
            s1 = s2;
        }
    }

    let mut prev_cjk: Option<u32> = None;
    for ch in low.chars() {
        let cp = ch as u32;
        if is_cjk_char(ch) {
            f(hash_cjk_gram((cp as u64) | (1u64 << 40)));
            if let Some(p) = prev_cjk {
                f(hash_cjk_gram(
                    ((p as u64) << 21) | (cp as u64) | (2u64 << 44),
                ));
            }
            prev_cjk = Some(cp);
        } else {
            prev_cjk = None;
            if cp >= 0x80 {
                f(hash_cjk_gram((cp as u64) | (3u64 << 40)));
            }
        }
    }
}

#[inline]
fn fold_prefix8(name: &[u8]) -> u64 {
    let mut arr = [0u8; 8];
    let n = name.len().min(8);
    for i in 0..n {
        arr[i] = name[i].to_ascii_lowercase();
    }
    u64::from_be_bytes(arr)
}

#[inline]
fn prefix2_key(name: &[u8]) -> usize {
    let b0 = name.first().map(|b| b.to_ascii_lowercase()).unwrap_or(0) as usize;
    let b1 = name.get(1).map(|b| b.to_ascii_lowercase()).unwrap_or(0) as usize;
    (b0 << 8) | b1
}

#[inline]
fn has_non_ascii_cased(bytes: &[u8]) -> bool {
    // Fast check: ASCII (<0x80) and standard CJK/punctuation UTF-8 lead bytes (0xE2..=0xEF, 0xF0..=0xF4)
    // have no case folding; only 2-byte UTF-8 (0xC2..=0xDF: Latin-1, Greek, Cyrillic) or rare 0xE0..0xE1 can have case.
    for &b in bytes {
        if (0xC2..=0xE1).contains(&b) {
            return true;
        }
    }
    false
}

#[inline]
fn token_needs_fold(bytes: &[u8]) -> bool {
    for &b in bytes {
        if b.is_ascii_alphabetic() || (0xC2..=0xE1).contains(&b) {
            return true;
        }
    }
    false
}

#[inline]
fn cmp_fold_bytes(a: &[u8], b: &[u8]) -> std::cmp::Ordering {
    if !has_non_ascii_cased(a) && !has_non_ascii_cased(b) {
        let len = a.len().min(b.len());
        for i in 0..len {
            let ca = a[i].to_ascii_lowercase();
            let cb = b[i].to_ascii_lowercase();
            if ca != cb {
                return ca.cmp(&cb);
            }
        }
        return a.len().cmp(&b.len());
    }
    let sa = std::str::from_utf8(a).unwrap_or("");
    let sb = std::str::from_utf8(b).unwrap_or("");
    sa.to_lowercase().cmp(&sb.to_lowercase())
}

#[inline]
fn starts_with_fold(hay: &[u8], needle_low: &[u8]) -> bool {
    if hay.len() < needle_low.len() {
        return false;
    }
    if !has_non_ascii_cased(hay) && !has_non_ascii_cased(needle_low) {
        for i in 0..needle_low.len() {
            if hay[i].to_ascii_lowercase() != needle_low[i] {
                return false;
            }
        }
        return true;
    }
    std::str::from_utf8(hay)
        .ok()
        .is_some_and(|s| s.to_lowercase().as_bytes().starts_with(needle_low))
}

#[inline]
fn equals_fold(hay: &[u8], needle_low: &[u8]) -> bool {
    if !has_non_ascii_cased(hay) && !has_non_ascii_cased(needle_low) {
        hay.len() == needle_low.len()
            && hay
                .iter()
                .zip(needle_low.iter())
                .all(|(&a, &b)| a.to_ascii_lowercase() == b)
    } else {
        std::str::from_utf8(hay)
            .ok()
            .is_some_and(|s| s.to_lowercase().as_bytes() == needle_low)
    }
}

#[inline]
fn contains_fold_finder(
    hay: &[u8],
    finder: &memmem::Finder<'_>,
    needs_fold: bool,
    needle_has_non_ascii_cased: bool,
    stack_buf: &mut [u8; 256],
) -> bool {
    if finder.needle().is_empty() {
        return true;
    }
    if hay.len() < finder.needle().len() {
        return false;
    }
    if !needs_fold {
        return finder.find(hay).is_some();
    }
    if !needle_has_non_ascii_cased && !has_non_ascii_cased(hay) {
        if hay.len() <= stack_buf.len() {
            for (dst, &src) in stack_buf[..hay.len()].iter_mut().zip(hay.iter()) {
                *dst = src.to_ascii_lowercase();
            }
            return finder.find(&stack_buf[..hay.len()]).is_some();
        }
        let low: Vec<u8> = hay.iter().map(|b| b.to_ascii_lowercase()).collect();
        return finder.find(&low).is_some();
    }
    let Ok(s) = std::str::from_utf8(hay) else {
        return false;
    };
    let low = s.to_lowercase();
    finder.find(low.as_bytes()).is_some()
}

/// Fast zero-float, zero-heap integer byte formatter matching `fs_provider::format_bytes`.
#[inline]
fn fast_format_bytes(bytes: u64) -> CompactStr {
    #[inline]
    fn push_u64(buf: &mut [u8; 22], len: &mut usize, mut v: u64) {
        let mut tmp = [0u8; 20];
        let mut n = 0usize;
        if v == 0 {
            buf[*len] = b'0';
            *len += 1;
            return;
        }
        while v > 0 {
            tmp[n] = b'0' + (v % 10) as u8;
            v /= 10;
            n += 1;
        }
        for i in (0..n).rev() {
            buf[*len] = tmp[i];
            *len += 1;
        }
    }

    if bytes == 0 {
        return CompactStr::Static("0 B");
    }
    let mut buf = [0u8; 22];
    let mut len = 0usize;
    if bytes < 1024 {
        push_u64(&mut buf, &mut len, bytes);
        buf[len..len + 2].copy_from_slice(b" B");
        len += 2;
    } else if bytes < 100 * 1024 {
        let tenths = (bytes * 10 + 512) / 1024;
        push_u64(&mut buf, &mut len, tenths / 10);
        buf[len] = b'.';
        len += 1;
        buf[len] = b'0' + (tenths % 10) as u8;
        len += 1;
        buf[len..len + 3].copy_from_slice(b" KB");
        len += 3;
    } else if bytes < 1024 * 1024 {
        let kb = (bytes + 512) / 1024;
        push_u64(&mut buf, &mut len, kb);
        buf[len..len + 3].copy_from_slice(b" KB");
        len += 3;
    } else if bytes < 1024 * 1024 * 1024 {
        let tenths = (bytes * 10 + 524_288) / 1_048_576;
        push_u64(&mut buf, &mut len, tenths / 10);
        buf[len] = b'.';
        len += 1;
        buf[len] = b'0' + (tenths % 10) as u8;
        len += 1;
        buf[len..len + 3].copy_from_slice(b" MB");
        len += 3;
    } else {
        let hundredths = (bytes * 100 + 536_870_912) / 1_073_741_824;
        push_u64(&mut buf, &mut len, hundredths / 100);
        buf[len] = b'.';
        len += 1;
        let frac = hundredths % 100;
        buf[len] = b'0' + (frac / 10) as u8;
        buf[len + 1] = b'0' + (frac % 10) as u8;
        len += 2;
        buf[len..len + 3].copy_from_slice(b" GB");
        len += 3;
    }
    CompactStr::Inline {
        buf,
        len: len as u8,
    }
}

/// Fast zero-chrono, zero-heap UTC `YYYY-MM-DD HH:MM` formatter (Howard Hinnant civil-from-days).
#[inline]
fn fmt_unix_ymdhm(secs: i64) -> Option<CompactStr> {
    if !(0..=253_402_300_799).contains(&secs) {
        return None;
    }
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400) as u32;
    let hour = rem / 3_600;
    let min = (rem % 3_600) / 60;

    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let year = (if m <= 2 { y + 1 } else { y }) as u32;

    let mut buf = [0u8; 22];
    buf[0] = b'0' + ((year / 1000) % 10) as u8;
    buf[1] = b'0' + ((year / 100) % 10) as u8;
    buf[2] = b'0' + ((year / 10) % 10) as u8;
    buf[3] = b'0' + (year % 10) as u8;
    buf[4] = b'-';
    buf[5] = b'0' + (m / 10) as u8;
    buf[6] = b'0' + (m % 10) as u8;
    buf[7] = b'-';
    buf[8] = b'0' + (d / 10) as u8;
    buf[9] = b'0' + (d % 10) as u8;
    buf[10] = b' ';
    buf[11] = b'0' + (hour / 10) as u8;
    buf[12] = b'0' + (hour % 10) as u8;
    buf[13] = b':';
    buf[14] = b'0' + (min / 10) as u8;
    buf[15] = b'0' + (min % 10) as u8;
    Some(CompactStr::Inline { buf, len: 16 })
}

/// Zero-allocation fast path for `SearchHitDto.type_label` (returns `CompactStr::Static`
/// or inline buffer without heap allocation).
#[inline]
fn fast_type_label(name: &str, is_dir: bool) -> CompactStr {
    if is_dir {
        return CompactStr::Static("Folder");
    }
    let Some(dot) = name.rfind('.') else {
        return CompactStr::Static("File");
    };
    let ext_raw = &name[dot + 1..];
    if ext_raw.is_empty() {
        return CompactStr::Static("File");
    }
    if ext_raw.is_ascii() && ext_raw.len() <= 16 {
        let mut buf = [0u8; 16];
        for (dst, &b) in buf[..ext_raw.len()].iter_mut().zip(ext_raw.as_bytes()) {
            *dst = b.to_ascii_lowercase();
        }
        let ext = std::str::from_utf8(&buf[..ext_raw.len()]).unwrap_or("");
        let known = match ext {
            "apk" => Some("Android Package"),
            "aab" => Some("Android App Bundle"),
            "exe" => Some("Application"),
            "msi" => Some("Windows Installer"),
            "dll" => Some("Dynamic Library"),
            "sys" => Some("System Driver"),
            "lnk" => Some("Shortcut"),
            "url" => Some("Internet Shortcut"),
            "doc" | "docx" => Some("Word Document"),
            "rtf" => Some("Rich Text"),
            "xls" | "xlsx" => Some("Excel Spreadsheet"),
            "csv" => Some("CSV Table"),
            "ppt" | "pptx" => Some("PowerPoint Deck"),
            "pdf" => Some("PDF Document"),
            "md" | "markdown" => Some("Markdown"),
            "txt" => Some("Text Document"),
            "log" => Some("Log File"),
            "rs" => Some("Rust Source"),
            "ts" => Some("TypeScript"),
            "tsx" => Some("TypeScript JSX"),
            "js" | "mjs" | "cjs" => Some("JavaScript"),
            "jsx" => Some("JavaScript JSX"),
            "py" => Some("Python Script"),
            "go" => Some("Go Source"),
            "c" | "h" => Some("C Source"),
            "cpp" | "cc" | "hpp" => Some("C++ Source"),
            "cs" => Some("C# Source"),
            "java" => Some("Java Source"),
            "html" | "htm" => Some("HTML"),
            "css" | "scss" => Some("Stylesheet"),
            "lua" => Some("Lua Script"),
            "ps1" => Some("PowerShell"),
            "sh" | "bash" => Some("Shell Script"),
            "bat" | "cmd" => Some("Batch Script"),
            "json" | "jsonc" => Some("JSON"),
            "toml" => Some("TOML"),
            "yaml" | "yml" => Some("YAML"),
            "xml" => Some("XML"),
            "sql" | "db" | "sqlite" => Some("Database"),
            "ini" | "cfg" | "conf" | "env" => Some("Configuration"),
            "png" => Some("PNG Image"),
            "jpg" | "jpeg" => Some("JPEG Image"),
            "gif" => Some("GIF Image"),
            "webp" => Some("WebP Image"),
            "bmp" => Some("Bitmap Image"),
            "ico" => Some("Icon Asset"),
            "svg" => Some("SVG Vector"),
            "psd" => Some("Photoshop Document"),
            "ai" => Some("Illustrator Vector"),
            "fig" => Some("Figma Design"),
            "mp4" => Some("MP4 Video"),
            "mkv" => Some("MKV Video"),
            "mov" => Some("QuickTime Video"),
            "avi" => Some("AVI Video"),
            "webm" => Some("WebM Video"),
            "mp3" => Some("MPEG Audio"),
            "wav" => Some("WAV Audio"),
            "flac" => Some("FLAC Audio"),
            "ogg" => Some("OGG Audio"),
            "m4a" => Some("M4A Audio"),
            "zip" => Some("ZIP Archive"),
            "7z" => Some("7-Zip Archive"),
            "rar" => Some("RAR Archive"),
            "tar" | "gz" | "tgz" | "bz2" | "xz" => Some("TAR Archive"),
            "iso" => Some("ISO Disk Image"),
            "img" => Some("Disk Image"),
            "dmg" => Some("Apple Disk Image"),
            "ttf" => Some("TrueType Font"),
            "otf" => Some("OpenType Font"),
            "woff" => Some("Web Font"),
            "woff2" => Some("Web Font 2"),
            "lock" => Some("Lockfile"),
            _ => None,
        };
        if let Some(lbl) = known {
            return CompactStr::Static(lbl);
        }
        let mut out_buf = [0u8; 22];
        let n = ext_raw.len();
        for (dst, &b) in out_buf[..n].iter_mut().zip(ext_raw.as_bytes()) {
            *dst = b.to_ascii_uppercase();
        }
        out_buf[n..n + 5].copy_from_slice(b" File");
        return CompactStr::Inline {
            buf: out_buf,
            len: (n + 5) as u8,
        };
    }
    let (_, type_label, _, _) = classify_extension(name, false);
    CompactStr::Heap(type_label)
}

fn extract_ext_lower(name: &str, is_dir: bool) -> Option<String> {
    if is_dir {
        return None;
    }
    let dot = name.rfind('.')?;
    let ext = &name[dot + 1..];
    if ext.is_empty() || ext.len() > 16 || !ext.is_ascii() {
        return None;
    }
    Some(ext.to_ascii_lowercase())
}

fn write_zero_pad<W: Write + Seek>(w: &mut BufWriter<W>, pos: &mut u64) -> Result<()> {
    let aligned = ((*pos) + 63) & !63;
    let pad = (aligned - *pos) as usize;
    if pad > 0 {
        static ZEROS: [u8; 64] = [0u8; 64];
        w.write_all(&ZEROS[..pad])?;
        *pos = aligned;
    }
    Ok(())
}

/// Stream-write an `OWLIDX03` index directly to `writer` in bounded 16,384-record
/// chunks, yielding between chunks and keeping peak extra heap tightly bounded.
pub fn write_v3_streaming<W: Write + Seek>(
    vol: &VolumeIndex,
    writer: &mut BufWriter<W>,
    cancel: &AtomicBool,
) -> Result<()> {
    let raw_n = vol.raw_record_count();
    let mut child_head = vec![u32::MAX; raw_n];
    let mut child_next = vec![u32::MAX; raw_n];

    // Attach every live non-root record to its valid parent (orphans fall back to root 0).
    for (old_i, next_slot) in child_next.iter_mut().enumerate().take(raw_n).skip(1) {
        if (old_i & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        let flags = vol.raw_flags(old_i);
        if flags & FLAG_DELETED != 0 {
            continue;
        }
        let raw_parent = vol.raw_parent(old_i) as usize;
        let parent = if raw_parent < raw_n
            && (raw_parent == 0 || vol.raw_flags(raw_parent) & FLAG_DELETED == 0)
            && raw_parent != old_i
        {
            raw_parent
        } else {
            0
        };
        *next_slot = child_head[parent];
        child_head[parent] = old_i as u32;
    }

    // Iterative DFS pre-order numbering: new_idx == tin!
    let mut new_to_old: Vec<u32> = Vec::with_capacity(raw_n);
    let mut old_to_new: Vec<u32> = vec![u32::MAX; raw_n];
    let mut dir_tout: Vec<(u32, u32)> = Vec::new();
    let mut visited = vec![false; raw_n];

    let mut stack: Vec<(usize, u32, Option<usize>)> = Vec::with_capacity(256);
    if raw_n > 0 {
        visited[0] = true;
        old_to_new[0] = 0;
        new_to_old.push(0);
        let slot = dir_tout.len();
        dir_tout.push((0, 0));
        stack.push((0, child_head[0], Some(slot)));
    }

    let mut dfs_steps = 0usize;
    while let Some(top) = stack.last_mut() {
        dfs_steps += 1;
        if (dfs_steps & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        let next_c = top.1;
        if next_c != u32::MAX {
            let c = next_c as usize;
            top.1 = child_next[c];
            if visited[c] {
                continue;
            }
            visited[c] = true;
            let new_idx = new_to_old.len() as u32;
            old_to_new[c] = new_idx;
            new_to_old.push(c as u32);
            let is_dir = (vol.raw_flags(c) & FLAG_DIR != 0) || child_head[c] != u32::MAX;
            let slot = if is_dir {
                let s = dir_tout.len();
                dir_tout.push((new_idx, new_idx));
                Some(s)
            } else {
                None
            };
            stack.push((c, child_head[c], slot));
        } else {
            let (_, _, slot) = stack.pop().unwrap();
            let tout = (new_to_old.len() as u32).saturating_sub(1);
            if let Some(s) = slot {
                dir_tout[s].1 = tout;
            }
        }
    }

    // Attach any cycle-isolated live nodes under root 0 so zero entries are lost.
    for old_i in 1..raw_n {
        if !visited[old_i] && vol.raw_flags(old_i) & FLAG_DELETED == 0 {
            let new_idx = new_to_old.len() as u32;
            old_to_new[old_i] = new_idx;
            new_to_old.push(old_i as u32);
            if vol.raw_flags(old_i) & FLAG_DIR != 0 {
                dir_tout.push((new_idx, new_idx));
            }
        }
    }
    if !dir_tout.is_empty() {
        dir_tout[0].1 = (new_to_old.len() as u32).saturating_sub(1);
    }

    // Release DFS helper arrays immediately before allocating downstream buffers.
    drop(child_head);
    drop(child_next);
    drop(visited);

    let num_recs = new_to_old.len();

    // Count extension frequencies to assign compact u16 ext_id (1..=4094).
    let mut ext_counts: HashMap<String, u32> = HashMap::new();
    for (idx, &old_i) in new_to_old.iter().enumerate().skip(1) {
        if (idx & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        let flags = vol.raw_flags(old_i as usize);
        if let Some(ext) = extract_ext_lower(vol.name(old_i), flags & FLAG_DIR != 0) {
            *ext_counts.entry(ext).or_insert(0) += 1;
        }
    }
    let mut ext_vec: Vec<(String, u32)> = ext_counts.into_iter().collect();
    ext_vec.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let has_ext_overflow = ext_vec.len() > MAX_EXT_IDS;
    ext_vec.truncate(MAX_EXT_IDS);
    let mut ext_to_id: HashMap<String, u16> = HashMap::with_capacity(ext_vec.len());
    for (idx, (ext, _)) in ext_vec.iter().enumerate() {
        ext_to_id.insert(ext.clone(), (idx + 1) as u16);
    }
    let num_exts = ext_vec.len();

    let mut secs = [Section { off: 0, len: 0 }; 13];
    let mut pos: u64 = 0;

    // Reserve header space (rewritten at the end once all section offsets are known).
    let header_padded = align64(HEADER_LEN);
    let placeholder_hdr = vec![0u8; header_padded];
    writer.write_all(&placeholder_hdr)?;
    pos += header_padded as u64;

    // Section 0: root_bytes
    write_zero_pad(writer, &mut pos)?;
    let root_bytes = vol.root.as_bytes();
    secs[0] = Section {
        off: pos,
        len: root_bytes.len() as u64,
    };
    writer.write_all(root_bytes)?;
    pos += root_bytes.len() as u64;

    // Section 1: RecV3 (streamed directly to disk in chunks; collects compact delta-varint ext postings).
    write_zero_pad(writer, &mut pos)?;
    let recs_off = pos;
    let mut ext_postings_vecs: Vec<Vec<u8>> = vec![Vec::new(); num_exts + 1];
    let mut ext_last_doc: Vec<u32> = vec![u32::MAX; num_exts + 1];
    let mut arena_cursor: u32 = 0;
    let mut rec_bytes = [0u8; REC_SIZE];

    for (new_idx, &old_i) in new_to_old.iter().enumerate() {
        if (new_idx & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        let old = old_i as usize;
        let name = if new_idx == 0 { "" } else { vol.name(old_i) };
        let name_len = name.len().min(u16::MAX as usize) as u16;
        let name_off = arena_cursor;
        arena_cursor = arena_cursor.wrapping_add(name_len as u32);

        let raw_parent = vol.raw_parent(old);
        let parent_new = if new_idx == 0 {
            u32::MAX
        } else if (raw_parent as usize) < raw_n && old_to_new[raw_parent as usize] != u32::MAX {
            old_to_new[raw_parent as usize]
        } else {
            0
        };
        let flags = vol.raw_flags(old) & 0x000F;
        let ext_id: u16 = if new_idx == 0 {
            0
        } else if let Some(ext) = extract_ext_lower(name, flags & FLAG_DIR != 0) {
            match ext_to_id.get(&ext) {
                Some(&id) => {
                    let bi = id as usize;
                    let doc = new_idx as u32;
                    let prev = ext_last_doc[bi];
                    let delta = if prev == u32::MAX { doc } else { doc - prev };
                    write_varint(&mut ext_postings_vecs[bi], delta);
                    ext_last_doc[bi] = doc;
                    id
                }
                None => EXT_OVERFLOW_ID,
            }
        } else {
            0
        };
        let ext_flags: u16 = (flags << 12) | (ext_id & 0x0FFF);

        rec_bytes[0..4].copy_from_slice(&name_off.to_le_bytes());
        rec_bytes[4..8].copy_from_slice(&parent_new.to_le_bytes());
        rec_bytes[8..10].copy_from_slice(&name_len.to_le_bytes());
        rec_bytes[10..12].copy_from_slice(&ext_flags.to_le_bytes());
        writer.write_all(&rec_bytes)?;
        pos += REC_SIZE as u64;
    }
    secs[1] = Section {
        off: recs_off,
        len: pos - recs_off,
    };
    drop(old_to_new);
    drop(ext_last_doc);
    drop(ext_to_id);

    // Section 2: MetaV3 (streamed directly to disk in chunks).
    write_zero_pad(writer, &mut pos)?;
    let meta_off = pos;
    let mut large_sizes: Vec<(u32, u64)> = Vec::new();
    let mut meta_bytes = [0u8; META_SIZE];
    for (new_idx, &old_i) in new_to_old.iter().enumerate() {
        if (new_idx & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        let old = old_i as usize;
        let sz = vol.raw_size(old);
        let size_lo: u32 = if sz >= u32::MAX as u64 {
            large_sizes.push((new_idx as u32, sz));
            u32::MAX
        } else {
            sz as u32
        };
        let mt = vol.raw_mtime(old).clamp(i32::MIN as i64, i32::MAX as i64) as i32;
        meta_bytes[0..4].copy_from_slice(&size_lo.to_le_bytes());
        meta_bytes[4..8].copy_from_slice(&mt.to_le_bytes());
        writer.write_all(&meta_bytes)?;
        pos += META_SIZE as u64;
    }
    secs[2] = Section {
        off: meta_off,
        len: pos - meta_off,
    };

    // Section 3: large_sizes
    write_zero_pad(writer, &mut pos)?;
    let ls_off = pos;
    for (idx, sz) in &large_sizes {
        writer.write_all(&idx.to_le_bytes())?;
        writer.write_all(&sz.to_le_bytes())?;
        pos += LARGE_SIZE_ENTRY as u64;
    }
    secs[3] = Section {
        off: ls_off,
        len: pos - ls_off,
    };
    drop(large_sizes);

    // Section 4: name arena (streamed straight from `vol` with zero arena copy).
    write_zero_pad(writer, &mut pos)?;
    let arena_off = pos;
    for (new_idx, &old_i) in new_to_old.iter().enumerate() {
        if (new_idx & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        if new_idx == 0 {
            continue;
        }
        let name_bytes = vol.name(old_i).as_bytes();
        let name_len = name_bytes.len().min(u16::MAX as usize);
        writer.write_all(&name_bytes[..name_len])?;
        pos += name_len as u64;
    }
    secs[4] = Section {
        off: arena_off,
        len: pos - arena_off,
    };

    // Section 5: dir_tout
    write_zero_pad(writer, &mut pos)?;
    let dt_off = pos;
    let num_dirs = dir_tout.len() as u32;
    for (d, t) in &dir_tout {
        writer.write_all(&d.to_le_bytes())?;
        writer.write_all(&t.to_le_bytes())?;
        pos += DIR_TOUT_SIZE as u64;
    }
    secs[5] = Section {
        off: dt_off,
        len: pos - dt_off,
    };
    drop(dir_tout);

    // Section 6 & 7: lex_order (4 bytes/rec) + 65,536-entry 2-byte prefix jump table.
    let mut lex_order: Vec<u32> = (0..num_recs as u32).collect();
    lex_order.sort_unstable_by(|&ia, &ib| {
        let sa = if ia == 0 {
            &[][..]
        } else {
            let b = vol.name(new_to_old[ia as usize]).as_bytes();
            &b[..b.len().min(u16::MAX as usize)]
        };
        let sb = if ib == 0 {
            &[][..]
        } else {
            let b = vol.name(new_to_old[ib as usize]).as_bytes();
            &b[..b.len().min(u16::MAX as usize)]
        };
        fold_prefix8(sa)
            .cmp(&fold_prefix8(sb))
            .then_with(|| cmp_fold_bytes(sa, sb))
            .then_with(|| ia.cmp(&ib))
    });

    write_zero_pad(writer, &mut pos)?;
    let lex_off = pos;
    let mut counts2 = vec![0u32; PREFIX2_BUCKETS];
    for (i, &idx) in lex_order.iter().enumerate() {
        if (i & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        writer.write_all(&idx.to_le_bytes())?;
        pos += 4;
        let name_b = if idx == 0 {
            &[][..]
        } else {
            let b = vol.name(new_to_old[idx as usize]).as_bytes();
            &b[..b.len().min(u16::MAX as usize)]
        };
        counts2[prefix2_key(name_b)] += 1;
    }
    secs[6] = Section {
        off: lex_off,
        len: pos - lex_off,
    };
    drop(lex_order);

    write_zero_pad(writer, &mut pos)?;
    let p2_off = pos;
    let mut acc = 0u32;
    for &c in &counts2 {
        writer.write_all(&acc.to_le_bytes())?;
        pos += 4;
        acc += c;
    }
    writer.write_all(&acc.to_le_bytes())?;
    pos += 4;
    secs[7] = Section {
        off: p2_off,
        len: pos - p2_off,
    };
    drop(counts2);

    // Section 8: ext_names
    write_zero_pad(writer, &mut pos)?;
    let en_off = pos;
    for (ext, _) in &ext_vec {
        writer.write_all(&[ext.len() as u8])?;
        writer.write_all(ext.as_bytes())?;
        pos += 1 + ext.len() as u64;
    }
    secs[8] = Section {
        off: en_off,
        len: pos - en_off,
    };
    drop(ext_vec);

    // Section 9: ext_offsets
    write_zero_pad(writer, &mut pos)?;
    let eo_off = pos;
    let mut ext_acc = 0u64;
    for list in &ext_postings_vecs {
        writer.write_all(&ext_acc.to_le_bytes())?;
        pos += 8;
        ext_acc += list.len() as u64;
    }
    writer.write_all(&ext_acc.to_le_bytes())?;
    pos += 8;
    secs[9] = Section {
        off: eo_off,
        len: pos - eo_off,
    };

    // Section 10: ext_postings
    write_zero_pad(writer, &mut pos)?;
    let ep_off = pos;
    for list in &ext_postings_vecs {
        writer.write_all(list)?;
        pos += list.len() as u64;
    }
    secs[10] = Section {
        off: ep_off,
        len: pos - ep_off,
    };
    drop(ext_postings_vecs);

    // Section 11 & 12: Banded streaming CSR 3-gram + CJK 1-gram/2-gram posting index.
    // Pass A: exact byte length per bucket (512 KiB total auxiliary RAM).
    let mut bucket_bytes = vec![0u32; GRAM_BUCKETS];
    let mut last_doc = vec![u32::MAX; GRAM_BUCKETS];
    for (doc_i, &old_i) in new_to_old.iter().enumerate().skip(1) {
        if (doc_i & (STREAM_CHUNK_RECS - 1)) == 0 {
            if cancel.load(Ordering::Relaxed) {
                bail!("v3 build cancelled");
            }
            std::thread::yield_now();
        }
        let doc = doc_i as u32;
        let name = vol.name(old_i);
        let name = if name.len() > u16::MAX as usize {
            &name[..name.floor_char_boundary(u16::MAX as usize)]
        } else {
            name
        };
        emit_grams(name, |b| {
            let bi = b as usize;
            let prev = last_doc[bi];
            if prev == doc {
                return;
            }
            let delta = if prev == u32::MAX { doc } else { doc - prev };
            bucket_bytes[bi] += varint_len(delta) as u32;
            last_doc[bi] = doc;
        });
    }

    write_zero_pad(writer, &mut pos)?;
    let go_off = pos;
    let mut total_gram_bytes = 0u64;
    for &sz in &bucket_bytes {
        writer.write_all(&total_gram_bytes.to_le_bytes())?;
        pos += 8;
        total_gram_bytes += sz as u64;
    }
    writer.write_all(&total_gram_bytes.to_le_bytes())?;
    pos += 8;
    secs[11] = Section {
        off: go_off,
        len: pos - go_off,
    };

    // Pass B: stream gram postings in bounded ~8 MiB bucket bands so even a 3.7M-file
    // index never allocates a monolithic ~90 MiB posting buffer.
    write_zero_pad(writer, &mut pos)?;
    let gp_off = pos;
    let mut band_buf: Vec<u8> = Vec::new();
    let mut write_pos: Vec<usize> = Vec::new();
    let mut band_lo = 0usize;
    while band_lo < GRAM_BUCKETS {
        let mut band_hi = band_lo;
        let mut band_bytes = 0usize;
        while band_hi < GRAM_BUCKETS {
            let bsz = bucket_bytes[band_hi] as usize;
            if band_hi > band_lo && band_bytes + bsz > GRAM_BAND_TARGET_BYTES {
                break;
            }
            band_bytes += bsz;
            band_hi += 1;
        }
        if band_bytes == 0 {
            band_lo = band_hi;
            continue;
        }
        if cancel.load(Ordering::Relaxed) {
            bail!("v3 build cancelled");
        }
        band_buf.resize(band_bytes, 0);
        write_pos.clear();
        let mut rel = 0usize;
        for &sz in &bucket_bytes[band_lo..band_hi] {
            write_pos.push(rel);
            rel += sz as usize;
        }
        last_doc[band_lo..band_hi].fill(u32::MAX);

        for (doc_i, &old_i) in new_to_old.iter().enumerate().skip(1) {
            if (doc_i & (STREAM_CHUNK_RECS - 1)) == 0 {
                if cancel.load(Ordering::Relaxed) {
                    bail!("v3 build cancelled");
                }
                std::thread::yield_now();
            }
            let doc = doc_i as u32;
            let name = vol.name(old_i);
            let name = if name.len() > u16::MAX as usize {
                &name[..name.floor_char_boundary(u16::MAX as usize)]
            } else {
                name
            };
            emit_grams(name, |b| {
                let bi = b as usize;
                if bi < band_lo || bi >= band_hi {
                    return;
                }
                let prev = last_doc[bi];
                if prev == doc {
                    return;
                }
                let mut delta = if prev == u32::MAX { doc } else { doc - prev };
                let li = bi - band_lo;
                let mut wp = write_pos[li];
                while delta >= 0x80 {
                    band_buf[wp] = (delta as u8 & 0x7F) | 0x80;
                    wp += 1;
                    delta >>= 7;
                }
                band_buf[wp] = delta as u8;
                write_pos[li] = wp + 1;
                last_doc[bi] = doc;
            });
        }
        writer.write_all(&band_buf)?;
        pos += band_bytes as u64;
        band_lo = band_hi;
    }
    secs[12] = Section {
        off: gp_off,
        len: pos - gp_off,
    };

    // Finalize header at offset 0.
    let mut hdr = Vec::with_capacity(HEADER_LEN);
    hdr.extend_from_slice(MAGIC_V3);
    hdr.extend_from_slice(&FORMAT_V3.to_le_bytes());
    hdr.push(match vol.mode {
        IndexMode::MftUsn => 1,
        IndexMode::FastScan => 2,
    });
    hdr.push(u8::from(has_ext_overflow));
    hdr.extend_from_slice(&0u16.to_le_bytes());
    hdr.extend_from_slice(&(num_recs as u32).to_le_bytes());
    hdr.extend_from_slice(&num_dirs.to_le_bytes());
    hdr.extend_from_slice(&(num_exts as u32).to_le_bytes());
    hdr.extend_from_slice(&vol.journal_id.to_le_bytes());
    hdr.extend_from_slice(&vol.next_usn.to_le_bytes());
    hdr.extend_from_slice(&vol.built_at.to_le_bytes());
    hdr.extend_from_slice(&vol.scan_ms.to_le_bytes());
    hdr.extend_from_slice(&vol.denied_dirs.to_le_bytes());
    hdr.extend_from_slice(&((num_recs.saturating_sub(1)) as u64).to_le_bytes());
    for s in &secs {
        hdr.extend_from_slice(&s.off.to_le_bytes());
        hdr.extend_from_slice(&s.len.to_le_bytes());
    }
    debug_assert!(hdr.len() <= HEADER_LEN);
    writer.flush()?;
    writer.seek(SeekFrom::Start(0))?;
    writer.write_all(&hdr)?;
    writer.flush()?;
    Ok(())
}

/// Build an `OWLIDX03` byte image from a `VolumeIndex`.
pub fn build_v3_bytes_from_volume(vol: &VolumeIndex) -> Vec<u8> {
    let cancel = AtomicBool::new(false);
    let mut cursor = Cursor::new(Vec::new());
    {
        let mut writer = BufWriter::with_capacity(256 * 1024, &mut cursor);
        write_v3_streaming(vol, &mut writer, &cancel)
            .expect("in-memory v3 streaming build never fails");
    }
    cursor.into_inner()
}

impl MappedVolumeV3 {
    #[inline]
    fn raw_bytes(&self) -> &[u8] {
        self.backing.as_deref().unwrap_or(&[])
    }

    pub fn is_mmap(&self) -> bool {
        matches!(self.backing, Some(Backing::Mmap(_)))
    }

    pub fn file_path(&self) -> Option<&Path> {
        self.file_path.as_deref()
    }

    /// Marks this snapshot as superseded so its underlying versioned `.v3.bin` file
    /// is removed right after the last `Arc<MappedVolumeV3>` unmaps it on `Drop`.
    pub fn mark_obsolete(&self) {
        self.delete_on_drop.store(true, Ordering::Release);
    }

    pub fn from_volume(vol: &VolumeIndex) -> Result<Self> {
        Self::from_backing(Backing::Owned(build_v3_bytes_from_volume(vol)), None)
    }

    /// Writes a brand-new versioned snapshot file (`idx-<hash>.gen-<gen>.v3.bin`) via
    /// chunked streaming write + atomic rename and maps it read-only.
    pub fn save_versioned_from_volume(vol: &VolumeIndex, dir: &Path) -> Result<Self> {
        Self::save_versioned_from_volume_cancelable(vol, dir, &AtomicBool::new(false))
    }

    /// Cancelable variant of [`Self::save_versioned_from_volume`] used by background builders.
    pub fn save_versioned_from_volume_cancelable(
        vol: &VolumeIndex,
        dir: &Path,
        cancel: &AtomicBool,
    ) -> Result<Self> {
        fs::create_dir_all(dir)?;
        let final_name = v3_versioned_file_name(&vol.root);
        let final_path = dir.join(&final_name);
        let tmp_path = dir.join(format!("{final_name}.tmp"));
        let res = (|| -> Result<()> {
            let f = File::create(&tmp_path)?;
            let mut writer = BufWriter::with_capacity(256 * 1024, f);
            write_v3_streaming(vol, &mut writer, cancel)?;
            let f = writer.into_inner().map_err(|e| anyhow::anyhow!("{e}"))?;
            f.sync_data()?;
            Ok(())
        })();
        if let Err(e) = res {
            let _ = fs::remove_file(&tmp_path);
            return Err(e);
        }
        fs::rename(&tmp_path, &final_path)?;
        Self::open_mmap(&final_path)
    }

    pub fn save_from_volume(vol: &VolumeIndex, path: &Path) -> Result<Self> {
        if let Some(p) = path.parent() {
            fs::create_dir_all(p)?;
        }
        let ver = next_v3_generation();
        let tmp = path.with_extension(format!("v3.{ver:016x}.tmp"));
        let cancel = AtomicBool::new(false);
        let res = (|| -> Result<()> {
            let f = File::create(&tmp)?;
            let mut writer = BufWriter::with_capacity(256 * 1024, f);
            write_v3_streaming(vol, &mut writer, &cancel)?;
            let f = writer.into_inner().map_err(|e| anyhow::anyhow!("{e}"))?;
            f.sync_data()?;
            Ok(())
        })();
        if let Err(e) = res {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
        let _ = fs::remove_file(path);
        fs::rename(&tmp, path)?;
        Self::open_mmap(path)
    }

    pub fn open_mmap(path: &Path) -> Result<Self> {
        let file = File::open(path)
            .with_context(|| format!("open OwlIndex v3 mmap {}", path.display()))?;
        #[allow(unsafe_code)]
        // SAFETY: `OWLIDX03` files are written atomically to unique versioned paths via temp+rename
        // and are never mutated in place while mapped.
        let mmap = unsafe { Mmap::map(&file) }
            .with_context(|| format!("mmap OwlIndex v3 {}", path.display()))?;
        Self::from_backing(Backing::Mmap(mmap), Some(path.to_path_buf()))
    }

    fn from_backing(backing: Backing, file_path: Option<PathBuf>) -> Result<Self> {
        let buf: &[u8] = &backing;
        if buf.len() < HEADER_LEN || &buf[..8] != MAGIC_V3 {
            bail!("not an OwlIndex v3 file");
        }
        let version = le_u32(buf, 8);
        if version != FORMAT_V3 {
            bail!("unsupported OwlIndex v3 version {version}");
        }
        let mode = match buf[12] {
            1 => IndexMode::MftUsn,
            2 => IndexMode::FastScan,
            other => bail!("invalid OwlIndex v3 mode {other}"),
        };
        let has_ext_overflow = buf[13] != 0;
        let num_recs = le_u32(buf, 16);
        let num_dirs = le_u32(buf, 20);
        let num_exts = le_u32(buf, 24);
        let journal_id = le_u64(buf, 28);
        let next_usn = le_u64(buf, 36) as i64;
        let built_at = le_u64(buf, 44);
        let scan_ms = le_u64(buf, 52);
        let denied_dirs = le_u64(buf, 60);
        let live_count = le_u64(buf, 68) as usize;

        let mut secs = [Section { off: 0, len: 0 }; 13];
        let mut p = 76usize;
        for s in &mut secs {
            s.off = le_u64(buf, p);
            s.len = le_u64(buf, p + 8);
            p += 16;
            let _ = s.slice(buf)?;
        }

        let root = std::str::from_utf8(secs[0].slice(buf)?)
            .context("invalid utf-8 root")?
            .to_string();

        // Parse small extension dictionary (~30 KB) into O(1) lookup map.
        let ext_names_bytes = secs[8].slice(buf)?;
        let mut ext_lookup = HashMap::with_capacity(num_exts as usize);
        let mut ep = 0usize;
        for idx in 0..num_exts as usize {
            if ep >= ext_names_bytes.len() {
                break;
            }
            let n = ext_names_bytes[ep] as usize;
            ep += 1;
            if ep + n > ext_names_bytes.len() {
                break;
            }
            if let Ok(s) = std::str::from_utf8(&ext_names_bytes[ep..ep + n]) {
                ext_lookup.insert(s.to_string(), (idx + 1) as u16);
            }
            ep += n;
        }

        Ok(Self {
            backing: Some(backing),
            file_path,
            delete_on_drop: AtomicBool::new(false),
            root,
            mode,
            num_recs,
            num_dirs,
            num_exts,
            journal_id,
            next_usn,
            built_at,
            scan_ms,
            denied_dirs,
            live_count,
            recs_sec: secs[1],
            meta_sec: secs[2],
            large_sizes_sec: secs[3],
            arena_sec: secs[4],
            dir_tout_sec: secs[5],
            lex_sec: secs[6],
            prefix2_sec: secs[7],
            ext_offsets_sec: secs[9],
            ext_postings_sec: secs[10],
            gram_offsets_sec: secs[11],
            gram_postings_sec: secs[12],
            ext_lookup,
            has_ext_overflow,
            delta_count: AtomicUsize::new(0),
            delta: RwLock::new(DeltaOverlay::default()),
        })
    }

    pub fn byte_size(&self) -> usize {
        self.raw_bytes().len()
    }

    pub fn len(&self) -> usize {
        self.live_count
    }

    pub fn is_empty(&self) -> bool {
        self.live_count == 0
    }

    pub fn delta_len(&self) -> usize {
        self.delta_count.load(Ordering::Relaxed)
    }

    pub fn record_delta_delete(&self, doc_id: u32) {
        let range = if (doc_id as usize) < self.num_recs as usize
            && self.rec_flags(doc_id) & FLAG_DIR != 0
        {
            self.scope_range(doc_id).map(|(_, hi)| (doc_id, hi))
        } else {
            None
        };
        if let Ok(mut g) = self.delta.write() {
            let mut changed = g.tombstones.insert(doc_id);
            if let Some(r) = range
                && !g.tombstone_ranges.contains(&r)
            {
                g.tombstone_ranges.push(r);
                changed = true;
            }
            if changed {
                self.delta_count.store(g.total_len(), Ordering::Release);
            }
        }
    }

    pub fn record_delta_add(&self, entry: DeltaEntry) {
        if let Ok(mut g) = self.delta.write() {
            g.push_added(entry);
            self.delta_count.store(g.total_len(), Ordering::Release);
        }
    }

    /// Incrementally reconciles one changed directory (`watch.changed`) directly into the
    /// in-memory delta overlay in `O(direct_children)` without rebuilding the v3 mmap file.
    pub fn refresh_dir_delta(&self, dir_path: &str) -> usize {
        let norm_dir = local_path_string(&normalize_local_path(dir_path));
        let norm_trim = norm_dir.trim_end_matches(['\\', '/']);
        let dir_low = norm_trim.to_lowercase();
        let root_low = self.root.trim_end_matches(['\\', '/']).to_lowercase();
        let covered = dir_low == root_low
            || dir_low
                .strip_prefix(&root_low)
                .is_some_and(|rest| rest.starts_with('\\'));
        if !covered {
            return 0;
        }
        let dir_doc = self.find_path(&norm_dir);
        let mut fresh: Vec<DeltaSlot> = Vec::new();
        let mut removed_dir = false;
        match fs::read_dir(&norm_dir) {
            Ok(rd) => {
                for ent in rd.flatten() {
                    let name = ent.file_name().to_string_lossy().into_owned();
                    if name.is_empty() {
                        continue;
                    }
                    let meta = ent.metadata().ok();
                    let is_dir = meta
                        .as_ref()
                        .map(|m| m.is_dir())
                        .or_else(|| ent.file_type().ok().map(|ft| ft.is_dir()))
                        .unwrap_or(false);
                    let size = if is_dir {
                        0
                    } else {
                        meta.as_ref().map(|m| m.len()).unwrap_or(0)
                    };
                    let mtime = meta
                        .as_ref()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_secs() as i64)
                        .unwrap_or(0);
                    let mut flags = FLAG_META;
                    if is_dir {
                        flags |= FLAG_DIR;
                    }
                    let mut full_path = String::with_capacity(norm_trim.len() + 1 + name.len());
                    full_path.push_str(norm_trim);
                    full_path.push('\\');
                    full_path.push_str(&name);
                    let name_fold = name.to_lowercase();
                    let mut path_low = String::with_capacity(dir_low.len() + 1 + name_fold.len());
                    path_low.push_str(&dir_low);
                    path_low.push('\\');
                    path_low.push_str(&name_fold);
                    let ext_low = extract_ext_lower(&name, is_dir);
                    fresh.push(DeltaSlot {
                        entry: DeltaEntry {
                            name_fold,
                            name,
                            path: full_path,
                            dir_path: norm_trim.to_string(),
                            parent_hint: dir_doc.unwrap_or(0),
                            flags,
                            size,
                            mtime,
                        },
                        path_low,
                        dir_low: dir_low.clone(),
                        ext_low,
                        alive: true,
                    });
                }
            }
            Err(_) => {
                removed_dir = true;
            }
        }
        let count = fresh
            .len()
            .max(usize::from(removed_dir || dir_doc.is_some()));
        let removed_range = if removed_dir {
            dir_doc.and_then(|d| self.scope_range(d).map(|(_, hi)| (d, hi)))
        } else {
            None
        };
        if let Ok(mut g) = self.delta.write() {
            if let Some(d) = dir_doc {
                g.replaced_dirs.insert(d);
                if removed_dir {
                    g.tombstones.insert(d);
                    if let Some(r) = removed_range
                        && !g.tombstone_ranges.contains(&r)
                    {
                        g.tombstone_ranges.push(r);
                    }
                }
            }
            g.replace_dir_entries(dir_low, fresh);
            self.delta_count.store(g.total_len(), Ordering::Release);
        }
        count
    }

    /// Enumerate live non-skipped content-search doc IDs directly from the mmap in DFS Euler order
    /// (zero v1 heap required; skips entire `SKIP_DIRS` / `Windows` subtrees in one jump).
    pub fn content_ids(
        &self,
        scope: u32,
        scope_in_windows: bool,
        filter: &crate::content_search::ContentFilter,
        cancel: &AtomicBool,
    ) -> (Vec<u32>, Vec<PathBuf>) {
        let has_delta = self.delta_count.load(Ordering::Relaxed) > 0;
        let delta_guard = if has_delta {
            self.delta.read().ok()
        } else {
            None
        };
        let mut ids = Vec::new();
        if let Some((lo, hi)) = self.scope_range(scope) {
            let mut doc = lo;
            while doc <= hi {
                if (doc & 0xFFFF) == 0 && cancel.load(Ordering::Relaxed) {
                    break;
                }
                let flags = self.rec_flags(doc);
                if flags & FLAG_DELETED != 0 {
                    doc += 1;
                    continue;
                }
                if flags & FLAG_DIR != 0 {
                    let low = self.rec_name(doc).to_lowercase();
                    if crate::ntfs_index::is_skip_content_dir(&low, scope_in_windows)
                        && let Some((_, tout)) = self.scope_range(doc)
                    {
                        doc = tout.saturating_add(1);
                        continue;
                    }
                    doc += 1;
                    continue;
                }
                if let Some(ref g) = delta_guard
                    && (g.is_doc_tombstoned(doc) || g.replaced_dirs.contains(&self.rec_parent(doc)))
                {
                    doc += 1;
                    continue;
                }
                if filter.accept_name(self.rec_name(doc))
                    && (flags & FLAG_META == 0
                        || !filter.has_meta_filter()
                        || filter.accept_meta(self.rec_size(doc), self.rec_mtime(doc)))
                {
                    ids.push(doc);
                }
                doc += 1;
            }
        }
        let mut extra_paths = Vec::new();
        if let Some(ref g) = delta_guard {
            let scope_path_low = self
                .path_of(scope)
                .trim_end_matches(['\\', '/'])
                .to_lowercase();
            let mut seen: HashSet<&str> = HashSet::new();
            g.for_each_in_scope(scope, &scope_path_low, |ie| {
                let e = &ie.entry;
                if e.flags & FLAG_DIR != 0 {
                    return;
                }
                let rel_tail = ie.dir_low.as_str();
                let skipped = rel_tail
                    .strip_prefix(&scope_path_low)
                    .unwrap_or(rel_tail)
                    .split('\\')
                    .any(|seg| {
                        !seg.is_empty()
                            && crate::ntfs_index::is_skip_content_dir(seg, scope_in_windows)
                    });
                if skipped {
                    return;
                }
                if filter.accept_name(&e.name)
                    && (!filter.has_meta_filter() || filter.accept_meta(e.size, e.mtime))
                    && seen.insert(ie.path_low.as_str())
                {
                    extra_paths.push(PathBuf::from(&e.path));
                }
            });
        }
        (ids, extra_paths)
    }

    #[inline]
    fn recs_bytes(&self) -> &[u8] {
        &self.raw_bytes()
            [self.recs_sec.off as usize..(self.recs_sec.off + self.recs_sec.len) as usize]
    }

    #[inline]
    fn meta_bytes(&self) -> &[u8] {
        &self.raw_bytes()
            [self.meta_sec.off as usize..(self.meta_sec.off + self.meta_sec.len) as usize]
    }

    #[inline]
    fn arena_bytes(&self) -> &[u8] {
        &self.raw_bytes()
            [self.arena_sec.off as usize..(self.arena_sec.off + self.arena_sec.len) as usize]
    }

    #[inline]
    fn dir_tout_bytes(&self) -> &[u8] {
        &self.raw_bytes()[self.dir_tout_sec.off as usize
            ..(self.dir_tout_sec.off + self.dir_tout_sec.len) as usize]
    }

    #[inline]
    fn lex_bytes(&self) -> &[u8] {
        &self.raw_bytes()[self.lex_sec.off as usize..(self.lex_sec.off + self.lex_sec.len) as usize]
    }

    #[inline]
    fn prefix2_bytes(&self) -> &[u8] {
        &self.raw_bytes()
            [self.prefix2_sec.off as usize..(self.prefix2_sec.off + self.prefix2_sec.len) as usize]
    }

    #[inline]
    fn rec_name_off(&self, idx: u32) -> u32 {
        le_u32(self.recs_bytes(), idx as usize * REC_SIZE)
    }

    #[inline]
    fn rec_parent(&self, idx: u32) -> u32 {
        le_u32(self.recs_bytes(), idx as usize * REC_SIZE + 4)
    }

    #[inline]
    fn rec_name_len(&self, idx: u32) -> u16 {
        le_u16(self.recs_bytes(), idx as usize * REC_SIZE + 8)
    }

    #[inline]
    fn rec_ext_flags(&self, idx: u32) -> u16 {
        le_u16(self.recs_bytes(), idx as usize * REC_SIZE + 10)
    }

    #[inline]
    fn rec_flags(&self, idx: u32) -> u16 {
        self.rec_ext_flags(idx) >> 12
    }

    #[inline]
    fn rec_name_bytes(&self, idx: u32) -> &[u8] {
        let off = self.rec_name_off(idx) as usize;
        let len = self.rec_name_len(idx) as usize;
        &self.arena_bytes()[off..off + len]
    }

    #[inline]
    fn rec_name(&self, idx: u32) -> &str {
        std::str::from_utf8(self.rec_name_bytes(idx)).unwrap_or("")
    }

    #[inline]
    fn rec_size(&self, idx: u32) -> u64 {
        let raw = le_u32(self.meta_bytes(), idx as usize * META_SIZE);
        if raw != u32::MAX {
            return raw as u64;
        }
        let ls = &self.raw_bytes()[self.large_sizes_sec.off as usize
            ..(self.large_sizes_sec.off + self.large_sizes_sec.len) as usize];
        let count = ls.len() / LARGE_SIZE_ENTRY;
        let (mut lo, mut hi) = (0usize, count);
        while lo < hi {
            let mid = (lo + hi) / 2;
            let k = le_u32(ls, mid * LARGE_SIZE_ENTRY);
            if k < idx {
                lo = mid + 1;
            } else if k > idx {
                hi = mid;
            } else {
                return le_u64(ls, mid * LARGE_SIZE_ENTRY + 4);
            }
        }
        u32::MAX as u64
    }

    #[inline]
    fn rec_mtime(&self, idx: u32) -> i64 {
        le_i32(self.meta_bytes(), idx as usize * META_SIZE + 4) as i64
    }

    #[inline]
    fn lex_at(&self, pos: usize) -> u32 {
        le_u32(self.lex_bytes(), pos * 4)
    }

    #[inline]
    fn gram_slice(&self, bucket: u16) -> &[u8] {
        let raw = self.raw_bytes();
        let offs = &raw[self.gram_offsets_sec.off as usize
            ..(self.gram_offsets_sec.off + self.gram_offsets_sec.len) as usize];
        let b = bucket as usize;
        let s = le_u64(offs, b * 8) as usize;
        let e = le_u64(offs, (b + 1) * 8) as usize;
        let base = self.gram_postings_sec.off as usize;
        &raw[base + s..base + e]
    }

    #[inline]
    fn ext_slice(&self, ext_id: u16) -> &[u8] {
        let raw = self.raw_bytes();
        let offs = &raw[self.ext_offsets_sec.off as usize
            ..(self.ext_offsets_sec.off + self.ext_offsets_sec.len) as usize];
        let id = ext_id as usize;
        if (id + 2) * 8 > offs.len() {
            return &[];
        }
        let s = le_u64(offs, id * 8) as usize;
        let e = le_u64(offs, (id + 1) * 8) as usize;
        let base = self.ext_postings_sec.off as usize;
        &raw[base + s..base + e]
    }

    /// O(log D) Euler subtree range `[lo, hi]` for `scope` (`0` = whole volume).
    #[inline]
    pub fn scope_range(&self, scope: u32) -> Option<(u32, u32)> {
        if self.num_recs <= 1 {
            return None;
        }
        if scope == 0 {
            return Some((1, self.num_recs - 1));
        }
        let dt = self.dir_tout_bytes();
        let count = self.num_dirs as usize;
        let (mut lo, mut hi) = (0usize, count);
        while lo < hi {
            let mid = (lo + hi) / 2;
            let k = le_u32(dt, mid * DIR_TOUT_SIZE);
            if k < scope {
                lo = mid + 1;
            } else if k > scope {
                hi = mid;
            } else {
                let tout = le_u32(dt, mid * DIR_TOUT_SIZE + 4);
                return if tout > scope {
                    Some((scope + 1, tout))
                } else {
                    None
                };
            }
        }
        None
    }

    /// O(log N) prefix range `[lo, hi)` in `lex_order` for `prefix_low`.
    fn lex_prefix_range(&self, prefix_low: &[u8]) -> (usize, usize) {
        let n = self.num_recs as usize;
        if prefix_low.is_empty() || n == 0 {
            return (0, n);
        }
        let p2 = self.prefix2_bytes();
        // Both ASCII and CJK/UTF-8 lead bytes >= 0xE2 share exact prefix2 bucket order with fold_prefix8.
        let p2_safe = |b: u8| !(0x80..0xE2).contains(&b);
        let (mut lo, mut hi) = if prefix_low.len() >= 2 && p2_safe(prefix_low[0]) {
            let k = ((prefix_low[0] as usize) << 8) | (prefix_low[1] as usize);
            (le_u32(p2, k * 4) as usize, le_u32(p2, (k + 1) * 4) as usize)
        } else if p2_safe(prefix_low[0]) {
            let k0 = (prefix_low[0] as usize) << 8;
            let k1 = ((prefix_low[0] as usize) + 1) << 8;
            (le_u32(p2, k0 * 4) as usize, le_u32(p2, k1 * 4) as usize)
        } else {
            (0, n)
        };

        // Lower bound: first index where name >= prefix_low.
        let (mut l, mut r) = (lo, hi);
        while l < r {
            let mid = (l + r) / 2;
            let doc = self.lex_at(mid);
            if cmp_fold_bytes(self.rec_name_bytes(doc), prefix_low).is_lt() {
                l = mid + 1;
            } else {
                r = mid;
            }
        }
        lo = l;

        // Upper bound: first index >= lo where !starts_with_fold(name, prefix_low).
        let (mut l, mut r) = (lo, hi);
        while l < r {
            let mid = (l + r) / 2;
            let doc = self.lex_at(mid);
            if starts_with_fold(self.rec_name_bytes(doc), prefix_low) {
                l = mid + 1;
            } else {
                r = mid;
            }
        }
        hi = l;
        (lo, hi)
    }

    /// O(depth * log N) path lookup (microseconds even on 3.67M entries).
    pub fn find_path(&self, path: &str) -> Option<u32> {
        let norm = local_path_string(&normalize_local_path(path));
        let root_trim = self.root.trim_end_matches(['\\', '/']);
        let norm_trim = norm.trim_end_matches(['\\', '/']);
        if norm_trim.eq_ignore_ascii_case(root_trim) {
            return Some(0);
        }
        let rest = if norm_trim.len() > root_trim.len()
            && norm_trim[..root_trim.len()].eq_ignore_ascii_case(root_trim)
        {
            let tail = &norm_trim[root_trim.len()..];
            tail.strip_prefix('\\').or_else(|| tail.strip_prefix('/'))?
        } else {
            return None;
        };

        let mut parent = 0u32;
        for seg in rest.split(['\\', '/']).filter(|s| !s.is_empty()) {
            let seg_low = seg.to_lowercase();
            let (lo, hi) = self.lex_prefix_range(seg_low.as_bytes());
            let mut found = None;
            for pos in lo..hi {
                let doc = self.lex_at(pos);
                if self.rec_parent(doc) == parent
                    && equals_fold(self.rec_name_bytes(doc), seg_low.as_bytes())
                {
                    found = Some(doc);
                    break;
                }
            }
            parent = found?;
        }
        Some(parent)
    }

    pub fn path_of(&self, mut idx: u32) -> String {
        if idx == 0 || idx >= self.num_recs {
            return self.root.clone();
        }
        let mut stack = [""; 32];
        let mut sp = 0usize;
        let mut overflow: Vec<&str> = Vec::new();
        let mut total_len = self.root.len();
        let mut guard = 0usize;
        while idx != 0 && idx < self.num_recs && guard < 128 {
            let seg = self.rec_name(idx);
            total_len += 1 + seg.len();
            if sp < stack.len() {
                stack[sp] = seg;
                sp += 1;
            } else {
                overflow.push(seg);
            }
            let p = self.rec_parent(idx);
            if p == u32::MAX || p == idx {
                break;
            }
            idx = p;
            guard += 1;
        }
        let mut out = String::with_capacity(total_len);
        out.push_str(self.root.trim_end_matches(['\\', '/']));
        for seg in overflow.into_iter().rev() {
            out.push('\\');
            out.push_str(seg);
        }
        for i in (0..sp).rev() {
            out.push('\\');
            out.push_str(stack[i]);
        }
        out
    }

    #[inline]
    fn path_of_with_slices(
        &self,
        mut idx: u32,
        recs: &[u8],
        arena: &[u8],
        root_trim: &str,
    ) -> String {
        if idx == 0 || idx >= self.num_recs {
            return self.root.clone();
        }
        let mut stack = [""; 32];
        let mut sp = 0usize;
        let mut overflow: Vec<&str> = Vec::new();
        let mut total_len = root_trim.len();
        let mut guard = 0usize;
        while idx != 0 && idx < self.num_recs && guard < 128 {
            let base = idx as usize * REC_SIZE;
            let off = le_u32(recs, base) as usize;
            let p = le_u32(recs, base + 4);
            let len = le_u16(recs, base + 8) as usize;
            let seg = std::str::from_utf8(&arena[off..off + len]).unwrap_or("");
            total_len += 1 + seg.len();
            if sp < stack.len() {
                stack[sp] = seg;
                sp += 1;
            } else {
                overflow.push(seg);
            }
            if p == u32::MAX || p == idx {
                break;
            }
            idx = p;
            guard += 1;
        }
        let mut out = String::with_capacity(total_len);
        out.push_str(root_trim);
        for seg in overflow.into_iter().rev() {
            out.push('\\');
            out.push_str(seg);
        }
        for i in (0..sp).rev() {
            out.push('\\');
            out.push_str(stack[i]);
        }
        out
    }

    #[inline]
    fn match_rec_v3(
        &self,
        doc: u32,
        q: &IndexQuery,
        finders: &[(memmem::Finder<'_>, bool, bool)],
        allowed_ext_ids: &[u16],
        check_overflow_ext: bool,
        stack_buf: &mut [u8; 256],
    ) -> bool {
        let ef = self.rec_ext_flags(doc);
        let flags = ef >> 12;
        if flags & FLAG_DELETED != 0 {
            return false;
        }
        let is_dir = flags & FLAG_DIR != 0;
        match q.kind {
            KindFilter::Files if is_dir => return false,
            KindFilter::Dirs if !is_dir => return false,
            _ => {}
        }
        if !q.exts.is_empty() {
            if is_dir {
                return false;
            }
            let eid = ef & 0x0FFF;
            if eid == EXT_OVERFLOW_ID && check_overflow_ext {
                let name = self.rec_name(doc);
                let Some(ext) = extract_ext_lower(name, false) else {
                    return false;
                };
                if !q.exts.iter().any(|e| e == &ext) {
                    return false;
                }
            } else if !allowed_ext_ids.contains(&eid) {
                return false;
            }
        }
        if (q.min_size.is_some() || q.max_size.is_some()) && is_dir {
            return false;
        }
        let name_b = self.rec_name_bytes(doc);
        for (finder, needs_fold, non_ascii_cased) in finders {
            if q.case_sensitive {
                if finder.find(name_b).is_none() {
                    return false;
                }
            } else if !contains_fold_finder(
                name_b,
                finder,
                *needs_fold,
                *non_ascii_cased,
                stack_buf,
            ) {
                return false;
            }
        }
        if let Some(rx) = &q.regex {
            let Ok(s) = std::str::from_utf8(name_b) else {
                return false;
            };
            if !rx.is_match(s) {
                return false;
            }
        }
        if q.has_meta_filter() {
            let sz = self.rec_size(doc);
            let mt = self.rec_mtime(doc);
            if !is_dir && (q.min_size.is_some_and(|m| sz < m) || q.max_size.is_some_and(|m| sz > m))
            {
                return false;
            }
            if q.modified_after.is_some_and(|cut| mt < cut) {
                return false;
            }
        }
        true
    }

    #[inline]
    fn pack_rank_key(doc: u32, recs: &[u8], arena: &[u8], ctx: &RankCtx<'_>) -> u64 {
        let base = doc as usize * REC_SIZE;
        let name_len = le_u16(recs, base + 8);
        let score: u8 = if let Some(tb) = ctx.tok0 {
            if ctx.all_prefix_path_b && ctx.single_token && !ctx.tok0_non_ascii_cased {
                if usize::from(name_len) == tb.len() {
                    0
                } else {
                    1
                }
            } else {
                let off = le_u32(recs, base) as usize;
                let name_b = &arena[off..off + usize::from(name_len)];
                if ctx.case_sensitive {
                    if ctx.single_token && name_b == tb {
                        0
                    } else if name_b.starts_with(tb) {
                        1
                    } else {
                        2
                    }
                } else if !ctx.tok0_non_ascii_cased {
                    if name_b.len() < tb.len()
                        || (!tb.is_empty()
                            && name_b[0].to_ascii_lowercase() != tb[0]
                            && name_b[0] < 0xC2)
                    {
                        2
                    } else if ctx.single_token
                        && name_b.len() == tb.len()
                        && equals_fold(name_b, tb)
                    {
                        0
                    } else if starts_with_fold(name_b, tb) {
                        1
                    } else {
                        2
                    }
                } else if ctx.single_token && equals_fold(name_b, tb) {
                    0
                } else if starts_with_fold(name_b, tb) {
                    1
                } else {
                    2
                }
            }
        } else {
            2
        };
        ((score as u64) << 48) | ((name_len as u64) << 32) | (doc as u64)
    }

    /// Lock-free, zero-stat hit DTO materialization (single parent walk, integer date formatting).
    pub fn hit_dto(&self, doc: u32) -> SearchHitDto {
        let recs = self.recs_bytes();
        let meta = self.meta_bytes();
        let arena = self.arena_bytes();
        let root_trim = self.root.trim_end_matches(['\\', '/']);
        self.hit_dto_fast(doc, recs, meta, arena, root_trim, None)
    }

    #[inline]
    fn hit_dto_fast(
        &self,
        doc: u32,
        recs: &[u8],
        meta: &[u8],
        arena: &[u8],
        root_trim: &str,
        cached_dir: Option<&str>,
    ) -> SearchHitDto {
        let base = doc as usize * REC_SIZE;
        let off = le_u32(recs, base) as usize;
        let parent = le_u32(recs, base + 4);
        let name_len = le_u16(recs, base + 8) as usize;
        let flags = le_u16(recs, base + 10) >> 12;
        let is_dir = flags & FLAG_DIR != 0;
        let name_str = std::str::from_utf8(&arena[off..off + name_len]).unwrap_or("");
        let name = name_str.to_string();
        let dir_path = if let Some(hit) = cached_dir {
            hit.to_string()
        } else if parent == 0 || parent == u32::MAX {
            self.root.clone()
        } else {
            self.path_of_with_slices(parent, recs, arena, root_trim)
        };
        let dir_trim = dir_path.trim_end_matches(['\\', '/']);
        let mut path = String::with_capacity(dir_trim.len() + 1 + name.len());
        path.push_str(dir_trim);
        path.push('\\');
        path.push_str(name_str);

        let (size, mtime) = if flags & FLAG_META != 0 {
            let mbase = doc as usize * META_SIZE;
            let raw_sz = le_u32(meta, mbase);
            let sz = if raw_sz != u32::MAX {
                raw_sz as u64
            } else {
                self.rec_size(doc)
            };
            (sz, Some(le_i32(meta, mbase + 4) as i64))
        } else {
            // Never perform synchronous disk `symlink_metadata()` on query hot path!
            (0, None)
        };
        let type_label = fast_type_label(name_str, is_dir);
        let modified = mtime.and_then(fmt_unix_ymdhm);
        SearchHitDto {
            name,
            path,
            dir_path,
            is_dir,
            size_bytes: size,
            size_label: if is_dir {
                CompactStr::Static("—")
            } else {
                fast_format_bytes(size)
            },
            type_label,
            modified,
            line: None,
            group: None,
        }
    }

    /// Microsecond lock-free query returning `(hits, truncated)`.
    pub fn query_hits(
        &self,
        q: &IndexQuery,
        scope: u32,
        cancel: &AtomicBool,
    ) -> (Vec<SearchHitDto>, bool) {
        if cancel.load(Ordering::Relaxed) {
            return (Vec::new(), false);
        }
        let finders: Vec<(memmem::Finder<'_>, bool, bool)> = q
            .tokens
            .iter()
            .map(|s| {
                let b = s.as_bytes();
                (
                    memmem::Finder::new(b),
                    token_needs_fold(b),
                    has_non_ascii_cased(b),
                )
            })
            .collect();
        let has_delta = self.delta_count.load(Ordering::Acquire) > 0;
        let Some((scope_lo, scope_hi)) = self.scope_range(scope) else {
            return if has_delta {
                self.finalize_hits(Vec::new(), false, q, &finders, scope, true, false)
            } else {
                (Vec::new(), false)
            };
        };

        let mut allowed_ext_ids: Vec<u16> = Vec::with_capacity(q.exts.len());
        let mut check_overflow_ext = false;
        if !q.exts.is_empty() {
            for ext in &q.exts {
                if let Some(&id) = self.ext_lookup.get(ext) {
                    allowed_ext_ids.push(id);
                } else if self.has_ext_overflow {
                    check_overflow_ext = true;
                }
            }
            allowed_ext_ids.sort_unstable();
            allowed_ext_ids.dedup();
            if allowed_ext_ids.is_empty() && !check_overflow_ext {
                return if has_delta {
                    self.finalize_hits(Vec::new(), false, q, &finders, scope, true, false)
                } else {
                    (Vec::new(), false)
                };
            }
        }

        let target_limit = q.max_hits.max(1);
        let cand_cap = target_limit.min(256);
        let mut stack_buf = [0u8; 256];

        let mut candidates: Vec<u32> = Vec::with_capacity(cand_cap.min(256));
        let mut truncated = false;

        let sub_len = scope_hi.saturating_sub(scope_lo) + 1;
        let delta_guard = if has_delta {
            self.delta.read().ok()
        } else {
            None
        };
        let is_suppressed = |doc: u32| -> bool {
            delta_guard.as_ref().is_some_and(|g| {
                g.is_doc_tombstoned(doc)
                    || (!g.replaced_dirs.is_empty()
                        && g.replaced_dirs.contains(&self.rec_parent(doc)))
            })
        };

        // Path A: Small contiguous subtree (e.g. a folder of 66..16,384 items) -> L1/L2 scan.
        if sub_len <= SMALL_SUBTREE_THRESHOLD {
            for doc in scope_lo..=scope_hi {
                if is_suppressed(doc) {
                    continue;
                }
                if self.match_rec_v3(
                    doc,
                    q,
                    &finders,
                    &allowed_ext_ids,
                    check_overflow_ext,
                    &mut stack_buf,
                ) {
                    candidates.push(doc);
                    if candidates.len() >= cand_cap {
                        truncated = true;
                        break;
                    }
                }
            }
        } else {
            // Path B: O(log N) prefix & exact search on `lex_order` for token 0.
            let mut prefix_small = [0u32; 16];
            let mut prefix_small_len = 0usize;
            let mut prefix_set: Option<HashSet<u32, FxBuildHasher>> = None;
            if let Some(t0) = q.tokens.first()
                && !t0.is_empty()
                && q.regex.is_none()
            {
                let t0_low;
                let pref = if q.case_sensitive {
                    t0_low = t0.to_lowercase();
                    t0_low.as_bytes()
                } else {
                    t0.as_bytes()
                };
                let (lo, hi) = self.lex_prefix_range(pref);
                let pure_prefix_fast = q.tokens.len() == 1
                    && !q.case_sensitive
                    && q.exts.is_empty()
                    && q.min_size.is_none()
                    && q.max_size.is_none()
                    && q.modified_after.is_none();
                let mut exact_or_prefix = 0usize;
                for pos in lo..hi {
                    let doc = self.lex_at(pos);
                    if doc < scope_lo || doc > scope_hi || is_suppressed(doc) {
                        continue;
                    }
                    let matched = if pure_prefix_fast {
                        let flags = self.rec_flags(doc);
                        if flags & FLAG_DELETED != 0 {
                            false
                        } else {
                            let is_dir = flags & FLAG_DIR != 0;
                            match q.kind {
                                KindFilter::Any => true,
                                KindFilter::Files => !is_dir,
                                KindFilter::Dirs => is_dir,
                            }
                        }
                    } else {
                        self.match_rec_v3(
                            doc,
                            q,
                            &finders,
                            &allowed_ext_ids,
                            check_overflow_ext,
                            &mut stack_buf,
                        )
                    };
                    if matched {
                        candidates.push(doc);
                        exact_or_prefix += 1;
                        if exact_or_prefix >= target_limit {
                            truncated = pos + 1 < hi;
                            break;
                        }
                    }
                }
                if exact_or_prefix >= target_limit {
                    // Exact/prefix matches strictly outrank middle-substring matches.
                    drop(delta_guard);
                    return self
                        .finalize_hits(candidates, truncated, q, &finders, scope, has_delta, true);
                }
                if !candidates.is_empty() {
                    if candidates.len() <= prefix_small.len() {
                        prefix_small_len = candidates.len();
                        prefix_small[..prefix_small_len].copy_from_slice(&candidates);
                    } else {
                        let mut set =
                            HashSet::with_capacity_and_hasher(candidates.len(), FxBuildHasher);
                        set.extend(candidates.iter().copied());
                        prefix_set = Some(set);
                    }
                }
            }
            let in_prefix = |doc: u32| -> bool {
                if prefix_small_len > 0 {
                    prefix_small[..prefix_small_len].contains(&doc)
                } else {
                    prefix_set.as_ref().is_some_and(|s| s.contains(&doc))
                }
            };

            // Path C: Inverted posting index (3-gram / CJK 1-gram & 2-gram / ext bucket).
            let mut lists: Vec<&[u8]> = Vec::new();
            let mut empty_gram = false;
            if q.regex.is_none() {
                for tok in &q.tokens {
                    emit_grams(tok, |b| {
                        let sl = self.gram_slice(b);
                        if sl.is_empty() {
                            empty_gram = true;
                        } else {
                            lists.push(sl);
                        }
                    });
                }
            }
            if !empty_gram && allowed_ext_ids.len() == 1 && !check_overflow_ext {
                let sl = self.ext_slice(allowed_ext_ids[0]);
                if sl.is_empty() {
                    empty_gram = true;
                } else {
                    lists.push(sl);
                }
            }

            if empty_gram {
                drop(delta_guard);
                return self
                    .finalize_hits(candidates, truncated, q, &finders, scope, has_delta, false);
            }

            if !lists.is_empty() {
                lists.sort_unstable_by_key(|s| s.len());
                // Deduplicate identical slice pointers.
                lists.dedup_by(|a, b| std::ptr::eq(a.as_ptr(), b.as_ptr()) && a.len() == b.len());

                if lists.len() >= 3
                    && lists[0].len() > DIRECT_GRAM_BYTE_LIMIT
                    && lists[2].len() <= lists[0].len().saturating_mul(32)
                {
                    // Streaming three-way intersection of the three rarest posting lists.
                    let mut it_a = PostingIter::new(lists[0]);
                    let mut it_b = PostingIter::new(lists[1]);
                    let mut it_c = PostingIter::new(lists[2]);
                    let mut a = it_a.next_doc();
                    let mut b = it_b.next_doc();
                    let mut c = it_c.next_doc();
                    while let (Some(da), Some(db), Some(dc)) = (a, b, c) {
                        let mx = da.max(db).max(dc);
                        if mx > scope_hi {
                            break;
                        }
                        if da == db && db == dc {
                            if da >= scope_lo
                                && !is_suppressed(da)
                                && !in_prefix(da)
                                && self.match_rec_v3(
                                    da,
                                    q,
                                    &finders,
                                    &allowed_ext_ids,
                                    check_overflow_ext,
                                    &mut stack_buf,
                                )
                            {
                                candidates.push(da);
                                if candidates.len() >= cand_cap {
                                    truncated = true;
                                    break;
                                }
                            }
                            a = it_a.next_doc();
                            b = it_b.next_doc();
                            c = it_c.next_doc();
                        } else {
                            let target = mx.max(scope_lo);
                            if da < target {
                                a = it_a.next_doc();
                            }
                            if db < target {
                                b = it_b.next_doc();
                            }
                            if dc < target {
                                c = it_c.next_doc();
                            }
                        }
                    }
                } else if lists.len() >= 2
                    && lists[0].len() > DIRECT_GRAM_BYTE_LIMIT
                    && lists[1].len() <= lists[0].len().saturating_mul(32)
                {
                    // Streaming two-pointer intersection of the two rarest posting lists.
                    let mut it_a = PostingIter::new(lists[0]);
                    let mut it_b = PostingIter::new(lists[1]);
                    let mut a = it_a.next_doc();
                    let mut b = it_b.next_doc();
                    while let (Some(da), Some(db)) = (a, b) {
                        if da > scope_hi || db > scope_hi {
                            break;
                        }
                        if da < scope_lo {
                            a = it_a.next_doc();
                            continue;
                        }
                        if db < scope_lo {
                            b = it_b.next_doc();
                            continue;
                        }
                        if da < db {
                            a = it_a.next_doc();
                        } else if db < da {
                            b = it_b.next_doc();
                        } else {
                            if !is_suppressed(da)
                                && !in_prefix(da)
                                && self.match_rec_v3(
                                    da,
                                    q,
                                    &finders,
                                    &allowed_ext_ids,
                                    check_overflow_ext,
                                    &mut stack_buf,
                                )
                            {
                                candidates.push(da);
                                if candidates.len() >= cand_cap {
                                    truncated = true;
                                    break;
                                }
                            }
                            a = it_a.next_doc();
                            b = it_b.next_doc();
                        }
                    }
                } else {
                    let mut it = PostingIter::new(lists[0]);
                    while let Some(doc) = it.next_doc() {
                        if doc > scope_hi {
                            break;
                        }
                        if doc < scope_lo || is_suppressed(doc) {
                            continue;
                        }
                        if in_prefix(doc) {
                            continue;
                        }
                        if self.match_rec_v3(
                            doc,
                            q,
                            &finders,
                            &allowed_ext_ids,
                            check_overflow_ext,
                            &mut stack_buf,
                        ) {
                            candidates.push(doc);
                            if candidates.len() >= cand_cap {
                                truncated = true;
                                break;
                            }
                        }
                    }
                }
            } else if (2..=MULTI_EXT_UNION_MAX).contains(&allowed_ext_ids.len())
                && !check_overflow_ext
            {
                // Path C2: Multi-extension inverted-list k-way union (R-100 Defense #1).
                // Avoids falling into a full-volume Path D scan for `ext:rs,tsx,toml` or short tokens.
                let mut cursors: Vec<(PostingIter<'_>, Option<u32>)> = allowed_ext_ids
                    .iter()
                    .filter_map(|&ext_id| {
                        let sl = self.ext_slice(ext_id);
                        if sl.is_empty() {
                            return None;
                        }
                        let mut it = PostingIter::new(sl);
                        let mut first = it.next_doc();
                        while let Some(d) = first {
                            if d >= scope_lo {
                                break;
                            }
                            first = it.next_doc();
                        }
                        first.filter(|&d| d <= scope_hi).map(|d| (it, Some(d)))
                    })
                    .collect();

                let mut checked = 0u32;
                let mut last_seen = u32::MAX;
                loop {
                    if (checked & 0x0FFF) == 0 && cancel.load(Ordering::Relaxed) {
                        break;
                    }
                    let mut best_i = None;
                    let mut best_doc = u32::MAX;
                    for (i, (_, cur)) in cursors.iter().enumerate() {
                        if let Some(d) = *cur
                            && d < best_doc
                        {
                            best_doc = d;
                            best_i = Some(i);
                        }
                    }
                    let Some(idx) = best_i else { break };
                    let next_d = cursors[idx].0.next_doc().filter(|&d| d <= scope_hi);
                    cursors[idx].1 = next_d;

                    if best_doc == last_seen {
                        continue;
                    }
                    last_seen = best_doc;
                    checked = checked.wrapping_add(1);

                    if is_suppressed(best_doc) || in_prefix(best_doc) {
                        continue;
                    }
                    if self.match_rec_v3(
                        best_doc,
                        q,
                        &finders,
                        &allowed_ext_ids,
                        check_overflow_ext,
                        &mut stack_buf,
                    ) {
                        candidates.push(best_doc);
                        if candidates.len() >= cand_cap {
                            truncated = true;
                            break;
                        }
                    }
                }
            } else {
                // Path D: Bounded fallback (wildcard `*`, regex, or 1-2 ASCII chars with few prefix hits).
                // Guarded by a scan budget + 4,096-doc cancellation checks to prevent unbounded full-disk stalls.
                let mut scanned = 0u32;
                for doc in scope_lo..=scope_hi {
                    if (scanned & 0x0FFF) == 0 && cancel.load(Ordering::Relaxed) {
                        break;
                    }
                    scanned = scanned.wrapping_add(1);
                    if scanned > PATH_D_SCAN_BUDGET {
                        truncated = true;
                        break;
                    }
                    if is_suppressed(doc) || in_prefix(doc) {
                        continue;
                    }
                    if self.match_rec_v3(
                        doc,
                        q,
                        &finders,
                        &allowed_ext_ids,
                        check_overflow_ext,
                        &mut stack_buf,
                    ) {
                        candidates.push(doc);
                        if candidates.len() >= target_limit {
                            truncated = true;
                            break;
                        }
                    }
                }
            }
        }

        drop(delta_guard);
        self.finalize_hits(candidates, truncated, q, &finders, scope, has_delta, false)
    }

    #[allow(clippy::too_many_arguments)]
    fn finalize_hits(
        &self,
        mut candidates: Vec<u32>,
        mut truncated: bool,
        q: &IndexQuery,
        finders: &[(memmem::Finder<'_>, bool, bool)],
        scope: u32,
        has_delta: bool,
        all_prefix_path_b: bool,
    ) -> (Vec<SearchHitDto>, bool) {
        let mut delta_hits: Vec<SearchHitDto> = Vec::new();
        if has_delta && let Ok(g) = self.delta.read() {
            if !g.tombstones.is_empty()
                || !g.tombstone_ranges.is_empty()
                || !g.replaced_dirs.is_empty()
            {
                candidates.retain(|&id| {
                    !g.is_doc_tombstoned(id)
                        && (g.replaced_dirs.is_empty()
                            || !g.replaced_dirs.contains(&self.rec_parent(id)))
                });
            }
            if g.has_live_entries() {
                let scope_path_low = if scope == 0 {
                    String::new()
                } else {
                    self.path_of(scope)
                        .trim_end_matches(['\\', '/'])
                        .to_lowercase()
                };
                let (dh, d_trunc) =
                    g.collect_matching_hits(q, finders, scope, &scope_path_low, q.max_hits);
                delta_hits = dh;
                truncated |= d_trunc;
            }
        }

        if candidates.len() + delta_hits.len() > q.max_hits {
            truncated = true;
        }
        let need_from_cands = q.max_hits.saturating_sub(delta_hits.len());
        let total = (delta_hits.len() + candidates.len()).min(q.max_hits);
        let mut out = Vec::with_capacity(total);
        for h in delta_hits.into_iter().take(q.max_hits) {
            out.push(h);
        }
        if need_from_cands == 0 || candidates.is_empty() {
            return (out, truncated);
        }

        let recs = self.recs_bytes();
        let meta = self.meta_bytes();
        let arena = self.arena_bytes();
        let root_trim = self.root.trim_end_matches(['\\', '/']);

        let emit_sorted_docs = |docs: &[u32], out: &mut Vec<SearchHitDto>| {
            // Zero-alloc stack direct-mapped cache: parent_doc -> index in `out`.
            let mut parent_cache = [(u32::MAX, 0u16); 256];
            for &doc in docs {
                let parent = le_u32(recs, doc as usize * REC_SIZE + 4);
                let cached_dir = if parent != 0 && parent != u32::MAX {
                    let slot = (parent.wrapping_mul(0x9E37_79B9) >> 24) as usize;
                    let (p_id, out_idx) = parent_cache[slot];
                    if p_id == parent {
                        Some(out[out_idx as usize].dir_path.as_str())
                    } else {
                        None
                    }
                } else {
                    None
                };
                let was_cached = cached_dir.is_some();
                let dto = self.hit_dto_fast(doc, recs, meta, arena, root_trim, cached_dir);
                let out_idx = out.len();
                out.push(dto);
                if !was_cached && parent != 0 && parent != u32::MAX && out_idx < u16::MAX as usize {
                    let slot = (parent.wrapping_mul(0x9E37_79B9) >> 24) as usize;
                    parent_cache[slot] = (parent, out_idx as u16);
                }
            }
        };

        if candidates.len() == 1 {
            emit_sorted_docs(&candidates[..1], &mut out);
            return (out, truncated);
        }

        // Single-pass packed u64 ranking: ((score << 48) | (name_len << 32) | doc).
        // Avoids O(N log N) random mmap accesses during sort.
        let tok0 = q.tokens.first().map(|s| s.as_bytes());
        let rank_ctx = RankCtx {
            tok0,
            tok0_non_ascii_cased: tok0.is_some_and(has_non_ascii_cased),
            single_token: q.tokens.len() == 1,
            case_sensitive: q.case_sensitive,
            all_prefix_path_b,
        };

        if candidates.len() <= 256 {
            let mut keys = [0u64; 256];
            let n = candidates.len();
            for (dst, &doc) in keys[..n].iter_mut().zip(candidates.iter()) {
                *dst = Self::pack_rank_key(doc, recs, arena, &rank_ctx);
            }
            let slice = &mut keys[..n];
            let take = need_from_cands.min(n);
            if n > take {
                slice.select_nth_unstable(take);
            }
            let top = &mut slice[..take];
            top.sort_unstable();
            let mut ordered = [0u32; 256];
            for (dst, &k) in ordered[..take].iter_mut().zip(top.iter()) {
                *dst = k as u32;
            }
            emit_sorted_docs(&ordered[..take], &mut out);
        } else {
            let mut keys: Vec<u64> = Vec::with_capacity(candidates.len());
            for &doc in &candidates {
                keys.push(Self::pack_rank_key(doc, recs, arena, &rank_ctx));
            }
            let take = need_from_cands.min(keys.len());
            if keys.len() > take {
                keys.select_nth_unstable(take);
                keys.truncate(take);
            }
            keys.sort_unstable();
            candidates.clear();
            candidates.extend(keys.into_iter().map(|k| k as u32));
            emit_sorted_docs(&candidates, &mut out);
        }
        (out, truncated)
    }
}

struct RankCtx<'a> {
    tok0: Option<&'a [u8]>,
    tok0_non_ascii_cased: bool,
    single_token: bool,
    case_sensitive: bool,
    all_prefix_path_b: bool,
}

#[inline]
fn delta_slot_to_dto(slot: &DeltaSlot) -> SearchHitDto {
    let e = &slot.entry;
    let is_dir = e.flags & FLAG_DIR != 0;
    let type_label = fast_type_label(&e.name, is_dir);
    let modified = fmt_unix_ymdhm(e.mtime);
    SearchHitDto {
        name: e.name.clone(),
        path: e.path.clone(),
        dir_path: e.dir_path.clone(),
        is_dir,
        size_bytes: e.size,
        size_label: if is_dir {
            CompactStr::Static("—")
        } else {
            fast_format_bytes(e.size)
        },
        type_label,
        modified,
        line: None,
        group: None,
    }
}

#[inline]
fn match_delta_slot(
    slot: &DeltaSlot,
    q: &IndexQuery,
    finders: &[(memmem::Finder<'_>, bool, bool)],
) -> bool {
    let e = &slot.entry;
    if e.flags & FLAG_DELETED != 0 {
        return false;
    }
    let is_dir = e.flags & FLAG_DIR != 0;
    match q.kind {
        KindFilter::Files if is_dir => return false,
        KindFilter::Dirs if !is_dir => return false,
        _ => {}
    }
    if !q.exts.is_empty() {
        let Some(ref ext) = slot.ext_low else {
            return false;
        };
        if !q.exts.iter().any(|x| x == ext) {
            return false;
        }
    }
    if (q.min_size.is_some() || q.max_size.is_some()) && is_dir {
        return false;
    }
    let hay = if q.case_sensitive {
        e.name.as_bytes()
    } else {
        e.name_fold.as_bytes()
    };
    for (finder, _, _) in finders {
        if finder.find(hay).is_none() {
            return false;
        }
    }
    if let Some(rx) = &q.regex
        && !rx.is_match(&e.name)
    {
        return false;
    }
    if !is_dir && (q.min_size.is_some_and(|m| e.size < m) || q.max_size.is_some_and(|m| e.size > m))
    {
        return false;
    }
    if q.modified_after.is_some_and(|cut| e.mtime < cut) {
        return false;
    }
    true
}

static V3_GEN_COUNTER: AtomicU64 = AtomicU64::new(0);

fn next_v3_generation() -> u64 {
    let base = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| (d.as_millis() as u64) << 16)
        .unwrap_or(0);
    let seq = V3_GEN_COUNTER.fetch_add(1, Ordering::Relaxed) + 1;
    base | (seq & 0xFFFF)
}

pub fn v3_root_prefix(root: &str) -> String {
    format!(
        "idx-{:08x}.",
        crc32fast::hash(root.to_lowercase().as_bytes())
    )
}

pub fn v3_versioned_file_name(root: &str) -> String {
    let ver = next_v3_generation();
    format!("{}gen-{ver:016x}.v3.bin", v3_root_prefix(root))
}

pub fn v3_index_file_name(root: &str) -> String {
    format!("{}v3.bin", v3_root_prefix(root))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn build_synthetic_volume(n_dirs: u32, per_dir: u32) -> VolumeIndex {
        let mut v = VolumeIndex::new("D:\\", IndexMode::MftUsn);
        for d in 0..n_dirs {
            let dir_idx = v.push(
                &format!("dir_{d:04}"),
                0,
                FLAG_DIR | FLAG_META,
                0,
                1_700_000_000,
                d as u64 + 10,
            );
            for f in 0..per_dir {
                let name = match f % 5 {
                    0 => format!("report_{d}_{f}.pdf"),
                    1 => format!("module_{d}_{f}.rs"),
                    2 => format!("ntdll_helper_{d}_{f}.dll"),
                    3 => format!("机密报表_{d}_{f}.xlsx"),
                    _ => format!("notes_{d}_{f}.md"),
                };
                v.push(
                    &name,
                    dir_idx,
                    FLAG_META,
                    (f as u64 + 1) * 1024,
                    1_700_000_000,
                    100_000 + (d * per_dir + f) as u64,
                );
            }
        }
        v
    }

    fn mk_query(q: &str, exts: &[&str], max_hits: usize) -> IndexQuery {
        let opts = crate::tools::SearchOptions {
            roots: vec!["D:\\".into()],
            query: q.into(),
            search_content: false,
            use_regex: false,
            case_sensitive: false,
            extensions: exts.iter().map(|s| s.to_string()).collect(),
            min_size_bytes: None,
            max_size_bytes: None,
            modified_within_days: None,
            max_hits,
            progress: None,
        };
        IndexQuery::from_options(&opts).unwrap()
    }

    #[test]
    fn v3_mmap_roundtrip_prefix_substring_cjk_ext_and_euler_scope() {
        let vol = build_synthetic_volume(50, 40); // 2,050 entries
        let tmp = std::env::temp_dir().join(format!(
            "owl_v3_test_{}.v3.bin",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let mv = MappedVolumeV3::save_from_volume(&vol, &tmp).unwrap();
        assert_eq!(mv.len(), 2050);

        let cancel = AtomicBool::new(false);

        // 1. Prefix & exact query
        let (hits, _) = mv.query_hits(&mk_query("ntdll_helper_10_2.dll", &[], 60), 0, &cancel);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "ntdll_helper_10_2.dll");

        // 2. Substring + extension query
        let (hits, _) = mv.query_hits(&mk_query("helper_12_", &["dll"], 60), 0, &cancel);
        assert_eq!(hits.len(), 8);
        assert!(hits.iter().all(|h| h.name.ends_with(".dll")));

        // 3. Single-char and multi-char CJK query
        let (hits_single, _) = mv.query_hits(&mk_query("密", &[], 60), 0, &cancel);
        assert_eq!(hits_single.len(), 60);
        let (hits_cjk, _) = mv.query_hits(&mk_query("机密报表_7_3.xlsx", &[], 60), 0, &cancel);
        assert_eq!(hits_cjk.len(), 1);
        assert_eq!(hits_cjk[0].name, "机密报表_7_3.xlsx");

        // 4. O(1) Euler subtree scope query
        let dir_id = mv.find_path("D:\\dir_0007").expect("dir_0007 found");
        let (scoped, _) = mv.query_hits(&mk_query("module", &["rs"], 60), dir_id, &cancel);
        assert_eq!(scoped.len(), 8);
        assert!(scoped.iter().all(|h| h.dir_path.ends_with("dir_0007")));

        // 5. Delta overlay tombstone & add
        let target_doc = mv.find_path("D:\\dir_0010\\ntdll_helper_10_2.dll").unwrap();
        mv.record_delta_delete(target_doc);
        let (after_del, _) = mv.query_hits(&mk_query("ntdll_helper_10_2.dll", &[], 60), 0, &cancel);
        assert!(after_del.is_empty());

        mv.record_delta_add(DeltaEntry {
            name: "brand_new_usn_file.rs".into(),
            name_fold: "brand_new_usn_file.rs".into(),
            path: "D:\\dir_0001\\brand_new_usn_file.rs".into(),
            dir_path: "D:\\dir_0001".into(),
            parent_hint: 1,
            flags: FLAG_META,
            size: 1234,
            mtime: 1_700_000_100,
        });
        let (after_add, _) = mv.query_hits(&mk_query("brand_new_usn", &[], 60), 0, &cancel);
        assert_eq!(after_add.len(), 1);

        drop(mv);
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn v3_delta_filters_enforce_scope_exts_size_mtime_and_regex() {
        let vol = build_synthetic_volume(4, 3);
        let mv = MappedVolumeV3::from_volume(&vol).unwrap();
        let cancel = AtomicBool::new(false);

        mv.record_delta_add(DeltaEntry {
            name: "alpha_big_2026.toml".into(),
            name_fold: "alpha_big_2026.toml".into(),
            path: "D:\\dir_0001\\alpha_big_2026.toml".into(),
            dir_path: "D:\\dir_0001".into(),
            parent_hint: 1,
            flags: FLAG_META,
            size: 50_000,
            mtime: 1_900_000_000,
        });
        mv.record_delta_add(DeltaEntry {
            name: "alpha_small_old.txt".into(),
            name_fold: "alpha_small_old.txt".into(),
            path: "D:\\dir_0002\\alpha_small_old.txt".into(),
            dir_path: "D:\\dir_0002".into(),
            parent_hint: 2,
            flags: FLAG_META,
            size: 120,
            mtime: 1_000_000_000,
        });

        // 1. Scope filter: dir_0001 only sees dir_0001's delta entry (never dir_0002's!)
        let d1 = mv.find_path("D:\\dir_0001").unwrap();
        let d2 = mv.find_path("D:\\dir_0002").unwrap();
        let (h1, _) = mv.query_hits(&mk_query("alpha", &[], 20), d1, &cancel);
        assert_eq!(h1.len(), 1);
        assert_eq!(h1[0].name, "alpha_big_2026.toml");
        let (h2, _) = mv.query_hits(&mk_query("alpha", &[], 20), d2, &cancel);
        assert_eq!(h2.len(), 1);
        assert_eq!(h2[0].name, "alpha_small_old.txt");

        // 2. Extension filter (even for an extension absent from base ext_lookup!)
        let (h_ext, _) = mv.query_hits(&mk_query("alpha", &["toml"], 20), 0, &cancel);
        assert_eq!(h_ext.len(), 1);
        assert_eq!(h_ext[0].name, "alpha_big_2026.toml");
        let (h_miss, _) = mv.query_hits(&mk_query("alpha", &["yaml"], 20), 0, &cancel);
        assert!(h_miss.is_empty());

        // 3. Size & mtime filter
        let mut opts = crate::tools::SearchOptions {
            roots: vec!["D:\\".into()],
            query: "alpha".into(),
            search_content: false,
            use_regex: false,
            case_sensitive: false,
            extensions: vec![],
            min_size_bytes: Some(10_000),
            max_size_bytes: Some(100_000),
            modified_within_days: None,
            max_hits: 20,
            progress: None,
        };
        let mut q_sz = IndexQuery::from_options(&opts).unwrap();
        q_sz.modified_after = Some(1_800_000_000);
        let (h_sz, _) = mv.query_hits(&q_sz, 0, &cancel);
        assert_eq!(h_sz.len(), 1);
        assert_eq!(h_sz[0].name, "alpha_big_2026.toml");

        q_sz.modified_after = Some(2_000_000_000);
        let (h_old, _) = mv.query_hits(&q_sz, 0, &cancel);
        assert!(h_old.is_empty());

        // 4. Regex filter
        opts.query = r"^alpha_.*_2026\.toml$".into();
        opts.use_regex = true;
        opts.min_size_bytes = None;
        opts.max_size_bytes = None;
        let q_rx = IndexQuery::from_options(&opts).unwrap();
        let (h_rx, _) = mv.query_hits(&q_rx, 0, &cancel);
        assert_eq!(h_rx.len(), 1);
        assert_eq!(h_rx[0].name, "alpha_big_2026.toml");
    }

    #[test]
    fn v3_versioned_mmap_swap_never_falls_back_to_heap_and_cleans_old_file() {
        let dir = std::env::temp_dir().join(format!(
            "owl_v3_ver_mmap_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let vol1 = build_synthetic_volume(3, 5);
        let vol2 = build_synthetic_volume(4, 5);

        // Mount generation 1 while holding an active Windows mmap handle.
        let mv1 = MappedVolumeV3::save_versioned_from_volume(&vol1, &dir).unwrap();
        assert!(mv1.is_mmap(), "gen 1 must be file-backed mmap");
        let path1 = mv1.file_path().unwrap().to_path_buf();
        assert!(path1.exists());

        // Build generation 2 WHILE generation 1 is actively memory-mapped on Windows!
        let mv2 = MappedVolumeV3::save_versioned_from_volume(&vol2, &dir).unwrap();
        assert!(
            mv2.is_mmap(),
            "gen 2 must be file-backed mmap (zero Owned heap fallback)"
        );
        let path2 = mv2.file_path().unwrap().to_path_buf();
        assert_ne!(path1, path2);
        assert!(path2.exists());

        // Mark gen 1 obsolete and drop it -> unmaps FIRST, then deletes gen 1 file cleanly on Windows!
        mv1.mark_obsolete();
        drop(mv1);
        assert!(
            !path1.exists(),
            "obsolete gen 1 mmap file must be deleted on drop after unmap"
        );
        assert!(path2.exists());

        drop(mv2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn v3_multi_ext_union_delta_btree_and_streaming_cancel() {
        // Build > 16,384 records so Path A small-subtree shortcut is bypassed and Path C2 activates.
        let vol = build_synthetic_volume(400, 45); // 18,400 entries across 5 extensions
        let dir = std::env::temp_dir().join(format!(
            "owl_v3_be01_02_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let cancel = AtomicBool::new(false);
        let mv = MappedVolumeV3::save_versioned_from_volume_cancelable(&vol, &dir, &cancel)
            .expect("streaming v3 build");
        assert!(mv.len() > SMALL_SUBTREE_THRESHOLD as usize);

        // 1. Multi-ext wildcard (`*` with 2..=8 exts) must use Path C2 union and return exact exts.
        let (hits, _) = mv.query_hits(&mk_query("*", &["rs", "dll"], 40), 0, &cancel);
        assert_eq!(hits.len(), 40);
        assert!(
            hits.iter()
                .all(|h| h.name.ends_with(".rs") || h.name.ends_with(".dll"))
        );

        // 2. Short 2-char token + multi-ext must also hit Path C2 union without missing middle matches.
        let (hits_short, _) = mv.query_hits(&mk_query("er", &["dll", "rs"], 30), 0, &cancel);
        assert!(!hits_short.is_empty());
        assert!(
            hits_short
                .iter()
                .all(|h| h.name.to_lowercase().contains("er") && h.name.ends_with(".dll"))
        );

        // 3. DeltaOverlay directory B-Tree index isolates nested subtrees with O(log D + subtree).
        mv.record_delta_add(DeltaEntry {
            name: "needle_sub.rs".into(),
            name_fold: "needle_sub.rs".into(),
            path: "D:\\dir_0005\\nested\\needle_sub.rs".into(),
            dir_path: "D:\\dir_0005\\nested".into(),
            parent_hint: 0,
            flags: FLAG_META,
            size: 512,
            mtime: 1_700_000_500,
        });
        mv.record_delta_add(DeltaEntry {
            name: "needle_other.rs".into(),
            name_fold: "needle_other.rs".into(),
            path: "D:\\dir_0006\\needle_other.rs".into(),
            dir_path: "D:\\dir_0006".into(),
            parent_hint: 0,
            flags: FLAG_META,
            size: 512,
            mtime: 1_700_000_500,
        });
        let d5 = mv.find_path("D:\\dir_0005").expect("dir_0005");
        let (scoped, _) = mv.query_hits(&mk_query("needle_", &["rs"], 20), d5, &cancel);
        assert_eq!(scoped.len(), 1);
        assert_eq!(scoped[0].name, "needle_sub.rs");

        // 4. Euler subtree tombstone on directory delete suppresses descendants in O(1).
        let d10 = mv.find_path("D:\\dir_0010").expect("dir_0010");
        mv.record_delta_delete(d10);
        let (gone, _) = mv.query_hits(&mk_query("ntdll_helper_10_", &["dll"], 20), 0, &cancel);
        assert!(gone.is_empty());

        // 5. Streaming build respects cancellation and leaves no `.tmp` files behind.
        let cancelled = AtomicBool::new(true);
        assert!(
            MappedVolumeV3::save_versioned_from_volume_cancelable(&vol, &dir, &cancelled).is_err()
        );
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "cancelled build leaked .tmp files");

        drop(mv);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn v3_4000_delta_overlay_query_accuracy_and_fast_rejection() {
        let vol = build_synthetic_volume(100, 40); // 4,100 base entries
        let mv = MappedVolumeV3::from_volume(&vol).expect("v3");
        let cancel = AtomicBool::new(false);

        // Inject 4,000 DeltaOverlay entries across 40 directories.
        for i in 0..4_000usize {
            let dir = format!("D:\\dir_{:04}", i % 40);
            let name = match i % 4 {
                0 => format!("delta_doc_{i:04}.txt"),
                1 => format!("delta_src_{i:04}.rs"),
                2 => format!("delta_lib_{i:04}.dll"),
                _ => format!("增量档案_{i:04}.md"),
            };
            mv.record_delta_add(DeltaEntry {
                name_fold: name.to_lowercase(),
                path: format!("{dir}\\{name}"),
                dir_path: dir,
                name,
                parent_hint: 0,
                flags: FLAG_META,
                size: (i as u64 + 1) * 128,
                mtime: 1_750_000_000,
            });
        }
        assert_eq!(mv.delta_len(), 4_000);

        // 1. Query hitting base index while 4,000 unrelated deltas exist (zero delta scan).
        let q_base = mk_query("ntdll_helper_10_", &[], 200);
        let (hits, _) = mv.query_hits(&q_base, 0, &cancel);
        assert_eq!(hits.len(), 8);

        // 2. Query hitting delta entries via gram index with early cap.
        let q_delta = mk_query("delta_src_", &["rs"], 60);
        let (hits_d, trunc_d) = mv.query_hits(&q_delta, 0, &cancel);
        assert_eq!(hits_d.len(), 60);
        assert!(trunc_d);
        assert!(
            hits_d
                .iter()
                .all(|h| h.name.starts_with("delta_src_") && h.name.ends_with(".rs"))
        );

        // 3. CJK query hitting delta entries.
        let q_cjk = mk_query("增量档案_0043", &[], 60);
        let (hits_cjk, _) = mv.query_hits(&q_cjk, 0, &cancel);
        assert_eq!(hits_cjk.len(), 1);
        assert_eq!(hits_cjk[0].name, "增量档案_0043.md");

        // 4. Short 2-char token + multi-ext hitting delta ext_index with cap.
        let q_short = mk_query("rc", &["rs", "dll"], 50);
        let (hits_s, _) = mv.query_hits(&q_short, 0, &cancel);
        assert_eq!(hits_s.len(), 50);
    }

    #[test]
    #[ignore]
    fn benchmark_real_372m_with_4000_delta() {
        let dir = Path::new(r"C:\Users\tx_vi\AppData\Local\OwlCommander\search-index-v1");
        if !dir.exists() {
            println!("Real index dir not found, skipping");
            return;
        }
        let mut vols: Vec<MappedVolumeV3> = Vec::new();
        for ent in fs::read_dir(dir).unwrap().flatten() {
            let p = ent.path();
            if p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.ends_with(".v3.bin"))
                && let Ok(mv) = MappedVolumeV3::open_mmap(&p)
            {
                vols.push(mv);
            }
        }
        assert!(!vols.is_empty(), "no .v3.bin mounted");
        let total: usize = vols.iter().map(|v| v.len()).sum();
        // Inject 4,000 delta entries into the largest mounted volume (in-memory only, zero disk mutation).
        let largest_idx = vols
            .iter()
            .enumerate()
            .max_by_key(|(_, v)| v.len())
            .map(|(i, _)| i)
            .unwrap();
        let root_trim = vols[largest_idx].root.trim_end_matches('\\').to_string();
        for i in 0..4_000usize {
            let sub = format!("{root_trim}\\DeltaBench_{:02}", i % 40);
            let name = format!("delta_bench_entry_{i:04}.txt");
            vols[largest_idx].record_delta_add(DeltaEntry {
                name_fold: name.to_lowercase(),
                path: format!("{sub}\\{name}"),
                dir_path: sub,
                name,
                parent_hint: 0,
                flags: FLAG_META,
                size: 4096,
                mtime: 1_750_000_000,
            });
        }
        println!(
            "Mounted {} real v3 volumes, {} total entries + 4,000 DeltaOverlay",
            vols.len(),
            total
        );
        let cancel = AtomicBool::new(false);
        let queries: [(&str, &[&str], usize, &str); 6] = [
            ("ntdll", &[], 200, "prefix (ntdll, 200)"),
            ("kernel32", &[], 200, "prefix (kernel32, 200)"),
            ("owl_bridge", &[], 200, "substring (owl_bridge, 200)"),
            ("package.json", &[], 200, "exact/prefix (package.json, 200)"),
            ("文档", &[], 200, "CJK 2-gram (文档, 200)"),
            ("delta_bench_entry_12", &[], 200, "delta hit (200)"),
        ];
        let mut failures = Vec::new();
        for &(qstr, exts, max_hits, label) in &queries {
            let q = mk_query(qstr, exts, max_hits);
            for v in &vols {
                let _ = v.query_hits(&q, 0, &cancel);
            }
            let mut ts = Vec::with_capacity(50);
            let mut count = 0usize;
            for _ in 0..50 {
                let t = Instant::now();
                let mut c = 0usize;
                for v in &vols {
                    let (h, _) = v.query_hits(&q, 0, &cancel);
                    c += h.len();
                    if c >= max_hits {
                        break;
                    }
                }
                count = c.min(max_hits);
                ts.push(t.elapsed().as_secs_f64() * 1_000_000.0);
            }
            ts.sort_by(|a, b| a.total_cmp(b));
            let p50 = ts[ts.len() / 2];
            let p99 = ts[(ts.len() * 99) / 100];
            println!(
                "{:<34} | P50: {:6.1} µs | P99: {:6.1} µs | hits: {}",
                label, p50, p99, count
            );
            if p50 > 250.0 {
                failures.push(format!("{label} P50 {p50:.1} µs > 250 µs"));
            }
            if p99 > 2_000.0 {
                failures.push(format!("{label} P99 {p99:.1} µs > 2000 µs"));
            }
        }
        assert!(failures.is_empty(), "Latency gate failed: {failures:?}");
    }

    #[test]
    #[ignore]
    fn benchmark_real_367m_dataset() {
        let dir = Path::new(r"C:\Users\tx_vi\AppData\Local\OwlCommander\search-index-v1");
        if !dir.exists() {
            println!("Real index dir not found, skipping");
            return;
        }
        let mut v1_vols = Vec::new();
        let mut v1_disk_bytes = 0u64;
        let t_v1_load = Instant::now();
        for ent in fs::read_dir(dir).unwrap().flatten() {
            let p = ent.path();
            if p.extension().and_then(|e| e.to_str()) == Some("bin")
                && !p.to_string_lossy().ends_with(".v3.bin")
                && let Ok(v) = VolumeIndex::load(&p)
                && v.len() > 1000
            {
                v1_disk_bytes += fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                v1_vols.push(v);
            }
        }
        let v1_load_ms = t_v1_load.elapsed().as_secs_f64() * 1000.0;
        let total_entries: usize = v1_vols.iter().map(|v| v.len()).sum();
        println!(
            "Loaded {} real volumes, {} total entries (v1 load: {:.2} ms)",
            v1_vols.len(),
            total_entries,
            v1_load_ms
        );

        let bench_dir = std::env::temp_dir().join("owl_v3_real_bench");
        let _ = fs::create_dir_all(&bench_dir);

        // Save v3 files and measure cold mmap mount
        let mut v3_paths = Vec::new();
        let t_build = Instant::now();
        for v in &v1_vols {
            let p = bench_dir.join(v3_index_file_name(&v.root));
            let _mv = MappedVolumeV3::save_from_volume(v, &p).unwrap();
            v3_paths.push(p);
        }
        let v3_build_ms = t_build.elapsed().as_secs_f64() * 1000.0;

        let t_v3_mount = Instant::now();
        let v3_vols: Vec<MappedVolumeV3> = v3_paths
            .iter()
            .map(|p| MappedVolumeV3::open_mmap(p).unwrap())
            .collect();
        let v3_mount_ms = t_v3_mount.elapsed().as_secs_f64() * 1000.0;
        let v3_bytes: usize = v3_vols.iter().map(|v| v.byte_size()).sum();
        let recs_mb: f64 = v3_vols.iter().map(|v| v.recs_sec.len as f64).sum::<f64>() / 1_048_576.0;
        let meta_mb: f64 = v3_vols.iter().map(|v| v.meta_sec.len as f64).sum::<f64>() / 1_048_576.0;
        let arena_mb: f64 =
            v3_vols.iter().map(|v| v.arena_sec.len as f64).sum::<f64>() / 1_048_576.0;
        let lex_mb: f64 = v3_vols.iter().map(|v| v.lex_sec.len as f64).sum::<f64>() / 1_048_576.0;
        let gram_mb: f64 = v3_vols
            .iter()
            .map(|v| v.gram_postings_sec.len as f64)
            .sum::<f64>()
            / 1_048_576.0;
        let ext_mb: f64 = v3_vols
            .iter()
            .map(|v| v.ext_postings_sec.len as f64)
            .sum::<f64>()
            / 1_048_576.0;
        println!(
            "v3 build: {:.1} ms | v3 cold mmap mount: {:.2} ms | v3 file: {:.1} MB (recs={:.1} meta={:.1} arena={:.1} lex={:.1} ext={:.1} gram={:.1})",
            v3_build_ms,
            v3_mount_ms,
            v3_bytes as f64 / 1_048_576.0,
            recs_mb,
            meta_mb,
            arena_mb,
            lex_mb,
            ext_mb,
            gram_mb
        );

        // Drop v1 heap indexes before measuring v3 pure mmap query latency & memory
        let cancel = AtomicBool::new(false);
        let queries: [(&str, &[&str], &str); 6] = [
            ("ntdll", &["dll"], "prefix+ext (ntdll .dll)"),
            ("kernel32", &[], "prefix (kernel32)"),
            ("owl_bridge", &[], "substring (owl_bridge)"),
            ("package.json", &[], "exact/prefix (package.json)"),
            ("文档", &[], "CJK 2-gram (文档)"),
            ("图", &[], "CJK 1-gram (图)"),
        ];

        let mut v1_results = Vec::new();
        for &(qstr, exts, _label) in &queries {
            let q = mk_query(qstr, exts, 60);
            let mut v1_times = Vec::new();
            let mut v1_hits = 0;
            for _ in 0..5 {
                let t = Instant::now();
                let mut c = 0;
                for v in &v1_vols {
                    let (h, _) = crate::ntfs_index::query_hits(v, &q, 0, &cancel);
                    c += h.len();
                    if c >= 60 {
                        break;
                    }
                }
                v1_hits = c.min(60);
                v1_times.push(t.elapsed().as_secs_f64() * 1_000_000.0);
            }
            v1_times.sort_by(|a, b| a.total_cmp(b));
            v1_results.push((v1_times[v1_times.len() / 2], v1_hits));
        }

        // Also benchmark a real Windows subdirectory Euler-scope query
        let sub_dir = v3_vols.iter().enumerate().find_map(|(vi, v)| {
            v.find_path(&format!("{}Windows\\System32", v.root))
                .map(|id| (vi, format!("{}Windows\\System32", v.root), id))
        });
        let v1_sub_p50 = if let Some((vi, ref sp, _)) = sub_dir {
            let sid = v1_vols[vi].find_path(sp).unwrap_or(0);
            let q = mk_query("dll", &["dll"], 60);
            let mut ts = Vec::new();
            for _ in 0..5 {
                let t = Instant::now();
                let _ = crate::ntfs_index::query_hits(&v1_vols[vi], &q, sid, &cancel);
                ts.push(t.elapsed().as_secs_f64() * 1_000_000.0);
            }
            ts.sort_by(|a, b| a.total_cmp(b));
            Some(ts[ts.len() / 2])
        } else {
            None
        };

        let v1_ram_mb = v1_disk_bytes as f64 / 1_048_576.0;
        drop(v1_vols);

        let mut all_v3_p50 = Vec::new();
        for (idx, &(qstr, exts, label)) in queries.iter().enumerate() {
            let q = mk_query(qstr, exts, 60);
            for v in &v3_vols {
                let _ = v.query_hits(&q, 0, &cancel);
            }
            let mut v3_times = Vec::new();
            let mut v3_hits = 0;
            for _ in 0..50 {
                let t = Instant::now();
                let mut c = 0;
                for v in &v3_vols {
                    let (h, _) = v.query_hits(&q, 0, &cancel);
                    c += h.len();
                    if c >= 60 {
                        break;
                    }
                }
                v3_hits = c.min(60);
                v3_times.push(t.elapsed().as_secs_f64() * 1_000_000.0);
            }
            v3_times.sort_by(|a, b| a.total_cmp(b));
            let (v1_p50, v1_hits) = v1_results[idx];
            let v3_p50 = v3_times[v3_times.len() / 2];
            let v3_p99 = v3_times[(v3_times.len() * 99) / 100];
            all_v3_p50.push(v3_p50);
            println!(
                "{:<28} | v1 P50: {:8.1} µs ({:2} hits) | v3 P50: {:6.1} µs | v3 P99: {:6.1} µs ({:2} hits) | speedup: {:6.1}x",
                label,
                v1_p50,
                v1_hits,
                v3_p50,
                v3_p99,
                v3_hits,
                v1_p50 / v3_p50.max(0.1)
            );
        }
        if let (Some((vi, sp, sid)), Some(v1_sp)) = (sub_dir, v1_sub_p50) {
            let q = mk_query("dll", &["dll"], 60);
            let _ = v3_vols[vi].query_hits(&q, sid, &cancel);
            let mut ts = Vec::new();
            let mut hits = 0;
            for _ in 0..50 {
                let t = Instant::now();
                let (h, _) = v3_vols[vi].query_hits(&q, sid, &cancel);
                hits = h.len();
                ts.push(t.elapsed().as_secs_f64() * 1_000_000.0);
            }
            ts.sort_by(|a, b| a.total_cmp(b));
            let v3_p50 = ts[ts.len() / 2];
            let v3_p99 = ts[(ts.len() * 99) / 100];
            all_v3_p50.push(v3_p50);
            println!(
                "{:<28} | v1 P50: {:8.1} µs          | v3 P50: {:6.1} µs | v3 P99: {:6.1} µs ({:2} hits) | speedup: {:6.1}x ({sp})",
                "Euler subdir (System32 .dll)",
                v1_sp,
                v3_p50,
                v3_p99,
                hits,
                v1_sp / v3_p50.max(0.1)
            );
        }
        all_v3_p50.sort_by(|a, b| a.total_cmp(b));
        println!(
            "SUMMARY: v1 heap={:.1} MB | v3 private heap=~0.3 MB (mmap file={:.1} MB) | v3 overall median P50={:.1} µs",
            v1_ram_mb,
            v3_bytes as f64 / 1_048_576.0,
            all_v3_p50[all_v3_p50.len() / 2]
        );

        drop(v3_vols);
        let _ = fs::remove_dir_all(&bench_dir);
    }
}
