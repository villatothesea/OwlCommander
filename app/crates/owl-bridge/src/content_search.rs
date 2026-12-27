//! Content search engine (decision 0061, "Content search" addendum).
//!
//! Read-only. Candidates come either from the instant name index (every
//! requested root covered) or from a parallel directory walk. For each
//! candidate the engine:
//!
//! 1. rejects known binary extensions by name only — no `open`, no `stat` —
//!    unless the user explicitly filtered by that extension;
//! 2. opens the file once and reads at most [`READ_CAP`] bytes into a
//!    per-thread reusable buffer (size / date filters use the open handle);
//! 3. sniffs the first 4 KiB for NUL bytes (binary) and decodes UTF-16
//!    byte-order-marked files;
//! 4. runs one `regex::bytes` search over the raw bytes — case-insensitive
//!    Unicode folding (so CJK and accented text match), escaped literal for
//!    plain queries — and only on a hit computes the 1-based line number and
//!    formats `L{n}: {trimmed line}`.

use crate::fs_provider::{
    classify_extension, format_bytes, local_path_string, normalize_local_path,
};
use crate::protocol::SearchHitDto;
use crate::tools::{SKIP_DIRS, SearchOptions, format_unix_short};
use anyhow::Result;
use ignore::{WalkBuilder, WalkState};
use regex::bytes::{Regex, RegexBuilder};
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Bytes read per file (a prefix of larger files is searched).
pub const READ_CAP: usize = 4 << 20;
/// Leading bytes checked for NUL to classify a file as binary.
const SNIFF_BYTES: usize = 4096;
/// First read; binary files stop here instead of reading [`READ_CAP`].
const HEAD_BYTES: usize = 64 << 10;
/// `FILE_FLAG_SEQUENTIAL_SCAN`: read-ahead hint for the cache manager.
const FILE_FLAG_SEQUENTIAL_SCAN: u32 = 0x0800_0000;
/// Longest `L{n}: …` excerpt, in bytes of the source line.
const LINE_CAP: usize = 300;
/// Candidate paths handed to a worker per atomic claim.
const CLAIM: usize = 64;

/// Extensions never opened for content search unless explicitly requested.
pub const BINARY_EXTS: &[&str] = &[
    "7z", "a", "aac", "accdb", "apk", "appx", "avi", "avif", "bin", "blend", "bmp", "bz2", "cab",
    "cat", "class", "cpl", "cr2", "crx", "dat", "db", "deb", "dll", "dmg", "dmp", "doc", "docx",
    "drv", "efi", "eot", "etl", "evtx", "exe", "exp", "fbx", "flac", "flv", "gif", "glb", "gz",
    "heic", "icns", "ico", "idb", "ilk", "img", "ipa", "ipch", "iso", "jar", "jpeg", "jpg", "lib",
    "lnk", "m4a", "m4v", "mdb", "mkv", "mov", "mp3", "mp4", "msi", "msix", "mui", "nef", "node",
    "nupkg", "o", "obj", "ocx", "odp", "ods", "odt", "ogg", "opus", "otf", "pak", "pch", "pdb",
    "pdf", "png", "ppt", "pptx", "psd", "pyc", "pyo", "rar", "rlib", "rmeta", "rpm", "snupkg",
    "so", "sqlite", "sqlite3", "swf", "sys", "tgz", "tif", "tiff", "ttc", "ttf", "vhd", "vhdx",
    "vmdk", "war", "wasm", "wav", "webm", "webp", "winmd", "wma", "wmv", "woff", "woff2", "xls",
    "xlsx", "xpi", "xz", "zip", "zst",
];

