use crate::detect;
use crate::store::{app_data_dir, now_secs, sanitize_token};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

// ---------- low-level helpers ----------

fn backups_dir() -> PathBuf {
    app_data_dir().join("backups")
}

fn recycle_dir() -> PathBuf {
    app_data_dir().join("recycle")
}

fn load_doc(config_file: &Path) -> Result<Value, String> {
    let raw = fs::read_to_string(config_file).map_err(|e| format!("Cannot read {}: {}", config_file.display(), e))?;
    let raw = raw.trim_start_matches('\u{feff}');
    serde_json::from_str::<Value>(raw).map_err(|e| format!("Invalid JSON in {}: {}", config_file.display(), e))
}

/// Backup the config file before any mutation, then atomically replace it.
/// Returns the backup path on success.
fn backup_file(config_file: &Path, version_id: &str) -> Result<Option<PathBuf>, String> {
    if !config_file.exists() {
        return Ok(None);
    }
    let dir = backups_dir().join(sanitize_token(version_id));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = chrono_stamp();
    let dest = dir.join(format!("opencode-{}.json", stamp));
    fs::copy(config_file, &dest).map_err(|e| format!("Backup failed: {}", e))?;
    prune_backups(&dir, 30);
    Ok(Some(dest))
}

fn chrono_stamp() -> String {
    // YYYYMMDD-HHMMSS without pulling in chrono
    let secs = now_secs();
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let (h, mi, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let mut days_since_epoch = days as i64;
    let mut y = 1970i64;
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let diy = if leap { 366 } else { 365 };
        if days_since_epoch < diy {
            break;
        }
        days_since_epoch -= diy;
        y += 1;
    }
    let mut m = 1u32;
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let dim = match m {
            1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
            4 | 6 | 9 | 11 => 30,
            2 => {
                if leap {
                    29
                } else {
                    28
                }
            }
            _ => 30,
        } as i64;
        if days_since_epoch < dim {
            break;
        }
        days_since_epoch -= dim;
        m += 1;
    }
    format!("{:04}{:02}{:02}-{:02}{:02}{:02}", y, m, days_since_epoch + 1, h, mi, s)
}

fn prune_backups(dir: &Path, keep: usize) {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .map(|rd| rd.flatten().map(|e| e.path()).collect())
        .unwrap_or_default();
    files.sort();
    if files.len() > keep {
        for f in files.iter().take(files.len() - keep) {
            let _ = fs::remove_file(f);
        }
    }
}

fn atomic_write_json(path: &Path, doc: &Value) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(doc).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn mutate_config<F>(version: &detect::VersionInfo, f: F) -> Result<(), String>
where
    F: FnOnce(&mut Value) -> Result<(), String>,
{
    let path = PathBuf::from(&version.config_file);
    let mut doc = if path.exists() {
        load_doc(&path)?
    } else {
        // Config not created yet: start from an empty object.
        Value::Object(Map::new())
    };
    f(&mut doc)?;
    backup_file(&path, &version.id)?;
    atomic_write_json(&path, &doc)
}

/// Get a mutable handle to the MCP container plus its layout.
/// v2 stores servers under `mcp.servers`, v1 stores them directly under `mcp`.
fn mcp_container_mut(doc: &mut Value) -> (&mut Map<String, Value>, &'static str) {
    if doc
        .get("mcp")
        .and_then(|m| m.get("servers"))
        .map(|s| s.is_object())
        .unwrap_or(false)
    {
        let servers = doc.get_mut("mcp").unwrap().get_mut("servers").unwrap();
        return (servers.as_object_mut().unwrap(), "v2");
    }
    if doc.get("mcp").map(|m| m.is_object()).unwrap_or(false) {
        return (doc.get_mut("mcp").unwrap().as_object_mut().unwrap(), "v1");
    }
    if !doc.get("mcp").map(|m| m.is_object()).unwrap_or(false) {
        doc["mcp"] = Value::Object(Map::new());
    }
    let container = doc.get_mut("mcp").unwrap();
    (container.as_object_mut().unwrap(), "v1")
}

fn mcp_container_immut(doc: &Value) -> Option<&Map<String, Value>> {
    detect::mcp_container_ref(doc)
}

/// v2 stores servers under `mcp.servers` and uses `disabled`; v1 stores them
/// directly under `mcp` and uses `enabled`. Never mix the two, or OpenCode
/// silently ignores the toggle.
fn doc_mcp_layout(doc: &Value) -> &'static str {
    if doc.pointer("/mcp/servers").map(|s| s.is_object()).unwrap_or(false) {
        "v2"
    } else {
        "v1"
    }
}

fn entry_enabled(entry: &Value, layout: &str) -> bool {
    detect::mcp_entry_enabled(entry, layout)
}

/// Write the canonical boolean flag for the given config layout and drop the
/// flag that OpenCode would ignore.
fn set_entry_enabled(entry: &mut Value, layout: &str, enable: bool) -> Result<(), String> {
    let obj = entry
        .as_object_mut()
        .ok_or_else(|| "MCP entry is not an object".to_string())?;
    if layout == "v2" {
        obj.remove("enabled");
        obj.insert("disabled".into(), Value::Bool(!enable));
    } else {
        obj.remove("disabled");
        obj.insert("enabled".into(), Value::Bool(enable));
    }
    Ok(())
}

fn normalize_entry_flags(entry: &mut Value, layout: &str) -> Result<(), String> {
    let enabled = entry_enabled(entry, layout);
    set_entry_enabled(entry, layout, enabled)
}

/// Remove every effectively-disabled MCP entry from a parsed config document.
/// Control Centre treats off as removed completely, so disabled entries are
/// deleted rather than kept as `disabled` flags. Returns whether anything changed.
fn remove_disabled_entries_in_doc(doc: &mut Value) -> bool {
    let layout = doc_mcp_layout(doc);
    let map = doc.get_mut("mcp").and_then(|m| {
        if layout == "v2" {
            m.get_mut("servers").and_then(|s| s.as_object_mut())
        } else {
            m.as_object_mut()
        }
    });
    let Some(map) = map else {
        return false;
    };
    let disabled: Vec<String> = map
        .iter()
        .filter(|(_, entry)| !entry_enabled(entry, layout))
        .map(|(name, _)| name.clone())
        .collect();
    let changed = !disabled.is_empty();
    for name in disabled {
        map.remove(&name);
    }
    changed
}

