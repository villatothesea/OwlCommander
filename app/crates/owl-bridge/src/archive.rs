//! Native ZIP archive browsing (`archive://...zip!/inner`), entry reading,
//! extraction, and archive packing (ZIP and TAR.GZ) using `flate2` + `crc32fast`.

use crate::fs_provider::{classify_extension, format_bytes, normalize_local_path};
use crate::protocol::{FsEntryDto, ListDirResult};
use anyhow::{Context as _, Result, bail};
use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::{DeflateEncoder, GzEncoder};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

#[derive(Clone, Debug)]
struct ZipRecord {
    name: String,
    compression_method: u16,
    compressed_size: u64,
    uncompressed_size: u64,
    local_header_offset: u64,
}

pub fn parse_archive_url(raw: &str) -> Option<(PathBuf, String)> {
    let rest = raw.trim().strip_prefix("archive://")?;
    let (zip_part, inner_part) = match rest.split_once('!') {
        Some((z, i)) => (z, i),
        None => (rest, ""),
    };
    if zip_part.trim().is_empty() {
        return None;
    }
    let zip_path = normalize_local_path(zip_part);
    let inner = inner_part
        .trim_start_matches('/')
        .trim_end_matches('/')
        .replace('\\', "/");
    Some((zip_path, inner))
}

pub fn archive_url(zip: &Path, inner: &str) -> String {
    let z = zip.to_string_lossy().replace('\\', "/");
    let clean = inner.trim_start_matches('/').trim_end_matches('/');
    if clean.is_empty() {
        format!("archive://{z}!")
    } else {
        format!("archive://{z}!/{clean}")
    }
}

const ZIP32_MAX: u64 = u32::MAX as u64;
const ZIP64_PREEMPT_THRESHOLD: u64 = 0xF000_0000;

fn parse_zip64_extra(
    extra: &[u8],
    uncomp: &mut u64,
    comp: &mut u64,
    offset: &mut u64,
) -> Result<()> {
    let mut i = 0usize;
    while i + 4 <= extra.len() {
        let id = u16::from_le_bytes(extra[i..i + 2].try_into()?);
        let sz = u16::from_le_bytes(extra[i + 2..i + 4].try_into()?) as usize;
        i += 4;
        if i + sz > extra.len() {
            break;
        }
        if id == 0x0001 {
            let mut cur = i;
            let end = i + sz;
            if *uncomp == ZIP32_MAX && cur + 8 <= end {
                *uncomp = u64::from_le_bytes(extra[cur..cur + 8].try_into()?);
                cur += 8;
            }
            if *comp == ZIP32_MAX && cur + 8 <= end {
                *comp = u64::from_le_bytes(extra[cur..cur + 8].try_into()?);
                cur += 8;
            }
            if *offset == ZIP32_MAX && cur + 8 <= end {
                *offset = u64::from_le_bytes(extra[cur..cur + 8].try_into()?);
            }
            break;
        }
        i += sz;
    }
    Ok(())
}

