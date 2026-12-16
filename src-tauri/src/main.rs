#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agents;
mod configf;
mod detect;
mod health;
mod indexf;
mod launch;
mod memory;
mod models;
mod project_link;
mod store;
mod updater;
mod workspace;

use serde_json::{json, Value};
use std::path::PathBuf;
use store::{now_secs, project_identity, AppState, Pin, ProjectLink, Recent, Settings};
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use updater::{check_for_updates, download_update, install_update, open_update_release, updater_state, UpdaterState};

const SHORTCUT_LABEL: &str = "Ctrl+Shift+Space";

fn shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)
}

// ---------- helpers ----------

fn aliases_and_default(state: &State<'_, AppState>) -> (std::collections::HashMap<String, String>, String) {
    let s = state.store.lock().unwrap();
    let default = if s.settings.default_version == "auto" {
        // Auto → most recently launched version, else "auto" (first detected wins).
        s.recents
            .iter()
            .max_by_key(|r| r.at)
            .map(|r| r.version.clone())
            .unwrap_or_else(|| "auto".to_string())
    } else {
        s.settings.default_version.clone()
    };
    (s.aliases.clone(), default)
}

fn effective_roots(settings: &Settings) -> Vec<String> {
    if settings.scan_roots.is_empty() {
        indexf::default_scan_roots()
    } else {
        settings.scan_roots.clone()
    }
}

/// Validate a project folder against the same roots as the Projects page and
/// return its clean canonical path. Relative paths and traversal are refused
/// before canonicalisation.
fn validated_project(state: &State<'_, AppState>, path: &str) -> Result<String, String> {
    let folder = std::path::Path::new(path);
    if !folder.is_absolute() {
        return Err("Project path must be absolute".into());
    }
    if folder
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Path traversal is not allowed".into());
    }
    let roots = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        effective_roots(&s.settings)
    };
    workspace::validated_folder(path, &roots)
}

/// A link may only be created or changed for a project already managed on the
/// AGENTS.md page. This keeps the registry and the file list from drifting.
fn managed_project(state: &State<'_, AppState>, path: &str) -> Result<String, String> {
    let dir = validated_project(state, path)?;
    let identity = project_identity(&dir);
    let managed = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        s.agents_projects.iter().any(|p| project_identity(p) == identity)
    };
    if !managed {
        return Err("Add this project to the AGENTS.md list before linking it.".into());
    }
    Ok(dir)
}

fn other_link_keys(store: &store::StoreData, current: &str) -> Vec<(String, String)> {
    let current = project_identity(current);
    store
        .project_links
        .iter()
        .filter(|(identity, _)| identity.as_str() != current)
        .map(|(identity, link)| (identity.clone(), link.key.clone()))
        .collect()
}

fn find_version(state: &State<'_, AppState>, id: &str) -> Result<detect::VersionInfo, String> {
    let (aliases, default) = aliases_and_default(state);
    detect::light_versions(&aliases, &default)
        .into_iter()
        .find(|v| v.id.eq_ignore_ascii_case(id))
        .ok_or_else(|| format!("OpenCode installation '{}' was not found on PATH", id))
}

fn show_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn toggle_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        match w.is_focused() {
            Ok(true) => {
                let _ = w.hide();
            }
            _ => {
                let _ = w.show();
                let _ = w.set_focus();
            }
        }
    }
}

fn quit_app(app: &tauri::AppHandle) {
    app.exit(0);
}

fn rebuild_index_blocking(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let roots = {
        let s = state.store.lock().unwrap();
        effective_roots(&s.settings)
    };
    let fresh = indexf::scan_roots(&roots);
    let index_path = store::app_data_dir().join("index.json");
    let baked_roots = fresh.roots.clone();
    if let Ok(mut idx) = state.index.lock() {
        *idx = fresh;
        let _ = idx.save(&index_path);
    }
    let fresh_workspace = workspace::scan(&roots);
    let workspace_path = store::app_data_dir().join("workspace-index.json");
    if let Ok(mut idx) = state.workspace.lock() {
        *idx = fresh_workspace;
        let _ = idx.save(&workspace_path);
    }
    let _ = app.emit("index-rebuilt", json!({ "roots": baked_roots }));
}

// ---------- info & settings ----------

#[tauri::command]
fn app_info() -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "data_dir": store::app_data_dir().to_string_lossy(),
        "store_path": store::app_data_dir().join("store.json").to_string_lossy(),
        "backups_dir": store::app_data_dir().join("backups").to_string_lossy(),
        "shortcut": SHORTCUT_LABEL,
    })
}

