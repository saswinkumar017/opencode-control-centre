use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// A detected OpenCode installation. Detection is fully dynamic: we scan PATH
/// for anything that looks like an `opencode*` shim, parse the shim to find the
/// isolated XDG/config home it uses, and read its config. Nothing is hardcoded
/// to a specific machine.
#[derive(Serialize, Clone, Debug)]
pub struct VersionInfo {
    pub id: String,
    pub name: String,
    pub binary: String,
    pub kind: String, // cmd | bat | ps1 | exe
    pub version: String,
    pub layout: String, // v1 | v2 | unknown
    pub has_config: bool,
    pub config_error: Option<String>,
    pub config_dir: String,
    pub config_file: String,
    pub mcp_total: usize,
    pub mcp_enabled: usize,
    pub skills_local: usize,
    pub skills_shared: usize,
    pub wrapper: bool,
    pub is_default: bool,
}

#[derive(Clone)]
pub struct Candidate {
    pub base: String,
    pub path: PathBuf,
    pub ext: String,
    pub rank: u8,
}

fn ext_rank(ext: &str) -> u8 {
    match ext.to_ascii_lowercase().as_str() {
        "cmd" => 0,
        "exe" => 1,
        "bat" => 2,
        "ps1" => 3,
        _ => 9,
    }
}

/// Scan every PATH directory for executables matching `opencode*` shims.
pub fn scan_candidates() -> Vec<Candidate> {
    let re = match Regex::new(r"(?i)^(opencode(?:[-_.][a-z0-9_.\-]*)?)\.(cmd|exe|bat|ps1)$") {
        Ok(r) => r,
        Err(_) => return Vec::new(),
    };
    let mut best: HashMap<String, Candidate> = HashMap::new();
    let Some(paths) = env::var_os("PATH") else {
        return Vec::new();
    };
    for dir in env::split_paths(&paths) {
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let Some(caps) = re.captures(&name) else { continue };
            let base = caps[1].to_ascii_lowercase();
            let ext = caps[2].to_ascii_lowercase();
            // Never treat these as installs we can launch
            if base.contains("control-centre") || base.contains("installer") {
                continue;
            }
            let cand = Candidate {
                rank: ext_rank(&ext),
                base: base.clone(),
                path: entry.path(),
                ext,
            };
            match best.get(&base) {
                Some(existing) => {
                    if cand.rank < existing.rank {
                        best.insert(base, cand);
                    }
                }
                None => {
                    best.insert(base, cand);
                }
            }
        }
    }
    let mut out: Vec<Candidate> = best.into_values().collect();
    out.sort_by(|a, b| sort_key(&a.base).cmp(&sort_key(&b.base)).then(a.base.cmp(&b.base)));
    out
}

fn sort_key(base: &str) -> u8 {
    if base == "opencode" {
        0
    } else if base.contains("omo") {
        1
    } else if base.contains("v2") {
        2
    } else {
        9
    }
}

