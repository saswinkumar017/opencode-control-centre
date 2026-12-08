// Memory workspace: a native, intent-first surface over the local
// agentmemory REST API. All agentmemory access is proxied by Rust; this
// module never sees the secret and never builds a URL.

import { api } from "./api.js";
import {
  $, $$, esc, icon, toast, openModal, confirmDialog, copyText, basename,
} from "./ui.js";

const VIEWS = ["overview", "memories", "lessons", "sessions", "links", "activity"];
const MEMORY_TYPES = ["fact", "preference", "pattern", "architecture", "bug", "workflow"];
const PAGE_SIZES = [25, 50, 100];
const SCOPE_STORAGE_KEY = "occ.memory.scope";

const m = {
  started: false,
  scope: { mode: "all", key: null, known: [], linked: new Set(), special: { legacy: 0, global: 0 }, loading: false, error: null, token: 0 },
  view: "overview",
  snapshot: null,
  snapshotAt: 0,
  snapshotError: null,
  lastSnapshotAttempt: 0,
  loading: {},
  loaded: {},
  errors: {},
  recent: { memories: null, lessons: null, sessions: null, graph: null, errors: {}, loading: false },
  memories: {
    items: [], total: 0, offset: 0, limit: 25, q: "", latest: false,
    selected: null, detail: null, detailOpen: false, nextCursor: null,
  },
  lessons: {
    items: [], selected: null, q: "", sort: "newest", page: 1, limit: 25,
    group: true, expanded: new Set(), detailOpen: false,
  },
  sessions: {
    items: [], selected: null, q: "", page: 1, limit: 25, nextCursor: null,
    observations: [], obsFor: null, obsLoading: false, obsError: null, detailOpen: false,
  },
  links: {
    nodes: [], edges: [], degrees: {}, total: 0, selected: null, q: "", detailOpen: false,
  },
  activity: {
    items: [], q: "", page: 1, limit: 50, legacyFrozen: false,
  },
  search: {
    active: false, loading: false, query: "",
    memories: [], lessons: [], observations: [], errors: {},
  },
  returnTo: null,
};

/* ---------- result envelope and formatting ---------- */

function normalizeError(err) {
  if (err && err.code) return err;
  if (err && err.error && err.error.code) {
    const wrapped = new Error(err.error.message || "The request failed.");
    wrapped.code = err.error.code;
    wrapped.detail = err.error.detail;
    return wrapped;
  }
  const fallback = new Error(err?.message || "The Control Centre could not reach its backend.");
  fallback.code = "ipc";
  return fallback;
}

function unwrap(result) {
  if (result && result.ok === true) return result.data;
  throw normalizeError(result);
}

async function call(fn) {
  try {
    return unwrap(await fn());
  } catch (err) {
    throw normalizeError(err);
  }
}

function numberText(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString() : "0";
}

/* ---------- project scope ---------- */

const SCOPE_MODES = new Set(["all", "project", "legacy", "global"]);

// Mirrors agentmemory's normalizeProject so the selector stores the same key
// the backend compares. The backend still normalizes every request; this only
// keeps the choice stable across reloads.
function normalizeProjectKey(value) {
  let s = String(value ?? "").trim();
  if (!s) return "";
  s = s.replace(/\\/g, "/");
  const unc = s.startsWith("//");
  s = s.replace(/\/{2,}/g, "/");
  if (unc) s = `/${s}`;
  if (/^[A-Za-z]:\//.test(s)) s = s[0].toLowerCase() + s.slice(1);
  if (s.length > 1 && s.endsWith("/") && !/^[A-Za-z]:\/$/.test(s)) {
    s = s.replace(/\/+$/, "");
  }
  return s.toLowerCase();
}

function scopeParam() {
  if (m.scope.mode === "all") return "*";
  if (m.scope.mode === "legacy") return "__legacy__";
  if (m.scope.mode === "global") return "__global__";
  return m.scope.key || null;
}

function scopeLabel() {
  if (m.scope.mode === "all") return "All records";
  if (m.scope.mode === "legacy") return "Unattributed";
  if (m.scope.mode === "global") return "Global";
  return m.scope.key || "Project";
}

function scopeNote() {
  if (m.scope.mode === "all") {
    return "Admin read across every project. agentmemory still enforces project boundaries; this view explicitly asks for all of them.";
  }
  if (m.scope.mode === "legacy") {
    return "Records with no trustworthy project. They are never visible to project reads; health and totals stay store-wide.";
  }
  if (m.scope.mode === "global") {
    return "Records explicitly shared with every project. Health and totals stay store-wide.";
  }
  return "Records owned by this project plus explicitly global records. Unattributed records never appear here; health and totals stay store-wide.";
}

// A record's own project is the safe scope for an id-addressed mutation. An
// empty attribution is legacy, never the caller's current project.
function scopeOwner(record) {
  if (record?.scope === "global") return "__global__";
  return normalizeProjectKey(record?.project) || "__legacy__";
}

// Owner classification for aggregate rows. Only meaningful in the all-records
// view, where records from different owners are mixed together.
function ownerChip(record) {
  if (m.scope.mode !== "all") return "";
  const owner = scopeOwner(record);
  if (owner === "__global__") return chip("shared", "chip-global");
  if (owner === "__legacy__") return chip("unattributed", "chip-legacy");
  return `<span class="chip chip-owner" title="${esc(owner)}">${esc(snippet(owner, 34))}</span>`;
}

const VIEW_LABELS = { memories: "memory", lessons: "lesson", sessions: "session", links: "node" };

// One-level trail for cross-links opened from a detail pane. Back restores the
// tab and record the user came from instead of dead-ending in the new tab.
function rememberReturn() {
  if (!m.view || !VIEW_LABELS[m.view]) return;
  const id = {
    memories: m.memories.selected,
    lessons: m.lessons.selected,
    sessions: m.sessions.selected,
    links: m.links.selected,
  }[m.view];
  if (!id) return;
  m.returnTo = { view: m.view, id, label: `${VIEW_LABELS[m.view]} ${snippet(id, 16)}` };
}

function returnChip() {
  if (!m.returnTo) return "";
  return `<button class="chip memory-chip-button" data-memory-return>${icon("chevron", 11)} Back to ${esc(m.returnTo.label)}</button>`;
}

function backButton(kind) {
  return `<button class="btn btn-ghost btn-sm memory-back" data-memory-back="${kind}">${icon("chevron", 14)} Back to list</button>`;
}

// Screen-reader announcements for work that changes the page without moving
// focus (search completion, scope changes).
function announce(message) {
  const host = $("#memory-live");
  if (!host || !message) return;
  host.textContent = "";
  requestAnimationFrame(() => { host.textContent = message; });
}

function rowHadFocus() {
  return document.activeElement?.closest?.(".memory-row") != null;
}

function focusActiveRow() {
  requestAnimationFrame(() => {
    document.querySelector("#page-memory .memory-row.active")?.focus();
  });
}

function readStoredScope() {
  try {
    const raw = localStorage.getItem(SCOPE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !SCOPE_MODES.has(parsed.mode)) return null;
    if (parsed.mode === "project") {
      const key = normalizeProjectKey(parsed.key);
      return key ? { mode: "project", key } : null;
    }
    return { mode: parsed.mode, key: null };
  } catch {
    return null;
  }
}

function persistScope() {
  try {
    localStorage.setItem(SCOPE_STORAGE_KEY, JSON.stringify({
      mode: m.scope.mode,
      key: m.scope.mode === "project" ? m.scope.key : null,
    }));
  } catch {
    // Persistence is a convenience; the scope still works for this session.
  }
}

function relTime(value) {
  if (!value) return "unknown";
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return String(value);
  const diff = Math.max(0, Date.now() - time);
  const sec = Math.floor(diff / 1000);
  if (sec < 45) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(time).toLocaleDateString();
}

function fullTime(value) {
  if (!value) return "unknown";
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? String(value) : time.toLocaleString();
}

function durationBetween(start, end) {
  const a = new Date(start).getTime();
  const b = new Date(end).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return "unknown";
  const sec = Math.round((b - a) / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

function uptimeText(seconds) {
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec < 0) return "unknown";
  const day = Math.floor(sec / 86400);
  const hr = Math.floor((sec % 86400) / 3600);
  if (day > 0) return `${day}d ${hr}h`;
  const min = Math.floor((sec % 3600) / 60);
  return hr > 0 ? `${hr}h ${min}m` : `${min}m`;
}

function firstLine(text, max = 120) {
  const line = String(text ?? "").split(/\r?\n/).find((part) => part.trim()) || "";
  return snippet(line, max);
}

function snippet(text, max = 220) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 3).trimEnd()}...` : value;
}

function titleOf(memory) {
  return String(memory?.title ?? "").trim() || firstLine(memory?.content, 120) || "(untitled memory)";
}

function chip(text, cls = "") {
  return `<span class="chip ${cls}">${esc(text)}</span>`;
}

function statusChip(status) {
  const value = String(status ?? "unknown");
  const lower = value.toLowerCase();
  let cls = "";
  if (["completed", "done", "healthy", "ok"].includes(lower)) cls = "chip-ok";
  else if (["active", "running", "pending", "info"].includes(lower)) cls = "chip-warn";
  else if (["failed", "error", "blocked"].includes(lower)) cls = "chip-err";
  return chip(value, cls);
}

function providerText(value) {
  const text = String(value ?? "").trim();
  if (!text || ["none", "noop", "null", "undefined"].includes(text.toLowerCase())) return "not configured";
  return text;
}

function confidenceText(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${Math.round(Math.max(0, Math.min(1, n)) * 100)}%` : "unknown";
}

function prettyJson(value) {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return String(value);
  }
}

function arr(value) {
  return Array.isArray(value) ? value.filter((item) => item != null && String(item).trim() !== "") : [];
}

function loadingHTML(label) {
  return `<div class="memory-loading"><span class="memory-pulse" aria-hidden="true"></span><span>${esc(label)}</span></div>`;
}

function emptyHTML(title, body, actionHTML = "") {
  return `<div class="empty-state memory-empty"><strong>${esc(title)}</strong><p>${esc(body)}</p>${actionHTML}</div>`;
}

function retryButton(attr, label = "Retry") {
  return `<button class="btn btn-ghost btn-sm" ${attr}>${icon("refresh", 14)} ${esc(label)}</button>`;
}

function errorHTML(title, message, retryAttr) {
  return `<div class="card memory-fatal">
    <div class="memory-fatal-icon">${icon("alert", 22)}</div>
    <h3>${esc(title)}</h3>
    <p>${esc(message)}</p>
    ${retryAttr ? `<div class="memory-fatal-actions">${retryButton(retryAttr, "Try again")}</div>` : ""}
    <div class="memory-fatal-note">Other Control Centre pages are unaffected. Nothing was changed.</div>
  </div>`;
}

function errorCopy(err) {
  const code = err?.code || "error";
  const message = err?.message || "The request failed.";
  if (code === "offline") {
    return {
      title: "agentmemory is not running",
      message: "No process is accepting connections on 127.0.0.1:3111. Memory is unavailable, but the rest of the Control Centre keeps working.",
      hintHTML: "Start agentmemory with <code>agentmemory</code>, then retry. This app never installs or starts it for you.",
    };
  }
  if (code === "timeout") {
    return {
      title: "agentmemory did not answer",
      message: "The local service accepted the connection but did not respond in time. It may be busy, starting, or stuck.",
      hintHTML: "Wait a moment and retry. If it stays stuck, restart agentmemory.",
    };
  }
  if (code === "no_secret") {
    return {
      title: "No local secret found",
      message,
      hintHTML: "The secret lives at <code>~/.agentmemory/secret</code>. Start agentmemory once so it can create it, then retry.",
    };
  }
  if (code === "unauthorized") {
    return {
      title: "The stored secret was rejected",
      message: "agentmemory is running, but it did not accept the secret in <code>~/.agentmemory/secret</code>.",
      hintHTML: "Make sure the file matches the service you started, then retry. The secret is never displayed here.",
    };
  }
  if (code === "disabled") {
    return {
      title: "This feature is turned off",
      message,
      hintHTML: "agentmemory reports the flag and how to enable it. Nothing is changed automatically.",
    };
  }
  if (code === "bad_response") {
    return {
      title: "Unexpected response",
      message,
      hintHTML: "Confirm that <code>127.0.0.1:3111</code> is the agentmemory REST port.",
    };
  }
  return {
    title: "Memory could not be read",
    message,
    hintHTML: "Retry. If the problem continues, check the agentmemory service.",
  };
}

/* ---------- status, counts, banner ---------- */

function renderStatus() {
  const host = $("#memory-status");
  const text = $("#memory-status-text");
  if (!host || !text) return;
  const dot = $(".dot", host);
  if (!dot) return;
  dot.className = "dot";
  if (m.snapshot) {
    const problems = Array.isArray(m.snapshot.report?.problems) ? m.snapshot.report.problems.length : 0;
    dot.classList.add(m.snapshotError || problems > 0 ? "dot-warn" : "dot-ok");
    text.textContent = m.snapshotError
      ? "Refresh failed"
      : problems > 0
        ? `Connected - ${problems} ${problems === 1 ? "note" : "notes"}`
        : "Connected";
  } else if (m.snapshotError) {
    dot.classList.add("dot-err");
    text.textContent = "Unavailable";
  } else {
    text.textContent = m.loading.overview ? "Checking..." : "Not checked";
  }
}

function updateCount(key, value) {
  const el = $(`[data-memory-count="${key}"]`);
  if (el) el.textContent = value == null ? "" : numberText(value);
}

function renderTabCounts() {
  const counts = m.snapshot?.counts;
  const scoped = m.scope.mode !== "all";
  const set = (key, value) => {
    updateCount(key, value);
    const el = $(`[data-memory-count="${key}"]`);
    if (el) el.title = scoped ? "Count in the current scope" : "Store-wide count";
  };
  if (scoped) {
    // Scoped counts come from the loaded lists; the snapshot is store-wide.
    set("memories", m.loaded.memories ? m.memories.total : null);
    set("lessons", m.loaded.lessons ? m.lessons.items.length : null);
    set("sessions", m.loaded.sessions ? m.sessions.items.length : null);
    set("graphNodes", m.loaded.links ? m.links.total : null);
  } else if (counts) {
    set("memories", counts.memories);
    set("lessons", counts.lessons);
    set("sessions", counts.sessions);
    set("graphNodes", counts.graphNodes);
  }
  // The sidebar badge is navigation, not a scope readout: it stays
  // store-wide so it cannot disagree with the Memory page's selector.
  const badge = $("#badge-memory");
  if (badge) {
    badge.textContent = counts ? numberText(counts.memories) : "-";
    badge.title = "Store-wide memory count";
  }
}

/* ---------- scope controls ---------- */

function canAddMemory() {
  return m.scope.mode === "project" || m.scope.mode === "all";
}

