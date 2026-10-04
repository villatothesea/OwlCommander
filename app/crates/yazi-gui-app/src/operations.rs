//! Phase E helpers: destination naming and clipboard payload (UI-free).

use std::path::{Path, PathBuf};
use yazi_gui_engine::Location;

#[derive(Clone, Debug)]
pub enum ClipboardPayload {
    Copy(Vec<Location>),
    Cut(Vec<Location>),
}

impl ClipboardPayload {
    pub fn locations(&self) -> &[Location] {
        match self {
            Self::Copy(items) | Self::Cut(items) => items,
        }
    }

    pub fn is_cut(&self) -> bool {
        matches!(self, Self::Cut(_))
    }
}

/// Pick a free path under `directory` for `preferred_name`, appending " - copy"
/// / " - copy (n)" when the name already exists (conflict policy: RenameNew).
pub fn unique_child_path(directory: &Path, preferred_name: &str) -> PathBuf {
    let direct = directory.join(preferred_name);
    if !direct.exists() {
        return direct;
    }
    let path = Path::new(preferred_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(preferred_name);
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{s}"))
        .unwrap_or_default();
    for index in 1..10_000 {
        let candidate = if index == 1 {
            directory.join(format!("{stem} - copy{ext}"))
        } else {
            directory.join(format!("{stem} - copy ({index}){ext}"))
        };
        if !candidate.exists() {
            return candidate;
        }
    }
    directory.join(format!(
        "{stem} - copy-{}.{}{}",
        std::process::id(),
        "tmp",
        ext
    ))
}

pub fn location_file_name(location: &Location) -> Option<String> {
    location
        .file_path()
        .ok()?
        .file_name()?
        .to_str()
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn unique_child_path_avoids_existing_names() {
        let dir = std::env::temp_dir().join(format!("yazigpui-unique-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.txt"), b"1").unwrap();
        let first = unique_child_path(&dir, "a.txt");
        assert_eq!(first.file_name().unwrap(), "a - copy.txt");
        fs::write(&first, b"2").unwrap();
        let second = unique_child_path(&dir, "a.txt");
        assert_eq!(second.file_name().unwrap(), "a - copy (2).txt");
        let _ = fs::remove_dir_all(&dir);
    }
}

/// Pattern tokens: `{name}` full name, `{stem}` stem, `{ext}` extension (no dot), `{i}` 1-based index.
pub fn apply_bulk_rename_pattern(original: &str, pattern: &str, index: usize) -> String {
    let path = std::path::Path::new(original);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(original);
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    pattern
        .replace("{name}", original)
        .replace("{stem}", stem)
        .replace("{ext}", ext)
        .replace("{i}", &index.to_string())
}