#[tauri::command]
fn detect_versions(state: State<'_, AppState>) -> Result<Vec<detect::VersionInfo>, String> {
    let (aliases, default) = aliases_and_default(&state);
    Ok(detect::detect_versions(&aliases, &default))
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.store.lock().unwrap().settings.clone()
}

#[tauri::command]
fn update_settings(app: tauri::AppHandle, state: State<'_, AppState>, patch: Value) -> Result<Settings, String> {
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    let mut settings = s.settings.clone();

    let str_field = |v: &Value, name: &str| -> Result<String, String> {
        v.as_str()
            .map(|x| x.trim().to_string())
            .ok_or_else(|| format!("'{}' must be a string", name))
    };
    let bool_field = |v: &Value, name: &str| -> Result<bool, String> {
        v.as_bool().ok_or_else(|| format!("'{}' must be a boolean", name))
    };

    if let Some(v) = patch.get("theme") {
        let t = str_field(v, "theme")?;
        if !["dark", "light", "system"].contains(&t.as_str()) {
            return Err("theme must be dark, light or system".into());
        }
        settings.theme = t;
    }
    if let Some(v) = patch.get("accent") {
        let a = str_field(v, "accent")?;
        if !["amber", "teal", "blue", "violet", "green", "rose"].contains(&a.as_str()) {
            return Err("unknown accent colour".into());
        }
        settings.accent = a;
    }
    if let Some(v) = patch.get("terminal") {
        let t = str_field(v, "terminal")?;
        if !["auto", "wt", "powershell", "cmd"].contains(&t.as_str()) {
            return Err("terminal must be auto, wt, powershell or cmd".into());
        }
        settings.terminal = t;
    }
    if let Some(v) = patch.get("default_version") {
        settings.default_version = str_field(v, "default_version")?;
    }
    if let Some(v) = patch.get("close_to_tray") {
        settings.close_to_tray = bool_field(v, "close_to_tray")?;
    }
    if let Some(v) = patch.get("shortcut_enabled") {
        settings.shortcut_enabled = bool_field(v, "shortcut_enabled")?;
    }
    if let Some(v) = patch.get("record_recents") {
        settings.record_recents = bool_field(v, "record_recents")?;
    }
    if let Some(v) = patch.get("auto_rebuild_index") {
        settings.auto_rebuild_index = bool_field(v, "auto_rebuild_index")?;
    }
    if let Some(v) = patch.get("scan_roots") {
        let arr = v
            .as_array()
            .ok_or_else(|| "scan_roots must be an array of strings".to_string())?;
        let mut roots = Vec::new();
        for item in arr {
            let p = str_field(item, "scan_roots[]")?;
            if !p.is_empty() {
                roots.push(p);
            }
        }
        settings.scan_roots = roots;
    }

    let shortcut_changed = s.settings.shortcut_enabled != settings.shortcut_enabled;
    s.settings = settings.clone();
    drop(s);
    state.save_store()?;

    if shortcut_changed {
        if settings.shortcut_enabled {
            let _ = app.global_shortcut().register(shortcut());
        } else {
            let _ = app.global_shortcut().unregister(shortcut());
        }
    }
    Ok(settings)
}

#[tauri::command]
fn reset_settings(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Settings, String> {
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    let shortcut_was_on = s.settings.shortcut_enabled;
    s.settings = Settings::default();
    let settings = s.settings.clone();
    drop(s);
    state.save_store()?;
    if shortcut_was_on != settings.shortcut_enabled {
        if settings.shortcut_enabled {
            let _ = app.global_shortcut().register(shortcut());
        } else {
            let _ = app.global_shortcut().unregister(shortcut());
        }
    }
    Ok(settings)
}

#[tauri::command]
fn set_alias(state: State<'_, AppState>, version_id: String, alias: String) -> Result<(), String> {
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    let alias = alias.trim().to_string();
    if alias.is_empty() {
        s.aliases.remove(&version_id.to_ascii_lowercase());
    } else {
        s.aliases.insert(version_id.to_ascii_lowercase(), alias);
    }
    drop(s);
    state.save_store()
}

// ---------- launch arguments & health ----------

#[tauri::command]
fn list_launch_args(state: State<'_, AppState>) -> std::collections::HashMap<String, String> {
    state.store.lock().unwrap().launch_args.clone()
}

#[tauri::command]
fn set_launch_args(state: State<'_, AppState>, version_id: String, args: String) -> Result<(), String> {
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    let args = args.trim().to_string();
    if args.chars().count() > 2000 {
        return Err("Launch arguments are limited to 2000 characters".into());
    }
    if args.is_empty() {
        s.launch_args.remove(&version_id.to_ascii_lowercase());
    } else {
        s.launch_args.insert(version_id.to_ascii_lowercase(), args);
    }
    drop(s);
    state.save_store()
}

#[tauri::command]
fn get_diagnostics(state: State<'_, AppState>) -> Vec<health::Diagnostic> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    let (roots, built_at) = {
        let s = state.store.lock().unwrap();
        let roots = effective_roots(&s.settings);
        let built_at = state.index.lock().map(|i| i.built_at).unwrap_or(0);
        (roots, built_at)
    };
    health::analyze(&versions, &roots, built_at)
}