fn read_central_directory(zip: &Path) -> Result<Vec<ZipRecord>> {
    let mut f =
        File::open(zip).with_context(|| format!("Cannot open archive {}", zip.display()))?;
    let len = f.metadata()?.len();
    if len < 22 {
        bail!("File is too small to be a valid ZIP archive");
    }
    let tail_len = len.min(66_000) as usize;
    let tail_start = len - tail_len as u64;
    f.seek(SeekFrom::Start(tail_start))?;
    let mut tail = vec![0u8; tail_len];
    f.read_exact(&mut tail)?;

    let eocd_pos = (0..tail_len.saturating_sub(21))
        .rev()
        .find(|&i| &tail[i..i + 4] == b"PK\x05\x06")
        .context("ZIP End-of-Central-Directory signature not found")?;

    let entries_16 = u16::from_le_bytes(tail[eocd_pos + 10..eocd_pos + 12].try_into()?);
    let mut cd_size = u32::from_le_bytes(tail[eocd_pos + 12..eocd_pos + 16].try_into()?) as u64;
    let mut cd_off = u32::from_le_bytes(tail[eocd_pos + 16..eocd_pos + 20].try_into()?) as u64;

    if entries_16 == u16::MAX || cd_size == ZIP32_MAX || cd_off == ZIP32_MAX {
        let loc_pos = eocd_pos
            .checked_sub(20)
            .filter(|&p| &tail[p..p + 4] == b"PK\x06\x07")
            .or_else(|| {
                (0..eocd_pos.saturating_sub(19))
                    .rev()
                    .find(|&i| &tail[i..i + 4] == b"PK\x06\x07")
            })
            .context("ZIP64 End-of-Central-Directory Locator not found")?;
        let zip64_eocd_off = u64::from_le_bytes(tail[loc_pos + 8..loc_pos + 16].try_into()?);
        if zip64_eocd_off.saturating_add(56) > len {
            bail!("Corrupted ZIP64 EOCD offset");
        }
        f.seek(SeekFrom::Start(zip64_eocd_off))?;
        let mut z64 = [0u8; 56];
        f.read_exact(&mut z64)?;
        if &z64[0..4] != b"PK\x06\x06" {
            bail!("Invalid ZIP64 End-of-Central-Directory signature");
        }
        cd_size = u64::from_le_bytes(z64[40..48].try_into()?);
        cd_off = u64::from_le_bytes(z64[48..56].try_into()?);
    }

    if cd_off.saturating_add(cd_size) > len {
        bail!("Corrupted ZIP central directory offset");
    }
    f.seek(SeekFrom::Start(cd_off))?;
    let mut cd = vec![0u8; usize::try_from(cd_size).context("Central directory too large")?];
    f.read_exact(&mut cd)?;

    let mut records = Vec::new();
    let mut pos = 0usize;
    while pos + 46 <= cd.len() {
        if &cd[pos..pos + 4] != b"PK\x01\x02" {
            break;
        }
        let compression_method = u16::from_le_bytes(cd[pos + 10..pos + 12].try_into()?);
        let mut compressed_size = u32::from_le_bytes(cd[pos + 20..pos + 24].try_into()?) as u64;
        let mut uncompressed_size = u32::from_le_bytes(cd[pos + 24..pos + 28].try_into()?) as u64;
        let nlen = u16::from_le_bytes(cd[pos + 28..pos + 30].try_into()?) as usize;
        let elen = u16::from_le_bytes(cd[pos + 30..pos + 32].try_into()?) as usize;
        let clen = u16::from_le_bytes(cd[pos + 32..pos + 34].try_into()?) as usize;
        let mut local_header_offset = u32::from_le_bytes(cd[pos + 42..pos + 46].try_into()?) as u64;

        let name_end = pos + 46 + nlen;
        let extra_end = name_end + elen;
        if extra_end > cd.len() {
            break;
        }
        if compressed_size == ZIP32_MAX
            || uncompressed_size == ZIP32_MAX
            || local_header_offset == ZIP32_MAX
        {
            parse_zip64_extra(
                &cd[name_end..extra_end],
                &mut uncompressed_size,
                &mut compressed_size,
                &mut local_header_offset,
            )?;
        }
        let name = String::from_utf8_lossy(&cd[pos + 46..name_end])
            .replace('\\', "/")
            .trim_start_matches('/')
            .to_string();
        if !name.is_empty() {
            records.push(ZipRecord {
                name,
                compression_method,
                compressed_size,
                uncompressed_size,
                local_header_offset,
            });
        }
        pos = extra_end + clen;
    }
    Ok(records)
}

pub fn list_archive_toc(zip: &Path, limit: usize) -> Result<Vec<String>> {
    let recs = read_central_directory(zip)?;
    Ok(recs
        .into_iter()
        .take(limit)
        .map(|r| {
            if r.name.ends_with('/') {
                format!("{} (DIR)", r.name)
            } else {
                format!("{} ({})", r.name, format_bytes(r.uncompressed_size))
            }
        })
        .collect())
}