function renderScope() {
  const select = $("#memory-scope-select");
  const note = $("#memory-scope-note");
  const custom = $("#memory-scope-custom");
  const add = $("#btn-memory-add");
  if (!select) return;
  const current = m.scope.mode === "project" ? `project:${m.scope.key}` : m.scope.mode;
  const options = [
    `<option value="all">All records (admin)</option>`,
    `<option value="legacy">Unattributed (legacy)</option>`,
    `<option value="global">Global</option>`,
  ];
  const linked = m.scope.known.filter((entry) => m.scope.linked.has(entry.value));
  const other = m.scope.known.filter((entry) => !m.scope.linked.has(entry.value));
  const group = (label, entries) => {
    if (!entries.length) return;
    options.push(`<optgroup label="${esc(label)}">`);
    for (const entry of entries) {
      const suffix = entry.count
        ? ` (${numberText(entry.count)})`
        : m.scope.linked.has(entry.value) ? " (linked)" : "";
      const text = entry.label ? `${entry.label} — ${snippet(entry.value, 44)}` : snippet(entry.value, 60);
      options.push(`<option value="project:${esc(entry.value)}">${esc(text)}${suffix}</option>`);
    }
    options.push(`</optgroup>`);
  };
  group("Linked projects", linked);
  group("Projects", other);
  options.push(`<option value="custom">Custom project key...</option>`);
  select.innerHTML = options.join("");
  // Keep a custom project visible even before its first record exists.
  if (m.scope.mode === "project" && !m.scope.known.some((entry) => entry.value === m.scope.key)) {
    const option = document.createElement("option");
    option.value = `project:${m.scope.key}`;
    option.textContent = snippet(m.scope.key, 60);
    (select.querySelector("optgroup") || select).appendChild(option);
  }
  select.value = current;
  if (select.value !== current) select.value = m.scope.mode;
  if (note) {
    note.textContent = scopeNote();
    note.dataset.mode = m.scope.mode;
  }
  // The select is the picker; these two readouts keep the mode and the full
  // owner visible even when a long path is truncated inside the select.
  const mode = $("#memory-scope-mode");
  const owner = $("#memory-scope-owner");
  if (mode) {
    const labels = { all: "Admin read", legacy: "Legacy", global: "Shared", project: "Project" };
    mode.textContent = labels[m.scope.mode] ?? m.scope.mode;
    mode.dataset.mode = m.scope.mode;
  }
  if (owner) {
    const key = m.scope.mode === "project" ? m.scope.key : "";
    owner.hidden = !key;
    owner.textContent = key;
    owner.title = key;
  }
  if (custom) custom.hidden = true;
  if (add) {
    const allowed = canAddMemory();
    add.disabled = !allowed;
    add.title = allowed
      ? "Add a memory"
      : "Switch to a project or all-records scope to add a memory";
  }
}

async function loadScopeOptions() {
  if (m.scope.loading) return;
  m.scope.loading = true;
  const token = m.scope.token;
  try {
    // Facets describe records that exist. The project registry describes links
    // that exist even before the first record, so neither source can replace
    // the other. A failure in one still leaves the other usable.
    const [memories, sessions, links, legacy, global] = await Promise.allSettled([
      call(() => api.memoryMemories(null, 25, 0, false, "*", true)),
      call(() => api.memorySessions(null, 25, null, "*", true)),
      api.listProjectLinks(),
      call(() => api.memoryMemories(null, 1, 0, false, "__legacy__")),
      call(() => api.memoryMemories(null, 1, 0, false, "__global__")),
    ]);
    if (token !== m.scope.token) return;
    const tally = new Map();
    const labels = new Map();
    const linked = new Set();
    // Facets omit the legacy and global buckets, so read their totals directly.
    const special = {
      legacy: legacy.status === "fulfilled" ? Number(legacy.value.total) || 0 : 0,
      global: global.status === "fulfilled" ? Number(global.value.total) || 0 : 0,
    };
    const add = (facets) => {
      for (const entry of Array.isArray(facets?.projects) ? facets.projects : []) {
        const value = normalizeProjectKey(entry?.value);
        const count = Number(entry?.count) || 0;
        if (!value || value === "*" || value === "__legacy__" || value === "__global__") continue;
        tally.set(value, (tally.get(value) || 0) + count);
      }
    };
    if (memories.status === "fulfilled") add(memories.value.facets);
    if (sessions.status === "fulfilled") add(sessions.value.facets);
    if (links.status === "fulfilled" && Array.isArray(links.value)) {
      for (const entry of links.value) {
        if (!entry?.linked || !entry.key) continue;
        const value = normalizeProjectKey(entry.key);
        if (!value) continue;
        linked.add(value);
        if (entry.label) labels.set(value, entry.label);
        if (!tally.has(value)) tally.set(value, 0);
      }
    }
    m.scope.known = [...tally.entries()]
      .map(([value, count]) => ({ value, count, label: labels.get(value) ?? null }))
      .sort((a, b) => Number(linked.has(b.value)) - Number(linked.has(a.value))
        || b.count - a.count
        || a.value.localeCompare(b.value));
    m.scope.linked = linked;
    m.scope.special = special;
    const facetFailures = [memories, sessions].filter((entry) => entry.status === "rejected");
    m.scope.error = facetFailures.length === 2
      ? normalizeError(facetFailures[0].reason)
      : null;
  } catch (err) {
    if (token === m.scope.token) m.scope.error = normalizeError(err);
  } finally {
    if (token === m.scope.token) {
      m.scope.loading = false;
      renderScope();
      // The attention rows derive from owner facets that only just arrived.
      if (m.view === "overview" && m.snapshot) renderOverview();
    }
  }
}

async function setScope(mode, key = null) {
  if (!SCOPE_MODES.has(mode)) return;
  if (mode === "project") {
    const normalized = normalizeProjectKey(key);
    if (!normalized) return;
    m.scope.key = normalized;
  } else {
    m.scope.key = null;
  }
  m.scope.mode = mode;
  m.scope.token += 1;
  persistScope();
  clearSearch();
  // Drop data loaded under the previous scope so nothing from it is shown.
  m.loading = {};
  m.loaded = {};
  m.errors = {};
  m.recent = { memories: null, lessons: null, sessions: null, graph: null, errors: {}, loading: false };
  m.returnTo = null;
  m.memories = {
    ...m.memories, items: [], total: 0, offset: 0, q: "", latest: false,
    selected: null, detail: null, detailOpen: false, nextCursor: null,
  };
  m.lessons = { ...m.lessons, items: [], selected: null, q: "", page: 1, detailOpen: false };
  m.sessions = {
    ...m.sessions, items: [], selected: null, q: "", page: 1, nextCursor: null,
    observations: [], obsFor: null, obsLoading: false, obsError: null, detailOpen: false,
  };
  m.links = { ...m.links, nodes: [], edges: [], degrees: {}, total: 0, selected: null, q: "", detailOpen: false };
  m.activity = { ...m.activity, items: [], q: "", page: 1, legacyFrozen: false };
  renderScope();
  renderTabCounts();
  renderBanner();
  announce(`Memory scope: ${scopeLabel()}`);
  await loadView(m.view, { force: true });
}

function runScopeChange(mode, key = null) {
  setScope(mode, key).catch((err) => {
    toast(normalizeError(err).message || "Could not change the memory scope.", "error");
  });
}

function onScopeChange(target) {
  const value = target.value;
  if (value === "custom") {
    target.value = m.scope.mode === "project" ? `project:${m.scope.key}` : m.scope.mode;
    const form = $("#memory-scope-custom");
    if (form) {
      form.hidden = false;
      const input = $("#memory-scope-key");
      if (input) {
        input.value = "";
        input.focus();
      }
    }
    return;
  }
  if (value.startsWith("project:")) {
    runScopeChange("project", value.slice("project:".length));
    return;
  }
  runScopeChange(value);
}

function onScopeCustomSubmit(event) {
  event.preventDefault();
  const key = normalizeProjectKey($("#memory-scope-key")?.value);
  if (!key) return;
  runScopeChange("project", key);
}

function renderBanner() {
  const host = $("#memory-banner");
  if (!host) return;
  if (!m.snapshotError || !m.snapshot) {
    host.innerHTML = "";
    return;
  }
  const info = errorCopy(m.snapshotError);
  host.innerHTML = `<div class="memory-banner warn" role="status">
    ${icon("alert", 18)}
    <div class="memory-banner-body">
      <strong>${esc(info.title)}</strong>
      <p>Showing the last successful snapshot from ${esc(fullTime(new Date(m.snapshotAt).toISOString()))}. ${esc(info.message)}</p>
      <div class="memory-banner-actions">${retryButton('data-memory-retry="snapshot"')}</div>
    </div>
  </div>`;
}

function viewWarning(view) {
  const err = m.errors[view];
  if (!err || !m.loaded[view]) return "";
  return `<div class="memory-inline-warn">${icon("alert", 15)}<span>Could not refresh: ${esc(err.message || "request failed")}.</span>${retryButton(`data-memory-retry="${view}"`)}</div>`;
}

/* ---------- overview ---------- */

function meta(label, value) {
  return `<div class="memory-meta"><span>${esc(label)}</span><strong>${esc(value == null || value === "" ? "unknown" : value)}</strong></div>`;
}

function overviewErrorHTML() {
  const info = errorCopy(m.snapshotError);
  return `<div class="card memory-fatal">
    <div class="memory-fatal-icon">${icon("xCircle", 24)}</div>
    <h3>${esc(info.title)}</h3>
    <p>${esc(info.message)}</p>
    ${info.hintHTML ? `<p class="memory-fatal-hint">${info.hintHTML}</p>` : ""}
    <div class="memory-fatal-actions">${retryButton('data-memory-retry="snapshot"', "Try again")}</div>
    <div class="memory-fatal-note">Memory loads only when you open this page. Nothing was changed.</div>
  </div>`;
}

function renderOverview() {
  const root = $("#memory-view-overview");
  if (!root) return;
  if (!m.snapshot) {
    root.innerHTML = m.loading.overview
      ? loadingHTML("Reading agentmemory...")
      : m.snapshotError
        ? overviewErrorHTML()
        : loadingHTML("Opening memory...");
    return;
  }

  const s = m.snapshot;
  const report = s.report || {};
  const counts = s.counts || {};
  const problems = Array.isArray(report.problems) ? report.problems : [];
  const flags = Array.isArray(s.flags) ? s.flags : Array.isArray(report.flags) ? report.flags : [];
  const recent = m.recent;
  const recentErrors = recent.errors || {};
  const recentLoading = recent.loading === true;
  const recMemories = Array.isArray(recent.memories) ? recent.memories : [];
  const recLessons = Array.isArray(recent.lessons) ? recent.lessons : [];
  const recSessions = Array.isArray(recent.sessions) ? recent.sessions : [];

  const memoryCard = `<div class="memory-stat"><span class="memory-stat-label">Memories</span><strong>${numberText(counts.memories)}</strong><span class="memory-stat-sub">${numberText(counts.latestMemories)} current</span></div>`;
  const lessonCard = `<div class="memory-stat"><span class="memory-stat-label">Lessons</span><strong>${numberText(counts.lessons)}</strong><span class="memory-stat-sub">learned rules</span></div>`;
  const sessionCard = `<div class="memory-stat"><span class="memory-stat-label">Sessions</span><strong>${numberText(counts.sessions)}</strong><span class="memory-stat-sub">${numberText(counts.observations)} observations</span></div>`;
  const observationCard = `<div class="memory-stat"><span class="memory-stat-label">Observations</span><strong>${numberText(counts.observations)}</strong><span class="memory-stat-sub">captured evidence</span></div>`;
  const linkCard = `<div class="memory-stat"><span class="memory-stat-label">Linked files</span><strong>${numberText(counts.graphNodes)}</strong><span class="memory-stat-sub">${numberText(counts.graphEdges)} relations</span></div>`;

  // One merged "what changed" list instead of four copies of the tabs.
  const recentItems = [
    ...recMemories.map((mem) => ({
      at: mem.createdAt, kind: "memory", id: mem.id,
      title: titleOf(mem), sub: `${mem.type || "fact"} · ${numberText(arr(mem.concepts).length)} concepts`,
      attrs: `data-open-memory="${esc(mem.id)}"`,
    })),
    ...recLessons.map((lesson) => ({
      at: lesson.createdAt, kind: "lesson", id: lesson.id || lesson.lessonId,
      title: snippet(lesson.content, 90),
      sub: arr(lesson.tags).slice(0, 3).map((tag) => `#${tag}`).join(" ") || `confidence ${confidenceText(lesson.confidence)}`,
      attrs: `data-open-lesson="${esc(lesson.id || lesson.lessonId)}"`,
    })),
    ...recSessions.map((session) => ({
      at: session.startedAt, kind: "session", id: session.id,
      title: session.summary?.title || basename(session.project || session.cwd || session.id),
      sub: `${numberText(session.observationCount)} observations · ${session.status || "unknown"}`,
      attrs: `data-open-session="${esc(session.id)}"`,
    })),
  ].filter((item) => item.id)
    .sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime())
    .slice(0, 6);

  const recentError = recentErrors.memories || recentErrors.lessons || recentErrors.sessions;
  const recentHTML = recentItems.length
    ? recentItems.map((item) => `<button class="memory-mini-row" ${item.attrs}>
        <span class="memory-mini-main"><strong>${esc(item.title)}</strong><span>${esc(item.sub)}</span></span>
        <span class="memory-mini-side">${chip(item.kind)}<span>${esc(relTime(item.at))}</span></span>
      </button>`).join("")
    : `<p class="memory-quiet">${recentLoading ? "Loading recent changes..." : recentError ? esc(recentError.message) : "No recent changes."}</p>`;

  // Attention is only what is wrong or needs a decision, not a second copy of
  // the feature list.
  const attention = [];
  problems.forEach((problem) => attention.push({
    code: problem.code || "problem",
    text: problem.message || "",
    warn: true,
  }));
  const capturePending = Number(report.capture?.inbox?.pending) || 0;
  const captureDead = Number(report.capture?.inbox?.dead) || 0;
  if (capturePending) attention.push({ code: "capture pending", text: `${numberText(capturePending)} captured items are waiting to be processed.`, warn: true });
  if (captureDead) attention.push({ code: "capture dead letters", text: `${numberText(captureDead)} captured items failed processing.`, warn: true });
  const vectorBackfill = Number(s.indexes?.pendingVectorBackfill ?? report.index?.pendingVectorBackfill) || 0;
  if (vectorBackfill) attention.push({ code: "vector backfill", text: `${numberText(vectorBackfill)} records still need embeddings.`, warn: false });
  const special = m.scope.special || { legacy: 0, global: 0 };
  if (special.legacy) attention.push({ code: "unattributed", text: `${numberText(special.legacy)} records have no trustworthy project.`, warn: true, scope: "legacy" });
  if (special.global) attention.push({ code: "shared", text: `${numberText(special.global)} records are explicitly shared with every project.`, warn: false, scope: "global" });

  const attentionHTML = attention.length
    ? attention.map((item) => `<div class="memory-attention-row">
        ${chip(item.code, item.warn ? "chip-warn" : "")}
        <p>${esc(item.text)}</p>
        ${item.scope ? `<button class="btn btn-ghost btn-sm" data-memory-scope-jump="${esc(item.scope)}">View</button>` : ""}
      </div>`).join("")
    : `<div class="memory-ok-note">${icon("checkCircle", 16)} No problems reported by agentmemory.</div>`;

  const flagHTML = flags.length
    ? flags.map((flag) => `<details class="memory-flag">
        <summary><span class="chip ${flag.enabled ? "chip-ok" : "chip-warn"}">${flag.enabled ? "On" : "Off"}</span><span class="memory-flag-name">${esc(flag.label || flag.key || "feature")}</span>${flag.needsLlm ? chip("needs LLM") : ""}</summary>
        <p>${esc(flag.description || "")}</p>
        ${flag.enableHow ? `<p class="memory-flag-how"><strong>To enable:</strong> ${esc(flag.enableHow)}</p>` : ""}
      </details>`).join("")
    : `<p class="memory-quiet">No feature flags reported.</p>`;

  const emptyEverything = !Number(counts.memories) && !Number(counts.lessons) && !Number(counts.sessions);
  const provider = providerText(report.provider?.llm ?? s.provider);
  const embeddings = providerText(s.embeddingProvider ?? report.provider?.embeddings);

  root.innerHTML = `
    <div class="card memory-hero">
      <div class="memory-hero-main">
        <div class="memory-hero-badges">
          ${chip(report.status || s.status || "unknown", report.status === "info" || report.status === "healthy" ? "chip-ok" : "chip-warn")}
          ${chip(`agentmemory ${s.version || "unknown"}`)}
          ${s.viewerSkipped ? chip("viewer skipped", "chip-warn") : ""}
        </div>
        <h3>${esc(report.headline || "agentmemory is connected.")}</h3>
        <p>${m.scope.mode === "all" ? "" : "Store-wide: "}${numberText(counts.memories)} memories across ${numberText(counts.sessions)} sessions. Last checked ${esc(relTime(s.generatedAt || report.checkedAt))}.</p>
      </div>
      <div class="memory-hero-side">
        ${meta("LLM", provider)}
        ${meta("Embeddings", embeddings)}
        ${meta("Uptime", uptimeText(report.service?.uptimeSeconds))}
      </div>
    </div>

    ${emptyEverything ? `<div class="card memory-empty-callout">${emptyHTML("Nothing remembered yet", "Add a memory, or run an OpenCode session with agentmemory capturing. This workspace only reads what the local service already has.", canAddMemory() ? `<button class="btn btn-primary btn-sm" data-memory-add>${icon("plus", 14)} Add memory</button>` : "")}</div>` : ""}

    <div class="card memory-attention-card">
      <div class="card-head"><div class="card-title">${icon("alert", 16)} Needs attention</div>${attention.length ? chip(`${attention.length} ${attention.length === 1 ? "item" : "items"}`, "chip-warn") : chip("clear", "chip-ok")}</div>
      <div class="memory-attention-list">${attentionHTML}</div>
    </div>

    <div class="memory-counts">${memoryCard}${lessonCard}${sessionCard}${observationCard}${linkCard}</div>
    ${m.scope.mode === "all" ? "" : `<p class="memory-counts-note">${icon("info", 13)}<span>These totals are store-wide. Tabs and lists show the current scope: ${esc(scopeLabel())}.</span></p>`}

    <div class="memory-overview-grid">
      <div class="card">
        <div class="card-head"><div class="card-title">${icon("clock", 16)} Recently changed</div><button class="btn btn-ghost btn-sm" data-open-view="activity">Open activity</button></div>
        <div class="memory-mini-list">${recentHTML}</div>
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">${icon("shield", 16)} Features</div>${chip(`${flags.filter((flag) => !flag.enabled).length} off`)}</div>
        <div class="memory-flag-list">${flagHTML}</div>
        <p class="memory-quiet">These are agentmemory settings, not Control Centre settings. Nothing is changed here.</p>
      </div>
    </div>

    <details class="card memory-system">
      <summary>System details</summary>
      <div class="memory-meta-grid">
        ${meta("Version", s.version || "unknown")}
        ${meta("Service status", s.status || report.status || "unknown")}
        ${meta("Checked", fullTime(s.generatedAt || report.checkedAt))}
        ${meta("Uptime", uptimeText(report.service?.uptimeSeconds))}
        ${meta("State store", report.service?.stateBackend || "unknown")}
        ${meta("REST port", s.restPort ?? report.service?.ports?.rest ?? 3111)}
        ${meta("BM25 documents", s.indexes?.bm25Documents ?? report.index?.bm25Documents ?? 0)}
        ${meta("Pending vector backfill", s.indexes?.pendingVectorBackfill ?? report.index?.pendingVectorBackfill ?? 0)}
        ${meta("Capture pending", report.capture?.inbox?.pending ?? 0)}
        ${meta("Capture dead letters", report.capture?.inbox?.dead ?? 0)}
        ${meta("Graph updated", fullTime(report.graph?.updatedAt))}
        ${meta("Graph source", report.graph?.fromSnapshot ? "snapshot" : "live")}
      </div>
      <p class="memory-system-note">All reads and writes use 127.0.0.1:3111. The secret is read by the Rust backend and never returned to this window.</p>
    </details>
  `;
}

