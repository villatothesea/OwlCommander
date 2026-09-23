//! Tab/path session persistence (`%APPDATA%/DuckCommander/session.json`).
use serde::Deserialize;
use std::path::PathBuf;

#[derive(Clone, Debug, Deserialize)]
pub struct SessionTab {
    pub id: usize,
    pub title: String,
    #[serde(default)]
    pub pinned: bool,
    /// Per-tab accent from 「调色」 (hex like "#82aaff").
    #[serde(default)]
    pub color: Option<String>,
    pub left_path: String,
    pub right_path: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct SessionState {
    pub active_tab: usize,
    pub next_tab_id: usize,
    pub tabs: Vec<SessionTab>,
    /// "dark" | "light" — native GPUI Theme appearance.
    #[serde(default)]
    pub appearance: Option<String>,
}

pub fn session_file() -> PathBuf {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return PathBuf::from(appdata).join("DuckCommander").join("session.json");
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        return PathBuf::from(xdg).join("DuckCommander").join("session.json");
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".config").join("DuckCommander").join("session.json");
    }
    PathBuf::from("DuckCommander-session.json")
}

pub fn load_session() -> Option<SessionState> {
    let path = session_file();
    let text = std::fs::read_to_string(&path).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn save_session(state: &SessionState) -> Result<(), String> {
    let path = session_file();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tabs: Vec<serde_json::Value> = state
        .tabs
        .iter()
        .map(|t| {
            {
                let mut m = serde_json::json!({
                    "id": t.id,
                    "title": t.title,
                    "pinned": t.pinned,
                    "left_path": t.left_path,
                    "right_path": t.right_path,
                });
                if let Some(c) = &t.color {
                    m["color"] = serde_json::Value::String(c.clone());
                }
                m
            }
        })
        .collect();
    let mut v = serde_json::json!({
        "active_tab": state.active_tab,
        "next_tab_id": state.next_tab_id,
        "tabs": tabs,
    });
    if let Some(a) = &state.appearance {
        v["appearance"] = serde_json::Value::String(a.clone());
    }
    let json = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| e.to_string())
}

/// Build a SessionState (for save) without requiring Serialize on the struct.
pub fn make_state(
    active_tab: usize,
    next_tab_id: usize,
    tabs: Vec<SessionTab>,
) -> SessionState {
    SessionState {
        active_tab,
        next_tab_id,
        tabs,
        appearance: None,
    }
}

pub fn make_state_with_appearance(
    active_tab: usize,
    next_tab_id: usize,
    tabs: Vec<SessionTab>,
    appearance: Option<String>,
) -> SessionState {
    SessionState {
        active_tab,
        next_tab_id,
        tabs,
        appearance,
    }
}