// ---------- pins & recents ----------

#[tauri::command]
fn list_pins(state: State<'_, AppState>) -> Vec<Pin> {
    state.store.lock().unwrap().pins.clone()
}

#[tauri::command]
fn add_pin(state: State<'_, AppState>, path: String, label: Option<String>) -> Result<Vec<Pin>, String> {
    if !PathBuf::from(&path).is_dir() {
        return Err(format!("Folder does not exist: {}", path));
    }
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    if !s.pins.iter().any(|p| p.path.eq_ignore_ascii_case(&path)) {
        s.pins.push(Pin {
            path,
            label,
            added: now_secs(),
        });
    }
    let pins = s.pins.clone();
    drop(s);
    state.save_store()?;
    Ok(pins)
}

#[tauri::command]
fn remove_pin(state: State<'_, AppState>, path: String) -> Result<Vec<Pin>, String> {
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    s.pins.retain(|p| !p.path.eq_ignore_ascii_case(&path));
    let pins = s.pins.clone();
    drop(s);
    state.save_store()?;
    Ok(pins)
}

#[tauri::command]
fn list_recents(state: State<'_, AppState>) -> Vec<Recent> {
    let mut r = state.store.lock().unwrap().recents.clone();
    r.sort_by_key(|r| std::cmp::Reverse(r.at));
    r
}

#[tauri::command]
fn clear_recents(state: State<'_, AppState>) -> Result<(), String> {
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    s.recents.clear();
    drop(s);
    state.save_store()
}

// ---------- folder index & search ----------

#[tauri::command]
fn index_stats(state: State<'_, AppState>) -> indexf::IndexStats {
    let (idx, roots) = {
        let s = state.store.lock().unwrap();
        let roots = effective_roots(&s.settings);
        let idx = state.index.lock().unwrap();
        (idx.clone(), roots)
    };
    indexf::stats(&idx, &roots)
}

#[tauri::command]
async fn rebuild_index(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<indexf::IndexStats, String> {
    let roots = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        effective_roots(&s.settings)
    };
    let fresh = tauri::async_runtime::spawn_blocking(move || indexf::scan_roots(&roots))
        .await
        .map_err(|e| e.to_string())?;
    let baked_roots = fresh.roots.clone();
    let index_path = store::app_data_dir().join("index.json");
    {
        let mut idx = state.index.lock().map_err(|e| e.to_string())?;
        *idx = fresh;
        idx.save(&index_path)?;
    }
    let _ = app.emit("index-rebuilt", json!({ "roots": baked_roots }));
    let idx = state.index.lock().map_err(|e| e.to_string())?;
    Ok(indexf::stats(&idx, &baked_roots))
}

#[tauri::command]
fn search_folders(state: State<'_, AppState>, query: String, limit: Option<usize>) -> Vec<indexf::FolderHit> {
    let pins = {
        let s = state.store.lock().unwrap();
        s.pins.iter().map(|p| p.path.clone()).collect::<Vec<_>>()
    };
    let idx = state.index.lock().unwrap();
    indexf::search(&idx, &query, &pins, limit.unwrap_or(40))
}

// ---------- workspace tree & file index ----------

#[tauri::command]
fn workspace_stats(state: State<'_, AppState>) -> workspace::WorkspaceStats {
    let roots = {
        let s = state.store.lock().unwrap();
        effective_roots(&s.settings)
    };
    let idx = state.workspace.lock().unwrap();
    workspace::stats(&idx, &roots)
}