fn mcp_preview(entry: &Value) -> (String, String) {
    let ty = entry
        .get("type")
        .and_then(|t| t.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            if entry.get("url").is_some() {
                "remote".into()
            } else {
                "local".into()
            }
        });
    let preview = if let Some(cmd) = entry.get("command").and_then(|c| c.as_array()) {
        let parts: Vec<String> = cmd.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        let joined = parts.join(" ");
        if joined.chars().count() > 96 {
            joined.chars().take(95).collect::<String>() + "…"
        } else {
            joined
        }
    } else if let Some(url) = entry.get("url").and_then(|u| u.as_str()) {
        url.to_string()
    } else {
        "(no command)".to_string()
    };
    (ty, preview)
}

fn get_versions(
    aliases: &std::collections::HashMap<String, String>,
    default_version: &str,
) -> Vec<detect::VersionInfo> {
    detect::light_versions(aliases, default_version)
}

// ---------- MCP matrix ----------

#[derive(Serialize, Clone)]
pub struct McpCell {
    pub state: String, // enabled | disabled | missing
    #[serde(rename = "type")]
    pub kind: String,
    pub preview: String,
}

#[derive(Serialize)]
pub struct McpRow {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub preview: String,
    pub per_version: std::collections::HashMap<String, McpCell>,
}

pub fn list_mcps(aliases: &std::collections::HashMap<String, String>, default_version: &str) -> Vec<McpRow> {
    let versions = get_versions(aliases, default_version);
    list_mcps_from_versions(&versions)
}

fn list_mcps_from_versions(versions: &[detect::VersionInfo]) -> Vec<McpRow> {
    let mut union: BTreeSet<String> = BTreeSet::new();
    let mut docs: Vec<Option<Value>> = Vec::new();

    for v in versions {
        let doc = if v.has_config {
            load_doc(Path::new(&v.config_file)).ok()
        } else {
            None
        };
        if let Some(d) = &doc {
            if let Some(map) = mcp_container_immut(d) {
                union.extend(map.keys().cloned());
            }
        }
        docs.push(doc);
    }

    let mut rows = Vec::new();
    for name in union {
        let mut per_version = std::collections::HashMap::new();
        let mut first_type = "local".to_string();
        let mut first_preview = String::new();
        for (v, doc) in versions.iter().zip(docs.iter()) {
            let layout = doc.as_ref().map(doc_mcp_layout).unwrap_or("v1");
            let cell = match doc {
                Some(d) => match mcp_container_immut(d).and_then(|m| m.get(&name)) {
                    Some(entry) => {
                        let (ty, preview) = mcp_preview(entry);
                        if first_preview.is_empty() {
                            first_type = ty.clone();
                            first_preview = preview.clone();
                        }
                        McpCell {
                            state: if entry_enabled(entry, layout) {
                                "enabled".into()
                            } else {
                                "disabled".into()
                            },
                            kind: ty,
                            preview,
                        }
                    }
                    None => McpCell {
                        state: "missing".into(),
                        kind: "local".into(),
                        preview: String::new(),
                    },
                },
                None => McpCell {
                    state: "missing".into(),
                    kind: "local".into(),
                    preview: String::new(),
                },
            };
            per_version.insert(v.id.clone(), cell);
        }
        rows.push(McpRow {
            name,
            kind: first_type,
            preview: first_preview,
            per_version,
        });
    }
    rows
}

fn find_mcp_source(versions: &[detect::VersionInfo], name: &str, exclude_id: Option<&str>) -> Option<Value> {
    for v in versions {
        if exclude_id == Some(v.id.as_str()) {
            continue;
        }
        if let Ok(doc) = load_doc(Path::new(&v.config_file)) {
            if let Some(entry) = mcp_container_immut(&doc).and_then(|m| m.get(name)).cloned() {
                return Some(entry);
            }
        }
    }
    None
}

fn apply_mcp_toggle(
    container: &mut Map<String, Value>,
    layout: &str,
    name: &str,
    enable: bool,
    version_id: &str,
    source: Option<Value>,
) -> Result<(), String> {
    if !enable {
        // Off means removed completely, not disabled. A missing entry is
        // already removed, so this is intentionally idempotent.
        container.remove(name);
        return Ok(());
    }
    if let Some(entry) = container.get_mut(name) {
        return set_entry_enabled(entry, layout, true);
    }
    // Off removed the entry earlier, but the UI can still ask to turn it on.
    // Restore it from another installation instead of erroring out.
    let mut entry = source.ok_or_else(|| format!("MCP '{}' is not installed in {}", name, version_id))?;
    set_entry_enabled(&mut entry, layout, true)?;
    container.insert(name.to_string(), entry);
    Ok(())
}

pub fn toggle_mcp(
    versions: &[detect::VersionInfo],
    version: &detect::VersionInfo,
    name: &str,
    enable: bool,
) -> Result<(), String> {
    let source = if enable {
        find_mcp_source(versions, name, Some(version.id.as_str()))
    } else {
        None
    };
    mutate_config(version, |doc| {
        let (container, layout) = mcp_container_mut(doc);
        apply_mcp_toggle(container, layout, name, enable, &version.id, source.clone())
    })
}

pub fn install_mcp(versions: &[detect::VersionInfo], target_ids: &[String], name: &str) -> Result<usize, String> {
    let entry =
        find_mcp_source(versions, name, None).ok_or_else(|| format!("No version has MCP '{}' to copy from", name))?;
    let mut count = 0;
    for id in target_ids {
        if let Some(v) = versions.iter().find(|v| &v.id == id) {
            mutate_config(v, |doc| {
                let (container, layout) = mcp_container_mut(doc);
                let mut copy = entry.clone();
                normalize_entry_flags(&mut copy, layout)?;
                container.insert(name.to_string(), copy);
                Ok(())
            })?;
            count += 1;
        }
    }
    Ok(count)
}

fn validate_mcp_name(name: &str) -> Result<(), String> {
    let re = Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._\-]{0,63}$").unwrap();
    if !re.is_match(name) {
        return Err(
            "Name must start with a letter/digit and contain only letters, digits, '.', '_' or '-' (max 64 chars)"
                .into(),
        );
    }
    Ok(())
}

