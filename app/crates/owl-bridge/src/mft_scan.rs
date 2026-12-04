//! WizTree-style raw `$MFT` disk scanner (decision 0064).
//!
//! For an NTFS drive root whose volume handle (`\\.\X:`) can be opened —
//! directly when elevated, or donated by the elevated worker
//! ([`crate::elevate`]) — the Master File Table is read in large sequential
//! chunks and decoded in parallel, which is far faster than walking
//! directories. Everything else falls back to the directory walk in
//! [`crate::sysmon::disk_scan`] with an explicit `fallbackReason`.
//!
//! The module is strictly read-only: the volume handle is only ever used for
//! `FSCTL_GET_NTFS_VOLUME_DATA` and positioned reads. Deleting from the Disk
//! Scanner still goes through `ops.delete` → `BridgeDispatcher`.

#![allow(unsafe_code)]

use crate::fs_provider::format_bytes;
use crate::ntfs_index::{self, VolumeAccess};
use crate::sysmon::{self, DiskScanOptions};
use anyhow::{Result, anyhow, bail};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read};
use std::os::windows::fs::FileExt as _;
use std::os::windows::io::AsRawHandle as _;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::IO::DeviceIoControl;

pub const FSCTL_GET_NTFS_VOLUME_DATA: u32 = 0x0009_0064;
pub const METHOD_MFT: &str = "ntfs-mft";
pub const METHOD_FAST: &str = "fast-scan";

const FILE_MAGIC: u32 = 0x454c_4946; // "FILE"
/// Reparse point, offline, recall-on-open, recall-on-data-access.
const SKIP_ATTRS: u32 = 0x400 | 0x1000 | 0x40000 | 0x40_0000;
const REF_MASK: u64 = 0x0000_ffff_ffff_ffff;
const ROOT_RECORD: u64 = 5;
const CHUNK_BYTES: usize = 4 << 20;
const NONE: u32 = u32::MAX;

// --- Little-endian helpers ---------------------------------------------------

fn rd16(b: &[u8], at: usize) -> Result<u16> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| anyhow!("truncated NTFS structure"))
}

fn rd32(b: &[u8], at: usize) -> Result<u32> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes(s.try_into().unwrap_or_default()))
        .ok_or_else(|| anyhow!("truncated NTFS structure"))
}

fn rd64(b: &[u8], at: usize) -> Result<u64> {
    b.get(at..at + 8)
        .map(|s| u64::from_le_bytes(s.try_into().unwrap_or_default()))
        .ok_or_else(|| anyhow!("truncated NTFS structure"))
}

// --- Volume header -----------------------------------------------------------

/// The fields of `NTFS_VOLUME_DATA_BUFFER` the scanner needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct VolumeData {
    pub sector: usize,
    pub cluster: u64,
    pub record: usize,
    pub valid: u64,
    pub mft_lcn: u64,
    pub total_clusters: u64,
}

impl VolumeData {
    /// Parse and sanity-check `FSCTL_GET_NTFS_VOLUME_DATA` output.
    pub fn parse(b: &[u8]) -> Result<Self> {
        if b.len() < 72 {
            bail!("NTFS volume information unavailable");
        }
        let v = Self {
            total_clusters: rd64(b, 16)?,
            sector: rd32(b, 40)? as usize,
            cluster: rd32(b, 44)? as u64,
            record: rd32(b, 48)? as usize,
            valid: rd64(b, 56)?,
            mft_lcn: rd64(b, 64)?,
        };
        let sane = (256..=4096).contains(&v.sector)
            && v.cluster >= v.sector as u64
            && v.record >= v.sector
            && v.record <= 65536
            && v.record.is_multiple_of(v.sector)
            && v.total_clusters > 0
            && v.mft_lcn < v.total_clusters
            && v.total_clusters <= u64::MAX / 2 / v.cluster;
        if !sane {
            bail!("unsupported NTFS metadata layout");
        }
        let count = v.record_count();
        if !(16..=8_000_000).contains(&count) {
            bail!("unsupported MFT size ({count} records)");
        }
        Ok(v)
    }

    pub fn record_count(&self) -> u64 {
        self.valid / self.record as u64
    }

    pub fn volume_bytes(&self) -> u64 {
        self.total_clusters.saturating_mul(self.cluster)
    }
}

// --- Mapping pairs -----------------------------------------------------------

/// One data run; `lcn: None` is a sparse run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Run {
    pub lcn: Option<u64>,
    pub clusters: u64,
}

/// Decode NTFS mapping pairs (header nibbles + signed LCN deltas).
pub fn decode_runs(b: &[u8]) -> Result<Vec<Run>> {
    let mut out = Vec::new();
    let mut lcn: i64 = 0;
    let mut p = 0usize;
    while p < b.len() {
        let header = b[p];
        p += 1;
        if header == 0 {
            return Ok(out);
        }
        let (n, m) = ((header & 15) as usize, (header >> 4) as usize);
        if !(1..=8).contains(&n) || m > 8 || p + n + m > b.len() {
            bail!("invalid mapping pair");
        }
        let mut clusters = 0u64;
        for i in 0..n {
            clusters |= (b[p + i] as u64) << (8 * i);
        }
        p += n;
        if clusters == 0 || clusters > i64::MAX as u64 {
            bail!("invalid cluster count");
        }
        if m == 0 {
            out.push(Run {
                lcn: None,
                clusters,
            });
            continue;
        }
        let mut delta = 0u64;
        for i in 0..m {
            delta |= (b[p + i] as u64) << (8 * i);
        }
        if m < 8 && b[p + m - 1] & 0x80 != 0 {
            delta |= u64::MAX << (m * 8);
        }
        p += m;
        let next = lcn
            .checked_add(delta as i64)
            .filter(|n| *n >= 0)
            .ok_or_else(|| anyhow!("invalid cluster offset"))?;
        lcn = next;
        out.push(Run {
            lcn: Some(lcn as u64),
            clusters,
        });
    }
    bail!("unterminated mapping pairs")
}

// --- File records ------------------------------------------------------------

/// Apply the Update Sequence Array fixup in place.
pub fn apply_fixup(b: &mut [u8], sector: usize) -> Result<()> {
    let usa = rd16(b, 4)? as usize;
    let count = rd16(b, 6)? as usize;
    if sector < 256
        || usa < 8
        || count < 2
        || usa + count * 2 > b.len()
        || (count - 1) * sector != b.len()
    {
        bail!("invalid update sequence array");
    }
    let marker = [b[usa], b[usa + 1]];
    for i in 1..count {
        let at = i * sector - 2;
        if b[at..at + 2] != marker {
            bail!("torn NTFS record");
        }
        b[at] = b[usa + i * 2];
        b[at + 1] = b[usa + i * 2 + 1];
    }
    Ok(())
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FileNameAttr {
    pub parent: u64,
    pub name: String,
    /// 0 POSIX, 1 Win32, 2 DOS, 3 Win32+DOS.
    pub namespace: u8,
}

#[derive(Clone, Debug, Default)]
pub struct Record {
    pub sequence: u16,
    pub directory: bool,
    pub base: u64,
    pub names: Vec<FileNameAttr>,
    pub logical: u64,
    pub allocated: u64,
    pub attributes: u32,
    /// `$STANDARD_INFORMATION` last-write time (FILETIME, 0 = unknown).
    pub modified: u64,
    pub runs: Vec<Run>,
    pub attribute_list: bool,
    pub data_known: bool,
}

/// Decode one MFT file record in place (fixup applied to `b`).
///
/// Returns `Ok(None)` for a record that is not in use.
pub fn decode_record(b: &mut [u8], sector: usize) -> Result<Option<Record>> {
    decode_record_with(b, sector, true)
}

/// UTF-16LE name of `n` units at `at` without a temporary `Vec<u16>`.
fn utf16_name(b: &[u8], at: usize, n: usize) -> String {
    char::decode_utf16((0..n).map(|i| u16::from_le_bytes([b[at + i * 2], b[at + i * 2 + 1]])))
        .map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER))
        .collect()
}

