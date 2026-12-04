//! Bounded file preview (text/code, image, archive TOC, binary hex) and
//! atomic text file saving for the built-in editor.

use crate::archive;
use crate::fs_provider::{format_bytes, normalize_local_path};
use crate::protocol::PreviewResult;
use crate::remote;
use anyhow::{Context as _, Result};
use base64::Engine as _;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

const MAX_IMAGE_DATA_URI_BYTES: u64 = 6 * 1024 * 1024;
const HEX_PREVIEW_BYTES: usize = 512;

fn is_image_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

fn png_dims(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes(bytes[16..20].try_into().ok()?);
        let h = u32::from_be_bytes(bytes[20..24].try_into().ok()?);
        return Some((w, h));
    }
    None
}

fn format_hex_dump(bytes: &[u8]) -> Vec<String> {
    bytes
        .chunks(16)
        .enumerate()
        .map(|(row, chunk)| {
            let mut hex = String::with_capacity(48);
            let mut ascii = String::with_capacity(16);
            for (i, b) in chunk.iter().enumerate() {
                if i == 8 {
                    hex.push(' ');
                }
                hex.push_str(&format!("{b:02x} "));
                ascii.push(if b.is_ascii_graphic() || *b == b' ' {
                    *b as char
                } else {
                    '.'
                });
            }
            format!("{:04x}  {:<49} |{ascii}|", row * 16, hex)
        })
        .collect()
}

fn looks_binary(bytes: &[u8]) -> bool {
    let sample = &bytes[..bytes.len().min(4096)];
    if sample.contains(&0) {
        return true;
    }
    let non_text = sample
        .iter()
        .filter(|&&b| b < 9 || (b > 13 && b < 32))
        .count();
    non_text * 10 > sample.len().max(1)
}

pub fn read_preview(
    raw_path: &str,
    limit_kb: usize,
    include_full_text: bool,
) -> Result<PreviewResult> {
    let max_bytes = limit_kb.clamp(16, 2048) * 1024;

    if raw_path.starts_with("archive://") {
        let (bytes, total) = archive::read_archive_entry_bytes(raw_path, max_bytes)?;
        return Ok(build_bytes_preview(
            raw_path,
            &bytes,
            total,
            include_full_text,
        ));
    }

    if remote::is_remote_url(raw_path) {
        let tmp = std::env::temp_dir().join(format!(
            "owl-remote-preview-{}.tmp",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        remote::download_file(raw_path, &tmp, None)?;
        let res = read_local_preview(&tmp, raw_path, max_bytes, include_full_text);
        let _ = fs::remove_file(&tmp);
        return res;
    }

    let path = normalize_local_path(raw_path);
    read_local_preview(&path, raw_path, max_bytes, include_full_text)
}

fn read_local_preview(
    path: &Path,
    display_path: &str,
    max_bytes: usize,
    include_full_text: bool,
) -> Result<PreviewResult> {
    let meta =
        fs::metadata(path).with_context(|| format!("Cannot inspect file: {}", path.display()))?;
    if meta.is_dir() {
        let count = fs::read_dir(path).map(|rd| rd.count()).unwrap_or(0);
        return Ok(PreviewResult {
            path: display_path.to_string(),
            kind: "folder".into(),
            lines: None,
            full_text: None,
            truncated: false,
            total_bytes: 0,
            image_src: None,
            dims: Some(format!("{count} direct items")),
            archive_entries: None,
            message: None,
        });
    }

    let total_bytes = meta.len();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if ext == "zip"
        && let Ok(toc) = archive::list_archive_toc(path, 80)
    {
        return Ok(PreviewResult {
            path: display_path.to_string(),
            kind: "archive".into(),
            lines: Some(toc.clone()),
            full_text: None,
            truncated: toc.len() >= 80,
            total_bytes,
            image_src: None,
            dims: Some(format!(
                "{} entries shown · {}",
                toc.len(),
                format_bytes(total_bytes)
            )),
            archive_entries: Some(toc),
            message: None,
        });
    }

    if let Some(mime) = is_image_ext(&ext) {
        let mut head = vec![0u8; 64.min(total_bytes as usize)];
        if let Ok(mut f) = File::open(path) {
            let _ = f.read_exact(&mut head);
        }
        let dims = png_dims(&head)
            .map(|(w, h)| format!("{w} × {h} px · {}", ext.to_ascii_uppercase()))
            .or_else(|| {
                Some(format!(
                    "{} · {}",
                    ext.to_ascii_uppercase(),
                    format_bytes(total_bytes)
                ))
            });

        let image_src = if total_bytes <= MAX_IMAGE_DATA_URI_BYTES {
            fs::read(path).ok().map(|raw| {
                let b64 = base64::engine::general_purpose::STANDARD.encode(raw);
                format!("data:{mime};base64,{b64}")
            })
        } else {
            None
        };

        return Ok(PreviewResult {
            path: display_path.to_string(),
            kind: "image".into(),
            lines: None,
            full_text: None,
            truncated: image_src.is_none(),
            total_bytes,
            image_src,
            dims,
            archive_entries: None,
            message: if total_bytes > MAX_IMAGE_DATA_URI_BYTES {
                Some("Image exceeds 6 MB inline preview cap".into())
            } else {
                None
            },
        });
    }

    let mut f = File::open(path)?;
    let mut buf = Vec::new();
    (&mut f).take(max_bytes as u64).read_to_end(&mut buf)?;
    Ok(build_bytes_preview(
        display_path,
        &buf,
        total_bytes,
        include_full_text,
    ))
}

fn build_bytes_preview(
    display_path: &str,
    buf: &[u8],
    total_bytes: u64,
    include_full_text: bool,
) -> PreviewResult {
    let truncated = (buf.len() as u64) < total_bytes;
    if looks_binary(buf) {
        let hex_lines = format_hex_dump(&buf[..buf.len().min(HEX_PREVIEW_BYTES)]);
        return PreviewResult {
            path: display_path.to_string(),
            kind: "hex".into(),
            lines: Some(hex_lines),
            full_text: None,
            truncated: total_bytes > HEX_PREVIEW_BYTES as u64,
            total_bytes,
            image_src: None,
            dims: Some(format!("Binary · {}", format_bytes(total_bytes))),
            archive_entries: None,
            message: None,
        };
    }

    let text = String::from_utf8_lossy(buf).into_owned();
    let line_count = text.lines().count();
    let lines: Vec<String> = text.lines().take(200).map(String::from).collect();
    PreviewResult {
        path: display_path.to_string(),
        kind: "text".into(),
        lines: Some(lines),
        full_text: if include_full_text { Some(text) } else { None },
        truncated,
        total_bytes,
        image_src: None,
        dims: Some(format!(
            "{line_count} lines · {}",
            format_bytes(total_bytes)
        )),
        archive_entries: None,
        message: None,
    }
}

pub fn save_text_file(raw_path: &str, content: &str) -> Result<u64> {
    let path = normalize_local_path(raw_path);
    fs::write(&path, content.as_bytes())
        .with_context(|| format!("Failed to save {}", path.display()))?;
    Ok(content.len() as u64)
}
