//! Phase F preview helpers (no GPUI types; no new native media stacks).

use std::path::{Path, PathBuf};

pub const MAX_TEXT_BYTES: usize = 64 * 1024;
pub const MAX_SCAN_BYTES: usize = 8 * 1024 * 1024;

#[derive(Clone, Debug, Default)]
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
        "zip" | "jar" | "apk" | "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp" | "7z" | "rar"
        | "tar" | "gz" | "tgz" | "bz2" | "xz" => PreviewClass::Archive,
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

pub fn read_text_preview(path: &Path, max_bytes: usize) -> Result<(String, bool), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read: {e}"))?;
    let truncated = bytes.len() > max_bytes;
    let slice = if truncated {
        &bytes[..max_bytes]
    } else {
        bytes.as_slice()
    };
    Ok((String::from_utf8_lossy(slice).into_owned(), truncated))
}

pub fn read_pdf_summary(path: &Path) -> Result<String, String> {
    let (buf, size, truncated) = read_prefix(path, MAX_SCAN_BYTES)?;
    if !buf.starts_with(b"%PDF-") {
        return Err("Not a valid PDF (missing %PDF- header)".into());
    }
    let header = buf
        .get(5..8)
        .and_then(|b| std::str::from_utf8(b).ok())
        .unwrap_or("?");
    let latin = String::from_utf8_lossy(&buf);
    let mut lines = vec![
        format!("PDF · approx. version {header}"),
        format!("Size: {}", format_bytes(size)),
    ];
    match count_pdf_pages(&latin) {
        Some(n) => lines.push(format!("Pages (est.): {n}")),
        None => lines.push("Pages (est.): cannot be reliably parsed from catalog objects".into()),
    }
    if let Some(title) = find_pdf_info_string(&latin, "/Title") {
        lines.push(format!("Title: {title}"));
    }
    if let Some(author) = find_pdf_info_string(&latin, "/Author") {
        lines.push(format!("Author: {author}"));
    }
    if truncated {
        lines.push(format!(
            "(only the first {} scanned)",
            format_bytes(MAX_SCAN_BYTES as u64)
        ));
    }
    lines.push(String::new());
    lines.push(
        "This version does not rasterize pages. Enter / Open views it in the system reader.".into(),
    );
    Ok(lines.join("\n"))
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
        format!("Media · extension .{ext}"),
        format!("Container probe: {kind}"),
        format!("Size: {}", format_bytes(size)),
        String::new(),
        "This version does not decode video/audio. Enter / Open plays it in the system player."
            .into(),
    ];
    let _ = &mut lines;
    Ok(lines.join("\n"))
}

pub fn read_archive_summary(path: &Path) -> Result<String, String> {
    let (buf, size, truncated) = read_prefix(path, MAX_SCAN_BYTES)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("?")
        .to_ascii_lowercase();
    let mut lines = vec![
        format!("Archive · .{ext}"),
        format!("Size: {}", format_bytes(size)),
    ];
    if buf.starts_with(b"PK\x03\x04")
        || buf.starts_with(b"PK\x05\x06")
        || buf.starts_with(b"PK\x07\x08")
    {
        let (count, names) = scan_zip_central_directory(&buf);
        lines.push("Format: ZIP family (incl. jar/docx etc.)".to_string());
        lines.push(format!("Central-directory entries (scanned): {count}"));
        if !names.is_empty() {
            lines.push("Sample entries:".into());
            for name in names {
                lines.push(format!("  - {name}"));
            }
        }
    } else if buf.starts_with(b"7z\xBC\xAF\x27\x1C") {
        lines.push("Format: 7z".into());
    } else if buf.starts_with(b"Rar!\x1A\x07") {
        lines.push("Format: RAR".into());
    } else if buf.len() >= 262 && &buf[257..262] == b"ustar" {
        lines.push("Format: tar".into());
    } else if buf.starts_with(&[0x1f, 0x8b]) {
        lines.push("Format: gzip".into());
    } else {
        lines.push("Format: unrecognized from the header (system open still works)".into());
    }
    if truncated {
        lines.push(format!(
            "(only the first {} scanned)",
            format_bytes(MAX_SCAN_BYTES as u64)
        ));
    }
    lines.push(String::new());
    lines.push("This version neither lists the full tree nor extracts. Enter / Open hands it to the associated program.".into());
    Ok(lines.join("\n"))
}

fn read_prefix(path: &Path, max_bytes: usize) -> Result<(Vec<u8>, u64, bool), String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("cannot read: {e}"))?;
    let size = meta.len();
    if size == 0 {
        return Err("Empty file".into());
    }
    let to_read = (size as usize).min(max_bytes);
    let mut file = std::fs::File::open(path).map_err(|e| format!("cannot open: {e}"))?;
    use std::io::Read as _;
    let mut buf = vec![0u8; to_read];
    let n = file
        .read(&mut buf)
        .map_err(|e| format!("cannot read: {e}"))?;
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
        if names.len() < 8 {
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
            if names.len() < 8 {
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

pub fn read_font_summary(path: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("?")
        .to_ascii_lowercase();
    Ok(format!(
        "Font · .{ext} · {} bytes\n(glyph rasterization deferred; Open hands it to the system preview)",
        meta.len()
    ))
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
    }

    #[test]
    fn zip_summary_lists_local_names() {
        let dir = std::env::temp_dir().join(format!("yazigpui-zip-{}", std::process::id()));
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
        let dir = std::env::temp_dir().join(format!("yazigpui-pdf2-{}", std::process::id()));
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
             4 0 obj<< /Title (YaziGPUI Sample) /Author (Villa) >>endobj\n\
             trailer<< /Root 1 0 R /Info 4 0 R >>\n\
             %%EOF\n"
        )
        .unwrap();
        let summary = read_pdf_summary(&path).unwrap();
        assert!(summary.contains("Pages (est.): 1"), "{summary}");
        assert!(summary.contains("YaziGPUI Sample"), "{summary}");
        let _ = fs::remove_dir_all(&dir);
    }
}
