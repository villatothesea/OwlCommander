//! Phase F preview helpers (no GPUI types; no new native media stacks).

use std::path::{Path, PathBuf};

pub const MAX_TEXT_BYTES: usize = 64 * 1024;
pub const MAX_SCAN_BYTES: usize = 8 * 1024 * 1024;
/// Soft cap for inline image decode / display in the preview pane.
pub const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
/// Max concurrent preview helper jobs (CLI raster / ffmpeg). Soft advisory.
#[allow(dead_code)]
pub const MAX_PREVIEW_JOBS: usize = 2;
/// Lines per “page” when seeking text previews with [ ].
pub const TEXT_PAGE_LINES: usize = 80;

/// True if file size exceeds image_bound (skip / placeholder).
pub fn image_exceeds_bound(path: &Path) -> bool {
    std::fs::metadata(path)
        .map(|m| m.len() > MAX_IMAGE_BYTES)
        .unwrap_or(false)
}

pub fn image_bound_message(path: &Path) -> String {
    let sz = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    format!(
        "image too large ({} > {}); inline decoding skipped. Use Open to view.",
        format_bytes(sz),
        format_bytes(MAX_IMAGE_BYTES)
    )
}

/// Slice text into a page window for seek.
pub fn text_page_slice(body: &str, page: u32) -> (String, u32) {
    let lines: Vec<&str> = body.lines().collect();
    let total_pages = lines.len().max(1).div_ceil(TEXT_PAGE_LINES) as u32;
    let page = page.clamp(1, total_pages.max(1));
    let start = ((page - 1) as usize) * TEXT_PAGE_LINES;
    let end = (start + TEXT_PAGE_LINES).min(lines.len());
    let chunk = lines[start..end].join("\n");
    (chunk, total_pages.max(1))
}

#[derive(Clone, Debug, Default)]
#[allow(dead_code)]
pub enum PreviewState {
    #[default]
    Idle,
    Hint(String),
    Loading {
        label: String,
    },
    Text {
        label: String,
        body: String,
        truncated: bool,
    },
    Image {
        label: String,
        path: PathBuf,
    },
    /// PDF / video / archive / font metadata panes share one render path.
    Summary {
        kind: &'static str,
        label: String,
        summary: String,
    },
    Unsupported {
        label: String,
        detail: String,
    },
    Error {
        label: String,
        message: String,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PreviewClass {
    Image,
    Text,
    Pdf,
    Video,
    Archive,
    Office,
    Font,
    Other,
}

pub fn classify_name(name: &str) -> PreviewClass {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "avif" | "bmp" | "dds" | "exr" | "gif" | "hdr" | "ico" | "jpeg" | "jpg" | "png" | "qoi"
        | "svg" | "tga" | "tif" | "tiff" | "webp" => PreviewClass::Image,
        "pdf" => PreviewClass::Pdf,
        "mp4" | "m4v" | "mov" | "webm" | "mkv" | "avi" | "wmv" | "mp3" | "wav" | "flac" | "aac"
        | "ogg" | "m4a" => PreviewClass::Video,
        "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "doc" | "xls" | "ppt" => {
            PreviewClass::Office
        }
        "zip" | "jar" | "apk" | "7z" | "rar" | "tar" | "gz" | "tgz" | "bz2" | "xz" => {
            PreviewClass::Archive
        }
        "ttf" | "otf" | "ttc" | "woff" | "woff2" => PreviewClass::Font,
        "txt" | "md" | "markdown" | "rs" | "toml" | "json" | "jsonc" | "csv" | "log" | "xml"
        | "html" | "htm" | "css" | "js" | "jsx" | "ts" | "tsx" | "py" | "ps1" | "bat" | "cmd"
        | "yml" | "yaml" | "ini" | "cfg" | "conf" | "c" | "h" | "cpp" | "hpp" | "cs" | "go"
        | "java" | "kt" | "swift" | "rb" | "php" | "sh" | "sql" | "gitignore" | "editorconfig" => {
            PreviewClass::Text
        }
        _ => PreviewClass::Other,
    }
}

pub fn is_markdown_name(name: &str) -> bool {
    matches!(
        Path::new(name)
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("md") | Some("markdown")
    )
}

