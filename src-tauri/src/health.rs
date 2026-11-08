//! Health checks that turn the raw detection/config data into a small,
//! action-oriented list of problems and suggestions for the control centre.

use crate::detect;
use crate::store::now_secs;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;

const DAY: u64 = 86_400;

#[derive(Serialize, Clone, Debug)]
pub struct Diagnostic {
    pub id: String,
    pub severity: String, // error | warn | info
    pub title: String,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version_id: Option<String>,
    /// Frontend page or built-in action to offer next to the message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_label: Option<String>,
}

fn diag(
    id: impl Into<String>,
    severity: &str,
    title: impl Into<String>,
    detail: impl Into<String>,
    version_id: Option<&str>,
    action: Option<&str>,
    action_label: Option<&str>,
) -> Diagnostic {
    Diagnostic {
        id: id.into(),
        severity: severity.into(),
        title: title.into(),
        detail: detail.into(),
        version_id: version_id.map(str::to_string),
        action: action.map(str::to_string),
        action_label: action_label.map(str::to_string),
    }
}

fn human_size(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    let b = bytes as f64;
    if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.1} KB", b / KB)
    } else {
        format!("{} B", bytes)
    }
}

fn linked_skill_paths(doc: &Value) -> Vec<String> {
    doc.get("skills")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default()
}

fn broken_local_skills(config_dir: &str) -> Vec<String> {
    let root = Path::new(config_dir).join("skills");
    let Ok(entries) = fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut broken: Vec<String> = entries
        .flatten()
        .filter(|e| {
            let path = e.path();
            path.is_dir() && !path.join("SKILL.md").is_file()
        })
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    broken.sort();
    broken
}