pub fn list_archive_dir(raw_url: &str) -> Result<ListDirResult> {
    let (zip_path, inner) =
        parse_archive_url(raw_url).with_context(|| format!("Invalid archive URL: {raw_url}"))?;
    let records = read_central_directory(&zip_path)?;
    let prefix = if inner.is_empty() {
        String::new()
    } else {
        format!("{inner}/")
    };

    let mut seen_dirs = HashSet::new();
    let mut entries = Vec::new();
    for rec in records {
        let Some(rel) = rec.name.strip_prefix(&prefix) else {
            continue;
        };
        let is_explicit_dir = rel.ends_with('/');
        let rel_trim = rel.trim_end_matches('/');
        if rel_trim.is_empty() {
            continue;
        }
        if let Some(slash_idx) = rel_trim.find('/') {
            let dir_name = &rel_trim[..slash_idx];
            if seen_dirs.insert(dir_name.to_string()) {
                let child_inner = if inner.is_empty() {
                    dir_name.to_string()
                } else {
                    format!("{inner}/{dir_name}")
                };
                let url = archive_url(&zip_path, &child_inner);
                entries.push(FsEntryDto {
                    id: url.clone(),
                    name: dir_name.to_string(),
                    kind: "folder".into(),
                    size_bytes: 0,
                    size_label: "—".into(),
                    modified: "Archive".into(),
                    modified_order: 0,
                    created: "—".into(),
                    created_order: 0,
                    ext: "".into(),
                    attributes: "D-R--".into(),
                    type_label: "Folder".into(),
                    ext_category: "folder".into(),
                    tag: "DIR".into(),
                    hidden: false,
                    target_path: Some(url),
                    original_path: None,
                    deleted_at: None,
                    bin_path: None,
                    permissions: Some("dr-xr-xr-x".into()),
                    snippet: None,
                    dims: None,
                    is_symlink: false,
                });
            }
        } else if is_explicit_dir {
            if seen_dirs.insert(rel_trim.to_string()) {
                let child_inner = if inner.is_empty() {
                    rel_trim.to_string()
                } else {
                    format!("{inner}/{rel_trim}")
                };
                let url = archive_url(&zip_path, &child_inner);
                entries.push(FsEntryDto {
                    id: url.clone(),
                    name: rel_trim.to_string(),
                    kind: "folder".into(),
                    size_bytes: 0,
                    size_label: "—".into(),
                    modified: "Archive".into(),
                    modified_order: 0,
                    created: "—".into(),
                    created_order: 0,
                    ext: "".into(),
                    attributes: "D-R--".into(),
                    type_label: "Folder".into(),
                    ext_category: "folder".into(),
                    tag: "DIR".into(),
                    hidden: false,
                    target_path: Some(url),
                    original_path: None,
                    deleted_at: None,
                    bin_path: None,
                    permissions: Some("dr-xr-xr-x".into()),
                    snippet: None,
                    dims: None,
                    is_symlink: false,
                });
            }
        } else {
            let (ext, type_label, ext_category, tag) = classify_extension(rel_trim, false);
            let child_inner = if inner.is_empty() {
                rel_trim.to_string()
            } else {
                format!("{inner}/{rel_trim}")
            };
            entries.push(FsEntryDto {
                id: archive_url(&zip_path, &child_inner),
                name: rel_trim.to_string(),
                kind: "file".into(),
                size_bytes: rec.uncompressed_size,
                size_label: format_bytes(rec.uncompressed_size),
                modified: "Archive".into(),
                modified_order: 0,
                created: "—".into(),
                created_order: 0,
                ext,
                attributes: "--R--".into(),
                type_label,
                ext_category,
                tag,
                hidden: rel_trim.starts_with('.'),
                target_path: None,
                original_path: None,
                deleted_at: None,
                bin_path: None,
                permissions: Some("-r--r--r--".into()),
                snippet: None,
                dims: None,
                is_symlink: false,
            });
        }
    }

    entries.sort_by(|a, b| {
        let ad = a.kind == "folder";
        let bd = b.kind == "folder";
        bd.cmp(&ad).then_with(|| {
            a.name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase())
        })
    });

    Ok(ListDirResult {
        path: archive_url(&zip_path, &inner),
        provider: "archive".into(),
        entries,
        delete_capability: "unsupported".into(),
        delete_reason: Some(
            "Archives are read-only containers. Extract files first to modify or delete them."
                .into(),
        ),
    })
}