pub fn read_text_preview(path: &Path, max_bytes: usize) -> Result<(String, bool), String> {
    use std::sync::Mutex;
    use std::time::SystemTime;
    struct Hit {
        path: PathBuf,
        mtime: Option<SystemTime>,
        max_bytes: usize,
        text: String,
        truncated: bool,
    }
    static LAST: Mutex<Option<Hit>> = Mutex::new(None);
    let mtime = std::fs::metadata(path).ok().and_then(|m| m.modified().ok());
    if let Ok(g) = LAST.lock() {
        if let Some(h) = g.as_ref() {
            if h.path == path && h.mtime == mtime && h.max_bytes == max_bytes {
                return Ok((h.text.clone(), h.truncated));
            }
        }
    }
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read: {e}"))?;
    let truncated = bytes.len() > max_bytes;
    let slice = if truncated {
        &bytes[..max_bytes]
    } else {
        bytes.as_slice()
    };
    let text = String::from_utf8_lossy(slice).into_owned();
    if let Ok(mut g) = LAST.lock() {
        *g = Some(Hit {
            path: path.to_path_buf(),
            mtime,
            max_bytes,
            text: text.clone(),
            truncated,
        });
    }
    Ok((text, truncated))
}

pub fn read_pdf_summary(path: &Path) -> Result<String, String> {
    let (buf, size, truncated) = read_prefix(path, MAX_SCAN_BYTES)?;
    if !buf.starts_with(b"%PDF-") {
        return Err("not a valid PDF (missing %PDF- header)".into());
    }
    let header = buf
        .get(5..8)
        .and_then(|b| std::str::from_utf8(b).ok())
        .unwrap_or("?");
    let latin = String::from_utf8_lossy(&buf);
    let mut lines = vec![
        format!("PDF - version ~{header}"),
        format!("Size: {}", format_bytes(size)),
    ];
    match count_pdf_pages(&latin) {
        Some(n) => lines.push(format!("pages (est.): {n}")),
        None => lines.push("pages (est.): could not parse reliably from catalog".into()),
    }
    if let Some(title) = find_pdf_info_string(&latin, "/Title") {
        lines.push(format!("Title: {title}"));
    }
    if let Some(author) = find_pdf_info_string(&latin, "/Author") {
        lines.push(format!("Author: {author}"));
    }
    if truncated {
        lines.push(format!(
            "(first {} scanned)",
            format_bytes(MAX_SCAN_BYTES as u64)
        ));
    }
    lines.push(String::new());
    lines.push("Enter / Open views it in the system reader.".into());
    Ok(lines.join("\n"))
}

/// PDF summary; when `thumb_ok` omit the no-render disclaimer.
pub fn read_pdf_summary_for_preview(path: &Path, thumb_ok: bool) -> Result<String, String> {
    let mut s = read_pdf_summary(path)?;
    if thumb_ok {
        s = s
            .lines()
            .filter(|l| !l.contains("first page not rendered") && !l.contains("page not rendered"))
            .collect::<Vec<_>>()
            .join("\n");
        if !s.contains("thumbnail") {
            s.push_str("\n\nSystem thumbnail preview shown.");
        }
    }
    if !(pdftoppm_available() || mutool_available()) {
        s.push_str(
            "

 Install Poppler (`pdftoppm`) or MuPDF (`mutool`) and add it to PATH; Yazi relies on external previewers too.",
        );
    }
    Ok(s)
}

pub fn read_video_summary(path: &Path) -> Result<String, String> {
    let (buf, size, _) = read_prefix(path, 64 * 1024)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("?")
        .to_ascii_lowercase();
    let kind = detect_media_container(&buf).unwrap_or("unknown/unrecognized container");
    let mut lines = vec![
        format!("media - .{ext}"),
        format!("container probe: {kind}"),
        format!("Size: {}", format_bytes(size)),
        String::new(),
        "Enter / Open plays it in the system player.".into(),
    ];
    let _ = &mut lines;
    Ok(lines.join("\n"))
}

pub fn read_video_summary_for_preview(path: &Path, thumb_ok: bool) -> Result<String, String> {
    let mut s = read_video_summary(path)?;
    if thumb_ok {
        s = s
            .lines()
            .filter(|l| !l.contains("first page") && !l.contains("not decoded"))
            .collect::<Vec<_>>()
            .join("\n");
        if !s.contains("thumbnail") {
            s.push_str("\n\nSystem thumbnail preview shown.");
        }
    }
    if !ffmpeg_available() {
        s.push_str(
            "

 Install `ffmpeg` and add it to PATH for frame-grab previews.",
        );
    }
    Ok(s)
}