#[tauri::command]
async fn rebuild_workspace_index(state: State<'_, AppState>) -> Result<workspace::WorkspaceStats, String> {
    let roots = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        effective_roots(&s.settings)
    };
    let fresh = tauri::async_runtime::spawn_blocking(move || workspace::scan(&roots))
        .await
        .map_err(|e| e.to_string())?;
    let index_path = store::app_data_dir().join("workspace-index.json");
    {
        let mut idx = state.workspace.lock().map_err(|e| e.to_string())?;
        *idx = fresh;
        idx.save(&index_path)?;
    }
    let roots = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        effective_roots(&s.settings)
    };
    let idx = state.workspace.lock().map_err(|e| e.to_string())?;
    Ok(workspace::stats(&idx, &roots))
}

#[tauri::command]
fn list_workspace_dir(state: State<'_, AppState>, path: String) -> Result<Vec<workspace::TreeEntry>, String> {
    let roots = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        effective_roots(&s.settings)
    };
    workspace::list_dir(&path, &roots)
}

#[tauri::command]
fn create_workspace_folder(state: State<'_, AppState>, parent: String, name: String) -> Result<String, String> {
    let roots = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        effective_roots(&s.settings)
    };
    workspace::create_folder(&parent, &name, &roots)
}

#[tauri::command]
fn search_workspace(state: State<'_, AppState>, query: String, limit: Option<usize>) -> Vec<workspace::FileHit> {
    let idx = state.workspace.lock().unwrap();
    workspace::search(&idx, &query, limit.unwrap_or(80))
}

#[tauri::command]
fn workspace_agents_path(state: State<'_, AppState>, folder: String) -> Result<String, String> {
    let roots = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        effective_roots(&s.settings)
    };
    workspace::agents_path(&folder, &roots)
}

// ---------- model catalog ----------

#[tauri::command]
fn list_models(
    state: State<'_, AppState>,
    version_id: String,
    refresh: Option<bool>,
) -> Result<models::ModelCatalog, String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    let v = versions
        .iter()
        .find(|v| v.id == version_id)
        .ok_or_else(|| format!("Installation '{}' is not detected", version_id))?;
    Ok(models::catalog(
        &v.id,
        &v.name,
        &v.binary,
        &v.kind,
        refresh.unwrap_or(false),
    ))
}

// ---------- MCP commands ----------

#[tauri::command]
fn list_mcps(state: State<'_, AppState>) -> Vec<configf::McpRow> {
    let (aliases, default) = aliases_and_default(&state);
    configf::list_mcps(&aliases, &default)
}

#[tauri::command]
fn toggle_mcp(state: State<'_, AppState>, version_id: String, name: String, enable: bool) -> Result<(), String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    let v = versions
        .iter()
        .find(|v| v.id == version_id)
        .ok_or_else(|| format!("Installation '{}' is not detected", version_id))?
        .clone();
    configf::toggle_mcp(&versions, &v, &name, enable)
}

#[tauri::command]
fn remove_disabled_mcps(state: State<'_, AppState>) -> Result<usize, String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::remove_disabled_mcps(&versions)
}

#[tauri::command]
fn install_mcp(state: State<'_, AppState>, name: String, target_ids: Vec<String>) -> Result<usize, String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::install_mcp(&versions, &target_ids, &name)
}

#[tauri::command]
fn add_mcp(state: State<'_, AppState>, name: String, entry: Value, target_ids: Vec<String>) -> Result<usize, String> {
    if target_ids.is_empty() {
        return Err("Pick at least one target version".into());
    }
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::add_mcp(&versions, &target_ids, &name, entry)
}

#[tauri::command]
fn remove_mcp(state: State<'_, AppState>, name: String, target_ids: Vec<String>) -> Result<usize, String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::remove_mcp(&versions, &target_ids, &name)
}

#[tauri::command]
fn get_mcp_entry(state: State<'_, AppState>, version_id: String, name: String) -> Result<String, String> {
    let v = find_version(&state, &version_id)?;
    configf::get_mcp_entry(&v, &name)
}

#[tauri::command]
fn save_mcp_entry(
    state: State<'_, AppState>,
    version_id: String,
    name: String,
    json_text: String,
) -> Result<(), String> {
    let v = find_version(&state, &version_id)?;
    configf::save_mcp_entry(&v, &name, &json_text)
}

// ---------- skills commands ----------

#[tauri::command]
fn list_skills(state: State<'_, AppState>) -> Vec<configf::SkillRow> {
    let (aliases, default) = aliases_and_default(&state);
    configf::list_skills(&aliases, &default)
}

