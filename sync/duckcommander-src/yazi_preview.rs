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
        "avif" | "bmp" | "dds" | "exr" | "gif" | "hdr" | "ico" | "jpeg" | "jpg" | "png"
        | "qoi" | "svg" | "tga" | "tif" | "tiff" | "webp" => PreviewClass::Image,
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

pub fn read_text_preview(path: &Path, max_bytes: usize) -> Result<(String, bool), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("无法读取：{e}"))?;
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
        return Err("不是有效的 PDF（缺少 %PDF- 头）".into());
    }
    let header = buf
        .get(5..8)
        .and_then(|b| std::str::from_utf8(b).ok())
        .unwrap_or("?");
    let latin = String::from_utf8_lossy(&buf);
    let mut lines = vec![
        format!("PDF · 版本约 {header}"),
        format!("大小：{}", format_bytes(size)),
    ];
    match count_pdf_pages(&latin) {
        Some(n) => lines.push(format!("页数（估算）：{n}")),
        None => lines.push("页数（估算）：未能从目录对象可靠解析".into()),
    }
    if let Some(title) = find_pdf_info_string(&latin, "/Title") {
        lines.push(format!("标题：{title}"));
    }
    if let Some(author) = find_pdf_info_string(&latin, "/Author") {
        lines.push(format!("作者：{author}"));
    }
    if truncated {
        lines.push(format!("（仅扫描前 {}）", format_bytes(MAX_SCAN_BYTES as u64)));
    }
    lines.push(String::new());
    lines.push("Enter /「打开」可用系统阅读器查看。".into());
    Ok(lines.join("\n"))
}

