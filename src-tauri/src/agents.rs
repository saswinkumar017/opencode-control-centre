//! AGENTS.md management: global instruction files inside each installation's
//! config home, plus project-level files for folders the user chooses.
//!
//! Every write is backed up first, every target must be an absolute path whose
//! file name is exactly `AGENTS.md`, and deletions are recoverable.

use crate::detect;
use crate::store::{app_data_dir, sanitize_token};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Clone, Debug)]
pub struct AgentsFile {
    pub path: String,
    pub scope: String, // global | project
    pub owner: String, // installation id or project folder
    pub label: String, // display name
    pub exists: bool,
    pub size: u64,
    pub modified: u64,
    pub managed: bool,
}

pub fn backups_dir() -> PathBuf {
    app_data_dir().join("agents-backups")
}

fn recycle_dir() -> PathBuf {
    app_data_dir().join("recycle").join("agents")
}

fn stamp() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
        .to_string()
}

fn file_info(path: &Path) -> (bool, u64, u64) {
    match fs::metadata(path) {
        Ok(meta) if meta.is_file() => {
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            (true, meta.len(), modified)
        }
        _ => (false, 0, 0),
    }
}

fn project_label(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| path.to_string())
}

/// Build the list shown on the AGENTS.md page. `projects` is already
/// de-duplicated by the caller; `managed` marks the ones saved by the user.
pub fn collect(versions: &[detect::VersionInfo], projects: &[String], managed: &[String]) -> Vec<AgentsFile> {
    let mut out = Vec::new();
    for v in versions {
        let path = Path::new(&v.config_dir).join("AGENTS.md");
        let (exists, size, modified) = file_info(&path);
        out.push(AgentsFile {
            path: path.to_string_lossy().to_string(),
            scope: "global".into(),
            owner: v.id.clone(),
            label: v.name.clone(),
            exists,
            size,
            modified,
            managed: false,
        });
    }
    for project in projects {
        let path = Path::new(project).join("AGENTS.md");
        let (exists, size, modified) = file_info(&path);
        out.push(AgentsFile {
            path: path.to_string_lossy().to_string(),
            scope: "project".into(),
            owner: project.clone(),
            label: project_label(project),
            exists,
            size,
            modified,
            managed: managed.iter().any(|m| m.eq_ignore_ascii_case(project)),
        });
    }
    // Global first, then existing files, then alphabetical labels.
    out.sort_by(|a, b| {
        a.scope
            .cmp(&b.scope)
            .then_with(|| b.exists.cmp(&a.exists))
            .then_with(|| a.label.to_ascii_lowercase().cmp(&b.label.to_ascii_lowercase()))
    });
    out
}

fn validated(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if !p.is_absolute() {
        return Err("AGENTS.md path must be absolute".into());
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Path traversal is not allowed".into());
    }
    let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
    if !name.eq_ignore_ascii_case("AGENTS.md") {
        return Err("Only files named AGENTS.md can be managed".into());
    }
    Ok(p)
}

