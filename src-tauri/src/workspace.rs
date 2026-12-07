//! Workspace browsing and file search.
//!
//! The tree view is intentionally scoped to the folders the user added as index
//! roots: every lookup canonicalises the path and rejects anything outside
//! those roots. The search index stores names and metadata only, never file
//! contents, and is capped so a large drive cannot make the app sluggish.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::{DirEntry, WalkDir};

const MAX_INDEX_ENTRIES: usize = 120_000;
const MAX_INDEX_DEPTH: usize = 8;

#[derive(Serialize, Deserialize, Clone)]
pub struct WorkspaceEntry {
    pub path: String,
    pub name: String,
    pub kind: String, // dir | file
    #[serde(default)]
    pub ext: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub modified: u64,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct WorkspaceIndex {
    #[serde(default)]
    pub built_at: u64,
    #[serde(default)]
    pub roots: Vec<String>,
    #[serde(default)]
    pub entries: Vec<WorkspaceEntry>,
    #[serde(default)]
    pub truncated: bool,
}

#[derive(Serialize, Clone)]
pub struct WorkspaceRoot {
    pub path: String,
    pub name: String,
    pub exists: bool,
}

#[derive(Serialize)]
pub struct WorkspaceStats {
    pub files: usize,
    pub folders: usize,
    pub total: usize,
    pub built_at: u64,
    pub truncated: bool,
    pub roots: Vec<WorkspaceRoot>,
}

#[derive(Serialize, Debug)]
pub struct TreeEntry {
    pub name: String,
    pub path: String,
    pub kind: String, // dir | file
    pub size: u64,
    pub modified: u64,
    pub is_agents: bool,
}

#[derive(Serialize)]
pub struct FileHit {
    pub path: String,
    pub name: String,
    pub kind: String, // dir | file
    pub root: String,
    pub rel: String,
    pub score: i64,
    pub is_agents: bool,
}

impl WorkspaceIndex {
    pub fn load(path: &Path) -> Self {
        match fs::read_to_string(path) {
            Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
            Err(_) => Self::default(),
        }
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let tmp = path.with_extension("json.tmp");
        let json = serde_json::to_string(self).map_err(|e| e.to_string())?;
        fs::write(&tmp, json).map_err(|e| e.to_string())?;
        fs::rename(&tmp, path).map_err(|e| e.to_string())
    }
}

fn modified_secs(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn root_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| path.to_string())
}

fn is_agents(name: &str) -> bool {
    name.eq_ignore_ascii_case("AGENTS.md")
}

fn ext_of(name: &str) -> String {
    Path::new(name)
        .extension()
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

/// Lowercased, separator-normalised form used for containment checks. Windows
/// paths are case-insensitive, and the canonical form may differ in casing from
/// the user-provided root.
fn norm(path: &str) -> String {
    path.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase()
}

fn is_under(path: &str, root: &str) -> bool {
    let p = norm(path);
    let r = norm(root);
    p == r || p.starts_with(&format!("{r}\\"))
}

/// Windows canonicalisation returns extended-length paths (`\\?\N:\...`).
/// They are valid for filesystem access but noisy in the UI, so strip the
/// verbatim prefix from every path handed back to the frontend.
fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        text
    }
}

fn ensure_within(path: &Path, roots: &[String]) -> Result<PathBuf, String> {
    let canon = fs::canonicalize(path).map_err(|_| "Folder does not exist".to_string())?;
    let text = canon.to_string_lossy().to_string();
    for root in roots {
        if !Path::new(root).is_dir() {
            continue;
        }
        if let Ok(root_canon) = fs::canonicalize(root) {
            if is_under(&text, &root_canon.to_string_lossy()) {
                return Ok(canon);
            }
        }
    }
    Err("Path is outside the configured workspaces".into())
}

/// Resolve a folder against the configured workspace roots and return a clean
/// canonical path for storage and display.
pub fn validated_folder(folder: &str, roots: &[String]) -> Result<String, String> {
    let dir = ensure_within(Path::new(folder), roots)?;
    if !dir.is_dir() {
        return Err("Selected path is not a folder".into());
    }
    Ok(display_path(&dir))
}

fn root_for(path: &str, roots: &[String]) -> Option<String> {
    roots.iter().find(|r| is_under(path, r)).cloned()
}

fn rel_path(path: &str, root: &str) -> String {
    let p = path.replace('/', "\\");
    let r = root.replace('/', "\\");
    let trimmed = r.trim_end_matches('\\');
    if p.len() >= trimmed.len() && p[..trimmed.len()].eq_ignore_ascii_case(trimmed) {
        p[trimmed.len()..].trim_start_matches('\\').to_string()
    } else {
        p
    }
}

