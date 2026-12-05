// Local-only bridge to agentmemory.
//
// The frontend never sees the agentmemory secret and cannot choose a URL. Every
// command below targets a constant loopback origin and a constant path, then
// returns a typed envelope:
//
//   { "ok": true, "data": ... }
//   { "ok": false, "error": { "code": ..., "message": ..., "detail"?: ... } }
//
// Keeping failures in the resolved value (instead of rejecting) lets the UI
// distinguish offline, unauthorized, disabled, and empty states without
// inspecting raw transport errors.

use reqwest::{Client, Method, StatusCode};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use std::time::Duration;

const BASE: &str = "http://127.0.0.1:3111/agentmemory";
const MAX_BYTES: usize = 16 * 1024 * 1024;
const MAX_ID_LEN: usize = 160;

const MEMORY_TYPES: [&str; 6] = ["pattern", "preference", "architecture", "bug", "workflow", "fact"];

fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(15))
            // A local service should never be able to redirect this app onto
            // another host, and loopback traffic must not go through a proxy.
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn fail(code: &str, message: impl Into<String>) -> Value {
    json!({
        "ok": false,
        "error": { "code": code, "message": message.into() }
    })
}

fn fail_detail(code: &str, message: impl Into<String>, detail: Value) -> Value {
    json!({
        "ok": false,
        "error": {
            "code": code,
            "message": message.into(),
            "detail": detail
        }
    })
}

fn read_secret() -> Result<String, Value> {
    let home = dirs::home_dir().ok_or_else(|| {
        fail(
            "no_secret",
            "The home directory could not be resolved, so the agentmemory secret cannot be read.",
        )
    })?;
    let path = home.join(".agentmemory").join("secret");
    let raw = std::fs::read_to_string(&path).map_err(|_| {
        fail(
            "no_secret",
            "No agentmemory secret was found. Start agentmemory once so it can create ~/.agentmemory/secret, then retry.",
        )
    })?;
    let secret = raw.trim().to_string();
    if secret.is_empty() {
        return Err(fail(
            "no_secret",
            "The agentmemory secret file is empty. Restart agentmemory so it can recreate the secret, then retry.",
        ));
    }
    Ok(secret)
}

fn server_error_text(body: &Value) -> Option<String> {
    body.get("error")
        .and_then(Value::as_str)
        .map(|s| s.trim().chars().take(300).collect::<String>())
        .filter(|s| !s.is_empty())
}

fn http_error(status: StatusCode, body: &Value) -> Value {
    let message = server_error_text(body);
    match status.as_u16() {
        401 | 403 => fail(
            "unauthorized",
            "agentmemory rejected the stored secret. Check ~/.agentmemory/secret, then retry.",
        ),
        404 => fail(
            "not_found",
            message.unwrap_or_else(|| "The requested memory item no longer exists.".to_string()),
        ),
        503 => {
            let detail = json!({
                "flag": body.get("flag").cloned().unwrap_or(Value::Null),
                "enableHow": body.get("enableHow").cloned().unwrap_or(Value::Null),
                "docsHref": body.get("docsHref").cloned().unwrap_or(Value::Null),
            });
            fail_detail(
                "disabled",
                message.unwrap_or_else(|| "This agentmemory feature is turned off.".to_string()),
                detail,
            )
        }
        400 => fail(
            "invalid",
            message.unwrap_or_else(|| "agentmemory rejected the request.".to_string()),
        ),
        _ => fail("http", format!("agentmemory returned HTTP {}.", status.as_u16())),
    }
}

fn transport_error(err: reqwest::Error) -> Value {
    if err.is_timeout() {
        fail(
            "timeout",
            "agentmemory did not answer in time. It may be busy or still starting; retry in a moment.",
        )
    } else if err.is_connect() || err.is_request() {
        fail(
            "offline",
            "agentmemory is not accepting connections on 127.0.0.1:3111. Start it, then retry.",
        )
    } else {
        fail("transport", "The local agentmemory request could not be completed.")
    }
}

async fn call(method: Method, path: &str, query: &[(&str, String)], body: Option<Value>) -> Value {
    match call_inner(method, path, query, body).await {
        Ok(data) => json!({ "ok": true, "data": data }),
        Err(err) => err,
    }
}