#[tauri::command]
fn install_skill_path(
    state: State<'_, AppState>,
    source_path: String,
    target_ids: Vec<String>,
) -> Result<usize, String> {
    if target_ids.is_empty() {
        return Err("Pick at least one target version".into());
    }
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::install_skill_from_path(&versions, &target_ids, &source_path)
}

#[tauri::command]
fn install_skill_files(
    state: State<'_, AppState>,
    skill_name: String,
    files: Vec<configf::SkillFileInput>,
    target_ids: Vec<String>,
    provenance: configf::SkillProvenance,
) -> Result<configf::SkillInstallOutcome, String> {
    if target_ids.is_empty() {
        return Err("Pick at least one target version".into());
    }
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::install_skill_files(&versions, &target_ids, &skill_name, &files, &provenance)
}

#[tauri::command]
fn create_skill(
    state: State<'_, AppState>,
    name: String,
    description: String,
    body: String,
    target_ids: Vec<String>,
) -> Result<usize, String> {
    if target_ids.is_empty() {
        return Err("Pick at least one target version".into());
    }
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::create_skill(&versions, &target_ids, &name, &description, &body)
}

#[tauri::command]
fn remove_skill_local(state: State<'_, AppState>, version_id: String, name: String) -> Result<(), String> {
    let v = find_version(&state, &version_id)?;
    configf::remove_skill_local(&v, &name)
}

#[tauri::command]
fn unlink_shared_path(state: State<'_, AppState>, version_id: String, path: String) -> Result<usize, String> {
    let v = find_version(&state, &version_id)?;
    configf::unlink_shared_path(&v, &path)
}

#[tauri::command]
fn preview_skill(path: String) -> Result<String, String> {
    configf::preview_skill(&path)
}

// ---------- config raw edit & backups ----------

#[tauri::command]
fn get_config_raw(state: State<'_, AppState>, version_id: String) -> Result<String, String> {
    let v = find_version(&state, &version_id)?;
    std::fs::read_to_string(&v.config_file).map_err(|e| format!("Cannot read {}: {}", v.config_file, e))
}

#[tauri::command]
fn save_config_raw(state: State<'_, AppState>, version_id: String, text: String) -> Result<(), String> {
    let v = find_version(&state, &version_id)?;
    let doc: Value =
        serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("Invalid JSON: {}", e))?;
    if !doc.is_object() {
        return Err("Config must be a JSON object".into());
    }
    configf::save_config_raw_doc(&v, &doc)
}

#[tauri::command]
fn backup_all(state: State<'_, AppState>) -> Result<usize, String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::backup_all(&versions)
}

#[tauri::command]
fn list_backups() -> Vec<configf::BackupInfo> {
    configf::list_backups()
}

#[tauri::command]
fn restore_backup(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    configf::restore_backup(&versions, &id)
}

#[tauri::command]
fn read_backup(id: String) -> Result<String, String> {
    configf::read_backup(&id)
}

// ---------- AGENTS.md ----------

#[tauri::command]
fn list_agents(state: State<'_, AppState>) -> Vec<agents::AgentsFile> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    let (managed, pins, recents) = {
        let s = state.store.lock().unwrap();
        (
            s.agents_projects.clone(),
            s.pins.iter().map(|p| p.path.clone()).collect::<Vec<_>>(),
            s.recents.iter().map(|r| r.path.clone()).collect::<Vec<_>>(),
        )
    };
    let mut projects: Vec<String> = Vec::new();
    for p in managed.iter().chain(pins.iter()).chain(recents.iter()) {
        if !projects.iter().any(|e| e.eq_ignore_ascii_case(p)) {
            projects.push(p.clone());
        }
    }
    agents::collect(&versions, &projects, &managed)
}

#[tauri::command]
fn read_agents(path: String) -> Result<String, String> {
    agents::read(&path)
}

#[tauri::command]
fn save_agents(path: String, text: String) -> Result<Option<String>, String> {
    agents::save(&path, &text)
}

#[tauri::command]
fn delete_agents(path: String) -> Result<(), String> {
    agents::delete(&path)
}

#[tauri::command]
fn add_agents_project(state: State<'_, AppState>, path: String) -> Result<Vec<String>, String> {
    let dir = validated_project(&state, &path)?;
    let identity = project_identity(&dir);
    let projects = {
        let mut s = state.store.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = s.agents_projects.iter_mut().find(|p| project_identity(p) == identity) {
            *existing = dir;
        } else {
            s.agents_projects.push(dir);
        }
        s.agents_projects.clone()
    };
    state.save_store()?;
    Ok(projects)
}

