//! Phase F0/F1: selection-driven preview helpers (no GPUI types).

use std::path::{Path, PathBuf};

pub const MAX_TEXT_BYTES: usize = 64 * 1024;
pub const MAX_PDF_BYTES: usize = 8 * 1024 * 1024;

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
    Pdf {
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
    let body = String::from_utf8_lossy(slice).into_owned();
    Ok((body, truncated))
}

/// Dependency-free PDF summary for the preview pane.
///
/// This does not rasterize pages (no new native PDF stack under `--locked
/// --offline`). It validates the header, estimates page count, and pulls a few
/// Info fields when they appear as plain text in the file.
pub fn read_pdf_summary(path: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("无法读取：{e}"))?;
    let size = meta.len();
    if size == 0 {
        return Err("空 PDF 文件".into());
    }
    let to_read = (size as usize).min(MAX_PDF_BYTES);
    let mut file = std::fs::File::open(path).map_err(|e| format!("无法打开：{e}"))?;
    use std::io::Read as _;
    let mut buf = vec![0u8; to_read];
    let n = file.read(&mut buf).map_err(|e| format!("无法读取：{e}"))?;
    buf.truncate(n);
    if !buf.starts_with(b"%PDF-") {
        return Err("不是有效的 PDF（缺少 %PDF- 头）".into());
    }
    let header = buf
        .get(5..8)
        .and_then(|b| std::str::from_utf8(b).ok())
        .unwrap_or("?");
    let latin = String::from_utf8_lossy(&buf);
    let page_count = count_pdf_pages(&latin);
    let title = find_info_string(&latin, "/Title");
    let author = find_info_string(&latin, "/Author");
    let truncated = size as usize > MAX_PDF_BYTES;

    let mut lines = Vec::new();
    lines.push(format!("PDF · 版本约 {header}"));
    lines.push(format!("大小：{} ", format_bytes(size)));
    match page_count {
        Some(n) => lines.push(format!("页数（估算）：{n}")),
        None => lines.push("页数（估算）：未能从目录对象可靠解析".into()),
    }
    if let Some(title) = title {
        lines.push(format!("标题：{title}"));
    }
    if let Some(author) = author {
        lines.push(format!("作者：{author}"));
    }
    if truncated {
        lines.push(format!("（仅扫描前 {}）", format_bytes(MAX_PDF_BYTES as u64)));
    }
    lines.push(String::new());
    lines.push("首版不渲染页面像素。按 Enter 或点「打开」可用系统阅读器查看。".into());
    Ok(lines.join("\n"))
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

fn count_pdf_pages(latin: &str) -> Option<u32> {
    // Prefer explicit /Count on a /Pages tree node when present.
    let mut best = None;
    for (idx, _) in latin.match_indices("/Type") {
        let window = latin.get(idx..idx.saturating_add(120)).unwrap_or("");
        if !(window.contains("/Pages") || window.contains("/Pages\n") || window.contains("/Pages "))
        {
            // also accept /Type/Pages packed form
            if !window.contains("/Type/Pages") && !window.contains("/Type /Pages") {
                continue;
            }
        }
        if let Some(count) = extract_count_near(window) {
            best = Some(best.map_or(count, |b: u32| b.max(count)));
        }
    }
    if best.is_some() {
        return best;
    }
    // Fallback: count leaf page objects (can over-count on some files).
    let mut pages = 0u32;
    for (idx, _) in latin.match_indices("/Type") {
        let window = latin.get(idx..idx.saturating_add(64)).unwrap_or("");
        if window.contains("/Type/Page") && !window.contains("/Type/Pages")
            || window.contains("/Type /Page") && !window.contains("/Type /Pages")
        {
            // Exclude /PageMode and similar by requiring Page token boundary.
            if window.contains("/Page\n")
                || window.contains("/Page ")
                || window.contains("/Page/")
                || window.contains("/Page>>")
                || window.contains("/Type/Page>>")
                || window.contains("/Type/Page ")
            {
                pages += 1;
            }
        }
    }
    if pages > 0 {
        Some(pages)
    } else {
        None
    }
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

fn find_info_string(latin: &str, key: &str) -> Option<String> {
    let idx = latin.find(key)?;
    let rest = latin.get(idx + key.len()..)?;
    let rest = rest.trim_start();
    if let Some(rest) = rest.strip_prefix('(') {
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
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::Write;

    #[test]
    fn classifies_common_extensions() {
        assert_eq!(classify_name("a.PNG"), PreviewClass::Image);
        assert_eq!(classify_name("notes.md"), PreviewClass::Text);
        assert_eq!(classify_name("doc.PDF"), PreviewClass::Pdf);
        assert_eq!(classify_name("a.exe"), PreviewClass::Other);
    }

    #[test]
    fn read_text_truncates() {
        let dir = std::env::temp_dir().join(format!("yazigpui-preview-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("big.txt");
        fs::write(&path, "x".repeat(100)).unwrap();
        let (body, truncated) = read_text_preview(&path, 10).unwrap();
        assert!(truncated);
        assert_eq!(body.len(), 10);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pdf_summary_reads_count_and_title() {
        let dir = std::env::temp_dir().join(format!("yazigpui-pdf-{}", std::process::id()));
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
        assert!(summary.contains("Villa"), "{summary}");
        let _ = fs::remove_dir_all(&dir);
    }
}