/// Lower-cased extension of a file name (`""` when none).
fn ext_of(name: &str) -> String {
    match name.rfind('.') {
        Some(i) if i + 1 < name.len() => name[i + 1..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

pub fn is_binary_ext(ext: &str) -> bool {
    BINARY_EXTS.binary_search(&ext).is_ok()
}

/// Name and metadata filters shared by the walk and the index candidates.
#[derive(Clone, Debug, Default)]
pub struct ContentFilter {
    /// Explicit extension filter (lower-case, no dot); overrides the binary skip.
    pub exts: Vec<String>,
    pub min_size: Option<u64>,
    pub max_size: Option<u64>,
    /// Unix seconds; files modified before this are rejected.
    pub modified_after: Option<i64>,
}

impl ContentFilter {
    pub fn from_options(opts: &SearchOptions) -> Self {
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
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        Self {
            exts,
            min_size: opts.min_size_bytes,
            max_size: opts.max_size_bytes,
            modified_after: opts
                .modified_within_days
                .map(|d| now - d.saturating_mul(86_400) as i64),
        }
    }

    /// Name-only gate: explicit extensions, else "not a known binary type".
    pub fn accept_name(&self, name: &str) -> bool {
        let ext = ext_of(name);
        if self.exts.is_empty() {
            !is_binary_ext(&ext)
        } else {
            self.exts.contains(&ext)
        }
    }

    pub fn has_meta_filter(&self) -> bool {
        self.min_size.is_some() || self.max_size.is_some() || self.modified_after.is_some()
    }

    pub fn accept_meta(&self, size: u64, mtime: i64) -> bool {
        !(self.min_size.is_some_and(|m| size < m)
            || self.max_size.is_some_and(|m| size > m)
            || self.modified_after.is_some_and(|c| mtime < c))
    }
}

/// Compiled content query. `None` matches every accepted file unopened.
pub struct ContentMatcher {
    rx: Option<Regex>,
}

impl ContentMatcher {
    pub fn new(opts: &SearchOptions) -> Result<Self> {
        let q = opts.query.trim();
        if q.is_empty() || q == "*" {
            return Ok(Self { rx: None });
        }
        let pattern = if opts.use_regex {
            q.to_string()
        } else {
            regex::escape(q)
        };
        let rx = RegexBuilder::new(&pattern)
            .case_insensitive(!opts.case_sensitive)
            .multi_line(true)
            .crlf(true)
            .unicode(true)
            .build()?;
        Ok(Self { rx: Some(rx) })
    }

    pub fn matches_all(&self) -> bool {
        self.rx.is_none()
    }
}

/// Outcome of scanning one file's bytes.
#[derive(Debug, PartialEq, Eq)]
pub enum Scan {
    NoMatch,
    Binary,
    /// `L{n}: {line}` (or `None` for match-all).
    Match(Option<String>),
}

/// Per-worker reusable buffers.
#[derive(Default)]
pub struct Buffers {
    raw: Vec<u8>,
    utf8: Vec<u8>,
}

fn decode_utf16(bytes: &[u8], big_endian: bool, out: &mut Vec<u8>) {
    out.clear();
    let units = bytes.as_chunks::<2>().0.iter().map(|c| {
        if big_endian {
            u16::from_be_bytes(*c)
        } else {
            u16::from_le_bytes(*c)
        }
    });
    let mut tmp = [0u8; 4];
    for ch in char::decode_utf16(units) {
        let ch = ch.unwrap_or(char::REPLACEMENT_CHARACTER);
        out.extend_from_slice(ch.encode_utf8(&mut tmp).as_bytes());
    }
}

/// `L{n}: …` for the match at byte `at` of `hay`.
fn line_excerpt(hay: &[u8], at: usize) -> String {
    let line_no = hay[..at].iter().filter(|b| **b == b'\n').count() + 1;
    let start = hay[..at]
        .iter()
        .rposition(|b| *b == b'\n')
        .map_or(0, |p| p + 1);
    let end = hay[at..]
        .iter()
        .position(|b| *b == b'\n')
        .map_or(hay.len(), |p| at + p);
    let line = String::from_utf8_lossy(&hay[start..end]);
    let line = line.trim_end_matches('\r');
    let text = if line.len() <= LINE_CAP {
        line.trim().to_string()
    } else {
        let rel = (at - start).min(line.len());
        let from = line.floor_char_boundary(rel.saturating_sub(80));
        let to = line.floor_char_boundary((from + LINE_CAP).min(line.len()));
        let mut s = String::with_capacity(LINE_CAP + 8);
        if from > 0 {
            s.push('…');
        }
        s.push_str(line[from..to].trim());
        if to < line.len() {
            s.push('…');
        }
        s
    };
    format!("L{line_no}: {text}")
}

/// Search `bytes` (a file prefix): binary sniff, BOM handling, one regex pass.
pub fn scan_bytes(bytes: &[u8], m: &ContentMatcher, utf8: &mut Vec<u8>) -> Scan {
    let Some(rx) = &m.rx else {
        return Scan::Match(None);
    };
    let hay: &[u8] = if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        decode_utf16(rest, false, utf8);
        utf8
    } else if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        decode_utf16(rest, true, utf8);
        utf8
    } else {
        if bytes[..bytes.len().min(SNIFF_BYTES)].contains(&0) {
            return Scan::Binary;
        }
        bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes)
    };
    match rx.find(hay) {
        Some(hit) => Scan::Match(Some(line_excerpt(hay, hit.start()))),
        None => Scan::NoMatch,
    }
}

