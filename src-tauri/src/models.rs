//! Model catalog for a detected OpenCode installation.
//!
//! The catalog comes from the OpenCode CLI itself (`opencode models`), so it
//! always matches what that installation can actually run. `--refresh` asks the
//! CLI to refresh its cached catalog from models.dev.

use serde::Serialize;
use serde_json::Value;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Debug, Default)]
pub struct ModelInfo {
    /// `provider/model` as printed by the CLI.
    pub id: String,
    pub provider: String,
    pub model: String,
    pub name: String,
    pub context: u64,
    pub output_limit: u64,
    pub input_cost: f64,
    pub output_cost: f64,
    /// True only when the CLI actually reported cost data. A missing cost must
    /// never be presented as "free" — that is how paid OpenRouter models were
    /// being mislabelled.
    pub cost_known: bool,
    pub status: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct ModelCatalog {
    pub version_id: String,
    pub version_name: String,
    pub models: Vec<ModelInfo>,
    pub providers: Vec<String>,
    pub refreshed: bool,
    pub error: Option<String>,
}

/// Build the command line for a shim, mirroring how the version probe runs it.
fn command_for(binary: &str, kind: &str, args: &str) -> Command {
    match kind {
        "cmd" | "bat" => {
            let mut c = Command::new("cmd");
            c.arg("/c");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                // `arg` re-quotes the embedded quotes and breaks `cmd /c`;
                // raw_arg keeps the command line intact.
                c.raw_arg(format!("\"{}\" {}", binary, args));
            }
            #[cfg(not(windows))]
            {
                c.arg(format!("\"{}\" {}", binary, args));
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
                &format!("& '{}' {}", binary, args),
            ]);
            c
        }
        _ => {
            let mut c = Command::new(binary);
            c.args(args.split_whitespace());
            c
        }
    }
}

/// Run `opencode models [--refresh]` and return (stdout, stderr).
///
/// The verbose flag only exists in the 1.x CLI, so it is tried first and
/// dropped automatically when the installation rejects it.
fn run_models(binary: &str, kind: &str, refresh: bool, verbose: bool) -> Result<(String, String), String> {
    let mut args = String::from("models");
    if refresh {
        args.push_str(" --refresh");
    }
    if verbose {
        args.push_str(" --verbose");
    }

    let mut child = command_for(binary, kind, &args);
    child.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        child.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = child
        .spawn()
        .map_err(|e| format!("Could not run the installation: {e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                let out = child
                    .wait_with_output()
                    .map_err(|e| format!("Could not read the model list: {e}"))?;
                let stdout = String::from_utf8_lossy(&out.stdout).to_string();
                let stderr = String::from_utf8_lossy(&out.stderr).to_string();
                if stdout.trim().is_empty() && stderr.trim().is_empty() && !out.status.success() {
                    return Err("The installation returned no models".into());
                }
                return Ok((stdout, stderr));
            }
            Ok(None) => {
                if start.elapsed() > Duration::from_secs(45) {
                    let _ = child.kill();
                    return Err("The model list timed out".into());
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("Could not run the installation: {e}")),
        }
    }
}

/// True when the CLI rejected the flag we passed (older 2.x CLIs). The error
/// may land on stderr while the usage text lands on stdout, so both are checked.
fn rejects_flag(stdout: &str, stderr: &str) -> bool {
    [stdout, stderr].iter().any(|text| {
        text.contains("Unrecognized flag") || text.contains("Unknown flag") || text.contains("invalid flag")
    })
}