/* ---------- shared list pieces ---------- */

function pageSizeSelect(id, value) {
  const options = PAGE_SIZES.map((size) => `<option value="${size}"${size === value ? " selected" : ""}>${size}</option>`).join("");
  return `<label class="memory-inline-label">Rows <select class="select select-sm memory-page-size" id="${id}" aria-label="Rows per page">${options}</select></label>`;
}

function paginationHTML(kind, page, pages, total, offset, count, unit = "") {
  const suffix = unit ? ` ${unit}` : "";
  const range = count > 0 ? `${numberText(offset + 1)}-${numberText(offset + count)} of ${numberText(total)}${suffix}` : `0 of ${numberText(total)}${suffix}`;
  return `<div class="pagination memory-pagination">
    <span class="memory-range">showing ${range}</span>
    <button class="btn btn-ghost btn-sm" data-page-kind="${kind}" data-page-dir="prev"${page <= 1 ? " disabled" : ""}>Previous</button>
    <span class="memory-page-label">${page} / ${pages}</span>
    <button class="btn btn-ghost btn-sm" data-page-kind="${kind}" data-page-dir="next"${page >= pages ? " disabled" : ""}>Next</button>
  </div>`;
}

function detailEmptyHTML(title, body) {
  return `<div class="memory-detail-empty">${icon("eye", 20)}<strong>${esc(title)}</strong><p>${esc(body)}</p></div>`;
}

function tagsHTML(values, label) {
  const items = arr(values);
  if (!items.length) return "";
  return `<div class="memory-detail-section"><span class="memory-detail-label">${esc(label)}</span><div class="memory-tags">${items.map((value) => chip(value)).join("")}</div></div>`;
}

/* ---------- memories ---------- */

function memoryRowHTML(mem) {
  const selected = m.memories.selected === mem.id;
  const superseded = mem.isLatest === false;
  return `<button class="memory-row${selected ? " active" : ""}" data-memory-id="${esc(mem.id)}" data-row-key="${esc(mem.id)}" aria-current="${selected ? "true" : "false"}" tabindex="${selected ? 0 : -1}">
    <span class="memory-row-top"><strong>${esc(titleOf(mem))}</strong><span class="memory-row-age">${esc(relTime(mem.createdAt))}</span></span>
    <span class="memory-row-snippet">${esc(snippet(mem.content, 170))}</span>
    <span class="memory-row-meta">${ownerChip(mem)}${chip(mem.type || "fact")}${superseded ? chip("superseded", "chip-warn") : ""}${arr(mem.concepts).length ? chip(`${arr(mem.concepts).length} concepts`) : ""}${arr(mem.files).length ? chip(`${arr(mem.files).length} files`) : ""}</span>
  </button>`;
}

function memoryDetailHTML(mem) {
  if (!mem) {
    return detailEmptyHTML("Select a memory", "Read the full text, trace its sessions and files, or forget it. Nothing is selected yet.");
  }
  const concepts = arr(mem.concepts);
  const files = arr(mem.files);
  const sessions = arr(mem.sessionIds);
  const supersedes = arr(mem.supersedes);
  const related = arr(mem.relatedIds);
  const observations = arr(mem.sourceObservationIds);
  const origin = mem.origin || {};
  return `<div class="memory-detail-head">
    <div class="memory-detail-badges">
      ${returnChip()}
      ${chip(mem.type || "fact")}
      ${mem.isLatest === false ? chip("superseded", "chip-warn") : chip("latest", "chip-ok")}
      ${mem.project ? chip(`project: ${snippet(mem.project, 46)}`) : ""}
    </div>
    <h3>${esc(titleOf(mem))}</h3>
    <div class="memory-detail-sub">created ${esc(relTime(mem.createdAt))} - ${esc(fullTime(mem.createdAt))} - strength ${esc(mem.strength ?? "?")} - v${esc(mem.version ?? 1)}</div>
    <div class="memory-detail-actions">
      <button class="btn btn-ghost btn-sm" data-memory-copy="${esc(mem.id)}">${icon("copy", 14)} Copy</button>
      ${sessions[0] ? `<button class="btn btn-ghost btn-sm" data-open-session="${esc(sessions[0])}">${icon("clock", 14)} Open session</button>` : ""}
      <button class="btn btn-danger btn-sm" data-memory-forget="${esc(mem.id)}">${icon("trash", 14)} Forget</button>
    </div>
  </div>
  <div class="memory-content">${esc(mem.content || "")}</div>
  ${tagsHTML(concepts, "Concepts")}
  ${files.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Files</span><div class="memory-file-list">${files.map((file) => `<button class="memory-file" data-memory-file-copy="${esc(file)}" title="Copy this path">${icon("copy", 13)} ${esc(file)}</button>`).join("")}</div></div>` : ""}
  ${sessions.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Sessions</span><div class="memory-tags">${sessions.map((id) => `<button class="chip memory-chip-button" data-open-session="${esc(id)}">${esc(id)}</button>`).join("")}</div></div>` : ""}
  ${supersedes.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Supersedes</span><div class="memory-tags">${supersedes.map((id) => `<button class="chip memory-chip-button" data-open-memory="${esc(id)}">${esc(id)}</button>`).join("")}</div></div>` : ""}
  ${related.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Related</span><div class="memory-tags">${related.map((id) => `<button class="chip memory-chip-button" data-open-memory="${esc(id)}">${esc(id)}</button>`).join("")}</div></div>` : ""}
  ${observations.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Source observations</span><div class="memory-tags">${observations.map((id) => {
    const loaded = m.sessions.observations.find((obs) => obs.id === id);
    return loaded
      ? `<button class="chip memory-chip-button" data-memory-observation="${esc(id)}">${esc(id)}</button>`
      : `<span class="chip" title="Not loaded here. Open the session to read this observation.">${esc(id)}</span>`;
  }).join("")}</div></div>` : ""}
  <div class="memory-meta-grid">
    ${meta("ID", mem.id)}
    ${meta("Origin", origin.channel || "unknown")}
    ${meta("Captured", fullTime(origin.capturedAt || mem.createdAt))}
    ${meta("Updated", fullTime(mem.updatedAt || mem.createdAt))}
  </div>`;
}

function renderMemories() {
  const root = $("#memory-view-memories");
  if (!root) return;
  if (!m.loaded.memories) {
    if (m.loading.memories) {
      root.innerHTML = loadingHTML("Reading memories...");
      return;
    }
    if (m.errors.memories) {
      const info = errorCopy(m.errors.memories);
      root.innerHTML = errorHTML(info.title, m.errors.memories.message || info.message, 'data-memory-retry="memories"');
      return;
    }
    root.innerHTML = loadingHTML("Opening memories...");
    return;
  }

  const vm = m.memories;
  const total = Math.max(0, Number(vm.total) || 0);
  const pages = Math.max(1, Math.ceil(total / vm.limit));
  const page = Math.floor(vm.offset / vm.limit) + 1;
  const items = vm.items;
  let detail = vm.detail;
  if (!detail && vm.selected) detail = items.find((item) => item.id === vm.selected) || null;
  if (detail && !items.some((item) => item.id === detail.id)) {
    detail = { ...detail };
  }

  const toolbar = `<div class="memory-toolbar">
    <div class="memory-toolbar-left">
      ${chip(`${numberText(total)} ${total === 1 ? "memory" : "memories"}`)}
      <div class="segmented memory-segmented" role="radiogroup" aria-label="Memory versions">
        <button class="segment" role="radio" aria-checked="${!vm.latest}" data-memory-latest="false">All versions</button>
        <button class="segment" role="radio" aria-checked="${vm.latest}" data-memory-latest="true">Latest only</button>
      </div>
      ${vm.q ? `<button class="chip memory-chip-button" data-memory-clear-query title="Clear the memory search">Search: ${esc(snippet(vm.q, 34))} ${icon("x", 11)}</button>` : ""}
    </div>
    <div class="memory-toolbar-right">${pageSizeSelect("memory-page-size", vm.limit)}</div>
  </div>`;

  if (!items.length) {
    const scoped = m.scope.mode !== "all";
    const title = vm.q ? "No memories match" : scoped ? "No memories in this scope" : "No memories yet";
    const body = vm.q
      ? "Try a shorter term, a file name, or clear the search. The local store is unchanged."
      : scoped
        ? `Nothing is attributed to ${scopeLabel()}. Switch to All records to search the whole store.`
        : "Add a memory, or let agentmemory capture an OpenCode session. This workspace never invents content.";
    root.innerHTML = `${toolbar}${viewWarning("memories")}<div class="card">${emptyHTML(title, body, canAddMemory() ? `<button class="btn btn-ghost btn-sm" data-memory-add>${icon("plus", 14)} Add memory</button>` : "")}</div>${paginationHTML("memories", page, pages, total, vm.offset, items.length)}`;
    return;
  }

  const pinned = vm.detail && !items.some((item) => item.id === vm.detail.id);
  const detailOpen = m.memories.detailOpen && Boolean(detail);
  root.innerHTML = `${toolbar}${viewWarning("memories")}
    <div class="memory-split${detailOpen ? " detail-open" : ""}">
      <div class="memory-list card" id="memory-list" aria-label="Memories">${items.map(memoryRowHTML).join("")}</div>
      <div class="memory-detail card" id="memory-detail">
        ${backButton("memories")}
        ${pinned ? `<div class="memory-pinned-note">${icon("search", 13)} Opened from search. It is not on this page of the list.</div>` : ""}
        ${memoryDetailHTML(detail)}
      </div>
    </div>
    ${paginationHTML("memories", page, pages, total, vm.offset, items.length)}`;
}

/* ---------- lessons ---------- */

function normalizeLesson(lesson) {
  return { ...lesson, id: lesson.id || lesson.lessonId };
}

function sortedLessons() {
  const items = m.lessons.items.map(normalizeLesson);
  const q = m.lessons.q.trim().toLowerCase();
  const filtered = q
    ? items.filter((lesson) => [lesson.content, lesson.context, lesson.project, arr(lesson.tags).join(" ")].join(" ").toLowerCase().includes(q))
    : items;
  return filtered.sort((a, b) => {
    if (m.lessons.sort === "confidence") {
      const diff = Number(b.confidence) - Number(a.confidence);
      if (Number.isFinite(diff) && diff !== 0) return diff;
    }
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });
}

// Near-duplicate detection for lessons. Owner is part of the signature so two
// projects never share a stack. IDs, UUIDs, numbers and bracketed owner
// prefixes are removed before comparing: recovery points differ only there.
function lessonSignature(lesson) {
  const owner = scopeOwner(lesson);
  const text = String(lesson.content ?? "")
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b(?:ses|mem|lsn|gn|obs|act|aut)_[a-z0-9]+\b/g, " ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{8,}\b/g, " ")
    .replace(/\d+/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${owner}|${text}`;
}

