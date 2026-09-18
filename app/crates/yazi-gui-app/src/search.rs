//! Phase F1: bounded recursive name search under a folder (no GPUI).

use std::path::{Path, PathBuf};

/// Soft caps so a huge tree cannot pin the UI thread's consumer forever.
pub const MAX_DEPTH: u32 = 8;
pub const MAX_RESULTS: usize = 200;
pub const MAX_VISITS: usize = 5_000;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SearchHit {
    pub display_name: String,
    pub path: PathBuf,
    pub is_directory: bool,
}

#[derive(Clone, Debug, Default)]
pub struct SearchOutcome {
    pub hits: Vec<SearchHit>,
    pub visits: usize,
    pub truncated: bool,
}

pub fn search_names(root: &Path, needle: &str) -> SearchOutcome {
    let needle = needle.trim();
    if needle.is_empty() || !root.is_dir() {
        return SearchOutcome::default();
    }
    let needle_l = needle.to_ascii_lowercase();
    let mut out = SearchOutcome::default();
    let mut stack: Vec<(PathBuf, u32)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if out.visits >= MAX_VISITS || out.hits.len() >= MAX_RESULTS {
            out.truncated = true;
            break;
        }
        let read = match std::fs::read_dir(&dir) {
            Ok(read) => read,
            Err(_) => continue,
        };
        for entry in read.flatten() {
            out.visits += 1;
            if out.visits >= MAX_VISITS || out.hits.len() >= MAX_RESULTS {
                out.truncated = true;
                break;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if name.to_ascii_lowercase().contains(&needle_l) {
                out.hits.push(SearchHit {
                    display_name: name.clone(),
                    path: path.clone(),
                    is_directory: is_dir,
                });
            }
            if is_dir && depth < MAX_DEPTH {
                stack.push((path, depth + 1));
            }
        }
    }
    out.hits.sort_by(|a, b| {
        a.path
            .to_string_lossy()
            .to_ascii_lowercase()
            .cmp(&b.path.to_string_lossy().to_ascii_lowercase())
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_nested_names() {
        let root = std::env::temp_dir().join(format!("yazigpui-search-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::write(root.join("a/b/hello-target.txt"), b"x").unwrap();
        fs::write(root.join("other.txt"), b"y").unwrap();
        let out = search_names(&root, "target");
        assert_eq!(out.hits.len(), 1);
        assert!(out.hits[0].display_name.contains("target"));
        let _ = fs::remove_dir_all(&root);
    }
}
