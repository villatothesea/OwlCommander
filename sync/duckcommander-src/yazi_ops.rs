//! File ops helpers (UI-free).
use std::path::{Path, PathBuf};

pub fn unique_child_path(directory: &Path, preferred_name: &str) -> PathBuf {
    let direct = directory.join(preferred_name);
    if !direct.exists() {
        return direct;
    }
    let path = Path::new(preferred_name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or(preferred_name);
    let ext = path.extension().and_then(|s| s.to_str()).map(|s| format!(".{s}")).unwrap_or_default();
    for index in 1..10_000 {
        let candidate = if index == 1 {
            directory.join(format!("{stem} - 副本{ext}"))
        } else {
            directory.join(format!("{stem} - 副本 ({index}){ext}"))
        };
        if !candidate.exists() {
            return candidate;
        }
    }
    directory.join(format!("{stem} - 副本-{}.tmp{ext}", std::process::id()))
}

/// Bulk rename pattern:
/// `{name}` full filename, `{stem}` / `{ext}`, `{index}` / `{i}`,
/// `{index:03}` / `{i:03}` zero-padded width.
pub fn apply_bulk_rename_pattern(original: &str, pattern: &str, index: usize) -> String {
    let path = Path::new(original);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or(original);
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
    let mut out = pattern
        .replace("{name}", original)
        .replace("{stem}", stem)
        .replace("{ext}", ext);

    // {index:NN} / {i:NN}
    out = replace_padded(&out, "{index:", index);
    out = replace_padded(&out, "{i:", index);
    out = out
        .replace("{index}", &index.to_string())
        .replace("{i}", &index.to_string());
    out
}

fn replace_padded(s: &str, prefix: &str, index: usize) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(idx) = rest.find(prefix) {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + prefix.len()..];
        if let Some(end) = after.find('}') {
            let width_str = &after[..end];
            if let Ok(width) = width_str.parse::<usize>() {
                out.push_str(&format!("{index:0width$}"));
                rest = &after[end + 1..];
                continue;
            }
        }
        // Not a valid padded form — keep prefix literally and advance one char
        out.push_str(prefix);
        rest = &rest[idx + prefix.len()..];
    }
    out.push_str(rest);
    out
}

/// Preview table rows: (old_name, new_name) without applying.
pub fn preview_bulk_rename(names: &[String], pattern: &str) -> Vec<(String, String)> {
    names
        .iter()
        .enumerate()
        .map(|(i, n)| {
            (
                n.clone(),
                apply_bulk_rename_pattern(n, pattern, i + 1),
            )
        })
        .collect()
}

/// Soft-delete into app trash (undoable). Returns staged path under app trash.
pub fn recycle_path(path: &Path) -> Result<PathBuf, String> {
    if !path.exists() {
        return Err("路径不存在".into());
    }
    let trash_root = app_trash_root()?;
    let id = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let slot = trash_root.join(&id);
    std::fs::create_dir_all(&slot).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| std::ffi::OsString::from("item"));
    let staged = slot.join(&name);
    std::fs::rename(path, &staged).or_else(|_| {
        if path.is_dir() {
            copy_dir_recursive_ops(path, &staged)?;
            std::fs::remove_dir_all(path).map_err(|e| e.to_string())?;
        } else {
            std::fs::copy(path, &staged).map_err(|e| e.to_string())?;
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        Ok::<(), String>(())
    })?;
    let meta = slot.join("original_path.txt");
    let _ = std::fs::write(&meta, path.to_string_lossy().as_bytes());
    Ok(staged)
}

pub fn restore_from_trash(staged: &Path, original: &Path) -> Result<(), String> {
    if let Some(parent) = original.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if original.exists() {
        return Err(format!("目标已存在: {}", original.display()));
    }
    std::fs::rename(staged, original).or_else(|_| {
        if staged.is_dir() {
            copy_dir_recursive_ops(staged, original)?;
            std::fs::remove_dir_all(staged).map_err(|e| e.to_string())?;
        } else {
            std::fs::copy(staged, original).map_err(|e| e.to_string())?;
            std::fs::remove_file(staged).map_err(|e| e.to_string())?;
        }
        Ok::<(), String>(())
    })?;
    if let Some(slot) = staged.parent() {
        let _ = std::fs::remove_dir_all(slot);
    }
    Ok(())
}

fn app_trash_root() -> Result<PathBuf, String> {
    let base = std::env::temp_dir().join("yazigpui-app-trash");
    std::fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    Ok(base)
}

fn copy_dir_recursive_ops(src: &Path, dest: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for ent in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let ent = ent.map_err(|e| e.to_string())?;
        let to = dest.join(ent.file_name());
        if ent.path().is_dir() {
            copy_dir_recursive_ops(&ent.path(), &to)?;
        } else {
            std::fs::copy(ent.path(), &to).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn padded_index() {
        assert_eq!(
            apply_bulk_rename_pattern("a.txt", "{stem}_{index:03}.{ext}", 7),
            "a_007.txt"
        );
        assert_eq!(
            apply_bulk_rename_pattern("photo.JPG", "{stem}-{i:02}.{ext}", 3),
            "photo-03.JPG"
        );
        assert_eq!(
            apply_bulk_rename_pattern("x.tar.gz", "{name}", 1),
            "x.tar.gz"
        );
    }
}