/// [`decode_record`] for the bulk scan: data runs are decoded only when
/// `want_runs` (record 0 needs them; ~2M other records do not), and a DOS
/// 8.3 name is only decoded when the record has no long name (ADR 0066).
pub fn decode_record_with(b: &mut [u8], sector: usize, want_runs: bool) -> Result<Option<Record>> {
    if b.len() < 48 || rd32(b, 0)? != FILE_MAGIC {
        bail!("not a FILE record");
    }
    let flags = rd16(b, 22)?;
    if flags & 1 == 0 {
        return Ok(None);
    }
    apply_fixup(b, sector)?;
    let mut r = Record {
        sequence: rd16(b, 16)?,
        directory: flags & 2 != 0,
        base: rd64(b, 32)?,
        ..Default::default()
    };
    let used = rd32(b, 24)? as usize;
    if used > b.len() || used < 48 {
        bail!("invalid used length");
    }
    let mut off = rd16(b, 20)? as usize;
    // (parent, name offset, units) of a DOS-only name, decoded at the end.
    let mut dos: Option<(u64, usize, usize)> = None;
    while off + 8 <= used {
        let kind = rd32(b, off)?;
        if kind == 0xffff_ffff {
            break;
        }
        let length = rd32(b, off + 4)? as usize;
        if length < 24 || length > used - off {
            bail!("invalid attribute length");
        }
        let a = &b[off..off + length];
        let nonresident = a[8] != 0;
        let named = a[9] != 0;
        let value: &[u8] = if nonresident {
            &[]
        } else {
            let n = rd32(a, 16)? as usize;
            let p = rd16(a, 20)? as usize;
            if p < 24 || p > a.len() || n > a.len() - p {
                bail!("invalid resident attribute");
            }
            &a[p..p + n]
        };
        match kind {
            0x10 => {
                if value.len() >= 36 {
                    r.modified = rd64(value, 8)?;
                    r.attributes = rd32(value, 32)?;
                }
            }
            0x20 => r.attribute_list = true,
            0x30 => {
                if value.len() < 66 {
                    bail!("short filename attribute");
                }
                let n = value[64] as usize;
                if 66 + n * 2 > value.len() {
                    bail!("short filename");
                }
                let namespace = value[65];
                if namespace == 2 {
                    if dos.is_none() {
                        let value_at = off + rd16(a, 20)? as usize;
                        dos = Some((rd64(value, 0)?, value_at + 66, n));
                    }
                } else {
                    r.names.push(FileNameAttr {
                        parent: rd64(value, 0)?,
                        name: utf16_name(value, 66, n),
                        namespace,
                    });
                }
            }
            0x80 if !named => {
                if nonresident {
                    if a.len() < 64 {
                        bail!("short nonresident attribute");
                    }
                    // Fragmented data can span several segments: the first
                    // (VCN 0) carries the logical size, each its allocation.
                    if rd64(a, 16)? == 0 {
                        r.logical = rd64(a, 48)?;
                        r.data_known = true;
                        let runs_at = rd16(a, 32)? as usize;
                        if runs_at < 64 || runs_at >= a.len() {
                            bail!("invalid mapping pairs");
                        }
                        if want_runs {
                            r.runs = decode_runs(&a[runs_at..])?;
                        }
                    }
                    if rd16(a, 12)? & 0x8001 != 0 {
                        // Compressed / sparse: total allocated is in the
                        // extended header.
                        r.allocated = r.allocated.saturating_add(rd64(a, 64)?);
                    } else {
                        r.allocated = r.allocated.saturating_add(rd64(a, 40)?);
                    }
                } else {
                    r.logical = value.len() as u64;
                    // Resident data sits 8-byte aligned inside the record.
                    r.allocated = (r.logical + 7) & !7;
                    r.data_known = true;
                }
            }
            _ => {}
        }
        off += length;
    }
    if r.names.is_empty()
        && let Some((parent, at, n)) = dos
    {
        r.names.push(FileNameAttr {
            parent,
            name: utf16_name(b, at, n),
            namespace: 2,
        });
    }
    Ok(Some(r))
}

// --- Snapshot ----------------------------------------------------------------

/// One linked node; children are a slice of [`MftSnapshot::child_ids`].
#[derive(Clone, Debug)]
pub struct MftNode {
    pub name: Box<str>,
    pub parent: u32,
    pub dir: bool,
    pub logical: u64,
    pub allocated: u64,
    pub files: u64,
    pub dirs: u64,
    /// Last-write time (FILETIME, 0 = unknown).
    pub modified: u64,
    /// `FILE_ATTRIBUTE_*` from `$STANDARD_INFORMATION`.
    pub attrs: u32,
    /// NTFS file reference (`record | sequence << 48`).
    pub frn: u64,
    child_start: u32,
    child_len: u32,
}

/// A whole-volume tree built from the `$MFT`.
#[derive(Debug)]
pub struct MftSnapshot {
    /// Drive root, e.g. `C:\`.
    pub root: String,
    pub nodes: Vec<MftNode>,
    child_ids: Vec<u32>,
    pub root_idx: u32,
    pub records: u64,
    pub skipped: u64,
    pub unlinked: u64,
    pub elapsed_ms: u64,
    pub cancelled: bool,
    pub elevated: bool,
    /// Where the scan's time went (ADR 0069).
    pub timings: MftStageTimings,
}

/// Stage timers of one `$MFT` scan (ADR 0069). `*_wall_ms` are elapsed
/// times; `decode_cpu_ms` sums the decode workers, so it can exceed the wall
/// time on many cores.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MftStageTimings {
    /// Inside `read_exact` on the volume (disk I/O).
    pub read_io_ms: u64,
    /// Reader blocked on a free chunk buffer (decode-bound when large).
    pub read_wait_ms: u64,
    /// Summed decode time across workers.
    pub decode_cpu_ms: u64,
    /// Read + decode, wall clock.
    pub read_decode_wall_ms: u64,
    /// Merge, parent linking, aggregation and child sort.
    pub link_ms: u64,
    pub workers: u64,
    pub chunk_bytes: u64,
    pub mft_bytes: u64,
}

impl MftStageTimings {
    pub fn json(&self) -> Value {
        json!({
            "mftReadIoMs": self.read_io_ms,
            "mftReadWaitMs": self.read_wait_ms,
            "mftDecodeCpuMs": self.decode_cpu_ms,
            "mftReadDecodeMs": self.read_decode_wall_ms,
            "treeBuildMs": self.link_ms,
            "workers": self.workers,
            "chunkBytes": self.chunk_bytes,
            "mftBytes": self.mft_bytes,
        })
    }
}

impl MftSnapshot {
    pub fn children(&self, idx: u32) -> &[u32] {
        let n = &self.nodes[idx as usize];
        &self.child_ids[n.child_start as usize..(n.child_start + n.child_len) as usize]
    }

    pub fn root_node(&self) -> &MftNode {
        &self.nodes[self.root_idx as usize]
    }

    /// Resolve an absolute path inside this volume (case-insensitive).
    pub fn find_path(&self, path: &str) -> Option<u32> {
        let root = self.root.trim_end_matches('\\');
        let p = path.trim_end_matches(['\\', '/']);
        if !p.get(..root.len())?.eq_ignore_ascii_case(root) {
            return None;
        }
        let rest = &p[root.len()..];
        if !rest.is_empty() && !rest.starts_with(['\\', '/']) {
            return None;
        }
        let mut cur = self.root_idx;
        for part in rest.split(['\\', '/']).filter(|s| !s.is_empty()) {
            let lower = part.to_lowercase();
            cur = *self.children(cur).iter().find(|c| {
                let n = &self.nodes[**c as usize];
                n.dir && (n.name.eq_ignore_ascii_case(part) || n.name.to_lowercase() == lower)
            })?;
        }
        Some(cur)
    }

    /// The 0062 JSON tree with `allocatedBytes` on every node.
    pub fn tree_json(&self, idx: u32, path: &str, depth: usize, opts: &DiskScanOptions) -> Value {
        let n = &self.nodes[idx as usize];
        let name = if idx == self.root_idx {
            self.root.clone()
        } else {
            n.name.to_string()
        };
        let mut obj = json!({
            "name": name,
            "path": path,
            "isDir": n.dir,
            "sizeBytes": n.logical,
            "sizeLabel": format_bytes(n.logical),
            "allocatedBytes": n.allocated,
            "allocatedLabel": format_bytes(n.allocated),
        });
        if !n.dir {
            return obj;
        }
        let kids = self.children(idx);
        obj["files"] = json!(n.files);
        obj["dirs"] = json!(n.dirs);
        obj["hasChildren"] = json!(!kids.is_empty());
        if depth >= opts.max_depth {
            obj["children"] = Value::Null;
            return obj;
        }
        let mut out = Vec::with_capacity(kids.len().min(opts.max_children + 1));
        let (mut rest_logical, mut rest_alloc, mut rest_count) = (0u64, 0u64, 0u64);
        for (i, c) in kids.iter().enumerate() {
            if i < opts.max_children {
                let child = &self.nodes[*c as usize];
                let child_path = format!("{}\\{}", path.trim_end_matches('\\'), child.name);
                out.push(self.tree_json(*c, &child_path, depth + 1, opts));
            } else {
                let child = &self.nodes[*c as usize];
                rest_logical += child.logical;
                rest_alloc += child.allocated;
                rest_count += 1;
            }
        }
        if rest_count > 0 {
            out.push(json!({
                "name": format!("({rest_count} smaller items)"),
                "path": path,
                "isDir": false,
                "aggregate": true,
                "sizeBytes": rest_logical,
                "sizeLabel": format_bytes(rest_logical),
                "allocatedBytes": rest_alloc,
                "allocatedLabel": format_bytes(rest_alloc),
            }));
        }
        obj["children"] = Value::Array(out);
        obj
    }