#[tauri::command]
fn remove_agents_project(state: State<'_, AppState>, path: String) -> Result<Vec<String>, String> {
    let identity = project_identity(&path);
    let projects = {
        let mut s = state.store.lock().map_err(|e| e.to_string())?;
        if s.project_links.contains_key(&identity) {
            return Err("Unlink this project from agentmemory before removing it from AGENTS.md management.".into());
        }
        s.agents_projects.retain(|p| project_identity(p) != identity);
        s.project_links.remove(&identity);
        s.agents_projects.clone()
    };
    state.save_store()?;
    Ok(projects)
}

#[tauri::command]
fn list_project_links(state: State<'_, AppState>) -> Result<Vec<project_link::ProjectLinkView>, String> {
    let (projects, links) = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        (s.agents_projects.clone(), s.project_links.clone())
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for path in projects {
        let identity = project_identity(&path);
        if !seen.insert(identity.clone()) {
            continue;
        }
        out.push(project_link::view(&path, links.get(&identity)));
    }
    out.sort_by(|a, b| {
        a.label
            .to_ascii_lowercase()
            .cmp(&b.label.to_ascii_lowercase())
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(out)
}

#[tauri::command]
fn preview_project_link(
    state: State<'_, AppState>,
    path: String,
    key_override: Option<String>,
) -> Result<project_link::ProjectLinkPreview, String> {
    let dir = managed_project(&state, &path)?;
    let (link, others) = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        (
            s.project_links.get(&project_identity(&dir)).cloned(),
            other_link_keys(&s, &dir),
        )
    };
    project_link::preview(&dir, key_override.as_deref(), link.as_ref(), &others)
}

#[tauri::command]
fn apply_project_link(
    state: State<'_, AppState>,
    path: String,
    key_override: Option<String>,
    force: Option<bool>,
) -> Result<project_link::ProjectLinkMutation, String> {
    let dir = managed_project(&state, &path)?;
    let identity = project_identity(&dir);
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    let existing = s.project_links.get(&identity).cloned();
    let others = other_link_keys(&s, &dir);
    let outcome = project_link::apply(
        &dir,
        key_override.as_deref(),
        existing.as_ref(),
        &others,
        force.unwrap_or(false),
    )?;
    let linked_at = existing
        .as_ref()
        .filter(|link| link.key == outcome.key)
        .map(|link| link.linked_at)
        .unwrap_or_else(now_secs);
    s.project_links.insert(
        identity.clone(),
        ProjectLink {
            key: outcome.key,
            linked_at,
            block_version: project_link::BLOCK_VERSION,
        },
    );
    if let Some(entry) = s.agents_projects.iter_mut().find(|p| project_identity(p) == identity) {
        *entry = dir.clone();
    }
    let view = project_link::view(&dir, s.project_links.get(&identity));
    s.save(&state.store_path)?;
    Ok(project_link::ProjectLinkMutation {
        changed: outcome.changed,
        backup: outcome.backup,
        warning: None,
        view,
    })
}

#[tauri::command]
fn remove_project_block(state: State<'_, AppState>, path: String) -> Result<project_link::ProjectLinkMutation, String> {
    let dir = managed_project(&state, &path)?;
    let outcome = project_link::remove_managed_block(&dir)?;
    let link = {
        let s = state.store.lock().map_err(|e| e.to_string())?;
        s.project_links.get(&project_identity(&dir)).cloned()
    };
    Ok(project_link::ProjectLinkMutation {
        changed: outcome.changed,
        backup: outcome.backup,
        warning: None,
        view: project_link::view(&dir, link.as_ref()),
    })
}

#[tauri::command]
fn unlink_project(state: State<'_, AppState>, path: String) -> Result<project_link::ProjectLinkMutation, String> {
    let dir = managed_project(&state, &path)?;
    let identity = project_identity(&dir);
    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    if !s.project_links.contains_key(&identity) {
        return Err("This project is not linked to agentmemory.".into());
    }
    let (changed, backup, warning) = match project_link::remove_managed_block(&dir) {
        Ok(outcome) => (outcome.changed, outcome.backup, None),
        Err(error) => (false, None, Some(error)),
    };
    s.project_links.remove(&identity);
    let view = project_link::view(&dir, None);
    s.save(&state.store_path)?;
    Ok(project_link::ProjectLinkMutation {
        changed,
        backup,
        warning,
        view,
    })
}

#[tauri::command]
fn project_memory_key(state: State<'_, AppState>, path: String) -> Result<String, String> {
    let dir = managed_project(&state, &path)?;
    let s = state.store.lock().map_err(|e| e.to_string())?;
    s.project_links
        .get(&project_identity(&dir))
        .map(|link| link.key.clone())
        .ok_or_else(|| "This project is not linked to agentmemory.".to_string())
}

#[tauri::command]
fn open_agents_backups_dir() -> Result<(), String> {
    agents::open_backups_dir()
}

#[tauri::command]
fn open_backups_dir() -> Result<(), String> {
    launch::open_with_os(&store::app_data_dir().join("backups").to_string_lossy())
}

// ---------- launch & shell ----------

#[tauri::command]
fn launch_opencode(
    state: State<'_, AppState>,
    version_id: String,
    folder: String,
    args: Option<String>,
) -> Result<(), String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    let v = versions
        .iter()
        .find(|v| v.id.eq_ignore_ascii_case(&version_id))
        .ok_or_else(|| format!("OpenCode installation '{}' was not found on PATH", version_id))?;
    let terminal = state.store.lock().map_err(|e| e.to_string())?.settings.terminal.clone();
    let preset_args = state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .launch_args
        .get(&v.id.to_ascii_lowercase())
        .cloned()
        .unwrap_or_default();
    let effective_args = match args {
        Some(explicit) if !explicit.trim().is_empty() => explicit,
        _ => preset_args,
    };
    launch::launch_opencode(&v.binary, &v.kind, &folder, &effective_args, &terminal)?;

    let mut s = state.store.lock().map_err(|e| e.to_string())?;
    if s.settings.record_recents {
        s.recents
            .retain(|r| !(r.path.eq_ignore_ascii_case(&folder) && r.version == v.id));
        s.recents.push(Recent {
            path: folder,
            version: v.id.clone(),
            at: now_secs(),
        });
        s.recents.sort_by_key(|r| std::cmp::Reverse(r.at));
        s.recents.truncate(40);
    }
    drop(s);
    let _ = state.save_store();
    Ok(())
}