function lessonGroups(list) {
  const groups = new Map();
  for (const lesson of list) {
    const signature = lessonSignature(lesson);
    if (!groups.has(signature)) groups.set(signature, []);
    groups.get(signature).push(lesson);
  }
  return [...groups.entries()].map(([signature, items]) => ({ signature, items }));
}

function currentLessonGroups() {
  const all = sortedLessons();
  return m.lessons.group
    ? lessonGroups(all)
    : all.map((lesson) => ({ signature: lessonSignature(lesson), items: [lesson] }));
}

function lessonRowHTML(lesson, nested = false) {
  const selected = m.lessons.selected === lesson.id;
  return `<button class="memory-row${nested ? " memory-row-nested" : ""}${selected ? " active" : ""}" data-memory-lesson="${esc(lesson.id)}" data-row-key="${esc(lesson.id)}" aria-current="${selected ? "true" : "false"}" tabindex="${selected ? 0 : -1}">
    <span class="memory-row-top"><strong>${esc(snippet(lesson.content, 110))}</strong><span class="memory-row-age">${esc(relTime(lesson.createdAt))}</span></span>
    <span class="memory-row-snippet">${esc(snippet(lesson.context || lesson.project || "No context stored", 140))}</span>
    <span class="memory-row-meta">${ownerChip(lesson)}${chip(confidenceText(lesson.confidence))}${arr(lesson.tags).slice(0, 3).map((tag) => chip(`#${tag}`)).join("")}${lesson.reinforcements ? chip(`${lesson.reinforcements} reinforcements`) : ""}</span>
  </button>`;
}

// A stack is one row for a set of near-identical lessons. It never hides
// anything: expanding renders every member with the normal row actions.
function lessonStackHTML({ signature, items }) {
  const first = items[0];
  const expanded = m.lessons.expanded.has(signature)
    || items.some((lesson) => lesson.id === m.lessons.selected);
  const confidences = items.map((lesson) => Number(lesson.confidence)).filter((n) => Number.isFinite(n));
  const min = confidences.length ? Math.min(...confidences) : NaN;
  const max = confidences.length ? Math.max(...confidences) : NaN;
  const confidence = Number.isFinite(min)
    ? `confidence ${confidenceText(min)}${max !== min ? `-${confidenceText(max)}` : ""}`
    : "confidence unknown";
  const tags = [...new Set(items.flatMap((lesson) => arr(lesson.tags)))].slice(0, 3);
  return `<button class="memory-row memory-stack" data-memory-lesson-stack="${esc(signature)}" aria-expanded="${expanded}">
      <span class="memory-row-top"><strong>${esc(snippet(first.content, 110))}</strong><span class="memory-row-age">${esc(relTime(first.createdAt))}</span></span>
      <span class="memory-row-snippet">${items.length} similar lessons${expanded ? " - expanded" : " - expand to see each"}</span>
      <span class="memory-row-meta">${ownerChip(first)}${chip(`${items.length} in stack`, "chip-warn")}${chip(confidence)}${tags.map((tag) => chip(`#${tag}`)).join("")}</span>
    </button>
    ${expanded ? items.map((lesson) => lessonRowHTML(lesson, true)).join("") : ""}`;
}

function lessonDetailHTML(lesson) {
  if (!lesson) {
    return detailEmptyHTML("Select a lesson", "Read the rule, its context, and how confident agentmemory is. Lessons are separate from memories and have their own lifecycle.");
  }
  const confidence = Math.max(0, Math.min(1, Number(lesson.confidence) || 0));
  return `<div class="memory-detail-head">
    <div class="memory-detail-badges">${returnChip()}${chip("lesson")}${chip(confidenceText(lesson.confidence), confidence >= 0.7 ? "chip-ok" : "")}${lesson.project ? chip(`project: ${snippet(lesson.project, 42)}`) : ""}</div>
    <h3>${esc(snippet(lesson.content, 130))}</h3>
    <div class="memory-detail-sub">created ${esc(relTime(lesson.createdAt))} - ${esc(fullTime(lesson.createdAt))}</div>
    <div class="memory-detail-actions">
      <button class="btn btn-ghost btn-sm" data-copy-lesson="${esc(lesson.id)}">${icon("copy", 14)} Copy</button>
      <button class="btn btn-danger btn-sm" data-memory-lesson-forget="${esc(lesson.id)}">${icon("trash", 14)} Forget lesson</button>
    </div>
  </div>
  <div class="memory-content">${esc(lesson.content || "")}</div>
  <div class="memory-confidence"><span>Confidence ${esc(confidenceText(lesson.confidence))}</span><div class="memory-meter" role="img" aria-label="Confidence ${esc(confidenceText(lesson.confidence))}"><span style="width:${Math.round(confidence * 100)}%"></span></div></div>
  ${lesson.context ? `<div class="memory-detail-section"><span class="memory-detail-label">Context</span><div class="memory-content memory-content-soft">${esc(lesson.context)}</div></div>` : ""}
  ${tagsHTML(lesson.tags, "Tags")}
  <div class="memory-meta-grid">
    ${meta("ID", lesson.id)}
    ${meta("Source", lesson.source || "unknown")}
    ${meta("Project", lesson.project || "none")}
    ${meta("Reinforcements", lesson.reinforcements ?? 0)}
    ${meta("Decay rate", lesson.decayRate ?? "unknown")}
    ${meta("Updated", fullTime(lesson.updatedAt || lesson.createdAt))}
  </div>`;
}

function renderLessons() {
  const root = $("#memory-view-lessons");
  if (!root) return;
  if (!m.loaded.lessons) {
    if (m.loading.lessons) {
      root.innerHTML = loadingHTML("Reading lessons...");
      return;
    }
    if (m.errors.lessons) {
      const info = errorCopy(m.errors.lessons);
      root.innerHTML = errorHTML(info.title, m.errors.lessons.message || info.message, 'data-memory-retry="lessons"');
      return;
    }
    root.innerHTML = loadingHTML("Opening lessons...");
    return;
  }

  const all = sortedLessons();
  const groups = currentLessonGroups();
  const total = all.length;
  const pages = Math.max(1, Math.ceil(groups.length / m.lessons.limit));
  const page = Math.min(Math.max(1, m.lessons.page), pages);
  m.lessons.page = page;
  const offset = (page - 1) * m.lessons.limit;
  const pageGroups = groups.slice(offset, offset + m.lessons.limit);
  let selected = m.lessons.selected;
  if (selected && !all.some((lesson) => lesson.id === selected)) selected = null;
  if (!selected && all[0]) selected = all[0].id;
  m.lessons.selected = selected;
  const detail = all.find((lesson) => lesson.id === selected) || null;

  const toolbar = `<div class="memory-toolbar">
    <div class="memory-toolbar-left">
      ${chip(`${numberText(total)} ${total === 1 ? "lesson" : "lessons"}`)}
      ${m.lessons.group ? chip(`${numberText(groups.length)} ${groups.length === 1 ? "stack" : "stacks"}`) : ""}
      <input class="memory-filter" id="memory-lessons-filter" type="search" value="${esc(m.lessons.q)}" placeholder="Filter lessons..." aria-label="Filter lessons" autocomplete="off" spellcheck="false" />
      <select class="select select-sm" id="memory-lessons-sort" aria-label="Sort lessons">
        <option value="newest"${m.lessons.sort === "newest" ? " selected" : ""}>Newest</option>
        <option value="confidence"${m.lessons.sort === "confidence" ? " selected" : ""}>Most confident</option>
      </select>
      <div class="segmented memory-segmented" role="radiogroup" aria-label="Lesson grouping">
        <button class="segment" role="radio" aria-checked="${m.lessons.group}" data-memory-lesson-group="true">Grouped</button>
        <button class="segment" role="radio" aria-checked="${!m.lessons.group}" data-memory-lesson-group="false">Every lesson</button>
      </div>
    </div>
    <div class="memory-toolbar-right">${pageSizeSelect("memory-lessons-page-size", m.lessons.limit)}</div>
  </div>`;

  if (!total) {
    const scoped = m.scope.mode !== "all";
    const title = m.lessons.q ? "No lessons match" : scoped ? "No lessons in this scope" : "No lessons yet";
    const body = m.lessons.q
      ? "Clear the filter to see every lesson."
      : scoped
        ? `Nothing is attributed to ${scopeLabel()}. Switch to All records to search the whole store.`
        : "Lessons are distilled from finished sessions. They appear when agentmemory consolidation is enabled and has an LLM provider.";
    root.innerHTML = `${toolbar}${viewWarning("lessons")}<div class="card">${emptyHTML(title, body)}</div>`;
    return;
  }

  root.innerHTML = `${toolbar}${viewWarning("lessons")}
    <div class="memory-split${m.lessons.detailOpen && detail ? " detail-open" : ""}">
      <div class="memory-list card" id="memory-lessons-list" aria-label="Lessons">${pageGroups.map((group) => group.items.length > 1 ? lessonStackHTML(group) : lessonRowHTML(group.items[0])).join("")}</div>
      <div class="memory-detail card">${backButton("lessons")}${lessonDetailHTML(detail)}</div>
    </div>
    ${paginationHTML("lessons", page, pages, groups.length, offset, pageGroups.length, m.lessons.group ? "stacks" : "lessons")}`;
}

/* ---------- sessions ---------- */

function filteredSessions() {
  const q = m.sessions.q.trim().toLowerCase();
  const items = q
    ? m.sessions.items.filter((session) => [
      session.id, session.project, session.cwd, session.status,
      session.summary?.title, session.summary?.narrative,
    ].join(" ").toLowerCase().includes(q))
    : m.sessions.items.slice();
  return items.sort((a, b) => new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime());
}

function sessionRowHTML(session) {
  const selected = m.sessions.selected === session.id;
  const label = session.summary?.title || basename(session.project || session.cwd || session.id);
  return `<button class="memory-row${selected ? " active" : ""}" data-memory-session="${esc(session.id)}" data-row-key="${esc(session.id)}" aria-current="${selected ? "true" : "false"}" tabindex="${selected ? 0 : -1}">
    <span class="memory-row-top"><strong>${esc(label)}</strong><span class="memory-row-age">${esc(relTime(session.startedAt))}</span></span>
    <span class="memory-row-snippet">${esc(session.summary?.narrative ? snippet(session.summary.narrative, 150) : session.cwd || session.id)}</span>
    <span class="memory-row-meta">${ownerChip(session)}${statusChip(session.status)}${chip(`${numberText(session.observationCount)} obs`)}${session.project ? chip(snippet(session.project, 38)) : ""}</span>
  </button>`;
}

function observationHTML(obs) {
  const facts = arr(obs.facts);
  const concepts = arr(obs.concepts);
  const files = arr(obs.files);
  return `<article class="memory-observation">
    <div class="memory-observation-head">
      <div>
        <div class="memory-observation-badges">${chip(obs.type || "observation")}${obs.importance != null ? chip(`importance ${obs.importance}`) : ""}${obs.confidence != null ? chip(`confidence ${confidenceText(obs.confidence)}`) : ""}</div>
        <strong>${esc(obs.title || "Observation")}</strong>
        ${obs.subtitle ? `<p>${esc(obs.subtitle)}</p>` : ""}
      </div>
      <time datetime="${esc(obs.timestamp || "")}">${esc(relTime(obs.timestamp))}</time>
    </div>
    ${obs.narrative ? `<div class="memory-content memory-content-soft">${esc(obs.narrative)}</div>` : ""}
    ${facts.length ? `<div class="memory-facts"><span class="memory-detail-label">Facts</span><ul>${facts.map((fact) => `<li>${esc(fact)}</li>`).join("")}</ul></div>` : ""}
    ${concepts.length || files.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Context</span><div class="memory-tags">${concepts.map((value) => chip(value)).join("")}${files.map((file) => `<button class="memory-file memory-file-sm" data-memory-file-copy="${esc(file)}" title="Copy this path">${icon("copy", 12)} ${esc(file)}</button>`).join("")}</div></div>` : ""}
  </article>`;
}

function observationsHTML(session) {
  if (m.sessions.obsFor !== session.id) {
    return m.sessions.obsLoading ? loadingHTML("Reading observations...") : emptyHTML("No observations loaded", "Select this session again to read its observations.");
  }
  if (m.sessions.obsLoading) return loadingHTML("Reading observations...");
  if (m.sessions.obsError) {
    return `<div class="memory-inline-warn">${icon("alert", 15)}<span>${esc(m.sessions.obsError.message || "Observations could not be read.")}</span>${retryButton('data-memory-obs-retry="1"', "Retry")}</div>`;
  }
  if (!m.sessions.observations.length) {
    return emptyHTML("No observations", "This session has no compressed observations stored. The session record itself is still real.");
  }
  return `<div class="memory-observations">${m.sessions.observations.map(observationHTML).join("")}</div>`;
}

function sessionDetailHTML(session) {
  if (!session) {
    return detailEmptyHTML("Select a session", "Sessions show where memories came from: the observations captured during an OpenCode run.");
  }
  const summary = session.summary && typeof session.summary === "object" ? session.summary : null;
  const llm = providerText(m.snapshot?.report?.provider?.llm ?? m.snapshot?.provider);
  const decisions = arr(summary?.keyDecisions);
  const summaryFiles = arr(summary?.filesModified);
  const summaryConcepts = arr(summary?.concepts);
  return `<div class="memory-detail-head">
    <div class="memory-detail-badges">${returnChip()}${statusChip(session.status)}${chip(`${numberText(session.observationCount)} observations`)}</div>
    <h3>${esc(summary?.title || basename(session.project || session.cwd || session.id))}</h3>
    <div class="memory-detail-sub">started ${esc(relTime(session.startedAt))} - ${esc(fullTime(session.startedAt))} - lasted ${esc(durationBetween(session.startedAt, session.endedAt))}</div>
    <div class="memory-detail-actions">
      <button class="btn btn-ghost btn-sm" data-copy-session="${esc(session.id)}">${icon("copy", 14)} Copy session ID</button>
    </div>
  </div>
  ${summary ? `<div class="memory-summary">
    <span class="memory-detail-label">Session summary</span>
    ${summary.narrative ? `<div class="memory-content">${esc(summary.narrative)}</div>` : ""}
    ${decisions.length ? `<div class="memory-facts"><span class="memory-detail-label">Key decisions</span><ul>${decisions.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></div>` : ""}
    ${summaryFiles.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Files modified</span><div class="memory-tags">${summaryFiles.map((file) => chip(file)).join("")}</div></div>` : ""}
    ${summaryConcepts.length ? tagsHTML(summaryConcepts, "Concepts") : ""}
  </div>` : `<div class="memory-summary memory-summary-missing"><span class="memory-detail-label">Session summary</span><p>${esc(llm === "not configured" ? "No summary was stored. Summaries require an LLM provider, and this store has none configured." : "No summary was stored for this session.")}</p></div>`}
  <div class="memory-detail-section">
    <span class="memory-detail-label">Observations</span>
    ${observationsHTML(session)}
  </div>
  <div class="memory-meta-grid">
    ${meta("Session ID", session.id)}
    ${meta("Project", session.project || "none")}
    ${meta("Working directory", session.cwd || "none")}
    ${meta("Ended", fullTime(session.endedAt))}
    ${meta("Updated", fullTime(session.updatedAt))}
  </div>`;
}

function renderSessions() {
  const root = $("#memory-view-sessions");
  if (!root) return;
  if (!m.loaded.sessions) {
    if (m.loading.sessions) {
      root.innerHTML = loadingHTML("Reading sessions...");
      return;
    }
    if (m.errors.sessions) {
      const info = errorCopy(m.errors.sessions);
      root.innerHTML = errorHTML(info.title, m.errors.sessions.message || info.message, 'data-memory-retry="sessions"');
      return;
    }
    root.innerHTML = loadingHTML("Opening sessions...");
    return;
  }

  const all = filteredSessions();
  const total = all.length;
  const pages = Math.max(1, Math.ceil(total / m.sessions.limit));
  const page = Math.min(Math.max(1, m.sessions.page), pages);
  m.sessions.page = page;
  const offset = (page - 1) * m.sessions.limit;
  const items = all.slice(offset, offset + m.sessions.limit);
  let selected = m.sessions.selected;
  if (selected && !all.some((session) => session.id === selected)) selected = null;
  if (!selected && all[0]) selected = all[0].id;
  m.sessions.selected = selected;
  const detail = all.find((session) => session.id === selected) || null;

  const toolbar = `<div class="memory-toolbar">
    <div class="memory-toolbar-left">
      ${chip(`${numberText(total)} ${total === 1 ? "session" : "sessions"}`)}
      <input class="memory-filter" id="memory-sessions-filter" type="search" value="${esc(m.sessions.q)}" placeholder="Filter sessions..." aria-label="Filter sessions" autocomplete="off" spellcheck="false" />
    </div>
    <div class="memory-toolbar-right">${pageSizeSelect("memory-sessions-page-size", m.sessions.limit)}</div>
  </div>`;

  if (!total) {
    const scoped = m.scope.mode !== "all";
    const title = m.sessions.q ? "No sessions match" : scoped ? "No sessions in this scope" : "No sessions yet";
    const body = m.sessions.q
      ? "Clear the filter to see every captured session."
      : scoped
        ? `Nothing is attributed to ${scopeLabel()}. Switch to All records to search the whole store.`
        : "Start agentmemory and run an OpenCode session. Captured sessions and their observations will appear here.";
    root.innerHTML = `${toolbar}${viewWarning("sessions")}<div class="card">${emptyHTML(title, body)}</div>`;
    return;
  }

  root.innerHTML = `${toolbar}${viewWarning("sessions")}
    <div class="memory-split${m.sessions.detailOpen && detail ? " detail-open" : ""}">
      <div class="memory-list card" id="memory-sessions-list" aria-label="Sessions">${items.map(sessionRowHTML).join("")}</div>
      <div class="memory-detail card">${backButton("sessions")}${sessionDetailHTML(detail)}</div>
    </div>
    ${paginationHTML("sessions", page, pages, total, offset, items.length)}`;
}

/* ---------- links ---------- */

function filteredNodes() {
  const q = m.links.q.trim().toLowerCase();
  const nodes = q
    ? m.links.nodes.filter((node) => [node.name, node.id, node.type].join(" ").toLowerCase().includes(q))
    : m.links.nodes.slice();
  return nodes.sort((a, b) => {
    const diff = Number(m.links.degrees?.[b.id] ?? 0) - Number(m.links.degrees?.[a.id] ?? 0);
    if (diff) return diff;
    return String(a.name || a.id).localeCompare(String(b.name || b.id));
  });
}

function nodeRowHTML(node) {
  const selected = m.links.selected === node.id;
  const degree = Number(m.links.degrees?.[node.id] ?? 0);
  return `<button class="memory-row${selected ? " active" : ""}" data-memory-node="${esc(node.id)}" data-row-key="${esc(node.id)}" aria-current="${selected ? "true" : "false"}" tabindex="${selected ? 0 : -1}">
    <span class="memory-row-top"><strong>${esc(node.name || node.id)}</strong><span class="memory-row-age">${esc(relTime(node.createdAt))}</span></span>
    <span class="memory-row-snippet">${esc(node.id)}</span>
    <span class="memory-row-meta">${chip(node.type || "node")}${chip(`${degree} ${degree === 1 ? "link" : "links"}`)}${arr(node.sourceObservationIds).length ? chip(`${arr(node.sourceObservationIds).length} sources`) : ""}</span>
  </button>`;
}

function nodeDetailHTML(node) {
  if (!node) {
    return detailEmptyHTML("Select a linked file", "The Links view is a text-first representation of agentmemory's graph. No canvas is needed to read it.");
  }
  const degree = Number(m.links.degrees?.[node.id] ?? 0);
  return `<div class="memory-detail-head">
    <div class="memory-detail-badges">${returnChip()}${chip(node.type || "node")}${chip(`${degree} ${degree === 1 ? "link" : "links"}`)}${node.stale ? chip("stale", "chip-warn") : ""}</div>
    <h3>${esc(node.name || node.id)}</h3>
    <div class="memory-detail-sub">created ${esc(relTime(node.createdAt))} - ${esc(fullTime(node.createdAt))}</div>
    <div class="memory-detail-actions">
      <button class="btn btn-ghost btn-sm" data-copy-node="${esc(node.id)}">${icon("copy", 14)} Copy node ID</button>
    </div>
  </div>
  ${node.aliases?.length ? tagsHTML(node.aliases, "Aliases") : ""}
  ${arr(node.sourceObservationIds).length ? `<div class="memory-detail-section"><span class="memory-detail-label">Source observations</span><div class="memory-tags">${arr(node.sourceObservationIds).map((id) => chip(id)).join("")}</div></div>` : ""}
  <div class="memory-detail-section"><span class="memory-detail-label">Properties</span><pre class="memory-pre">${esc(prettyJson(node.properties))}</pre></div>
  <div class="memory-meta-grid">
    ${meta("Node ID", node.id)}
    ${meta("Updated", fullTime(node.updatedAt || node.createdAt))}
  </div>`;
}

function edgeHTML(edge, nodesById) {
  const source = nodesById.get(edge.sourceNodeId)?.name || edge.sourceNodeId;
  const target = nodesById.get(edge.targetNodeId)?.name || edge.targetNodeId;
  return `<div class="memory-edge">
    <div class="memory-edge-main">${chip(edge.type || "related")}<span>${esc(source)}</span>${icon("chevron", 13)}<span>${esc(target)}</span></div>
    <div class="memory-edge-meta">${edge.weight != null ? `<span>weight ${esc(edge.weight)}</span>` : ""}${edge.createdAt ? `<span>${esc(relTime(edge.createdAt))}</span>` : ""}${edge.sourceObservationIds?.length ? `<span>${numberText(edge.sourceObservationIds.length)} sources</span>` : ""}</div>
  </div>`;
}

function renderLinks() {
  const root = $("#memory-view-links");
  if (!root) return;
  if (!m.loaded.links) {
    if (m.loading.links) {
      root.innerHTML = loadingHTML("Reading the graph...");
      return;
    }
    if (m.errors.links) {
      const info = errorCopy(m.errors.links);
      root.innerHTML = errorHTML(info.title, m.errors.links.message || info.message, 'data-memory-retry="links"');
      return;
    }
    root.innerHTML = loadingHTML("Opening links...");
    return;
  }

  const nodes = filteredNodes();
  const total = m.links.nodes.length;
  const selected = nodes.some((node) => node.id === m.links.selected)
    ? m.links.selected
    : (nodes[0]?.id ?? null);
  m.links.selected = selected;
  const detail = nodes.find((node) => node.id === selected) || null;
  const byId = new Map(m.links.nodes.map((node) => [node.id, node]));
  const edges = Array.isArray(m.links.edges) ? m.links.edges : [];

  const toolbar = `<div class="memory-toolbar">
    <div class="memory-toolbar-left">
      ${chip(`${numberText(total)} ${total === 1 ? "node" : "nodes"}`)}
      ${chip(`${numberText(edges.length)} ${edges.length === 1 ? "relation" : "relations"}`)}
      <input class="memory-filter" id="memory-links-filter" type="search" value="${esc(m.links.q)}" placeholder="Filter nodes..." aria-label="Filter graph nodes" autocomplete="off" spellcheck="false" />
    </div>
    <div class="memory-toolbar-right"><span class="memory-quiet">Text-first view</span></div>
  </div>`;

  const edgesHTML = edges.length
    ? `<div class="card memory-edges"><div class="card-head"><div class="card-title">${icon("link", 16)} Relations</div>${chip(`${edges.length}`)}</div><div class="memory-edge-list">${edges.map((edge) => edgeHTML(edge, byId)).join("")}</div></div>`
    : `<div class="card memory-edges"><div class="card-head"><div class="card-title">${icon("link", 16)} Relations</div>${chip("0")}</div>${emptyHTML("No relations yet", "Relations are written when one memory supersedes or extends another, or when graph extraction is enabled. The five isolated file nodes above are still real.")}</div>`;

  if (!nodes.length) {
    const title = m.links.q ? "No nodes match" : "No linked files yet";
    const body = m.links.q
      ? "Clear the filter to see every node."
      : "The graph is built from captured observations. With extraction off, only file nodes recorded by hooks may appear.";
    root.innerHTML = `${toolbar}${viewWarning("links")}<div class="card">${emptyHTML(title, body)}</div>${edgesHTML}`;
    return;
  }

  root.innerHTML = `${toolbar}${viewWarning("links")}
    <div class="memory-split${m.links.detailOpen && detail ? " detail-open" : ""}">
      <div class="memory-list card" id="memory-links-list" aria-label="Graph nodes">${nodes.map(nodeRowHTML).join("")}</div>
      <div class="memory-detail card">${backButton("links")}${nodeDetailHTML(detail)}</div>
    </div>
    ${edgesHTML}`;
}

/* ---------- activity ---------- */

function filteredAudit() {
  const q = m.activity.q.trim().toLowerCase();
  const items = q
    ? m.activity.items.filter((entry) => [
      entry.operation, entry.functionId, arr(entry.targetIds).join(" "),
      prettyJson(entry.details),
    ].join(" ").toLowerCase().includes(q))
    : m.activity.items.slice();
  return items.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
}

function auditRowHTML(entry) {
  return `<div class="memory-audit-row">
    <div class="memory-audit-main">
      <strong>${esc(entry.operation || "unknown operation")}</strong>
      <span class="memory-audit-fn">${esc(entry.functionId || "")}</span>
    </div>
    <div class="memory-audit-side">
      <span>${esc(relTime(entry.timestamp))}</span>
      <span>${esc(fullTime(entry.timestamp))}</span>
    </div>
    ${arr(entry.targetIds).length ? `<div class="memory-tags">${arr(entry.targetIds).map((id) => chip(id)).join("")}</div>` : ""}
    <details class="memory-audit-details"><summary>Details</summary><pre class="memory-pre">${esc(prettyJson(entry.details))}</pre></details>
  </div>`;
}

function renderActivity() {
  const root = $("#memory-view-activity");
  if (!root) return;
  if (!m.loaded.activity) {
    if (m.loading.activity) {
      root.innerHTML = loadingHTML("Reading the audit trail...");
      return;
    }
    if (m.errors.activity) {
      const info = errorCopy(m.errors.activity);
      root.innerHTML = errorHTML(info.title, m.errors.activity.message || info.message, 'data-memory-retry="activity"');
      return;
    }
    root.innerHTML = loadingHTML("Opening activity...");
    return;
  }

  const all = filteredAudit();
  const total = all.length;
  const pages = Math.max(1, Math.ceil(total / m.activity.limit));
  const page = Math.min(Math.max(1, m.activity.page), pages);
  m.activity.page = page;
  const offset = (page - 1) * m.activity.limit;
  const items = all.slice(offset, offset + m.activity.limit);

  const toolbar = `<div class="memory-toolbar">
    <div class="memory-toolbar-left">
      ${chip(`${numberText(total)} ${total === 1 ? "entry" : "entries"}`)}
      <input class="memory-filter" id="memory-activity-filter" type="search" value="${esc(m.activity.q)}" placeholder="Filter operations..." aria-label="Filter audit entries" autocomplete="off" spellcheck="false" />
    </div>
    <div class="memory-toolbar-right">${pageSizeSelect("memory-activity-page-size", m.activity.limit)}</div>
  </div>`;

  if (!total) {
    const title = m.activity.q ? "No entries match" : "No activity yet";
    const body = m.activity.q
      ? "Clear the filter to see the whole audit trail."
      : "Writes and searches are recorded by agentmemory. Once this store is used, its trail appears here.";
    root.innerHTML = `${toolbar}${viewWarning("activity")}<div class="card">${emptyHTML(title, body)}</div>`;
    return;
  }

  root.innerHTML = `${toolbar}${viewWarning("activity")}
    ${m.activity.legacyFrozen ? `<div class="memory-inline-note">${icon("info", 14)} Legacy audit entries are frozen; new entries still appear here.</div>` : ""}
    <div class="card memory-audit-list">${items.map(auditRowHTML).join("")}</div>
    ${paginationHTML("activity", page, pages, total, offset, items.length)}`;
}

/* ---------- search ---------- */

function searchMemoryHTML(mem) {
  return `<button class="memory-result" data-memory-search-memory="${esc(mem.id)}">
    <span class="memory-result-main"><strong>${esc(titleOf(mem))}</strong><span>${esc(snippet(mem.content, 190))}</span></span>
    <span class="memory-result-side">${ownerChip(mem)}${chip(mem.type || "fact")}<span>${esc(relTime(mem.createdAt))}</span></span>
  </button>`;
}

function searchLessonHTML(lesson) {
  const id = lesson.id || lesson.lessonId;
  return `<button class="memory-result" data-memory-search-lesson="${esc(id)}">
    <span class="memory-result-main"><strong>${esc(snippet(lesson.content, 120))}</strong><span>${esc(arr(lesson.tags).slice(0, 4).map((tag) => `#${tag}`).join(" ") || lesson.project || "lesson")}</span></span>
    <span class="memory-result-side">${ownerChip(lesson)}${chip(confidenceText(lesson.confidence))}<span>${esc(relTime(lesson.createdAt))}</span></span>
  </button>`;
}

function searchObservationHTML(obs) {
  return `<button class="memory-result" data-memory-search-observation="${esc(obs.id)}">
    <span class="memory-result-main"><strong>${esc(obs.title || "Observation")}</strong><span>${esc(snippet(obs.narrative || obs.subtitle || "", 190))}</span></span>
    <span class="memory-result-side">${chip(obs.type || "observation")}<span>${esc(relTime(obs.timestamp))}</span></span>
  </button>`;
}

function renderSearchResults() {
  const root = $("#memory-search-results");
  if (!root) return;
  if (!m.search.active) {
    root.hidden = true;
    root.innerHTML = "";
    return;
  }
  root.hidden = false;

  if (m.search.loading) {
    root.innerHTML = `<div class="card">${loadingHTML("Searching agentmemory...")}</div>`;
    return;
  }

  const memories = m.search.memories;
  const lessons = m.search.lessons;
  const observations = m.search.observations;
  const errors = m.search.errors;
  const total = memories.length + lessons.length + observations.length;
  const groups = [];

  const group = (title, items, error, renderItem) => `<div class="card memory-search-group">
    <div class="card-head"><div class="card-title">${esc(title)} ${chip(`${numberText(items.length)}`)}</div></div>
    ${error ? `<div class="memory-search-error">${esc(error.message || "This source could not be searched.")}</div>` : ""}
    ${items.length ? `<div class="memory-result-list">${items.map(renderItem).join("")}</div>` : `<p class="memory-quiet">${error ? "No results from this source." : "No matches."}</p>`}
  </div>`;

  groups.push(group("Memories", memories, errors.memories, searchMemoryHTML));
  groups.push(group("Lessons", lessons, errors.lessons, searchLessonHTML));
  groups.push(group("Observations", observations, errors.observations, searchObservationHTML));

  const errorCount = Object.keys(errors).length;
  const allFailed = errorCount === 3 && total === 0;
  root.innerHTML = `<div class="memory-search-results-head">
    <div><strong>Search results</strong><span>${total === 0 ? "Nothing matched" : `${numberText(total)} ${total === 1 ? "result" : "results"}`} for &ldquo;${esc(m.search.query)}&rdquo; · ${esc(snippet(scopeLabel(), 60))}</span></div>
    <div class="memory-search-results-actions">
      <span class="memory-search-hint">↑↓ move · Enter open · Esc clear</span>
      ${allFailed ? retryButton('data-memory-retry="search"', "Retry search") : ""}
      <button class="btn btn-ghost btn-sm" data-memory-clear-search>Clear search</button>
    </div>
  </div>
  ${allFailed ? errorHTML("Search is unavailable", "agentmemory could not complete any of the three searches. Check the service, then retry.", "") : ""}
  ${allFailed ? "" : `<div class="memory-search-groups">${groups.join("")}</div>`}
  ${!allFailed && total === 0 && errorCount === 0 ? `<div class="card">${emptyHTML("Nothing matched", "Try a file name, a concept, an error message, or a shorter phrase. Search covers memories, lessons, and observation text.")}</div>` : ""}`;
}

async function runSearch() {
  const input = $("#memory-search");
  const query = String(input?.value ?? "").trim();
  if (!query) {
    clearSearch();
    return;
  }
  const token = (m.search.token || 0) + 1;
  m.search = {
    active: true, loading: true, query, token,
    memories: [], lessons: [], observations: [], errors: {},
  };
  renderSearchResults();
  const submit = $("#memory-search-form button[type=submit]");
  if (submit) submit.disabled = true;
  const project = scopeParam();
  const results = await Promise.allSettled([
    call(() => api.memoryMemories(query, 10, 0, false, project)),
    call(() => api.memoryLessonSearch(query, 10, project)),
    call(() => api.memorySearch(query, 10, project)),
  ]);
  if (token !== m.search.token) return;
  const errors = {};
  if (results[0].status === "fulfilled") {
    m.search.memories = Array.isArray(results[0].value.memories) ? results[0].value.memories : [];
  } else {
    errors.memories = normalizeError(results[0].reason);
  }
  if (results[1].status === "fulfilled") {
    m.search.lessons = Array.isArray(results[1].value.lessons)
      ? results[1].value.lessons.map(normalizeLesson)
      : [];
  } else {
    errors.lessons = normalizeError(results[1].reason);
  }
  if (results[2].status === "fulfilled") {
    m.search.observations = Array.isArray(results[2].value.results)
      ? results[2].value.results.map((row) => {
        const obs = row?.observation && typeof row.observation === "object" ? row.observation : row;
        if (!obs || typeof obs !== "object") return null;
        return { ...obs, sessionId: obs.sessionId || row.sessionId, score: row.score };
      }).filter((obs) => obs && obs.id)
      : [];
  } else {
    errors.observations = normalizeError(results[2].reason);
  }
  m.search.errors = errors;
  m.search.loading = false;
  if (submit) submit.disabled = false;
  renderSearchResults();
  const failed = Object.keys(errors).length;
  announce(failed === 0
    ? `${m.search.memories.length + m.search.lessons.length + m.search.observations.length} search results for ${m.search.query} in ${scopeLabel()}`
    : `Search finished with ${failed} unavailable source${failed === 1 ? "" : "s"} for ${m.search.query}`);
  $("#memory-search-results")?.scrollIntoView({ block: "start", behavior: "auto" });
}

function clearSearch({ keepInput = false } = {}) {
  m.search.token = (m.search.token || 0) + 1;
  m.search.active = false;
  m.search.loading = false;
  m.search.memories = [];
  m.search.lessons = [];
  m.search.observations = [];
  m.search.errors = {};
  const root = $("#memory-search-results");
  if (root) {
    root.hidden = true;
    root.innerHTML = "";
  }
  if (!keepInput) {
    const input = $("#memory-search");
    if (input) input.value = "";
  }
  const activePanel = $(`[data-memory-view-panel="${m.view}"]`);
  if (activePanel) activePanel.classList.add("active");
  const submit = $("#memory-search-form button[type=submit]");
  if (submit) submit.disabled = false;
}

/* ---------- loaders ---------- */

async function loadOverview({ force = false, silent = false } = {}) {
  if (m.loading.overview) return;
  if (!force && m.snapshotError && Date.now() - m.lastSnapshotAttempt < 3000) {
    renderOverview();
    return;
  }
  m.loading.overview = true;
  m.lastSnapshotAttempt = Date.now();
  m.errors.overview = null;
  if (!silent || !m.snapshot) renderOverview();
  renderStatus();
  try {
    const snapshot = await call(() => api.memorySnapshot());
    m.snapshot = snapshot;
    m.snapshotAt = Date.now();
    m.snapshotError = null;
    m.loaded.overview = true;
    renderTabCounts();
    renderStatus();
    loadOverviewExtras().catch(() => {
      m.recent.loading = false;
      if (m.view === "overview") renderOverview();
    });
  } catch (err) {
    m.errors.overview = normalizeError(err);
    m.snapshotError = m.errors.overview;
  } finally {
    m.loading.overview = false;
    renderStatus();
    renderBanner();
    renderOverview();
  }
}

async function loadOverviewExtras() {
  m.recent.loading = true;
  const project = scopeParam();
  const token = m.scope.token;
  const tasks = [
    ["memories", async () => {
      if (m.loaded.memories && !m.memories.q && !m.memories.latest && m.memories.offset === 0) {
        return m.memories.items.slice(0, 3);
      }
      const data = await call(() => api.memoryMemories(null, 3, 0, false, project));
      return Array.isArray(data.memories) ? data.memories : [];
    }],
    ["lessons", async () => {
      if (m.loaded.lessons) {
        return m.lessons.items.slice().sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()).slice(0, 3);
      }
      const data = await call(() => api.memoryLessons(3, project));
      return Array.isArray(data.lessons) ? data.lessons.map(normalizeLesson) : [];
    }],
    ["sessions", async () => {
      if (m.loaded.sessions) {
        return m.sessions.items.slice().sort((a, b) => new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime()).slice(0, 3);
      }
      const data = await call(() => api.memorySessions(null, 3, null, project));
      return Array.isArray(data.sessions) ? data.sessions : [];
    }],
  ];
  const results = await Promise.allSettled(tasks.map(([, load]) => load()));
  if (token !== m.scope.token) return;
  m.recent.errors = {};
  results.forEach((result, index) => {
    const key = tasks[index][0];
    if (result.status === "fulfilled") {
      m.recent[key] = result.value;
    } else {
      m.recent[key] = key === "graph" ? { nodes: [], degrees: {} } : [];
      m.recent.errors[key] = normalizeError(result.reason);
    }
  });
  m.recent.loading = false;
  if (m.view === "overview") renderOverview();
}

async function loadMemories({ resetSelection = false } = {}) {
  if (m.loading.memories) return;
  m.loading.memories = true;
  m.errors.memories = null;
  const token = m.scope.token;
  const project = scopeParam();
  renderMemories();
  try {
    const data = await call(() => api.memoryMemories(
      m.memories.q || null, m.memories.limit, m.memories.offset, m.memories.latest, project,
    ));
    if (token !== m.scope.token) return;
    m.memories.items = Array.isArray(data.memories) ? data.memories : [];
    m.memories.total = Number.isFinite(Number(data.total)) ? Number(data.total) : m.memories.items.length;
    m.memories.nextCursor = data.nextCursor ?? null;
    m.loaded.memories = true;
    if (resetSelection) {
      m.memories.selected = null;
      m.memories.detail = null;
    }
    const selected = m.memories.items.find((item) => item.id === m.memories.selected);
    if (selected) {
      m.memories.detail = selected;
    } else if (m.memories.detail && m.memories.detail.id === m.memories.selected) {
      // Keep a detail opened from search even if it is not on this page.
    } else if (m.memories.items[0]) {
      m.memories.selected = m.memories.items[0].id;
      m.memories.detail = m.memories.items[0];
    } else {
      m.memories.selected = null;
      m.memories.detail = null;
    }
    updateCount("memories", m.memories.total);
    const badge = $("#badge-memory");
    if (badge) badge.textContent = numberText(m.memories.total);
  } catch (err) {
    m.errors.memories = normalizeError(err);
  } finally {
    m.loading.memories = false;
    if (token === m.scope.token) renderMemories();
  }
}

async function loadLessons() {
  if (m.loading.lessons) return;
  m.loading.lessons = true;
  m.errors.lessons = null;
  const token = m.scope.token;
  const project = scopeParam();
  renderLessons();
  try {
    const data = await call(() => api.memoryLessons(500, project));
    if (token !== m.scope.token) return;
    m.lessons.items = Array.isArray(data.lessons) ? data.lessons.map(normalizeLesson) : [];
    m.loaded.lessons = true;
    updateCount("lessons", m.lessons.items.length);
    if (!m.lessons.selected || !m.lessons.items.some((lesson) => lesson.id === m.lessons.selected)) {
      m.lessons.page = 1;
      m.lessons.selected = sortedLessons()[0]?.id ?? null;
    }
  } catch (err) {
    m.errors.lessons = normalizeError(err);
  } finally {
    m.loading.lessons = false;
    if (token === m.scope.token) renderLessons();
  }
}

async function loadSessions() {
  if (m.loading.sessions) return;
  m.loading.sessions = true;
  m.errors.sessions = null;
  const token = m.scope.token;
  const project = scopeParam();
  renderSessions();
  try {
    const data = await call(() => api.memorySessions(null, 100, null, project));
    if (token !== m.scope.token) return;
    m.sessions.items = Array.isArray(data.sessions) ? data.sessions : [];
    m.sessions.nextCursor = data.nextCursor ?? null;
    m.loaded.sessions = true;
    updateCount("sessions", m.sessions.items.length);
    if (!m.sessions.selected || !m.sessions.items.some((session) => session.id === m.sessions.selected)) {
      const first = filteredSessions()[0];
      if (first) {
        m.sessions.selected = first.id;
        m.sessions.obsFor = null;
        m.sessions.observations = [];
      } else {
        m.sessions.selected = null;
        m.sessions.obsFor = null;
        m.sessions.observations = [];
      }
      m.sessions.page = 1;
    }
  } catch (err) {
    m.errors.sessions = normalizeError(err);
  } finally {
    m.loading.sessions = false;
    if (token === m.scope.token) {
      renderSessions();
      if (m.sessions.selected) loadObservations(m.sessions.selected);
    }
  }
}

async function loadObservations(sessionId) {
  if (!sessionId) return;
  if (m.sessions.obsFor === sessionId && m.sessions.obsLoading) return;
  const token = m.scope.token;
  const project = scopeParam();
  m.sessions.obsFor = sessionId;
  m.sessions.obsLoading = true;
  m.sessions.obsError = null;
  if (m.sessions.selected === sessionId) renderSessions();
  try {
    const data = await call(() => api.memoryObservations(sessionId, project));
    if (token !== m.scope.token || m.sessions.selected !== sessionId) return;
    m.sessions.observations = Array.isArray(data.observations) ? data.observations : [];
  } catch (err) {
    if (token === m.scope.token && m.sessions.selected === sessionId) {
      m.sessions.obsError = normalizeError(err);
    }
  } finally {
    if (token === m.scope.token && m.sessions.selected === sessionId) {
      m.sessions.obsLoading = false;
      renderSessions();
    }
  }
}

async function loadLinks() {
  if (m.loading.links) return;
  m.loading.links = true;
  m.errors.links = null;
  const token = m.scope.token;
  const project = scopeParam();
  renderLinks();
  try {
    const data = await call(() => api.memoryGraph(null, null, 500, 0, project));
    if (token !== m.scope.token) return;
    m.links.nodes = Array.isArray(data.nodes) ? data.nodes : [];
    m.links.edges = Array.isArray(data.edges) ? data.edges : [];
    m.links.degrees = data.degrees || {};
    m.links.total = Number.isFinite(Number(data.totalNodes)) ? Number(data.totalNodes) : m.links.nodes.length;
    m.loaded.links = true;
    updateCount("graphNodes", m.links.total);
    if (!m.links.selected || !m.links.nodes.some((node) => node.id === m.links.selected)) {
      m.links.selected = filteredNodes()[0]?.id ?? null;
    }
  } catch (err) {
    m.errors.links = normalizeError(err);
  } finally {
    m.loading.links = false;
    if (token === m.scope.token) renderLinks();
  }
}

async function loadActivity() {
  if (m.loading.activity) return;
  m.loading.activity = true;
  m.errors.activity = null;
  const token = m.scope.token;
  const project = scopeParam();
  renderActivity();
  try {
    const data = await call(() => api.memoryAudit(500, null, null, project));
    if (token !== m.scope.token) return;
    m.activity.items = Array.isArray(data.entries) ? data.entries : [];
    m.activity.legacyFrozen = data.legacyFrozen === true;
    m.loaded.activity = true;
  } catch (err) {
    m.errors.activity = normalizeError(err);
  } finally {
    m.loading.activity = false;
    if (token === m.scope.token) renderActivity();
  }
}

async function refreshSnapshotSilently() {
  try {
    const snapshot = await call(() => api.memorySnapshot());
    m.snapshot = snapshot;
    m.snapshotAt = Date.now();
    m.snapshotError = null;
    renderTabCounts();
    renderStatus();
    renderBanner();
    if (m.view === "overview") renderOverview();
  } catch {
    // Keep the last good counts; a manual refresh reports the failure.
  }
}

/* ---------- actions ---------- */

function selectMemory(id) {
  const item = m.memories.items.find((memory) => memory.id === id);
  if (!item) return;
  const hadFocus = rowHadFocus();
  m.memories.selected = id;
  m.memories.detail = item;
  m.memories.detailOpen = true;
  renderMemories();
  if (hadFocus) focusActiveRow();
}

function selectLesson(id) {
  const hadFocus = rowHadFocus();
  m.lessons.selected = id;
  m.lessons.detailOpen = true;
  renderLessons();
  if (hadFocus) focusActiveRow();
}

function chooseSession(id, { load = true } = {}) {
  m.sessions.selected = id;
  m.sessions.detailOpen = true;
  m.sessions.obsFor = id;
  m.sessions.observations = [];
  m.sessions.obsError = null;
  renderSessions();
  if (load) loadObservations(id);
}

function selectSession(id) {
  if (m.sessions.selected === id && m.sessions.obsFor === id) {
    m.sessions.detailOpen = true;
    renderSessions();
    return;
  }
  chooseSession(id);
}

function selectNode(id) {
  m.links.selected = id;
  m.links.detailOpen = true;
  renderLinks();
}

async function openMemory(id, { keepReturn = false } = {}) {
  if (!id) return;
  await setActiveView("memories", { keepReturn });
  const item = m.memories.items.find((memory) => memory.id === id);
  if (item) {
    selectMemory(id);
    return;
  }
  try {
    const data = await call(() => api.memoryMemory(id, scopeParam()));
    if (!data?.memory) throw new Error("The memory was not returned.");
    m.memories.selected = id;
    m.memories.detail = data.memory;
    m.memories.detailOpen = true;
    renderMemories();
  } catch (err) {
    toast(normalizeError(err).message || "Could not open that memory.", "error");
  }
}

async function openLesson(id, { keepReturn = false } = {}) {
  if (!id) return;
  await setActiveView("lessons", { keepReturn });
  let item = m.lessons.items.find((lesson) => lesson.id === id);
  if (!item) {
    await loadLessons();
    item = m.lessons.items.find((lesson) => lesson.id === id);
  }
  if (!item) {
    toast("That lesson is no longer in the store.", "error");
    return;
  }
  m.lessons.q = "";
  m.lessons.sort = "newest";
  const groups = currentLessonGroups();
  const index = groups.findIndex((group) => group.items.some((lesson) => lesson.id === id));
  if (index >= 0 && m.lessons.group) m.lessons.expanded.add(groups[index].signature);
  m.lessons.page = index >= 0 ? Math.floor(index / m.lessons.limit) + 1 : 1;
  selectLesson(id);
}

async function openSession(id, { keepReturn = false } = {}) {
  if (!id) return;
  await setActiveView("sessions", { keepReturn });
  let item = m.sessions.items.find((session) => session.id === id);
  if (!item) {
    try {
      const data = await call(() => api.memorySessions(null, 500, null, scopeParam()));
      const sessions = Array.isArray(data.sessions) ? data.sessions : [];
      item = sessions.find((session) => session.id === id) || null;
      if (item && !m.sessions.items.some((session) => session.id === item.id)) m.sessions.items.push(item);
    } catch {
      item = null;
    }
  }
  if (!item) {
    toast("That session is no longer available.", "error");
    return;
  }
  m.sessions.q = "";
  const index = filteredSessions().findIndex((session) => session.id === id);
  m.sessions.page = index >= 0 ? Math.floor(index / m.sessions.limit) + 1 : 1;
  chooseSession(id);
}

async function openNode(id, { keepReturn = false } = {}) {
  if (!id) return;
  await setActiveView("links", { keepReturn });
  if (!m.links.nodes.some((node) => node.id === id)) {
    toast("That node is no longer in the graph snapshot.", "error");
    return;
  }
  m.links.q = "";
  selectNode(id);
}

function copyPath(path) {
  return copyText(path).then((ok) => toast(ok ? "Path copied" : "Copy failed", ok ? "ok" : "error"));
}

async function forgetMemory(id) {
  if (!id) return;
  const memory = (m.memories.detail && m.memories.detail.id === id)
    ? m.memories.detail
    : m.memories.items.find((item) => item.id === id);
  if (!memory) return;
  const title = titleOf(memory);
  const confirmed = await confirmDialog({
    title: "Forget this memory?",
    confirmLabel: "Forget memory",
    danger: true,
    messageHTML: `This permanently removes <strong>${esc(snippet(title, 120))}</strong> from the local agentmemory store and records the deletion in its audit log. Superseded versions are not restored. <strong>This cannot be undone.</strong>`,
  });
  if (!confirmed) return;
  try {
    const owner = scopeOwner(memory);
    const data = await call(() => api.memoryForget([id], "Forgotten in OpenCode Control Centre", true, owner));
    const deleted = Number(data?.deleted) || 0;
    const failed = Number(data?.failed) || 0;
    if (deleted > 0) {
      toast(
        failed > 0
          ? `Forgot ${numberText(deleted)}; ${numberText(failed)} failed`
          : `Forgot ${deleted === 1 ? "1 memory" : `${numberText(deleted)} memories`}`,
        failed > 0 ? "error" : "ok",
      );
      m.memories.selected = null;
      m.memories.detail = null;
      if (m.memories.items.length === 1 && m.memories.offset > 0) {
        m.memories.offset = Math.max(0, m.memories.offset - m.memories.limit);
      }
      await loadMemories({ resetSelection: true });
      refreshSnapshotSilently();
      loadScopeOptions();
      return;
    }
    if (Array.isArray(data?.notFound) && data.notFound.includes(id)) {
      toast("That memory was already gone. Refreshing the list.", "info");
      m.memories.selected = null;
      m.memories.detail = null;
      await loadMemories({ resetSelection: true });
      refreshSnapshotSilently();
      loadScopeOptions();
      return;
    }
    throw new Error("agentmemory did not confirm the deletion.");
  } catch (err) {
    toast(normalizeError(err).message || "Could not forget the memory.", "error");
    renderMemories();
  }
}

async function forgetLesson(id) {
  if (!id) return;
  const lesson = m.lessons.items.find((item) => item.id === id);
  if (!lesson) return;
  const confirmed = await confirmDialog({
    title: "Forget this lesson?",
    confirmLabel: "Forget lesson",
    danger: true,
    messageHTML: `This permanently removes <strong>${esc(snippet(lesson.content, 120))}</strong> from the local agentmemory store and records the deletion in its audit log. <strong>This cannot be undone.</strong>`,
  });
  if (!confirmed) return;
  try {
    const owner = scopeOwner(lesson);
    const data = await call(() => api.memoryLessonForget(id, true, owner));
    if (data?.success === true && data.lesson?.deleted !== false) {
      toast("Lesson forgotten", "ok");
      m.lessons.items = m.lessons.items.filter((item) => item.id !== id);
      m.lessons.selected = sortedLessons().find((item) => item.id !== id)?.id ?? null;
      updateCount("lessons", m.lessons.items.length);
      renderLessons();
      refreshSnapshotSilently();
      loadScopeOptions();
      return;
    }
    throw new Error("agentmemory did not confirm the deletion.");
  } catch (err) {
    toast(normalizeError(err).message || "Could not forget the lesson.", "error");
    renderLessons();
  }
}

async function copyFrom(dataset, getText, okMessage) {
  const element = dataset ? document.querySelector(`[data-${dataset}]`) : null;
  const text = element ? getText(element) : "";
  if (!text) return;
  const ok = await copyText(text);
  toast(ok ? okMessage : "Copy failed", ok ? "ok" : "error");
}

function openAddMemory() {
  if (!m.snapshot) {
    toast("Connect to agentmemory before adding a memory.", "error");
    return;
  }
  if (m.scope.mode === "legacy" || m.scope.mode === "global") {
    toast("Switch to a project or all-records scope to add a memory.", "error");
    return;
  }
  const scopeProject = m.scope.mode === "project" ? m.scope.key : "";
  const typeOptions = MEMORY_TYPES.map((type) => `<option value="${type}">${type[0].toUpperCase()}${type.slice(1)}</option>`).join("");
  const body = `<div class="field">
    <label for="memory-new-content">What should be remembered?</label>
    <textarea id="memory-new-content" rows="7" maxlength="50000" placeholder="A fact, preference, pattern, decision, or correction..."></textarea>
  </div>
  <div class="field-row">
    <div class="field"><label for="memory-new-type">Type</label><select id="memory-new-type">${typeOptions}</select></div>
    <div class="field"><label for="memory-new-project">Project${scopeProject ? "" : " (required)"}</label><input id="memory-new-project" type="text" maxlength="200" value="${esc(scopeProject)}" placeholder="e.g. my-project"${scopeProject ? " readonly" : ""} /></div>
  </div>
  <div class="field"><label for="memory-new-concepts">Concepts (comma separated)</label><input id="memory-new-concepts" type="text" placeholder="auth, testing, preference" /></div>
  <div class="field"><label for="memory-new-files">Files (comma separated)</label><input id="memory-new-files" type="text" placeholder="src/auth.ts, docs/setup.md" /></div>
  <div class="memory-form-note">Stored locally by agentmemory through the Rust backend. ${scopeProject ? `This record is written to the current project scope (${esc(scopeProject)}).` : "A project key is required; agentmemory rejects writes without a project."}</div>
  <div class="memory-form-error" id="memory-form-error" hidden></div>`;
  openModal({
    title: "Add memory",
    bodyHTML: body,
    wide: true,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Save memory",
        kind: "primary",
        closeOnClick: false,
        onClick: async (close) => {
          const content = $("#memory-new-content")?.value?.trim() ?? "";
          const errorHost = $("#memory-form-error");
          const saveButton = $("#modal-backdrop .modal-foot .btn-primary");
          const enableSave = () => {
            if (saveButton) saveButton.disabled = false;
          };
          const showError = (message) => {
            if (errorHost) {
              errorHost.hidden = false;
              errorHost.textContent = message;
            }
            enableSave();
          };
          if (!content) {
            showError("Content is required.");
            return;
          }
          const projectValue = m.scope.mode === "project"
            ? m.scope.key
            : ($("#memory-new-project")?.value?.trim() || "");
          if (!projectValue) {
            showError("Enter a project key. agentmemory rejects writes without a project.");
            return;
          }
          if (errorHost) errorHost.hidden = true;
          const splitList = (value) => String(value ?? "").split(",").map((part) => part.trim()).filter(Boolean).slice(0, 64);
          try {
            const data = await call(() => api.memoryRemember({
              content,
              memoryType: $("#memory-new-type")?.value || "fact",
              concepts: splitList($("#memory-new-concepts")?.value),
              files: splitList($("#memory-new-files")?.value),
              project: projectValue,
            }));
            if (data?.success !== true || !data?.memory?.id) {
              throw new Error(data?.error || "agentmemory did not confirm the new memory.");
            }
            close();
            toast("Memory added", "ok");
            m.memories.q = "";
            m.memories.latest = false;
            m.memories.offset = 0;
            m.loaded.memories = false;
            await openMemory(data.memory.id);
            refreshSnapshotSilently();
            loadScopeOptions();
          } catch (err) {
            showError(normalizeError(err).message || "Could not add the memory.");
          }
        },
      },
    ],
  });
  setTimeout(() => $("#memory-new-content")?.focus(), 30);
}

function showObservationModal(observation) {
  if (!observation) return;
  const facts = arr(observation.facts);
  const concepts = arr(observation.concepts);
  const files = arr(observation.files);
  const body = `<div class="memory-detail-badges">${chip(observation.type || "observation")}${observation.importance != null ? chip(`importance ${observation.importance}`) : ""}${observation.confidence != null ? chip(`confidence ${confidenceText(observation.confidence)}`) : ""}</div>
    <h3>${esc(observation.title || "Observation")}</h3>
    <p class="memory-quiet">${esc(observation.subtitle || "")} ${esc(fullTime(observation.timestamp))}</p>
    <div class="memory-content">${esc(observation.narrative || observation.subtitle || "No narrative stored.")}</div>
    ${facts.length ? `<div class="memory-facts"><span class="memory-detail-label">Facts</span><ul>${facts.map((fact) => `<li>${esc(fact)}</li>`).join("")}</ul></div>` : ""}
    ${concepts.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Concepts</span><div class="memory-tags">${concepts.map((value) => chip(value)).join("")}</div></div>` : ""}
    ${files.length ? `<div class="memory-detail-section"><span class="memory-detail-label">Files</span><div class="memory-tags">${files.map((file) => chip(file)).join("")}</div></div>` : ""}`;
  const actions = [{ label: "Close", kind: "ghost" }];
  if (observation.sessionId) {
    actions.push({
      label: "Open session",
      kind: "primary",
      onClick: () => openSession(observation.sessionId),
    });
  }
  openModal({ title: "Observation", bodyHTML: body, wide: true, actions });
}

function movePage(kind, direction) {
  const delta = direction === "next" ? 1 : -1;
  if (kind === "memories") {
    const pages = Math.max(1, Math.ceil((Number(m.memories.total) || 0) / m.memories.limit));
    const page = Math.floor(m.memories.offset / m.memories.limit) + 1;
    const next = Math.min(Math.max(1, page + delta), pages);
    if (next === page) return;
    m.memories.offset = (next - 1) * m.memories.limit;
    loadMemories();
    return;
  }
  if (kind === "lessons") {
    const pages = Math.max(1, Math.ceil(currentLessonGroups().length / m.lessons.limit));
    m.lessons.page = Math.min(Math.max(1, m.lessons.page + delta), pages);
    renderLessons();
    return;
  }
  if (kind === "sessions") {
    const pages = Math.max(1, Math.ceil(filteredSessions().length / m.sessions.limit));
    m.sessions.page = Math.min(Math.max(1, m.sessions.page + delta), pages);
    renderSessions();
    if (m.sessions.selected && m.sessions.obsFor !== m.sessions.selected) loadObservations(m.sessions.selected);
    return;
  }
  if (kind === "activity") {
    const pages = Math.max(1, Math.ceil(filteredAudit().length / m.activity.limit));
    m.activity.page = Math.min(Math.max(1, m.activity.page + delta), pages);
    renderActivity();
  }
}

/* ---------- navigation and wiring ---------- */

async function loadView(view, { force = false } = {}) {
  if (view === "overview") {
    await loadOverview({ silent: force });
    return;
  }
  if (m.loading[view]) return;
  if (m.loaded[view] && !force) return;
  if (view === "memories") await loadMemories();
  else if (view === "lessons") await loadLessons();
  else if (view === "sessions") {
    await loadSessions();
  } else if (view === "links") await loadLinks();
  else if (view === "activity") await loadActivity();
}

async function setActiveView(view, { keepReturn = false } = {}) {
  if (!VIEWS.includes(view)) return;
  if (!keepReturn) m.returnTo = null;
  clearSearch();
  m.view = view;
  $$(".memory-tab").forEach((tab) => {
    const active = tab.dataset.memoryView === view;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  $$(".memory-view").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.memoryViewPanel === view);
  });
  await loadView(view);
}

async function refreshCurrent() {
  clearSearch();
  const button = $("#btn-memory-refresh");
  button?.classList.add("spinning");
  if (button) button.disabled = true;
  try {
    if (m.view === "overview") {
      await loadOverview({ force: true });
    } else {
      if (m.view === "memories") m.memories.offset = 0;
      else if (m.view === "lessons") m.lessons.page = 1;
      else if (m.view === "sessions") m.sessions.page = 1;
      else if (m.view === "activity") m.activity.page = 1;
      await loadView(m.view, { force: true });
      await refreshSnapshotSilently();
    }
  } finally {
    button?.classList.remove("spinning");
    if (button) button.disabled = false;
  }
}

function rerenderKeepingFocus(selector, render) {
  const before = $(selector);
  const start = before && typeof before.selectionStart === "number" ? before.selectionStart : null;
  render();
  const after = $(selector);
  if (!after) return;
  after.focus();
  if (start != null && typeof after.setSelectionRange === "function") {
    try {
      after.setSelectionRange(start, start);
    } catch {
      // Some input types do not expose a selection range.
    }
  }
}

async function onMemoryClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;

  const tab = target.closest("[data-memory-view]");
  if (tab) {
    event.preventDefault();
    setActiveView(tab.dataset.memoryView);
    return;
  }

  const openView = target.closest("[data-open-view]");
  if (openView) {
    event.preventDefault();
    setActiveView(openView.dataset.openView);
    return;
  }

  const latest = target.closest("[data-memory-latest]");
  if (latest) {
    event.preventDefault();
    const value = latest.dataset.memoryLatest === "true";
    if (m.memories.latest === value) return;
    m.memories.latest = value;
    m.memories.offset = 0;
    loadMemories();
    return;
  }

  const clearQuery = target.closest("[data-memory-clear-query]");
  if (clearQuery) {
    event.preventDefault();
    m.memories.q = "";
    m.memories.offset = 0;
    m.memories.selected = null;
    m.memories.detail = null;
    loadMemories({ resetSelection: true });
    return;
  }

  const page = target.closest("[data-page-kind]");
  if (page) {
    event.preventDefault();
    movePage(page.dataset.pageKind, page.dataset.pageDir);
    return;
  }

  const retry = target.closest("[data-memory-retry]");
  if (retry) {
    event.preventDefault();
    const what = retry.dataset.memoryRetry;
    if (what === "snapshot") {
      loadOverview({ force: true });
    } else if (what === "search") {
      runSearch();
    } else {
      loadView(what, { force: true });
    }
    return;
  }

  const scopeJump = target.closest("[data-memory-scope-jump]");
  if (scopeJump) {
    event.preventDefault();
    runScopeChange(scopeJump.dataset.memoryScopeJump);
    return;
  }

  const obsRetry = target.closest("[data-memory-obs-retry]");
  if (obsRetry) {
    event.preventDefault();
    loadObservations(m.sessions.selected);
    return;
  }

  const clearSearchButton = target.closest("[data-memory-clear-search]");
  if (clearSearchButton) {
    event.preventDefault();
    clearSearch();
    return;
  }

  const add = target.closest("[data-memory-add]");
  if (add) {
    event.preventDefault();
    openAddMemory();
    return;
  }

  const memory = target.closest("[data-memory-id]");
  if (memory) {
    selectMemory(memory.dataset.memoryId);
    return;
  }

  const stack = target.closest("[data-memory-lesson-stack]");
  if (stack) {
    event.preventDefault();
    const signature = stack.dataset.memoryLessonStack;
    const hadFocus = document.activeElement === stack;
    if (m.lessons.expanded.has(signature)) m.lessons.expanded.delete(signature);
    else m.lessons.expanded.add(signature);
    renderLessons();
    announce(`${m.lessons.expanded.has(signature) ? "Expanded" : "Collapsed"} similar lesson stack`);
    if (hadFocus) {
      requestAnimationFrame(() => {
        [...document.querySelectorAll("[data-memory-lesson-stack]")]
          .find((element) => element.dataset.memoryLessonStack === signature)?.focus();
      });
    }
    return;
  }

  const groupToggle = target.closest("[data-memory-lesson-group]");
  if (groupToggle) {
    event.preventDefault();
    const grouped = groupToggle.dataset.memoryLessonGroup === "true";
    if (m.lessons.group === grouped) return;
    m.lessons.group = grouped;
    m.lessons.page = 1;
    renderLessons();
    return;
  }

  const lesson = target.closest("[data-memory-lesson]");
  if (lesson) {
    selectLesson(lesson.dataset.memoryLesson);
    return;
  }

  const session = target.closest("[data-memory-session]");
  if (session) {
    selectSession(session.dataset.memorySession);
    return;
  }

  const node = target.closest("[data-memory-node]");
  if (node) {
    selectNode(node.dataset.memoryNode);
    return;
  }

  const back = target.closest("[data-memory-back]");
  if (back) {
    event.preventDefault();
    const kind = back.dataset.memoryBack;
    if (kind === "memories") { m.memories.detailOpen = false; renderMemories(); }
    else if (kind === "lessons") { m.lessons.detailOpen = false; renderLessons(); }
    else if (kind === "sessions") { m.sessions.detailOpen = false; renderSessions(); }
    else if (kind === "links") { m.links.detailOpen = false; renderLinks(); }
    return;
  }

  const returnButton = target.closest("[data-memory-return]");
  if (returnButton) {
    event.preventDefault();
    const backTo = m.returnTo;
    m.returnTo = null;
    if (!backTo) return;
    await setActiveView(backTo.view);
    if (backTo.view === "memories") selectMemory(backTo.id);
    else if (backTo.view === "lessons") selectLesson(backTo.id);
    else if (backTo.view === "sessions") chooseSession(backTo.id);
    else if (backTo.view === "links") selectNode(backTo.id);
    return;
  }

  const openMemoryButton = target.closest("[data-open-memory]");
  if (openMemoryButton) {
    event.preventDefault();
    const fromDetail = Boolean(target.closest(".memory-detail"));
    if (fromDetail) rememberReturn();
    openMemory(openMemoryButton.dataset.openMemory, { keepReturn: fromDetail });
    return;
  }

  const openLessonButton = target.closest("[data-open-lesson]");
  if (openLessonButton) {
    event.preventDefault();
    const fromDetail = Boolean(target.closest(".memory-detail"));
    if (fromDetail) rememberReturn();
    openLesson(openLessonButton.dataset.openLesson, { keepReturn: fromDetail });
    return;
  }

  const openSessionButton = target.closest("[data-open-session]");
  if (openSessionButton) {
    event.preventDefault();
    const fromDetail = Boolean(target.closest(".memory-detail"));
    if (fromDetail) rememberReturn();
    openSession(openSessionButton.dataset.openSession, { keepReturn: fromDetail });
    return;
  }

  const openNodeButton = target.closest("[data-open-node]");
  if (openNodeButton) {
    event.preventDefault();
    const fromDetail = Boolean(target.closest(".memory-detail"));
    if (fromDetail) rememberReturn();
    openNode(openNodeButton.dataset.openNode, { keepReturn: fromDetail });
    return;
  }

  const file = target.closest("[data-memory-file-copy]");
  if (file) {
    event.preventDefault();
    copyPath(file.dataset.memoryFileCopy);
    return;
  }

  const forget = target.closest("[data-memory-forget]");
  if (forget) {
    event.preventDefault();
    forgetMemory(forget.dataset.memoryForget);
    return;
  }

  const forgetLessonButton = target.closest("[data-memory-lesson-forget]");
  if (forgetLessonButton) {
    event.preventDefault();
    forgetLesson(forgetLessonButton.dataset.memoryLessonForget);
    return;
  }

  const searchMemory = target.closest("[data-memory-search-memory]");
  if (searchMemory) {
    event.preventDefault();
    openMemory(searchMemory.dataset.memorySearchMemory);
    return;
  }

  const searchLesson = target.closest("[data-memory-search-lesson]");
  if (searchLesson) {
    event.preventDefault();
    openLesson(searchLesson.dataset.memorySearchLesson);
    return;
  }

  const searchObservation = target.closest("[data-memory-search-observation]");
  if (searchObservation) {
    event.preventDefault();
    const id = searchObservation.dataset.memorySearchObservation;
    const observation = [...m.search.observations, ...m.sessions.observations].find((item) => item.id === id);
    if (observation) showObservationModal(observation);
    else toast("That observation is no longer available.", "error");
    return;
  }

  const observation = target.closest("[data-memory-observation]");
  if (observation) {
    event.preventDefault();
    const found = m.sessions.observations.find((item) => item.id === observation.dataset.memoryObservation);
    if (found) showObservationModal(found);
    else toast("That observation is no longer loaded.", "error");
    return;
  }

  const copyMemory = target.closest("[data-memory-copy]");
  if (copyMemory) {
    event.preventDefault();
    const id = copyMemory.dataset.memoryCopy;
    const memory = m.memories.detail?.id === id ? m.memories.detail : m.memories.items.find((item) => item.id === id);
    if (memory) copyText(memory.content || "").then((ok) => toast(ok ? "Memory copied" : "Copy failed", ok ? "ok" : "error"));
    return;
  }

  const copyLesson = target.closest("[data-copy-lesson]");
  if (copyLesson) {
    event.preventDefault();
    const lesson = m.lessons.items.find((item) => item.id === copyLesson.dataset.copyLesson);
    if (lesson) copyText(lesson.content || "").then((ok) => toast(ok ? "Lesson copied" : "Copy failed", ok ? "ok" : "error"));
    return;
  }

  const copySession = target.closest("[data-copy-session]");
  if (copySession) {
    event.preventDefault();
    copyText(copySession.dataset.copySession).then((ok) => toast(ok ? "Session ID copied" : "Copy failed", ok ? "ok" : "error"));
    return;
  }

  const copyNode = target.closest("[data-copy-node]");
  if (copyNode) {
    event.preventDefault();
    copyText(copyNode.dataset.copyNode).then((ok) => toast(ok ? "Node ID copied" : "Copy failed", ok ? "ok" : "error"));
  }
}

function onMemoryInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "memory-lessons-filter") {
    m.lessons.q = target.value;
    m.lessons.page = 1;
    rerenderKeepingFocus("#memory-lessons-filter", renderLessons);
  } else if (target.id === "memory-sessions-filter") {
    m.sessions.q = target.value;
    m.sessions.page = 1;
    rerenderKeepingFocus("#memory-sessions-filter", renderSessions);
  } else if (target.id === "memory-links-filter") {
    m.links.q = target.value;
    rerenderKeepingFocus("#memory-links-filter", renderLinks);
  } else if (target.id === "memory-activity-filter") {
    m.activity.q = target.value;
    m.activity.page = 1;
    rerenderKeepingFocus("#memory-activity-filter", renderActivity);
  }
}

function onMemoryChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  if (target.id === "memory-scope-select") {
    onScopeChange(target);
  } else if (target.id === "memory-page-size") {
    m.memories.limit = Number(target.value) || 25;
    m.memories.offset = 0;
    loadMemories();
  } else if (target.id === "memory-lessons-page-size") {
    m.lessons.limit = Number(target.value) || 25;
    m.lessons.page = 1;
    rerenderKeepingFocus("#memory-lessons-page-size", renderLessons);
  } else if (target.id === "memory-lessons-sort") {
    m.lessons.sort = target.value;
    m.lessons.page = 1;
    rerenderKeepingFocus("#memory-lessons-sort", renderLessons);
  } else if (target.id === "memory-sessions-page-size") {
    m.sessions.limit = Number(target.value) || 25;
    m.sessions.page = 1;
    rerenderKeepingFocus("#memory-sessions-page-size", renderSessions);
    if (m.sessions.selected && m.sessions.obsFor !== m.sessions.selected) loadObservations(m.sessions.selected);
  } else if (target.id === "memory-activity-page-size") {
    m.activity.limit = Number(target.value) || 50;
    m.activity.page = 1;
    rerenderKeepingFocus("#memory-activity-page-size", renderActivity);
  }
}