/// Analyse all installations, index roots and the index itself.
/// The list is sorted by severity (error → warn → info).
pub fn analyze(versions: &[detect::VersionInfo], roots: &[String], index_built_at: u64) -> Vec<Diagnostic> {
    let mut out: Vec<Diagnostic> = Vec::new();

    if versions.is_empty() {
        out.push(diag(
            "no-installations",
            "error",
            "No OpenCode installation detected",
            "The app scans PATH for opencode* shims. Install OpenCode, or add the folder that contains its shim to PATH, then run the checks again.",
            None,
            Some("installations"),
            Some("Open installations"),
        ));
    }

    // Two shims pointing at the same config home is almost always a mistake.
    let mut homes: HashMap<String, Vec<String>> = HashMap::new();
    for v in versions {
        homes
            .entry(v.config_dir.to_ascii_lowercase())
            .or_default()
            .push(v.id.clone());
    }
    let mut shared: Vec<(String, Vec<String>)> = homes.into_iter().filter(|(_, ids)| ids.len() > 1).collect();
    shared.sort_by(|a, b| a.0.cmp(&b.0));
    for (dir, ids) in shared {
        out.push(diag(
            format!("shared-home-{}", ids.join("-")),
            "warn",
            "Installations share one config home",
            format!(
                "{} all resolve to {}. Editing one changes the others — check the XDG / OPENCODE_* variables in their shims.",
                ids.join(", "),
                dir
            ),
            None,
            Some("installations"),
            Some("Review installations"),
        ));
    }

    let mut mcp_name_sets: Vec<BTreeSet<String>> = Vec::new();

    for v in versions {
        if let Some(err) = &v.config_error {
            out.push(diag(
                format!("config-invalid-{}", v.id),
                "error",
                format!("Invalid opencode.json in {}", v.id),
                err.clone(),
                Some(&v.id),
                Some("open-config"),
                Some("Open config file"),
            ));
        } else if !v.has_config {
            out.push(diag(
                format!("config-missing-{}", v.id),
                "warn",
                format!("{} has no opencode.json yet", v.id),
                "OpenCode will use its defaults until a config file exists. Launch it once or create one from the Installations page.",
                Some(&v.id),
                Some("installations"),
                Some("Open installation"),
            ));
        }

        if !v.has_config {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&v.config_file) else {
            continue;
        };
        let Ok(doc) = serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')) else {
            // The parse error itself is already reported above.
            continue;
        };

        let names: BTreeSet<String> = detect::mcp_container_ref(&doc)
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        mcp_name_sets.push(names);

        let mut seen_links: BTreeSet<String> = BTreeSet::new();
        for link in linked_skill_paths(&doc) {
            let key = link.to_ascii_lowercase();
            if !seen_links.insert(key) || Path::new(&link).is_dir() {
                continue;
            }
            out.push(diag(
                format!("skill-link-missing-{}-{}", v.id, sanitize_id(&link)),
                "warn",
                format!("Missing shared skills folder in {}", v.id),
                format!(
                    "{} is linked from the config but no longer exists. Every skill supposed to come from it is unavailable.",
                    link
                ),
                Some(&v.id),
                Some("skills"),
                Some("Review skills"),
            ));
        }

        let broken = broken_local_skills(&v.config_dir);
        if !broken.is_empty() {
            let shown = broken.iter().take(6).cloned().collect::<Vec<_>>().join(", ");
            let suffix = if broken.len() > 6 { " …" } else { "" };
            out.push(diag(
                format!("skill-invalid-{}", v.id),
                "info",
                format!(
                    "{} local skill folder{} in {} lack SKILL.md",
                    broken.len(),
                    if broken.len() == 1 { "" } else { "s" },
                    v.id
                ),
                format!(
                    "{}{} will not be loaded as skills until a SKILL.md is added.",
                    shown, suffix
                ),
                Some(&v.id),
                Some("skills"),
                Some("Open skills"),
            ));
        }
    }

    // Global AGENTS.md files: surface missing ones and oversized instruction
    // files, which otherwise silently consume context on every request.
    let missing_agents: Vec<String> = versions
        .iter()
        .filter(|v| !Path::new(&v.config_dir).join("AGENTS.md").is_file())
        .map(|v| v.id.clone())
        .collect();
    if !missing_agents.is_empty() {
        out.push(diag(
            "agents-global-missing",
            "info",
            format!(
                "No global AGENTS.md for {}",
                missing_agents.join(", ")
            ),
            "A global AGENTS.md applies your shared rules to every session started from that installation. Use the AGENTS page to create one.",
            None,
            Some("agents"),
            Some("Manage AGENTS.md"),
        ));
    }
    for v in versions {
        let path = Path::new(&v.config_dir).join("AGENTS.md");
        if let Ok(meta) = fs::metadata(&path) {
            if meta.is_file() && meta.len() > 64 * 1024 {
                out.push(diag(
                    format!("agents-large-{}", v.id),
                    "warn",
                    format!("Large global AGENTS.md in {}", v.id),
                    format!(
                        "{} is {}. Large instruction files consume context on every request — consider trimming it.",
                        path.display(),
                        human_size(meta.len())
                    ),
                    Some(&v.id),
                    Some("agents"),
                    Some("Review AGENTS.md"),
                ));
            }
        }
    }

    for root in roots {
        if !Path::new(root).is_dir() {
            out.push(diag(
                format!("root-missing-{}", sanitize_id(root)),
                "warn",
                "Index root is missing",
                format!("{} no longer exists, so folders under it cannot be searched.", root),
                None,
                Some("projects"),
                Some("Fix index roots"),
            ));
        }
    }

    if roots.is_empty() {
        out.push(diag(
            "roots-empty",
            "info",
            "No folder roots configured",
            "Add the folders that contain your projects so the quick search has something to index.",
            None,
            Some("projects"),
            Some("Add index root"),
        ));
    } else if index_built_at == 0 {
        out.push(diag(
            "index-empty",
            "info",
            "Folder index has not been built yet",
            "Run a scan once and the index is cached on disk for instant searches.",
            None,
            Some("rescan-index"),
            Some("Scan folders now"),
        ));
    } else {
        let age = now_secs().saturating_sub(index_built_at);
        if age > 7 * DAY {
            out.push(diag(
                "index-stale",
                "info",
                "Folder index is getting old",
                format!(
                    "The last scan was {} day{} ago. Refresh it to pick up new projects.",
                    age / DAY,
                    if age / DAY == 1 { "" } else { "s" }
                ),
                None,
                Some("rescan-index"),
                Some("Rescan folders"),
            ));
        }
    }

    if versions.len() > 1 && mcp_name_sets.len() == versions.len() {
        let union: BTreeSet<&String> = mcp_name_sets.iter().flatten().collect();
        let missing = union
            .iter()
            .filter(|name| !mcp_name_sets.iter().all(|set| set.contains(**name)))
            .count();
        if missing > 0 {
            out.push(diag(
                "mcp-drift",
                "info",
                format!(
                    "{} MCP server{} not installed everywhere",
                    missing,
                    if missing == 1 { " is" } else { "s are" }
                ),
                "Copy an existing definition into the installations that are missing it — or leave it as a deliberate difference.",
                None,
                Some("mcps"),
                Some("Open MCP matrix"),
            ));
        }
    }

    let backups = crate::configf::list_backups();
    if !backups.is_empty() {
        let total: u64 = backups.iter().map(|b| b.size).sum();
        out.push(diag(
            "backups-present",
            "info",
            format!(
                "{} config backup{} on disk",
                backups.len(),
                if backups.len() == 1 { "" } else { "s" }
            ),
            format!(
                "{} of recoverable history. Backups are pruned automatically (30 per installation).",
                human_size(total)
            ),
            None,
            Some("settings"),
            Some("Manage backups"),
        ));
    }

    let rank = |severity: &str| match severity {
        "error" => 0,
        "warn" => 1,
        _ => 2,
    };
    out.sort_by(|a, b| {
        rank(&a.severity)
            .cmp(&rank(&b.severity))
            .then_with(|| a.title.cmp(&b.title))
    });
    out
}