pub fn read_archive_entry_bytes(raw_url: &str, max_bytes: usize) -> Result<(Vec<u8>, u64)> {
    let (zip_path, inner) = parse_archive_url(raw_url)
        .with_context(|| format!("Invalid archive entry URL: {raw_url}"))?;
    let records = read_central_directory(&zip_path)?;
    let rec = records
        .into_iter()
        .find(|r| r.name.trim_end_matches('/') == inner)
        .with_context(|| format!("Entry '{inner}' not found in {}", zip_path.display()))?;

    let mut f = File::open(&zip_path)?;
    f.seek(SeekFrom::Start(rec.local_header_offset))?;
    let mut lh = [0u8; 30];
    f.read_exact(&mut lh)?;
    if &lh[0..4] != b"PK\x03\x04" {
        bail!("Invalid ZIP local file header");
    }
    let name_len = u16::from_le_bytes(lh[26..28].try_into()?) as u64;
    let extra_len = u16::from_le_bytes(lh[28..30].try_into()?) as u64;
    f.seek(SeekFrom::Start(
        rec.local_header_offset + 30 + name_len + extra_len,
    ))?;

    let mut limited = f.take(rec.compressed_size);
    let mut out = Vec::new();
    match rec.compression_method {
        0 => {
            (&mut limited)
                .take(max_bytes as u64)
                .read_to_end(&mut out)?;
        }
        8 => {
            let dec = DeflateDecoder::new(limited);
            dec.take(max_bytes as u64).read_to_end(&mut out)?;
        }
        other => bail!("Unsupported ZIP compression method: {other}"),
    }
    Ok((out, rec.uncompressed_size))
}

fn safe_relative_path(inner: &str) -> Option<PathBuf> {
    let mut rel = PathBuf::new();
    for seg in inner.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg.contains(':') || seg.contains('\\') {
            return None;
        }
        rel.push(seg);
    }
    if rel.as_os_str().is_empty() {
        None
    } else {
        Some(rel)
    }
}

pub fn extract_zip(zip_path: &Path, dest_dir: &Path) -> Result<usize> {
    let records = read_central_directory(zip_path)?;
    fs::create_dir_all(dest_dir)?;
    let mut f = File::open(zip_path)?;
    let mut extracted = 0usize;

    for rec in records {
        let Some(rel) = safe_relative_path(&rec.name) else {
            continue;
        };
        let target = dest_dir.join(rel);
        if rec.name.ends_with('/') {
            fs::create_dir_all(&target)?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        f.seek(SeekFrom::Start(rec.local_header_offset))?;
        let mut lh = [0u8; 30];
        f.read_exact(&mut lh)?;
        let name_len = u16::from_le_bytes(lh[26..28].try_into()?) as u64;
        let extra_len = u16::from_le_bytes(lh[28..30].try_into()?) as u64;
        f.seek(SeekFrom::Start(
            rec.local_header_offset + 30 + name_len + extra_len,
        ))?;

        let mut limited = (&mut f).take(rec.compressed_size);
        let mut out_file = File::create(&target)?;
        match rec.compression_method {
            0 => {
                std::io::copy(&mut limited, &mut out_file)?;
            }
            8 => {
                let mut dec = DeflateDecoder::new(limited);
                std::io::copy(&mut dec, &mut out_file)?;
            }
            other => bail!(
                "Unsupported ZIP compression method {other} for {}",
                rec.name
            ),
        }
        extracted += 1;
    }
    Ok(extracted)
}

/// Pack selected files/folders into a real ZIP or TAR.GZ archive.
pub fn pack_files(sources: &[PathBuf], output_path: &Path, format: &str) -> Result<usize> {
    if sources.is_empty() {
        bail!("No source files selected to pack");
    }
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let fmt = format.to_ascii_uppercase();
    match fmt.as_str() {
        "TAR.GZ" | "TGZ" => pack_tar_gz(sources, output_path),
        "ZIP" => pack_zip_inner(sources, output_path, false),
        other => bail!("Unsupported archive format '{other}' (supported: ZIP, TAR.GZ)"),
    }
}

fn collect_pack_entries(sources: &[PathBuf]) -> Vec<(String, PathBuf)> {
    let mut items = Vec::new();
    for src in sources {
        let base_name = src
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "item".into());
        if src.is_file() {
            items.push((base_name, src.clone()));
        } else if src.is_dir() {
            for entry in WalkDir::new(src).into_iter().flatten() {
                if entry.file_type().is_file()
                    && let Ok(rel) = entry.path().strip_prefix(src)
                {
                    let inner =
                        format!("{}/{}", base_name, rel.to_string_lossy().replace('\\', "/"));
                    items.push((inner, entry.path().to_path_buf()));
                }
            }
        }
    }
    items
}