pub fn add_mcp(
    versions: &[detect::VersionInfo],
    target_ids: &[String],
    name: &str,
    mut entry: Value,
) -> Result<usize, String> {
    validate_mcp_name(name)?;
    if !entry.is_object() {
        return Err("MCP entry must be a JSON object".into());
    }
    let is_remote = entry.get("url").map(|u| u.is_string()).unwrap_or(false)
        || entry.get("type").and_then(|t| t.as_str()) == Some("remote");
    if is_remote {
        if entry
            .get("url")
            .and_then(|u| u.as_str())
            .map(|s| s.trim().is_empty())
            .unwrap_or(true)
        {
            return Err("Remote MCP requires a non-empty 'url'".into());
        }
        entry["type"] = Value::String("remote".into());
    } else {
        match entry.get("command").and_then(|c| c.as_array()) {
            Some(cmd)
                if !cmd.is_empty()
                    && cmd
                        .iter()
                        .all(|c| c.is_string() && !c.as_str().unwrap_or("").trim().is_empty()) =>
            {
                entry["type"] = Value::String("local".into());
            }
            _ => return Err("Local MCP requires 'command' as a non-empty array of strings".into()),
        }
    }
    let mut count = 0;
    for id in target_ids {
        if let Some(v) = versions.iter().find(|v| &v.id == id) {
            mutate_config(v, |doc| {
                let (container, layout) = mcp_container_mut(doc);
                let mut copy = entry.clone();
                normalize_entry_flags(&mut copy, layout)?;
                container.insert(name.to_string(), copy);
                Ok(())
            })?;
            count += 1;
        }
    }
    Ok(count)
}

pub fn remove_mcp(versions: &[detect::VersionInfo], target_ids: &[String], name: &str) -> Result<usize, String> {
    let mut count = 0;
    for id in target_ids {
        if let Some(v) = versions.iter().find(|v| &v.id == id) {
            let path = PathBuf::from(&v.config_file);
            if !path.exists() {
                continue;
            }
            mutate_config(v, |doc| {
                let (container, _) = mcp_container_mut(doc);
                container.remove(name);
                Ok(())
            })?;
            count += 1;
        }
    }
    Ok(count)
}

pub fn get_mcp_entry(version: &detect::VersionInfo, name: &str) -> Result<String, String> {
    let doc = load_doc(Path::new(&version.config_file))?;
    let entry = mcp_container_immut(&doc)
        .and_then(|m| m.get(name))
        .ok_or_else(|| format!("MCP '{}' not found in {}", name, version.id))?;
    serde_json::to_string_pretty(entry).map_err(|e| e.to_string())
}

pub fn save_mcp_entry(version: &detect::VersionInfo, name: &str, json_text: &str) -> Result<(), String> {
    validate_mcp_name(name)?;
    let entry: Value =
        serde_json::from_str(json_text.trim_start_matches('\u{feff}')).map_err(|e| format!("Invalid JSON: {}", e))?;
    if !entry.is_object() {
        return Err("MCP entry must be a JSON object".into());
    }
    mutate_config(version, |doc| {
        let (container, layout) = mcp_container_mut(doc);
        let mut normalized = entry.clone();
        normalize_entry_flags(&mut normalized, layout)?;
        container.insert(name.to_string(), normalized);
        Ok(())
    })
}

/// Remove disabled MCP entries from every installation. Only files that
/// actually contain a disabled entry are rewritten, so untouched configs stay
/// byte-for-byte the same.
pub fn remove_disabled_mcps(versions: &[detect::VersionInfo]) -> Result<usize, String> {
    let mut changed_versions = 0usize;
    for v in versions {
        let path = PathBuf::from(&v.config_file);
        if !path.exists() {
            continue;
        }
        let mut doc = load_doc(&path)?;
        if remove_disabled_entries_in_doc(&mut doc) {
            backup_file(&path, &v.id)?;
            atomic_write_json(&path, &doc)?;
            changed_versions += 1;
        }
    }
    Ok(changed_versions)
}

// ---------- skills matrix ----------

#[derive(Serialize, Clone)]
pub struct SkillCell {
    pub state: String, // local | shared | missing
    pub path: String,
}

#[derive(Serialize)]
pub struct SkillRow {
    pub name: String,
    pub description: String,
    pub per_version: std::collections::HashMap<String, SkillCell>,
}

fn skill_dirs_in(dir: &Path) -> Vec<(String, PathBuf)> {
    match fs::read_dir(dir) {
        Ok(rd) => rd
            .flatten()
            .filter(|e| e.path().is_dir())
            .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            .collect(),
        Err(_) => Vec::new(),
    }
}

fn linked_paths(doc: &Value) -> Vec<PathBuf> {
    doc.get("skills")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| v.as_str().map(PathBuf::from)).collect())
        .unwrap_or_default()
}

fn skill_description(skill_dir: &Path) -> String {
    let file = skill_dir.join("SKILL.md");
    let Ok(raw) = fs::read_to_string(&file) else {
        return String::new();
    };
    let raw: String = raw.chars().take(8192).collect();
    let mut in_fm = false;
    for line in raw.lines() {
        let t = line.trim();
        if t == "---" {
            if in_fm {
                break; // end of frontmatter
            }
            in_fm = true;
            continue;
        }
        if in_fm {
            if let Some(rest) = t.strip_prefix("description:") {
                let d = rest.trim().trim_matches('"').trim_matches('\'');
                return if d.chars().count() > 220 {
                    d.chars().take(219).collect::<String>() + "…"
                } else {
                    d.to_string()
                };
            }
        }
    }
    String::new()
}

