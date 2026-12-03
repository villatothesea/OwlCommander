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

fn read_central_directory(zip: &Path) -> Result<Vec<ZipRecord>> {
    let mut f =
        File::open(zip).with_context(|| format!("Cannot open archive {}", zip.display()))?;
    let len = f.metadata()?.len();
    if len < 22 {
        bail!("File is too small to be a valid ZIP archive");
    }
    let tail_len = len.min(66_000) as usize;
    f.seek(SeekFrom::End(-(tail_len as i64)))?;
    let mut tail = vec![0u8; tail_len];
    f.read_exact(&mut tail)?;

    let eocd_pos = (0..tail_len.saturating_sub(21))
        .rev()
        .find(|&i| &tail[i..i + 4] == b"PK\x05\x06")
        .context("ZIP End-of-Central-Directory signature not found")?;

    let cd_size = u32::from_le_bytes(tail[eocd_pos + 12..eocd_pos + 16].try_into()?) as u64;
    let cd_off = u32::from_le_bytes(tail[eocd_pos + 16..eocd_pos + 20].try_into()?) as u64;
    if cd_off.saturating_add(cd_size) > len {
        bail!("ZIP64 or corrupted central directory offset");
    }
    f.seek(SeekFrom::Start(cd_off))?;
    let mut cd = vec![0u8; cd_size as usize];
    f.read_exact(&mut cd)?;

    let mut records = Vec::new();
    let mut pos = 0usize;
    while pos + 46 <= cd.len() {
        if &cd[pos..pos + 4] != b"PK\x01\x02" {
            break;
        }
        let compression_method = u16::from_le_bytes(cd[pos + 10..pos + 12].try_into()?);
        let compressed_size = u32::from_le_bytes(cd[pos + 20..pos + 24].try_into()?) as u64;
        let uncompressed_size = u32::from_le_bytes(cd[pos + 24..pos + 28].try_into()?) as u64;
        let nlen = u16::from_le_bytes(cd[pos + 28..pos + 30].try_into()?) as usize;
        let elen = u16::from_le_bytes(cd[pos + 30..pos + 32].try_into()?) as usize;
        let clen = u16::from_le_bytes(cd[pos + 32..pos + 34].try_into()?) as usize;
        let local_header_offset = u32::from_le_bytes(cd[pos + 42..pos + 46].try_into()?) as u64;

        let name_end = pos + 46 + nlen;
        if name_end > cd.len() {
            break;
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
        pos = name_end + elen + clen;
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
    if fmt == "TAR.GZ" || fmt == "TGZ" {
        return pack_tar_gz(sources, output_path);
    }
    pack_zip(sources, output_path)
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

fn pack_zip(sources: &[PathBuf], output_path: &Path) -> Result<usize> {
    struct CdEntry {
        name: Vec<u8>,
        crc: u32,
        comp_size: u32,
        uncomp_size: u32,
        offset: u32,
    }

    let items = collect_pack_entries(sources);
    let mut out = File::create(output_path)?;
    let mut cd_entries = Vec::new();
    let mut cursor: u64 = 0;

    for (inner_name, path) in &items {
        let data = fs::read(path)?;
        let uncomp_size = data.len() as u32;
        let mut hasher = crc32fast::Hasher::new();
        hasher.update(&data);
        let crc = hasher.finalize();

        let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
        enc.write_all(&data)?;
        let comp = enc.finish()?;
        let comp_size = comp.len() as u32;
        let name_bytes = inner_name.as_bytes().to_vec();
        let offset = cursor as u32;

        // Local file header (30 bytes)
        let mut lh = Vec::with_capacity(30 + name_bytes.len());
        lh.extend_from_slice(b"PK\x03\x04");
        lh.extend_from_slice(&20u16.to_le_bytes()); // version needed
        lh.extend_from_slice(&0u16.to_le_bytes()); // flags
        lh.extend_from_slice(&8u16.to_le_bytes()); // deflate
        lh.extend_from_slice(&0u16.to_le_bytes()); // mod time
        lh.extend_from_slice(&0u16.to_le_bytes()); // mod date
        lh.extend_from_slice(&crc.to_le_bytes());
        lh.extend_from_slice(&comp_size.to_le_bytes());
        lh.extend_from_slice(&uncomp_size.to_le_bytes());
        lh.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        lh.extend_from_slice(&0u16.to_le_bytes()); // extra len
        lh.extend_from_slice(&name_bytes);

        out.write_all(&lh)?;
        out.write_all(&comp)?;
        cursor += (lh.len() + comp.len()) as u64;

        cd_entries.push(CdEntry {
            name: name_bytes,
            crc,
            comp_size,
            uncomp_size,
            offset,
        });
    }

    let cd_start = cursor as u32;
    let mut cd_size: u32 = 0;
    for e in &cd_entries {
        let mut cd = Vec::with_capacity(46 + e.name.len());
        cd.extend_from_slice(b"PK\x01\x02");
        cd.extend_from_slice(&20u16.to_le_bytes()); // version made by
        cd.extend_from_slice(&20u16.to_le_bytes()); // version needed
        cd.extend_from_slice(&0u16.to_le_bytes()); // flags
        cd.extend_from_slice(&8u16.to_le_bytes()); // deflate
        cd.extend_from_slice(&0u16.to_le_bytes()); // mod time
        cd.extend_from_slice(&0u16.to_le_bytes()); // mod date
        cd.extend_from_slice(&e.crc.to_le_bytes());
        cd.extend_from_slice(&e.comp_size.to_le_bytes());
        cd.extend_from_slice(&e.uncomp_size.to_le_bytes());
        cd.extend_from_slice(&(e.name.len() as u16).to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes()); // extra len
        cd.extend_from_slice(&0u16.to_le_bytes()); // comment len
        cd.extend_from_slice(&0u16.to_le_bytes()); // disk number
        cd.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        cd.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        cd.extend_from_slice(&e.offset.to_le_bytes());
        cd.extend_from_slice(&e.name);
        out.write_all(&cd)?;
        cd_size += cd.len() as u32;
    }

    // End of central directory (22 bytes)
    let count = cd_entries.len() as u16;
    let mut eocd = Vec::with_capacity(22);
    eocd.extend_from_slice(b"PK\x05\x06");
    eocd.extend_from_slice(&0u16.to_le_bytes());
    eocd.extend_from_slice(&0u16.to_le_bytes());
    eocd.extend_from_slice(&count.to_le_bytes());
    eocd.extend_from_slice(&count.to_le_bytes());
    eocd.extend_from_slice(&cd_size.to_le_bytes());
    eocd.extend_from_slice(&cd_start.to_le_bytes());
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
