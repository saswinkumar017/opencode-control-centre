use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Per-user application data directory, e.g. %APPDATA%/opencode-control-centre
pub fn app_data_dir() -> PathBuf {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("opencode-control-centre")
}

pub fn ensure_app_dirs() -> std::io::Result<PathBuf> {
    let dir = app_data_dir();
    fs::create_dir_all(dir.join("backups"))?;
    fs::create_dir_all(dir.join("agents-backups"))?;
    fs::create_dir_all(dir.join("recycle"))?;
    fs::create_dir_all(dir.join("recycle").join("agents"))?;
    fs::create_dir_all(dir.join("launchers"))?;
    Ok(dir)
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Pin {
    pub path: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub added: u64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Recent {
    pub path: String,
    pub version: String,
    pub at: u64,
}

/// One explicit project-to-agentmemory binding. The key is the owner key sent
/// to agentmemory; the path remains the project's identity in the registry.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ProjectLink {
    pub key: String,
    pub linked_at: u64,
    #[serde(default)]
    pub block_version: u32,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Settings {
    #[serde(default = "d_theme")]
    pub theme: String,
    #[serde(default = "d_accent")]
    pub accent: String,
    #[serde(default = "d_terminal")]
    pub terminal: String,
    #[serde(default = "d_auto")]
    pub default_version: String,
    #[serde(default = "d_true")]
    pub close_to_tray: bool,
    #[serde(default = "d_true")]
    pub shortcut_enabled: bool,
    #[serde(default = "d_true")]
    pub record_recents: bool,
    #[serde(default = "d_true")]
    pub auto_rebuild_index: bool,
    #[serde(default)]
    pub scan_roots: Vec<String>,
}

fn d_theme() -> String {
    "dark".into()
}
fn d_accent() -> String {
    "amber".into()
}
fn d_terminal() -> String {
    "auto".into()
}
fn d_auto() -> String {
    "auto".into()
}
fn d_true() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: d_theme(),
            accent: d_accent(),
            terminal: d_terminal(),
            default_version: d_auto(),
            close_to_tray: true,
            shortcut_enabled: true,
            record_recents: true,
            auto_rebuild_index: true,
            scan_roots: Vec::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct StoreData {
    #[serde(default)]
    pub pins: Vec<Pin>,
    #[serde(default)]
    pub recents: Vec<Recent>,
    #[serde(default)]
    pub settings: Settings,
    #[serde(default)]
    pub aliases: HashMap<String, String>,
    /// Extra CLI arguments applied whenever an installation is launched from
    /// the app. Keyed by lowercase installation id; an empty value means none.
    #[serde(default)]
    pub launch_args: HashMap<String, String>,
    /// Extra project folders whose AGENTS.md should be managed even when they
    /// are not pinned or recent.
    #[serde(default)]
    pub agents_projects: Vec<String>,
    /// Explicit agentmemory links, keyed by the case-insensitive identity of a
    /// path in `agents_projects`. A link never exists without its project.
    #[serde(default)]
    pub project_links: HashMap<String, ProjectLink>,
}

/// Stable map key for a project path. Windows paths are case-insensitive and
/// accept either separator; links must follow the same identity.
pub fn project_identity(path: &str) -> String {
    let mut value = path.trim().replace('/', "\\");
    while value.len() > 3 && value.ends_with('\\') {
        value.pop();
    }
    value.to_ascii_lowercase()
}

impl StoreData {
    pub fn load(path: &PathBuf) -> Self {
        match fs::read_to_string(path) {
            Ok(raw) => serde_json::from_str::<StoreData>(&raw).unwrap_or_default(),
            Err(_) => Self::default(),
        }
    }

    pub fn save(&self, path: &PathBuf) -> Result<(), String> {
        let tmp = path.with_extension("json.tmp");
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        fs::write(&tmp, json).map_err(|e| e.to_string())?;
        fs::rename(&tmp, path).map_err(|e| e.to_string())?;
        Ok(())
    }
}

pub struct AppState {
    pub store: Mutex<StoreData>,
    pub index: Mutex<crate::indexf::IndexStore>,
    pub workspace: Mutex<crate::workspace::WorkspaceIndex>,
    pub store_path: PathBuf,
}

impl AppState {
    pub fn new() -> Self {
        let _ = ensure_app_dirs();
        let store_path = app_data_dir().join("store.json");
        let store = StoreData::load(&store_path);
        let index_path = app_data_dir().join("index.json");
        let index = crate::indexf::IndexStore::load(&index_path);
        let workspace_path = app_data_dir().join("workspace-index.json");
        let workspace = crate::workspace::WorkspaceIndex::load(&workspace_path);
        Self {
            store: Mutex::new(store),
            index: Mutex::new(index),
            workspace: Mutex::new(workspace),
            store_path,
        }
    }

    pub fn save_store(&self) -> Result<(), String> {
        let guard = self.store.lock().map_err(|e| e.to_string())?;
        guard.save(&self.store_path)
    }
}

/// Sanitise an arbitrary id/name into a filesystem-safe token.
pub fn sanitize_token(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.trim().chars() {
        if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
            out.push(c.to_ascii_lowercase());
        } else {
            // Keep word boundaries for spaces, dots, slashes and the like.
            out.push('-');
        }
    }
    let collapsed = out.split('-').filter(|s| !s.is_empty()).collect::<Vec<_>>().join("-");
    if collapsed.is_empty() {
        "item".into()
    } else {
        collapsed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_removes_unsafe_characters() {
        assert_eq!(sanitize_token("My Skill!"), "my-skill");
        assert_eq!(sanitize_token("  OpenCode v2  "), "opencode-v2");
        assert_eq!(sanitize_token("../../etc/passwd"), "etc-passwd");
    }

    #[test]
    fn sanitize_never_returns_empty() {
        assert_eq!(sanitize_token(""), "item");
        assert_eq!(sanitize_token("///"), "item");
    }

    #[test]
    fn settings_round_trip_preserves_defaults() {
        let settings = Settings::default();
        let raw = serde_json::to_string(&settings).unwrap();
        let back: Settings = serde_json::from_str(&raw).unwrap();
        assert_eq!(settings, back);
    }

    #[test]
    fn store_defaults_have_no_launch_args() {
        let store = StoreData::default();
        assert!(store.launch_args.is_empty());
        assert!(store.agents_projects.is_empty());
        assert!(store.project_links.is_empty());
        assert!(store.pins.is_empty());
        assert!(store.aliases.is_empty());
    }

    #[test]
    fn partial_store_json_fills_defaults() {
        let store: StoreData = serde_json::from_str(r#"{"pins":[]}"#).unwrap();
        assert_eq!(store.settings.theme, "dark");
        assert!(store.launch_args.is_empty());
        assert!(store.agents_projects.is_empty());
        assert!(store.project_links.is_empty());
    }

    #[test]
    fn existing_agents_project_list_still_deserializes() {
        let store: StoreData = serde_json::from_str(r#"{"agents_projects":["C:\\Projects\\demo"]}"#).unwrap();
        assert_eq!(store.agents_projects, vec![r"C:\Projects\demo"]);
        assert!(store.project_links.is_empty());
    }

    #[test]
    fn project_identity_ignores_case_and_separators() {
        assert_eq!(
            project_identity(r"C:\Projects\Demo\"),
            project_identity("c:/projects/demo")
        );
        assert_eq!(project_identity(r"C:\"), r"c:\");
    }

    #[test]
    fn project_link_round_trips() {
        let mut store = StoreData::default();
        store.project_links.insert(
            project_identity(r"C:\Projects\Demo"),
            ProjectLink {
                key: "c:/projects/demo".into(),
                linked_at: 42,
                block_version: 1,
            },
        );
        let raw = serde_json::to_string(&store).unwrap();
        let back: StoreData = serde_json::from_str(&raw).unwrap();
        assert_eq!(back.project_links.len(), 1);
        assert_eq!(
            back.project_links
                .get(&project_identity(r"c:\projects\demo"))
                .unwrap()
                .key,
            "c:/projects/demo"
        );
    }
}