pub fn list_skills(aliases: &std::collections::HashMap<String, String>, default_version: &str) -> Vec<SkillRow> {
    let versions = get_versions(aliases, default_version);
    struct PerVer {
        local: std::collections::HashMap<String, PathBuf>,
        shared: std::collections::HashMap<String, PathBuf>,
    }
    let mut per_ver: Vec<PerVer> = Vec::new();
    let mut union: BTreeSet<String> = BTreeSet::new();

    for v in &versions {
        let config_dir = PathBuf::from(&v.config_dir);
        let local_map: std::collections::HashMap<String, PathBuf> =
            skill_dirs_in(&config_dir.join("skills")).into_iter().collect();
        let mut shared_map: std::collections::HashMap<String, PathBuf> = std::collections::HashMap::new();
        if let Ok(doc) = load_doc(Path::new(&v.config_file)) {
            for link in linked_paths(&doc) {
                for (name, path) in skill_dirs_in(&link) {
                    shared_map.entry(name).or_insert(path);
                }
            }
        }
        union.extend(local_map.keys().cloned());
        union.extend(shared_map.keys().cloned());
        per_ver.push(PerVer {
            local: local_map,
            shared: shared_map,
        });
    }

    let mut rows = Vec::new();
    for name in union {
        let mut description = String::new();
        let mut per_version = std::collections::HashMap::new();
        for (v, pv) in versions.iter().zip(per_ver.iter()) {
            let cell = if let Some(p) = pv.local.get(&name) {
                if description.is_empty() {
                    description = skill_description(p);
                }
                SkillCell {
                    state: "local".into(),
                    path: p.to_string_lossy().to_string(),
                }
            } else if let Some(p) = pv.shared.get(&name) {
                if description.is_empty() {
                    description = skill_description(p);
                }
                SkillCell {
                    state: "shared".into(),
                    path: p.to_string_lossy().to_string(),
                }
            } else {
                SkillCell {
                    state: "missing".into(),
                    path: String::new(),
                }
            };
            per_version.insert(v.id.clone(), cell);
        }
        rows.push(SkillRow {
            name,
            description,
            per_version,
        });
    }
    rows
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("create {}: {}", dst.display(), e))?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if ty.is_file() {
            fs::copy(entry.path(), &target).map_err(|e| format!("copy {}: {}", target.display(), e))?;
        }
    }
    Ok(())
}

fn move_to_recycle(src: &Path, version_id: &str, name: &str) -> Result<(), String> {
    let dir = recycle_dir().join(sanitize_token(version_id));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(format!("{}-{}", chrono_stamp(), sanitize_token(name)));
    if fs::rename(src, &dest).is_ok() {
        return Ok(());
    }
    copy_dir_recursive(src, &dest)?;
    fs::remove_dir_all(src).map_err(|e| e.to_string())
}

pub fn install_skill_from_path(
    versions: &[detect::VersionInfo],
    target_ids: &[String],
    source: &str,
) -> Result<usize, String> {
    let src = PathBuf::from(source);
    if !src.is_dir() {
        return Err(format!("'{}' is not a folder", source));
    }
    if !src.join("SKILL.md").exists() {
        return Err("That folder has no SKILL.md — it doesn't look like a skill folder.".into());
    }
    let folder_name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "Invalid source folder".to_string())?;
    let mut count = 0;
    for id in target_ids {
        if let Some(v) = versions.iter().find(|v| &v.id == id) {
            let skills_root = PathBuf::from(&v.config_dir).join("skills");
            fs::create_dir_all(&skills_root).map_err(|e| e.to_string())?;
            let dest = skills_root.join(&folder_name);
            if dest.exists() {
                move_to_recycle(&dest, &v.id, &folder_name)?;
            }
            copy_dir_recursive(&src, &dest)?;
            count += 1;
        }
    }
    Ok(count)
}

pub fn create_skill(
    versions: &[detect::VersionInfo],
    target_ids: &[String],
    name: &str,
    description: &str,
    body: &str,
) -> Result<usize, String> {
    let slug = sanitize_token(name);
    let title = name.trim();
    let one_line: String = description.split_whitespace().collect::<Vec<_>>().join(" ");
    let body = if body.trim().is_empty() {
        "## When to use\n\nDescribe the situations that should trigger this skill.\n\n## Instructions\n\n1. Step one\n2. Step two\n".to_string()
    } else {
        body.trim().to_string()
    };
    let content = format!(
        "---\nname: {}\ndescription: {}\n---\n\n# {}\n\n{}\n",
        slug,
        if one_line.is_empty() {
            format!("Custom skill '{}'", slug)
        } else {
            one_line
        },
        if title.is_empty() { slug.as_str() } else { title },
        body
    );
    let mut count = 0;
    for id in target_ids {
        if let Some(v) = versions.iter().find(|v| &v.id == id) {
            let dest = PathBuf::from(&v.config_dir).join("skills").join(&slug);
            if dest.exists() {
                move_to_recycle(&dest, &v.id, &slug)?;
            }
            fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
            fs::write(dest.join("SKILL.md"), &content).map_err(|e| e.to_string())?;
            count += 1;
        }
    }
    Ok(count)
}

pub fn remove_skill_local(version: &detect::VersionInfo, name: &str) -> Result<(), String> {
    let dest = PathBuf::from(&version.config_dir).join("skills").join(name);
    if !dest.is_dir() {
        return Err(format!("Skill '{}' is not installed locally in {}", name, version.id));
    }
    move_to_recycle(&dest, &version.id, name)
}

pub fn unlink_shared_path(version: &detect::VersionInfo, link_path: &str) -> Result<usize, String> {
    let mut removed = 0usize;
    mutate_config(version, |doc| {
        if let Some(arr) = doc.get_mut("skills").and_then(|s| s.as_array_mut()) {
            arr.retain(|v| {
                let is_match = v.as_str().map(|s| s.eq_ignore_ascii_case(link_path)).unwrap_or(false);
                if is_match {
                    removed += 1;
                }
                !is_match
            });
            if arr.is_empty() {
                if let Some(obj) = doc.as_object_mut() {
                    obj.remove("skills");
                }
            }
        }
        Ok(())
    })?;
    Ok(removed)
}

pub fn preview_skill(path: &str) -> Result<String, String> {
    let p = PathBuf::from(path);
    let md = if p.extension().map(|e| e == "md").unwrap_or(false) {
        p
    } else {
        p.join("SKILL.md")
    };
    if !md.exists() {
        return Err(format!("Not found: {}", md.display()));
    }
    let meta = fs::metadata(&md).map_err(|e| e.to_string())?;
    if meta.len() > 512 * 1024 {
        return Err("File too large to preview (> 512 KB)".into());
    }
    fs::read_to_string(&md).map_err(|e| e.to_string())
}

// ---------- install a skill from fetched files (GitHub link flow) ----------
//
// The webview fetches file bytes from public GitHub raw URLs (the only hosts
// the CSP allows) and hands them here base64-encoded. This side re-validates
// every path, count and size before writing anything, then installs per
// target through a staging directory so a failed target never leaves a
// half-written skill behind. Existing copies are recycled, never deleted.