    /// `sys.disk_scan_start` result for `focus` (a node of this snapshot).
    pub fn result_json(
        &self,
        focus: u32,
        focus_path: &str,
        opts: &DiskScanOptions,
        from_cache: bool,
        elapsed_ms: u64,
    ) -> Value {
        let n = &self.nodes[focus as usize];
        let path = if focus == self.root_idx {
            self.root.clone()
        } else {
            focus_path.trim_end_matches('\\').to_string()
        };
        json!({
            "root": path,
            "totalBytes": n.logical,
            "files": n.files,
            "dirs": n.dirs,
            "deniedDirs": 0,
            "elapsedMs": elapsed_ms,
            "scanMs": self.elapsed_ms,
            "cancelled": self.cancelled,
            "method": METHOD_MFT,
            "logicalBytes": n.logical,
            "allocatedBytes": n.allocated,
            "allocatedEstimated": false,
            "totalFiles": n.files,
            "totalDirs": n.dirs,
            "skipped": self.skipped,
            "records": self.records,
            "fallbackReason": Value::Null,
            "elevated": self.elevated,
            "fromCache": from_cache,
            "volumeRoot": self.root,
            "timings": self.timings.json(),
            "tree": self.tree_json(focus, &path, 0, opts),
        })
    }
}

// --- Parallel decode -----------------------------------------------------------

struct PNode {
    name: Box<str>,
    dir: bool,
    logical: u64,
    allocated: u64,
    modified: u64,
    attrs: u32,
    frn: u64,
}

#[derive(Default)]
struct Part {
    nodes: Vec<PNode>,
    parents: Vec<u64>,
    seqs: Vec<u16>,
    /// `(record number, local node id)` of each record's first counted name.
    first_ref: Vec<(u64, u32)>,
    /// `(base record, logical, allocated)` from extension records.
    exts: Vec<(u64, u64, u64)>,
    root_at: Option<u32>,
    skipped: u64,
    files: u64,
    dirs: u64,
    logical: u64,
    allocated: u64,
}

fn decode_chunk(
    buf: &mut [u8],
    first: u64,
    record_bytes: usize,
    sector: usize,
    root: &str,
    vol_bytes: u64,
    skip_attrs: u32,
) -> Part {
    let mut p = Part::default();
    for (i, raw) in buf.chunks_exact_mut(record_bytes).enumerate() {
        let number = first + i as u64;
        if raw.len() < 24
            || u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) != FILE_MAGIC
            || raw[22] & 1 == 0
        {
            continue;
        }
        let r = match decode_record_with(raw, sector, false) {
            Ok(Some(r)) => r,
            Ok(None) => continue,
            Err(_) => {
                p.skipped += 1;
                continue;
            }
        };
        if r.base != 0 {
            if (r.allocated > 0 || r.logical > 0)
                && (vol_bytes == 0 || (r.allocated <= vol_bytes && r.logical <= vol_bytes))
            {
                p.exts.push((r.base & REF_MASK, r.logical, r.allocated));
            }
            continue;
        }
        if number < 16 && number != ROOT_RECORD {
            continue;
        }
        if r.attributes & skip_attrs != 0 {
            p.skipped += 1;
            continue;
        }
        let has_long = r.names.iter().any(|n| n.namespace != 2);
        let mut counted = false;
        // Hard-link de-duplication without a per-record heap allocation.
        let mut seen = [0usize; 16];
        let mut seen_len = 0usize;
        for (ni, name) in r.names.iter().enumerate() {
            if name.namespace == 2 && has_long {
                continue;
            }
            if name.name.is_empty() || name.name.contains(['\\', '/', ':']) {
                p.skipped += 1;
                break;
            }
            if seen[..seen_len]
                .iter()
                .any(|pi| r.names[*pi].parent == name.parent && r.names[*pi].name == name.name)
            {
                continue;
            }
            if seen_len < seen.len() {
                seen[seen_len] = ni;
                seen_len += 1;
            }
            let id = p.nodes.len() as u32;
            let mut node = PNode {
                name: name.name.as_str().into(),
                dir: r.directory,
                logical: 0,
                allocated: 0,
                modified: r.modified,
                attrs: r.attributes,
                frn: number | ((r.sequence as u64) << 48),
            };
            if number == ROOT_RECORD {
                p.root_at = Some(id);
                node.name = root.into();
            }
            if !r.directory {
                node.logical = r.logical;
                // Hard links: only the first name owns the allocation.
                node.allocated = if counted { 0 } else { r.allocated };
                p.files += 1;
                p.logical += node.logical;
                p.allocated += node.allocated;
            } else {
                p.dirs += 1;
            }
            if !counted {
                p.first_ref.push((number, id));
            }
            counted = true;
            p.nodes.push(node);
            p.parents.push(name.parent);
            p.seqs.push(r.sequence);
            if number == ROOT_RECORD {
                break;
            }
        }
    }
    p
}

/// Live counters for progress reporting.
#[derive(Default)]
struct Counters {
    read_ns: AtomicU64,
    wait_ns: AtomicU64,
    decode_ns: AtomicU64,
    read: AtomicU64,
    decoded: AtomicU64,
    files: AtomicU64,
    dirs: AtomicU64,
    logical: AtomicU64,
    allocated: AtomicU64,
    skipped: AtomicU64,
}

impl Counters {
    fn event(&self, root: &str, count: u64, started: Instant, phase: &str) -> Value {
        let read = self.read.load(Ordering::Relaxed);
        let decoded = self.decoded.load(Ordering::Relaxed);
        let current = match phase {
            "read" if read < count => format!("{root} · reading $MFT {read} / {count}"),
            "read" => format!("{root} · NTFS records {decoded} / {count}"),
            other => format!("{root} · {other}"),
        };
        json!({
            "files": self.files.load(Ordering::Relaxed),
            "dirs": self.dirs.load(Ordering::Relaxed),
            "bytes": self.logical.load(Ordering::Relaxed),
            "allocatedBytes": self.allocated.load(Ordering::Relaxed),
            "skipped": self.skipped.load(Ordering::Relaxed),
            "recordsRead": read,
            "recordsDecoded": decoded,
            "records": count,
            "elapsedMs": started.elapsed().as_millis() as u64,
            "current": current,
            "method": METHOD_MFT,
        })
    }
}

/// Decode `count` records from `stream` into a linked, aggregated snapshot.
///
/// Records are read serially in ~4 MiB chunks and decoded on up to 16 worker
/// threads; a fixed buffer pool bounds memory. Individual corrupt records
/// are counted in `skipped`; only conditions that make the snapshot
/// meaningless (no root, cyclic graph, read failure) are errors.
#[allow(clippy::too_many_arguments)]
pub fn scan_stream<R: Read>(
    stream: &mut R,
    count: u64,
    record_bytes: usize,
    sector: usize,
    root: &str,
    vol_bytes: u64,
    cancel: &AtomicBool,
    progress: &dyn Fn(Value),
) -> Result<MftSnapshot> {
    scan_stream_with(
        stream,
        count,
        record_bytes,
        sector,
        root,
        vol_bytes,
        SKIP_ATTRS,
        cancel,
        progress,
    )
}