/// Archive preview: header summary + up to ~100 internal paths (ZIP).
pub fn read_archive_tree(path: &Path) -> Result<(String, Vec<String>), String> {
    let (buf, size, truncated) = read_prefix(path, MAX_SCAN_BYTES)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("?")
        .to_ascii_lowercase();
    let mut header = vec![
        format!("archive - .{ext}"),
        format!("Size: {}", format_bytes(size)),
    ];
    let mut entries = Vec::new();
    if buf.starts_with(b"PK\x03\x04")
        || buf.starts_with(b"PK\x05\x06")
        || buf.starts_with(b"PK\x07\x08")
    {
        let (count, names) = scan_zip_central_directory(&buf);
        header.push("format: ZIP family (jar/apk etc.)".to_string());
        header.push(format!("central directory entries (scanned): {count}"));
        let shown = names.len();
        if count > shown {
            header.push(format!("showing first {shown} of ~{count} entries"));
        }
        entries = names;
    } else if buf.starts_with(b"7z\xBC\xAF\x27\x1C") {
        header.push("format: 7z".into());
        header.push("(7z listing needs a dedicated parser; metadata only)".into());
    } else if buf.starts_with(b"Rar!\x1A\x07") {
        header.push("format: RAR".into());
        header.push("(RAR listing needs a dedicated parser; metadata only)".into());
    } else if buf.len() >= 262 && &buf[257..262] == b"ustar" {
        header.push("format: tar".into());
        header.push("(full tar listing deferred; metadata only)".into());
    } else if buf.starts_with(&[0x1f, 0x8b]) {
        header.push("format: gzip".into());
    } else {
        header.push("format: not recognized from header (can still open with system)".into());
    }
    if truncated {
        header.push(format!(
            "(first {} scanned)",
            format_bytes(MAX_SCAN_BYTES as u64)
        ));
    }
    header.push(String::new());
    header.push("Enter / Open hands off to the system association.".into());
    Ok((header.join("\n"), entries))
}

#[allow(dead_code)]
pub fn read_archive_summary(path: &Path) -> Result<String, String> {
    let (header, entries) = read_archive_tree(path)?;
    if entries.is_empty() {
        return Ok(header);
    }
    let mut lines = vec![header, String::new(), "-- Contents --".into()];
    for name in entries {
        lines.push(name);
    }
    Ok(lines.join("\n"))
}

fn read_prefix(path: &Path, max_bytes: usize) -> Result<(Vec<u8>, u64, bool), String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("cannot read: {e}"))?;
    let size = meta.len();
    if size == 0 {
        return Err("empty file".into());
    }
    let to_read = (size as usize).min(max_bytes);
    let mut file = std::fs::File::open(path).map_err(|e| format!("cannot open: {e}"))?;
    use std::io::Read as _;
    let mut buf = vec![0u8; to_read];
    let n = file.read(&mut buf).map_err(|e| format!("cannot read: {e}"))?;
    buf.truncate(n);
    Ok((buf, size, size as usize > max_bytes))
}

fn format_bytes(n: u64) -> String {
    const KB: u64 = 1024;
    const MB: u64 = 1024 * KB;
    if n >= MB {
        format!("{:.1} MB", n as f64 / MB as f64)
    } else if n >= KB {
        format!("{:.1} KB", n as f64 / KB as f64)
    } else {
        format!("{n} B")
    }
}

fn detect_media_container(buf: &[u8]) -> Option<&'static str> {
    if buf.len() >= 12 && &buf[4..8] == b"ftyp" {
        return Some("ISO BMFF (mp4/mov/m4a etc.)");
    }
    if buf.starts_with(b"RIFF") && buf.len() >= 12 && &buf[8..12] == b"AVI " {
        return Some("AVI");
    }
    if buf.starts_with(b"RIFF") && buf.len() >= 12 && &buf[8..12] == b"WAVE" {
        return Some("WAV");
    }
    if buf.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        return Some("Matroska/WebM (EBML)");
    }
    if buf.starts_with(b"ID3") || (buf.len() >= 2 && buf[0] == 0xff && (buf[1] & 0xe0) == 0xe0) {
        return Some("MPEG audio (mp3)");
    }
    if buf.starts_with(b"fLaC") {
        return Some("FLAC");
    }
    if buf.starts_with(b"OggS") {
        return Some("Ogg");
    }
    None
}