pub const SKILL_FILE_LIMIT: usize = 200;
pub const SKILL_PER_FILE_LIMIT: usize = 5 * 1024 * 1024;
pub const SKILL_TOTAL_LIMIT: usize = 25 * 1024 * 1024;
pub const SKILL_PATH_LIMIT: usize = 240;
pub const SKILL_DEPTH_LIMIT: usize = 8;
pub const SKILL_SIDECAR_NAME: &str = ".occ-source.json";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFileInput {
    pub path: String,
    pub content_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillProvenance {
    pub owner: String,
    pub repo: String,
    pub ref_name: String,
    pub sha: String,
    pub source_url: String,
}

#[derive(Serialize)]
pub struct SkillInstallFailure {
    pub version_id: String,
    pub error: String,
}

#[derive(Serialize)]
pub struct SkillInstallOutcome {
    pub installed: Vec<String>,
    pub failed: Vec<SkillInstallFailure>,
}

fn is_reserved_windows_name(segment: &str) -> bool {
    let base = segment.split('.').next().unwrap_or(segment).to_ascii_uppercase();
    matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.len() == 4
            && (base.starts_with("COM") || base.starts_with("LPT"))
            && base.as_bytes()[3].is_ascii_digit()
            && base.as_bytes()[3] != b'0')
}

fn valid_skill_folder_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 64 {
        return Err(format!(
            "Invalid skill folder name \"{name}\": must be 1-64 characters."
        ));
    }
    if !name
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
    {
        return Err(format!(
            "Invalid skill folder name \"{name}\": only lowercase letters, digits, '.', '_' and '-' are allowed."
        ));
    }
    if name.starts_with('.') || name.ends_with('.') || name == "." || name == ".." {
        return Err(format!(
            "Invalid skill folder name \"{name}\": must not start or end with a dot."
        ));
    }
    if is_reserved_windows_name(name) {
        return Err(format!(
            "Invalid skill folder name \"{name}\": reserved Windows device name."
        ));
    }
    Ok(())
}

fn validate_skill_relpath(path: &str) -> Result<(), String> {
    let bad = |why: &str| format!("Invalid file path \"{path}\": {why}.");
    if path.is_empty() {
        return Err(bad("empty path"));
    }
    if path.chars().count() > SKILL_PATH_LIMIT {
        return Err(bad(&format!("longer than {SKILL_PATH_LIMIT} characters")));
    }
    if path.contains('\\') {
        return Err(bad("backslashes are not allowed, use '/'"));
    }
    if path.contains(':') {
        return Err(bad("drive letters and ':' are not allowed"));
    }
    if path.chars().any(|c| c.is_control()) {
        return Err(bad("control characters are not allowed"));
    }
    if path.starts_with('/') {
        return Err(bad("absolute paths are not allowed"));
    }
    let segments: Vec<&str> = path.split('/').collect();
    if segments.len() > SKILL_DEPTH_LIMIT {
        return Err(bad(&format!("more than {SKILL_DEPTH_LIMIT} levels deep")));
    }
    for seg in segments {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(bad("empty, '.' or '..' segment"));
        }
        if seg.ends_with('.') || seg.ends_with(' ') {
            return Err(bad(&format!("\"{seg}\" ends with a dot or space")));
        }
        if is_reserved_windows_name(seg) {
            return Err(bad(&format!("\"{seg}\" is a reserved Windows name")));
        }
    }
    Ok(())
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    fn value(b: u8) -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("invalid base64 character".into()),
        }
    }
    let bytes: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if bytes.len() % 4 == 1 {
        return Err("invalid base64 length".into());
    }
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    let mut i = 0;
    while i < bytes.len() {
        let rem = bytes.len() - i;
        if rem >= 4 {
            let chunk = &bytes[i..i + 4];
            let pad = match chunk.iter().position(|&b| b == b'=') {
                None => 0,
                Some(p) => {
                    if p < 2 || chunk[p..].iter().any(|&b| b != b'=') {
                        return Err("misplaced base64 padding".into());
                    }
                    4 - p
                }
            };
            if pad > 0 && i + 4 != bytes.len() {
                return Err("misplaced base64 padding".into());
            }
            let mut vals = [0u8; 4];
            for (j, &b) in chunk.iter().enumerate() {
                vals[j] = if b == b'=' { 0 } else { value(b)? };
            }
            let n = ((vals[0] as u32) << 18) | ((vals[1] as u32) << 12) | ((vals[2] as u32) << 6) | vals[3] as u32;
            out.push((n >> 16) as u8);
            if pad < 2 {
                out.push((n >> 8) as u8);
            }
            if pad < 1 {
                out.push(n as u8);
            }
            i += 4;
        } else {
            // Tolerate missing padding in the final partial quantum.
            let mut vals = [0u8; 4];
            for (j, &b) in bytes[i..].iter().enumerate() {
                if b == b'=' {
                    return Err("misplaced base64 padding".into());
                }
                vals[j] = value(b)?;
            }
            let n = ((vals[0] as u32) << 18) | ((vals[1] as u32) << 12) | ((vals[2] as u32) << 6);
            out.push((n >> 16) as u8);
            if rem == 3 {
                out.push((n >> 8) as u8);
            }
            i = bytes.len();
        }
    }
    Ok(out)
}

fn iso_now() -> String {
    let secs = now_secs() as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (h, mi, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    let mut days_since_epoch = days;
    let mut y = 1970i64;
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let diy = if leap { 366 } else { 365 };
        if days_since_epoch < diy {
            break;
        }
        days_since_epoch -= diy;
        y += 1;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let month_days = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut m = 0usize;
    while days_since_epoch >= month_days[m] as i64 {
        days_since_epoch -= month_days[m] as i64;
        m += 1;
    }
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        y,
        m + 1,
        days_since_epoch + 1,
        h,
        mi,
        s
    )
}

