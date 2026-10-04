//! Phase G4: Yazi-compatible chooser mode (`--chooser-file` / `--chooser-cwd`).

use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default)]
pub struct ChooserMode {
    pub file: Option<PathBuf>,
    pub cwd: Option<PathBuf>,
}

impl ChooserMode {
    pub fn enabled(&self) -> bool {
        self.file.is_some() || self.cwd.is_some()
    }

    pub fn parse_args<I, S>(args: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut mode = Self::default();
        let mut iter = args.into_iter().map(|s| s.as_ref().to_string());
        let _ = iter.next();
        while let Some(arg) = iter.next() {
            match arg.as_str() {
                "--chooser-file" => {
                    if let Some(path) = iter.next() {
                        mode.file = Some(PathBuf::from(path));
                    }
                }
                "--chooser-cwd" => {
                    if let Some(path) = iter.next() {
                        mode.cwd = Some(PathBuf::from(path));
                    }
                }
                other if let Some(path) = other.strip_prefix("--chooser-file=") => {
                    mode.file = Some(PathBuf::from(path));
                }
                other if let Some(path) = other.strip_prefix("--chooser-cwd=") => {
                    mode.cwd = Some(PathBuf::from(path));
                }
                _ => {}
            }
        }
        mode
    }

    pub fn write_selection(
        &self,
        selected_paths: &[PathBuf],
        cwd: Option<&Path>,
    ) -> Result<(), String> {
        if let Some(file) = &self.file {
            if let Some(parent) = file.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("create dir failed: {e}"))?;
            }
            let body = selected_paths
                .iter()
                .map(|p| p.to_string_lossy().replace('/', "\\"))
                .collect::<Vec<_>>()
                .join("\n");
            std::fs::write(file, body).map_err(|e| format!("write chooser-file failed: {e}"))?;
        }
        if let Some(cwd_out) = &self.cwd {
            if let Some(parent) = cwd_out.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("create dir failed: {e}"))?;
            }
            let text = cwd
                .map(|p| p.to_string_lossy().replace('/', "\\"))
                .unwrap_or_default();
            std::fs::write(cwd_out, text).map_err(|e| format!("write chooser-cwd failed: {e}"))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_flags() {
        let mode = ChooserMode::parse_args([
            "yazi-gui-app",
            "--chooser-file",
            r"C:\tmp\out.txt",
            r"--chooser-cwd=C:\tmp\cwd.txt",
        ]);
        assert_eq!(mode.file.as_deref(), Some(Path::new(r"C:\tmp\out.txt")));
        assert_eq!(mode.cwd.as_deref(), Some(Path::new(r"C:\tmp\cwd.txt")));
        assert!(mode.enabled());
    }
}