/// PDF summary; when `thumb_ok` omit the no-render disclaimer.
pub fn read_pdf_summary_for_preview(path: &Path, thumb_ok: bool) -> Result<String, String> {
    let mut s = read_pdf_summary(path)?;
    if thumb_ok {
        s = s
            .lines()
            .filter(|l| !l.contains("首版不渲染") && !l.contains("不渲染页面"))
            .collect::<Vec<_>>()
            .join("\n");
        if !s.contains("缩略图") {
            s.push_str("\n\n已显示系统缩略图预览。");
        }
    }
    if !(pdftoppm_available() || mutool_available()) {
        s.push_str(
            "

需要安装 Poppler（`pdftoppm`）或 MuPDF（`mutool`）并加入 PATH；Yazi 同样依赖外部预览器。",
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
    let kind = detect_media_container(&buf).unwrap_or("未知/未识别容器");
    let mut lines = vec![
        format!("媒体 · 扩展名 .{ext}"),
        format!("容器探测：{kind}"),
        format!("大小：{}", format_bytes(size)),
        String::new(),
        "Enter /「打开」可用系统播放器查看。".into(),
    ];
    let _ = &mut lines;
    Ok(lines.join("\n"))
}

pub fn read_video_summary_for_preview(path: &Path, thumb_ok: bool) -> Result<String, String> {
    let mut s = read_video_summary(path)?;
    if thumb_ok {
        s = s
            .lines()
            .filter(|l| !l.contains("首版不") && !l.contains("不解码"))
            .collect::<Vec<_>>()
            .join("\n");
        if !s.contains("缩略图") {
            s.push_str("\n\n已显示系统缩略图预览。");
        }
    }
    if !ffmpeg_available() {
        s.push_str("

需要安装 `ffmpeg` 并加入 PATH 才能抽帧预览。");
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
        format!("归档 · .{ext}"),
        format!("大小：{}", format_bytes(size)),
    ];
    let mut entries = Vec::new();
    if buf.starts_with(b"PK\x03\x04") || buf.starts_with(b"PK\x05\x06") || buf.starts_with(b"PK\x07\x08")
    {
        let (count, names) = scan_zip_central_directory(&buf);
        header.push("格式：ZIP 族（jar/apk 等）".to_string());
        header.push(format!("中央目录条目（扫描到）：{count}"));
        let shown = names.len();
        if count > shown {
            header.push(format!("下列显示前 {shown} 项（共约 {count}）"));
        }
        entries = names;
    } else if buf.starts_with(b"7z\xBC\xAF\x27\x1C") {
        header.push("格式：7z".into());
        header.push("（7z 内部目录需专用解析；当前仅元数据）".into());
    } else if buf.starts_with(b"Rar!\x1A\x07") {
        header.push("格式：RAR".into());
        header.push("（RAR 内部目录需专用解析；当前仅元数据）".into());
    } else if buf.len() >= 262 && &buf[257..262] == b"ustar" {
        header.push("格式：tar".into());
        header.push("（tar 完整列举后置；当前仅元数据）".into());
    } else if buf.starts_with(&[0x1f, 0x8b]) {
        header.push("格式：gzip".into());
    } else {
        header.push("格式：未能从文件头识别（仍可系统打开）".into());
    }
    if truncated {
        header.push(format!("（仅扫描前 {}）", format_bytes(MAX_SCAN_BYTES as u64)));
    }
    header.push(String::new());
    header.push("Enter /「打开」交给系统关联程序。".into());
    Ok((header.join("\n"), entries))
}

pub fn read_archive_summary(path: &Path) -> Result<String, String> {
    let (header, entries) = read_archive_tree(path)?;
    if entries.is_empty() {
        return Ok(header);
    }
    let mut lines = vec![header, String::new(), "—— 内部文件 ——".into()];
    for name in entries {
        lines.push(name);
    }
    Ok(lines.join("\n"))
}

fn read_prefix(path: &Path, max_bytes: usize) -> Result<(Vec<u8>, u64, bool), String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("无法读取：{e}"))?;
    let size = meta.len();
    if size == 0 {
        return Err("空文件".into());
    }
    let to_read = (size as usize).min(max_bytes);
    let mut file = std::fs::File::open(path).map_err(|e| format!("无法打开：{e}"))?;
    use std::io::Read as _;
    let mut buf = vec![0u8; to_read];
    let n = file.read(&mut buf).map_err(|e| format!("无法读取：{e}"))?;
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
        return Some("ISO BMFF (mp4/mov/m4a 等)");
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
    let meta = std::fs::metadata(path).map_err(|e| format!("无法读取：{e}"))?;
    let size = meta.len();

    // Legacy binary Office (doc/xls/ppt) — no OOXML ZIP.
    if matches!(ext.as_str(), "doc" | "xls" | "ppt") {
        return Ok(format!(
            "Office · 旧版二进制 (.{ext})\n大小：{}\n\n当前为元数据预览，无正文抽取。\nEnter / 双击用系统应用打开。",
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
        "docx" | "odt" => "Word / 文稿",
        "xlsx" | "ods" => "Excel / 表格",
        "pptx" | "odp" => "PowerPoint / 演示",
        _ => "Office",
    };

    let mut lines = vec![
        format!("Office · {kind} (.{ext})"),
        format!("大小：{}", format_bytes(size)),
    ];
    if is_zip {
        lines.push("容器：OOXML / ODF（ZIP）".into());
    } else {
        lines.push("容器：未能识别为 ZIP（仍可系统打开）".into());
    }

    match ext.as_str() {
        "docx" | "odt" => {
            match extract_docx_plain_preview(path) {
                Ok((text, note)) => {
                    lines.push(String::new());
                    lines.push("—— 正文预览 ——".into());
                    if !note.is_empty() {
                        lines.push(note);
                    }
                    lines.push(text);
                }
                Err(e) => {
                    lines.push(format!("正文预览：{e}"));
                    if names.iter().any(|n| n.contains("word/document.xml") || n.contains("content.xml")) {
                        lines.push("（已检测到文档 XML 部件；当前无 zip/flate2，DEFLATE 条目无法解出）".into());
                    }
                }
            }
        }
        "xlsx" | "ods" => {
            let sheets: Vec<_> = names
                .iter()
                .filter(|n| {
                    let l = n.to_ascii_lowercase();
                    l.contains("xl/worksheets/sheet") || l.contains("content.xml") || l.contains("styles.xml")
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
                lines.push(format!("工作表（扫描到）：{sheet_count}"));
            }
            if !sheets.is_empty() {
                lines.push("样例部件：".into());
                for n in sheets.into_iter().take(8) {
                    lines.push(format!("  - {n}"));
                }
            }
            lines.push(String::new());
            lines.push("表格单元格正文未渲染；此为结构/元数据预览。".into());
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
                lines.push(format!("幻灯片（扫描到）：{slide_count}"));
            } else if !names.is_empty() {
                lines.push("幻灯片：未能从中央目录可靠计数".into());
            }
            let samples: Vec<_> = names
                .iter()
                .filter(|n| n.to_ascii_lowercase().contains("slide"))
                .take(6)
                .cloned()
                .collect();
            if !samples.is_empty() {
                lines.push("样例部件：".into());
                for n in samples {
                    lines.push(format!("  - {n}"));
                }
            }
            lines.push(String::new());
            lines.push("幻灯片画面未渲染；此为结构/元数据预览。".into());
        }
        _ => {}
    }

    if truncated {
        lines.push(format!("（仅扫描前 {}）", format_bytes(MAX_SCAN_BYTES as u64)));
    }
    lines.push(String::new());
    lines.push("文本/元数据预览。Enter / 双击用系统应用打开。".into());
    Ok(lines.join("\n"))
}

/// Best-effort: ZIP local-file extract for stored (method 0) `word/document.xml`, strip tags.
/// No `zip`/`flate2` crate in example-dock — DEFLATE entries return an error note.
fn extract_docx_plain_preview(path: &Path) -> Result<(String, String), String> {
    let target_names = ["word/document.xml", "content.xml"];
    let data = std::fs::read(path).map_err(|e| format!("无法读取：{e}"))?;
    let mut i = 0usize;
    while i + 30 <= data.len() {
        if &data[i..i + 4] != b"PK\x03\x04" {
            i += 1;
            continue;
        }
        let method = u16::from_le_bytes([data[i + 8], data[i + 9]]);
        let comp_size = u32::from_le_bytes([data[i + 18], data[i + 19], data[i + 20], data[i + 21]]) as usize;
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
                    "（已截断至约 4KB）".into()
                } else {
                    String::new()
                };
                return Ok((body, note));
            } else if method == 8 {
                return Err(
                    "document.xml 为 DEFLATE 压缩；example-dock 未依赖 zip/flate2，无法解压正文".into(),
                );
            } else {
                return Err(format!("不支持的 ZIP 压缩方法：{method}"));
            }
        }
        // Advance: local header + name + extra + data (stored/deflate payload).
        i = data_end;
    }
    Err("未在 ZIP 本地头中找到 word/document.xml（可能中央目录在文件尾部且前缀未覆盖）".into())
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
    Ok(format!(
        "字体 · .{ext} · {} bytes\n（字形光栅化后置；可用「打开」交给系统预览）",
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
        assert_eq!(classify_name("report.DOCX"), PreviewClass::Office);
        assert_eq!(classify_name("sheet.xlsx"), PreviewClass::Office);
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
        assert!(summary.contains("页数（估算）：1"), "{summary}");
        assert!(summary.contains("YaziGPUI Sample"), "{summary}");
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
    let dir = std::env::temp_dir().join("yazigpui-media-preview");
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
    let key = format!(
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
        let status = Command::new("pdftoppm")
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
            .arg(&prefix)
            .status()
            .map_err(|e| format!("pdftoppm: {e}"))?;
        // -singlefile → prefix.png
        let produced = prefix.with_extension("png");
        if status.success() && produced.is_file() {
            if produced != out {
                let _ = std::fs::rename(&produced, &out).or_else(|_| {
                    std::fs::copy(&produced, &out).map(|_| ()).map_err(|e| e.to_string())
                });
            }
            if out.is_file() {
                return Ok(out);
            }
        }
    }
    if let Some(_bin) = which_cmd("mutool") {
        let status = Command::new("mutool")
            .args(["draw", "-o"])
            .arg(&out)
            .args(["-r", "110", "-F", "png"])
            .arg(path)
            .arg(page.to_string())
            .status()
            .map_err(|e| format!("mutool: {e}"))?;
        if status.success() && out.is_file() {
            return Ok(out);
        }
    }
    Err(
        if pdftoppm_available() || mutool_available() {
            "PDF 页面渲染失败".into()
        } else {
            "需要安装 Poppler（pdftoppm）或 MuPDF（mutool）并加入 PATH；Yazi 同样依赖外部预览器。仅第 1 页可用系统缩略图。".into()
        },
    )
}

/// Extract a video frame at `secs` via ffmpeg → cached PNG.
pub fn render_video_frame(path: &Path, secs: u32) -> Result<PathBuf, String> {
    let out = cache_png_path("vid", path, secs);
    if out.is_file() {
        return Ok(out);
    }
    if which_cmd("ffmpeg").is_none() {
        return Err("需要安装 ffmpeg 并加入 PATH 才能抽帧预览；当前回退系统缩略图。".into());
    }
    let ss = format!(
        "{:02}:{:02}:{:02}",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60
    );
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-ss",
            &ss,
            "-i",
        ])
        .arg(path)
        .args(["-vframes", "1", "-q:v", "2"])
        .arg(&out)
        .status()
        .map_err(|e| format!("ffmpeg: {e}"))?;
    if status.success() && out.is_file() {
        Ok(out)
    } else {
        Err("ffmpeg 抽帧失败".into())
    }
}

/// Prefer CLI render; else None (caller uses shell thumb).
pub fn pdf_preview_image(path: &Path, page: u32) -> (Option<PathBuf>, String) {
    match render_pdf_page(path, page) {
        Ok(p) => (Some(p), format!("页 {page}")),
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
        Ok(p) => (Some(p), format!("时间 {secs}s")),
        Err(e) => (None, e),
    }
}