fn scan_zip_central_directory(buf: &[u8]) -> (usize, Vec<String>) {
    let mut count = 0usize;
    let mut names = Vec::new();
    let mut i = 0usize;
    while i + 46 <= buf.len() {
        if &buf[i..i + 4] != b"PK\x01\x02" {
            i += 1;
            continue;
        }
        let name_len = u16::from_le_bytes([buf[i + 28], buf[i + 29]]) as usize;
        let extra_len = u16::from_le_bytes([buf[i + 30], buf[i + 31]]) as usize;
        let comment_len = u16::from_le_bytes([buf[i + 32], buf[i + 33]]) as usize;
        let name_start = i + 46;
        let name_end = name_start + name_len;
        if name_end > buf.len() {
            break;
        }
        count += 1;
        if names.len() < 100 {
            let name = String::from_utf8_lossy(&buf[name_start..name_end]).into_owned();
            if !name.is_empty() {
                names.push(name);
            }
        }
        i = name_end + extra_len + comment_len;
    }
    // Local headers fallback when central directory was beyond the scanned prefix.
    if count == 0 {
        i = 0;
        while i + 30 <= buf.len() {
            if &buf[i..i + 4] != b"PK\x03\x04" {
                i += 1;
                continue;
            }
            let name_len = u16::from_le_bytes([buf[i + 26], buf[i + 27]]) as usize;
            let extra_len = u16::from_le_bytes([buf[i + 28], buf[i + 29]]) as usize;
            let name_start = i + 30;
            let name_end = name_start + name_len;
            if name_end > buf.len() {
                break;
            }
            count += 1;
            if names.len() < 100 {
                let name = String::from_utf8_lossy(&buf[name_start..name_end]).into_owned();
                if !name.is_empty() {
                    names.push(name);
                }
            }
            i = name_end + extra_len;
        }
    }
    (count, names)
}

fn count_pdf_pages(latin: &str) -> Option<u32> {
    let mut best = None;
    for (idx, _) in latin.match_indices("/Type") {
        let window = latin.get(idx..idx.saturating_add(120)).unwrap_or("");
        let is_pages = window.contains("/Type/Pages") || window.contains("/Type /Pages");
        if !is_pages {
            continue;
        }
        if let Some(count) = extract_count_near(window) {
            best = Some(best.map_or(count, |b: u32| b.max(count)));
        }
    }
    best
}