fn skip_for_index(entry: &DirEntry) -> bool {
    if entry.depth() == 0 {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    let hidden = name.starts_with('.') || name.starts_with('$');
    if entry.file_type().is_dir() {
        hidden || crate::indexf::is_junk_dir(&name)
    } else {
        hidden
    }
}

/// Walk every configured root and collect folder + file names for search.
pub fn scan(roots: &[String]) -> WorkspaceIndex {
    let mut entries: Vec<WorkspaceEntry> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut truncated = false;

    'roots: for root in roots {
        let root_path = PathBuf::from(root);
        if !root_path.is_dir() {
            continue;
        }
        let walker = WalkDir::new(&root_path)
            .max_depth(MAX_INDEX_DEPTH)
            .follow_links(false)
            .into_iter();
        for entry in walker.filter_entry(|e| !skip_for_index(e)).filter_map(|e| e.ok()) {
            if entry.depth() == 0 {
                continue;
            }
            let file_type = entry.file_type();
            if !file_type.is_dir() && !file_type.is_file() {
                continue;
            }
            let path = entry.path();
            let key = path.to_string_lossy().to_ascii_lowercase();
            if !seen.insert(key) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let meta = entry.metadata().ok();
            let is_dir = file_type.is_dir();
            entries.push(WorkspaceEntry {
                path: path.to_string_lossy().to_string(),
                name: name.clone(),
                kind: if is_dir { "dir" } else { "file" }.into(),
                ext: if is_dir { String::new() } else { ext_of(&name) },
                size: if is_dir {
                    0
                } else {
                    meta.as_ref().map(|m| m.len()).unwrap_or(0)
                },
                modified: meta.as_ref().map(modified_secs).unwrap_or(0),
            });
            if entries.len() >= MAX_INDEX_ENTRIES {
                truncated = true;
                break 'roots;
            }
        }
    }

    WorkspaceIndex {
        built_at: crate::store::now_secs(),
        roots: roots.to_vec(),
        entries,
        truncated,
    }
}

pub fn stats(index: &WorkspaceIndex, effective_roots: &[String]) -> WorkspaceStats {
    let mut files = 0;
    let mut folders = 0;
    for entry in &index.entries {
        if entry.kind == "dir" {
            folders += 1;
        } else {
            files += 1;
        }
    }
    WorkspaceStats {
        files,
        folders,
        total: index.entries.len(),
        built_at: index.built_at,
        truncated: index.truncated,
        roots: effective_roots
            .iter()
            .map(|r| WorkspaceRoot {
                path: r.clone(),
                name: root_name(r),
                exists: Path::new(r).is_dir(),
            })
            .collect(),
    }
}

/// List one directory for the lazy tree. Only directories inside an added
/// workspace can be listed.
pub fn list_dir(path: &str, roots: &[String]) -> Result<Vec<TreeEntry>, String> {
    let dir = ensure_within(Path::new(path), roots)?;
    if !dir.is_dir() {
        return Err("Path is not a folder".into());
    }
    let mut out: Vec<TreeEntry> = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let child = entry.path();
        // metadata() follows links; symlinked folders are only browsable when
        // the next expand call canonicalises back inside a root.
        let meta = fs::metadata(&child).ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let name = entry.file_name().to_string_lossy().to_string();
        out.push(TreeEntry {
            path: display_path(&child),
            name: name.clone(),
            kind: if is_dir { "dir" } else { "file" }.into(),
            size: if is_dir {
                0
            } else {
                meta.as_ref().map(|m| m.len()).unwrap_or(0)
            },
            modified: meta.as_ref().map(modified_secs).unwrap_or(0),
            is_agents: is_agents(&name),
        });
    }
    out.sort_by(|a, b| {
        a.kind
            .cmp(&b.kind)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });
    Ok(out)
}

fn validated_folder_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Folder name is empty".into());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("Folder name is invalid".into());
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return Err("Folder name cannot contain / \\ : * ? \" < > |".into());
    }
    let cleaned = trimmed.trim_end_matches([' ', '.']);
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        return Err("Folder name is invalid".into());
    }
    if cleaned.len() > 128 {
        return Err("Folder name is too long".into());
    }
    Ok(cleaned.to_string())
}

/// Create a single new folder inside a configured workspace.
pub fn create_folder(parent: &str, name: &str, roots: &[String]) -> Result<String, String> {
    let folder_name = validated_folder_name(name)?;
    let dir = ensure_within(Path::new(parent), roots)?;
    if !dir.is_dir() {
        return Err("Parent is not a folder".into());
    }
    let target = dir.join(&folder_name);
    if target.exists() {
        return Err("A file or folder with that name already exists".into());
    }
    fs::create_dir(&target).map_err(|e| format!("Could not create folder: {e}"))?;
    Ok(display_path(&target))
}