async fn call_inner(method: Method, path: &str, query: &[(&str, String)], body: Option<Value>) -> Result<Value, Value> {
    let secret = read_secret()?;
    let mut request = http_client()
        .request(method, format!("{BASE}{path}"))
        .bearer_auth(secret)
        .header(reqwest::header::ACCEPT, "application/json");
    if !query.is_empty() {
        request = request.query(query);
    }
    if let Some(body) = body {
        request = request.json(&body);
    }

    let response = request.send().await.map_err(transport_error)?;
    let status = response.status();
    if response.content_length().is_some_and(|len| len as usize > MAX_BYTES) {
        return Err(fail(
            "too_large",
            "agentmemory returned more data than this workspace will load.",
        ));
    }
    let bytes = response.bytes().await.map_err(transport_error)?;
    if bytes.len() > MAX_BYTES {
        return Err(fail(
            "too_large",
            "agentmemory returned more data than this workspace will load.",
        ));
    }

    if status.is_success() {
        serde_json::from_slice::<Value>(&bytes).map_err(|_| {
            fail(
                "bad_response",
                format!(
                    "agentmemory returned HTTP {} but the body was not JSON.",
                    status.as_u16()
                ),
            )
        })
    } else {
        let body = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);
        Err(http_error(status, &body))
    }
}