fn balanced(text: &str) -> bool {
    let mut depth = 0i32;
    let mut in_string = false;
    let mut escaped = false;
    for ch in text.chars() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

fn num(value: &Value, key: &str) -> Option<f64> {
    let field = value.get(key)?;
    field
        .as_f64()
        .or_else(|| field.as_str().and_then(|s| s.parse::<f64>().ok()))
}

/// Parse the CLI output. Without `--verbose` it is one `provider/model` per
/// line; with it, each id line is followed by a JSON object with the details.
pub fn parse_models_output(raw: &str) -> Vec<ModelInfo> {
    let mut out: Vec<ModelInfo> = Vec::new();
    let mut in_json = false;
    let mut buf = String::new();

    for line in raw.lines() {
        let text = line.trim();
        if in_json {
            buf.push('\n');
            buf.push_str(text);
            if balanced(&buf) {
                if let Ok(value) = serde_json::from_str::<Value>(&buf) {
                    if let Some(last) = out.last_mut() {
                        apply_json(last, &value);
                    }
                }
                in_json = false;
                buf.clear();
            }
            continue;
        }
        if text.is_empty() {
            continue;
        }
        if text.starts_with('{') {
            in_json = true;
            buf = text.to_string();
            continue;
        }
        if let Some((provider, model)) = text.split_once('/') {
            if provider.is_empty() || model.is_empty() || provider.contains(char::is_whitespace) {
                continue;
            }
            out.push(ModelInfo {
                id: text.to_string(),
                provider: provider.to_string(),
                model: model.to_string(),
                name: model.to_string(),
                ..Default::default()
            });
        }
    }
    out
}

fn apply_json(model: &mut ModelInfo, value: &Value) {
    if let Some(name) = value.get("name").and_then(|v| v.as_str()) {
        model.name = name.to_string();
    }
    if let Some(status) = value.get("status").and_then(|v| v.as_str()) {
        model.status = status.to_string();
    }
    if let Some(limit) = value.get("limit") {
        model.context = limit.get("context").and_then(|v| v.as_u64()).unwrap_or(0);
        model.output_limit = limit.get("output").and_then(|v| v.as_u64()).unwrap_or(0);
    }
    if let Some(cost) = value.get("cost") {
        // Only claim the price is known when the CLI actually reported it.
        if let (Some(input), Some(output)) = (num(cost, "input"), num(cost, "output")) {
            model.input_cost = input;
            model.output_cost = output;
            model.cost_known = true;
        }
    }
}

/// Build the catalog for one installation.
pub fn catalog(version_id: &str, version_name: &str, binary: &str, kind: &str, refresh: bool) -> ModelCatalog {
    let mut catalog = ModelCatalog {
        version_id: version_id.to_string(),
        version_name: version_name.to_string(),
        refreshed: refresh,
        ..Default::default()
    };
    let raw = match run_models(binary, kind, refresh, true) {
        Ok((stdout, stderr)) if rejects_flag(&stdout, &stderr) => {
            // The installation does not know --verbose; ask again without it.
            match run_models(binary, kind, refresh, false) {
                Ok((stdout, stderr)) => {
                    if stdout.trim().is_empty() {
                        stderr
                    } else {
                        stdout
                    }
                }
                Err(err) => {
                    catalog.error = Some(err);
                    return catalog;
                }
            }
        }
        Ok((stdout, stderr)) => {
            if stdout.trim().is_empty() {
                stderr
            } else {
                stdout
            }
        }
        Err(err) => {
            catalog.error = Some(err);
            return catalog;
        }
    };
    catalog.models = parse_models_output(&raw);
    let mut providers: Vec<String> = Vec::new();
    for model in &catalog.models {
        if !providers.contains(&model.provider) {
            providers.push(model.provider.clone());
        }
    }
    providers.sort();
    catalog.providers = providers;
    catalog
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_plain_id_lines() {
        let models = parse_models_output("opencode/beam-free\nagentrouter/glm-5.3\n");
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].provider, "opencode");
        assert_eq!(models[0].model, "beam-free");
        assert_eq!(models[1].id, "agentrouter/glm-5.3");
    }

    #[test]
    fn parses_verbose_blocks_with_details() {
        let raw = "opencode/beam-free\n{\n  \"id\": \"beam-free\",\n  \"name\": \"Beam Free\",\n  \"status\": \"active\",\n  \"cost\": {\"input\": 0, \"output\": 0},\n  \"limit\": {\"context\": 1048576, \"output\": 131072}\n}\nagentrouter/glm-5.3\n";
        let models = parse_models_output(raw);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].name, "Beam Free");
        assert_eq!(models[0].status, "active");
        assert_eq!(models[0].context, 1_048_576);
        assert_eq!(models[0].output_limit, 131_072);
        assert_eq!(models[1].provider, "agentrouter");
        assert_eq!(models[1].model, "glm-5.3");
    }

    #[test]
    fn ignores_noise_lines() {
        let raw = "some warning line\nopencode/beam-free\n";
        let models = parse_models_output(raw);
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].model, "beam-free");
    }

    #[test]
    fn missing_cost_is_not_known_free() {
        // 2.x CLI output has no JSON cost block: every model must keep
        // cost_known = false so the UI cannot claim it is free.
        let models =
            parse_models_output("openrouter/~anthropic/claude-opus-latest\nopenrouter/google/gemma-4-31b-it:free\n");
        assert_eq!(models.len(), 2);
        assert!(!models[0].cost_known);
        assert!(!models[1].cost_known);
    }

    #[test]
    fn verbose_cost_is_parsed_and_known() {
        let raw = "opencode/beam-free\n{\n  \"name\": \"Beam Free\",\n  \"cost\": {\"input\": 0, \"output\": 0}\n}\n";
        let models = parse_models_output(raw);
        assert!(models[0].cost_known);
        assert_eq!(models[0].input_cost, 0.0);
        assert_eq!(models[0].output_cost, 0.0);
    }

    #[test]
    fn string_costs_are_parsed() {
        let raw = "openrouter/x\n{\n  \"cost\": {\"input\": \"0.000003\", \"output\": \"0.000015\"}\n}\n";
        let models = parse_models_output(raw);
        assert!(models[0].cost_known);
        assert!((models[0].input_cost - 0.000003).abs() < 1e-9);
        assert!((models[0].output_cost - 0.000015).abs() < 1e-9);
    }

    #[test]
    fn brace_counter_handles_strings() {
        assert!(balanced("{\"a\": \"}\"}"));
        assert!(!balanced("{\"a\": 1"));
    }

    /// Manual check against a real installation:
    /// `cargo test models::tests::reads_a_real_installation -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn reads_a_real_installation() {
        for (id, binary) in [
            (
                "opencode-v2",
                r"C:\Users\aswin-kumar-s\.opencode-versions\bin\opencode-v2.cmd",
            ),
            (
                "opencode",
                r"C:\Users\aswin-kumar-s\.opencode-versions\bin\opencode.cmd",
            ),
        ] {
            let catalog = catalog(id, id, binary, "cmd", false);
            println!("{id}: error={:?} models={}", catalog.error, catalog.models.len());
            for model in catalog.models.iter().take(3) {
                println!(
                    "  {} provider={} name={:?} ctx={} out={} cost={}/{}",
                    model.id,
                    model.provider,
                    model.name,
                    model.context,
                    model.output_limit,
                    model.input_cost,
                    model.output_cost
                );
            }
            assert!(catalog.error.is_none(), "{id}: {:?}", catalog.error);
            assert!(!catalog.models.is_empty(), "{id} returned no models");
        }
    }
}