fn extract_count_near(window: &str) -> Option<u32> {
    let idx = window.find("/Count")?;
    let rest = window.get(idx + "/Count".len()..)?;
    let digits: String = rest
        .chars()
        .skip_while(|c| c.is_whitespace())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

fn find_pdf_info_string(latin: &str, key: &str) -> Option<String> {
    let idx = latin.find(key)?;
    let rest = latin.get(idx + key.len()..)?.trim_start();
    let rest = rest.strip_prefix('(')?;
    let mut out = String::new();
    let mut chars = rest.chars();
    while let Some(c) = chars.next() {
        match c {
            ')' => break,
            '\\' => {
                if let Some(n) = chars.next() {
                    out.push(n);
                }
            }
            c => out.push(c),
        }
    }
    let out = out.trim();
    if out.is_empty() {
        None
    } else {
        Some(out.chars().take(120).collect())
    }
}

pub fn read_office_summary(path: &Path) -> Result<String, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("?")
        .to_ascii_lowercase();
    let meta = std::fs::metadata(path).map_err(|e| format!("cannot read: {e}"))?;
    let size = meta.len();

    // Legacy binary Office (doc/xls/ppt) — no OOXML ZIP.
    if matches!(ext.as_str(), "doc" | "xls" | "ppt") {
        return Ok(format!(
            "Office - legacy binary (.{ext})\nSize: {}\n\nMetadata preview only; no text extraction.\nEnter / double-click opens it with the system app.",
            format_bytes(size)
        ));
    }

    let (buf, _size, truncated) = read_prefix(path, MAX_SCAN_BYTES)?;
    let is_zip = buf.starts_with(b"PK\x03\x04")
        || buf.starts_with(b"PK\x05\x06")
        || buf.starts_with(b"PK\x07\x08");
    let (_count, names) = if is_zip {
        scan_zip_central_directory(&buf)
    } else {
        (0, Vec::new())
    };

    let kind = match ext.as_str() {
        "docx" | "odt" => "Word / document",
        "xlsx" | "ods" => "Excel / spreadsheet",
        "pptx" | "odp" => "PowerPoint / presentation",
        _ => "Office",
    };

    let mut lines = vec![
        format!("Office · {kind} (.{ext})"),
        format!("Size: {}", format_bytes(size)),
    ];
    if is_zip {
        lines.push("container: OOXML / ODF (ZIP)".into());
    } else {
        lines.push("container: not recognized as ZIP (can still open with system)".into());
    }

    match ext.as_str() {
        "docx" | "odt" => match extract_docx_plain_preview(path) {
            Ok((text, note)) => {
                lines.push(String::new());
                lines.push("-- Text preview --".into());
                if !note.is_empty() {
                    lines.push(note);
                }
                lines.push(text);
            }
            Err(e) => {
                lines.push(format!("text preview: {e}"));
                if names
                    .iter()
                    .any(|n| n.contains("word/document.xml") || n.contains("content.xml"))
                {
                    lines.push(
                        "(document XML parts detected; without zip/flate2, DEFLATE entries cannot be extracted)".into(),
                    );
                }
            }
        },
        "xlsx" | "ods" => {
            let sheets: Vec<_> = names
                .iter()
                .filter(|n| {
                    let l = n.to_ascii_lowercase();
                    l.contains("xl/worksheets/sheet")
                        || l.contains("content.xml")
                        || l.contains("styles.xml")
                })
                .cloned()
                .collect();
            let sheet_count = names
                .iter()
                .filter(|n| {
                    let l = n.to_ascii_lowercase();
                    l.contains("xl/worksheets/sheet") && l.ends_with(".xml")
                })
                .count();
            if sheet_count > 0 {
                lines.push(format!("worksheets (scanned): {sheet_count}"));
            }
            if !sheets.is_empty() {
                lines.push("sample parts:".into());
                for n in sheets.into_iter().take(8) {
                    lines.push(format!("  - {n}"));
                }
            }
            lines.push(String::new());
            lines.push("cell text not rendered; this is a structure/metadata preview.".into());
        }
        "pptx" | "odp" => {
            let slide_count = names
                .iter()
                .filter(|n| {
                    let l = n.to_ascii_lowercase();
                    (l.contains("ppt/slides/slide") || l.contains("slides/slide"))
                        && l.ends_with(".xml")
                })
                .count();
            if slide_count > 0 {
                lines.push(format!("slides (scanned): {slide_count}"));
            } else if !names.is_empty() {
                lines.push("slides: could not count reliably from central directory".into());
            }
            let samples: Vec<_> = names
                .iter()
                .filter(|n| n.to_ascii_lowercase().contains("slide"))
                .take(6)
                .cloned()
                .collect();
            if !samples.is_empty() {
                lines.push("sample parts:".into());
                for n in samples {
                    lines.push(format!("  - {n}"));
                }
            }
            lines.push(String::new());
            lines.push("slide content not rendered; this is a structure/metadata preview.".into());
        }
        _ => {}
    }

    if truncated {
        lines.push(format!(
            "(first {} scanned)",
            format_bytes(MAX_SCAN_BYTES as u64)
        ));
    }
    lines.push(String::new());
    lines.push("text/metadata preview. Enter / double-click opens with the system app.".into());
    Ok(lines.join("\n"))
}

/// Best-effort: ZIP local-file extract for stored (method 0) `word/document.xml`, strip tags.
/// No `zip`/`flate2` crate in example-dock — DEFLATE entries return an error note.
fn extract_docx_plain_preview(path: &Path) -> Result<(String, String), String> {
    let target_names = ["word/document.xml", "content.xml"];
    let data = std::fs::read(path).map_err(|e| format!("cannot read: {e}"))?;
    let mut i = 0usize;
    while i + 30 <= data.len() {
        if &data[i..i + 4] != b"PK\x03\x04" {
            i += 1;
            continue;
        }
        let method = u16::from_le_bytes([data[i + 8], data[i + 9]]);
        let comp_size =
            u32::from_le_bytes([data[i + 18], data[i + 19], data[i + 20], data[i + 21]]) as usize;
        let name_len = u16::from_le_bytes([data[i + 26], data[i + 27]]) as usize;
        let extra_len = u16::from_le_bytes([data[i + 28], data[i + 29]]) as usize;
        let name_start = i + 30;
        let name_end = name_start + name_len;
        if name_end > data.len() {
            break;
        }
        let name = String::from_utf8_lossy(&data[name_start..name_end]).into_owned();
        let data_start = name_end + extra_len;
        let data_end = data_start.saturating_add(comp_size);
        if data_end > data.len() {
            // Likely data descriptor / unknown size — stop walking blindly.
            break;
        }
        let matched = target_names.iter().any(|t| name == *t || name.ends_with(t));
        if matched {
            if method == 0 {
                let xml = String::from_utf8_lossy(&data[data_start..data_end]);
                let plain = strip_xml_to_text(&xml);
                let max = 4 * 1024;
                let truncated = plain.len() > max;
                let body = if truncated {
                    format!("{}…", &plain[..max])
                } else {
                    plain
                };
                let note = if truncated {
                    "(truncated to ~4KB)".into()
                } else {
                    String::new()
                };
                return Ok((body, note));
            } else if method == 8 {
                return Err(
                    "document.xml is DEFLATE-compressed; example-dock does not depend on zip/flate2, cannot inflate text"
                        .into(),
                );
            } else {
                return Err(format!("unsupported ZIP compression method: {method}"));
            }
        }
        // Advance: local header + name + extra + data (stored/deflate payload).
        i = data_end;
    }
    Err("word/document.xml not found in the ZIP local header (central directory may be at EOF beyond the scanned prefix)".into())
}

