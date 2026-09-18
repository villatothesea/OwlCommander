//! Phase F0: selection-driven preview helpers (no GPUI types).

use std::path::{Path, PathBuf};

pub const MAX_TEXT_BYTES: usize = 64 * 1024;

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
    // Lossy UTF-8 is fine for a first-cut preview; binary-looking files still show something.
    let body = String::from_utf8_lossy(slice).into_owned();
    Ok((body, truncated))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn classifies_common_extensions() {
        assert_eq!(classify_name("a.PNG"), PreviewClass::Image);
        assert_eq!(classify_name("notes.md"), PreviewClass::Text);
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
}