fn backup_to(path: &Path, dir: &Path) -> Result<Option<PathBuf>, String> {
    if !path.is_file() {
        return Ok(None);
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let token: String = sanitize_token(&path.to_string_lossy()).chars().take(48).collect();
    let dst = dir.join(format!("{}-AGENTS-{}.md", token, stamp()));
    fs::copy(path, &dst).map_err(|e| e.to_string())?;
    Ok(Some(dst))
}

pub(crate) fn save_to(path: &Path, text: &str, backup_dir: &Path) -> Result<Option<PathBuf>, String> {
    if text.len() > 2 * 1024 * 1024 {
        return Err("AGENTS.md is too large to save (> 2 MB)".into());
    }
    let parent = path
        .parent()
        .ok_or_else(|| "AGENTS.md must live inside a folder".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let backup = backup_to(path, backup_dir)?;
    let tmp = path.with_extension("md.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(backup)
}

fn delete_to(path: &Path, recycle: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err("AGENTS.md not found".into());
    }
    fs::create_dir_all(recycle).map_err(|e| e.to_string())?;
    let token: String = sanitize_token(&path.to_string_lossy()).chars().take(48).collect();
    let dst = recycle.join(format!("{}-AGENTS-{}.md", token, stamp()));
    fs::copy(path, &dst).map_err(|e| e.to_string())?;
    fs::remove_file(path).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn read(path: &str) -> Result<String, String> {
    let p = validated(path)?;
    let meta = fs::metadata(&p).map_err(|_| "AGENTS.md not found".to_string())?;
    if meta.len() > 2 * 1024 * 1024 {
        return Err("AGENTS.md is too large to open (> 2 MB)".into());
    }
    fs::read_to_string(&p).map_err(|e| e.to_string())
}

/// Save an AGENTS.md in place. Returns the backup path when a previous version
/// existed.
pub fn save(path: &str, text: &str) -> Result<Option<String>, String> {
    let p = validated(path)?;
    let backup = save_to(&p, text, &backups_dir())?;
    Ok(backup.map(|b| b.to_string_lossy().to_string()))
}

pub fn delete(path: &str) -> Result<(), String> {
    let p = validated(path)?;
    delete_to(&p, &recycle_dir())
}

pub fn open_backups_dir() -> Result<(), String> {
    let dir = backups_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    crate::launch::open_with_os(&dir.to_string_lossy())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "occ-agents-{}-{}-{}",
            tag,
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn version(id: &str, config_dir: &Path) -> detect::VersionInfo {
        detect::VersionInfo {
            id: id.into(),
            name: id.into(),
            binary: format!("C:\\bin\\{}.cmd", id),
            kind: "cmd".into(),
            version: "1.0.0".into(),
            layout: "v1".into(),
            has_config: true,
            config_error: None,
            config_dir: config_dir.to_string_lossy().to_string(),
            config_file: config_dir.join("opencode.json").to_string_lossy().to_string(),
            mcp_total: 0,
            mcp_enabled: 0,
            skills_local: 0,
            skills_shared: 0,
            wrapper: true,
            is_default: false,
        }
    }

    #[test]
    fn validates_only_absolute_agents_md_paths() {
        assert!(validated(r"C:\Projects\demo\AGENTS.md").is_ok());
        assert!(validated(r"C:\Projects\demo\agents.md").is_ok());
        assert!(validated(r"C:\Projects\demo\README.md").is_err());
        assert!(validated("AGENTS.md").is_err());
        assert!(validated(r"C:\Projects\..\AGENTS.md").is_err());
        assert!(validated(r"C:\Projects\demo\AGENTS.md.bak").is_err());
    }

    #[test]
    fn collect_reports_existing_and_missing_files() {
        let root = temp_dir("collect");
        let global = root.join("opencode");
        let project = root.join("my-app");
        fs::create_dir_all(&global).unwrap();
        fs::create_dir_all(&project).unwrap();
        fs::write(global.join("AGENTS.md"), "# global").unwrap();
        let items = collect(
            &[version("opencode", &global)],
            &[project.to_string_lossy().to_string()],
            &[],
        );
        let g = items.iter().find(|i| i.scope == "global").unwrap();
        let p = items.iter().find(|i| i.scope == "project").unwrap();
        assert!(g.exists);
        assert!(!p.exists);
        assert_eq!(p.label, "my-app");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_creates_file_and_backup_then_reads_back() {
        let root = temp_dir("save");
        let file = root.join("project").join("AGENTS.md");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let backups = root.join("backups");
        assert!(save_to(&file, "# first", &backups).unwrap().is_none());
        assert_eq!(fs::read_to_string(&file).unwrap(), "# first");
        let backup = save_to(&file, "# second", &backups).unwrap();
        assert!(backup.unwrap().is_file());
        assert_eq!(fs::read_to_string(&file).unwrap(), "# second");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn delete_moves_file_to_recycle() {
        let root = temp_dir("delete");
        let file = root.join("AGENTS.md");
        fs::write(&file, "# rules").unwrap();
        let recycle = root.join("recycle");
        delete_to(&file, &recycle).unwrap();
        assert!(!file.exists());
        let moved: Vec<_> = fs::read_dir(&recycle).unwrap().flatten().collect();
        assert_eq!(moved.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn oversized_writes_are_rejected() {
        let root = temp_dir("oversize");
        let file = root.join("AGENTS.md");
        let big = "x".repeat(2 * 1024 * 1024 + 1);
        assert!(save_to(&file, &big, &root.join("backups")).is_err());
        assert!(!file.exists());
        let _ = fs::remove_dir_all(&root);
    }
}