/// Read up to [`READ_CAP`] bytes of `reader` into `bufs` and scan them.
pub fn scan_reader<R: Read>(reader: R, m: &ContentMatcher, bufs: &mut Buffers) -> io::Result<Scan> {
    if m.matches_all() {
        return Ok(Scan::Match(None));
    }
    let mut reader = reader.take(READ_CAP as u64);
    // Head first: a NUL in the first 4 KiB ends the file after one read.
    bufs.raw.resize(HEAD_BYTES, 0);
    let mut n = 0;
    while n < HEAD_BYTES {
        match reader.read(&mut bufs.raw[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    bufs.raw.truncate(n);
    let utf16 = bufs.raw.starts_with(&[0xFF, 0xFE]) || bufs.raw.starts_with(&[0xFE, 0xFF]);
    if !utf16 && bufs.raw[..n.min(SNIFF_BYTES)].contains(&0) {
        return Ok(Scan::Binary);
    }
    if n == HEAD_BYTES {
        reader.read_to_end(&mut bufs.raw)?;
    }
    Ok(scan_bytes(&bufs.raw, m, &mut bufs.utf8))
}

fn open_for_scan(path: &Path) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt as _;
    fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_SEQUENTIAL_SCAN)
        .open(path)
}

fn mtime_secs(m: &fs::Metadata) -> i64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Shared state of one content search.
struct Run<'a> {
    matcher: ContentMatcher,
    filter: ContentFilter,
    max_hits: usize,
    hits: Mutex<Vec<SearchHitDto>>,
    count: AtomicUsize,
    truncated: AtomicBool,
    cancel: &'a AtomicBool,
    progress: Option<std::sync::Arc<crate::search_progress::SearchProgress>>,
}

impl<'a> Run<'a> {
    fn new(opts: &SearchOptions, cancel: &'a AtomicBool) -> Result<Self> {
        Ok(Self {
            matcher: ContentMatcher::new(opts)?,
            filter: ContentFilter::from_options(opts),
            max_hits: opts.max_hits.clamp(1, 2000),
            hits: Mutex::new(Vec::new()),
            count: AtomicUsize::new(0),
            truncated: AtomicBool::new(false),
            cancel,
            progress: opts.progress.clone(),
        })
    }

    /// True once cancelled or the hit budget is spent.
    fn done(&self) -> bool {
        if self.count.load(Ordering::Relaxed) >= self.max_hits {
            self.truncated.store(true, Ordering::Relaxed);
            return true;
        }
        self.cancel.load(Ordering::Relaxed)
    }

    /// Process one candidate file whose name already passed `accept_name`.
    fn visit(&self, path: &Path, name: &str, bufs: &mut Buffers) {
        if let Some(pg) = self.progress.as_deref() {
            pg.file(path);
        }
        let (meta, line) = if self.matcher.matches_all() {
            let Ok(m) = fs::metadata(path) else { return };
            (m, None)
        } else {
            let Ok(file) = open_for_scan(path) else {
                return;
            };
            let mut meta = None;
            if self.filter.has_meta_filter() {
                let Ok(m) = file.metadata() else { return };
                if !self.filter.accept_meta(m.len(), mtime_secs(&m)) {
                    return;
                }
                meta = Some(m);
            }
            let line = match scan_reader(&file, &self.matcher, bufs) {
                Ok(Scan::Match(line)) => line,
                _ => return,
            };
            let meta = match meta {
                Some(m) => m,
                None => match file.metadata() {
                    Ok(m) => m,
                    Err(_) => return,
                },
            };
            (meta, line)
        };
        if meta.is_dir()
            || (self.matcher.matches_all()
                && !self.filter.accept_meta(meta.len(), mtime_secs(&meta)))
        {
            return;
        }
        if self.count.fetch_add(1, Ordering::Relaxed) >= self.max_hits {
            self.truncated.store(true, Ordering::Relaxed);
            return;
        }
        if let Some(pg) = self.progress.as_deref() {
            pg.hit();
        }
        let size = meta.len();
        let mtime = mtime_secs(&meta);
        let (_, type_label, _, _) = classify_extension(name, false);
        let hit = SearchHitDto {
            name: name.to_string(),
            path: local_path_string(path),
            dir_path: path.parent().map(local_path_string).unwrap_or_default(),
            is_dir: false,
            size_bytes: size,
            size_label: format_bytes(size).into(),
            type_label: type_label.into(),
            modified: (mtime > 0).then(|| format_unix_short(mtime as u64).into()),
            line,
            group: None,
        };
        if let Ok(mut g) = self.hits.lock() {
            g.push(hit);
        }
    }