function onTabKey(event) {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
  if (!keys.includes(event.key)) return;
  const tabs = $$(".memory-tab");
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  let next = index;
  if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
  else if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tabs.length - 1;
  tabs[next].focus();
  setActiveView(tabs[next].dataset.memoryView);
}

function onMemoryGlobalKey(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const page = $("#page-memory");
  if (!page?.classList.contains("active")) return;
  if ($("#modal-backdrop") || $("#palette-backdrop")) return;

  if (event.key === "Escape" && m.search.active) {
    event.preventDefault();
    clearSearch();
    return;
  }

  const tag = (target.tagName || "").toLowerCase();
  const inField = tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
  if (inField) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  if (event.key === "/") {
    event.preventDefault();
    $("#memory-search")?.focus();
    return;
  }

  if (/^[1-6]$/.test(event.key)) {
    event.preventDefault();
    setActiveView(VIEWS[Number(event.key) - 1]);
    return;
  }

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    const row = target.closest(".memory-row");
    if (!row) return;
    const list = row.closest(".memory-list");
    const rows = $$(".memory-row", list);
    const index = rows.indexOf(row);
    if (index < 0) return;
    const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.click();
    requestAnimationFrame(() => {
      const active = $("#page-memory .memory-row.active");
      active?.focus();
    });
  }
}