pub fn install_skill_files(
    versions: &[detect::VersionInfo],
    target_ids: &[String],
    skill_name: &str,
    files: &[SkillFileInput],
    provenance: &SkillProvenance,
) -> Result<SkillInstallOutcome, String> {
    valid_skill_folder_name(skill_name)?;
    if files.is_empty() {
        return Err("No files to install.".into());
    }
    if files.len() > SKILL_FILE_LIMIT {
        return Err(format!(
            "Skill has {} files; the limit is {}.",
            files.len(),
            SKILL_FILE_LIMIT
        ));
    }
    let mut seen = std::collections::HashSet::new();
    let mut decoded: Vec<(String, Vec<u8>)> = Vec::with_capacity(files.len());
    let mut total = 0usize;
    for f in files {
        validate_skill_relpath(&f.path)?;
        if f.path == SKILL_SIDECAR_NAME {
            return Err(format!(
                "The file list already contains {SKILL_SIDECAR_NAME}, which the installer reserves for provenance."
            ));
        }
        if !seen.insert(f.path.to_ascii_lowercase()) {
            return Err(format!("Duplicate file \"{}\" in the skill.", f.path));
        }
        let bytes = decode_base64(&f.content_base64).map_err(|e| format!("File \"{}\": {e}.", f.path))?;
        if bytes.len() > SKILL_PER_FILE_LIMIT {
            return Err(format!(
                "File \"{}\" is {} bytes; the per-file limit is {}.",
                f.path,
                bytes.len(),
                SKILL_PER_FILE_LIMIT
            ));
        }
        total += bytes.len();
        if total > SKILL_TOTAL_LIMIT {
            return Err(format!(
                "Skill exceeds the total size limit of {} bytes.",
                SKILL_TOTAL_LIMIT
            ));
        }
        decoded.push((f.path.clone(), bytes));
    }
    if !decoded.iter().any(|(p, _)| p == "SKILL.md") {
        return Err("The file list has no SKILL.md at the skill root.".into());
    }

    let sidecar = serde_json::to_string_pretty(&serde_json::json!({
        "source": "github",
        "owner": provenance.owner,
        "repo": provenance.repo,
        "url": provenance.source_url,
        "ref": provenance.ref_name,
        "sha": provenance.sha,
        "skillName": skill_name,
        "installedVia": "opencode-control-centre",
        "fetchedAt": iso_now(),
    }))
    .map_err(|e| e.to_string())?;

    let mut outcome = SkillInstallOutcome {
        installed: Vec::new(),
        failed: Vec::new(),
    };
    for id in target_ids {
        let attempt = (|| -> Result<(), String> {
            let v = versions
                .iter()
                .find(|v| &v.id == id)
                .ok_or_else(|| format!("Unknown installation \"{id}\""))?;
            let skills_root = PathBuf::from(&v.config_dir).join("skills");
            fs::create_dir_all(&skills_root)
                .map_err(|e| format!("Could not create {}: {}", skills_root.display(), e))?;
            let staging = skills_root.join(format!(
                ".occ-staging-{}-{}-{}",
                skill_name,
                now_secs(),
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&staging);
            let write_result = (|| -> Result<(), String> {
                for (rel, bytes) in &decoded {
                    let dest = staging.join(rel);
                    if let Some(parent) = dest.parent() {
                        fs::create_dir_all(parent)
                            .map_err(|e| format!("Could not create {}: {}", parent.display(), e))?;
                    }
                    fs::write(&dest, bytes).map_err(|e| format!("Could not write {}: {}", dest.display(), e))?;
                }
                fs::write(staging.join(SKILL_SIDECAR_NAME), &sidecar)
                    .map_err(|e| format!("Could not write provenance file: {e}"))?;
                Ok(())
            })();
            if let Err(e) = write_result {
                let _ = fs::remove_dir_all(&staging);
                return Err(e);
            }
            let dest = skills_root.join(skill_name);
            if dest.exists() {
                if let Err(e) = move_to_recycle(&dest, &v.id, skill_name) {
                    let _ = fs::remove_dir_all(&staging);
                    return Err(format!("Could not recycle the existing copy: {e}"));
                }
            }
            fs::rename(&staging, &dest).map_err(|e| {
                let _ = fs::remove_dir_all(&staging);
                format!("Could not move the staged skill into place: {e}")
            })?;
            Ok(())
        })();
        match attempt {
            Ok(()) => outcome.installed.push(id.clone()),
            Err(error) => outcome.failed.push(SkillInstallFailure {
                version_id: id.clone(),
                error,
            }),
        }
    }
    Ok(outcome)
}

/// Backup + atomically write a full config document (used by "Edit raw JSON").
pub fn save_config_raw_doc(version: &detect::VersionInfo, doc: &Value) -> Result<(), String> {
    let path = PathBuf::from(&version.config_file);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    backup_file(&path, &version.id)?;
    atomic_write_json(&path, doc)
}

// ---------- backups ----------

#[derive(Serialize)]
pub struct BackupInfo {
    pub id: String, // "<version_id>/<filename>"
    pub version_id: String,
    pub file: String,
    pub created: u64,
    pub size: u64,
}

pub fn backup_all(versions: &[detect::VersionInfo]) -> Result<usize, String> {
    let mut count = 0;
    for v in versions {
        let path = PathBuf::from(&v.config_file);
        if path.exists() {
            backup_file(&path, &v.id)?;
            count += 1;
        }
    }
    Ok(count)
}

pub fn list_backups() -> Vec<BackupInfo> {
    let mut out = Vec::new();
    let root = backups_dir();
    let Ok(rd) = fs::read_dir(&root) else { return out };
    for vdir in rd.flatten() {
        let vdir_path = vdir.path();
        if !vdir_path.is_dir() {
            continue;
        }
        let version_id = vdir.file_name().to_string_lossy().to_string();
        if let Ok(files) = fs::read_dir(&vdir_path) {
            for f in files.flatten() {
                let fp = f.path();
                if fp.extension().map(|e| e == "json").unwrap_or(false) {
                    let meta = f.metadata().ok();
                    out.push(BackupInfo {
                        id: format!("{}/{}", version_id, f.file_name().to_string_lossy()),
                        version_id: version_id.clone(),
                        file: f.file_name().to_string_lossy().to_string(),
                        created: meta
                            .as_ref()
                            .and_then(|m| m.modified().ok())
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_secs())
                            .unwrap_or(0),
                        size: meta.map(|m| m.len()).unwrap_or(0),
                    });
                }
            }
        }
    }
    out.sort_by_key(|b| std::cmp::Reverse(b.created));
    out
}