    fn finish(self) -> (Vec<SearchHitDto>, bool) {
        let mut out = self.hits.into_inner().unwrap_or_else(|p| p.into_inner());
        let mut truncated = self.truncated.load(Ordering::Relaxed);
        if out.len() > self.max_hits {
            out.truncate(self.max_hits);
            truncated = true;
        }
        (out, truncated)
    }
}

fn worker_count() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 12))
        .unwrap_or(4)
}

fn empty_request(opts: &SearchOptions) -> bool {
    opts.query.trim().is_empty()
        && opts.extensions.is_empty()
        && opts.min_size_bytes.is_none()
        && opts.max_size_bytes.is_none()
        && opts.modified_within_days.is_none()
}

/// Content search over a parallel directory walk (unindexed roots).
///
/// Keeps the walker's `SKIP_DIRS` / `Windows` exclusions; never calls
/// `metadata()` on a walk entry.
pub fn search_walk(opts: &SearchOptions, cancel: &AtomicBool) -> Result<(Vec<SearchHitDto>, bool)> {
    if empty_request(opts) {
        return Ok((Vec::new(), false));
    }
    let run = Run::new(opts, cancel)?;
    for root_raw in &opts.roots {
        if run.done() {
            break;
        }
        let root = normalize_local_path(root_raw);
        if !root.is_dir() {
            continue;
        }
        let root_lower = root.to_string_lossy().to_lowercase();
        let root_in_windows = root_lower.contains("\\windows") || root_lower.ends_with(":windows");
        let mut builder = WalkBuilder::new(&root);
        builder
            .hidden(false)
            .ignore(false)
            .parents(false)
            .git_ignore(false)
            .git_global(false)
            .git_exclude(false)
            .follow_links(false)
            .max_depth(Some(32))
            .threads(worker_count())
            .filter_entry(move |e| {
                if e.path_is_symlink() {
                    return false;
                }
                if e.depth() == 0 || !e.file_type().is_some_and(|t| t.is_dir()) {
                    return true;
                }
                let Some(name) = e.file_name().to_str() else {
                    return true;
                };
                let low = name.to_ascii_lowercase();
                !(SKIP_DIRS.contains(&low.as_str()) || (!root_in_windows && low == "windows"))
            });
        let run = &run;
        builder.build_parallel().run(|| {
            let mut bufs = Buffers::default();
            Box::new(move |entry| {
                if run.done() {
                    return WalkState::Quit;
                }
                let Ok(entry) = entry else {
                    return WalkState::Continue;
                };
                if !entry.file_type().is_some_and(|t| t.is_file()) {
                    if let Some(pg) = run.progress.as_deref()
                        && entry.depth() > 0
                    {
                        pg.dir(entry.path());
                    }
                    return WalkState::Continue;
                }
                let name = entry.file_name().to_string_lossy();
                if run.filter.accept_name(&name) {
                    run.visit(entry.path(), &name, &mut bufs);
                }
                WalkState::Continue
            })
        });
    }
    Ok(run.finish())
}

/// A random-access list of candidate files (e.g. from the name index).
pub trait CandidateSource: Sync {
    fn len(&self) -> usize;
    fn is_empty(&self) -> bool {
        self.len() == 0
    }
    /// Append the absolute paths of candidates `start..end` to `out`.
    fn fill(&self, start: usize, end: usize, out: &mut Vec<PathBuf>);
}

impl CandidateSource for Vec<PathBuf> {
    fn len(&self) -> usize {
        self.as_slice().len()
    }
    fn fill(&self, start: usize, end: usize, out: &mut Vec<PathBuf>) {
        out.extend_from_slice(&self[start..end.min(self.as_slice().len())]);
    }
}