/// [`scan_stream`] with an explicit attribute skip mask. The disk scanner
/// skips reparse / offline (cloud placeholder) records so they never count
/// toward on-disk size; the search index passes `0` to keep every name.
#[allow(clippy::too_many_arguments)]
pub fn scan_stream_with<R: Read>(
    stream: &mut R,
    count: u64,
    record_bytes: usize,
    sector: usize,
    root: &str,
    vol_bytes: u64,
    skip_attrs: u32,
    cancel: &AtomicBool,
    progress: &dyn Fn(Value),
) -> Result<MftSnapshot> {
    let started = Instant::now();
    let per_chunk = (CHUNK_BYTES / record_bytes).max(1);
    let n_chunks = count.div_ceil(per_chunk as u64) as usize;
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 16);
    let parts: Mutex<Vec<Option<Part>>> = Mutex::new((0..n_chunks).map(|_| None).collect());
    let counters = Counters::default();
    let (job_tx, job_rx) = mpsc::sync_channel::<(usize, u64, Vec<u8>)>(workers);
    let job_rx = Mutex::new(job_rx);
    let (free_tx, free_rx) = mpsc::sync_channel::<Vec<u8>>(workers);
    for _ in 0..workers {
        let _ = free_tx.send(vec![0u8; per_chunk * record_bytes]);
    }
    let mut read_err: Option<io::Error> = None;

    std::thread::scope(|s| {
        for _ in 0..workers {
            let free_tx = free_tx.clone();
            let (job_rx, parts, counters) = (&job_rx, &parts, &counters);
            s.spawn(move || {
                loop {
                    let job = job_rx.lock().unwrap_or_else(|p| p.into_inner()).recv();
                    let Ok((seq, first, mut buf)) = job else {
                        break;
                    };
                    let t_dec = Instant::now();
                    let part = decode_chunk(
                        &mut buf,
                        first,
                        record_bytes,
                        sector,
                        root,
                        vol_bytes,
                        skip_attrs,
                    );
                    counters
                        .decode_ns
                        .fetch_add(t_dec.elapsed().as_nanos() as u64, Ordering::Relaxed);
                    counters
                        .decoded
                        .fetch_add((buf.len() / record_bytes) as u64, Ordering::Relaxed);
                    counters.files.fetch_add(part.files, Ordering::Relaxed);
                    counters.dirs.fetch_add(part.dirs, Ordering::Relaxed);
                    counters.logical.fetch_add(part.logical, Ordering::Relaxed);
                    counters
                        .allocated
                        .fetch_add(part.allocated, Ordering::Relaxed);
                    counters.skipped.fetch_add(part.skipped, Ordering::Relaxed);
                    parts.lock().unwrap_or_else(|p| p.into_inner())[seq] = Some(part);
                    let _ = free_tx.send(buf);
                }
            });
        }
        drop(free_tx);
        progress(counters.event(root, count, started, "read"));
        let mut last = Instant::now();
        let mut first = 0u64;
        let mut seq = 0usize;
        while first < count {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let recs = (per_chunk as u64).min(count - first) as usize;
            let t_wait = Instant::now();
            let Ok(mut buf) = free_rx.recv() else { break };
            counters
                .wait_ns
                .fetch_add(t_wait.elapsed().as_nanos() as u64, Ordering::Relaxed);
            buf.resize(recs * record_bytes, 0);
            let t_read = Instant::now();
            if let Err(e) = stream.read_exact(&mut buf) {
                read_err = Some(e);
                break;
            }
            counters
                .read_ns
                .fetch_add(t_read.elapsed().as_nanos() as u64, Ordering::Relaxed);
            if job_tx.send((seq, first, buf)).is_err() {
                break;
            }
            first += recs as u64;
            seq += 1;
            counters.read.store(first, Ordering::Relaxed);
            if last.elapsed() >= Duration::from_millis(150) {
                last = Instant::now();
                progress(counters.event(root, count, started, "read"));
            }
        }
        drop(job_tx);
    });
    if let Some(e) = read_err {
        bail!("MFT read failed: {e}");
    }
    let cancelled = cancel.load(Ordering::Relaxed);
    let read_decode_wall_ms = started.elapsed().as_millis() as u64;
    progress(counters.event(root, count, started, "linking tree"));
    let t_link = Instant::now();
    let parts: Vec<Part> = parts
        .into_inner()
        .unwrap_or_else(|p| p.into_inner())
        .into_iter()
        .flatten()
        .collect();
    let mut snap = link_parts(parts, count, root)?;
    snap.cancelled = cancelled;
    snap.records = count;
    snap.elapsed_ms = started.elapsed().as_millis() as u64;
    let ms = |ns: &AtomicU64| ns.load(Ordering::Relaxed) / 1_000_000;
    snap.timings = MftStageTimings {
        read_io_ms: ms(&counters.read_ns),
        read_wait_ms: ms(&counters.wait_ns),
        decode_cpu_ms: ms(&counters.decode_ns),
        read_decode_wall_ms,
        link_ms: t_link.elapsed().as_millis() as u64,
        workers: workers as u64,
        chunk_bytes: (per_chunk * record_bytes) as u64,
        mft_bytes: count * record_bytes as u64,
    };
    progress(counters.event(root, count, started, "done"));
    Ok(snap)
}

/// Merge decoded chunks, link parents by FRN + sequence, aggregate
/// post-order and sort children largest-first.
fn link_parts(parts: Vec<Part>, count: u64, root: &str) -> Result<MftSnapshot> {
    let total: usize = parts.iter().map(|p| p.nodes.len()).sum();
    let mut refs = vec![0u32; count as usize];
    let mut nodes: Vec<MftNode> = Vec::with_capacity(total);
    let mut parents: Vec<u64> = Vec::with_capacity(total);
    let mut seqs: Vec<u16> = Vec::with_capacity(total);
    let mut root_idx: Option<u32> = None;
    let mut skipped = 0u64;
    let mut exts: HashMap<u64, (u64, u64)> = HashMap::new();
    for p in parts {
        let base = nodes.len() as u32;
        for n in p.nodes {
            nodes.push(MftNode {
                name: n.name,
                parent: NONE,
                dir: n.dir,
                logical: n.logical,
                allocated: n.allocated,
                files: 0,
                dirs: 0,
                modified: n.modified,
                attrs: n.attrs,
                frn: n.frn,
                child_start: 0,
                child_len: 0,
            });
        }
        parents.extend(p.parents);
        seqs.extend(p.seqs);
        for (num, local) in p.first_ref {
            if let Some(slot) = refs.get_mut(num as usize)
                && *slot == 0
            {
                *slot = base + local + 1;
            }
        }
        if let Some(r) = p.root_at {
            root_idx = Some(base + r);
        }
        skipped += p.skipped;
        for (b, l, a) in p.exts {
            let e = exts.entry(b).or_default();
            e.0 += l;
            e.1 += a;
        }
    }
    let root_idx = root_idx.ok_or_else(|| anyhow!("root record missing from MFT"))?;

    // Link by record number *and* sequence; stale references are excluded.
    let mut unlinked = 0u64;
    let mut child_count = vec![0u32; nodes.len()];
    for i in 0..nodes.len() {
        if i as u32 == root_idx {
            continue;
        }
        let pref = parents[i];
        let pnum = (pref & REF_MASK) as usize;
        let parent = match refs.get(pnum) {
            Some(r) if *r != 0 => *r - 1,
            _ => {
                unlinked += 1;
                continue;
            }
        };
        if parent as usize == i
            || !nodes[parent as usize].dir
            || seqs[parent as usize] != (pref >> 48) as u16
        {
            unlinked += 1;
            continue;
        }
        nodes[i].parent = parent;
        child_count[parent as usize] += 1;
    }
    skipped += unlinked;

    // Extension-record data lands on the base record's first counted name.
    for (base, (l, a)) in exts {
        if let Some(r) = refs.get(base as usize)
            && *r != 0
        {
            let n = &mut nodes[(*r - 1) as usize];
            n.logical += l;
            n.allocated += a;
        }
    }

    // CSR child lists.
    let mut start = 0u32;
    for (i, c) in child_count.iter().enumerate() {
        nodes[i].child_start = start;
        start += c;
    }
    let mut child_ids = vec![0u32; start as usize];
    let mut fill = vec![0u32; nodes.len()];
    for i in 0..nodes.len() {
        let p = nodes[i].parent;
        if p != NONE {
            let at = nodes[p as usize].child_start + fill[p as usize];
            child_ids[at as usize] = i as u32;
            fill[p as usize] += 1;
        }
    }
    for (i, f) in fill.iter().enumerate() {
        nodes[i].child_len = *f;
    }

    // BFS from the root: only reachable nodes count; a revisit is a cycle.
    let mut order: Vec<u32> = Vec::with_capacity(nodes.len());
    let mut seen = vec![false; nodes.len()];
    order.push(root_idx);
    seen[root_idx as usize] = true;
    let mut at = 0;
    while at < order.len() {
        let id = order[at] as usize;
        at += 1;
        let (s, l) = (nodes[id].child_start as usize, nodes[id].child_len as usize);
        for k in &child_ids[s..s + l] {
            if seen[*k as usize] {
                bail!("cyclic MFT directory graph");
            }
            seen[*k as usize] = true;
            order.push(*k);
        }
    }
    // Post-order aggregation (reverse BFS: children before parents).
    for &id in order.iter().skip(1).rev() {
        let (dir, logical, allocated, files, dirs, parent) = {
            let n = &nodes[id as usize];
            (n.dir, n.logical, n.allocated, n.files, n.dirs, n.parent)
        };
        let p = &mut nodes[parent as usize];
        p.logical += logical;
        p.allocated += allocated;
        if dir {
            p.dirs += 1 + dirs;
            p.files += files;
        } else {
            p.files += 1;
        }
    }
    // Largest-first by allocated bytes, then logical, then name.
    for &id in &order {
        let (s, l) = (
            nodes[id as usize].child_start as usize,
            nodes[id as usize].child_len as usize,
        );
        let slice = &mut child_ids[s..s + l];
        slice.sort_unstable_by(|a, b| {
            let (na, nb) = (&nodes[*a as usize], &nodes[*b as usize]);
            nb.allocated
                .cmp(&na.allocated)
                .then(nb.logical.cmp(&na.logical))
                .then_with(|| na.name.cmp(&nb.name))
        });
    }
    Ok(MftSnapshot {
        root: root.to_string(),
        nodes,
        child_ids,
        root_idx,
        records: count,
        skipped,
        unlinked,
        elapsed_ms: 0,
        cancelled: false,
        elevated: false,
        timings: MftStageTimings::default(),
    })
}

// --- Volume I/O ----------------------------------------------------------------

/// `FSCTL_GET_NTFS_VOLUME_DATA` on an open volume handle.
pub fn read_volume_data(file: &File) -> Result<VolumeData> {
    let mut out = [0u8; 96];
    let mut ret = 0u32;
    unsafe {
        DeviceIoControl(
            HANDLE(file.as_raw_handle()),
            FSCTL_GET_NTFS_VOLUME_DATA,
            None,
            0,
            Some(out.as_mut_ptr().cast()),
            out.len() as u32,
            Some(&mut ret),
            None,
        )
    }
    .map_err(|e| anyhow!("NTFS volume information unavailable: {}", e.message()))?;
    if ret < 72 {
        bail!("NTFS volume information unavailable");
    }
    VolumeData::parse(&out)
}