fn sanitize_id(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(id: &str, config_dir: &str) -> detect::VersionInfo {
        detect::VersionInfo {
            id: id.into(),
            name: id.into(),
            binary: format!("C:\\bin\\{}.cmd", id),
            kind: "cmd".into(),
            version: "1.0.0".into(),
            layout: "v1".into(),
            has_config: false,
            config_error: None,
            config_dir: config_dir.into(),
            config_file: format!("{}\\opencode.json", config_dir),
            mcp_total: 0,
            mcp_enabled: 0,
            skills_local: 0,
            skills_shared: 0,
            wrapper: true,
            is_default: false,
        }
    }

    #[test]
    fn empty_installations_is_an_error_with_next_step() {
        let items = analyze(&[], &[], 0);
        let item = items
            .iter()
            .find(|d| d.id == "no-installations")
            .expect("no-installations diagnostic missing");
        assert_eq!(item.severity, "error");
        assert_eq!(item.action.as_deref(), Some("installations"));
    }

    #[test]
    fn duplicate_config_homes_are_reported() {
        let items = analyze(
            &[
                version("opencode", r"C:\shared\opencode"),
                version("opencode-omo", r"C:\shared\opencode"),
            ],
            &[],
            0,
        );
        assert!(items.iter().any(|d| d.id.contains("shared-home")));
        assert!(items
            .iter()
            .any(|d| d.severity == "warn" && d.title.contains("share one config home")));
    }

    #[test]
    fn missing_roots_are_reported() {
        let missing = std::env::temp_dir().join(format!("occ-health-missing-{}", std::process::id()));
        let items = analyze(
            &[version("opencode", r"C:\nowhere\opencode")],
            &[missing.to_string_lossy().to_string()],
            0,
        );
        assert!(items.iter().any(|d| d.id.starts_with("root-missing")));
    }

    #[test]
    fn human_size_is_readable() {
        assert_eq!(human_size(512), "512 B");
        assert_eq!(human_size(2048), "2.0 KB");
        assert_eq!(human_size(3 * 1024 * 1024), "3.0 MB");
    }
}