/// Two-pass environment expansion: first collect `$name = "…"`/`SET "NAME=…"`
/// script-local variables, then repeatedly expand %VAR% / $env:VAR / $VAR
/// using script vars merged over the process environment.
fn parse_and_expand_vars(text: &str) -> HashMap<String, String> {
    let env_cmd = Regex::new(r#"(?im)^\s*set\s+"?([A-Za-z_][A-Za-z0-9_]*)=([^"\r\n]*)"?\s*$"#).unwrap();
    let env_ps1 = Regex::new(r#"(?im)^\s*\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*["']([^"'\r\n]*)["']"#).unwrap();
    let var_ps1 = Regex::new(r#"(?im)^\s*\$([A-Za-z_][A-Za-z0-9_]*)\s*=\s*["']([^"'\r\n]*)["']"#).unwrap();

    let mut vars: HashMap<String, String> = HashMap::new();
    for caps in env_cmd.captures_iter(text) {
        vars.insert(caps[1].to_ascii_lowercase(), caps[2].to_string());
    }
    for caps in env_ps1.captures_iter(text) {
        vars.insert(caps[1].to_ascii_lowercase(), caps[2].to_string());
    }
    for caps in var_ps1.captures_iter(text) {
        vars.insert(caps[1].to_ascii_lowercase(), caps[2].to_string());
    }

    let expand_re =
        Regex::new(r#"%([A-Za-z_][A-Za-z0-9_]*)%|\$env:([A-Za-z_][A-Za-z0-9_]*)|\$([A-Za-z_][A-Za-z0-9_]*)"#).unwrap();

    // Expand every value, iterating so nested references (e.g. "$root\config") resolve.
    let keys: Vec<String> = vars.keys().cloned().collect();
    for _ in 0..6 {
        for k in &keys {
            let cur = vars.get(k).cloned().unwrap_or_default();
            if !expand_re.is_match(&cur) {
                continue;
            }
            let next = expand_re
                .replace_all(&cur, |caps: &regex::Captures| {
                    let name = caps
                        .get(1)
                        .or_else(|| caps.get(2))
                        .or_else(|| caps.get(3))
                        .map(|m| m.as_str())
                        .unwrap_or("");
                    let lk = name.to_ascii_lowercase();
                    vars.get(&lk)
                        .cloned()
                        .or_else(|| env::var(&lk).ok())
                        .unwrap_or_else(|| format!("%{}%", name))
                })
                .to_string();
            vars.insert(k.clone(), next);
        }
    }
    vars
}

fn resolve_config_dir(vars: Option<&HashMap<String, String>>) -> PathBuf {
    let empty = HashMap::new();
    let v = vars.unwrap_or(&empty);
    let get = |k: &str| v.get(&k.to_ascii_lowercase()).cloned().filter(|s| !s.trim().is_empty());

    if let Some(p) = get("opencode_config_dir") {
        return PathBuf::from(p);
    }
    if let Some(p) = get("opencode_config_path") {
        let pb = PathBuf::from(p);
        if pb.extension().map(|e| e == "json").unwrap_or(false) {
            return pb.parent().map(Path::to_path_buf).unwrap_or(pb);
        }
        return pb;
    }
    if let Some(p) = get("xdg_config_home") {
        return PathBuf::from(p).join("opencode");
    }

    // No shim info: probe the usual locations in order of likelihood.
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let mut candidates = vec![home.join(".config").join("opencode")];
    if let Some(d) = dirs::data_dir() {
        candidates.push(d.join("opencode"));
    }
    if let Some(d) = dirs::data_local_dir() {
        candidates.push(d.join("opencode"));
    }
    for c in &candidates {
        if c.join("opencode.json").exists() || c.is_dir() {
            return c.clone();
        }
    }
    candidates.remove(0)
}

fn analyze_config(config_dir: &Path) -> (String, bool, Option<String>, usize, usize, usize, usize, PathBuf) {
    let config_file = config_dir.join("opencode.json");
    let has_config = config_file.exists();
    let mut layout = "unknown".to_string();
    let mut config_error = None;
    let mut mcp_total = 0usize;
    let mut mcp_enabled = 0usize;
    let mut skills_shared = 0usize;

    if has_config {
        match fs::read_to_string(&config_file) {
            Ok(raw) => {
                let raw = raw.trim_start_matches('\u{feff}');
                match serde_json::from_str::<serde_json::Value>(raw) {
                    Ok(doc) => {
                        layout = if doc.pointer("/mcp/servers").map(|v| v.is_object()).unwrap_or(false) {
                            "v2".to_string()
                        } else {
                            "v1".to_string()
                        };
                        if let Some(map) = mcp_container_ref(&doc) {
                            mcp_total = map.len();
                            mcp_enabled = map.values().filter(|entry| mcp_entry_enabled(entry, &layout)).count();
                        }
                        if let Some(arr) = doc.get("skills").and_then(|v| v.as_array()) {
                            for item in arr {
                                if let Some(p) = item.as_str() {
                                    skills_shared += count_skill_dirs(Path::new(p));
                                }
                            }
                        }
                    }
                    Err(e) => config_error = Some(e.to_string()),
                }
            }
            Err(e) => config_error = Some(e.to_string()),
        }
    }

    let skills_local = count_skill_dirs(&config_dir.join("skills"));
    (
        layout,
        has_config,
        config_error,
        mcp_total,
        mcp_enabled,
        skills_local,
        skills_shared,
        config_file,
    )
}

pub fn mcp_container_ref(doc: &serde_json::Value) -> Option<&serde_json::Map<String, serde_json::Value>> {
    if let Some(servers) = doc.pointer("/mcp/servers") {
        if servers.is_object() {
            return servers.as_object();
        }
    }
    doc.get("mcp").and_then(|m| m.as_object())
}

/// Whether an MCP entry is enabled for the given config layout.
/// v1 honors `enabled`; v2 honors `disabled`. A leftover flag from the other
/// layout is still read as a fallback so converting an entry between layouts
/// preserves the user's intent. The canonical flag always wins when both exist.
pub fn mcp_entry_enabled(entry: &serde_json::Value, layout: &str) -> bool {
    let (canonical, legacy) = if layout == "v2" {
        ("disabled", "enabled")
    } else {
        ("enabled", "disabled")
    };
    if let Some(flag) = entry.get(canonical).and_then(|v| v.as_bool()) {
        return if canonical == "disabled" { !flag } else { flag };
    }
    if let Some(flag) = entry.get(legacy).and_then(|v| v.as_bool()) {
        return if legacy == "disabled" { !flag } else { flag };
    }
    true
}

pub fn count_skill_dirs(path: &Path) -> usize {
    match fs::read_dir(path) {
        Ok(rd) => rd.flatten().filter(|e| e.path().is_dir()).count(),
        Err(_) => 0,
    }
}

fn run_version_string(cand: &Candidate) -> String {
    let path = cand.path.to_string_lossy().to_string();
    let mut child = match cand.ext.as_str() {
        "cmd" | "bat" => {
            let mut c = Command::new("cmd");
            c.arg("/c");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                // `arg` re-quotes the embedded quotes and breaks `cmd /c`; raw_arg
                // keeps the command line `cmd /c "C:\...\opencode.cmd" --version`.
                c.raw_arg(format!("\"{}\" --version", path));
            }
            #[cfg(not(windows))]
            {
                c.arg(format!("\"{}\" --version", path));
            }
            c
        }
        "ps1" => {
            let mut c = Command::new("powershell");
            c.args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &format!("& '{}' --version", path),
            ]);
            c
        }
        _ => Command::new(&cand.path),
    };
    child.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        child.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = match child.spawn() {
        Ok(c) => c,
        Err(_) => return "unknown".to_string(),
    };
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                let out = child.wait_with_output().map(|o| {
                    let mut s = String::from_utf8_lossy(&o.stdout).to_string();
                    if s.trim().is_empty() {
                        s = String::from_utf8_lossy(&o.stderr).to_string();
                    }
                    s
                });
                if let Ok(s) = out {
                    let line = s
                        .lines()
                        .find(|l| !l.trim().is_empty())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let line = line.strip_prefix("opencode ").unwrap_or(&line).trim().to_string();
                    return if line.is_empty() { "unknown".into() } else { line };
                }
                return "unknown".to_string();
            }
            Ok(None) => {
                if start.elapsed() > Duration::from_secs(8) {
                    let _ = child.kill();
                    return "unknown".to_string();
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(_) => return "unknown".to_string(),
        }
    }
}