/// Sequential reader over the `$MFT` extents of a volume.
struct ExtentReader<'a> {
    file: &'a File,
    extents: Vec<(u64, u64)>,
    idx: usize,
    pos: u64,
}

impl Read for ExtentReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let Some(&(off, len)) = self.extents.get(self.idx) else {
            return Ok(0);
        };
        let want = (buf.len() as u64).min(len - self.pos) as usize;
        let got = self.file.seek_read(&mut buf[..want], off + self.pos)?;
        if got == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "short volume read",
            ));
        }
        self.pos += got as u64;
        if self.pos >= len {
            self.idx += 1;
            self.pos = 0;
        }
        Ok(got)
    }
}

/// Map the `$MFT` from record #0 and scan the whole volume.
pub fn scan_volume(
    file: &File,
    root: &str,
    cancel: &AtomicBool,
    progress: &dyn Fn(Value),
) -> Result<MftSnapshot> {
    scan_volume_with(file, root, SKIP_ATTRS, cancel, progress)
}

/// [`scan_volume`] keeping every in-use name (search index, decision 0061).
pub fn scan_volume_all(
    file: &File,
    root: &str,
    cancel: &AtomicBool,
    progress: &dyn Fn(Value),
) -> Result<MftSnapshot> {
    scan_volume_with(file, root, 0, cancel, progress)
}

fn scan_volume_with(
    file: &File,
    root: &str,
    skip_attrs: u32,
    cancel: &AtomicBool,
    progress: &dyn Fn(Value),
) -> Result<MftSnapshot> {
    let v = read_volume_data(file)?;
    progress(json!({
        "files": 0, "dirs": 0, "bytes": 0, "elapsedMs": 0,
        "current": format!("{root} · reading $MFT header"),
        "method": METHOD_MFT,
    }));
    let mut first = vec![0u8; v.record];
    file.seek_read(&mut first, v.mft_lcn * v.cluster)
        .map_err(|e| anyhow!("MFT header read failed: {e}"))?;
    let mft =
        decode_record(&mut first, v.sector)?.ok_or_else(|| anyhow!("$MFT record not in use"))?;
    if mft.attribute_list || mft.runs.is_empty() {
        bail!("unsupported NTFS metadata layout: extended $MFT run list");
    }
    let mut extents = Vec::with_capacity(mft.runs.len());
    let mut mapped = 0u64;
    for run in &mft.runs {
        let lcn = run.lcn.ok_or_else(|| anyhow!("sparse $MFT run"))?;
        if lcn >= v.total_clusters || run.clusters > v.total_clusters - lcn {
            bail!("$MFT run outside the volume");
        }
        let bytes = run.clusters * v.cluster;
        extents.push((lcn * v.cluster, bytes));
        mapped += bytes;
    }
    if mapped < v.valid {
        bail!("incomplete MFT mapping");
    }
    let mut reader = ExtentReader {
        file,
        extents,
        idx: 0,
        pos: 0,
    };
    scan_stream_with(
        &mut reader,
        v.record_count(),
        v.record,
        v.sector,
        root,
        v.volume_bytes(),
        skip_attrs,
        cancel,
        progress,
    )
}

// --- Orchestration -------------------------------------------------------------

/// Last whole-volume snapshot, reused for drill-down (`useCache`).
pub type MftCache = Mutex<Option<Arc<MftSnapshot>>>;

/// How `sys.disk_scan_start` should pick its method.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScanMethod {
    Auto,
    Fast,
}

/// `X:\` style drive root → drive letter.
pub fn drive_root_letter(root: &str) -> Option<char> {
    let t = root.trim_end_matches(['\\', '/']);
    let mut c = t.chars();
    let l = c.next()?;
    (l.is_ascii_alphabetic() && c.next() == Some(':') && c.next().is_none())
        .then(|| l.to_ascii_uppercase())
}

/// Levels of an `$MFT` result inlined into the JSON reply. The whole volume
/// stays in [`MftCache`], so deeper levels are served on demand
/// (`useCache`) instead of shipping tens of thousands of nodes up front
/// (ADR 0066: the old depth 4 × 40 children cost seconds of JSON + IPC).
pub const MFT_INLINE_DEPTH: usize = 2;

fn mft_reply_opts(opts: &DiskScanOptions) -> DiskScanOptions {
    let mut o = opts.clone();
    o.max_depth = o.max_depth.clamp(1, MFT_INLINE_DEPTH);
    o
}

fn cached_result(
    cache: &MftCache,
    root: &str,
    opts: &DiskScanOptions,
    started: Instant,
) -> Option<Value> {
    let snap = cache.lock().ok()?.clone()?;
    let idx = snap.find_path(root)?;
    let opts = mft_reply_opts(opts);
    Some(snap.result_json(idx, root, &opts, true, started.elapsed().as_millis() as u64))
}

