use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;
use walkdir::{DirEntry, WalkDir};

const MAX_DEPTH: usize = 4;
const MAX_ENTRIES: usize = 60_000;

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    ".cache",
    "cache",
    "target",
    "dist",
    "build",
    "out",
    ".venv",
    "venv",
    "__pycache__",
    ".idea",
    ".idea",
    "bin",
    "obj",
    ".vs",
    "DerivedData",
    "Pods",
    ".terraform",
    "bower_components",
    "coverage",
    ".next",
    ".nuxt",
    ".svelte-kit",
    "vendor",
    ".gradle",
    "Windows",
    "Program Files",
    "Program Files (x86)",
    "$Recycle.Bin",
    "AppData",
    "OneDriveTemp",
    ".docker",
    ".cargo",
    ".rustup",
];

const PROJECT_MARKERS: &[&str] = &[
    ".git",
    "package.json",
    "Cargo.toml",
    "go.mod",
    "pyproject.toml",
    "pom.xml",
    "composer.json",
    "pubspec.yaml",
    "mix.exs",
    "Gemfile",
    "SConstruct",
    "build.gradle",
    "settings.gradle",
    "deno.json",
    "bun.lockb",
    "CMakeLists.txt",
    ".project",
    "app.csproj",
    "Podfile",
];

#[derive(Serialize, Deserialize, Clone)]
pub struct IndexEntry {
    pub path: String,
    pub name: String,
    pub kind: String, // project | folder
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct IndexStore {
    #[serde(default)]
    pub built_at: u64,
    #[serde(default)]
    pub roots: Vec<String>,
    #[serde(default)]
    pub entries: Vec<IndexEntry>,
}

#[derive(Serialize)]
pub struct IndexStats {
    pub total: usize,
    pub projects: usize,
    pub built_at: u64,
    pub roots: Vec<RootInfo>,
}

#[derive(Serialize)]
pub struct RootInfo {
    pub path: String,
    pub exists: bool,
}

#[derive(Serialize)]
pub struct FolderHit {
    pub path: String,
    pub name: String,
    pub kind: String,
    pub score: i64,
    pub pinned: bool,
}

impl IndexStore {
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

/// Best-effort default scan roots: common project locations plus an
/// `<drive>:\Projects|Code|dev|workspace` probe on every existing drive.
/// Never hardcodes user-specific folders beyond what exists.
pub fn default_scan_roots() -> Vec<String> {
    let mut roots: Vec<String> = Vec::new();
    let mut push = |p: PathBuf| {
        let s = p.to_string_lossy().to_string();
        if p.is_dir() && !roots.iter().any(|r| r.eq_ignore_ascii_case(&s)) {
            roots.push(s);
        }
    };
    if let Some(home) = dirs::home_dir() {
        for name in [
            "Projects",
            "projects",
            "Code",
            "code",
            "dev",
            "Dev",
            "workspace",
            "Work",
            "src",
            "Documents",
            "Desktop",
        ] {
            push(home.join(name));
        }
    }
    #[cfg(windows)]
    {
        for c in b'A'..=b'Z' {
            let drive = format!("{}:\\", c as char);
            let drive_path = PathBuf::from(&drive);
            if !drive_path.exists() {
                continue;
            }
            for name in ["Projects", "Code", "dev", "Dev", "workspace", "Work", "src"] {
                push(drive_path.join(name));
            }
        }
    }
    roots
}

fn is_hidden_name(name: &str) -> bool {
    name.starts_with('.') || name.starts_with('$')
}

/// Shared with the workspace indexer so both indexes agree on junk folders.
pub(crate) fn is_junk_dir(name: &str) -> bool {
    SKIP_DIRS.iter().any(|s| s.eq_ignore_ascii_case(name))
}

fn should_skip(entry: &DirEntry) -> bool {
    let name = entry.file_name().to_string_lossy();
    is_junk_dir(&name) || is_hidden_name(&name)
}

fn has_project_marker(dir: &Path) -> bool {
    for m in PROJECT_MARKERS {
        if dir.join(m).exists() {
            return true;
        }
    }
    // any *.sln file?
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().to_ascii_lowercase().ends_with(".sln") {
                return true;
            }
        }
    }
    false
}

/// Walk the given roots (depth-limited, junk-skipping) and collect folders.
pub fn scan_roots(roots: &[String]) -> IndexStore {
    let start = Instant::now();
    let mut entries: Vec<IndexEntry> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    for root in roots {
        let root_path = PathBuf::from(root);
        if !root_path.is_dir() {
            continue;
        }
        let walker = WalkDir::new(&root_path)
            .max_depth(MAX_DEPTH)
            .follow_links(false)
            .into_iter();
        for entry in walker
            .filter_entry(|e| e.depth() == 0 || !should_skip(e))
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_dir() {
                continue;
            }
            let path = entry.path();
            let key = path.to_string_lossy().to_ascii_lowercase();
            if !seen.insert(key) {
                continue;
            }
            // Don't index the root itself's parent chain, but do index the root.
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| path.to_string_lossy().to_string());
            let kind = if has_project_marker(path) { "project" } else { "folder" };
            entries.push(IndexEntry {
                path: path.to_string_lossy().to_string(),
                name,
                kind: kind.to_string(),
            });
            if entries.len() >= MAX_ENTRIES {
                break;
            }
        }
        if entries.len() >= MAX_ENTRIES {
            break;
        }
    }

    let _ = start;
    IndexStore {
        built_at: crate::store::now_secs(),
        roots: roots.to_vec(),
        entries,
    }
}

