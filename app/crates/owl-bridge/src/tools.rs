//! Real backends for OwlCommander tool dialogs:
//! Checksums (SHA-256 / SHA-1 / MD5 / CRC32), Sync Directories,
//! Compare Contents (line diff), Split & Combine, Global Search, Duplicate
//! Finder, and Shell Command (`:`) with `$0..$9`/`$@` expansion.

use crate::fs_provider::{
    classify_extension, format_bytes, local_path_string, normalize_local_path,
};
use crate::proc_supervisor::{DEFAULT_MAX_OUTPUT_BYTES, SupervisedCommand};
use crate::protocol::{ChecksumRowDto, DependencyStatusDto, DiffLineDto, SearchHitDto, SyncRowDto};
use anyhow::{Context as _, Result, bail};
use ignore::{WalkBuilder, WalkState};
use md5::{Digest as _, Md5};
use regex::RegexBuilder;
use sha1::Sha1;
use sha2::Sha256;
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

pub(crate) const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    ".svn",
    ".hg",
    "target",
    "$recycle.bin",
    "system volume information",
    "winsxs",
    "$winreagent",
    "recovery",
];

// --- 1. Checksums ---

pub fn hash_file(path: &Path, algo: &str, cancel: &AtomicBool) -> Result<String> {
    let mut file = File::open(path).with_context(|| format!("Cannot open {}", path.display()))?;
    let mut buf = [0u8; 64 * 1024];
    match algo.to_ascii_uppercase().as_str() {
        "SHA-256" | "SHA256" => {
            let mut h = Sha256::new();
            loop {
                if cancel.load(Ordering::Relaxed) {
                    bail!("Cancelled");
                }
                let n = file.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            Ok(hex_lower(&h.finalize()))
        }
        "SHA-1" | "SHA1" => {
            let mut h = Sha1::new();
            loop {
                if cancel.load(Ordering::Relaxed) {
                    bail!("Cancelled");
                }
                let n = file.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            Ok(hex_lower(&h.finalize()))
        }
        "MD5" => {
            let mut h = Md5::new();
            loop {
                if cancel.load(Ordering::Relaxed) {
                    bail!("Cancelled");
                }
                let n = file.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            Ok(hex_lower(&h.finalize()))
        }
        "CRC32" => {
            let mut h = crc32fast::Hasher::new();
            loop {
                if cancel.load(Ordering::Relaxed) {
                    bail!("Cancelled");
                }
                let n = file.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            Ok(format!("{:08x}", h.finalize()))
        }
        other => bail!("Unsupported hash algorithm: {other}"),
    }
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn compute_checksums(
    paths: &[String],
    algo: &str,
    write_manifest_dir: Option<&str>,
    cancel: &AtomicBool,
) -> Result<(Vec<ChecksumRowDto>, Option<String>)> {
    let mut rows = Vec::new();
    for raw in paths {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let p = normalize_local_path(raw);
        if !p.is_file() {
            continue;
        }
        let name = p
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        match hash_file(&p, algo, cancel) {
            Ok(hash) => rows.push(ChecksumRowDto {
                name,
                path: local_path_string(&p),
                hash,
                status: "ok".into(),
                expected: None,
            }),
            Err(e) => rows.push(ChecksumRowDto {
                name,
                path: local_path_string(&p),
                hash: e.to_string(),
                status: "error".into(),
                expected: None,
            }),
        }
    }

    let mut manifest_written = None;
    if let Some(dir) = write_manifest_dir {
        let ext = match algo.to_ascii_uppercase().as_str() {
            "MD5" => "md5",
            "SHA-1" | "SHA1" => "sha1",
            "CRC32" => "sfv",
            _ => "sha256",
        };
        let manifest_path = normalize_local_path(dir).join(format!("checksums.{ext}"));
        let mut text = String::new();
        for r in &rows {
            if r.status == "ok" {
                text.push_str(&format!("{}  {}\n", r.hash, r.name));
            }
        }
        fs::write(&manifest_path, text)?;
        manifest_written = Some(local_path_string(&manifest_path));
    }
    Ok((rows, manifest_written))
}

pub fn verify_checksum_manifest(
    manifest_raw: &str,
    algo_override: Option<&str>,
    cancel: &AtomicBool,
) -> Result<Vec<ChecksumRowDto>> {
    let manifest_path = normalize_local_path(manifest_raw);
    let base_dir = manifest_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let content = fs::read_to_string(&manifest_path)
        .with_context(|| format!("Cannot read manifest {}", manifest_path.display()))?;

    let mut rows = Vec::new();
    for line in content.lines() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with(';') {
            continue;
        }
        let parts: Vec<&str> = trimmed.splitn(2, char::is_whitespace).collect();
        if parts.len() < 2 {
            continue;
        }
        let expected = parts[0].trim().to_ascii_lowercase();
        let file_rel = parts[1].trim().trim_start_matches('*');
        let algo = algo_override.unwrap_or(match expected.len() {
            8 => "CRC32",
            32 => "MD5",
            40 => "SHA-1",
            _ => "SHA-256",
        });
        let target = base_dir.join(file_rel);
        if !target.exists() {
            rows.push(ChecksumRowDto {
                name: file_rel.to_string(),
                path: local_path_string(&target),
                hash: "—".into(),
                status: "missing".into(),
                expected: Some(expected),
            });
            continue;
        }
        match hash_file(&target, algo, cancel) {
            Ok(actual) => {
                let ok = actual.eq_ignore_ascii_case(&expected);
                rows.push(ChecksumRowDto {
                    name: file_rel.to_string(),
                    path: local_path_string(&target),
                    hash: actual,
                    status: if ok { "ok".into() } else { "mismatch".into() },
                    expected: Some(expected),
                });
            }
            Err(e) => rows.push(ChecksumRowDto {
                name: file_rel.to_string(),
                path: local_path_string(&target),
                hash: e.to_string(),
                status: "error".into(),
                expected: Some(expected),
            }),
        }
    }
    Ok(rows)
}

// --- 3. Synchronize Directories ---

pub fn compare_directories(left_raw: &str, right_raw: &str) -> Result<Vec<SyncRowDto>> {
    let left_root = normalize_local_path(left_raw);
    let right_root = normalize_local_path(right_raw);

    let mut left_map: BTreeMap<String, (PathBuf, u64, i64)> = BTreeMap::new();
    let mut right_map: BTreeMap<String, (PathBuf, u64, i64)> = BTreeMap::new();

    for entry in WalkDir::new(&left_root).max_depth(6).into_iter().flatten() {
        if entry.file_type().is_file()
            && let Ok(rel) = entry.path().strip_prefix(&left_root)
        {
            let rel_s = rel.to_string_lossy().replace('\\', "/");
            let m = entry.metadata().ok();
            let sz = m.as_ref().map(|x| x.len()).unwrap_or(0);
            let mt = m
                .and_then(|x| x.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            left_map.insert(rel_s, (entry.path().to_path_buf(), sz, mt));
        }
    }

    for entry in WalkDir::new(&right_root).max_depth(6).into_iter().flatten() {
        if entry.file_type().is_file()
            && let Ok(rel) = entry.path().strip_prefix(&right_root)
        {
            let rel_s = rel.to_string_lossy().replace('\\', "/");
            let m = entry.metadata().ok();
            let sz = m.as_ref().map(|x| x.len()).unwrap_or(0);
            let mt = m
                .and_then(|x| x.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            right_map.insert(rel_s, (entry.path().to_path_buf(), sz, mt));
        }
    }

    let mut all_keys: Vec<String> = left_map.keys().chain(right_map.keys()).cloned().collect();
    all_keys.sort();
    all_keys.dedup();

    let mut rows = Vec::new();
    for rel in all_keys.into_iter().take(500) {
        let l = left_map.get(&rel);
        let r = right_map.get(&rel);
        let (left_size, left_bytes, left_path) = match l {
            Some((p, sz, _)) => (format_bytes(*sz), *sz, local_path_string(p)),
            None => (
                "missing".into(),
                0,
                local_path_string(&left_root.join(&rel)),
            ),
        };
        let (right_size, right_bytes, right_path) = match r {
            Some((p, sz, _)) => (format_bytes(*sz), *sz, local_path_string(p)),
            None => (
                "missing".into(),
                0,
                local_path_string(&right_root.join(&rel)),
            ),
        };
        let action = match (l, r) {
            (Some(_), None) => "copy_right",
            (None, Some(_)) => "copy_left",
            (Some((_, ls, lm)), Some((_, rs, rm))) => {
                if ls == rs && (lm - rm).abs() <= 2 {
                    "equal"
                } else if lm > rm {
                    "copy_right"
                } else if rm > lm {
                    "copy_left"
                } else {
                    "conflict"
                }
            }
            (None, None) => "equal",
        };
        rows.push(SyncRowDto {
            rel_path: rel,
            left_size,
            right_size,
            left_bytes,
            right_bytes,
            action: action.into(),
            left_path,
            right_path,
        });
    }
    Ok(rows)
}

// --- 4. Compare File Contents (Line Diff) ---

pub fn diff_files(left_raw: &str, right_raw: &str) -> Result<Vec<DiffLineDto>> {
    let left_text = fs::read_to_string(normalize_local_path(left_raw))
        .with_context(|| format!("Cannot read left file: {left_raw}"))?;
    let right_text = fs::read_to_string(normalize_local_path(right_raw))
        .with_context(|| format!("Cannot read right file: {right_raw}"))?;

    let a: Vec<&str> = left_text.lines().take(1200).collect();
    let b: Vec<&str> = right_text.lines().take(1200).collect();

    // LCS DP for clean line diff (bounded to 1200 lines so memory stays small).
    let n = a.len();
    let m = b.len();
    let mut dp = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if a[i] == b[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }

    let mut out = Vec::new();
    let (mut i, mut j, mut ln) = (0usize, 0usize, 1usize);
    while i < n || j < m {
        if i < n && j < m && a[i] == b[j] {
            out.push(DiffLineDto {
                ln,
                kind: "eq".into(),
                left: a[i].to_string(),
                right: b[j].to_string(),
            });
            i += 1;
            j += 1;
            ln += 1;
        } else if j < m && (i == n || dp[i][j + 1] >= dp[i + 1][j]) {
            out.push(DiffLineDto {
                ln,
                kind: "add".into(),
                left: String::new(),
                right: b[j].to_string(),
            });
            j += 1;
            ln += 1;
        } else {
            out.push(DiffLineDto {
                ln,
                kind: "del".into(),
                left: a[i].to_string(),
                right: String::new(),
            });
            i += 1;
            ln += 1;
        }
    }
    Ok(out)
}

// --- 5. Split & Combine File ---

pub fn split_file(source_raw: &str, part_size_bytes: u64) -> Result<Vec<String>> {
    let src = normalize_local_path(source_raw);
    let mut input = File::open(&src).with_context(|| format!("Cannot open {}", src.display()))?;
    let total_size = input.metadata()?.len();
    let chunk_cap = part_size_bytes.max(64 * 1024);
    let file_name = src
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    let parent = src.parent().unwrap_or_else(|| Path::new("."));

    let mut total_crc = crc32fast::Hasher::new();
    let mut created = Vec::new();
    let mut idx = 1usize;
    let mut buf = vec![0u8; 64 * 1024];

    loop {
        let part_path = parent.join(format!("{file_name}.{idx:03}"));
        let mut part_written = 0u64;
        let mut out_file: Option<File> = None;

        while part_written < chunk_cap {
            let want = (chunk_cap - part_written).min(buf.len() as u64) as usize;
            let n = input.read(&mut buf[..want])?;
            if n == 0 {
                break;
            }
            let f = match out_file.as_mut() {
                Some(f) => f,
                None => {
                    let f = File::create(&part_path)?;
                    out_file = Some(f);
                    out_file.as_mut().unwrap()
                }
            };
            f.write_all(&buf[..n])?;
            total_crc.update(&buf[..n]);
            part_written += n as u64;
        }

        if part_written == 0 {
            break;
        }
        created.push(local_path_string(&part_path));
        idx += 1;
    }

    let crc_path = parent.join(format!("{file_name}.crc"));
    let crc_content = format!(
        "filename={file_name}\nsize={total_size}\ncrc32={:08X}\n",
        total_crc.finalize()
    );
    fs::write(&crc_path, crc_content)?;
    created.push(local_path_string(&crc_path));
    Ok(created)
}

pub fn combine_files(first_part_raw: &str) -> Result<(String, usize, bool)> {
    let first = normalize_local_path(first_part_raw);
    let first_name = first
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .context("Missing file name")?;
    let parent = first.parent().unwrap_or_else(|| Path::new("."));

    let base_name = first_name
        .strip_suffix(".001")
        .or_else(|| first_name.strip_suffix(".crc"))
        .unwrap_or(&first_name);

    let out_path = parent.join(format!("{base_name}.combined"));
    let target_path = if parent.join(base_name).exists() {
        out_path
    } else {
        parent.join(base_name)
    };

    let mut out = File::create(&target_path)?;
    let mut crc = crc32fast::Hasher::new();
    let mut parts_combined = 0usize;
    let mut buf = vec![0u8; 64 * 1024];

    for idx in 1..=999 {
        let part_path = parent.join(format!("{base_name}.{idx:03}"));
        if !part_path.exists() {
            break;
        }
        let mut f = File::open(&part_path)?;
        loop {
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            crc.update(&buf[..n]);
        }
        parts_combined += 1;
    }

    if parts_combined == 0 {
        let _ = fs::remove_file(&target_path);
        bail!("No .001/.002 split parts found for {base_name}");
    }

    let actual_crc = format!("{:08X}", crc.finalize());
    let crc_path = parent.join(format!("{base_name}.crc"));
    let crc_ok = if let Ok(txt) = fs::read_to_string(&crc_path) {
        txt.lines()
            .find_map(|l| l.strip_prefix("crc32="))
            .is_none_or(|exp| exp.trim().eq_ignore_ascii_case(&actual_crc))
    } else {
        true
    };

    Ok((local_path_string(&target_path), parts_combined, crc_ok))
}

// --- 6. Global Search ---

#[derive(Clone, Debug, Default)]
pub struct SearchOptions {
    pub roots: Vec<String>,
    pub query: String,
    pub search_content: bool,
    pub use_regex: bool,
    pub case_sensitive: bool,
    pub extensions: Vec<String>,
    pub min_size_bytes: Option<u64>,
    pub max_size_bytes: Option<u64>,
    pub modified_within_days: Option<u64>,
    pub max_hits: usize,
    /// Live `search.progress` reporter (ADR 0066); `None` = silent.
    pub progress: Option<Arc<crate::search_progress::SearchProgress>>,
}

fn format_modified_short(meta: &fs::Metadata) -> Option<String> {
    let mtime = meta.modified().ok()?;
    let secs = mtime.duration_since(UNIX_EPOCH).ok()?.as_secs();
    Some(format_unix_short(secs))
}

/// Short "Today hh:mm" / "Yesterday hh:mm" / ISO date label for unix seconds.
pub(crate) fn format_unix_short(secs: u64) -> String {
    let days_since_epoch = secs / 86_400;
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
        .unwrap_or(secs);
    let age_days = now_secs.saturating_sub(secs) / 86_400;
    let rem = secs % 86_400;
    let hh = rem / 3_600;
    let mm = (rem % 3_600) / 60;
    if age_days == 0 {
        format!("Today {hh:02}:{mm:02}")
    } else if age_days == 1 {
        format!("Yesterday {hh:02}:{mm:02}")
    } else {
        // Simple ISO date from days since 1970-01-01 (Howard Hinnant algorithm)
        let z = days_since_epoch as i64 + 719_468;
        let era = z.div_euclid(146_097);
        let doe = (z - era * 146_097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
        let y = yoe as i64 + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = if m <= 2 { y + 1 } else { y };
        format!("{year:04}-{m:02}-{d:02}")
    }
}

fn matches_name_query(
    name: &str,
    wildcard_any: bool,
    rx: Option<&regex::Regex>,
    case_sensitive: bool,
    q_cmp: &str,
    q_tokens: &[String],
) -> bool {
    if wildcard_any {
        return true;
    }
    if let Some(r) = rx {
        return r.is_match(name);
    }
    let hay: Cow<'_, str> = if case_sensitive {
        Cow::Borrowed(name)
    } else {
        Cow::Owned(name.to_lowercase())
    };
    if q_tokens.len() <= 1 {
        hay.contains(q_cmp)
    } else {
        q_tokens.iter().all(|tok| hay.contains(tok.as_str()))
    }
}

pub fn search_files_advanced(
    opts: &SearchOptions,
    cancel: &AtomicBool,
) -> Result<(Vec<SearchHitDto>, bool)> {
    if opts.search_content {
        // Byte-level engine: binary skip, reusable buffers, one regex pass.
        return crate::content_search::search_walk(opts, cancel);
    }
    let q = opts.query.trim();
    let has_filter_criteria = !opts.extensions.is_empty()
        || opts.min_size_bytes.is_some()
        || opts.max_size_bytes.is_some()
        || opts.modified_within_days.is_some();
    if q.is_empty() && !has_filter_criteria {
        return Ok((Vec::new(), false));
    }

    let wildcard_any = q.is_empty() || q == "*";
    let rx = if !wildcard_any && opts.use_regex {
        Some(Arc::new(
            RegexBuilder::new(q)
                .case_insensitive(!opts.case_sensitive)
                .build()?,
        ))
    } else {
        None
    };
    let q_cmp: Arc<String> = Arc::new(if opts.case_sensitive {
        q.to_string()
    } else {
        q.to_lowercase()
    });
    let q_tokens: Arc<Vec<String>> = Arc::new(q_cmp.split_whitespace().map(String::from).collect());

    let clean_exts: Arc<Vec<String>> = Arc::new(
        opts.extensions
            .iter()
            .map(|s| {
                s.trim()
                    .trim_start_matches("*.")
                    .trim_start_matches('.')
                    .to_lowercase()
            })
            .filter(|s| !s.is_empty() && s != "*")
            .collect(),
    );

    let cutoff_time = opts
        .modified_within_days
        .and_then(|d| SystemTime::now().checked_sub(Duration::from_secs(d.saturating_mul(86_400))));

    let max_hits = opts.max_hits.clamp(1, 2000);
    let hits = Arc::new(Mutex::new(Vec::<SearchHitDto>::new()));
    let hit_count = Arc::new(AtomicUsize::new(0));
    let truncated = Arc::new(AtomicBool::new(false));
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 8))
        .unwrap_or(4);

    for root_raw in &opts.roots {
        if cancel.load(Ordering::Relaxed) || hit_count.load(Ordering::Relaxed) >= max_hits {
            break;
        }
        let root = normalize_local_path(root_raw);
        if !root.exists() {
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
            .threads(threads)
            .filter_entry(move |e| {
                if e.path_is_symlink() {
                    return false;
                }
                if !e.file_type().is_some_and(|t| t.is_dir()) {
                    return true;
                }
                if e.depth() == 0 {
                    return true;
                }
                let Some(name) = e.file_name().to_str() else {
                    return true;
                };
                let low = name.to_ascii_lowercase();
                if SKIP_DIRS.contains(&low.as_str()) {
                    return false;
                }
                if !root_in_windows && low == "windows" {
                    return false;
                }
                true
            });

        let root_arc = Arc::new(root);
        let case_sensitive = opts.case_sensitive;
        let min_size_bytes = opts.min_size_bytes;
        let max_size_bytes = opts.max_size_bytes;

        builder.build_parallel().run(|| {
            let root_ref = Arc::clone(&root_arc);
            let rx_ref = rx.clone();
            let q_cmp_ref = Arc::clone(&q_cmp);
            let q_tokens_ref = Arc::clone(&q_tokens);
            let exts_ref = Arc::clone(&clean_exts);
            let hits_ref = Arc::clone(&hits);
            let count_ref = Arc::clone(&hit_count);
            let trunc_ref = Arc::clone(&truncated);
            let progress = opts.progress.clone();

            Box::new(move |entry_res| {
                if cancel.load(Ordering::Relaxed) {
                    return WalkState::Quit;
                }
                if count_ref.load(Ordering::Relaxed) >= max_hits {
                    trunc_ref.store(true, Ordering::Relaxed);
                    return WalkState::Quit;
                }
                let Ok(entry) = entry_res else {
                    return WalkState::Continue;
                };
                if entry.path_is_symlink() {
                    return WalkState::Continue;
                }
                let path = entry.path();
                if path == root_ref.as_path() {
                    return WalkState::Continue;
                }
                let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
                if let Some(pg) = progress.as_deref() {
                    if is_dir {
                        pg.dir(path);
                    } else {
                        pg.file(path);
                    }
                }

                // 1. Cheap in-memory filters BEFORE touching entry.metadata()
                if (min_size_bytes.is_some() || max_size_bytes.is_some()) && is_dir {
                    return WalkState::Continue;
                }
                if !exts_ref.is_empty() {
                    if is_dir {
                        return WalkState::Continue;
                    }
                    let ext = path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(str::to_lowercase)
                        .unwrap_or_default();
                    if !exts_ref.iter().any(|allowed| allowed == &ext) {
                        return WalkState::Continue;
                    }
                }

                let name = entry.file_name().to_string_lossy().into_owned();
                if !matches_name_query(
                    &name,
                    wildcard_any,
                    rx_ref.as_deref(),
                    case_sensitive,
                    &q_cmp_ref,
                    &q_tokens_ref,
                ) {
                    return WalkState::Continue;
                }

                // 2. Only call metadata() AFTER filename/extension matched
                let meta_opt = entry.metadata().ok();
                let size_bytes = if is_dir {
                    0
                } else {
                    meta_opt.as_ref().map(|m| m.len()).unwrap_or(0)
                };

                if let Some(min_b) = min_size_bytes
                    && size_bytes < min_b
                {
                    return WalkState::Continue;
                }
                if let Some(max_b) = max_size_bytes
                    && size_bytes > max_b
                {
                    return WalkState::Continue;
                }
                if let Some(cutoff) = cutoff_time {
                    let Ok(mt) = meta_opt
                        .as_ref()
                        .ok_or(())
                        .and_then(|m| m.modified().map_err(|_| ()))
                    else {
                        return WalkState::Continue;
                    };
                    if mt < cutoff {
                        return WalkState::Continue;
                    }
                }
                let modified = meta_opt.as_ref().and_then(format_modified_short);

                let prev = count_ref.fetch_add(1, Ordering::Relaxed);
                if prev >= max_hits {
                    trunc_ref.store(true, Ordering::Relaxed);
                    return WalkState::Quit;
                }
                let (_, type_label, _, _) = classify_extension(&name, is_dir);
                let dir_path = path.parent().map(local_path_string).unwrap_or_default();
                if let Some(pg) = progress.as_deref() {
                    pg.hit();
                }
                if let Ok(mut guard) = hits_ref.lock() {
                    guard.push(SearchHitDto {
                        name,
                        path: local_path_string(path),
                        dir_path,
                        is_dir,
                        size_bytes,
                        size_label: if is_dir {
                            "—".into()
                        } else {
                            format_bytes(size_bytes).into()
                        },
                        type_label: type_label.into(),
                        modified: modified.map(Into::into),
                        line: None,
                        group: None,
                    });
                }

                WalkState::Continue
            })
        });
    }

    let mut out = hits
        .lock()
        .map(|mut g| std::mem::take(&mut *g))
        .unwrap_or_default();
    if out.len() > max_hits {
        out.truncate(max_hits);
        truncated.store(true, Ordering::Relaxed);
    }
    Ok((out, truncated.load(Ordering::Relaxed)))
}

#[allow(dead_code)]
pub fn search_files(
    root_raw: &str,
    query: &str,
    search_content: bool,
    use_regex: bool,
    max_hits: usize,
    cancel: &AtomicBool,
) -> Result<(Vec<SearchHitDto>, bool)> {
    search_files_advanced(
        &SearchOptions {
            roots: vec![root_raw.to_string()],
            query: query.to_string(),
            search_content,
            use_regex,
            max_hits,
            ..Default::default()
        },
        cancel,
    )
}

// --- 7. Duplicate Finder (matching yazi_dupes.rs) ---

pub fn find_duplicates(
    root_raw: &str,
    by_name: bool,
    by_size: bool,
    by_content: bool,
    cancel: &AtomicBool,
    progress: Option<&crate::search_progress::SearchProgress>,
) -> Result<Vec<SearchHitDto>> {
    if !by_name && !by_size && !by_content {
        bail!("Select at least one duplicate criterion (name, size, or content)");
    }
    let root = normalize_local_path(root_raw);
    let walker = WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(true)
        .max_depth(Some(8))
        .filter_entry(|e| {
            !e.file_type().is_some_and(|t| t.is_dir())
                || !e
                    .file_name()
                    .to_str()
                    .is_some_and(|n| SKIP_DIRS.contains(&n.to_ascii_lowercase().as_str()))
        })
        .build();

    struct Cand {
        path: PathBuf,
        name: String,
        size: u64,
    }

    let mut buckets: HashMap<String, Vec<Cand>> = HashMap::new();
    for entry in walker.flatten() {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            if let Some(pg) = progress
                && entry.depth() > 0
            {
                pg.dir(entry.path());
            }
            continue;
        }
        if let Some(pg) = progress {
            pg.file(entry.path());
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        if size == 0 {
            continue;
        }
        let path = entry.path().to_path_buf();
        let name = entry.file_name().to_string_lossy().into_owned();
        let name_l = name.to_ascii_lowercase();
        let key = match (by_name, by_size) {
            (true, true) => format!("{name_l}#{size:016x}"),
            (true, false) => name_l,
            (false, true) => format!("{size:016x}"),
            (false, false) => String::new(),
        };
        buckets
            .entry(key)
            .or_default()
            .push(Cand { path, name, size });
    }

    let mut groups: Vec<Vec<Cand>> = buckets.into_values().filter(|g| g.len() > 1).collect();

    if by_content {
        if let Some(pg) = progress {
            pg.set_phase("hash");
            pg.set_total(groups.iter().map(|g| g.len() as u64).sum());
        }
        let mut refined = Vec::new();
        for g in groups {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let mut by_hash: HashMap<String, Vec<Cand>> = HashMap::new();
            for c in g {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                if let Some(pg) = progress {
                    pg.file(&c.path);
                }
                let h = if c.size > 256 * 1024 * 1024 {
                    format!("oversize:{}", c.size)
                } else {
                    hash_file(&c.path, "MD5", cancel)
                        .unwrap_or_else(|_| format!("err:{}", c.path.display()))
                };
                by_hash.entry(h).or_default().push(c);
            }
            refined.extend(by_hash.into_values().filter(|v| v.len() > 1));
        }
        groups = refined;
    }

    groups.sort_by(|a, b| {
        let pa = a.first().map(|c| c.size).unwrap_or(0);
        let pb = b.first().map(|c| c.size).unwrap_or(0);
        pb.cmp(&pa)
    });

    let mut hits = Vec::new();
    for (idx, group) in groups.into_iter().take(200).enumerate() {
        let gid = (idx + 1) as u32;
        for c in group {
            let (_, type_label, _, _) = classify_extension(&c.name, false);
            let dir_path = c.path.parent().map(local_path_string).unwrap_or_default();
            hits.push(SearchHitDto {
                name: c.name,
                path: local_path_string(&c.path),
                dir_path,
                is_dir: false,
                size_bytes: c.size,
                size_label: format_bytes(c.size).into(),
                type_label: type_label.into(),
                modified: fs::metadata(&c.path)
                    .ok()
                    .as_ref()
                    .and_then(format_modified_short)
                    .map(Into::into),
                line: Some(format!("Group #{gid} · {} bytes", c.size)),
                group: Some(gid),
            });
        }
    }
    Ok(hits)
}

// --- 8. Shell Command (`:`) with `$0..$9` / `$@` expansion & streaming ---

pub fn expand_shell_template(cmd: &str, selected_paths: &[String]) -> String {
    let mut expanded = cmd.to_string();
    let all_quoted: String = selected_paths
        .iter()
        .map(|p| format!("\"{p}\""))
        .collect::<Vec<_>>()
        .join(" ");
    expanded = expanded.replace("$@", &all_quoted);
    for i in (0..=9).rev() {
        let tok = format!("${i}");
        if expanded.contains(&tok) {
            let val = selected_paths
                .get(i)
                .map(|p| format!("\"{p}\""))
                .unwrap_or_default();
            expanded = expanded.replace(&tok, &val);
        }
    }
    expanded
}

pub type ShellEventCallback = Arc<dyn Fn(&str, serde_json::Value) + Send + Sync>;

pub struct ShellCommandOutcome {
    pub exit_code: i32,
    pub lines: Vec<String>,
    pub truncated: bool,
    pub timed_out: bool,
    pub cancelled: bool,
}

pub fn run_shell_command(
    command: &str,
    cwd_raw: &str,
    selected_paths: &[String],
    run_id: String,
    emit: ShellEventCallback,
) -> Result<(i32, Vec<String>)> {
    let out = run_shell_command_supervised(
        command,
        cwd_raw,
        selected_paths,
        run_id,
        Duration::from_secs(120),
        Arc::new(AtomicBool::new(false)),
        emit,
    )?;
    Ok((out.exit_code, out.lines))
}

pub fn run_shell_command_supervised(
    command: &str,
    cwd_raw: &str,
    selected_paths: &[String],
    run_id: String,
    timeout: Duration,
    cancel: Arc<AtomicBool>,
    emit: ShellEventCallback,
) -> Result<ShellCommandOutcome> {
    let cwd = normalize_local_path(cwd_raw);
    let expanded = expand_shell_template(command, selected_paths);

    let lines = Arc::new(Mutex::new(Vec::<String>::new()));
    let lines_out = Arc::clone(&lines);
    let emit_out = Arc::clone(&emit);
    let id_out = run_id.clone();

    let lines_err = Arc::clone(&lines);
    let emit_err = Arc::clone(&emit);
    let id_err = run_id.clone();

    let mut cmd = SupervisedCommand::new("cmd.exe");
    cmd.args(["/C", &expanded])
        .current_dir(&cwd)
        .timeout(timeout)
        .max_output_bytes(DEFAULT_MAX_OUTPUT_BYTES)
        .cancel_flag(cancel);

    let outcome = cmd
        .run_streaming(
            move |line| {
                lines_out
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .push(line.clone());
                emit_out(
                    "shell.output",
                    serde_json::json!({ "runId": id_out, "stream": "stdout", "line": line }),
                );
            },
            move |line| {
                lines_err
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .push(format!("[stderr] {line}"));
                emit_err(
                    "shell.output",
                    serde_json::json!({ "runId": id_err, "stream": "stderr", "line": line }),
                );
            },
        )
        .with_context(|| format!("Failed to execute shell command: {expanded}"))?;

    let mut collected = lines.lock().unwrap_or_else(|p| p.into_inner()).clone();
    if outcome.timed_out {
        let msg = format!(
            "[timeout] Command exceeded {}s limit and its process tree was terminated",
            timeout.as_secs()
        );
        emit(
            "shell.output",
            serde_json::json!({ "runId": run_id, "stream": "stderr", "line": msg }),
        );
        collected.push(msg);
    } else if outcome.cancelled {
        let msg = "[cancelled] Command cancelled and its process tree was terminated".to_string();
        emit(
            "shell.output",
            serde_json::json!({ "runId": run_id, "stream": "stderr", "line": msg }),
        );
        collected.push(msg);
    } else if outcome.truncated {
        let msg = "[truncated] Output exceeded 4 MiB safety cap".to_string();
        collected.push(msg);
    }

    Ok(ShellCommandOutcome {
        exit_code: outcome.exit_code,
        lines: collected,
        truncated: outcome.truncated,
        timed_out: outcome.timed_out,
        cancelled: outcome.cancelled,
    })
}

// --- 9. Live External Dependency Probe (`deps.check`) ---

const DEP_PROBE_TIMEOUT: Duration = Duration::from_secs(3);

fn where_exe(binary: &str) -> Option<String> {
    let mut cmd = SupervisedCommand::new("where.exe");
    cmd.arg(binary)
        .timeout(DEP_PROBE_TIMEOUT)
        .max_output_bytes(64 * 1024);
    let out = cmd.run().ok()?;
    if !out.success {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && Path::new(line).exists())
        .map(String::from)
}

fn probe_version_line(exe: &str, args: &[&str]) -> Option<String> {
    let mut cmd = SupervisedCommand::new(exe);
    cmd.args(args)
        .timeout(DEP_PROBE_TIMEOUT)
        .max_output_bytes(64 * 1024);
    let out = cmd.run().ok()?;
    if out.timed_out || out.cancelled {
        return None;
    }
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    combined
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(|l| l.chars().take(80).collect())
}

pub fn probe_dependencies() -> Vec<DependencyStatusDto> {
    // Run all tool probes in parallel with a hard 3s per-tool timeout (BE-04).
    std::thread::scope(|s| {
        let h_pdf = s.spawn(|| {
            let pdf_path = where_exe("pdftoppm.exe").or_else(|| where_exe("mutool.exe"));
            let pdf_version = pdf_path
                .as_deref()
                .and_then(|exe| probe_version_line(exe, &["-v"]));
            DependencyStatusDto {
                id: "pdftoppm".into(),
                name: "pdftoppm / mutool".into(),
                purpose: "PDF preview".into(),
                available: pdf_path.is_some(),
                resolved_path: pdf_path,
                version: pdf_version,
                hint: "Install poppler-utils or mupdf-tools to render PDFs".into(),
            }
        });
        let h_ffmpeg = s.spawn(|| {
            let ffmpeg_path = where_exe("ffmpeg.exe");
            let ffmpeg_version = ffmpeg_path
                .as_deref()
                .and_then(|exe| probe_version_line(exe, &["-version"]));
            DependencyStatusDto {
                id: "ffmpeg".into(),
                name: "ffmpeg".into(),
                purpose: "Video thumbnails".into(),
                available: ffmpeg_path.is_some(),
                resolved_path: ffmpeg_path,
                version: ffmpeg_version,
                hint: "Missing — falls back to system thumbnails".into(),
            }
        });
        let h_ssh = s.spawn(|| {
            let ssh_path = where_exe("ssh.exe").or_else(|| {
                let sys = PathBuf::from(r"C:\Windows\System32\OpenSSH\ssh.exe");
                sys.exists().then(|| sys.to_string_lossy().into_owned())
            });
            let sftp_path = where_exe("sftp.exe").or_else(|| {
                let sys = PathBuf::from(r"C:\Windows\System32\OpenSSH\sftp.exe");
                sys.exists().then(|| sys.to_string_lossy().into_owned())
            });
            let ssh_version = ssh_path
                .as_deref()
                .and_then(|exe| probe_version_line(exe, &["-V"]));
            let openssh_resolved = match (&ssh_path, &sftp_path) {
                (Some(ssh), Some(_)) => Some(ssh.clone()),
                (Some(ssh), None) => Some(format!("{ssh} (sftp missing)")),
                (None, Some(sftp)) => Some(format!("{sftp} (ssh missing)")),
                (None, None) => None,
            };
            DependencyStatusDto {
                id: "openssh".into(),
                name: "OpenSSH (ssh / sftp)".into(),
                purpose: "Remote SFTP".into(),
                available: ssh_path.is_some() && sftp_path.is_some(),
                resolved_path: openssh_resolved,
                version: ssh_version,
                hint: "Install Windows Optional Feature OpenSSH Client for SFTP remotes".into(),
            }
        });
        vec![
            h_pdf.join().expect("pdf probe thread"),
            h_ffmpeg.join().expect("ffmpeg probe thread"),
            h_ssh.join().expect("openssh probe thread"),
        ]
    })
}