fn strip_xml_to_text(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len().min(8 * 1024));
    let mut in_tag = false;
    let mut last_space = true;
    for c in xml.chars() {
        match c {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                // Word uses </w:p> etc. — insert paragraph break hint.
                if !last_space {
                    out.push('\n');
                    last_space = true;
                }
            }
            _ if in_tag => {}
            '&' => {
                // leave entities roughly; decode a few common ones below via replace pass
                out.push('&');
                last_space = false;
            }
            c if c.is_whitespace() => {
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            c => {
                out.push(c);
                last_space = false;
            }
        }
        if out.len() > 6 * 1024 {
            break;
        }
    }
    let out = out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'");
    // Collapse excessive blank lines
    let mut cleaned = String::new();
    let mut blank = 0;
    for line in out.lines() {
        let t = line.trim();
        if t.is_empty() {
            blank += 1;
            if blank <= 1 {
                cleaned.push('\n');
            }
        } else {
            blank = 0;
            cleaned.push_str(t);
            cleaned.push('\n');
        }
    }
    cleaned.trim().to_string()
}

pub fn read_font_summary(path: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("?")
        .to_ascii_lowercase();
    let mut lines = vec![format!("font - .{ext} - {}", format_bytes(meta.len()))];
    if let Some(name) = peek_ttf_family_name(path) {
        lines.push(format!("family name (heuristic): {name}"));
    } else {
        lines.push("family name: could not parse name table (not TTF/OTF or corrupt)".into());
    }
    lines.push("sample: ABCDEFG abcdefg 0123456789 AaBb".into());
    lines.push("(full glyph rasterization deferred; Open hands off to the system font viewer)".into());
    Ok(lines.join("\n"))
}