fn write_local_header(
    out: &mut File,
    name_bytes: &[u8],
    crc: u32,
    comp_size: u64,
    uncomp_size: u64,
    use_zip64: bool,
) -> Result<u64> {
    let version_needed: u16 = if use_zip64 { 45 } else { 20 };
    let extra_len: u16 = if use_zip64 { 20 } else { 0 };
    let comp_32: u32 = if use_zip64 {
        u32::MAX
    } else {
        comp_size as u32
    };
    let uncomp_32: u32 = if use_zip64 {
        u32::MAX
    } else {
        uncomp_size as u32
    };

    let mut lh = Vec::with_capacity(30 + name_bytes.len() + extra_len as usize);
    lh.extend_from_slice(b"PK\x03\x04");
    lh.extend_from_slice(&version_needed.to_le_bytes());
    lh.extend_from_slice(&0x0800u16.to_le_bytes());
    lh.extend_from_slice(&8u16.to_le_bytes());
    lh.extend_from_slice(&0u16.to_le_bytes());
    lh.extend_from_slice(&0u16.to_le_bytes());
    lh.extend_from_slice(&crc.to_le_bytes());
    lh.extend_from_slice(&comp_32.to_le_bytes());
    lh.extend_from_slice(&uncomp_32.to_le_bytes());
    lh.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
    lh.extend_from_slice(&extra_len.to_le_bytes());
    lh.extend_from_slice(name_bytes);
    if use_zip64 {
        lh.extend_from_slice(&0x0001u16.to_le_bytes());
        lh.extend_from_slice(&16u16.to_le_bytes());
        lh.extend_from_slice(&uncomp_size.to_le_bytes());
        lh.extend_from_slice(&comp_size.to_le_bytes());
    }
    out.write_all(&lh)?;
    Ok(lh.len() as u64)
}