#[tauri::command]
fn launch_terminal(state: State<'_, AppState>, folder: String) -> Result<(), String> {
    let terminal = state.store.lock().map_err(|e| e.to_string())?.settings.terminal.clone();
    launch::launch_terminal(&folder, &terminal)
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    launch::open_with_os(&path)
}

#[tauri::command]
fn open_config_folder(state: State<'_, AppState>, version_id: String) -> Result<(), String> {
    let v = find_version(&state, &version_id)?;
    launch::open_with_os(&v.config_dir)
}

#[tauri::command]
fn open_config_file(state: State<'_, AppState>, version_id: String) -> Result<(), String> {
    let v = find_version(&state, &version_id)?;
    launch::open_with_os(&v.config_file)
}

#[tauri::command]
fn open_data_dir() -> Result<(), String> {
    launch::open_with_os(&store::app_data_dir().to_string_lossy())
}

#[tauri::command]
fn create_shortcut(state: State<'_, AppState>, version_id: String, folder: String) -> Result<String, String> {
    let v = find_version(&state, &version_id)?;
    launch::create_desktop_shortcut(&v.binary, &v.kind, &folder, &v.id)
}

#[tauri::command]
fn open_shared_skills_dir(state: State<'_, AppState>) -> Result<(), String> {
    let (aliases, default) = aliases_and_default(&state);
    let versions = detect::light_versions(&aliases, &default);
    let mut root: Option<PathBuf> = None;
    for v in &versions {
        if let Ok(raw) = std::fs::read_to_string(&v.config_file) {
            if let Ok(doc) = serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')) {
                if let Some(arr) = doc.get("skills").and_then(|s| s.as_array()) {
                    for item in arr {
                        if let Some(p) = item.as_str() {
                            let pb = PathBuf::from(p);
                            if pb.is_dir() {
                                root = Some(pb);
                                break;
                            }
                        }
                    }
                }
            }
        }
        if root.is_some() {
            break;
        }
    }
    let target = root.unwrap_or_else(|| {
        dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".config")
            .join("opencode")
            .join("skills")
    });
    launch::open_with_os(&target.to_string_lossy())
}

