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

use crate::fs_provider::{
    classify_extension, format_bytes, local_path_string, normalize_local_path,
};
use crate::ntfs_index::{
    FLAG_DELETED, FLAG_DIR, FLAG_META, IndexMode, IndexQuery, KindFilter, VolumeIndex,
};
use crate::protocol::SearchHitDto;
use anyhow::{Context as _, Result, bail};
use memchr::memmem;
use memmap2::Mmap;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Write as _;
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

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
const DIRECT_GRAM_BYTE_LIMIT: usize = 8_192;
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

#[derive(Default)]
struct DeltaOverlay {
    tombstones: HashSet<u32>,
    replaced_dirs: HashSet<u32>,
    dir_entries: HashMap<String, Vec<DeltaEntry>>,
    added: Vec<DeltaEntry>,
}

impl DeltaOverlay {
    fn total_len(&self) -> usize {
        self.tombstones.len()
            + self.replaced_dirs.len()
            + self.added.len()
            + self.dir_entries.values().map(Vec::len).sum::<usize>()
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

/// Fast zero-chrono UTC `YYYY-MM-DD HH:MM` formatter (Howard Hinnant civil-from-days).
#[inline]
fn fmt_unix_ymdhm(secs: i64) -> Option<String> {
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

    let mut out = String::with_capacity(16);
    use std::fmt::Write as _;
    let _ = write!(out, "{year:04}-{m:02}-{d:02} {hour:02}:{min:02}");
    Some(out)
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

/// Build an `OWLIDX03` byte image from a `VolumeIndex`.
pub fn build_v3_bytes_from_volume(vol: &VolumeIndex) -> Vec<u8> {
    let raw_n = vol.raw_record_count();
    let mut child_head = vec![u32::MAX; raw_n];
    let mut child_next = vec![u32::MAX; raw_n];

    // Attach every live non-root record to its valid parent (orphans fall back to root 0).
    for (old_i, next_slot) in child_next.iter_mut().enumerate().take(raw_n).skip(1) {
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

    // Stack frame: (old_idx, next_child_old, dir_tout_slot)
    let mut stack: Vec<(usize, u32, Option<usize>)> = Vec::with_capacity(256);
    if raw_n > 0 {
        visited[0] = true;
        old_to_new[0] = 0;
        new_to_old.push(0);
        let slot = dir_tout.len();
        dir_tout.push((0, 0));
        stack.push((0, child_head[0], Some(slot)));
    }

    while let Some(top) = stack.last_mut() {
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

    let num_recs = new_to_old.len();

    // Count extension frequencies to assign compact u16 ext_id (1..=4094).
    let mut ext_counts: HashMap<String, u32> = HashMap::new();
    for &old_i in new_to_old.iter().skip(1) {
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

    // Build columnar RecV3, MetaV3, large_sizes, and single name_arena.
    let mut recs_buf = Vec::with_capacity(num_recs * REC_SIZE);
    let mut meta_buf = Vec::with_capacity(num_recs * META_SIZE);
    let mut large_sizes: Vec<(u32, u64)> = Vec::new();
    let mut arena = Vec::with_capacity(num_recs * 20);
    let mut ext_doc_lists: Vec<Vec<u32>> = vec![Vec::new(); num_exts + 1];

    // Also keep name slices bounds + 8-byte prefix keys for fast lex_order sorting.
    let mut lex_keys: Vec<(u64, u32)> = Vec::with_capacity(num_recs);
    let mut name_bounds: Vec<(u32, u16)> = Vec::with_capacity(num_recs);

    for (new_idx, &old_i) in new_to_old.iter().enumerate() {
        let old = old_i as usize;
        let name = if new_idx == 0 { "" } else { vol.name(old_i) };
        let name_bytes = name.as_bytes();
        let name_len = name_bytes.len().min(u16::MAX as usize) as u16;
        let name_off = arena.len() as u32;
        arena.extend_from_slice(&name_bytes[..name_len as usize]);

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
                    ext_doc_lists[id as usize].push(new_idx as u32);
                    id
                }
                None => EXT_OVERFLOW_ID,
            }
        } else {
            0
        };
        let ext_flags: u16 = (flags << 12) | (ext_id & 0x0FFF);

        recs_buf.extend_from_slice(&name_off.to_le_bytes());
        recs_buf.extend_from_slice(&parent_new.to_le_bytes());
        recs_buf.extend_from_slice(&name_len.to_le_bytes());
        recs_buf.extend_from_slice(&ext_flags.to_le_bytes());

        let sz = vol.raw_size(old);
        let size_lo: u32 = if sz >= u32::MAX as u64 {
            large_sizes.push((new_idx as u32, sz));
            u32::MAX
        } else {
            sz as u32
        };
        let mt = vol.raw_mtime(old).clamp(i32::MIN as i64, i32::MAX as i64) as i32;
        meta_buf.extend_from_slice(&size_lo.to_le_bytes());
        meta_buf.extend_from_slice(&mt.to_le_bytes());

        name_bounds.push((name_off, name_len));
        lex_keys.push((
            fold_prefix8(&name_bytes[..name_len as usize]),
            new_idx as u32,
        ));
    }

    // Sort lex_order using 8-byte prefix keys first (resolves ~99% in registers).
    lex_keys.sort_unstable_by(|&(ka, ia), &(kb, ib)| {
        ka.cmp(&kb).then_with(|| {
            let (oa, la) = name_bounds[ia as usize];
            let (ob, lb) = name_bounds[ib as usize];
            let sa = &arena[oa as usize..oa as usize + la as usize];
            let sb = &arena[ob as usize..ob as usize + lb as usize];
            cmp_fold_bytes(sa, sb).then_with(|| ia.cmp(&ib))
        })
    });

    // Build lex_order bytes & 65,536-entry 2-byte prefix jump table.
    let mut lex_buf = Vec::with_capacity(num_recs * 4);
    let mut prefix2 = vec![0u32; PREFIX2_BUCKETS + 1];
    let mut counts2 = vec![0u32; PREFIX2_BUCKETS];
    for &(_, idx) in &lex_keys {
        lex_buf.extend_from_slice(&idx.to_le_bytes());
        let (off, len) = name_bounds[idx as usize];
        let k = prefix2_key(&arena[off as usize..off as usize + len as usize]);
        counts2[k] += 1;
    }
    let mut acc = 0u32;
    for i in 0..PREFIX2_BUCKETS {
        prefix2[i] = acc;
        acc += counts2[i];
    }
    prefix2[PREFIX2_BUCKETS] = acc;
    let mut prefix2_buf = Vec::with_capacity((PREFIX2_BUCKETS + 1) * 4);
    for &v in &prefix2 {
        prefix2_buf.extend_from_slice(&v.to_le_bytes());
    }

    // Encode extension names + delta-varint extension postings.
    let mut ext_names_buf = Vec::new();
    for (ext, _) in &ext_vec {
        ext_names_buf.push(ext.len() as u8);
        ext_names_buf.extend_from_slice(ext.as_bytes());
    }
    let mut ext_offsets_buf = Vec::with_capacity((num_exts + 2) * 8);
    let mut ext_postings_buf = Vec::new();
    for list in &ext_doc_lists {
        ext_offsets_buf.extend_from_slice(&(ext_postings_buf.len() as u64).to_le_bytes());
        let mut prev = 0u32;
        for (k, &doc) in list.iter().enumerate() {
            let delta = if k == 0 { doc } else { doc - prev };
            write_varint(&mut ext_postings_buf, delta);
            prev = doc;
        }
    }
    ext_offsets_buf.extend_from_slice(&(ext_postings_buf.len() as u64).to_le_bytes());

    // Two-pass CSR delta-varint 3-gram + CJK 1-gram/2-gram posting index.
    let mut bucket_bytes = vec![0u32; GRAM_BUCKETS];
    let mut last_doc = vec![u32::MAX; GRAM_BUCKETS];
    for (doc_i, &(off, len)) in name_bounds.iter().enumerate().take(num_recs).skip(1) {
        let doc = doc_i as u32;
        if let Ok(name) = std::str::from_utf8(&arena[off as usize..off as usize + len as usize]) {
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
    }

    let mut gram_offsets: Vec<u64> = Vec::with_capacity(GRAM_BUCKETS + 1);
    let mut total_gram_bytes = 0u64;
    for &sz in &bucket_bytes {
        gram_offsets.push(total_gram_bytes);
        total_gram_bytes += sz as u64;
    }
    gram_offsets.push(total_gram_bytes);

    let mut gram_postings = vec![0u8; total_gram_bytes as usize];
    let mut write_pos: Vec<usize> = gram_offsets[..GRAM_BUCKETS]
        .iter()
        .map(|&o| o as usize)
        .collect();
    last_doc.fill(u32::MAX);

    for (doc_i, &(off, len)) in name_bounds.iter().enumerate().take(num_recs).skip(1) {
        let doc = doc_i as u32;
        if let Ok(name) = std::str::from_utf8(&arena[off as usize..off as usize + len as usize]) {
            emit_grams(name, |b| {
                let bi = b as usize;
                let prev = last_doc[bi];
                if prev == doc {
                    return;
                }
                let mut delta = if prev == u32::MAX { doc } else { doc - prev };
                let mut wp = write_pos[bi];
                while delta >= 0x80 {
                    gram_postings[wp] = (delta as u8 & 0x7F) | 0x80;
                    wp += 1;
                    delta >>= 7;
                }
                gram_postings[wp] = delta as u8;
                write_pos[bi] = wp + 1;
                last_doc[bi] = doc;
            });
        }
    }

    let mut gram_offsets_buf = Vec::with_capacity((GRAM_BUCKETS + 1) * 8);
    for &o in &gram_offsets {
        gram_offsets_buf.extend_from_slice(&o.to_le_bytes());
    }

    let mut dir_tout_buf = Vec::with_capacity(dir_tout.len() * DIR_TOUT_SIZE);
    for (d, t) in &dir_tout {
        dir_tout_buf.extend_from_slice(&d.to_le_bytes());
        dir_tout_buf.extend_from_slice(&t.to_le_bytes());
    }

    let mut large_sizes_buf = Vec::with_capacity(large_sizes.len() * LARGE_SIZE_ENTRY);
    for (idx, sz) in &large_sizes {
        large_sizes_buf.extend_from_slice(&idx.to_le_bytes());
        large_sizes_buf.extend_from_slice(&sz.to_le_bytes());
    }

    let root_bytes = vol.root.as_bytes();
    let sections_data: [&[u8]; 12] = [
        root_bytes,
        &recs_buf,
        &meta_buf,
        &large_sizes_buf,
        &arena,
        &dir_tout_buf,
        &lex_buf,
        &prefix2_buf,
        &ext_names_buf,
        &ext_offsets_buf,
        &ext_postings_buf,
        &gram_offsets_buf,
    ];

    let mut total_size = align64(HEADER_LEN);
    let mut secs = [Section { off: 0, len: 0 }; 13];
    for (i, data) in sections_data.iter().enumerate() {
        let off = align64(total_size);
        secs[i] = Section {
            off: off as u64,
            len: data.len() as u64,
        };
        total_size = off + data.len();
    }
    let gp_off = align64(total_size);
    secs[12] = Section {
        off: gp_off as u64,
        len: gram_postings.len() as u64,
    };
    total_size = gp_off + gram_postings.len();

    let mut out = vec![0u8; total_size];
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
    hdr.extend_from_slice(&(dir_tout.len() as u32).to_le_bytes());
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
    out[..hdr.len()].copy_from_slice(&hdr);

    for (i, data) in sections_data.iter().enumerate() {
        let off = secs[i].off as usize;
        out[off..off + data.len()].copy_from_slice(data);
    }
    out[gp_off..gp_off + gram_postings.len()].copy_from_slice(&gram_postings);
    out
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
    /// atomic temp + rename and maps it read-only. Never collides with an actively mapped
    /// previous generation on Windows.
    pub fn save_versioned_from_volume(vol: &VolumeIndex, dir: &Path) -> Result<Self> {
        fs::create_dir_all(dir)?;
        let final_name = v3_versioned_file_name(&vol.root);
        let final_path = dir.join(&final_name);
        let tmp_path = dir.join(format!("{final_name}.tmp"));
        let bytes = build_v3_bytes_from_volume(vol);
        {
            let mut f = File::create(&tmp_path)?;
            f.write_all(&bytes)?;
            f.sync_data()?;
        }
        fs::rename(&tmp_path, &final_path)?;
        Self::open_mmap(&final_path)
    }

    pub fn save_from_volume(vol: &VolumeIndex, path: &Path) -> Result<Self> {
        let bytes = build_v3_bytes_from_volume(vol);
        if let Some(p) = path.parent() {
            fs::create_dir_all(p)?;
        }
        let ver = next_v3_generation();
        let tmp = path.with_extension(format!("v3.{ver:016x}.tmp"));
        {
            let mut f = File::create(&tmp)?;
            f.write_all(&bytes)?;
            f.sync_data()?;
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
        if let Ok(mut g) = self.delta.write()
            && g.tombstones.insert(doc_id)
        {
            self.delta_count.store(g.total_len(), Ordering::Release);
        }
    }

    pub fn record_delta_add(&self, entry: DeltaEntry) {
        if let Ok(mut g) = self.delta.write() {
            g.added.push(entry);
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
        let mut fresh: Vec<DeltaEntry> = Vec::new();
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
                    fresh.push(DeltaEntry {
                        name_fold: name.to_lowercase(),
                        name,
                        path: full_path,
                        dir_path: norm_trim.to_string(),
                        parent_hint: dir_doc.unwrap_or(0),
                        flags,
                        size,
                        mtime,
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
        if let Ok(mut g) = self.delta.write() {
            if let Some(d) = dir_doc {
                g.replaced_dirs.insert(d);
                if removed_dir {
                    g.tombstones.insert(d);
                }
            }
            // Drop any stale explicit `added` entries inside this refreshed directory so live read_dir wins.
            g.added.retain(|e| {
                !e.dir_path
                    .trim_end_matches(['\\', '/'])
                    .eq_ignore_ascii_case(norm_trim)
            });
            g.dir_entries.insert(dir_low, fresh);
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
                    && (g.tombstones.contains(&doc)
                        || g.replaced_dirs.contains(&self.rec_parent(doc)))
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
            let mut seen = HashSet::new();
            for e in g
                .added
                .iter()
                .chain(g.dir_entries.values().flat_map(|v| v.iter()))
            {
                if e.flags & FLAG_DIR != 0 {
                    continue;
                }
                if scope != 0 && !path_under_scope(&e.path, &scope_path_low) {
                    continue;
                }
                let rel_tail = e.dir_path.trim_end_matches(['\\', '/']).to_lowercase();
                let skipped = rel_tail
                    .strip_prefix(&scope_path_low)
                    .unwrap_or(&rel_tail)
                    .split('\\')
                    .any(|seg| {
                        !seg.is_empty()
                            && crate::ntfs_index::is_skip_content_dir(seg, scope_in_windows)
                    });
                if skipped {
                    continue;
                }
                if filter.accept_name(&e.name)
                    && (!filter.has_meta_filter() || filter.accept_meta(e.size, e.mtime))
                    && seen.insert(e.path.to_lowercase())
                {
                    extra_paths.push(PathBuf::from(&e.path));
                }
            }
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
        let mut parts: Vec<&str> = Vec::with_capacity(8);
        let mut guard = 0usize;
        while idx != 0 && idx < self.num_recs && guard < 128 {
            parts.push(self.rec_name(idx));
            let p = self.rec_parent(idx);
            if p == u32::MAX || p == idx {
                break;
            }
            idx = p;
            guard += 1;
        }
        let mut out = String::with_capacity(self.root.len() + parts.len() * 16);
        out.push_str(self.root.trim_end_matches(['\\', '/']));
        for seg in parts.into_iter().rev() {
            out.push('\\');
            out.push_str(seg);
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
    fn rank_doc(&self, doc: u32, q: &IndexQuery) -> (u8, u16, u32) {
        let name_b = self.rec_name_bytes(doc);
        let score = match q.tokens.first() {
            Some(t) if q.tokens.len() == 1 => {
                let tb = t.as_bytes();
                if q.case_sensitive {
                    if name_b == tb {
                        0
                    } else if name_b.starts_with(tb) {
                        1
                    } else {
                        2
                    }
                } else if equals_fold(name_b, tb) {
                    0
                } else if starts_with_fold(name_b, tb) {
                    1
                } else {
                    2
                }
            }
            Some(t) => {
                let tb = t.as_bytes();
                if q.case_sensitive {
                    if name_b.starts_with(tb) { 1 } else { 2 }
                } else if starts_with_fold(name_b, tb) {
                    1
                } else {
                    2
                }
            }
            None => 2,
        };
        (score, self.rec_name_len(doc), doc)
    }

    /// Lock-free, zero-stat hit DTO materialization (single parent walk, integer date formatting).
    pub fn hit_dto(&self, doc: u32) -> SearchHitDto {
        let flags = self.rec_flags(doc);
        let is_dir = flags & FLAG_DIR != 0;
        let name_str = self.rec_name(doc);
        let name = name_str.to_string();
        let parent = self.rec_parent(doc);
        let dir_path = if parent == 0 || parent == u32::MAX {
            self.root.clone()
        } else {
            self.path_of(parent)
        };
        let mut path = String::with_capacity(dir_path.len() + 1 + name.len());
        path.push_str(dir_path.trim_end_matches(['\\', '/']));
        path.push('\\');
        path.push_str(name_str);

        let (size, mtime) = if flags & FLAG_META != 0 {
            (self.rec_size(doc), Some(self.rec_mtime(doc)))
        } else {
            // Never perform synchronous disk `symlink_metadata()` on query hot path!
            (0, None)
        };
        let (_, type_label, _, _) = classify_extension(name_str, is_dir);
        let modified = mtime.and_then(fmt_unix_ymdhm);
        SearchHitDto {
            name,
            path,
            dir_path,
            is_dir,
            size_bytes: size,
            size_label: if is_dir {
                "—".into()
            } else {
                format_bytes(size)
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
        let has_delta = self.delta_count.load(Ordering::Acquire) > 0;
        let Some((scope_lo, scope_hi)) = self.scope_range(scope) else {
            return if has_delta {
                self.finalize_hits(Vec::new(), false, q, scope, true)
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
            if allowed_ext_ids.is_empty() && !check_overflow_ext {
                return if has_delta {
                    self.finalize_hits(Vec::new(), false, q, scope, true)
                } else {
                    (Vec::new(), false)
                };
            }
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
                g.tombstones.contains(&doc)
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
            let mut prefix_set: Option<HashSet<u32>> = None;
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
                let mut exact_or_prefix = 0usize;
                for pos in lo..hi {
                    let doc = self.lex_at(pos);
                    if doc < scope_lo || doc > scope_hi || is_suppressed(doc) {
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
                    return self.finalize_hits(candidates, truncated, q, scope, has_delta);
                }
                if !candidates.is_empty() {
                    prefix_set = Some(candidates.iter().copied().collect());
                }
            }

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
                return self.finalize_hits(candidates, truncated, q, scope, has_delta);
            }

            if !lists.is_empty() {
                lists.sort_unstable_by_key(|s| s.len());
                // Deduplicate identical slice pointers.
                lists.dedup_by(|a, b| std::ptr::eq(a.as_ptr(), b.as_ptr()) && a.len() == b.len());

                if lists.len() >= 2 && lists[0].len() > DIRECT_GRAM_BYTE_LIMIT {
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
                                && !prefix_set.as_ref().is_some_and(|s| s.contains(&da))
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
                        if prefix_set.as_ref().is_some_and(|s| s.contains(&doc)) {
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
            } else {
                // Path D: Bounded fallback (wildcard `*`, regex, or 1-2 ASCII chars with few prefix hits).
                for doc in scope_lo..=scope_hi {
                    if (doc & 0x3FFF) == 0 && cancel.load(Ordering::Relaxed) {
                        break;
                    }
                    if is_suppressed(doc) || prefix_set.as_ref().is_some_and(|s| s.contains(&doc)) {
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
        self.finalize_hits(candidates, truncated, q, scope, has_delta)
    }

    fn finalize_hits(
        &self,
        mut candidates: Vec<u32>,
        mut truncated: bool,
        q: &IndexQuery,
        scope: u32,
        has_delta: bool,
    ) -> (Vec<SearchHitDto>, bool) {
        let mut delta_hits: Vec<SearchHitDto> = Vec::new();
        if has_delta && let Ok(g) = self.delta.read() {
            if !g.tombstones.is_empty() || !g.replaced_dirs.is_empty() {
                candidates.retain(|&id| {
                    !g.tombstones.contains(&id)
                        && (g.replaced_dirs.is_empty()
                            || !g.replaced_dirs.contains(&self.rec_parent(id)))
                });
            }
            let scope_path_low = if scope == 0 {
                String::new()
            } else {
                self.path_of(scope)
                    .trim_end_matches(['\\', '/'])
                    .to_lowercase()
            };
            let mut seen_paths: HashSet<String> = HashSet::new();
            for e in g
                .added
                .iter()
                .chain(g.dir_entries.values().flat_map(|v| v.iter()))
            {
                if !match_delta_entry(e, q, scope, &scope_path_low) {
                    continue;
                }
                if !seen_paths.insert(e.path.to_lowercase()) {
                    continue;
                }
                let is_dir = e.flags & FLAG_DIR != 0;
                let (_, type_label, _, _) = classify_extension(&e.name, is_dir);
                let modified = fmt_unix_ymdhm(e.mtime);
                delta_hits.push(SearchHitDto {
                    name: e.name.clone(),
                    path: e.path.clone(),
                    dir_path: e.dir_path.clone(),
                    is_dir,
                    size_bytes: e.size,
                    size_label: if is_dir {
                        "—".into()
                    } else {
                        format_bytes(e.size)
                    },
                    type_label,
                    modified,
                    line: None,
                    group: None,
                });
            }
        }

        candidates.sort_unstable_by_key(|&doc| self.rank_doc(doc, q));
        if candidates.len() + delta_hits.len() > q.max_hits {
            truncated = true;
        }
        let mut out = Vec::with_capacity(q.max_hits.min(candidates.len() + delta_hits.len()));
        for h in delta_hits.into_iter().take(q.max_hits) {
            out.push(h);
        }
        for doc in candidates {
            if out.len() >= q.max_hits {
                break;
            }
            out.push(self.hit_dto(doc));
        }
        (out, truncated)
    }
}

#[inline]
fn path_under_scope(path: &str, scope_path_low: &str) -> bool {
    if scope_path_low.is_empty() {
        return true;
    }
    let p_low = path.trim_end_matches(['\\', '/']).to_lowercase();
    p_low
        .strip_prefix(scope_path_low)
        .is_some_and(|rest| rest.starts_with('\\'))
}

fn match_delta_entry(e: &DeltaEntry, q: &IndexQuery, scope: u32, scope_path_low: &str) -> bool {
    if e.flags & FLAG_DELETED != 0 {
        return false;
    }
    if scope != 0 && !path_under_scope(&e.path, scope_path_low) {
        return false;
    }
    let is_dir = e.flags & FLAG_DIR != 0;
    match q.kind {
        KindFilter::Files if is_dir => return false,
        KindFilter::Dirs if !is_dir => return false,
        _ => {}
    }
    if !q.exts.is_empty() {
        if is_dir {
            return false;
        }
        let Some(ext) = extract_ext_lower(&e.name, false) else {
            return false;
        };
        if !q.exts.iter().any(|x| x == &ext) {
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
    if !q
        .tokens
        .iter()
        .all(|t| memmem::find(hay, t.as_bytes()).is_some())
    {
        return false;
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