/* ---------- search keyboard ---------- */

function searchResultButtons() {
  return $$("#memory-search-results .memory-result");
}

// Arrow navigation across result groups. Escape returns to the search field
// instead of leaving the page.
function moveSearchFocus(event) {
  const results = searchResultButtons();
  if (!results.length) return false;
  const current = results.indexOf(document.activeElement);
  if (event.key === "ArrowDown") {
    event.preventDefault();
    (results[current + 1] || results[0]).focus();
    return true;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    if (current <= 0) $("#memory-search")?.focus();
    else results[current - 1].focus();
    return true;
  }
  if (current >= 0 && event.key === "Home") {
    event.preventDefault();
    results[0].focus();
    return true;
  }
  if (current >= 0 && event.key === "End") {
    event.preventDefault();
    results[results.length - 1].focus();
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    clearSearch();
    $("#memory-search")?.focus();
    return true;
  }
  return false;
}

export function initMemoryPage() {
  if (m.bound) return;
  m.bound = true;
  $("#btn-memory-refresh")?.addEventListener("click", refreshCurrent);
  $("#btn-memory-add")?.addEventListener("click", openAddMemory);
  $("#memory-search-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    runSearch();
  });
  $("#memory-search")?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      clearSearch();
      return;
    }
    if (event.key === "ArrowDown") moveSearchFocus(event);
  });
  $("#memory-search-results")?.addEventListener("keydown", moveSearchFocus);
  $("#memory-tabs")?.addEventListener("keydown", onTabKey);
  $("#memory-scope-custom")?.addEventListener("submit", onScopeCustomSubmit);
  $("#page-memory")?.addEventListener("click", onMemoryClick);
  $("#page-memory")?.addEventListener("input", onMemoryInput);
  $("#page-memory")?.addEventListener("change", onMemoryChange);
  document.addEventListener("keydown", onMemoryGlobalKey);
  $$(".memory-tab").forEach((tab) => {
    tab.tabIndex = tab.dataset.memoryView === m.view ? 0 : -1;
  });
}

export function showMemoryPage() {
  if (!m.started) {
    m.started = true;
    const stored = readStoredScope();
    if (stored) {
      m.scope.mode = stored.mode;
      m.scope.key = stored.key;
    }
    renderScope();
    loadScopeOptions();
    setActiveView("overview");
    return;
  }
  if (m.search.active) return;
  if (!m.snapshot && !m.loading.overview && Date.now() - m.lastSnapshotAttempt > 15000) {
    loadView(m.view);
    return;
  }
  if (m.snapshotAt && Date.now() - m.snapshotAt > 120000 && !m.loading.overview) {
    loadOverview({ silent: true });
  }
}

/// Navigate the Memory workspace to an explicit project scope. The caller
/// switches pages first; this only changes the scope, never widens it.
export async function focusProjectScope(key) {
  const normalized = normalizeProjectKey(key);
  if (!normalized) throw new Error("Invalid project key.");
  await setScope("project", normalized);
}

/// Re-read the project registry and record facets after a link changes.
/// No-op until the Memory page has been opened once.
export function refreshScopeOptions() {
  if (!m.started) return;
  loadScopeOptions();
}