#[tauri::command]
fn export_settings(state: State<'_, AppState>) -> Result<String, String> {
    let target_dir = dirs::download_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let filename = format!("opencode-control-centre-settings-{}.json", now_secs());
    let dest = target_dir.join(filename);
    std::fs::copy(&state.store_path, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

// ---------- app entry ----------

fn main() {
    let state = AppState::new();
    let shortcut_enabled = state.store.lock().unwrap().settings.shortcut_enabled;
    let auto_rebuild = state.store.lock().unwrap().settings.auto_rebuild_index;

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            toggle_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        toggle_window(app);
                    }
                })
                .build(),
        )
        .manage(state)
        .manage(UpdaterState::default())
        .setup(move |app| {
            if shortcut_enabled {
                let _ = app.global_shortcut().register(shortcut());
            }

            // Start maximized: a normal decorated window filling the monitor,
            // never a floating small window and never borderless fullscreen.
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.maximize();
            }

            // Hide instead of close → stays available in the tray.
            if let Some(window) = app.get_webview_window("main") {
                let window_for_cb = window.clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        let handle = window_for_cb.app_handle().clone();
                        let close_to_tray = handle
                            .state::<AppState>()
                            .store
                            .lock()
                            .map(|s| s.settings.close_to_tray)
                            .unwrap_or(true);
                        if close_to_tray {
                            api.prevent_close();
                            let _ = window_for_cb.hide();
                        }
                    }
                });
            }

            // Tray icon with quick actions.
            let open_i = MenuItemBuilder::with_id("open", "Open Control Centre").build(app)?;
            let rescan_i = MenuItemBuilder::with_id("rescan", "Rescan Folders Index").build(app)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let menu = MenuBuilder::new(app)
                .item(&open_i)
                .item(&rescan_i)
                .item(&sep)
                .item(&quit_i)
                .build()?;

            let _tray = TrayIconBuilder::with_id("main")
                .icon(tauri::include_image!("icons/32x32.png"))
                .tooltip("OpenCode Control Centre")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_window(app),
                    "rescan" => {
                        let handle = app.clone();
                        std::thread::spawn(move || rebuild_index_blocking(&handle));
                    }
                    "quit" => quit_app(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button, button_state, ..
                    } = event
                    {
                        if button == MouseButton::Left && button_state == MouseButtonState::Up {
                            toggle_window(tray.app_handle());
                        }
                    }
                })
                .build(app)?;

            // Warm up the folder index in the background so the first search is instant.
            if auto_rebuild {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    // small delay so window paint is not blocked
                    std::thread::sleep(std::time::Duration::from_millis(400));
                    rebuild_index_blocking(&handle);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            detect_versions,
            get_settings,
            update_settings,
            reset_settings,
            set_alias,
            list_launch_args,
            set_launch_args,
            get_diagnostics,
            list_pins,
            add_pin,
            remove_pin,
            list_recents,
            clear_recents,
            index_stats,
            rebuild_index,
            search_folders,
            workspace_stats,
            rebuild_workspace_index,
            list_workspace_dir,
            create_workspace_folder,
            search_workspace,
            workspace_agents_path,
            list_models,
            list_mcps,
            toggle_mcp,
            remove_disabled_mcps,
            install_mcp,
            add_mcp,
            remove_mcp,
            get_mcp_entry,
            save_mcp_entry,
            list_skills,
            install_skill_path,
            install_skill_files,
            create_skill,
            remove_skill_local,
            unlink_shared_path,
            preview_skill,
            get_config_raw,
            save_config_raw,
            backup_all,
            list_backups,
            restore_backup,
            read_backup,
            open_backups_dir,
            list_agents,
            read_agents,
            save_agents,
            delete_agents,
            add_agents_project,
            remove_agents_project,
            list_project_links,
            preview_project_link,
            apply_project_link,
            remove_project_block,
            unlink_project,
            project_memory_key,
            open_agents_backups_dir,
            launch_opencode,
            launch_terminal,
            open_path,
            open_config_folder,
            open_config_file,
            open_data_dir,
            create_shortcut,
            open_shared_skills_dir,
            export_settings,
            memory::memory_snapshot,
            memory::memory_memories,
            memory::memory_memory,
            memory::memory_lessons,
            memory::memory_lesson_search,
            memory::memory_sessions,
            memory::memory_observations,
            memory::memory_graph,
            memory::memory_audit,
            memory::memory_search,
            memory::memory_remember,
            memory::memory_forget,
            memory::memory_lesson_forget,
            updater_state,
            check_for_updates,
            download_update,
            install_update,
            open_update_release,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenCode Control Centre");
}
