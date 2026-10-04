//! Persistent user-preference adapter. UI receives only `LayoutState`; this
//! crate owns the filesystem representation and recovery from malformed data.

use std::{fs, io, path::PathBuf};
use yazi_gui_application::LayoutState;

#[derive(Clone, Debug)]
pub struct LayoutStore {
    path: PathBuf,
}

impl LayoutStore {
    pub fn user_default() -> Self {
        let root = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        Self {
            path: root.join("YaziGPUI").join("layout-v1.txt"),
        }
    }
    pub fn at(path: PathBuf) -> Self {
        Self { path }
    }
    pub fn load(&self) -> LayoutState {
        let Ok(text) = fs::read_to_string(&self.path) else {
            return LayoutState::default();
        };
        parse(&text).unwrap_or_default()
    }
    pub fn save(&self, layout: &LayoutState) -> io::Result<()> {
        let parent = self
            .path
            .parent()
            .ok_or_else(|| io::Error::other("layout path has no parent"))?;
        fs::create_dir_all(parent)?;
        fs::write(
            &self.path,
            format!(
                "version=1\nsidebar_visible={}\npreview_visible={}\ntask_dock_visible={}\nparent_pane_visible={}\nsidebar_width={}\npreview_width={}\nparent_pane_width={}\n",
                layout.sidebar_visible,
                layout.preview_visible,
                layout.task_dock_visible,
                layout.parent_pane_visible,
                layout.sidebar_width,
                layout.preview_width,
                layout.parent_pane_width,
            ),
        )
    }
}

fn parse(text: &str) -> Option<LayoutState> {
    let values = text
        .lines()
        .filter_map(|line| line.split_once('='))
        .collect::<std::collections::BTreeMap<_, _>>();
    (values.get("version")? == &"1").then_some(())?;
    Some(LayoutState {
        sidebar_visible: values.get("sidebar_visible")?.parse().ok()?,
        preview_visible: values.get("preview_visible")?.parse().ok()?,
        task_dock_visible: values.get("task_dock_visible")?.parse().ok()?,
        parent_pane_visible: values
            .get("parent_pane_visible")
            .and_then(|v| v.parse().ok())
            .unwrap_or(true),
        sidebar_width: values.get("sidebar_width")?.parse().ok()?,
        preview_width: values.get("preview_width")?.parse().ok()?,
        parent_pane_width: values
            .get("parent_pane_width")
            .and_then(|v| v.parse().ok())
            .unwrap_or(220),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trips_layout_and_recovers_from_bad_data() {
        let path = std::env::temp_dir().join(format!("yazi-gui-layout-{}", std::process::id()));
        let store = LayoutStore::at(path.clone());
        let layout = LayoutState {
            sidebar_visible: false,
            preview_visible: true,
            task_dock_visible: true,
            parent_pane_visible: false,
            sidebar_width: 180,
            preview_width: 360,
            parent_pane_width: 200,
        };
        store.save(&layout).expect("save");
        assert_eq!(store.load(), layout);
        fs::write(&path, "not a layout").expect("malform");
        assert_eq!(store.load(), LayoutState::default());
        fs::remove_file(path).expect("remove fixture");
    }
}