fn pack_zip_inner(sources: &[PathBuf], output_path: &Path, force_zip64: bool) -> Result<usize> {
    struct CdEntry {
        name: Vec<u8>,
        crc: u32,
        comp_size: u64,
        uncomp_size: u64,
        offset: u64,
        use_zip64: bool,
    }

    let items = collect_pack_entries(sources);
    let mut out = File::create(output_path)?;
    let mut cd_entries = Vec::with_capacity(items.len());
    let mut cursor: u64 = 0;
    let mut io_buf = vec![0u8; 64 * 1024];

    for (inner_name, path) in &items {
        let mut src = File::open(path)?;
        let expected_len = src.metadata()?.len();
        let entry_zip64 = force_zip64 || expected_len >= ZIP64_PREEMPT_THRESHOLD;
        let name_bytes = inner_name.as_bytes().to_vec();
        let offset = cursor;

        let lh_len = write_local_header(&mut out, &name_bytes, 0, 0, 0, entry_zip64)?;
        let data_start = offset + lh_len;

        let mut hasher = crc32fast::Hasher::new();
        let mut uncomp_size: u64 = 0;
        let mut enc = DeflateEncoder::new(&mut out, Compression::default());
        loop {
            let n = src.read(&mut io_buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&io_buf[..n]);
            enc.write_all(&io_buf[..n])?;
            uncomp_size += n as u64;
        }
        let out_ref = enc.finish()?;
        let data_end = out_ref.stream_position()?;
        let comp_size = data_end - data_start;
        let crc = hasher.finalize();

        out_ref.seek(SeekFrom::Start(offset))?;
        write_local_header(
            out_ref,
            &name_bytes,
            crc,
            comp_size,
            uncomp_size,
            entry_zip64,
        )?;
        out_ref.seek(SeekFrom::Start(data_end))?;
        cursor = data_end;

        cd_entries.push(CdEntry {
            name: name_bytes,
            crc,
            comp_size,
            uncomp_size,
            offset,
            use_zip64: entry_zip64 || offset >= ZIP32_MAX,
        });
    }

    let cd_start = cursor;
    let mut cd_size: u64 = 0;
    for e in &cd_entries {
        let need_uncomp64 = e.use_zip64 || e.uncomp_size >= ZIP32_MAX;
        let need_comp64 = e.use_zip64 || e.comp_size >= ZIP32_MAX;
        let need_off64 = e.use_zip64 || e.offset >= ZIP32_MAX;
        let mut extra = Vec::new();
        if need_uncomp64 || need_comp64 || need_off64 {
            let mut body = Vec::with_capacity(24);
            if need_uncomp64 {
                body.extend_from_slice(&e.uncomp_size.to_le_bytes());
            }
            if need_comp64 {
                body.extend_from_slice(&e.comp_size.to_le_bytes());
            }
            if need_off64 {
                body.extend_from_slice(&e.offset.to_le_bytes());
            }
            extra.extend_from_slice(&0x0001u16.to_le_bytes());
            extra.extend_from_slice(&(body.len() as u16).to_le_bytes());
            extra.extend_from_slice(&body);
        }

        let version_needed: u16 = if extra.is_empty() { 20 } else { 45 };
        let comp_32: u32 = if need_comp64 {
            u32::MAX
        } else {
            e.comp_size as u32
        };
        let uncomp_32: u32 = if need_uncomp64 {
            u32::MAX
        } else {
            e.uncomp_size as u32
        };
        let off_32: u32 = if need_off64 {
            u32::MAX
        } else {
            e.offset as u32
        };

        let mut cd = Vec::with_capacity(46 + e.name.len() + extra.len());
        cd.extend_from_slice(b"PK\x01\x02");
        cd.extend_from_slice(&version_needed.to_le_bytes());
        cd.extend_from_slice(&version_needed.to_le_bytes());
        cd.extend_from_slice(&0x0800u16.to_le_bytes());
        cd.extend_from_slice(&8u16.to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes());
        cd.extend_from_slice(&e.crc.to_le_bytes());
        cd.extend_from_slice(&comp_32.to_le_bytes());
        cd.extend_from_slice(&uncomp_32.to_le_bytes());
        cd.extend_from_slice(&(e.name.len() as u16).to_le_bytes());
        cd.extend_from_slice(&(extra.len() as u16).to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes());
        cd.extend_from_slice(&0u32.to_le_bytes());
        cd.extend_from_slice(&off_32.to_le_bytes());
        cd.extend_from_slice(&e.name);
        cd.extend_from_slice(&extra);
        out.write_all(&cd)?;
        cd_size += cd.len() as u64;
    }

    let entry_count = cd_entries.len() as u64;
    let need_zip64_eocd = force_zip64
        || entry_count >= u16::MAX as u64
        || cd_size >= ZIP32_MAX
        || cd_start >= ZIP32_MAX;

    if need_zip64_eocd {
        let zip64_eocd_offset = cd_start + cd_size;
        let mut z64 = Vec::with_capacity(56);
        z64.extend_from_slice(b"PK\x06\x06");
        z64.extend_from_slice(&44u64.to_le_bytes());
        z64.extend_from_slice(&45u16.to_le_bytes());
        z64.extend_from_slice(&45u16.to_le_bytes());
        z64.extend_from_slice(&0u32.to_le_bytes());
        z64.extend_from_slice(&0u32.to_le_bytes());
        z64.extend_from_slice(&entry_count.to_le_bytes());
        z64.extend_from_slice(&entry_count.to_le_bytes());
        z64.extend_from_slice(&cd_size.to_le_bytes());
        z64.extend_from_slice(&cd_start.to_le_bytes());
        out.write_all(&z64)?;

        let mut loc = Vec::with_capacity(20);
        loc.extend_from_slice(b"PK\x06\x07");
        loc.extend_from_slice(&0u32.to_le_bytes());
        loc.extend_from_slice(&zip64_eocd_offset.to_le_bytes());
        loc.extend_from_slice(&1u32.to_le_bytes());
        out.write_all(&loc)?;
    }

    let count_16: u16 = if need_zip64_eocd {
        u16::MAX
    } else {
        entry_count as u16
    };
    let cd_size_32: u32 = if need_zip64_eocd {
        u32::MAX
    } else {
        cd_size as u32
    };
    let cd_start_32: u32 = if need_zip64_eocd {
        u32::MAX
    } else {
        cd_start as u32
    };

    let mut eocd = Vec::with_capacity(22);
    eocd.extend_from_slice(b"PK\x05\x06");
    eocd.extend_from_slice(&0u16.to_le_bytes());
    eocd.extend_from_slice(&0u16.to_le_bytes());
    eocd.extend_from_slice(&count_16.to_le_bytes());
    eocd.extend_from_slice(&count_16.to_le_bytes());
    eocd.extend_from_slice(&cd_size_32.to_le_bytes());
    eocd.extend_from_slice(&cd_start_32.to_le_bytes());
    eocd.extend_from_slice(&0u16.to_le_bytes());
    out.write_all(&eocd)?;
    out.flush()?;
    Ok(items.len())
}