/// Run a disk scan, choosing `$MFT` when possible and falling back to the
/// directory walk with an explicit reason. `donate` asks the elevated worker
/// for a volume handle; it must not prompt for elevation.
#[allow(clippy::too_many_arguments)]
pub fn run_disk_scan(
    root: &str,
    opts: &DiskScanOptions,
    method: ScanMethod,
    use_cache: bool,
    cache: &MftCache,
    donate: &dyn Fn(char) -> Result<File>,
    cancel: &AtomicBool,
    progress: &dyn Fn(Value),
) -> Result<Value> {
    let started = Instant::now();
    let self_elevated = crate::elevate::is_elevated();
    if use_cache && let Some(mut v) = cached_result(cache, root, opts, started) {
        let total = started.elapsed().as_millis() as u64;
        // A cache hit only builds the reply.
        v["timings"] = json!({ "cacheHit": true, "replyMs": total, "totalMs": total });
        return Ok(v);
    }
    let mut open_ms = 0u64;
    let fallback_reason: String = match (method, drive_root_letter(root)) {
        (ScanMethod::Fast, _) => "Fast scan requested".into(),
        (ScanMethod::Auto, None) => "Folder scan (MFT reads whole volumes)".into(),
        (ScanMethod::Auto, Some(letter)) => {
            let t_open = Instant::now();
            let opened: std::result::Result<(File, bool), String> =
                match ntfs_index::open_volume_file(letter) {
                    Ok(f) => Ok((f, self_elevated)),
                    Err(VolumeAccess::Denied) => match donate(letter) {
                        Ok(f) => Ok((f, true)),
                        Err(e) => Err(format!(
                            "Access denied to \\\\.\\{letter}: (not elevated; {e})"
                        )),
                    },
                    Err(VolumeAccess::NotNtfs(fs)) => Err(format!("Not NTFS ({fs})")),
                    Err(VolumeAccess::Failed(m)) => Err(format!("Volume unavailable: {m}")),
                    Err(VolumeAccess::Granted) => Err("Volume unavailable".into()),
                };
            open_ms = t_open.elapsed().as_millis() as u64;
            match opened {
                Ok((file, elevated)) => {
                    let vol_root = format!("{letter}:\\");
                    match scan_volume(&file, &vol_root, cancel, &|mut ev| {
                        ev["elevated"] = json!(elevated);
                        progress(ev)
                    }) {
                        Ok(mut snap) => {
                            snap.elevated = elevated;
                            let snap = Arc::new(snap);
                            if !snap.cancelled
                                && let Ok(mut c) = cache.lock()
                            {
                                *c = Some(snap.clone());
                            }
                            let t_reply = Instant::now();
                            let mut out = snap.result_json(
                                snap.root_idx,
                                &vol_root,
                                &mft_reply_opts(opts),
                                false,
                                started.elapsed().as_millis() as u64,
                            );
                            let total = started.elapsed().as_millis() as u64;
                            let mut timings = snap.timings.json();
                            timings["openVolumeMs"] = json!(open_ms);
                            timings["scanMs"] = json!(snap.elapsed_ms);
                            timings["replyMs"] = json!(t_reply.elapsed().as_millis() as u64);
                            timings["totalMs"] = json!(total);
                            out["timings"] = timings;
                            out["elapsedMs"] = json!(total);
                            return Ok(out);
                        }
                        Err(e) if cancel.load(Ordering::Relaxed) => {
                            bail!("Scan cancelled ({e})")
                        }
                        Err(e) => format!("MFT unavailable: {e}"),
                    }
                }
                Err(reason) => reason,
            }
        }
    };
    let t_walk = Instant::now();
    let mut out = sysmon::disk_scan(root, opts, cancel, &|mut ev| {
        ev["method"] = json!(METHOD_FAST);
        progress(ev)
    })?;
    let walk_total = t_walk.elapsed().as_millis() as u64;
    let build = out["timings"]["treeBuildMs"].as_u64().unwrap_or(0);
    out["timings"] = json!({
        "openVolumeMs": open_ms,
        "walkMs": walk_total.saturating_sub(build),
        "treeBuildMs": build,
        "totalMs": started.elapsed().as_millis() as u64,
    });
    out["method"] = json!(METHOD_FAST);
    out["fallbackReason"] = json!(fallback_reason);
    out["elevated"] = json!(self_elevated);
    out["fromCache"] = json!(false);
    out["elapsedMs"] = json!(started.elapsed().as_millis() as u64);
    Ok(out)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Cursor;

    pub const SECTOR: usize = 512;
    pub const REC: usize = 1024;

    fn align8(v: &mut Vec<u8>) {
        while !v.len().is_multiple_of(8) {
            v.push(0);
        }
    }

    pub fn resident(kind: u32, value: &[u8], named: bool) -> Vec<u8> {
        let name_len = if named { 1u8 } else { 0 };
        let mut a = vec![0u8; 24];
        a[0..4].copy_from_slice(&kind.to_le_bytes());
        a[9] = name_len;
        a[10..12].copy_from_slice(&24u16.to_le_bytes());
        a[16..20].copy_from_slice(&(value.len() as u32).to_le_bytes());
        let value_at = if named { 32u16 } else { 24 };
        a[20..22].copy_from_slice(&value_at.to_le_bytes());
        if named {
            a.extend_from_slice(&[b'S', 0, 0, 0, 0, 0, 0, 0]);
        }
        a.extend_from_slice(value);
        align8(&mut a);
        let len = a.len() as u32;
        a[4..8].copy_from_slice(&len.to_le_bytes());
        a
    }

    pub fn std_info(attrs: u32) -> Vec<u8> {
        let mut v = vec![0u8; 48];
        v[8..16].copy_from_slice(&133_000_000_000_000_000u64.to_le_bytes());
        v[32..36].copy_from_slice(&attrs.to_le_bytes());
        resident(0x10, &v, false)
    }

    pub fn file_name(parent_rec: u64, parent_seq: u16, name: &str, ns: u8) -> Vec<u8> {
        let units: Vec<u16> = name.encode_utf16().collect();
        let mut v = vec![0u8; 66];
        let pref = parent_rec | ((parent_seq as u64) << 48);
        v[0..8].copy_from_slice(&pref.to_le_bytes());
        v[64] = units.len() as u8;
        v[65] = ns;
        for u in units {
            v.extend_from_slice(&u.to_le_bytes());
        }
        resident(0x30, &v, false)
    }

    pub fn nonresident_data(
        start_vcn: u64,
        alloc: u64,
        real: u64,
        flags: u16,
        total: u64,
        runs: &[u8],
    ) -> Vec<u8> {
        let compressed = flags & 0x8001 != 0;
        let hdr = if compressed { 72 } else { 64 };
        let mut a = vec![0u8; hdr];
        a[0..4].copy_from_slice(&0x80u32.to_le_bytes());
        a[8] = 1;
        a[12..14].copy_from_slice(&flags.to_le_bytes());
        a[16..24].copy_from_slice(&start_vcn.to_le_bytes());
        a[32..34].copy_from_slice(&(hdr as u16).to_le_bytes());
        a[40..48].copy_from_slice(&alloc.to_le_bytes());
        a[48..56].copy_from_slice(&real.to_le_bytes());
        a[56..64].copy_from_slice(&real.to_le_bytes());
        if compressed {
            a[64..72].copy_from_slice(&total.to_le_bytes());
        }
        a.extend_from_slice(runs);
        align8(&mut a);
        let len = a.len() as u32;
        a[4..8].copy_from_slice(&len.to_le_bytes());
        a
    }

    /// Build an on-disk record (USA protected) from attributes.
    pub fn record(seq: u16, flags: u16, base: u64, attrs: &[Vec<u8>]) -> Vec<u8> {
        let mut b = vec![0u8; REC];
        b[0..4].copy_from_slice(&FILE_MAGIC.to_le_bytes());
        let usa_count = (REC / SECTOR + 1) as u16;
        b[4..6].copy_from_slice(&48u16.to_le_bytes());
        b[6..8].copy_from_slice(&usa_count.to_le_bytes());
        b[16..18].copy_from_slice(&seq.to_le_bytes());
        b[20..22].copy_from_slice(&56u16.to_le_bytes());
        b[22..24].copy_from_slice(&flags.to_le_bytes());
        b[28..32].copy_from_slice(&(REC as u32).to_le_bytes());
        b[32..40].copy_from_slice(&base.to_le_bytes());
        let mut off = 56;
        for a in attrs {
            b[off..off + a.len()].copy_from_slice(a);
            off += a.len();
        }
        b[off..off + 4].copy_from_slice(&0xffff_ffffu32.to_le_bytes());
        off += 8;
        b[24..28].copy_from_slice(&(off as u32).to_le_bytes());
        // Protect each sector tail with the update sequence marker.
        let marker = 0x0007u16.to_le_bytes();
        b[48..50].copy_from_slice(&marker);
        for i in 1..usa_count as usize {
            let at = i * SECTOR - 2;
            let saved = [b[at], b[at + 1]];
            b[48 + i * 2..50 + i * 2].copy_from_slice(&saved);
            b[at..at + 2].copy_from_slice(&marker);
        }
        b
    }

    pub fn empty_record() -> Vec<u8> {
        vec![0u8; REC]
    }

    #[test]
    fn decodes_mapping_pairs_with_signed_deltas_and_sparse_runs() {
        let runs =
            decode_runs(&[0x21, 0x10, 0x00, 0x01, 0x11, 0x08, 0xF0, 0x01, 0x04, 0x00]).unwrap();
        assert_eq!(
            runs,
            vec![
                Run {
                    lcn: Some(256),
                    clusters: 16
                },
                Run {
                    lcn: Some(240),
                    clusters: 8
                },
                Run {
                    lcn: None,
                    clusters: 4
                },
            ]
        );
        assert!(decode_runs(&[0x21, 0x10]).is_err(), "truncated pair");
        assert!(decode_runs(&[0x11, 0x01, 0x05]).is_err(), "unterminated");
        assert!(
            decode_runs(&[0x20, 0x00]).is_err(),
            "zero-length count field"
        );
        assert!(
            decode_runs(&[0x11, 0x00, 0x05, 0x00]).is_err(),
            "zero clusters"
        );
        assert!(
            decode_runs(&[0x11, 0x01, 0xF0, 0x00]).is_err(),
            "negative LCN"
        );
    }

    #[test]
    fn fixup_restores_sector_tails_and_rejects_torn_records() {
        let mut ok = record(3, 1, 0, &[std_info(0)]);
        let tail_before = [ok[SECTOR - 2], ok[SECTOR - 1]];
        assert_eq!(tail_before, 0x0007u16.to_le_bytes());
        apply_fixup(&mut ok, SECTOR).unwrap();
        assert_eq!([ok[SECTOR - 2], ok[SECTOR - 1]], [0, 0]);

        let mut torn = record(3, 1, 0, &[std_info(0)]);
        torn[2 * SECTOR - 2] = 0x55;
        assert!(
            apply_fixup(&mut torn, SECTOR)
                .unwrap_err()
                .to_string()
                .contains("torn")
        );
        assert!(decode_record(&mut torn, SECTOR).is_err());

        let mut bad = record(3, 1, 0, &[]);
        bad[6] = 9; // USA count inconsistent with record size
        assert!(apply_fixup(&mut bad, SECTOR).is_err());
    }

    #[test]
    fn decodes_names_resident_and_compressed_data() {
        let mut r = record(
            7,
            1,
            0,
            &[
                std_info(0x20),
                file_name(5, 5, "LONGFI~1.TXT", 2),
                file_name(5, 5, "Long file name.txt", 1),
                resident(0x80, b"hello", false),
                resident(0x80, b"named-stream-ignored", true),
            ],
        );
        let rec = decode_record(&mut r, SECTOR).unwrap().unwrap();
        assert_eq!(rec.sequence, 7);
        assert!(!rec.directory);
        assert_eq!(rec.attributes, 0x20);
        // The DOS 8.3 alias is not decoded when a long name exists.
        assert_eq!(rec.names.len(), 1);
        assert_eq!(rec.names[0].name, "Long file name.txt");
        assert_eq!(rec.names[0].parent & REF_MASK, 5);
        assert_eq!((rec.logical, rec.allocated), (5, 8));
        assert!(rec.data_known);

        // A DOS-only record still gets its (8.3) name.
        let mut d = record(3, 1, 0, &[file_name(5, 5, "ONLY83~1.TXT", 2)]);
        let dos = decode_record(&mut d, SECTOR).unwrap().unwrap();
        assert_eq!(dos.names.len(), 1);
        assert_eq!(dos.names[0].name, "ONLY83~1.TXT");
        assert_eq!(dos.names[0].namespace, 2);

        let mut c = record(
            2,
            1,
            0,
            &[
                file_name(5, 5, "big.cab", 1),
                nonresident_data(0, 65536, 100_000, 0x0001, 16384, &[0x11, 0x10, 0x20, 0x00]),
            ],
        );
        let rec = decode_record(&mut c, SECTOR).unwrap().unwrap();
        assert_eq!(rec.logical, 100_000);
        assert_eq!(
            rec.allocated, 16384,
            "compressed allocation from the extended header"
        );
        assert_eq!(
            rec.runs,
            vec![Run {
                lcn: Some(32),
                clusters: 16
            }]
        );

        // The bulk scan skips run decoding but keeps sizes identical.
        let mut c2 = record(
            2,
            1,
            0,
            &[
                file_name(5, 5, "big.cab", 1),
                nonresident_data(0, 65536, 100_000, 0x0001, 16384, &[0x11, 0x10, 0x20, 0x00]),
            ],
        );
        let lean = decode_record_with(&mut c2, SECTOR, false).unwrap().unwrap();
        assert!(lean.runs.is_empty());
        assert_eq!((lean.logical, lean.allocated), (100_000, 16384));

        let mut unused = record(2, 0, 0, &[file_name(5, 5, "gone", 1)]);
        assert!(decode_record(&mut unused, SECTOR).unwrap().is_none());
    }

    #[test]
    fn volume_data_bounds_are_enforced() {
        let mut b = [0u8; 96];
        b[16..24].copy_from_slice(&1_000_000u64.to_le_bytes());
        b[40..44].copy_from_slice(&512u32.to_le_bytes());
        b[44..48].copy_from_slice(&4096u32.to_le_bytes());
        b[48..52].copy_from_slice(&1024u32.to_le_bytes());
        b[56..64].copy_from_slice(&(1024u64 * 5000).to_le_bytes());
        b[64..72].copy_from_slice(&786_432u64.to_le_bytes());
        let v = VolumeData::parse(&b).unwrap();
        assert_eq!(v.record_count(), 5000);
        assert_eq!(v.volume_bytes(), 4_096_000_000);
        let mut bad = b;
        bad[40..44].copy_from_slice(&128u32.to_le_bytes());
        assert!(VolumeData::parse(&bad).is_err(), "sector too small");
        let mut bad = b;
        bad[64..72].copy_from_slice(&2_000_000u64.to_le_bytes());
        assert!(VolumeData::parse(&bad).is_err(), "MFT outside volume");
        let mut bad = b;
        bad[56..64].copy_from_slice(&(1024u64 * 4).to_le_bytes());
        assert!(VolumeData::parse(&bad).is_err(), "too few records");
    }

    /// A small synthetic volume covering every linking rule.
    pub fn synthetic_mft() -> Vec<u8> {
        let mut recs: Vec<Vec<u8>> = (0..16).map(|_| empty_record()).collect();
        // #0 $MFT (system, skipped), #5 root.
        recs[0] = record(1, 1, 0, &[file_name(5, 5, "$MFT", 1)]);
        recs[5] = record(5, 3, 0, &[std_info(0x6), file_name(5, 5, ".", 3)]);
        // #16 dir Users (seq 2)
        recs.push(record(
            2,
            3,
            0,
            &[std_info(0x10), file_name(5, 5, "Users", 1)],
        ));
        // #17 file in Users: 5000 logical, 8192 allocated
        recs.push(record(
            1,
            1,
            0,
            &[
                file_name(16, 2, "a.bin", 1),
                nonresident_data(0, 8192, 5000, 0, 0, &[0x11, 0x02, 0x40, 0x00]),
            ],
        ));
        // #18 resident file in Users, DOS + long name
        recs.push(record(
            1,
            1,
            0,
            &[
                file_name(16, 2, "B~1.TXT", 2),
                file_name(16, 2, "b.txt", 1),
                resident(0x80, &[1u8; 10], false),
            ],
        ));
        // #19 hard link: root\link.dat and Users\link.dat (4096 allocated once)
        recs.push(record(
            1,
            1,
            0,
            &[
                file_name(5, 5, "link.dat", 1),
                file_name(16, 2, "link.dat", 1),
                nonresident_data(0, 4096, 4000, 0, 0, &[0x11, 0x01, 0x50, 0x00]),
            ],
        ));
        // #20 stale parent sequence → unlinked
        recs.push(record(
            1,
            1,
            0,
            &[
                file_name(16, 9, "stale.txt", 1),
                resident(0x80, &[0u8; 3], false),
            ],
        ));
        // #21 extension record carrying #22's data
        recs.push(record(
            1,
            1,
            22 | (1u64 << 48),
            &[nonresident_data(
                0,
                12288,
                12000,
                0,
                0,
                &[0x11, 0x03, 0x60, 0x00],
            )],
        ));
        // #22 base record with attribute list, no own data
        recs.push(record(
            1,
            1,
            0,
            &[
                resident(0x20, &[0u8; 32], false),
                file_name(5, 5, "fragmented.vhd", 1),
            ],
        ));
        // #23 reparse-point directory (junction) → skipped
        recs.push(record(
            1,
            3,
            0,
            &[std_info(0x410), file_name(5, 5, "Junction", 1)],
        ));
        // #24 not in use
        recs.push(record(1, 0, 0, &[file_name(5, 5, "deleted.txt", 1)]));
        // #25 corrupt (torn)
        let mut torn = record(1, 1, 0, &[file_name(5, 5, "torn.txt", 1)]);
        torn[SECTOR - 2] = 0x99;
        recs.push(torn);
        recs.concat()
    }

    #[test]
    fn scan_stream_links_aggregates_and_sorts_a_synthetic_volume() {
        let raw = synthetic_mft();
        let count = (raw.len() / REC) as u64;
        let cancel = AtomicBool::new(false);
        let events = Mutex::new(Vec::new());
        let snap = scan_stream(
            &mut Cursor::new(raw),
            count,
            REC,
            SECTOR,
            "X:\\",
            1 << 30,
            &cancel,
            &|ev| events.lock().unwrap().push(ev),
        )
        .unwrap();
        let root = snap.root_node();
        assert_eq!(&*root.name, "X:\\");
        // Files: a.bin, b.txt, link.dat ×2, fragmented.vhd (stale/junction excluded)
        assert_eq!(root.files, 5);
        assert_eq!(root.dirs, 1);
        assert_eq!(root.logical, 5000 + 10 + 4000 * 2 + 12000);
        assert_eq!(
            root.allocated,
            8192 + 16 + 4096 + 12288,
            "hard link allocated once"
        );
        assert_eq!(snap.unlinked, 1, "stale sequence reference");
        assert!(
            snap.skipped >= 3,
            "unlinked + reparse + torn: {}",
            snap.skipped
        );
        // Children sorted largest-first by allocated bytes.
        let names: Vec<&str> = snap
            .children(snap.root_idx)
            .iter()
            .map(|c| &*snap.nodes[*c as usize].name)
            .collect();
        assert_eq!(names, vec!["fragmented.vhd", "Users", "link.dat"]);
        let users = snap.find_path("x:\\users").unwrap();
        assert_eq!(snap.nodes[users as usize].files, 3);
        assert_eq!(snap.nodes[users as usize].allocated, 8192 + 16);
        assert!(
            snap.find_path("X:\\Users\\a.bin").is_none(),
            "files are not drill targets"
        );
        assert!(snap.find_path("Y:\\Users").is_none());
        let ev = events.lock().unwrap();
        assert!(ev.iter().all(|e| e["method"] == METHOD_MFT));
        assert!(ev.last().unwrap()["files"].as_u64().unwrap() >= 5);
    }

    #[test]
    fn tree_json_folds_small_children_and_reports_both_metrics() {
        let raw = synthetic_mft();
        let count = (raw.len() / REC) as u64;
        let snap = scan_stream(
            &mut Cursor::new(raw),
            count,
            REC,
            SECTOR,
            "X:\\",
            0,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let opts = DiskScanOptions {
            max_depth: 1,
            max_children: 2,
        };
        let out = snap.result_json(snap.root_idx, "X:\\", &opts, false, 3);
        assert_eq!(out["method"], METHOD_MFT);
        assert_eq!(out["fallbackReason"], Value::Null);
        assert_eq!(out["allocatedBytes"], 8192 + 16 + 4096 + 12288);
        let kids = out["tree"]["children"].as_array().unwrap();
        assert_eq!(kids.len(), 3);
        assert_eq!(kids[0]["name"], "fragmented.vhd");
        assert_eq!(kids[0]["sizeBytes"], 12000);
        assert_eq!(kids[1]["name"], "Users");
        assert_eq!(kids[1]["path"], "X:\\Users");
        assert_eq!(kids[1]["children"], Value::Null, "beyond maxDepth");
        assert_eq!(kids[1]["hasChildren"], true);
        assert_eq!(kids[2]["aggregate"], true);
        assert_eq!(kids[2]["name"], "(1 smaller items)");
        assert_eq!(kids[2]["allocatedBytes"], 4096);
        let users = snap.find_path("X:\\Users").unwrap();
        let sub = snap.result_json(users, "X:\\Users\\", &opts, true, 0);
        assert_eq!(sub["root"], "X:\\Users");
        assert_eq!(sub["fromCache"], true);
        assert_eq!(sub["tree"]["children"][0]["name"], "a.bin");
    }

    #[test]
    fn cancelled_or_rootless_streams_are_handled() {
        let raw = synthetic_mft();
        let count = (raw.len() / REC) as u64;
        let cancel = AtomicBool::new(true);
        let res = scan_stream(
            &mut Cursor::new(raw.clone()),
            count,
            REC,
            SECTOR,
            "X:\\",
            0,
            &cancel,
            &|_| {},
        );
        assert!(res.is_err(), "nothing read → no root");
        let no_root: Vec<u8> = raw[..5 * REC].to_vec();
        let res = scan_stream(
            &mut Cursor::new(no_root),
            5,
            REC,
            SECTOR,
            "X:\\",
            0,
            &AtomicBool::new(false),
            &|_| {},
        );
        assert!(res.unwrap_err().to_string().contains("root record missing"));
        let short = scan_stream(
            &mut Cursor::new(raw[..3 * REC].to_vec()),
            count,
            REC,
            SECTOR,
            "X:\\",
            0,
            &AtomicBool::new(false),
            &|_| {},
        );
        assert!(short.unwrap_err().to_string().contains("MFT read failed"));
    }

    #[test]
    fn orchestrator_falls_back_with_a_reason_for_folders_and_fast_requests() {
        let dir = std::env::temp_dir().join(format!("owl-mft-fallback-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("sub").join("x.bin"), vec![0u8; 5000]).unwrap();
        let cache: MftCache = Mutex::new(None);
        let root = dir.to_string_lossy().to_string();
        let out = run_disk_scan(
            &root,
            &DiskScanOptions::default(),
            ScanMethod::Auto,
            false,
            &cache,
            &|_| bail!("worker not running"),
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        assert_eq!(out["method"], METHOD_FAST);
        assert!(
            out["fallbackReason"]
                .as_str()
                .unwrap()
                .starts_with("Folder scan")
        );
        assert_eq!(out["logicalBytes"], 5000);
        assert!(out["allocatedBytes"].as_u64().unwrap() >= 5000);
        assert_eq!(out["allocatedEstimated"], true);
        assert_eq!(out["totalFiles"], 1);
        assert_eq!(out["totalDirs"], 1);
        assert!(out["elevated"].is_boolean());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drive_root_detection() {
        assert_eq!(drive_root_letter("c:\\"), Some('C'));
        assert_eq!(drive_root_letter("D:"), Some('D'));
        assert_eq!(drive_root_letter("C:\\Windows"), None);
        assert_eq!(drive_root_letter("\\\\server\\share"), None);
    }

    /// Decoder throughput on a synthetic 400k-record MFT (run with
    /// `--ignored --nocapture`).
    #[test]
    fn scans_report_stage_timers() {
        // $MFT stream: decode workers and chunk sizes are recorded.
        let mut recs: Vec<Vec<u8>> = (0..16).map(|_| empty_record()).collect();
        recs[5] = record(5, 3, 0, &[file_name(5, 5, ".", 3)]);
        recs.push(record(1, 3, 0, &[std_info(0x10), file_name(5, 5, "d", 1)]));
        let raw = recs.concat();
        let snap = scan_stream(
            &mut Cursor::new(raw),
            17,
            REC,
            SECTOR,
            "X:\\",
            0,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        assert!(snap.timings.workers >= 1);
        assert_eq!(snap.timings.mft_bytes, 17 * REC as u64);
        let j = snap.timings.json();
        for key in [
            "mftReadIoMs",
            "mftReadWaitMs",
            "mftDecodeCpuMs",
            "mftReadDecodeMs",
            "treeBuildMs",
        ] {
            assert!(j[key].is_u64(), "{key}");
        }
        // Folder walk through run_disk_scan: walk + tree build + total.
        let dir = std::env::temp_dir().join(format!("owl-timers-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("sub").join("a.bin"), [0u8; 10]).unwrap();
        let out = run_disk_scan(
            &dir.to_string_lossy(),
            &DiskScanOptions::default(),
            ScanMethod::Auto,
            false,
            &MftCache::default(),
            &|_| Err(anyhow!("no worker")),
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let t = &out["timings"];
        assert!(
            t["walkMs"].is_u64() && t["treeBuildMs"].is_u64() && t["totalMs"].is_u64(),
            "{t}"
        );
        // The completion check no longer waits out a 250 ms sleep.
        assert!(t["totalMs"].as_u64().unwrap() < 200, "{t}");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    #[ignore]
    fn bench_synthetic_decode_throughput() {
        let mut recs: Vec<Vec<u8>> = (0..16).map(|_| empty_record()).collect();
        recs[5] = record(5, 3, 0, &[file_name(5, 5, ".", 3)]);
        let dirs = 2000u64;
        for d in 0..dirs {
            recs.push(record(
                1,
                3,
                0,
                &[std_info(0x10), file_name(5, 5, &format!("dir{d}"), 1)],
            ));
        }
        let total = 400_000u64;
        while (recs.len() as u64) < total {
            let parent = 16 + (recs.len() as u64 % dirs);
            let n = recs.len();
            recs.push(record(
                1,
                1,
                0,
                &[
                    std_info(0x20),
                    file_name(parent, 1, &format!("file-{n}.dat"), 1),
                    nonresident_data(0, 8192, 7000, 0, 0, &[0x11, 0x02, 0x40, 0x00]),
                ],
            ));
        }
        let raw = recs.concat();
        let t = Instant::now();
        let snap = scan_stream(
            &mut Cursor::new(raw),
            total,
            REC,
            SECTOR,
            "X:\\",
            0,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let ms = t.elapsed().as_millis();
        println!(
            "synthetic MFT: {total} records ({} MiB) → {} files / {} dirs in {ms} ms",
            (total as usize * REC) >> 20,
            snap.root_node().files,
            snap.root_node().dirs
        );
        assert_eq!(snap.root_node().dirs, dirs);
        for depth in [2usize, 4] {
            let opts = DiskScanOptions {
                max_depth: depth,
                ..DiskScanOptions::default()
            };
            let t = Instant::now();
            let v = snap.result_json(snap.root_idx, "X:\\", &opts, false, 0);
            let built = t.elapsed().as_millis();
            let bytes = serde_json::to_string(&v).unwrap().len();
            println!(
                "reply depth {depth}: built in {built} ms, {} KiB, {} total ms",
                bytes >> 10,
                t.elapsed().as_millis()
            );
        }
    }

    /// End-to-end Disk Scanner benchmark through `run_disk_scan` (what
    /// `sys.disk_scan_start` runs), printing every stage timer (ADR 0069):
    /// `$env:OWL_SCAN_BENCH_ROOTS='D:\repo;C:\'; cargo +1.98.0 test --release --locked --offline -p owl-bridge bench_disk_scan_roots -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bench_disk_scan_roots() {
        let roots = std::env::var("OWL_SCAN_BENCH_ROOTS")
            .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/../../..").to_string());
        let cache = MftCache::default();
        for root in roots.split(';').filter(|r| !r.is_empty()) {
            let events = std::sync::atomic::AtomicU64::new(0);
            let out = run_disk_scan(
                root,
                &DiskScanOptions::default(),
                ScanMethod::Auto,
                false,
                &cache,
                &|_| Err(anyhow!("no elevated worker in the benchmark")),
                &AtomicBool::new(false),
                &|_| {
                    events.fetch_add(1, Ordering::Relaxed);
                },
            )
            .unwrap();
            let t = Instant::now();
            let bytes = serde_json::to_vec(&out).unwrap().len();
            println!(
                "[bench-scan] {root} method={} files={} dirs={} denied={} progressEvents={} serialize={} ms replyBytes={bytes} fallback={:?}
             timings={}",
                out["method"],
                out["totalFiles"],
                out["totalDirs"],
                out["deniedDirs"],
                events.load(Ordering::Relaxed),
                t.elapsed().as_millis(),
                out["fallbackReason"],
                out["timings"]
            );
        }
    }

    /// Real-volume benchmark; needs an elevated shell:
    /// `$env:OWL_MFT_BENCH_ROOT='C:\'; cargo +1.98.0 test --locked --offline -p owl-bridge bench_real_volume -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bench_real_volume() {
        let root = std::env::var("OWL_MFT_BENCH_ROOT").unwrap_or_else(|_| "C:\\".into());
        let letter = drive_root_letter(&root).expect("drive root");
        let file = match ntfs_index::open_volume_file(letter) {
            Ok(f) => f,
            Err(e) => {
                println!("volume open failed (needs elevation): {e:?}");
                return;
            }
        };
        let t = Instant::now();
        let snap = scan_volume(
            &file,
            &format!("{letter}:\\"),
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let r = snap.root_node();
        println!(
            "{letter}: MFT {} records → {} files / {} dirs, {} logical / {} allocated, skipped {} in {} ms",
            snap.records,
            r.files,
            r.dirs,
            format_bytes(r.logical),
            format_bytes(r.allocated),
            snap.skipped,
            t.elapsed().as_millis()
        );
    }
}