/// Resolve `<folder>/AGENTS.md` for the in-app editor after proving the folder
/// belongs to a configured workspace.
pub fn agents_path(folder: &str, roots: &[String]) -> Result<String, String> {
    let dir = ensure_within(Path::new(folder), roots)?;
    if !dir.is_dir() {
        return Err("Selected path is not a folder".into());
    }
    Ok(display_path(&dir.join("AGENTS.md")))
}

/// Fuzzy search over indexed file and folder names. Empty queries stay empty so
/// the page can show its summary instead of dumping 120k entries.
pub fn search(index: &WorkspaceIndex, query: &str, limit: usize) -> Vec<FileHit> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let limit = limit.clamp(1, 200);
    let mut hits: Vec<FileHit> = Vec::new();

    for entry in &index.entries {
        let name_l = entry.name.to_ascii_lowercase();
        let path_l = entry.path.to_ascii_lowercase();

        let mut score: Option<i64> = if name_l == q {
            Some(460)
        } else if name_l.starts_with(&q) {
            Some(380 - name_l.len() as i64 / 8)
        } else if let Some(pos) = name_l.find(&q) {
            Some(310 - pos as i64 - name_l.len() as i64 / 8)
        } else {
            crate::indexf::subseq_score(&name_l, &q).map(|s| s + 60)
        };

        if score.is_none() {
            score = if path_l.contains(&q) {
                Some(150)
            } else {
                crate::indexf::subseq_score(&path_l, &q).map(|s| s / 3)
            };
        }

        if let Some(mut s) = score {
            if entry.kind == "dir" {
                s += 20;
            }
            let is_agents = is_agents(&entry.name);
            if is_agents {
                s += 40;
            }
            hits.push(FileHit {
                path: entry.path.clone(),
                name: entry.name.clone(),
                kind: entry.kind.clone(),
                root: root_for(&entry.path, &index.roots).unwrap_or_default(),
                rel: root_for(&entry.path, &index.roots)
                    .map(|r| rel_path(&entry.path, &r))
                    .unwrap_or_else(|| entry.path.clone()),
                score: s,
                is_agents,
            });
        }
    }

    hits.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.path.to_ascii_lowercase().cmp(&b.path.to_ascii_lowercase()))
    });
    hits.truncate(limit);
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "occ-workspace-{}-{}-{}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn entry(path: &str, name: &str, kind: &str, ext: &str) -> WorkspaceEntry {
        WorkspaceEntry {
            path: path.into(),
            name: name.into(),
            kind: kind.into(),
            ext: ext.into(),
            size: 1,
            modified: 1,
        }
    }

    #[test]
    fn paths_returned_to_the_ui_strip_verbatim_prefix() {
        assert_eq!(display_path(Path::new(r"\\?\N:\Projects\app")), r"N:\Projects\app");
        assert_eq!(
            display_path(Path::new(r"\\?\UNC\server\share\app")),
            r"\\server\share\app"
        );
        assert_eq!(display_path(Path::new(r"N:\Projects\app")), r"N:\Projects\app");
    }

    #[test]
    fn tree_lists_folders_first_and_flags_agents() {
        let root = temp_dir("tree");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("b.txt"), "b").unwrap();
        fs::write(root.join("AGENTS.md"), "# rules").unwrap();
        fs::write(root.join("a.txt"), "a").unwrap();

        let entries = list_dir(&root.to_string_lossy(), &[root.to_string_lossy().to_string()]).unwrap();
        assert_eq!(entries[0].name, "src");
        assert!(entries[0].kind == "dir");
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["src", "a.txt", "AGENTS.md", "b.txt"]);
        assert!(entries.iter().find(|e| e.name == "AGENTS.md").unwrap().is_agents);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tree_rejects_paths_outside_workspaces() {
        let root = temp_dir("scope");
        let outside = root.parent().unwrap().to_path_buf();
        let roots = vec![root.to_string_lossy().to_string()];
        let err = list_dir(&outside.to_string_lossy(), &roots).unwrap_err();
        assert!(err.contains("outside"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn validated_folder_accepts_inside_and_rejects_outside() {
        let root = temp_dir("validated");
        let project = root.join("project");
        fs::create_dir_all(&project).unwrap();
        let roots = vec![root.to_string_lossy().to_string()];
        let clean = validated_folder(&project.to_string_lossy(), &roots).unwrap();
        assert!(clean.to_ascii_lowercase().ends_with("project"));
        let outside = root.parent().unwrap().to_path_buf();
        assert!(validated_folder(&outside.to_string_lossy(), &roots).is_err());
        assert!(validated_folder(&root.join("missing").to_string_lossy(), &roots).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn scan_indexes_files_and_skips_junk_folders() {
        let root = temp_dir("scan");
        fs::create_dir_all(root.join("app").join("src")).unwrap();
        fs::write(root.join("app").join("package.json"), "{}").unwrap();
        fs::write(root.join("app").join("src").join("main.rs"), "fn main() {}").unwrap();
        fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
        fs::write(root.join("node_modules").join("pkg").join("index.js"), "").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git").join("config"), "").unwrap();

        let index = scan(&[root.to_string_lossy().to_string()]);
        let paths: Vec<&str> = index.entries.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.iter().any(|p| p.ends_with("main.rs")));
        assert!(paths.iter().any(|p| p.ends_with("package.json")));
        assert!(paths.iter().all(|p| !p.contains("node_modules")));
        assert!(paths.iter().all(|p| !p.contains(".git")));
        assert!(!index.truncated);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn search_ranks_exact_names_and_path_matches() {
        let index = WorkspaceIndex {
            built_at: 1,
            roots: vec![r"C:\Work".into()],
            truncated: false,
            entries: vec![
                entry(r"C:\Work\src\main.css", "main.css", "file", "css"),
                entry(r"C:\Work\src\main.rs", "main.rs", "file", "rs"),
                entry(r"C:\Work\README.md", "README.md", "file", "md"),
            ],
        };

        let hits = search(&index, "main.rs", 10);
        assert_eq!(hits[0].name, "main.rs");
        assert_eq!(hits[0].rel, r"src\main.rs");
        assert_eq!(hits[0].root, r"C:\Work");

        let path_hits = search(&index, "src", 10);
        assert!(path_hits.iter().any(|h| h.name == "main.rs"));

        assert!(search(&index, "", 10).is_empty());
        assert!(search(&index, "zzz-no-match", 10).is_empty());
    }

    #[test]
    fn agents_path_requires_a_workspace_folder() {
        let root = temp_dir("agents");
        let folder = root.join("project");
        fs::create_dir_all(&folder).unwrap();
        let roots = vec![root.to_string_lossy().to_string()];
        let path = agents_path(&folder.to_string_lossy(), &roots).unwrap();
        assert!(path.ends_with("AGENTS.md"));

        let outside = root.parent().unwrap().to_path_buf();
        assert!(agents_path(&outside.to_string_lossy(), &roots).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn create_folder_makes_a_subfolder_inside_a_root() {
        let root = temp_dir("create");
        let roots = vec![root.to_string_lossy().to_string()];
        let created = create_folder(&root.to_string_lossy(), "New project", &roots).unwrap();
        assert!(Path::new(&created).is_dir());
        assert_eq!(Path::new(&created).file_name().unwrap(), "New project");
        let entries = list_dir(&root.to_string_lossy(), &roots).unwrap();
        assert!(entries.iter().any(|e| e.name == "New project" && e.kind == "dir"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn create_folder_rejects_bad_names_and_duplicates() {
        let root = temp_dir("create-bad");
        fs::create_dir_all(root.join("exists")).unwrap();
        let roots = vec![root.to_string_lossy().to_string()];
        let parent = root.to_string_lossy().to_string();
        assert!(create_folder(&parent, "   ", &roots).is_err());
        assert!(create_folder(&parent, ".", &roots).is_err());
        assert!(create_folder(&parent, "..", &roots).is_err());
        assert!(create_folder(&parent, "a/b", &roots).is_err());
        assert!(create_folder(&parent, r"a\b", &roots).is_err());
        assert!(create_folder(&parent, "a:b", &roots).is_err());
        assert!(create_folder(&parent, "a?b", &roots).is_err());
        assert!(create_folder(&parent, "exists", &roots).is_err());
        assert!(!root.join("a").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn create_folder_rejects_paths_outside_workspaces() {
        let root = temp_dir("create-out");
        let outside = root.parent().unwrap().to_path_buf();
        let roots = vec![root.to_string_lossy().to_string()];
        let err = create_folder(&outside.to_string_lossy(), "nope", &roots).unwrap_err();
        assert!(err.contains("outside"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn stats_count_files_and_folders() {
        let index = WorkspaceIndex {
            built_at: 7,
            roots: vec![],
            truncated: false,
            entries: vec![
                entry(r"C:\Work\src", "src", "dir", ""),
                entry(r"C:\Work\a.txt", "a.txt", "file", "txt"),
                entry(r"C:\Work\b.txt", "b.txt", "file", "txt"),
            ],
        };
        let stats = stats(&index, &[r"C:\Work".into()]);
        assert_eq!(stats.total, 3);
        assert_eq!(stats.files, 2);
        assert_eq!(stats.folders, 1);
        assert_eq!(stats.roots[0].name, "Work");
    }
}