fn pack_tar_gz(sources: &[PathBuf], output_path: &Path) -> Result<usize> {
    let items = collect_pack_entries(sources);
    let file = File::create(output_path)?;
    let mut gz = GzEncoder::new(file, Compression::default());

    for (inner_name, path) in &items {
        let data = fs::read(path)?;
        let mut header = [0u8; 512];
        let name_bytes = inner_name.as_bytes();
        let copy_len = name_bytes.len().min(100);
        header[..copy_len].copy_from_slice(&name_bytes[..copy_len]);
        header[100..108].copy_from_slice(b"0000644\0");
        header[108..116].copy_from_slice(b"0000000\0");
        header[116..124].copy_from_slice(b"0000000\0");
        let size_oct = format!("{:011o}\0", data.len());
        header[124..136].copy_from_slice(size_oct.as_bytes());
        header[136..148].copy_from_slice(b"00000000000\0");
        header[148..156].copy_from_slice(b"        ");
        header[156] = b'0';
        header[257..263].copy_from_slice(b"ustar\0");
        header[263..265].copy_from_slice(b"00");
        let sum: u32 = header.iter().map(|&b| b as u32).sum();
        let chk = format!("{sum:06o}\0 ");
        header[148..156].copy_from_slice(chk.as_bytes());

        gz.write_all(&header)?;
        gz.write_all(&data)?;
        let rem = data.len() % 512;
        if rem != 0 {
            let pad = vec![0u8; 512 - rem];
            gz.write_all(&pad)?;
        }
    }
    gz.write_all(&[0u8; 1024])?;
    gz.finish()?;
    Ok(items.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "owl_archive_{name}_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn zip64_roundtrip_pack_list_read_and_extract() {
        let root = temp_dir("zip64");
        let sub = root.join("nested");
        fs::create_dir_all(&sub).unwrap();
        let f1 = sub.join("report_中文.txt");
        let payload = "OwlCommander ZIP64 streaming test payload\n".repeat(4096);
        fs::write(&f1, payload.as_bytes()).unwrap();

        let zip_path = root.join("archive64.zip");
        let count = pack_zip_inner(std::slice::from_ref(&sub), &zip_path, true).unwrap();
        assert_eq!(count, 1);

        let raw = fs::read(&zip_path).unwrap();
        assert!(raw.windows(4).any(|w| w == b"PK\x06\x06"));
        assert!(raw.windows(4).any(|w| w == b"PK\x06\x07"));

        let recs = read_central_directory(&zip_path).unwrap();
        assert_eq!(recs.len(), 1);
        assert_eq!(recs[0].name, "nested/report_中文.txt");
        assert_eq!(recs[0].uncompressed_size, payload.len() as u64);

        let url = archive_url(&zip_path, "nested/report_中文.txt");
        let (preview_bytes, total) = read_archive_entry_bytes(&url, 128).unwrap();
        assert_eq!(total, payload.len() as u64);
        assert_eq!(&preview_bytes[..], &payload.as_bytes()[..128]);

        let out_dir = root.join("out");
        assert_eq!(extract_zip(&zip_path, &out_dir).unwrap(), 1);
        assert_eq!(
            fs::read(out_dir.join("nested").join("report_中文.txt")).unwrap(),
            payload.as_bytes()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pack_files_rejects_unsupported_7z_honestly() {
        let root = temp_dir("reject7z");
        let f = root.join("a.txt");
        fs::write(&f, b"hello").unwrap();
        let err = pack_files(&[f], &root.join("out.7z"), "7Z").unwrap_err();
        assert!(err.to_string().contains("Unsupported archive format"));
        let _ = fs::remove_dir_all(&root);
    }
}