pub fn restore_backup(versions: &[detect::VersionInfo], id: &str) -> Result<(), String> {
    let (version_id, file) = id.split_once('/').ok_or_else(|| "Invalid backup id".to_string())?;
    if file.contains("..") || version_id.contains("..") {
        return Err("Invalid backup id".into());
    }
    let src = backups_dir().join(version_id).join(file);
    if !src.exists() {
        return Err("Backup file not found".into());
    }
    let v = versions
        .iter()
        .find(|v| v.id.eq_ignore_ascii_case(version_id))
        .ok_or_else(|| format!("Version '{}' is no longer installed", version_id))?;
    let dst = PathBuf::from(&v.config_file);
    backup_file(&dst, &v.id)?; // keep a safety copy of current config
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&src, &dst).map_err(|e| e.to_string())?;
    Ok(())
}

/// Read one backup file so the UI can preview/diff it before restoring.
pub fn read_backup(id: &str) -> Result<String, String> {
    let (version_id, file) = id.split_once('/').ok_or_else(|| "Invalid backup id".to_string())?;
    if file.contains("..") || version_id.contains("..") || file.contains('/') || file.contains('\\') {
        return Err("Invalid backup id".into());
    }
    let path = backups_dir().join(version_id).join(file);
    let meta = fs::metadata(&path).map_err(|_| "Backup file not found".to_string())?;
    if meta.len() > 4 * 1024 * 1024 {
        return Err("Backup is too large to preview (> 4 MB)".into());
    }
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mcp_container_handles_v1_layout() {
        let mut doc = json!({ "mcp": { "alpha": { "enabled": true } } });
        let (container, layout) = mcp_container_mut(&mut doc);
        assert_eq!(layout, "v1");
        container.insert("beta".to_string(), json!({ "enabled": false }));
        assert!(doc.pointer("/mcp/beta").is_some());
        assert!(doc.pointer("/mcp/servers").is_none());
    }

    #[test]
    fn mcp_container_handles_v2_layout() {
        let mut doc = json!({ "mcp": { "servers": { "alpha": {} } } });
        let (container, layout) = mcp_container_mut(&mut doc);
        assert_eq!(layout, "v2");
        container.insert("beta".to_string(), json!({}));
        assert!(doc.pointer("/mcp/servers/beta").is_some());
        assert!(doc.pointer("/mcp/beta").is_none());
    }

    #[test]
    fn mcp_container_creates_v1_when_missing() {
        let mut doc = json!({});
        let (container, layout) = mcp_container_mut(&mut doc);
        assert_eq!(layout, "v1");
        container.insert("alpha".to_string(), json!({}));
        assert!(doc.pointer("/mcp/alpha").is_some());
    }

    #[test]
    fn enabled_flags_are_layout_aware() {
        // v1 reads `enabled`.
        assert!(entry_enabled(&json!({}), "v1"));
        assert!(entry_enabled(&json!({ "enabled": true }), "v1"));
        assert!(!entry_enabled(&json!({ "enabled": false }), "v1"));

        // v2 reads `disabled`.
        assert!(entry_enabled(&json!({}), "v2"));
        assert!(!entry_enabled(&json!({ "disabled": true }), "v2"));
        assert!(entry_enabled(&json!({ "disabled": false }), "v2"));

        // A legacy `enabled` flag is still honored until cleanup runs, but the
        // canonical `disabled` flag wins when both are present.
        assert!(!entry_enabled(&json!({ "enabled": false }), "v2"));
        assert!(entry_enabled(&json!({ "enabled": false, "disabled": false }), "v2"));
    }

    #[test]
    fn set_enabled_writes_canonical_flag_per_layout() {
        let mut v2 = json!({ "enabled": false, "command": ["x"] });
        set_entry_enabled(&mut v2, "v2", true).unwrap();
        assert_eq!(v2, json!({ "command": ["x"], "disabled": false }));

        let mut v1 = json!({ "disabled": true, "command": ["x"] });
        set_entry_enabled(&mut v1, "v1", true).unwrap();
        assert_eq!(v1, json!({ "command": ["x"], "enabled": true }));
    }

    #[test]
    fn disabled_entries_are_removed_completely() {
        let mut v2 = json!({
            "mcp": { "servers": {
                "legacy_off": { "enabled": false },
                "canonical_off": { "disabled": true },
                "on": { "enabled": true },
                "canonical_on": { "disabled": false },
                "plain": {}
            }}
        });
        assert!(remove_disabled_entries_in_doc(&mut v2));
        assert!(v2.pointer("/mcp/servers/legacy_off").is_none());
        assert!(v2.pointer("/mcp/servers/canonical_off").is_none());
        assert!(v2.pointer("/mcp/servers/on").is_some());
        assert!(v2.pointer("/mcp/servers/canonical_on").is_some());
        assert!(v2.pointer("/mcp/servers/plain").is_some());
        // Second pass is a no-op.
        assert!(!remove_disabled_entries_in_doc(&mut v2));

        let mut v1 = json!({ "mcp": { "off": { "disabled": true }, "on": { "enabled": true } } });
        assert!(remove_disabled_entries_in_doc(&mut v1));
        assert!(v1.pointer("/mcp/off").is_none());
        assert_eq!(v1.pointer("/mcp/on/enabled"), Some(&json!(true)));
    }

    #[test]
    fn toggle_restores_missing_entry_from_source_when_enabling() {
        let mut container = Map::new();
        let source = json!({ "type": "local", "command": ["npx", "-y", "@playwright/mcp"], "enabled": false });
        apply_mcp_toggle(&mut container, "v2", "playwright", true, "opencode-v2", Some(source)).unwrap();
        let entry = container.get("playwright").unwrap();
        assert_eq!(entry.pointer("/disabled"), Some(&json!(false)));
        assert!(entry.get("enabled").is_none());

        // Enabling with no source anywhere still errors.
        let mut empty = Map::new();
        assert!(apply_mcp_toggle(&mut empty, "v2", "missing", true, "opencode-v2", None).is_err());

        // Disabling removes the entry completely.
        apply_mcp_toggle(&mut container, "v2", "playwright", false, "opencode-v2", None).unwrap();
        assert!(container.get("playwright").is_none());
    }

    #[test]
    fn add_mcp_writes_detected_github_entry_for_matrix() {
        let base = std::env::temp_dir().join(format!(
            "occ-add-mcp-detect-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&base).unwrap();
        let config_file = base.join("opencode.json");
        fs::write(&config_file, r#"{ "mcp": { "servers": {} } }"#).unwrap();
        let version = detect::VersionInfo {
            id: "opencode-test-detect".into(),
            name: "opencode-test-detect".into(),
            binary: "opencode-test-detect".into(),
            kind: "cmd".into(),
            version: "test".into(),
            layout: "v2".into(),
            has_config: true,
            config_error: None,
            config_dir: base.to_string_lossy().to_string(),
            config_file: config_file.to_string_lossy().to_string(),
            mcp_total: 0,
            mcp_enabled: 0,
            skills_local: 0,
            skills_shared: 0,
            wrapper: false,
            is_default: false,
        };
        let detected = json!({ "type": "local", "command": ["npx", "-y", "@modelcontextprotocol/server-memory"] });
        let count = add_mcp(
            std::slice::from_ref(&version),
            &["opencode-test-detect".to_string()],
            "memory",
            detected,
        )
        .unwrap();
        assert_eq!(count, 1);
        let doc = load_doc(&config_file).unwrap();
        assert_eq!(
            doc.pointer("/mcp/servers/memory/command"),
            Some(&json!(["npx", "-y", "@modelcontextprotocol/server-memory"]))
        );
        assert_eq!(doc.pointer("/mcp/servers/memory/disabled"), Some(&json!(false)));
        assert!(mcp_container_immut(&doc).unwrap().contains_key("memory"));
        let rows = list_mcps_from_versions(std::slice::from_ref(&version));
        let row = rows.iter().find(|r| r.name == "memory").expect("matrix row for memory");
        assert_eq!(row.per_version.get("opencode-test-detect").unwrap().state, "enabled");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn entry_normalization_converts_across_layouts() {
        let mut entry = json!({ "enabled": false, "type": "local", "command": ["x"] });
        normalize_entry_flags(&mut entry, "v2").unwrap();
        assert_eq!(entry.pointer("/disabled"), Some(&json!(true)));
        assert!(entry.get("enabled").is_none());

        normalize_entry_flags(&mut entry, "v1").unwrap();
        assert_eq!(entry.pointer("/enabled"), Some(&json!(false)));
        assert!(entry.get("disabled").is_none());

        let mut fresh = json!({ "type": "remote", "url": "https://x" });
        normalize_entry_flags(&mut fresh, "v2").unwrap();
        assert_eq!(fresh.pointer("/disabled"), Some(&json!(false)));
    }

    #[test]
    fn mcp_names_are_validated() {
        assert!(validate_mcp_name("playwright").is_ok());
        assert!(validate_mcp_name("my.server_2").is_ok());
        assert!(validate_mcp_name("").is_err());
        assert!(validate_mcp_name("-leading").is_err());
        assert!(validate_mcp_name("has space").is_err());
        assert!(validate_mcp_name(&"x".repeat(65)).is_err());
    }

    #[test]
    fn backup_timestamp_has_expected_shape() {
        let stamp = chrono_stamp();
        assert_eq!(stamp.len(), 15);
        assert_eq!(&stamp[8..9], "-");
        assert!(stamp.chars().all(|c| c.is_ascii_digit() || c == '-'));
    }

    #[test]
    fn backup_ids_reject_path_traversal() {
        assert!(read_backup("no-slash").is_err());
        assert!(read_backup("../evil").is_err());
        assert!(read_backup("v1/../../evil.json").is_err());
        assert!(read_backup("v1/sub/evil.json").is_err());
    }

    #[test]
    fn skill_link_base64_round_trips() {
        assert_eq!(decode_base64("").unwrap(), Vec::<u8>::new());
        assert_eq!(decode_base64("aGk=").unwrap(), b"hi");
        assert_eq!(decode_base64("aGk").unwrap(), b"hi");
        let all: Vec<u8> = (0u8..=255).collect();
        let encoded = {
            // Encoder mirrors the alphabet decode expects.
            const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let mut s = String::new();
            for chunk in all.chunks(3) {
                let b0 = chunk[0] as u32;
                let b1 = *chunk.get(1).unwrap_or(&0) as u32;
                let b2 = *chunk.get(2).unwrap_or(&0) as u32;
                let n = (b0 << 16) | (b1 << 8) | b2;
                s.push(ALPHABET[(n >> 18) as usize & 63] as char);
                s.push(ALPHABET[(n >> 12) as usize & 63] as char);
                s.push(if chunk.len() > 1 {
                    ALPHABET[(n >> 6) as usize & 63] as char
                } else {
                    '='
                });
                s.push(if chunk.len() > 2 {
                    ALPHABET[n as usize & 63] as char
                } else {
                    '='
                });
            }
            s
        };
        assert_eq!(decode_base64(&encoded).unwrap(), all);
        assert!(decode_base64("a!k=").is_err());
        assert!(decode_base64("a===").is_err());
        assert!(decode_base64("ab=c").is_err());
    }

    #[test]
    fn skill_link_paths_are_validated() {
        assert!(validate_skill_relpath("SKILL.md").is_ok());
        assert!(validate_skill_relpath("scripts/run.py").is_ok());
        assert!(validate_skill_relpath("../evil.md").is_err());
        assert!(validate_skill_relpath("a/../../evil.md").is_err());
        assert!(validate_skill_relpath("/abs.md").is_err());
        assert!(validate_skill_relpath("C:/evil.md").is_err());
        assert!(validate_skill_relpath("dir\\evil.md").is_err());
        assert!(validate_skill_relpath("CON.txt").is_err());
        assert!(validate_skill_relpath("trailing.").is_err());
        assert!(validate_skill_relpath("trailing ").is_err());
        assert!(validate_skill_relpath("").is_err());
        assert!(validate_skill_relpath(&"a/".repeat(200)).is_err());
    }

    #[test]
    fn skill_link_folder_names_are_validated() {
        assert!(valid_skill_folder_name("find-skills").is_ok());
        assert!(valid_skill_folder_name("docx").is_ok());
        assert!(valid_skill_folder_name("").is_err());
        assert!(valid_skill_folder_name("Has Spaces").is_err());
        assert!(valid_skill_folder_name("UPPER").is_err());
        assert!(valid_skill_folder_name("..").is_err());
        assert!(valid_skill_folder_name(".hidden").is_err());
        assert!(valid_skill_folder_name("con").is_err());
    }
}
