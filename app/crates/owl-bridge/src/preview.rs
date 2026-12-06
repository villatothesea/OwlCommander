//! Bounded file preview (text/code, image, archive TOC, binary hex) and
//! atomic text file saving for the built-in editor.

use crate::archive;
use crate::fs_provider::{format_bytes, normalize_local_path};
use crate::image_preview::{
    self, ImageFormat, MAX_ARCHIVE_IMAGE_BYTES, MAX_DECODE_SOURCE_BYTES, MAX_INLINE_IMAGE_BYTES,
    PREVIEW_MAX_EDGE, Thumbnail,
};
use crate::protocol::PreviewResult;
use crate::remote;
use anyhow::{Context as _, Result};
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

const HEX_PREVIEW_BYTES: usize = 512;

fn ext_of(name: &str) -> String {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// Where the bytes of an image come from: a local file (decoded in place by
/// WIC, never fully buffered when large) or an in-memory archive entry.
enum ImageSource<'a> {
    File(&'a Path),
    Bytes(&'a [u8]),
}

fn image_dims_label(ext: &str, w: u32, h: u32) -> String {
    format!("{w} × {h} px · {}", ext.to_ascii_uppercase())
}

/// Build an image preview: inline small native images verbatim; downsample
/// large or non-native ones through WIC; otherwise explain why there is none.
fn build_image_preview(
    display_path: &str,
    ext: &str,
    format: ImageFormat,
    source: ImageSource<'_>,
    total_bytes: u64,
) -> PreviewResult {
    let head: Vec<u8> = match &source {
        ImageSource::File(p) => {
            let mut head = vec![0u8; 64.min(total_bytes as usize)];
            if let Ok(mut f) = File::open(p) {
                let _ = f.read_exact(&mut head);
            }
            head
        }
        ImageSource::Bytes(b) => b[..b.len().min(64)].to_vec(),
    };
    let fallback_dims = png_dims(&head)
        .map(|(w, h)| image_dims_label(ext, w, h))
        .unwrap_or_else(|| {
            format!(
                "{} · {}",
                ext.to_ascii_uppercase(),
                format_bytes(total_bytes)
            )
        });

    let mut result = PreviewResult {
        path: display_path.to_string(),
        kind: "image".into(),
        lines: None,
        full_text: None,
        truncated: false,
        total_bytes,
        image_src: None,
        dims: Some(fallback_dims),
        archive_entries: None,
        message: None,
    };

    let inline_mime = match format {
        ImageFormat::Native(mime) => Some(mime),
        ImageFormat::Svg => Some("image/svg+xml"),
        ImageFormat::WicOnly => None,
    };
    if let Some(mime) = inline_mime
        && total_bytes <= MAX_INLINE_IMAGE_BYTES
    {
        let raw = match &source {
            ImageSource::File(p) => fs::read(p).ok(),
            ImageSource::Bytes(b) => Some(b.to_vec()),
        };
        if let Some(raw) = raw {
            result.image_src = Some(image_preview::inline_data_uri(mime, &raw));
            return result;
        }
    }

    if format == ImageFormat::Svg {
        result.truncated = true;
        result.message = Some(format!(
            "SVG exceeds the {} inline preview cap",
            format_bytes(MAX_INLINE_IMAGE_BYTES)
        ));
        return result;
    }
    if total_bytes > MAX_DECODE_SOURCE_BYTES {
        result.truncated = true;
        result.message = Some(format!(
            "Image is larger than the {} decode limit",
            format_bytes(MAX_DECODE_SOURCE_BYTES)
        ));
        return result;
    }

    let decoded: Result<Thumbnail> = match source {
        ImageSource::File(p) => image_preview::thumbnail_from_file(p, PREVIEW_MAX_EDGE),
        ImageSource::Bytes(b) => image_preview::thumbnail_from_bytes(b, PREVIEW_MAX_EDGE),
    };
    match decoded {
        Ok(t) => {
            result.dims = Some(image_dims_label(ext, t.src_width, t.src_height));
            let reason = if inline_mime.is_some() {
                format!(
                    "Image exceeds the {} inline preview cap",
                    format_bytes(MAX_INLINE_IMAGE_BYTES)
                )
            } else {
                format!("{} decoded by Windows", ext.to_ascii_uppercase())
            };
            result.truncated = (t.width, t.height) != (t.src_width, t.src_height);
            result.message = if result.truncated || inline_mime.is_some() {
                Some(image_preview::downscale_message(&t, &reason))
            } else {
                None
            };
            result.image_src = Some(t.data_uri);
        }
        Err(err) => {
            result.truncated = true;
            result.message = Some(format!("No preview: {err:#}"));
        }
    }
    result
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
        let inner_ext = ext_of(raw_path);
        if let Some(format) = image_preview::classify_image_ext(&inner_ext) {
            let (bytes, total) =
                archive::read_archive_entry_bytes(raw_path, MAX_ARCHIVE_IMAGE_BYTES)?;
            if (bytes.len() as u64) < total {
                return Ok(PreviewResult {
                    path: raw_path.to_string(),
                    kind: "image".into(),
                    lines: None,
                    full_text: None,
                    truncated: true,
                    total_bytes: total,
                    image_src: None,
                    dims: Some(format!(
                        "{} · {}",
                        inner_ext.to_ascii_uppercase(),
                        format_bytes(total)
                    )),
                    archive_entries: None,
                    message: Some(format!(
                        "Archive image exceeds the {} in-memory preview limit",
                        format_bytes(MAX_ARCHIVE_IMAGE_BYTES as u64)
                    )),
                });
            }
            return Ok(build_image_preview(
                raw_path,
                &inner_ext,
                format,
                ImageSource::Bytes(&bytes),
                total,
            ));
        }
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
            "owl-remote-preview-{}.{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0),
            match ext_of(raw_path) {
                e if e.is_empty() => "tmp".to_string(),
                e => e,
            }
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

    if let Some(format) = image_preview::classify_image_ext(&ext) {
        return Ok(build_image_preview(
            display_path,
            &ext,
            format,
            ImageSource::File(path),
            total_bytes,
        ));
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image_preview::tests::write_test_png;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("owl-preview-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn small_png_is_inlined_verbatim_without_message() {
        let dir = temp_dir("small");
        let p = dir.join("small.png");
        fs::write(&p, write_test_png(40, 20, false)).unwrap();
        let r = read_preview(p.to_str().unwrap(), 256, false).unwrap();
        assert_eq!(r.kind, "image");
        assert!(r.image_src.unwrap().starts_with("data:image/png;base64,"));
        assert_eq!(r.dims.as_deref(), Some("40 × 20 px · PNG"));
        assert!(r.message.is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(windows)]
    #[test]
    fn png_over_inline_cap_is_downsampled_with_a_reason() {
        let dir = temp_dir("large");
        let p = dir.join("big.png");
        // Noise defeats deflate, so 2600x1000 RGB lands well above 6 MB.
        fs::write(&p, write_test_png(2600, 1000, true)).unwrap();
        assert!(fs::metadata(&p).unwrap().len() > MAX_INLINE_IMAGE_BYTES);
        let r = read_preview(p.to_str().unwrap(), 256, false).unwrap();
        assert_eq!(r.kind, "image");
        let src = r.image_src.expect("large image must still get a preview");
        assert!(src.starts_with("data:image/jpeg;base64,"));
        assert!(src.len() < MAX_INLINE_IMAGE_BYTES as usize);
        assert_eq!(r.dims.as_deref(), Some("2600 × 1000 px · PNG"));
        let msg = r.message.unwrap();
        assert!(msg.contains("inline preview cap"), "{msg}");
        assert!(msg.contains("2048×788"), "{msg}");
        assert!(r.truncated);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn undecodable_wic_only_format_reports_a_reason_instead_of_hex() {
        let dir = temp_dir("badtiff");
        let p = dir.join("broken.tiff");
        fs::write(&p, b"not really a tiff").unwrap();
        let r = read_preview(p.to_str().unwrap(), 256, false).unwrap();
        assert_eq!(r.kind, "image");
        assert!(r.image_src.is_none());
        assert!(r.message.unwrap().starts_with("No preview:"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn archive_image_entry_previews_as_an_image() {
        let dir = temp_dir("archive");
        let png = dir.join("pic.png");
        fs::write(&png, write_test_png(32, 16, false)).unwrap();
        let zip = dir.join("pics.zip");
        archive::pack_files(std::slice::from_ref(&png), &zip, "zip").unwrap();
        let url = archive::archive_url(&zip, "pic.png");
        let r = read_preview(&url, 256, false).unwrap();
        assert_eq!(r.kind, "image");
        assert!(r.image_src.unwrap().starts_with("data:image/png;base64,"));
        assert_eq!(r.dims.as_deref(), Some("32 × 16 px · PNG"));
        let _ = fs::remove_dir_all(dir);
    }
}