fn load_wrapper_vars(cand: &Candidate) -> Option<HashMap<String, String>> {
    if cand.ext == "exe" {
        return None;
    }
    let raw = fs::read_to_string(&cand.path).ok()?;
    let raw: String = raw.chars().take(1_000_000).collect();
    Some(parse_and_expand_vars(&raw))
}

/// Lightweight probe used by config operations — no `--version` subprocess.
pub fn light_versions(aliases: &HashMap<String, String>, default_version: &str) -> Vec<VersionInfo> {
    build_versions(aliases, default_version, false)
}

/// Full detection including `--version` for each shim.
pub fn detect_versions(aliases: &HashMap<String, String>, default_version: &str) -> Vec<VersionInfo> {
    build_versions(aliases, default_version, true)
}

fn build_versions(aliases: &HashMap<String, String>, default_version: &str, with_version: bool) -> Vec<VersionInfo> {
    let candidates = scan_candidates();
    let first_id = candidates.first().map(|c| c.base.clone());
    let default_id = if default_version.is_empty() || default_version == "auto" {
        first_id.clone()
    } else if candidates.iter().any(|c| c.base == default_version) {
        Some(default_version.to_string())
    } else {
        first_id.clone()
    };

    let mut out = Vec::with_capacity(candidates.len());
    for cand in &candidates {
        let vars = load_wrapper_vars(cand);
        let config_dir = resolve_config_dir(vars.as_ref());
        let (layout, has_config, config_error, mcp_total, mcp_enabled, skills_local, skills_shared, config_file) =
            analyze_config(&config_dir);
        let version = if with_version {
            run_version_string(cand)
        } else {
            "unknown".to_string()
        };
        let name = aliases.get(&cand.base).cloned().unwrap_or_else(|| cand.base.clone());
        out.push(VersionInfo {
            id: cand.base.clone(),
            name,
            binary: cand.path.to_string_lossy().to_string(),
            kind: cand.ext.clone(),
            version,
            layout,
            has_config,
            config_error,
            config_dir: config_dir.to_string_lossy().to_string(),
            config_file: config_file.to_string_lossy().to_string(),
            mcp_total,
            mcp_enabled,
            skills_local,
            skills_shared,
            wrapper: vars.is_some(),
            is_default: default_id.as_deref() == Some(cand.base.as_str()),
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn expands_powershell_style_shim_variables() {
        let script = r#"
$root = "C:\Tools\opencode"
$env:XDG_CONFIG_HOME = "$root\config"
"#;
        let vars = parse_and_expand_vars(script);
        assert_eq!(vars.get("root").unwrap(), r"C:\Tools\opencode");
        assert_eq!(vars.get("xdg_config_home").unwrap(), r"C:\Tools\opencode\config");
    }

    #[test]
    fn expands_cmd_style_shim_variables() {
        let script = "set \"ROOT=C:\\Tools\\opencode\"\r\nset \"XDG_CONFIG_HOME=%ROOT%\\config\"\r\n";
        let vars = parse_and_expand_vars(script);
        assert_eq!(vars.get("xdg_config_home").unwrap(), r"C:\Tools\opencode\config");
    }

    #[test]
    fn config_dir_prefers_opencode_specific_variables() {
        let mut vars = HashMap::new();
        vars.insert("xdg_config_home".to_string(), r"C:\xdg".to_string());
        vars.insert("opencode_config_dir".to_string(), r"C:\explicit".to_string());
        assert_eq!(resolve_config_dir(Some(&vars)), PathBuf::from(r"C:\explicit"));
    }

    #[test]
    fn config_dir_joins_xdg_with_opencode() {
        let mut vars = HashMap::new();
        vars.insert("xdg_config_home".to_string(), r"C:\xdg".to_string());
        assert_eq!(resolve_config_dir(Some(&vars)), PathBuf::from(r"C:\xdg\opencode"));
    }

    #[test]
    fn understands_both_mcp_layouts() {
        let v1 = json!({ "mcp": { "alpha": { "enabled": false } } });
        let v2 = json!({ "mcp": { "servers": { "beta": {} } } });
        assert_eq!(mcp_container_ref(&v1).unwrap().len(), 1);
        assert_eq!(mcp_container_ref(&v2).unwrap().len(), 1);
        assert!(mcp_container_ref(&v2).unwrap().contains_key("beta"));
        assert!(mcp_container_ref(&json!({})).is_none());
    }

    #[test]
    fn mcp_enabled_flags_are_layout_aware() {
        assert!(mcp_entry_enabled(&json!({}), "v1"));
        assert!(!mcp_entry_enabled(&json!({ "enabled": false }), "v1"));
        assert!(mcp_entry_enabled(&json!({ "disabled": false }), "v2"));
        assert!(!mcp_entry_enabled(&json!({ "disabled": true }), "v2"));
        // Legacy flag fallback in a v2 config.
        assert!(!mcp_entry_enabled(&json!({ "enabled": false }), "v2"));
    }

    #[test]
    fn counts_skill_directories_only() {
        let base = std::env::temp_dir().join(format!(
            "occ-detect-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(base.join("skill-a")).unwrap();
        fs::create_dir_all(base.join("skill-b")).unwrap();
        fs::write(base.join("loose-file.md"), "not a skill").unwrap();
        assert_eq!(count_skill_dirs(&base), 2);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn version_probe_runs_cmd_shim_with_spaces_in_path() {
        let base = std::env::temp_dir().join(format!(
            "occ detect test {}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&base).unwrap();
        let shim = base.join("opencode.cmd");
        fs::write(&shim, "@echo off\r\necho 1.2.3\r\n").unwrap();
        let cand = Candidate {
            base: "opencode".into(),
            path: shim,
            ext: "cmd".into(),
            rank: 0,
        };
        assert_eq!(run_version_string(&cand), "1.2.3");
        let _ = fs::remove_dir_all(&base);
    }
}