/// Best-effort NameID=1 (Font Family) from TTF/OTF name table.
fn peek_ttf_family_name(path: &Path) -> Option<String> {
    let data = std::fs::read(path).ok()?;
    if data.len() < 12 {
        return None;
    }
    let tag = &data[0..4];
    if tag != b"\x00\x01\x00\x00" && tag != b"OTTO" && tag != b"true" && tag != b"ttcf" {
        // also allow 'typ1' etc — still try scanning
    }
    // Scan for 'name' table tag
    let num_tables = u16::from_be_bytes([data[4], data[5]]) as usize;
    let mut name_off = None;
    let mut name_len = 0usize;
    let mut pos = 12usize;
    for _ in 0..num_tables.min(64) {
        if pos + 16 > data.len() {
            break;
        }
        let t = &data[pos..pos + 4];
        let off = u32::from_be_bytes([data[pos + 8], data[pos + 9], data[pos + 10], data[pos + 11]])
            as usize;
        let len = u32::from_be_bytes([
            data[pos + 12],
            data[pos + 13],
            data[pos + 14],
            data[pos + 15],
        ]) as usize;
        if t == b"name" {
            name_off = Some(off);
            name_len = len;
            break;
        }
        pos += 16;
    }
    let off = name_off?;
    if off + 6 > data.len() {
        return None;
    }
    let count = u16::from_be_bytes([data[off + 2], data[off + 3]]) as usize;
    let string_off = u16::from_be_bytes([data[off + 4], data[off + 5]]) as usize;
    let mut rec = off + 6;
    for _ in 0..count.min(128) {
        if rec + 12 > data.len() {
            break;
        }
        let platform = u16::from_be_bytes([data[rec], data[rec + 1]]);
        let name_id = u16::from_be_bytes([data[rec + 6], data[rec + 7]]);
        let length = u16::from_be_bytes([data[rec + 8], data[rec + 9]]) as usize;
        let so = u16::from_be_bytes([data[rec + 10], data[rec + 11]]) as usize;
        rec += 12;
        if name_id != 1 {
            continue;
        }
        let start = off + string_off + so;
        let end = start.saturating_add(length);
        if end > data.len() || end > off + name_len {
            continue;
        }
        let raw = &data[start..end];
        if platform == 3 || platform == 0 {
            // UTF-16BE
            if raw.len() >= 2 && raw.len() % 2 == 0 {
                let mut u16s = Vec::with_capacity(raw.len() / 2);
                for c in raw.chunks(2) {
                    u16s.push(u16::from_be_bytes([c[0], c[1]]));
                }
                let s = String::from_utf16_lossy(&u16s).trim().to_string();
                if !s.is_empty() {
                    return Some(s);
                }
            }
        } else if platform == 1 {
            let s = String::from_utf8_lossy(raw).trim().to_string();
            if !s.is_empty() {
                return Some(s);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;

    #[test]
    fn classifies_media_and_archives() {
        assert_eq!(classify_name("a.PDF"), PreviewClass::Pdf);
        assert_eq!(classify_name("clip.mp4"), PreviewClass::Video);
        assert_eq!(classify_name("pack.ZIP"), PreviewClass::Archive);
        assert_eq!(classify_name("notes.md"), PreviewClass::Text);
        assert!(is_markdown_name("notes.md"));
        assert!(is_markdown_name("README.MARKDOWN"));
        assert!(!is_markdown_name("notes.txt"));
        assert_eq!(classify_name("report.DOCX"), PreviewClass::Office);
        assert_eq!(classify_name("sheet.xlsx"), PreviewClass::Office);
    }

    #[test]
    fn zip_summary_lists_local_names() {
        let dir = std::env::temp_dir().join(format!("duckcommander-zip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("demo.zip");
        // Minimal local-file ZIP with one entry named hello.txt
        let name = b"hello.txt";
        let data = b"hi";
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"PK\x03\x04");
        bytes.extend_from_slice(&[20, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // ver/flag/method/time/date
        bytes.extend_from_slice(&[0, 0, 0, 0]); // crc
        bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&(name.len() as u16).to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(name);
        bytes.extend_from_slice(data);
        fs::write(&path, bytes).unwrap();
        let summary = read_archive_summary(&path).unwrap();
        assert!(summary.contains("ZIP"), "{summary}");
        assert!(summary.contains("hello.txt"), "{summary}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pdf_summary_reads_count_and_title() {
        let dir = std::env::temp_dir().join(format!("duckcommander-pdf2-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.pdf");
        let mut f = fs::File::create(&path).unwrap();
        write!(
            f,
            "%PDF-1.4\n\
             1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n\
             2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n\
             3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] >>endobj\n\
             4 0 obj<< /Title (DuckCommander Sample) /Author (Villa) >>endobj\n\
             trailer<< /Root 1 0 R /Info 4 0 R >>\n\
             %%EOF\n"
        )
        .unwrap();
        let summary = read_pdf_summary(&path).unwrap();
        assert!(summary.contains("pages (est.): 1"), "{summary}");
        assert!(summary.contains("DuckCommander Sample"), "{summary}");
        let _ = fs::remove_dir_all(&dir);
    }
}

// ——— PDF page / video frame via external CLI (optional) ———

use std::process::Command;

fn which_cmd(cmd: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let cand = dir.join(cmd);
        if cand.is_file() {
            return Some(cand);
        }
        let cand_exe = dir.join(format!("{cmd}.exe"));
        if cand_exe.is_file() {
            return Some(cand_exe);
        }
    }
    None
}

pub fn pdftoppm_available() -> bool {
    which_cmd("pdftoppm").is_some()
}

pub fn mutool_available() -> bool {
    which_cmd("mutool").is_some()
}

pub fn ffmpeg_available() -> bool {
    which_cmd("ffmpeg").is_some()
}

fn media_cache_dir() -> PathBuf {
    let dir = std::env::temp_dir().join("duckcommander-media-preview");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn file_mtime_secs(path: &Path) -> u64 {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn cache_png_path(kind: &str, path: &Path, page_or_secs: u32) -> PathBuf {
    let mt = file_mtime_secs(path);
    let _key = format!(
        "{}-{}-{}-{mt}",
        kind,
        path.to_string_lossy()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .take(80)
            .collect::<String>(),
        page_or_secs
    );
    // Short hash-ish mix to avoid collisions
    let mut h: u64 = 0xcbf29ce484222325;
    for b in path.to_string_lossy().as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h ^= mt;
    h ^= page_or_secs as u64;
    media_cache_dir().join(format!("{kind}-{h:016x}-{page_or_secs}.png"))
}

/// Estimate PDF page count (reuse scanner).
pub fn pdf_page_count(path: &Path) -> Option<u32> {
    let (buf, _, _) = read_prefix(path, MAX_SCAN_BYTES).ok()?;
    let latin = String::from_utf8_lossy(&buf);
    count_pdf_pages(&latin)
}

/// Render PDF page N (1-based) to cached PNG via pdftoppm or mutool.
/// Falls back to Err so caller can use shell thumb for page 1.
pub fn render_pdf_page(path: &Path, page: u32) -> Result<PathBuf, String> {
    let page = page.max(1);
    let out = cache_png_path("pdf", path, page);
    if out.is_file() {
        return Ok(out);
    }
    if let Some(_bin) = which_cmd("pdftoppm") {
        // pdftoppm writes out-1.png when given -singlefile or prefix
        let prefix = out.with_extension("");
        let status = crate::win_spawn::quiet(
            Command::new("pdftoppm")
                .args([
                    "-f",
                    &page.to_string(),
                    "-l",
                    &page.to_string(),
                    "-png",
                    "-singlefile",
                    "-r",
                    "110",
                ])
                .arg(path)
                .arg(&prefix),
        )
        .status()
        .map_err(|e| format!("pdftoppm: {e}"))?;
        // -singlefile → prefix.png
        let produced = prefix.with_extension("png");
        if status.success() && produced.is_file() {
            if produced != out {
                let _ = std::fs::rename(&produced, &out).or_else(|_| {
                    std::fs::copy(&produced, &out)
                        .map(|_| ())
                        .map_err(|e| e.to_string())
                });
            }
            if out.is_file() {
                return Ok(out);
            }
        }
    }
    if let Some(_bin) = which_cmd("mutool") {
        let status = crate::win_spawn::quiet(
            Command::new("mutool")
                .args(["draw", "-o"])
                .arg(&out)
                .args(["-r", "110", "-F", "png"])
                .arg(path)
                .arg(page.to_string()),
        )
        .status()
        .map_err(|e| format!("mutool: {e}"))?;
        if status.success() && out.is_file() {
            return Ok(out);
        }
    }
    Err(if pdftoppm_available() || mutool_available() {
        "PDF page render failed".into()
    } else {
        "Install Poppler (pdftoppm) or MuPDF (mutool) and add to PATH; Yazi relies on external previewers too. Only page 1 falls back to the system thumbnail.".into()
    })
}

/// Extract a video frame at `secs` via ffmpeg → cached PNG.
pub fn render_video_frame(path: &Path, secs: u32) -> Result<PathBuf, String> {
    let out = cache_png_path("vid", path, secs);
    if out.is_file() {
        return Ok(out);
    }
    if which_cmd("ffmpeg").is_none() {
        return Err("Install ffmpeg and add it to PATH for frame-grab previews; falling back to system thumbnail.".into());
    }
    let ss = format!(
        "{:02}:{:02}:{:02}",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60
    );
    let status = crate::win_spawn::quiet(
        Command::new("ffmpeg")
            .args(["-y", "-ss", &ss, "-i"])
            .arg(path)
            .args(["-vframes", "1", "-q:v", "2"])
            .arg(&out),
    )
    .status()
    .map_err(|e| format!("ffmpeg: {e}"))?;
    if status.success() && out.is_file() {
        Ok(out)
    } else {
        Err("ffmpeg frame grab failed".into())
    }
}

/// Prefer CLI render; else None (caller uses shell thumb).
pub fn pdf_preview_image(path: &Path, page: u32) -> (Option<PathBuf>, String) {
    match render_pdf_page(path, page) {
        Ok(p) => (Some(p), format!("page {page}")),
        Err(e) => {
            if page <= 1 {
                (None, e)
            } else {
                (None, e)
            }
        }
    }
}

pub fn video_preview_image(path: &Path, secs: u32) -> (Option<PathBuf>, String) {
    match render_video_frame(path, secs) {
        Ok(p) => (Some(p), format!("time {secs}s")),
        Err(e) => (None, e),
    }
}