/// Content search over pre-filtered candidates on a parallel worker pool.
///
/// Candidates must already satisfy [`ContentFilter::accept_name`]; they are
/// claimed in small batches so early exit (hit budget, cancel) is prompt.
pub fn search_candidates(
    opts: &SearchOptions,
    source: &dyn CandidateSource,
    cancel: &AtomicBool,
) -> Result<(Vec<SearchHitDto>, bool)> {
    if empty_request(opts) {
        return Ok((Vec::new(), false));
    }
    let run = Run::new(opts, cancel)?;
    let total = source.len();
    if let Some(pg) = run.progress.as_deref() {
        pg.set_total(total as u64);
    }
    let next = AtomicUsize::new(0);
    let workers = worker_count().min(total.div_ceil(CLAIM)).max(1);
    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                let mut bufs = Buffers::default();
                let mut batch = Vec::with_capacity(CLAIM);
                loop {
                    if run.done() {
                        break;
                    }
                    let start = next.fetch_add(CLAIM, Ordering::Relaxed);
                    if start >= total {
                        break;
                    }
                    batch.clear();
                    source.fill(start, (start + CLAIM).min(total), &mut batch);
                    for path in &batch {
                        if run.done() {
                            break;
                        }
                        let name = path
                            .file_name()
                            .map(|n| n.to_string_lossy())
                            .unwrap_or_default();
                        run.visit(path, &name, &mut bufs);
                    }
                }
            });
        }
    });
    Ok(run.finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "owl-content-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn opts(root: &Path, query: &str) -> SearchOptions {
        SearchOptions {
            roots: vec![root.to_string_lossy().into_owned()],
            query: query.into(),
            search_content: true,
            max_hits: 200,
            ..Default::default()
        }
    }

    fn names(hits: &[SearchHitDto]) -> Vec<String> {
        let mut v: Vec<String> = hits.iter().map(|h| h.name.clone()).collect();
        v.sort();
        v
    }

    fn fixture() -> PathBuf {
        let d = temp_dir("fx");
        fs::write(d.join("a.txt"), "first line\nsecond Needle here\nthird\n").unwrap();
        fs::write(d.join("b.md"), "# 标题\r\n内容：搜索引擎很快\r\n").unwrap();
        fs::write(d.join("c.rs"), "fn main() {\n    let x = 42;\n}\n").unwrap();
        // Binary by extension, contains the needle: must never be opened.
        fs::write(d.join("blob.dll"), b"needle needle").unwrap();
        // Binary by content (NUL in the first 4 KiB) with a text extension.
        let mut bin = b"needle\0\0\0".to_vec();
        bin.extend_from_slice(&[0u8; 64]);
        fs::write(d.join("nul.txt"), bin).unwrap();
        // UTF-16LE with BOM.
        let mut u16 = vec![0xFF, 0xFE];
        for u in "line one\nUTF16 needle\n".encode_utf16() {
            u16.extend_from_slice(&u.to_le_bytes());
        }
        fs::write(d.join("wide.log"), u16).unwrap();
        // Skipped directory.
        fs::create_dir_all(d.join("node_modules")).unwrap();
        fs::write(d.join("node_modules").join("dep.js"), "needle").unwrap();
        d
    }

    #[test]
    fn binary_files_are_skipped_without_false_hits() {
        let d = fixture();
        let cancel = AtomicBool::new(false);
        let (hits, _) = search_walk(&opts(&d, "needle"), &cancel).unwrap();
        assert_eq!(names(&hits), vec!["a.txt", "wide.log"]);
        // An explicit extension filter re-enables a binary-listed type.
        let mut o = opts(&d, "needle");
        o.extensions = vec!["dll".into()];
        let (hits, _) = search_walk(&o, &cancel).unwrap();
        assert_eq!(names(&hits), vec!["blob.dll"]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn ascii_and_cjk_matches_report_line_numbers() {
        let d = fixture();
        let cancel = AtomicBool::new(false);
        let (hits, _) = search_walk(&opts(&d, "needle"), &cancel).unwrap();
        let a = hits.iter().find(|h| h.name == "a.txt").unwrap();
        assert_eq!(a.line.as_deref(), Some("L2: second Needle here"));
        assert!(a.size_bytes > 0 && a.modified.is_some());
        let w = hits.iter().find(|h| h.name == "wide.log").unwrap();
        assert_eq!(w.line.as_deref(), Some("L2: UTF16 needle"));

        let (hits, _) = search_walk(&opts(&d, "搜索引擎"), &cancel).unwrap();
        assert_eq!(names(&hits), vec!["b.md"]);
        assert_eq!(hits[0].line.as_deref(), Some("L2: 内容：搜索引擎很快"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn case_regex_size_and_extension_filters() {
        let d = fixture();
        let cancel = AtomicBool::new(false);
        let mut o = opts(&d, "NEEDLE");
        o.case_sensitive = true;
        assert!(search_walk(&o, &cancel).unwrap().0.is_empty());
        o.query = "Needle".into();
        assert_eq!(names(&search_walk(&o, &cancel).unwrap().0), vec!["a.txt"]);

        let mut o = opts(&d, r"let\s+x\s*=\s*\d+;$");
        o.use_regex = true;
        let (hits, _) = search_walk(&o, &cancel).unwrap();
        assert_eq!(names(&hits), vec!["c.rs"]);
        assert_eq!(hits[0].line.as_deref(), Some("L2: let x = 42;"));
        // `$` honours CRLF line endings.
        let mut o = opts(&d, "标题$");
        o.use_regex = true;
        assert_eq!(names(&search_walk(&o, &cancel).unwrap().0), vec!["b.md"]);

        let mut o = opts(&d, "needle");
        o.min_size_bytes = Some(40);
        assert_eq!(
            names(&search_walk(&o, &cancel).unwrap().0),
            vec!["wide.log"]
        );
        o.min_size_bytes = None;
        o.max_size_bytes = Some(40);
        assert_eq!(names(&search_walk(&o, &cancel).unwrap().0), vec!["a.txt"]);

        let mut o = opts(&d, "needle");
        o.extensions = vec![".txt".into()];
        assert_eq!(names(&search_walk(&o, &cancel).unwrap().0), vec!["a.txt"]);
        // Wildcard with an extension filter lists files without opening them.
        o.query = "*".into();
        assert_eq!(
            names(&search_walk(&o, &cancel).unwrap().0),
            vec!["a.txt", "nul.txt"]
        );
        let mut bad = opts(&d, "(");
        bad.use_regex = true;
        assert!(search_walk(&bad, &cancel).is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn candidate_pool_matches_walk_and_honours_budget_and_cancel() {
        let d = fixture();
        let cancel = AtomicBool::new(false);
        let filter = ContentFilter::default();
        let cands: Vec<PathBuf> = fs::read_dir(&d)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file())
            .filter(|p| filter.accept_name(&p.file_name().unwrap().to_string_lossy()))
            .collect();
        assert!(!cands.iter().any(|p| p.ends_with("blob.dll")));
        let (hits, trunc) = search_candidates(&opts(&d, "needle"), &cands, &cancel).unwrap();
        assert_eq!(names(&hits), vec!["a.txt", "wide.log"]);
        assert!(!trunc);
        let mut o = opts(&d, "e");
        o.max_hits = 1;
        let (hits, trunc) = search_candidates(&o, &cands, &cancel).unwrap();
        assert_eq!(hits.len(), 1);
        assert!(trunc);
        let stop = AtomicBool::new(true);
        assert!(
            search_candidates(&opts(&d, "needle"), &cands, &stop)
                .unwrap()
                .0
                .is_empty()
        );
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn long_lines_are_clipped_around_the_match() {
        let mut s = "x".repeat(1000);
        s.push_str("NEEDLE");
        s.push_str(&"y".repeat(1000));
        let m = ContentMatcher::new(&SearchOptions {
            query: "needle".into(),
            ..Default::default()
        })
        .unwrap();
        let Scan::Match(Some(line)) = scan_bytes(s.as_bytes(), &m, &mut Vec::new()) else {
            panic!("expected a match");
        };
        assert!(line.starts_with("L1: …") && line.contains("NEEDLE") && line.ends_with('…'));
        assert!(line.len() < LINE_CAP + 32);
    }

    #[test]
    fn binary_ext_table_is_sorted_for_binary_search() {
        assert!(BINARY_EXTS.windows(2).all(|w| w[0] < w[1]));
    }

    /// Before/after timing on this checkout (`--ignored --nocapture`).
    #[test]
    #[ignore]
    fn bench_content_search_checkout() {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../..").to_string();
        for q in ["FSCTL_GET_NTFS_VOLUME_DATA", "zz_no_such_token_qq"] {
            let o = SearchOptions {
                roots: vec![root.clone()],
                query: q.into(),
                search_content: true,
                max_hits: 200,
                ..Default::default()
            };
            let t = std::time::Instant::now();
            let (hits, trunc) = search_walk(&o, &AtomicBool::new(false)).unwrap();
            println!(
                "[bench-content walk] {q:<28} -> {} hits (truncated {trunc}) in {} ms",
                hits.len(),
                t.elapsed().as_millis()
            );
        }
    }
}