fn clean_opt(value: Option<String>) -> Option<String> {
    value.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

// Project scopes are opaque to the proxy: a normalized project key, or one of
// agentmemory's reserved read scopes (`*`, `__legacy__`, `__global__`). The
// backend enforces the boundary; the proxy only bounds the value.
fn clean_project(value: Option<String>) -> Option<String> {
    clean_opt(value).map(|s| s.chars().take(200).collect())
}

fn clamp_limit(raw: Option<u32>, fallback: u32, max: u32) -> u32 {
    raw.unwrap_or(fallback).clamp(1, max)
}

fn clean_list(raw: Option<Vec<String>>, max_items: usize, max_len: usize) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in raw.unwrap_or_default() {
        let value = item.trim();
        if value.is_empty() {
            continue;
        }
        let value: String = value.chars().take(max_len).collect();
        if seen.insert(value.clone()) {
            out.push(value);
        }
        if out.len() >= max_items {
            break;
        }
    }
    out
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_ID_LEN && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn invalid_id(kind: &str) -> Value {
    fail("invalid", format!("Invalid {kind} identifier."))
}

// ---------- reads ----------

#[tauri::command]
pub async fn memory_snapshot() -> Value {
    // The viewer snapshot is a store-wide health/counts artifact. agentmemory
    // exposes it only to an explicit all-project admin read.
    let params = vec![("project", "*".to_string())];
    call(Method::GET, "/viewer/snapshot", &params, None).await
}

#[tauri::command]
pub async fn memory_memories(
    query: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    latest: Option<bool>,
    project: Option<String>,
    facets: Option<bool>,
) -> Value {
    let limit = clamp_limit(limit, 25, 100);
    let offset = offset.unwrap_or(0).min(1_000_000);
    let mut params = vec![("limit", limit.to_string()), ("offset", offset.to_string())];
    if let Some(query) = clean_opt(query) {
        params.push(("q", query));
    }
    if latest == Some(true) {
        params.push(("latest", "true".to_string()));
    }
    if facets == Some(true) {
        params.push(("facets", "true".to_string()));
    }
    if let Some(project) = clean_project(project) {
        params.push(("project", project));
    }
    call(Method::GET, "/memories", &params, None).await
}

#[tauri::command]
pub async fn memory_memory(id: String, project: Option<String>) -> Value {
    if !valid_id(&id) {
        return invalid_id("memory");
    }
    let mut params = Vec::new();
    if let Some(project) = clean_project(project) {
        params.push(("project", project));
    }
    call(Method::GET, &format!("/memories/{id}"), &params, None).await
}

#[tauri::command]
pub async fn memory_lessons(limit: Option<u32>, project: Option<String>) -> Value {
    let mut params = vec![("limit", clamp_limit(limit, 500, 500).to_string())];
    if let Some(project) = clean_project(project) {
        params.push(("project", project));
    }
    call(Method::GET, "/lessons", &params, None).await
}

#[tauri::command]
pub async fn memory_lesson_search(query: String, limit: Option<u32>, project: Option<String>) -> Value {
    let query = query.trim();
    if query.is_empty() {
        return fail("invalid", "Enter a search term.");
    }
    let mut body = Map::new();
    body.insert("query".into(), Value::String(query.chars().take(500).collect()));
    if limit.is_some() {
        body.insert("limit".into(), Value::from(clamp_limit(limit, 20, 100)));
    }
    if let Some(project) = clean_project(project) {
        body.insert("project".into(), Value::String(project));
    }
    call(Method::POST, "/lessons/search", &[], Some(Value::Object(body))).await
}

#[tauri::command]
pub async fn memory_sessions(
    query: Option<String>,
    limit: Option<u32>,
    cursor: Option<String>,
    project: Option<String>,
    facets: Option<bool>,
) -> Value {
    let mut params = vec![("limit", clamp_limit(limit, 100, 500).to_string())];
    if let Some(query) = clean_opt(query) {
        params.push(("q", query.chars().take(500).collect()));
    }
    if let Some(cursor) = clean_opt(cursor) {
        if cursor.len() > 4096 {
            return fail("invalid", "Invalid session cursor.");
        }
        params.push(("cursor", cursor));
    }
    if facets == Some(true) {
        params.push(("facets", "true".to_string()));
    }
    if let Some(project) = clean_project(project) {
        params.push(("project", project));
    }
    call(Method::GET, "/sessions", &params, None).await
}

#[tauri::command]
pub async fn memory_observations(session_id: String, project: Option<String>) -> Value {
    if !valid_id(&session_id) {
        return invalid_id("session");
    }
    let mut params = vec![("sessionId", session_id), ("limit", "500".to_string())];
    if let Some(project) = clean_project(project) {
        params.push(("project", project));
    }
    call(Method::GET, "/observations", &params, None).await
}

#[tauri::command]
pub async fn memory_graph(
    query: Option<String>,
    node_type: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    project: Option<String>,
) -> Value {
    let mut body = Map::new();
    body.insert("limit".into(), Value::from(clamp_limit(limit, 100, 500)));
    body.insert("offset".into(), Value::from(offset.unwrap_or(0).min(1_000_000)));
    if let Some(query) = clean_opt(query) {
        body.insert("query".into(), Value::String(query.chars().take(200).collect()));
    }
    if let Some(node_type) = clean_opt(node_type) {
        body.insert("nodeType".into(), Value::String(node_type.chars().take(40).collect()));
    }
    if let Some(project) = clean_project(project) {
        body.insert("project".into(), Value::String(project));
    }
    call(Method::POST, "/graph/query", &[], Some(Value::Object(body))).await
}

#[tauri::command]
pub async fn memory_audit(
    limit: Option<u32>,
    query: Option<String>,
    operation: Option<String>,
    project: Option<String>,
) -> Value {
    let mut params = vec![("limit", clamp_limit(limit, 100, 500).to_string())];
    if let Some(query) = clean_opt(query) {
        params.push(("q", query.chars().take(500).collect()));
    }
    if let Some(operation) = clean_opt(operation) {
        params.push(("operation", operation.chars().take(120).collect()));
    }
    if let Some(project) = clean_project(project) {
        params.push(("project", project));
    }
    call(Method::GET, "/audit", &params, None).await
}

#[tauri::command]
pub async fn memory_search(query: String, limit: Option<u32>, project: Option<String>) -> Value {
    let query = query.trim();
    if query.is_empty() {
        return fail("invalid", "Enter a search term.");
    }
    let mut body = Map::new();
    body.insert("query".into(), Value::String(query.chars().take(500).collect()));
    body.insert("limit".into(), Value::from(clamp_limit(limit, 20, 100)));
    if let Some(project) = clean_project(project) {
        body.insert("project".into(), Value::String(project));
    }
    call(Method::POST, "/search", &[], Some(Value::Object(body))).await
}

// ---------- writes ----------

#[tauri::command]
pub async fn memory_remember(
    content: String,
    memory_type: Option<String>,
    concepts: Option<Vec<String>>,
    files: Option<Vec<String>>,
    project: Option<String>,
) -> Value {
    let content = content.trim();
    if content.is_empty() {
        return fail("invalid", "Memory content cannot be empty.");
    }
    let content: String = content.chars().take(50_000).collect();
    let memory_type = clean_opt(memory_type).unwrap_or_else(|| "fact".to_string());
    if !MEMORY_TYPES.contains(&memory_type.as_str()) {
        return fail("invalid", "Unknown memory type.");
    }
    let concepts = clean_list(concepts, 64, 200);
    let files = clean_list(files, 64, 500);

    let mut body = Map::new();
    body.insert("content".into(), Value::String(content));
    body.insert("type".into(), Value::String(memory_type));
    if !concepts.is_empty() {
        body.insert("concepts".into(), json!(concepts));
    }
    if !files.is_empty() {
        body.insert("files".into(), json!(files));
    }
    if let Some(project) = clean_project(project) {
        body.insert("project".into(), Value::String(project));
    }
    call(Method::POST, "/remember", &[], Some(Value::Object(body))).await
}

#[tauri::command]
pub async fn memory_forget(
    memory_ids: Vec<String>,
    reason: Option<String>,
    confirm: bool,
    project: Option<String>,
) -> Value {
    if !confirm {
        return fail(
            "confirmation_required",
            "Forgetting a memory requires explicit confirmation.",
        );
    }
    if memory_ids.is_empty() {
        return fail("invalid", "Choose at least one memory to forget.");
    }
    if memory_ids.len() > 50 {
        return fail("invalid", "Forget at most 50 memories at a time.");
    }
    if memory_ids.iter().any(|id| !valid_id(id)) {
        return fail("invalid", "One of the selected memory identifiers is invalid.");
    }
    let reason = clean_opt(reason)
        .unwrap_or_else(|| "Removed from OpenCode Control Centre".to_string())
        .chars()
        .take(300)
        .collect::<String>();
    let mut body = Map::new();
    body.insert("memoryIds".into(), json!(memory_ids));
    body.insert("reason".into(), Value::String(reason));
    if let Some(project) = clean_project(project) {
        body.insert("project".into(), Value::String(project));
    }
    call(Method::DELETE, "/governance/memories", &[], Some(Value::Object(body))).await
}

#[tauri::command]
pub async fn memory_lesson_forget(lesson_id: String, confirm: bool, project: Option<String>) -> Value {
    if !confirm {
        return fail(
            "confirmation_required",
            "Forgetting a lesson requires explicit confirmation.",
        );
    }
    if !valid_id(&lesson_id) {
        return invalid_id("lesson");
    }
    let mut body = Map::new();
    body.insert("lessonId".into(), Value::String(lesson_id));
    if let Some(project) = clean_project(project) {
        body.insert("project".into(), Value::String(project));
    }
    call(Method::POST, "/lessons/delete", &[], Some(Value::Object(body))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_ids_are_accepted() {
        assert!(valid_id("mem_mx8zybx3_a97097abc891"));
        assert!(valid_id("lsn_75a5308961952829"));
        assert!(valid_id("demo_mvpbrok4_c353e8e3b41c"));
        assert!(valid_id("1234-5678_abcd"));
    }

    #[test]
    fn paths_and_empty_ids_are_rejected() {
        assert!(!valid_id(""));
        assert!(!valid_id("../secret"));
        assert!(!valid_id("mem/1"));
        assert!(!valid_id("mem 1"));
        assert!(!valid_id("mem?x=1"));
        assert!(!valid_id(&"a".repeat(MAX_ID_LEN + 1)));
    }

    #[test]
    fn limits_are_clamped() {
        assert_eq!(clamp_limit(None, 25, 100), 25);
        assert_eq!(clamp_limit(Some(0), 25, 100), 1);
        assert_eq!(clamp_limit(Some(50), 25, 100), 50);
        assert_eq!(clamp_limit(Some(5000), 25, 100), 100);
    }

    #[test]
    fn lists_are_trimmed_and_deduplicated() {
        let values = vec![
            " one ".to_string(),
            "one".to_string(),
            "".to_string(),
            "two".to_string(),
        ];
        assert_eq!(clean_list(Some(values), 10, 20), vec!["one", "two"]);
    }

    #[test]
    fn empty_options_are_dropped() {
        assert_eq!(clean_opt(Some("  ".into())), None);
        assert_eq!(clean_opt(Some(" x ".into())), Some("x".into()));
    }
}