pub fn stats(store: &IndexStore, effective_roots: &[String]) -> IndexStats {
    let projects = store.entries.iter().filter(|e| e.kind == "project").count();
    IndexStats {
        total: store.entries.len(),
        projects,
        built_at: store.built_at,
        roots: effective_roots
            .iter()
            .map(|r| RootInfo {
                path: r.clone(),
                exists: Path::new(r).is_dir(),
            })
            .collect(),
    }
}

/// Subsequence score: returns Some(score) when `needle` is a subsequence of
/// `haystack`, weighted by compactness. All callers lowercase first.
pub(crate) fn subseq_score(haystack: &str, needle: &str) -> Option<i64> {
    if needle.is_empty() {
        return Some(0);
    }
    let mut score: i64 = 0;
    let mut hi = 0usize;
    let h: Vec<char> = haystack.chars().collect();
    let n: Vec<char> = needle.chars().collect();
    let mut gaps: i64 = 0;
    let mut last: i64 = -1;
    for &nc in &n {
        let mut found = None;
        while hi < h.len() {
            if h[hi] == nc {
                found = Some(hi as i64);
                hi += 1;
                break;
            }
            hi += 1;
        }
        let pos = found?;
        if last >= 0 {
            gaps += pos - last - 1;
        }
        last = pos;
    }
    score += 120 - gaps * 2 - (haystack.len() as i64 / 4);
    Some(score.max(10))
}

/// Fuzzy search over the index. Pinned folders always float to the top.
pub fn search(store: &IndexStore, query: &str, pinned: &[String], limit: usize) -> Vec<FolderHit> {
    let q = query.trim().to_ascii_lowercase();
    let pin_set: std::collections::HashSet<String> = pinned.iter().map(|p| p.to_ascii_lowercase()).collect();
    let limit = limit.clamp(1, 80);

    if q.is_empty() {
        let mut rows: Vec<FolderHit> = store
            .entries
            .iter()
            .filter(|e| e.kind == "project")
            .map(|e| FolderHit {
                path: e.path.clone(),
                name: e.name.clone(),
                kind: e.kind.clone(),
                score: if pin_set.contains(&e.path.to_ascii_lowercase()) {
                    1000
                } else {
                    0
                },
                pinned: pin_set.contains(&e.path.to_ascii_lowercase()),
            })
            .collect();
        rows.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then(a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
        });
        rows.truncate(limit);
        return rows;
    }

    let mut hits: Vec<FolderHit> = Vec::new();
    for e in &store.entries {
        let name_l = e.name.to_ascii_lowercase();
        let path_l = e.path.to_ascii_lowercase();
        let pinned = pin_set.contains(&path_l);

        let mut score: Option<i64> = if let Some(pos) = name_l.find(&q) {
            Some(300 - pos as i64 - (name_l.len() as i64 / 8))
        } else {
            subseq_score(&name_l, &q).map(|s| s + 40)
        };

        if score.is_none() {
            score = if path_l.contains(&q) {
                Some(140)
            } else {
                subseq_score(&path_l, &q).map(|s| s / 2)
            };
        }

        if let Some(mut s) = score {
            if e.kind == "project" {
                s += 60;
            }
            if pinned {
                s += 10_000;
            }
            hits.push(FolderHit {
                path: e.path.clone(),
                name: e.name.clone(),
                kind: e.kind.clone(),
                score: s,
                pinned,
            });
        }
    }
    hits.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then(a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });
    hits.truncate(limit);
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(path: &str, name: &str, kind: &str) -> IndexEntry {
        IndexEntry {
            path: path.to_string(),
            name: name.to_string(),
            kind: kind.to_string(),
        }
    }

    fn temp_root(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "occ-index-test-{}-{}-{}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    #[test]
    fn subsequence_matching_is_ordered_and_forgiving() {
        assert_eq!(subseq_score("abc", ""), Some(0));
        assert!(subseq_score("opencode control centre", "occ").is_some());
        assert!(subseq_score("opencode control centre", "xyz").is_none());
        let compact = subseq_score("abc", "abc").unwrap();
        let spread = subseq_score("a-b-c", "abc").unwrap();
        assert!(compact > spread, "compact matches should score higher");
    }

    #[test]
    fn pinned_projects_float_to_the_top_of_empty_query() {
        let store = IndexStore {
            built_at: 1,
            roots: vec![],
            entries: vec![
                entry(r"C:\Projects\zeta", "zeta", "project"),
                entry(r"C:\Projects\pinned", "pinned", "project"),
            ],
        };
        let hits = search(&store, "", &[r"C:\projects\PINNED".to_string()], 10);
        assert_eq!(hits[0].path, r"C:\Projects\pinned");
        assert!(hits[0].pinned);
    }

    #[test]
    fn exact_name_matches_beat_path_only_matches() {
        let store = IndexStore {
            built_at: 1,
            roots: vec![],
            entries: vec![
                entry(r"C:\Projects\other", "other", "folder"),
                entry(r"C:\Projects\alpha", "alpha", "project"),
            ],
        };
        let hits = search(&store, "alpha", &[], 10);
        assert_eq!(hits[0].name, "alpha");
    }

    #[test]
    fn scan_skips_junk_and_depth_limits() {
        let root = temp_root("scan");
        fs::create_dir_all(root.join("app")).unwrap();
        fs::write(root.join("app").join("package.json"), "{}").unwrap();
        fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
        fs::create_dir_all(root.join("deep").join("one").join("two").join("three").join("four")).unwrap();

        let index = scan_roots(&[root.to_string_lossy().to_string()]);
        assert!(index.entries.iter().any(|e| e.name == "app" && e.kind == "project"));
        assert!(index.entries.iter().all(|e| !e.path.contains("node_modules")));
        assert!(index.entries.iter().any(|e| e.name == "three"));
        assert!(index.entries.iter().all(|e| e.name != "four"));
        assert_eq!(index.roots.len(), 1);

        let _ = fs::remove_dir_all(&root);
    }
}
