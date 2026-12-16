import { api, onAppEvent, pickFolder } from "./api.js";
import {
  $, $$, esc, icon, toast, openModal, closeModal, confirmDialog,
  timeAgo, formatTime, basename, truncateMiddle, copyText,
} from "./ui.js";
import { initMemoryPage, showMemoryPage, focusProjectScope, refreshScopeOptions } from "./memory.js";

/* ═══════════════════════════════════════════════════════════════
   OpenCode Control Centre — application logic
   ═══════════════════════════════════════════════════════════════ */

const VERSION_HUES = [38, 172, 262, 152, 350, 210, 96, 8];
const vhue = (id) => {
  let h = 2166136261;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return VERSION_HUES[Math.abs(h) % VERSION_HUES.length];
};
const vColor = (id) => `hsl(${vhue(id)} 85% 62%)`;
const vColorSoft = (id) => `hsl(${vhue(id)} 70% 45% / 18%)`;

const state = {
  page: "dashboard",
  versions: [],
  settings: null,
  pins: [],
  recents: [],
  indexStats: null,
  mcps: [],
  skills: [],
  launchArgs: {},
  diagnostics: [],
  healthCheckedAt: 0,
  agents: [],
  projectLinks: [],
  appInfo: null,
  updater: { snapshot: null, busy: false, transient: null },
  results: [],
  searchSel: -1,
  loading: false,
  models: { catalog: null, versionId: null, loading: false, page: 1, pageSize: 50 },
  tree: {
    stats: null,
    roots: [],
    loaded: new Map(),
    entries: new Map(),
    expanded: new Set(),
    loading: new Set(),
    selected: null,
    results: [],
    building: false,
    started: false,
  },
};

const DEFAULT_THEME = "dark";

/* ═══════════════ boot ═══════════════ */

async function init() {
  wireNav();
  wireTopbar();
  wireDashboard();
  wireProjectsPage();
  wireProjectTree();
  wireMcpsPage();
  wireSkillsPage();
  wireModelsPage();
  wireSettingsPage();
  wireHealthPage();
  wireAgentsPage();
  initMemoryPage();
  wireGlobalKeys();

  // Off means removed completely: delete any disabled MCP entries left over
  // from older builds instead of keeping disabled flags in the configs.
  const cleaned = await api.removeDisabledMcps().catch(() => 0);
  await refreshAll();
  if (cleaned > 0) {
    toast(`Cleaned ${cleaned} config${cleaned === 1 ? "" : "s"}`, "ok");
  }
  onAppEvent("index-rebuilt", async () => {
    await refreshIndexOnly();
    await refreshHealth();
    toast("Folder index rebuilt", "ok");
  });
}

async function refreshAll() {
  state.loading = true;
  try {
    const [versions, settings, pins, recents, stats, mcps, skills, launchArgs, diagnostics, agents, workspace] = await Promise.all([
      api.detect(), api.getSettings(), api.listPins(), api.listRecents(),
      api.indexStats(), api.listMcps(), api.listSkills(),
      api.listLaunchArgs(), api.getDiagnostics(), api.listAgents(),
      api.workspaceStats(),
    ]);
    state.versions = versions;
    state.settings = settings;
    state.pins = pins;
    state.recents = recents;
    state.indexStats = stats;
    state.mcps = mcps;
    state.skills = skills;
    state.launchArgs = launchArgs;
    state.diagnostics = diagnostics;
    state.agents = agents;
    state.tree.stats = workspace;
    state.tree.roots = workspace.roots;

    applyAppearance(settings.theme, settings.accent);
    renderStatusPill();
    renderBadges();
    renderStats();
    renderPinned();
    renderRecents();
    renderFrequent();
    renderVersionCards();
    renderMcpMatrix();
    renderSkillsMatrix();
    renderHealth();
    renderAgents();
    renderSettings();
    renderProjects();
    ensureProjectTree()
      .then(() => {
        renderProjectTree();
        renderProjectSearch($("#projects-search")?.value ?? "");
      })
      .catch((err) => toast(String(err?.message ?? err), "error"));
    if (!state.appInfo) {
      state.appInfo = await api.appInfo().catch(() => null);
      renderAbout();
    }
    await refreshUpdaterState();
  } catch (err) {
    toast(`Failed to load: ${err?.message ?? err}`, "error");
  } finally {
    state.loading = false;
  }
}

async function refreshIndexOnly() {
  state.indexStats = await api.indexStats();
  state.tree.stats = await api.workspaceStats();
  state.tree.roots = state.tree.stats.roots;
  renderIndexMeta();
  renderProjects();
  renderProjectTree();
  renderProjectSearch($("#projects-search")?.value ?? "");
  renderBadges();
}

async function refreshVersions() {
  state.versions = await api.detect();
  renderStatusPill();
  renderBadges();
  renderStats();
  renderVersionCards();
}

async function refreshMatrixData() {
  const [mcps, skills] = await Promise.all([api.listMcps(), api.listSkills()]);
  state.mcps = mcps;
  state.skills = skills;
  renderBadges();
  renderStats();
  renderMcpMatrix();
  renderSkillsMatrix();
  await refreshHealth();
}

/* ═══════════════ navigation ═══════════════ */

const PAGE_TITLES = {
  dashboard: "Dashboard",
  projects: "Projects",
  memory: "Memory",
  versions: "Installations",
  models: "Models",
  agents: "AGENTS.md",
  health: "Health",
  mcps: "MCP Servers",
  skills: "Skills",
  settings: "Settings",
};

function goto(page) {
  state.page = page;
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  $$(".page").forEach((p) => p.classList.toggle("active", p.id === `page-${page}`));
  const heading = $(".page.active .page-title")?.textContent?.trim();
  $("#topbar-title").textContent = heading || PAGE_TITLES[page] || page;
  if (page === "health") refreshHealth();
  if (page === "memory") showMemoryPage();
  if (page === "projects") ensureProjectPage();
  if (page === "models") {
    renderModels();
    if (!state.models.catalog) loadModels(false);
  }
}

function wireNav() {
  $$(".nav-item[data-page]").forEach((btn) =>
    btn.addEventListener("click", () => goto(btn.dataset.page))
  );
}

function wireGlobalKeys() {
  document.addEventListener("keydown", (e) => {
    if ($("#palette-backdrop")) return; // palette owns the keyboard while open
    const tag = (e.target.tagName || "").toLowerCase();
    const inField = tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable;

    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      openPalette("actions");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      openPalette("folders");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      goto("dashboard");
      const input = $("#dash-search");
      input?.focus();
      input?.select();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && /^[1-9]$/.test(e.key) && state.page === "dashboard") {
      const v = state.versions[Number(e.key) - 1];
      const last = (state.recents ?? [])[0];
      if (v && last) {
        e.preventDefault();
        launchFolder(last.path, v.id);
      }
      return;
    }
    if (e.altKey && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      const pages = ["dashboard", "projects", "versions", "models", "agents", "health", "mcps", "skills", "settings"];
      goto(pages[Number(e.key) - 1]);
      return;
    }
    if (!inField && e.key === "?") {
      e.preventDefault();
      showShortcuts();
      return;
    }
    if (!inField && e.key === "/" && state.page !== "memory") {
      e.preventDefault();
      goto("dashboard");
      $("#dash-search")?.focus();
    }
  });
}

/* ═══════════════ topbar ═══════════════ */

function wireTopbar() {
  $("#theme-quick").addEventListener("click", () => {
    const current = state.settings?.theme ?? DEFAULT_THEME;
    const resolved = current === "system" ? resolvedSystem() : current;
    updateSetting("theme", resolved === "dark" ? "light" : "dark");
  });
  $("#btn-palette").addEventListener("click", () => openPalette("actions"));
  $("#btn-help").addEventListener("click", showShortcuts);
  $("#btn-rescan-top").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.classList.add("spinning");
    try {
      await api.rebuildIndex();
      await api.rebuildWorkspaceIndex();
      await refreshVersions();
      await refreshHealth();
      await refreshIndexOnly();
      resetWorkspaceTree();
      await ensureProjectTree();
      renderProjectTree();
      toast("Rescanned", "ok");
    } catch (err) {
      toast(String(err?.message ?? err), "error");
    } finally {
      btn.classList.remove("spinning");
    }
  });
  $("#btn-backup-top").addEventListener("click", backupNow);
}

async function backupNow() {
  try {
    const n = await api.backupAll();
    toast(`Backed up ${n}`, "ok");
    renderBackups();
    await refreshHealth();
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

const resolvedSystem = () =>
  window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";

function applyAppearance(theme, accent) {
  const resolved = theme === "system" ? resolvedSystem() : theme;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.accent = accent ?? "amber";
  try {
    localStorage.setItem("occ-theme", theme);
    localStorage.setItem("occ-accent", accent);
  } catch { /* non-fatal */ }
}

function renderStatusPill() {
  const pill = $("#status-pill");
  const n = state.versions.length;
  const broken = state.versions.filter((v) => v.config_error).length;
  if (n === 0) {
    pill.innerHTML = `<span class="dot dot-err"></span>No installations found`;
  } else if (broken > 0) {
    pill.innerHTML = `<span class="dot dot-warn"></span>${n} installations · ${broken} config error${broken > 1 ? "s" : ""}`;
  } else {
    pill.innerHTML = `<span class="dot dot-ok"></span>${n} installation${n > 1 ? "s" : ""}`;
  }
}

function renderBadges() {
  $("#badge-versions").textContent = state.versions.length;
  $("#badge-mcps").textContent = state.mcps.length;
  $("#badge-skills").textContent = state.skills.length;

  const agentsBadge = $("#badge-agents");
  if (agentsBadge) {
    const existing = (state.agents ?? []).filter((a) => a.exists).length;
    agentsBadge.textContent = existing > 0 ? String(existing) : "–";
  }

  const badge = $("#badge-health");
  if (badge) {
    const issues = state.diagnostics.filter((d) => d.severity === "error" || d.severity === "warn").length;
    const hasErrors = state.diagnostics.some((d) => d.severity === "error");
    badge.textContent = issues > 0 ? String(issues) : state.diagnostics.length ? "✓" : "–";
    badge.classList.toggle("badge-alert", hasErrors);
    badge.classList.toggle("badge-warn", !hasErrors && issues > 0);
    badge.classList.toggle("badge-ok", issues === 0 && state.diagnostics.length > 0);
  }
}

/* ═══════════════ overview (dashboard) ═══════════════ */

function renderStats() {
  const host = $("#stat-grid");
  if (!host) return;
  host.innerHTML = `
    <span><b>${state.versions.length}</b> installation${state.versions.length === 1 ? "" : "s"}</span>
    <span><b>${state.mcps.length}</b> MCP servers</span>
    <span><b>${state.skills.length}</b> skills</span>
    <span><b>${state.pins.length}</b> pinned</span>`;
}

function versionChipsHTML(path, compact = false) {
  const def = defaultVersionId();
  return state.versions.map((v) => `
    <button class="vchip${v.id === def ? " is-default" : ""}" data-launch="${esc(v.id)}" data-path="${esc(path)}" style="--vc:${vColor(v.id)}"
            title="Open in ${esc(v.name || v.id)}${v.id === def ? " — default" : ""}">
      <i></i>${esc(v.name || v.id)}
    </button>`).join("");
}

function renderPinned() {
  const grid = $("#pinned-grid");
  if (state.pins.length === 0) {
    grid.innerHTML = `<div class="empty-state"><strong>No pinned folders</strong>Pin a folder from the Projects tree (the ☆ on a row) to keep it here.</div>`;
    return;
  }
  grid.innerHTML = state.pins.map((p) => `
    <div class="pin-row" data-path="${esc(p.path)}">
      <div>
        <div class="pin-name" title="${esc(p.path)}">${esc(p.label || basename(p.path))}</div>
        <div class="pin-path" title="${esc(p.path)}">${esc(truncateMiddle(p.path, 58))}</div>
      </div>
      <div class="pin-vchips">${versionChipsHTML(p.path)}${state.versions.length > 1 ? `<span class="chip pin-more" title="Also available in ${state.versions.length - 1} other installation${state.versions.length > 2 ? "s" : ""}">+${state.versions.length - 1}</span>` : ""}</div>
      <button class="mini-btn danger" data-unpin="${esc(p.path)}" title="Unpin">${icon("star", 13)}</button>
    </div>`).join("");
}

function renderRecents() {
  const list = $("#recent-list");
  const items = state.recents.slice(0, 7);
  if (items.length === 0) {
    list.innerHTML = `<div class="empty-state"><strong>Nothing launched yet</strong>Your recent sessions will appear here.</div>`;
    return;
  }
  list.innerHTML = items.map((r) => `
    <div class="recent-row">
      <span class="recent-dot" style="background:${vColor(r.version)}"></span>
      <div style="min-width:0">
        <div class="recent-name" title="${esc(r.path)}">${esc(basename(r.path))}</div>
        <div class="recent-path" title="${esc(r.path)}">${esc(truncateMiddle(r.path, 58))}</div>
      </div>
      <span class="recent-time">${esc(timeAgo(r.at))}</span>
      <button class="recent-again" data-launch="${esc(r.version)}" data-path="${esc(r.path)}" title="Open again in ${esc(r.version)}">Open</button>
    </div>`).join("");
}

/* ═══════════════ quick search ═══════════════ */

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function wireDashboard() {
  $("#goto-projects")?.addEventListener("click", () => goto("projects"));

  const input = $("#dash-search");
  const results = $("#dash-results");
  input?.addEventListener("input", debounce(() => renderDashboardSearch(input.value), 90));
  input?.addEventListener("focus", () => {
    if (input.value.trim()) renderDashboardSearch(input.value);
  });
  input?.addEventListener("keydown", (e) => {
    const items = $$(".dash-result", results);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!items.length) return;
      e.preventDefault();
      state.searchSel = Math.max(-1, Math.min(items.length - 1,
        state.searchSel + (e.key === "ArrowDown" ? 1 : -1)));
      items.forEach((el, i) => el.classList.toggle("is-active", i === state.searchSel));
      items[state.searchSel]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      const hit = state.results[state.searchSel >= 0 ? state.searchSel : 0];
      if (hit) launchHit(hit);
    } else if (e.key === "Escape") {
      input.value = "";
      renderDashboardSearch("");
    }
  });
  results?.addEventListener("click", (e) => {
    const row = e.target.closest(".dash-result");
    if (!row) return;
    const hit = state.results[Number(row.dataset.index)];
    if (hit) launchHit(hit);
  });
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#dash-search-wrap")) results?.classList.add("is-hidden");
  });

  $("#clear-recents-btn")?.addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "Clear launch history?",
      messageHTML: "Frequent and Recent will be emptied.",
      confirmLabel: "Clear history",
      danger: true,
    });
    if (!ok) return;
    await api.clearRecents();
    state.recents = [];
    renderRecents();
    renderFrequent();
    toast("History cleared", "ok");
  });

  // delegated clicks for launch/pin/copy from the lists
  document.addEventListener("click", onDelegatedAction);
}

/* Search and launch from the Dashboard itself: one type + Enter. */
let dashSearchSeq = 0;

async function renderDashboardSearch(query) {
  const container = $("#dash-results");
  if (!container) return;
  const q = String(query ?? "").trim();
  if (!q) {
    dashSearchSeq++;
    state.results = [];
    state.searchSel = -1;
    container.classList.add("is-hidden");
    container.innerHTML = "";
    return;
  }
  const seq = ++dashSearchSeq;
  try {
    const hits = await api.searchWorkspace(q, 40);
    if (seq !== dashSearchSeq) return;
    state.results = hits;
  } catch (err) {
    if (seq !== dashSearchSeq) return;
    state.results = [];
  }
  state.searchSel = state.results.length ? 0 : -1;
  if (!state.results.length) {
    container.innerHTML = `<div class="dash-result"><div class="dash-result-copy"><div class="dash-result-name">No matches</div><div class="dash-result-path">Nothing indexed matches “${esc(q)}”.</div></div></div>`;
  } else {
    container.innerHTML = state.results.map((hit, i) => `
      <div class="dash-result${i === 0 ? " is-active" : ""}" data-index="${i}" role="option" aria-selected="${i === 0}">
        <div class="dash-result-copy">
          <div class="dash-result-name">${esc(hit.name)}</div>
          <div class="dash-result-path">${esc(hit.root ? `${basename(hit.root)} · ${hit.rel || ""}` : hit.path)}</div>
        </div>
        <span class="dash-result-kind">${hit.kind === "dir" ? "folder" : "file"}</span>
      </div>`).join("");
  }
  container.classList.remove("is-hidden");
}

function launchHit(hit) {
  if (!hit) return;
  const version = defaultVersionId();
  if (!version) {
    toast("No installation detected", "error");
    return;
  }
  const folder = hit.kind === "dir" ? hit.path : wsDirname(hit.path);
  $("#dash-search")?.blur();
  $("#dash-results")?.classList.add("is-hidden");
  if ($("#dash-search")) $("#dash-search").value = "";
  state.results = [];
  state.searchSel = -1;
  launchFolder(folder, version);
}

function onDelegatedAction(e) {
  const t = e.target.closest("[data-launch],[data-unpin],[data-explorer],[data-pin],[data-copy],[data-shortcut],[data-remove-root],[data-restore-backup],[data-diff-backup]");
  if (!t) return;
  const path = t.dataset.path;
  if (t.dataset.launch) {
    e.stopPropagation();
    launchFolder(t.dataset.path, t.dataset.launch);
  } else if (t.dataset.unpin) {
    e.stopPropagation();
    api.removePin(t.dataset.unpin).then((pins) => { state.pins = pins; renderPinned(); renderBadges(); toast("Unpinned", "ok"); });
  } else if (t.dataset.explorer) {
    e.stopPropagation();
    api.openPath(t.dataset.explorer).catch((err) => toast(String(err), "error"));
  } else if (t.dataset.pin) {
    e.stopPropagation();
    togglePin(t.dataset.pin);
  } else if (t.dataset.copy) {
    e.stopPropagation();
    copyText(t.dataset.copy).then((ok) => toast(ok ? "Copied to clipboard" : "Copy failed", ok ? "ok" : "error"));
  } else if (t.dataset.shortcut) {
    e.stopPropagation();
    createShortcut(t.dataset.shortcut);
  } else if (t.dataset.removeRoot) {
    removeRoot(t.dataset.removeRoot);
  } else if (t.dataset.restoreBackup) {
    restoreBackup(t.dataset.restoreBackup);
  } else if (t.dataset.diffBackup) {
    openBackupDiff(t.dataset.diffBackup, t.dataset.backupVersion);
  }
}

async function togglePin(path) {
  const exists = state.pins.some((p) => p.path.toLowerCase() === path.toLowerCase());
  try {
    if (exists) {
      state.pins = await api.removePin(path);
      toast("Unpinned", "ok");
    } else {
      state.pins = await api.addPin(path);
      toast("Pinned", "ok");
    }
    renderPinned();
    renderFrequent();
    if (state.page === "projects") {
      renderProjects();
      renderProjectTree();
    }
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function defaultVersionId() {
  return state.versions.find((v) => v.is_default)?.id ?? state.versions[0]?.id ?? null;
}

function selectedProjectPath() {
  const sel = state.tree.selected;
  if (!sel) return null;
  return sel.kind === "dir" ? sel.path : wsDirname(sel.path);
}

function versionLabel(v) {
  const raw = String(v?.version ?? "").trim();
  if (!raw) return "detected";
  const first = raw.split(/\r?\n/)[0].trim();
  if (first.length <= 24 && /^v?\d\.\d/.test(first)) return first;
  return "detected";
}

/* Frequently used folders, derived from the launch history. */
function frequentFolders() {
  const map = new Map();
  for (const r of state.recents ?? []) {
    const key = r.path.toLowerCase();
    const hit = map.get(key);
    if (hit) {
      hit.count += 1;
      hit.at = r.at;
      hit.version = r.version;
    } else {
      map.set(key, { path: r.path, label: basename(r.path), count: 1, at: r.at, version: r.version });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || b.at - a.at);
}

function renderFrequent() {
  const host = $("#frequent-chips");
  const strip = $("#frequent-strip");
  if (!host) return;
  const all = frequentFolders();
  const items = all.slice(0, 5);
  if (strip) strip.classList.toggle("is-hidden", items.length === 0);
  host.innerHTML = items.map((f) => `
    <button class="frequent-chip" data-launch="${esc(f.version || defaultVersionId() || "")}" data-path="${esc(f.path)}"
            title="Open ${esc(f.path)} — launched ${f.count}×">
      <i style="background:${vColor(f.version || defaultVersionId())}"></i>
      <span>${esc(f.label)}</span><b>${f.count}×</b>
    </button>`).join("");
}

let projectSearchSeq = 0;
const SEARCH_LIMIT = 80;

async function renderProjectSearch(query) {
  const container = $("#projects-results");
  if (!container) return;
  const q = String(query ?? "").trim();

  if (!q) {
    projectSearchSeq++;
    state.results = [];
    state.searchSel = -1;
    const stats = state.tree.stats;
    container.innerHTML = `
      <div class="empty-state ws-search-empty">
        <strong>${wsCompact(stats?.total ?? 0)} indexed entries</strong>
        Type a folder or file name. Matches open in the tree.
      </div>`;
    return;
  }

  const seq = ++projectSearchSeq;
  try {
    const hits = await api.searchWorkspace(q, SEARCH_LIMIT);
    if (seq !== projectSearchSeq) return;
    state.results = hits;
  } catch (err) {
    if (seq !== projectSearchSeq) return;
    state.results = [];
  }
  state.searchSel = -1;

  if (!state.results.length) {
    container.innerHTML = `<div class="empty-state ws-search-empty"><strong>No matches</strong>Nothing indexed matches “${esc(q)}”.</div>`;
    return;
  }

  container.innerHTML = state.results.map((r) => {
    const isDir = r.kind === "dir";
    return `
      <button class="ws-result" data-ws-hit="${esc(r.path)}">
        <span class="ws-result-icon">${icon(isDir ? "folder" : r.is_agents ? "fileText" : wsFileIcon(r), 15)}</span>
        <span class="ws-result-copy">
          <span class="ws-result-name">${esc(r.name)}${r.is_agents ? `<span class="ws-tag ws-tag-agents">AGENTS.md</span>` : ""}</span>
          <span class="ws-result-path" title="${esc(r.path)}">${esc(basename(r.root || ""))}${r.rel ? ` · ${esc(truncateMiddle(r.rel, 68))}` : ""}</span>
        </span>
        <span class="ws-result-kind">${isDir ? "folder" : "file"}</span>
      </button>`;
  }).join("");

  if (state.results.length >= SEARCH_LIMIT) {
    const total = state.indexStats?.total ?? state.tree.stats?.total ?? 0;
    container.insertAdjacentHTML("beforeend",
      `<div class="list-cap">Showing the first ${SEARCH_LIMIT} of ${total.toLocaleString()} — refine your search.</div>`);
  }
}

async function launchFolder(path, versionId) {
  try {
    await api.launchOpencode(versionId, path);
    toast(`Opening ${basename(path)} in ${versionId}`, "ok");
    state.recents = await api.listRecents();
    renderRecents();
    renderFrequent();
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

async function createShortcut(path) {
  const def = defaultVersionId();
  if (!def) { toast("No installation to bind the shortcut to", "error"); return; }
  try {
    const created = await api.createShortcut(def, path);
    toast(`Desktop shortcut created: ${created}`, "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

/* ═══════════════ projects page ═══════════════ */

function effectiveRoots() {
  return state.indexStats?.roots?.map((r) => r.path) ?? [];
}

function wireProjectsPage() {
  $("#btn-tree-add-root")?.addEventListener("click", addIndexRoot);
  $("#btn-projects-rebuild").addEventListener("click", () => rebuildWorkspaceIndex(true));
}

function renderIndexMeta() {
  const s = state.indexStats;
  const text = s
    ? `${s.total.toLocaleString()} folders · ${s.projects.toLocaleString()} projects · indexed ${s.built_at ? timeAgo(s.built_at) : "never"}`
    : "–";
  const a = $("#projects-index-meta");
  if (a) a.dataset.folderIndex = text;
}

async function removeRoot(path) {
  const ok = await confirmDialog({
    title: "Remove index root?",
    messageHTML: `Folders under<br><code>${esc(path)}</code><br>will disappear from search results. Your files are untouched.`,
    confirmLabel: "Remove root",
    danger: true,
  });
  if (!ok) return;
  const current = effectiveRoots().filter((p) => p.toLowerCase() !== path.toLowerCase());
  try {
    await api.updateSettings({ scan_roots: current });
    state.settings = await api.getSettings();
    await api.rebuildIndex();
    await api.rebuildWorkspaceIndex();
    await refreshIndexOnly();
    resetWorkspaceTree();
    renderSettings();
    toast("Root removed", "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function renderProjects() {
  renderIndexMeta();
}

/* ═══════════════ project tree ═══════════════ */

const WS_CODE_EXT = new Set([
  "rs", "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "go", "java", "kt", "kts", "c", "h",
  "cpp", "hpp", "cc", "cs", "rb", "php", "swift", "scala", "sh", "ps1", "bat", "cmd",
  "html", "htm", "css", "scss", "sass", "less", "vue", "svelte", "json", "jsonc",
  "toml", "yaml", "yml", "xml", "sql", "graphql", "proto", "lua", "dart", "ex", "exs",
]);
const WS_IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif", "tiff"]);
const WS_TEXT_EXT = new Set(["md", "mdx", "txt", "log", "csv", "tsv", "env", "ini", "cfg", "conf", "lock"]);

function wsFileIcon(entry) {
  const name = (entry?.name ?? entry?.path ?? "").toLowerCase();
  if (name.endsWith("agents.md") || name.endsWith("readme.md")) return "fileText";
  const ext = (entry?.ext || name.split(".").pop() || "").toLowerCase();
  if (WS_IMAGE_EXT.has(ext)) return "fileImage";
  if (WS_CODE_EXT.has(ext)) return "fileCode";
  if (WS_TEXT_EXT.has(ext)) return "fileText";
  return "file";
}

function wsCompact(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n ?? 0);
}

function wsPathKey(path) {
  return String(path ?? "").toLowerCase();
}

function wsDirname(path) {
  const clean = String(path ?? "").replace(/[\\/]+$/, "");
  const idx = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
  return idx > 0 ? clean.slice(0, idx) : clean;
}

function wsIsSelected(path) {
  return wsPathKey(state.tree.selected?.path) === wsPathKey(path);
}

function resetWorkspaceTree() {
  const ws = state.tree;
  ws.loaded.clear();
  ws.expanded.clear();
  ws.loading.clear();
  ws.entries.clear();
  ws.selected = null;
  ws.results = [];
  ws.started = false;
}

function wireProjectTree() {
  const input = $("#projects-search");
  input?.addEventListener("input", debounce(() => renderProjectSearch(input.value), 160));

  const tree = $("#projects-tree");
  tree?.addEventListener("click", onProjectTreeClick);
  tree?.addEventListener("click", (e) => {
    const menu = e.target.closest("[data-ws-launch-menu]");
    if (menu) {
      e.stopPropagation();
      openLaunchChooser(menu.dataset.wsLaunchMenu);
      return;
    }
    const btn = e.target.closest("[data-ws-launch]");
    if (!btn) return;
    e.stopPropagation();
    launchFolder(btn.dataset.wsPath, btn.dataset.wsLaunch);
  });
  tree?.addEventListener("keydown", (e) => {
    const row = e.target.closest("[data-ws-dir]");
    if (!row) return;
    // Enter toggles the folder (like every file tree); Ctrl+Enter launches it.
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const version = defaultVersionId();
      if (version) launchFolder(row.dataset.wsDir, version);
    }
  });
  tree?.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = $$("#projects-tree .ws-row");
    if (!rows.length) return;
    const current = rows.indexOf(document.activeElement);
    if (current < 0) return;
    e.preventDefault();
    const next = rows[(current + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length];
    next?.focus();
  });
  $("#projects-results")?.addEventListener("click", onProjectResultsClick);
  $("#projects-results")?.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = $$("#projects-results .ws-result");
    if (!items.length) return;
    e.preventDefault();
    const current = items.indexOf(document.activeElement);
    const next = items[(current + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
    next?.focus();
  });
  $("#projects-detail")?.addEventListener("click", onProjectDetailClick);
}

/* "Open in …" chooser: pick the installation for one folder. */
function openLaunchChooser(path) {
  if (!state.versions.length) { toast("No installation detected", "error"); return; }
  openModal({
    title: `Open ${basename(path)} in…`,
    bodyHTML: `
      <div class="setting-hint" style="font-family:var(--mono)">${esc(path)}</div>
      <div class="vchips launch-chooser">${versionChipsHTML(path)}</div>`,
    actions: [{ label: "Cancel", kind: "ghost" }],
  });
}

async function ensureProjectTree() {
  const ws = state.tree;
  if (ws.started) return;
  ws.started = true;
  if (!ws.stats) await loadWorkspaceStats();
  if ((ws.roots ?? []).some((r) => r.exists) && !ws.stats?.built_at) {
    try {
      ws.stats = await api.rebuildWorkspaceIndex();
      ws.roots = ws.stats.roots ?? [];
    } catch (err) {
      toast(String(err?.message ?? err), "error");
    }
  }
  await loadWorkspaceRootLevels();
  if (!ws.selected) {
    const first = (ws.roots ?? []).find((r) => r.exists);
    if (first) {
      ws.selected = { path: first.path, name: first.name, kind: "dir", size: 0, modified: 0, is_agents: false };
    }
  }
}

async function ensureProjectPage() {
  await ensureProjectTree();
  renderProjectTree();
  renderProjectSearch($("#projects-search")?.value ?? "");
}

async function loadWorkspaceStats() {
  try {
    const stats = await api.workspaceStats();
    state.tree.stats = stats;
    state.tree.roots = stats.roots ?? [];
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

async function loadWorkspaceRootLevels() {
  const ws = state.tree;
  const roots = (ws.roots ?? []).filter((r) => r.exists);
  await Promise.all(roots.map(async (root) => {
    ws.expanded.add(root.path);
    await loadWorkspaceDir(root.path, { render: false });
  }));
}

function renderProjectTree() {
  const ws = state.tree;
  const stats = ws.stats;
  // Keep the keyboard focus on the same row across re-renders.
  const active = document.activeElement;
  const focusKey = active?.closest?.("[data-ws-dir],[data-ws-file]")?.dataset?.wsDir
    ?? active?.closest?.("[data-ws-file]")?.dataset?.wsFile;

  const count = $("#projects-root-count");
  if (count) count.textContent = `${ws.roots.length} root${ws.roots.length === 1 ? "" : "s"}`;

  const chip = $("#projects-index-chip");
  if (chip) {
    chip.textContent = stats?.built_at ? "indexed" : "not indexed";
    chip.classList.toggle("chip-ok", Boolean(stats?.built_at && !stats?.truncated));
    chip.classList.toggle("chip-warn", Boolean(stats?.truncated));
  }

  const meta = $("#projects-index-meta");
  if (meta) {
    meta.textContent = stats
      ? `${(stats.files ?? 0).toLocaleString()} files · ${(stats.folders ?? 0).toLocaleString()} folders · indexed ${stats.built_at ? timeAgo(stats.built_at) : "never"}${stats.truncated ? " · capped" : ""}`
      : "–";
  }

  renderProjectTreeHost();
  renderProjectDetail();

  if (focusKey) {
    const again = $$("#projects-tree [data-ws-dir],[data-ws-file]")
      .find((el) => (el.dataset.wsDir ?? el.dataset.wsFile) === focusKey);
    again?.focus();
  }
}

function projectTreeHTML() {
  const ws = state.tree;
  if (ws.roots.length === 0) {
    return `
      <div class="empty-state ws-empty">
        <strong>No folders yet</strong>
        Use “Add root” to choose a folder to browse and launch.
      </div>`;
  }
  return ws.roots.map((root) => wsRootHTML(root)).join("");
}

function renderProjectTreeHost() {
  const host = $("#projects-tree");
  if (host) host.innerHTML = projectTreeHTML();
}

function wsRootHTML(root) {
  const ws = state.tree;
  const open = ws.expanded.has(root.path);
  const selected = wsIsSelected(root.path) ? " is-selected" : "";
  const entries = ws.loaded.get(root.path);
  return `
    <div class="ws-node ws-root-node">
      <button class="ws-row ws-root-row${selected}" data-ws-dir="${esc(root.path)}" data-depth="0"
              role="treeitem" aria-level="1" aria-expanded="${open}" aria-selected="${Boolean(selected)}"
              title="${esc(root.path)}">
        <span class="ws-chevron${open ? " open" : ""}">${icon("chevron", 12)}</span>
        <span class="ws-icon">${icon(open ? "folderOpen" : "folder", 15)}</span>
        <span class="ws-name">${esc(root.name)}</span>
        ${root.exists ? "" : `<span class="ws-tag ws-tag-missing">missing</span>`}
        <span class="ws-count">${entries ? entries.length : ""}</span>
      </button>
      ${wsRowActions(root.path)}
      <button class="ws-root-remove" data-remove-root="${esc(root.path)}" title="Remove root from the index">${icon("x", 12)}</button>
      <div class="ws-children">${open ? wsChildrenHTML(root.path, entries, 1) : ""}</div>
    </div>`;
}

/* One-click launch for every folder row, plus a chooser for a specific
   installation, so a folder never has to be selected and scrolled to. */
function wsRowActions(path) {
  const def = defaultVersionId();
  if (!def) return "";
  return `
    <span class="ws-row-launch">
      <button class="ws-row-launch-btn is-play" data-ws-launch="${esc(def)}" data-ws-path="${esc(path)}"
              title="Open in ${esc(def)}">${icon("play", 12)}</button>
      <button class="ws-row-launch-btn" data-ws-launch-menu="${esc(path)}" title="Open in another installation">${icon("chevron", 12)}</button>
    </span>
    ${wsPinButton(path)}`;
}

function wsPinButton(path) {
  const on = state.pins.some((p) => p.path.toLowerCase() === path.toLowerCase());
  return `<button class="ws-row-pin${on ? " pinned" : ""}" data-pin="${esc(path)}"
            aria-pressed="${on}" aria-label="${on ? "Unpin" : "Pin"} folder"
            title="${on ? "Unpin" : "Pin to Dashboard"}">${icon(on ? "starFilled" : "star", 13)}</button>`;
}

function wsChildrenHTML(dir, entries, depth) {
  const ws = state.tree;
  if (ws.loading.has(dir)) {
    return `<div class="ws-loading" style="--depth:${depth}">Loading…</div>`;
  }
  if (!entries) return "";
  if (!entries.length) {
    return `<div class="ws-empty-dir" style="--depth:${depth}">empty folder</div>`;
  }
  return entries.map((entry) => wsEntryHTML(entry, depth)).join("");
}

function wsEntryHTML(entry, depth) {
  const ws = state.tree;
  const pad = `--depth:${depth}`;
  if (entry.kind === "dir") {
    const open = ws.expanded.has(entry.path);
    const selected = wsIsSelected(entry.path) ? " is-selected" : "";
    const children = ws.loaded.get(entry.path);
    return `
      <div class="ws-node">
        <button class="ws-row${selected}" data-ws-dir="${esc(entry.path)}" data-depth="${depth}" style="${pad}"
                role="treeitem" aria-level="${depth + 1}" aria-expanded="${open}" aria-selected="${Boolean(selected)}"
                title="${esc(entry.path)}">
          <span class="ws-chevron${open ? " open" : ""}">${icon("chevron", 12)}</span>
          <span class="ws-icon">${icon(open ? "folderOpen" : "folder", 14)}</span>
          <span class="ws-name">${esc(entry.name)}</span>
        </button>
        ${wsRowActions(entry.path)}
        <div class="ws-children">${open ? wsChildrenHTML(entry.path, children, depth + 1) : ""}</div>
      </div>`;
  }
  const selected = wsIsSelected(entry.path) ? " is-selected" : "";
  return `
    <button class="ws-row ws-file-row${selected}${entry.is_agents ? " ws-agents-file" : ""}" data-ws-file="${esc(entry.path)}" data-depth="${depth}" style="${pad}" title="${esc(entry.path)}">
      <span class="ws-chevron ws-chevron-empty"></span>
      <span class="ws-icon">${icon(entry.is_agents ? "fileText" : wsFileIcon(entry), 14)}</span>
      <span class="ws-name">${esc(entry.name)}</span>
      ${entry.is_agents ? `<span class="ws-tag ws-tag-agents">AGENTS.md</span>` : ""}
    </button>`;
}

async function loadWorkspaceDir(path, { render = true } = {}) {
  const ws = state.tree;
  if (ws.loaded.has(path) || ws.loading.has(path)) return;
  ws.loading.add(path);
  if (render) renderProjectTree();
  try {
    const entries = await api.listWorkspaceDir(path);
    ws.loaded.set(path, entries);
    for (const entry of entries) ws.entries.set(wsPathKey(entry.path), entry);
  } catch (err) {
    ws.loaded.set(path, []);
    toast(String(err?.message ?? err), "error");
  } finally {
    ws.loading.delete(path);
    if (render) renderProjectTree();
  }
}

async function toggleWorkspaceDir(path) {
  const ws = state.tree;
  ws.selected = ws.entries.get(wsPathKey(path)) ?? { path, name: basename(path), kind: "dir" };
  if (ws.expanded.has(path)) {
    ws.expanded.delete(path);
    renderProjectTree();
    return;
  }
  ws.expanded.add(path);
  renderProjectTree();
  await loadWorkspaceDir(path);
}

function selectWorkspaceEntry(path, kind, extra = {}) {
  const ws = state.tree;
  const entry = ws.entries.get(wsPathKey(path));
  ws.selected = entry ?? {
    path,
    name: basename(path),
    kind,
    size: extra.size ?? 0,
    modified: extra.modified ?? 0,
    is_agents: Boolean(extra.is_agents),
  };
  renderProjectTreeAndDetail();
}

function renderProjectTreeAndDetail() {
  // Re-render only the selection highlight and the detail card.
  const host = $("#projects-tree");
  if (host) {
    $$(".ws-row.is-selected", host).forEach((el) => el.classList.remove("is-selected"));
    const target = [...host.querySelectorAll("[data-ws-dir],[data-ws-file]")]
      .find((el) => wsPathKey(el.dataset.wsDir ?? el.dataset.wsFile) === wsPathKey(state.tree.selected?.path));
    target?.classList.add("is-selected");
  }
  renderProjectDetail();
}

function onProjectTreeClick(e) {
  const dir = e.target.closest("[data-ws-dir]");
  if (dir) {
    toggleWorkspaceDir(dir.dataset.wsDir);
    return;
  }
  const file = e.target.closest("[data-ws-file]");
  if (file) {
    selectWorkspaceEntry(file.dataset.wsFile, "file");
  }
}

function renderProjectDetail() {
  const host = $("#projects-detail");
  if (!host) return;
  const sel = state.tree.selected;
  if (!sel) {
    host.innerHTML = `
      <div class="ws-detail-empty">
        <span class="ws-detail-hint">Select a file or folder to see actions. AGENTS.md files open straight in the editor.</span>
      </div>`;
    return;
  }

  const isDir = sel.kind === "dir";
  const isAgents = Boolean(sel.is_agents) || /(^|[\\/])agents\.md$/i.test(sel.path);
  const metaBits = [];
  if (!isDir) {
    if (sel.size) metaBits.push(agentsSizeLabel(sel.size));
    if (sel.modified) metaBits.push(`updated ${timeAgo(sel.modified)}`);
  }
  const launchPath = isDir ? sel.path : wsDirname(sel.path);

  host.innerHTML = `
    <div class="ws-detail-head">
      <span class="ws-detail-icon">${icon(isDir ? "folderOpen" : isAgents ? "fileText" : wsFileIcon(sel), 18)}</span>
      <div class="ws-detail-copy">
        <div class="ws-detail-name">${esc(sel.name)}</div>
        <div class="ws-detail-path" title="${esc(sel.path)}">${esc(truncateMiddle(sel.path, 96))}</div>
        ${isDir ? "" : `<div class="ws-detail-meta">${metaBits.join(" · ") || "file"}</div>`}
      </div>
    </div>
    ${state.versions.length
      ? `<div class="ws-detail-launch"><span class="ws-detail-launch-label">${isDir ? "Launch in" : "Launch parent folder in"}</span><div class="vchips">${versionChipsHTML(launchPath)}</div></div>`
      : ""}
    <div class="ws-detail-actions">
      ${isDir || isAgents
        ? `<button class="btn btn-ghost btn-sm" data-ws-agents="${esc(isDir ? sel.path : wsDirname(sel.path))}" title="Edit the AGENTS.md of this folder">${icon("edit", 13)} AGENTS.md</button>`
        : `<button class="btn btn-ghost btn-sm" data-ws-open="${esc(sel.path)}">${icon("external", 13)} Open file</button>`}
      ${isDir ? `<button class="btn btn-ghost btn-sm" data-ws-new="${esc(sel.path)}">${icon("plus", 13)} New folder</button>` : ""}
      <button class="btn btn-ghost btn-sm" data-ws-open="${esc(isDir ? sel.path : wsDirname(sel.path))}">${icon("folder", 13)} ${isDir ? "Reveal" : "Reveal folder"}</button>
      <button class="btn btn-ghost btn-sm" data-ws-copy="${esc(sel.path)}">${icon("copy", 12)} Copy path</button>
      ${isDir ? `<button class="btn btn-ghost btn-sm" data-shortcut="${esc(sel.path)}" title="Create a desktop shortcut">${icon("desktop", 13)} Shortcut</button>` : ""}
    </div>`;
}

function onProjectDetailClick(e) {
  const next = e.target.closest("[data-ws-new]");
  if (next) {
    openNewFolderModal(next.dataset.wsNew);
    return;
  }
  const agents = e.target.closest("[data-ws-agents]");
  if (agents) {
    openWorkspaceAgents(agents.dataset.wsAgents);
    return;
  }
  const open = e.target.closest("[data-ws-open]");
  if (open) {
    api.openPath(open.dataset.wsOpen).catch((err) => toast(String(err?.message ?? err), "error"));
    return;
  }
  const copy = e.target.closest("[data-ws-copy]");
  if (copy) {
    copyText(copy.dataset.wsCopy).then((ok) =>
      toast(ok ? "Path copied" : "Copy failed", ok ? "ok" : "error"));
  }
}

async function openWorkspaceAgents(folder) {
  try {
    const path = await api.workspaceAgentsPath(folder);
    const entries = await api.listWorkspaceDir(folder);
    const exists = entries.some((entry) => entry.is_agents);
    openAgentsEditor(path, "project", exists, () => refreshWorkspaceFolder(folder));
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

async function refreshWorkspaceFolder(folder) {
  const ws = state.tree;
  ws.loaded.delete(folder);
  if (ws.expanded.has(folder)) await loadWorkspaceDir(folder);
  ws.selected = ws.entries.get(wsPathKey(folder)) ?? ws.selected;
  renderProjectTree();
}

async function onProjectResultsClick(e) {
  const btn = e.target.closest("[data-ws-hit]");
  if (!btn) return;
  const hit = state.results.find((r) => wsPathKey(r.path) === wsPathKey(btn.dataset.wsHit));
  if (!hit) return;
  state.tree.selected = {
    path: hit.path,
    name: hit.name,
    kind: hit.kind,
    size: 0,
    modified: 0,
    is_agents: hit.is_agents,
  };
  // Reveal the match in the tree, then scroll it into view.
  await revealInTree(hit.path);
  renderProjectTreeAndDetail();
  $$(".ws-result.is-selected").forEach((el) => el.classList.remove("is-selected"));
  btn.classList.add("is-selected");
  const row = $$("#projects-tree [data-ws-dir],[data-ws-file]")
    .find((el) => (el.dataset.wsDir ?? el.dataset.wsFile) === hit.path);
  row?.scrollIntoView({ block: "center" });
}

/* Expand the tree down to a path so a search hit is visible in context. */
async function revealInTree(path) {
  const ws = state.tree;
  const parts = String(path).split(/[\\/]+/).filter(Boolean);
  if (!parts.length) return;
  let cur = parts[0].includes(":") ? `${parts[0]}\\` : parts[0];
  for (const seg of parts.slice(1)) {
    cur = `${cur.replace(/[\\/]+$/, "")}\\${seg}`;
    if (!ws.loaded.has(cur)) await loadWorkspaceDir(cur, { render: false });
    ws.expanded.add(cur);
  }
}

async function rebuildWorkspaceIndex(notify) {
  const ws = state.tree;
  if (ws.building) return;
  ws.building = true;
  const btn = $("#btn-projects-rebuild");
  btn?.classList.add("spinning");
  if (notify) toast("Rebuilding index…", "info");
  try {
    // Both indexes back the two search surfaces (palette + tree), so rebuild both.
    await api.rebuildIndex();
    const stats = await api.rebuildWorkspaceIndex();
    ws.stats = stats;
    ws.roots = stats.roots ?? [];
    resetWorkspaceTree();
    ws.stats = stats;
    ws.roots = stats.roots ?? [];
    ws.started = true;
    await loadWorkspaceRootLevels();
    const firstRoot = (ws.roots ?? []).find((r) => r.exists);
    if (firstRoot) {
      ws.selected = { path: firstRoot.path, name: firstRoot.name, kind: "dir", size: 0, modified: 0, is_agents: false };
    }
    renderProjectTree();
    renderProjectSearch($("#projects-search")?.value ?? "");
    renderBadges();
    if (notify) toast(`Index ready: ${(stats.total ?? 0).toLocaleString()}`, "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  } finally {
    ws.building = false;
    btn?.classList.remove("spinning");
  }
}

async function addIndexRoot() {
  const picked = await pickFolder("Add a folder to the tree and index");
  if (!picked) return;
  const current = effectiveRoots();
  if (current.some((p) => p.toLowerCase() === picked.toLowerCase())) {
    toast("Already added", "info");
    return;
  }
  try {
    await api.updateSettings({ scan_roots: [...current, picked] });
    state.settings = await api.getSettings();
    toast("Indexing…", "info");
    await api.rebuildIndex();
    const stats = await api.rebuildWorkspaceIndex();
    await refreshIndexOnly();
    resetWorkspaceTree();
    state.tree.stats = stats;
    state.tree.roots = stats.roots ?? [];
    state.tree.started = true;
    state.tree.selected = { path: picked, name: basename(picked), kind: "dir", size: 0, modified: 0, is_agents: false };
    await loadWorkspaceRootLevels();
    renderProjectTree();
    renderProjects();
    renderSettings();
    renderBadges();
    toast(`Added ${basename(picked)}`, "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function newFolderParentPath(override) {
  if (override) return override;
  const sel = state.tree.selected;
  if (sel) return sel.kind === "dir" ? sel.path : wsDirname(sel.path);
  return (state.tree.roots ?? []).find((r) => r.exists)?.path ?? null;
}

function openNewFolderModal(overrideParent) {
  const parent = newFolderParentPath(overrideParent);
  if (!parent) {
    toast("Add a root first", "info");
    return;
  }
  openModal({
    title: "New folder",
    bodyHTML: `
      <div class="setting-hint" style="font-family:var(--mono)">${esc(parent)}</div>
      <div class="field"><label for="new-folder-name">Folder name</label>
        <input id="new-folder-name" type="text" placeholder="e.g. my-project" autocomplete="off" spellcheck="false" />
      </div>
      <div class="setting-hint">Created inside the selected folder.</div>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Create folder", kind: "primary",
        onClick: async () => {
          const name = $("#new-folder-name").value.trim();
          if (!name) throw new Error("Folder name is empty");
          if (/[/\\:*?"<>|]/.test(name) || name === "." || name === "..") {
            throw new Error('Folder name cannot contain / \\ : * ? " < > |');
          }
          const created = await api.createWorkspaceFolder(parent, name);
          toast(`Created ${basename(created)}`, "ok");
          const ws = state.tree;
          ws.loaded.delete(parent);
          ws.expanded.add(parent);
          await loadWorkspaceDir(parent, { render: false });
          ws.selected = { path: created, name: basename(created), kind: "dir", size: 0, modified: 0, is_agents: false };
          ws.entries.set(wsPathKey(created), { path: created, name: basename(created), kind: "dir", size: 0, modified: 0, is_agents: false });
          renderProjectTree();
          try {
            const stats = await api.rebuildWorkspaceIndex();
            state.tree.stats = stats;
            state.tree.roots = stats.roots ?? [];
            renderProjectTree();
            renderProjectSearch($("#projects-search")?.value ?? "");
            renderBadges();
          } catch (_) {
            /* index will refresh on next rebuild */
          }
        },
      },
    ],
  });
  setTimeout(() => {
    const input = $("#new-folder-name");
    input?.focus();
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $(".modal-foot .btn-primary")?.click();
      }
    });
  }, 30);
}

/* ═══════════════ versions page ═══════════════ */

function wireVersionsActions() {
  $("#btn-rescan-versions").addEventListener("click", async () => {
    await refreshVersions();
    await refreshMatrixData();
    toast("Rescanned PATH", "ok");
  });
  $("#btn-backup-versions").addEventListener("click", backupNow);
}

function renderVersionCards() {
  const grid = $("#versions-grid");
  if (state.versions.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;padding:48px 24px">
        <strong>No installations on PATH</strong>
        Install opencode, then rescan.
        <div style="margin-top:14px"><button class="btn btn-primary" id="empty-rescan">${icon("refresh", 15)} Rescan</button></div>
      </div>`;
    $("#empty-rescan")?.addEventListener("click", () => { refreshVersions(); });
    return;
  }

  grid.innerHTML = state.versions.map((v) => {
    const pct = v.mcp_total > 0 ? Math.round((v.mcp_enabled / v.mcp_total) * 100) : 0;
    const ver = /^v/i.test(v.version) ? v.version : `v${v.version}`;
    // "Healthy" would imply a health check. This page only knows whether the
    // config file exists and can be read, so say exactly that.
    const configState = v.config_error
      ? `<span class="dot dot-err" aria-hidden="true"></span> config unreadable`
      : v.has_config
        ? `<span class="dot dot-ok" aria-hidden="true"></span> config readable`
        : `<span class="dot dot-warn" aria-hidden="true"></span> no config file`;
    const initials = (v.id.replace(/^opencode[-_.]?/i, "").slice(0, 3) || "oc").toUpperCase();
    return `
    <article class="version-card ${v.is_default ? "is-default" : ""}" style="--vc:${vColor(v.id)}">
      <div class="vc-head">
        <div class="vc-avatar" aria-hidden="true"><span>${esc(initials)}</span></div>
        <div class="vc-main">
          <div class="vc-name">
            <span class="vc-name-text" title="${esc(v.id)}">${esc(v.name)}</span>
            <button class="vc-name-edit" data-rename="${esc(v.id)}" title="Rename display name" aria-label="Rename ${esc(v.id)}">${icon("edit", 12)}</button>
          </div>
          <div class="vc-status"><span class="vc-version">${esc(ver)}</span>${configState}</div>
        </div>
        <button class="vc-default-btn ${v.is_default ? "is-default" : ""}" data-set-default="${esc(v.id)}" title="${v.is_default ? "Release default" : "Set as default"}" aria-pressed="${v.is_default}">${icon(v.is_default ? "starFilled" : "star", 12)}<span>${v.is_default ? "Default" : "Set default"}</span></button>
      </div>

      <div class="vc-meta">
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("terminal", 12)} Binary</span>
          <span class="vc-meta-value">${esc(v.binary)}</span>
          <button class="mini-link" data-copy="${esc(v.binary)}" title="Copy path">${icon("copy", 12)}<span>copy</span></button>
        </div>
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("fileCode", 12)} Config</span>
          <span class="vc-meta-value">${esc(v.config_file)}</span>
          <span class="vc-meta-links">
            <button class="mini-link" data-open-config-file="${esc(v.id)}" title="Open config file">${icon("external", 12)}<span>open</span></button>
            <button class="mini-link" data-copy="${esc(v.config_file)}" title="Copy path">${icon("copy", 12)}<span>copy</span></button>
          </span>
        </div>
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("home", 12)} Config set</span>
          <span class="vc-meta-value">${v.wrapper ? "Own config folder (isolated)" : "System-wide user config"}</span>
          <span class="vc-meta-spacer" aria-hidden="true"></span>
        </div>
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("zap", 12)} Launch args</span>
          <span class="vc-meta-value">${state.launchArgs[v.id] ? esc(state.launchArgs[v.id]) : "None"}</span>
          <button class="mini-link" data-edit-args="${esc(v.id)}" title="Default arguments">${icon("edit", 12)}<span>edit</span></button>
        </div>
      </div>

      <div class="vc-bars">
        <div class="vc-bar-row">
          <span class="vc-bar-label">${icon("server", 12)} MCP</span>
          <div class="vc-bar" aria-hidden="true"><div class="vc-bar-fill" style="width:${pct}%"></div></div>
          <span class="vc-bar-value">${v.mcp_enabled} of ${v.mcp_total} on</span>
        </div>
        <div class="vc-bar-row vc-count-row">
          <span class="vc-bar-label">${icon("package", 12)} Skills</span>
          <span class="vc-bar-value vc-count-value">${v.skills_local} local · ${v.skills_shared} shared</span>
        </div>
      </div>

      ${v.config_error ? `<div class="vc-error">${icon("alert", 14)}<span>${esc(v.config_error)}</span></div>` : ""}

      <div class="vc-actions">
        <button class="btn btn-ghost btn-sm" data-open-config-file="${esc(v.id)}">${icon("file", 14)} Config file</button>
        <button class="btn btn-ghost btn-sm" data-open-config-folder="${esc(v.id)}">${icon("folder", 14)} Folder</button>
        <button class="btn btn-ghost btn-sm" data-edit-config="${esc(v.id)}">${icon("edit", 14)} Edit JSON</button>
      </div>
    </article>`;
  }).join("");

  $$("[data-set-default]", grid).forEach((b) => b.addEventListener("click", () => setDefault(b.dataset.setDefault)));
  $$("[data-rename]", grid).forEach((b) => b.addEventListener("click", () => renamePrompt(b.dataset.rename)));
  $$("[data-open-config-file]", grid).forEach((b) => b.addEventListener("click", () => api.openConfigFile(b.dataset.openConfigFile).catch((e) => toast(String(e), "error"))));
  $$("[data-open-config-folder]", grid).forEach((b) => b.addEventListener("click", () => api.openConfigFolder(b.dataset.openConfigFolder).catch((e) => toast(String(e), "error"))));
  $$("[data-edit-config]", grid).forEach((b) => b.addEventListener("click", () => editConfigRaw(b.dataset.editConfig)));
  $$("[data-edit-args]", grid).forEach((b) => b.addEventListener("click", () => editLaunchArgs(b.dataset.editArgs)));
}

async function setDefault(versionId) {
  const v = state.versions.find((x) => x.id === versionId);
  const next = v?.is_default ? "auto" : versionId;
  try {
    await api.updateSettings({ default_version: next });
    state.settings = await api.getSettings();
    await refreshVersions();
    renderSettings();
    toast(next === "auto" ? "Default released back to auto" : `Default installation set to ${versionId}`, "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function renamePrompt(versionId) {
  const current = state.versions.find((v) => v.id === versionId)?.name ?? versionId;
  openModal({
    title: `Rename “${versionId}”`,
    bodyHTML: `
      <div class="field"><label for="alias-input">Display name</label>
        <input id="alias-input" type="text" value="${esc(current)}" placeholder="${esc(versionId)}" spellcheck="false" />
        <span class="setting-hint">Empty resets to ${esc(versionId)}.</span>
      </div>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Save", kind: "primary",
        onClick: async () => {
          const value = $("#alias-input").value.trim();
          await api.setAlias(versionId, value);
          await refreshVersions();
          toast("Display name updated", "ok");
        },
      },
    ],
  });
  setTimeout(() => $("#alias-input")?.focus(), 30);
}

async function editConfigRaw(versionId) {
  let raw;
  try {
    raw = await api.getConfigRaw(versionId);
  } catch (err) {
    toast(String(err?.message ?? err), "error");
    return;
  }
  openModal({
    title: `Edit ${versionId} — opencode.json`,
    wide: true,
    bodyHTML: `
      ${editorBarHTML("json")}
      <div class="setting-hint">A timestamped backup is created before writing. Valid JSON only.</div>
      <textarea class="json-editor" id="raw-config-editor" spellcheck="false">${esc(raw)}</textarea>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Save changes", kind: "primary",
        onClick: async () => {
          const text = $("#raw-config-editor").value;
          await api.saveConfigRaw(versionId, text);
          toast("Config saved (backup created)", "ok");
          await refreshVersions();
          await refreshMatrixData();
        },
      },
    ],
  });
  wireEditorBar({ mode: "json", id: "raw-config-editor" });
}

/* ═══════════════ health page ═══════════════ */

function wireHealthPage() {
  $("#btn-health-copy").addEventListener("click", async () => {
    const lines = [
      "OpenCode Control Centre — health report",
      `Generated: ${new Date().toLocaleString()}`,
      `Installations: ${state.versions.length}`,
      "",
    ];
    if (!state.diagnostics.length) {
      lines.push("No findings — everything looks healthy.");
    } else {
      for (const d of state.diagnostics) {
        lines.push(`[${d.severity.toUpperCase()}] ${d.title}${d.version_id ? ` (${d.version_id})` : ""}`);
        lines.push(`  ${d.detail}`);
      }
    }
    const ok = await copyText(lines.join("\n"));
    toast(ok ? "Report copied" : "Copy failed", ok ? "ok" : "error");
  });
  $("#btn-health-run").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.classList.add("spinning");
    btn.disabled = true;
    try {
      await refreshHealth();
      state.indexStats = await api.indexStats();
      renderIndexMeta();
      toast("Health checks complete", "ok");
    } catch (err) {
      toast(String(err?.message ?? err), "error");
    } finally {
      btn.classList.remove("spinning");
      btn.disabled = false;
    }
  });
}

async function refreshHealth() {
  try {
    state.diagnostics = await api.getDiagnostics();
    state.healthCheckedAt = Math.floor(Date.now() / 1000);
  } catch (err) {
    state.diagnostics = [];
    toast(String(err?.message ?? err), "error");
  }
  renderHealth();
  renderBadges();
}

function healthSumCard(severity, value, label, iconName) {
  return `
    <div class="health-sum-card ${severity}">
      <div class="health-sum-icon">${icon(iconName, 18)}</div>
      <div>
        <div class="health-sum-value">${value}</div>
        <div class="health-sum-label">${esc(label)}</div>
      </div>
    </div>`;
}

function renderHealth() {
  const host = $("#health-list");
  if (!host) return;
  const diags = state.diagnostics ?? [];
  const errors = diags.filter((d) => d.severity === "error").length;
  const warns = diags.filter((d) => d.severity === "warn").length;
  const infos = diags.filter((d) => d.severity === "info").length;
  const score = Math.max(0, Math.min(100, 100 - errors * 20 - warns * 7 - infos));
  const tone = score >= 85 ? "good" : score >= 60 ? "warn" : "bad";

  const summary = $("#health-summary");
  if (summary) {
    summary.innerHTML = `
      <div class="health-score-card ${tone}">
        <div class="health-score-ring" style="--score:${score}"><span>${score}</span></div>
        <div>
          <div class="health-score-label">Health score</div>
          <div class="health-score-sub">${diags.length === 0 ? "No findings" : `${diags.length} finding${diags.length === 1 ? "" : "s"}`}</div>
        </div>
      </div>
      ${healthSumCard("error", errors, "Errors", "xCircle")}
      ${healthSumCard("warn", warns, "Warnings", "alert")}
      ${healthSumCard("info", infos, "Suggestions", "info")}`;
  }

  const updated = $("#health-updated");
  if (updated) {
    updated.textContent = state.healthCheckedAt ? `checked ${timeAgo(state.healthCheckedAt)}` : "not run yet";
  }

  if (diags.length === 0) {
    host.innerHTML = `
      <div class="health-clear">
        <div class="health-clear-icon">${icon("checkCircle", 34)}</div>
        <div>
          <div class="health-clear-title">Everything looks healthy</div>
          <div class="health-clear-sub">Installations, config files, skill links and index roots all check out.</div>
        </div>
      </div>`;
    return;
  }

  const iconFor = { error: "xCircle", warn: "alert", info: "info" };
  host.innerHTML = diags.map((d) => `
    <div class="health-item ${esc(d.severity)}">
      <div class="health-item-icon">${icon(iconFor[d.severity] ?? "info", 18)}</div>
      <div class="health-item-copy">
        <div class="health-item-title">
          <span>${esc(d.title)}</span>
          ${d.version_id ? `<span class="health-version" style="color:${vColor(d.version_id)}">${esc(d.version_id)}</span>` : ""}
        </div>
        <div class="health-item-detail">${esc(d.detail)}</div>
      </div>
      ${d.action ? `<button class="btn btn-ghost btn-sm" data-health-action="${esc(d.action)}" data-health-version="${esc(d.version_id ?? "")}">${esc(d.action_label ?? "Open")}</button>` : ""}
    </div>`).join("");

  $$("[data-health-action]", host).forEach((btn) =>
    btn.addEventListener("click", () => runHealthAction(btn.dataset.healthAction, btn.dataset.healthVersion))
  );
}

function runHealthAction(action, versionId) {
  if (action === "open-config" && versionId) {
    api.openConfigFile(versionId).catch((err) => toast(String(err?.message ?? err), "error"));
    return;
  }
  if (action === "rescan-index") {
    $("#btn-rescan-top")?.click();
    return;
  }
  if (PAGE_TITLES[action]) {
    goto(action);
    return;
  }
  toast(`No handler for health action “${action}”`, "info");
}

/* ═══════════════ AGENTS.md ═══════════════ */

const AGENTS_GLOBAL_TEMPLATE = `# Global rules

## Communication
- Be concise and direct.
- Prefer concrete examples over abstract explanations.

## Engineering
- Read the relevant files before changing code.
- Keep changes consistent with the surrounding style.
- Run the relevant tests before finishing.

## Safety
- Never run destructive commands without asking.
- Do not commit secrets or generated output.
`;

const AGENTS_PROJECT_TEMPLATE = `# Project instructions

## Overview
Describe what this project does in two or three sentences.

## Commands
- Install:
- Dev:
- Test:
- Build:

## Conventions
- ...

## Definition of done
- Tests pass.
- Documentation is updated when behaviour changes.
`;

/* ═══════════════ models page ═══════════════ */

function modelsVersionId() {
  const selected = $("#models-version")?.value;
  if (selected) return selected;
  return defaultVersionId() ?? state.versions[0]?.id ?? null;
}

function wireModelsPage() {
  $("#btn-models-refresh")?.addEventListener("click", () => loadModels(true));
  $("#models-version")?.addEventListener("change", () => loadModels(false));
  $("#models-provider")?.addEventListener("change", () => { state.models.page = 1; renderModels(); });
  $("#models-filter")?.addEventListener("input", debounce(() => { state.models.page = 1; renderModels(); }, 80));
  $("#models-prev")?.addEventListener("click", () => {
    state.models.page = Math.max(1, state.models.page - 1);
    renderModels();
  });
  $("#models-next")?.addEventListener("click", () => {
    state.models.page += 1;
    renderModels();
  });
  $("#models-page-size")?.addEventListener("change", (e) => {
    state.models.pageSize = Number(e.target.value) || 0;
    state.models.page = 1;
    renderModels();
  });
}

function renderModelsVersionOptions() {
  const select = $("#models-version");
  if (!select) return;
  const current = modelsVersionId();
  select.innerHTML = state.versions
    .map((v) => `<option value="${esc(v.id)}">${esc(v.name || v.id)}${v.is_default ? " (default)" : ""}</option>`)
    .join("");
  if (current) select.value = current;
}

async function loadModels(refresh) {
  const version = modelsVersionId();
  if (!version) {
    $("#models-summary").textContent = "No installation detected";
    return;
  }
  const btn = $("#btn-models-refresh");
  btn?.classList.add("spinning");
  btn?.setAttribute("disabled", "disabled");
  state.models.loading = true;
  state.models.page = 1;
  renderModels();
  try {
    const catalog = await api.listModels(version, refresh);
    state.models.catalog = catalog;
    state.models.versionId = version;
    renderModels();
    if (refresh) {
      toast(catalog.error ? catalog.error : `Catalog refreshed: ${catalog.models.length} models`, catalog.error ? "error" : "ok");
    }
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  } finally {
    state.models.loading = false;
    btn?.classList.remove("spinning");
    btn?.removeAttribute("disabled");
  }
}

/* Never show "free" when the CLI did not report a price: unknown is unknown.
   OpenRouter marks genuinely free tiers with a `:free` suffix in the id. */
function costLabel(m) {
  if (m.cost_known) {
    return m.input_cost || m.output_cost ? `${m.input_cost} / ${m.output_cost}` : "free";
  }
  return /:free$/i.test(m.id || "") ? "free" : "–";
}

function setPageControls(page, pages) {
  const label = $("#models-page-label");
  if (label) label.textContent = `${page} / ${pages}`;
  $("#models-prev")?.toggleAttribute("disabled", page <= 1);
  $("#models-next")?.toggleAttribute("disabled", page >= pages);
}

function renderModels() {
  const table = $("#models-table");
  if (!table) return;
  renderModelsVersionOptions();
  const catalog = state.models.catalog;
  const provider = $("#models-provider")?.value || "";
  const filter = ($("#models-filter")?.value ?? "").trim().toLowerCase();

  // Keep the provider list in sync with the catalog.
  const providerSelect = $("#models-provider");
  if (providerSelect && catalog) {
    const wanted = ["", ...(catalog.providers ?? [])];
    const have = [...providerSelect.options].map((o) => o.value);
    if (wanted.join("|") !== have.join("|")) {
      providerSelect.innerHTML = `<option value="">All providers</option>`
        + (catalog.providers ?? []).map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
      providerSelect.value = provider;
    }
  }

  const badge = $("#badge-models");
  if (badge) badge.textContent = catalog?.models?.length ? String(catalog.models.length) : "–";

  if (!catalog) {
    table.innerHTML = `<tbody><tr><td><div class="empty-state"><strong>${state.models.loading ? "Reading the catalog…" : "No catalog loaded"}</strong>${state.models.loading ? "Asking the installation for its models." : "Press Refresh to read the model list from the installation."}</div></td></tr></tbody>`;
    $("#models-summary").textContent = state.models.loading ? "Loading…" : "–";
    setPageControls(1, 1);
    return;
  }
  if (catalog.error) {
    table.innerHTML = `<tbody><tr><td><div class="empty-state"><strong>Could not read the catalog</strong>${esc(catalog.error)}</div></td></tr></tbody>`;
    $("#models-summary").textContent = catalog.version_name;
    setPageControls(1, 1);
    return;
  }

  const models = (catalog.models ?? []).filter((m) => {
    if (provider && m.provider !== provider) return false;
    if (!filter) return true;
    return `${m.id} ${m.name}`.toLowerCase().includes(filter);
  });

  // Paginate large catalogs (OpenRouter alone can add hundreds of models).
  const pageSize = state.models.pageSize || 0;
  const pages = pageSize ? Math.max(1, Math.ceil(models.length / pageSize)) : 1;
  state.models.page = Math.min(Math.max(1, state.models.page), pages);
  const start = pageSize ? (state.models.page - 1) * pageSize : 0;
  const visible = pageSize ? models.slice(start, start + pageSize) : models;

  if (!models.length) {
    table.innerHTML = `<tbody><tr><td><div class="empty-state"><strong>No models</strong>Nothing matches this filter.</div></td></tr></tbody>`;
  } else {
    table.innerHTML = `
      <thead><tr>
        <th>Model</th><th>Provider</th><th>Context</th><th>Max output</th><th>Cost in / out</th><th>Status</th>
      </tr></thead>
      <tbody>${visible.map((m) => `
        <tr>
          <td>
            <div class="matrix-name">${esc(m.name || m.model)}</div>
            <div class="matrix-preview" title="${esc(m.id)}">${esc(m.id)}</div>
          </td>
          <td><span class="chip">${esc(m.provider)}</span></td>
          <td class="model-num">${m.context ? m.context.toLocaleString() : "–"}</td>
          <td class="model-num">${m.output_limit ? m.output_limit.toLocaleString() : "–"}</td>
          <td class="model-num">${costLabel(m)}</td>
          <td>${m.status ? `<span class="ws-tag">${esc(m.status)}</span>` : "–"}</td>
        </tr>`).join("")}</tbody>`;
  }

  const total = catalog.models?.length ?? 0;
  const range = models.length ? `${start + 1}–${start + visible.length} of ${models.length}` : "0";
  $("#models-summary").textContent = models.length === total
    ? `${total} model${total === 1 ? "" : "s"} · showing ${range}`
    : `${models.length} of ${total} models · showing ${range}`;
  setPageControls(state.models.page, pages);
}

function wireAgentsPage() {
  $("#agents-filter").addEventListener("input", renderAgents);
  $("#btn-agents-backups").addEventListener("click", () =>
    api.openAgentsBackupsDir().catch((err) => toast(String(err?.message ?? err), "error")));
  $("#btn-agents-add-project").addEventListener("click", addAgentsProject);
  $("#btn-agents-new-global").addEventListener("click", newGlobalAgents);
}

async function addAgentsProject() {
  const folder = await pickFolder("Choose a project folder for AGENTS.md");
  if (!folder) return;
  try {
    await api.addAgentsProject(folder);
    await refreshAgents();
    toast(`Project added: ${basename(folder)}`, "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

async function refreshAgents() {
  try {
    const [agents, links] = await Promise.all([api.listAgents(), api.listProjectLinks()]);
    state.agents = agents;
    state.projectLinks = links;
    renderAgents();
    renderBadges();
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function newGlobalAgents() {
  const globals = (state.agents ?? []).filter((a) => a.scope === "global");
  if (!globals.length) {
    toast("No OpenCode installation detected on PATH", "error");
    return;
  }
  const target = globals.find((a) => !a.exists) ?? globals[0];
  openAgentsEditor(target.path, "global", target.exists);
}

function agentsSizeLabel(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function renderAgents() {
  const host = $("#agents-list");
  const summary = $("#agents-summary");
  if (!host || !summary) return;

  const all = state.agents ?? [];
  const projectLinks = state.projectLinks ?? [];
  const global = all.filter((a) => a.scope === "global");
  const projects = all.filter((a) => a.scope === "project");
  const ready = all.filter((a) => a.exists).length;
  const linked = projectLinks.filter((entry) => entry.linked);
  const attention = linked.filter((entry) => entry.block?.state && entry.block.state !== "current");

  summary.innerHTML = `
    <div class="agents-sum-card">
      <span class="agents-sum-value">${ready}/${all.length}</span>
      <span class="agents-sum-label">Ready</span>
    </div>
    <div class="agents-sum-card">
      <span class="agents-sum-value">${global.filter((a) => a.exists).length}/${global.length}</span>
      <span class="agents-sum-label">Global</span>
    </div>
    <div class="agents-sum-card">
      <span class="agents-sum-value">${projects.filter((a) => a.exists).length}/${projects.length}</span>
      <span class="agents-sum-label">Project</span>
    </div>
    <div class="agents-sum-card">
      <span class="agents-sum-value">${linked.length}</span>
      <span class="agents-sum-label">Memory linked</span>
    </div>
    <div class="agents-sum-card ${attention.length > 0 ? "warn" : ""}">
      <span class="agents-sum-value">${attention.length}</span>
      <span class="agents-sum-label">Needs attention</span>
    </div>`;

  const filter = ($("#agents-filter")?.value ?? "").trim().toLowerCase();
  const items = all.filter((a) =>
    !filter || `${a.label} ${a.owner} ${a.path} ${a.scope}`.toLowerCase().includes(filter));

  if (!items.length) {
    host.innerHTML = all.length === 0
      ? `<div class="empty-state"><strong>No files</strong>Create one.</div>`
      : `<div class="empty-state"><strong>Nothing matches</strong>Try a different filter.</div>`;
    return;
  }

  const linkByPath = new Map(projectLinks.map((entry) => [entry.path.toLowerCase(), entry]));
  host.innerHTML = items.map((a) => {
    const link = a.scope === "project" ? linkByPath.get(a.owner.toLowerCase()) : null;
    const memory = a.scope === "project" && a.managed ? memoryLinkBadge(link) : "";
    return `
    <div class="agents-row ${a.exists ? "" : "is-missing"}">
      <div class="agents-icon">${icon(a.scope === "global" ? "shield" : "folder", 17)}</div>
      <div class="agents-copy">
        <div class="agents-title">
          <span class="agents-name">${esc(a.label)}</span>
          <span class="agents-scope ${esc(a.scope)}">${a.scope === "global" ? "Global" : "Project"}</span>
          ${a.managed ? `<span class="agents-scope managed">managed</span>` : ""}
          ${memory}
        </div>
        <div class="agents-path" title="${esc(a.path)}">${esc(truncateMiddle(a.path, 110))}</div>
        <div class="agents-meta">${a.exists ? `${agentsSizeLabel(a.size)} · ${timeAgo(a.modified)}` : ""}</div>
      </div>
      <span class="agents-status ${a.exists ? "exists" : "missing"}">${a.exists ? "ready" : "missing"}</span>
      <div class="agents-actions">
        ${a.scope === "project" && a.managed ? `<button class="btn btn-ghost btn-sm" data-agents-link="${esc(a.owner)}">${link?.linked ? "Memory" : "Link memory"}</button>` : ""}
        <button class="btn btn-ghost btn-sm" data-agents-edit="${esc(a.path)}" data-agents-scope="${esc(a.scope)}" data-agents-exists="${a.exists}">${a.exists ? "Edit" : "Create"}</button>
        <button class="mini-btn" data-agents-reveal="${esc(a.exists ? a.path : a.owner)}" title="${a.exists ? "Open file" : "Open folder"}">${icon("external", 13)}</button>
        ${a.exists ? `<button class="mini-btn danger" data-agents-delete="${esc(a.path)}" title="Delete">${icon("trash", 13)}</button>` : ""}
        ${a.scope === "project" && a.managed && !link?.linked ? `<button class="mini-btn" data-agents-forget="${esc(a.owner)}" title="Unmanage">${icon("x", 13)}</button>` : ""}
      </div>
    </div>`;
  }).join("");

  $$("[data-agents-edit]", host).forEach((btn) =>
    btn.addEventListener("click", () =>
      openAgentsEditor(btn.dataset.agentsEdit, btn.dataset.agentsScope, btn.dataset.agentsExists === "true")));
  $$("[data-agents-reveal]", host).forEach((btn) =>
    btn.addEventListener("click", () =>
      api.openPath(btn.dataset.agentsReveal).catch((err) => toast(String(err?.message ?? err), "error"))));
  $$("[data-agents-delete]", host).forEach((btn) =>
    btn.addEventListener("click", () => deleteAgentsFile(btn.dataset.agentsDelete)));
  $$("[data-agents-forget]", host).forEach((btn) =>
    btn.addEventListener("click", () => forgetAgentsProject(btn.dataset.agentsForget)));
  $$("[data-agents-link]", host).forEach((btn) =>
    btn.addEventListener("click", () => openProjectLink(btn.dataset.agentsLink)));
}

const MEMORY_BLOCK_LABELS = {
  current: "memory linked",
  missing: "block missing",
  stale: "block update",
  newer: "block newer",
  modified: "block modified",
  "key-mismatch": "key mismatch",
  malformed: "block malformed",
  unreadable: "block unreadable",
  "folder-missing": "folder missing",
  orphaned: "block orphaned",
};

function memoryLinkBadge(link) {
  if (!link?.linked) {
    return `<span class="agents-memory-badge unlinked" title="This project is not linked to agentmemory">memory: not linked</span>`;
  }
  const state = link.block?.state ?? "missing";
  const cls = state === "current" ? "linked" : "attention";
  const title = link.block?.message || `Agentmemory is linked with key ${link.key}.`;
  return `<span class="agents-memory-badge ${cls}" title="${esc(title)}">${esc(MEMORY_BLOCK_LABELS[state] ?? state)}</span>`;
}

function openAgentsEditor(path, scope, exists, onSaved) {
  const template = scope === "global" ? AGENTS_GLOBAL_TEMPLATE : AGENTS_PROJECT_TEMPLATE;
  const load = exists ? api.readAgents(path) : Promise.resolve("");
  load.then((text) => {
    openModal({
      title: `${exists ? "Edit" : "Create"} ${scope === "global" ? "global" : "project"} AGENTS.md`,
      wide: true,
      bodyHTML: `
        <div class="agents-editor-path">${esc(path)}</div>
        ${editorBarHTML("text")}
        <textarea id="agents-editor" class="json-editor agents-editor" spellcheck="false" placeholder="Write instructions for OpenCode...">${esc(text)}</textarea>
        <div class="agents-editor-foot">
          <button class="btn btn-ghost btn-sm" id="agents-insert-template">Insert template</button>
          <span class="setting-hint">A timestamped backup is created before writing.</span>
        </div>`,
      actions: [
        { label: "Cancel", kind: "ghost" },
        {
          label: "Save AGENTS.md", kind: "primary",
          onClick: async () => {
            const area = $("#agents-editor");
            if (!area) return;
            const backup = await api.saveAgents(path, area.value);
            await refreshAgents();
            await refreshHealth();
            if (onSaved) await onSaved();
            toast(backup ? `Saved with backup ${basename(backup)}` : "AGENTS.md created", "ok");
          },
        },
      ],
    });

    setTimeout(() => {
      const area = $("#agents-editor");
      area?.focus();
      wireEditorBar({ mode: "text", id: "agents-editor" });
      $("#agents-insert-template")?.addEventListener("click", () => {
        if (!area) return;
        if (area.value.trim()) {
          area.setRangeText(`\n${template}`, area.selectionStart, area.selectionEnd, "end");
        } else {
          area.value = template;
        }
        area.focus();
      });
    }, 30);
  }).catch((err) => toast(String(err?.message ?? err), "error"));
}

async function deleteAgentsFile(path) {
  const ok = await confirmDialog({
    title: "Delete AGENTS.md?",
    messageHTML: `The file is copied to <code>recycle/agents</code> and then removed from its folder. You can restore it manually from there.`,
    confirmLabel: "Delete file",
    danger: true,
  });
  if (!ok) return;
  try {
    await api.deleteAgents(path);
    await refreshAgents();
    await refreshHealth();
    toast("AGENTS.md moved to the recycle folder", "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

async function forgetAgentsProject(path) {
  try {
    await api.removeAgentsProject(path);
    await refreshAgents();
    toast("Project removed from AGENTS.md management", "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

/* ── project → agentmemory links ───────────────────────────────── */

function projectLinkStatusHTML(preview, linked) {
  const state = preview.block?.state ?? "missing";
  const noBlockYet = !linked && state === "missing";
  const cls = noBlockYet ? "unlinked" : state === "current" ? "linked" : "attention";
  const label = noBlockYet ? "no managed block yet" : MEMORY_BLOCK_LABELS[state] ?? state;
  const bits = [`<span class="agents-memory-badge ${cls}">${esc(label)}</span>`];
  if (preview.block?.version) bits.push(`<span class="setting-hint">block v${preview.block.version}</span>`);
  if (preview.block?.message && !noBlockYet) bits.push(`<span class="setting-hint">${esc(preview.block.message)}</span>`);
  if (preview.needs_force) {
    bits.push(`<span class="vc-error">${icon("alert", 14)}<span>Applying replaces edits made inside the managed block.</span></span>`);
  }
  return bits.join("");
}

function projectLinkDiffHTML(preview) {
  const before = preview.current_block ?? "";
  const after = preview.proposed_block ?? "";
  const rows = before
    ? simpleLineDiff(before, after)
    : after.split("\n").map((text) => ({ type: "add", text }));
  const added = rows.filter((row) => row.type === "add").length;
  const removed = rows.filter((row) => row.type === "del").length;
  const target = preview.creates_file ? "a new AGENTS.md" : "AGENTS.md";
  const meta = preview.would_change
    ? `<span class="diff-pill diff-pill-add">+${added} added</span><span class="diff-pill diff-pill-del">−${removed} removed</span>`
    : `<span class="diff-pill">no changes</span>`;
  const body = preview.would_change
    ? `<div class="diff-view">${rows.map((row) => `
        <div class="diff-line ${row.type}"><span class="diff-sign">${row.type === "add" ? "+" : row.type === "del" ? "−" : " "}</span><span class="diff-text">${esc(row.text) || " "}</span></div>`).join("")}</div>`
    : "";
  return `<div class="diff-meta">${meta}<span class="setting-hint">Preview against ${target}. Text outside the managed block is copied through unchanged.</span></div>${body}`;
}

async function openProjectLink(path) {
  let preview;
  try {
    preview = await api.previewProjectLink(path);
  } catch (err) {
    toast(String(err?.message ?? err), "error");
    return;
  }
  const link = (state.projectLinks ?? []).find((entry) => entry.path.toLowerCase() === path.toLowerCase());
  const linked = Boolean(link?.linked);
  let latest = preview;
  let timer = 0;

  openModal({
    title: linked ? "Agentmemory link" : "Link agentmemory",
    wide: true,
    bodyHTML: `
      <div class="agents-editor-path">${esc(path)}</div>
      <div class="field">
        <label for="project-link-key">Project key</label>
        <input id="project-link-key" type="text" value="${esc(preview.key)}" spellcheck="false" autocomplete="off" />
        <span class="setting-hint" id="project-link-key-note"></span>
      </div>
      <div class="project-link-status" id="project-link-status">${projectLinkStatusHTML(preview, linked)}</div>
      <div id="project-link-diff">${projectLinkDiffHTML(preview)}</div>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      ...(linked ? [{
        label: "Open memory", kind: "ghost",
        onClick: async () => {
          const key = await api.projectMemoryKey(path);
          goto("memory");
          await focusProjectScope(key);
        },
      }] : []),
      ...(linked ? [{
        label: "Remove block", kind: "ghost",
        onClick: async () => {
          const ok = await confirmDialog({
            title: "Remove the managed block?",
            messageHTML: "Only the agentmemory block is removed from AGENTS.md. Memory records and the project link stay. A backup is kept.",
            confirmLabel: "Remove block",
          });
          if (!ok) return;
          const result = await api.removeProjectBlock(path);
          await refreshAgents();
          refreshScopeOptions();
          toast(result.changed
            ? `Managed block removed${result.backup ? ` · backup ${result.backup}` : ""}`
            : "There was no managed block to remove", "ok");
        },
      }] : []),
      ...(linked ? [{
        label: "Unlink", kind: "danger",
        onClick: async () => {
          const ok = await confirmDialog({
            title: "Unlink agentmemory?",
            messageHTML: `The link and the managed block are removed from <strong>${esc(basename(path))}</strong>. Stored memories are <strong>not</strong> deleted.`,
            confirmLabel: "Unlink",
            danger: true,
          });
          if (!ok) return;
          const result = await api.unlinkProject(path);
          await refreshAgents();
          refreshScopeOptions();
          if (result.warning) toast(`Unlinked, but the block was not removed: ${result.warning}`, "error");
          else toast("Project unlinked from agentmemory", "ok");
        },
      }] : []),
      {
        label: linked ? "Update block" : "Link project", kind: "primary",
        onClick: async () => {
          const input = $("#project-link-key");
          const value = input ? input.value.trim() : "";
          const keyOverride = value || latest.derived_key;
          const run = (force) => api.applyProjectLink(path, keyOverride, force);
          let result;
          try {
            result = await run(false);
          } catch (err) {
            const message = String(err?.message ?? err);
            if (!/confirm replacing/i.test(message)) throw err;
            const ok = await confirmDialog({
              title: "Replace the edited block?",
              messageHTML: `${esc(message)} A backup is kept.`,
              confirmLabel: "Replace block",
              danger: true,
            });
            if (!ok) return;
            result = await run(true);
          }
          await refreshAgents();
          refreshScopeOptions();
          toast(result.changed
            ? `${linked ? "Managed block updated" : `Linked ${basename(path)}`}${result.backup ? ` · backup ${result.backup}` : ""}`
            : "The managed block is already up to date", "ok");
        },
      },
    ],
  });

  const updateNote = () => {
    const element = $("#project-link-key-note");
    if (element) {
      element.textContent = latest.key_source === "override"
        ? "Custom key. Every agentmemory call for this project must use it."
        : "Derived from the project path and normalized the same way agentmemory does.";
    }
  };
  updateNote();
  $("#project-link-key")?.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const input = $("#project-link-key");
      if (!input) return;
      const value = input.value.trim();
      const override = value || latest.derived_key;
      try {
        latest = await api.previewProjectLink(path, override);
        const status = $("#project-link-status");
        const diff = $("#project-link-diff");
        if (status) status.innerHTML = projectLinkStatusHTML(latest, linked);
        if (diff) diff.innerHTML = projectLinkDiffHTML(latest);
        updateNote();
      } catch (err) {
        const status = $("#project-link-status");
        if (status) status.innerHTML = `<span class="vc-error">${icon("alert", 14)}<span>${esc(String(err?.message ?? err))}</span></span>`;
      }
    }, 300);
  });
}

/* ═══════════════ per-installation launch arguments ═══════════════ */

function editLaunchArgs(versionId) {
  const current = state.launchArgs[versionId] ?? "";
  openModal({
    title: `Launch arguments — ${versionId}`,
    bodyHTML: `
      <div class="field">
        <label for="launch-args">Extra CLI arguments</label>
        <input id="launch-args" type="text" value="${esc(current)}" placeholder="e.g. --model gpt-5 --agent build" autocomplete="off" spellcheck="false" />
        <span class="setting-hint">Appended every time this installation is launched from the control centre. Leave empty to clear. No OpenCode config file is modified.</span>
      </div>
      <div class="args-preview"><span class="args-preview-label">command</span><code>${esc(versionId)} ${esc(current || "…")}</code></div>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Save arguments", kind: "primary",
        onClick: async () => {
          const args = $("#launch-args").value.trim();
          await api.setLaunchArgs(versionId, args);
          state.launchArgs = await api.listLaunchArgs();
          renderVersionCards();
          toast(args ? `Launch arguments saved for ${versionId}` : `Launch arguments cleared for ${versionId}`, "ok");
        },
      },
    ],
  });
  setTimeout(() => $("#launch-args")?.focus(), 30);
}

/* ═══════════════ MCP matrix ═══════════════ */

function wireMcpsPage() {
  $("#mcp-filter").addEventListener("input", renderMcpMatrix);
  $("#btn-add-mcp").addEventListener("click", openAddMcpModal);
}

function mcpCellHTML(row, versionId) {
  const cell = row.per_version?.[versionId] ?? { state: "missing" };
  if (cell.state === "missing") {
    return `<button class="missing-btn" data-mcp-install="${esc(row.name)}" data-version="${esc(versionId)}" title="Copy '${esc(row.name)}' into ${esc(versionId)}">${icon("plus", 11)} add</button>`;
  }
  const checked = cell.state === "enabled";
  return `<button class="switch" role="switch" aria-checked="${checked}" data-mcp-toggle="${esc(row.name)}" data-version="${esc(versionId)}" title="${checked ? "Enabled — click to remove" : "Disabled — click to enable"}"><span class="knob"></span></button>`;
}

function renderMcpMatrix() {
  const table = $("#mcp-matrix");
  const filter = ($("#mcp-filter")?.value ?? "").trim().toLowerCase();
  const versions = state.versions;
  const rows = state.mcps.filter((r) => !filter || r.name.toLowerCase().includes(filter));

  if (versions.length === 0) {
    table.innerHTML = `<tbody><tr><td><div class="empty-state"><strong>No installations detected</strong>Nothing to configure yet.</div></td></tr></tbody>`;
    $("#mcp-summary").textContent = "–";
    return;
  }

  const head = `
    <thead><tr>
      <th class="sticky-col">Server</th>
      <th>Type</th>
      ${versions.map((v) => `<th><span class="matrix-target-chip"><i class="dot" style="background:${vColor(v.id)};width:8px;height:8px;border-radius:99px"></i>${esc(v.id)}</span></th>`).join("")}
      <th style="text-align:right">Actions</th>
    </tr></thead>`;

  const body = rows.map((row) => `
    <tr data-name="${esc(row.name)}">
      <td class="sticky-col">
        <div class="matrix-name">${esc(row.name)}</div>
        <div class="matrix-preview" title="${esc(row.preview)}">${esc(row.preview)}</div>
      </td>
      <td><span class="chip">${esc(row.type)}</span></td>
      ${versions.map((v) => `<td>${mcpCellHTML(row, v.id)}</td>`).join("")}
      <td>
        <div class="row-actions">
          <button class="mini-btn" data-mcp-install-all="${esc(row.name)}" title="Add to all missing">${icon("layers", 13)}</button>
          <button class="mini-btn" data-mcp-edit="${esc(row.name)}" title="Edit raw JSON">${icon("edit", 13)}</button>
          <button class="mini-btn danger" data-mcp-remove="${esc(row.name)}" title="Remove from all">${icon("trash", 13)}</button>
        </div>
      </td>
    </tr>`).join("");

  table.innerHTML = head + `<tbody>${body || `<tr><td colspan="${versions.length + 3}"><div class="empty-state"><strong>${filter ? `No server matches “${esc(filter)}”` : "No MCP servers configured"}</strong>${filter ? "Try a different filter." : "Click “Add MCP server” to add one."}</div></td></tr>`}</tbody>`;

  wireMcpMatrixActions(table);

  const enabledCells = state.mcps.reduce((acc, r) => acc + Object.values(r.per_version).filter((c) => c.state === "enabled").length, 0);
  $("#mcp-summary").textContent = `${state.mcps.length} server${state.mcps.length === 1 ? "" : "s"} · ${enabledCells} enabled`;
}

function wireMcpMatrixActions(table) {
  $$("[data-mcp-toggle]", table).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const { mcpToggle, version } = btn.dataset;
      const next = btn.getAttribute("aria-checked") !== "true";
      try {
        await api.toggleMcp(version, mcpToggle, next);
        btn.setAttribute("aria-checked", String(next));
        await refreshVersions();
        const mcps = await api.listMcps();
        state.mcps = mcps;
        $("#badge-mcps").textContent = mcps.length;
        renderMcpMatrix();
        toast(`${mcpToggle} ${next ? "enabled" : "removed"} in ${version}`, "ok");
      } catch (err) {
        toast(String(err?.message ?? err), "error");
      }
    })
  );

  $$("[data-mcp-install]", table).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const { mcpInstall, version } = btn.dataset;
      try {
        await api.installMcp(mcpInstall, [version]);
        toast(`${mcpInstall} added to ${version}`, "ok");
        await refreshMatrixData();
        await refreshVersions();
      } catch (err) {
        toast(String(err?.message ?? err), "error");
      }
    })
  );

  $$("[data-mcp-install-all]", table).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const name = btn.dataset.mcpInstallAll;
      const row = state.mcps.find((r) => r.name === name);
      const missing = state.versions.filter((v) => row?.per_version?.[v.id]?.state === "missing").map((v) => v.id);
      if (missing.length === 0) { toast("Already in all", "info"); return; }
      try {
        await api.installMcp(name, missing);
        toast(`${name} installed in ${missing.join(", ")}`, "ok");
        await refreshMatrixData();
        await refreshVersions();
      } catch (err) {
        toast(String(err?.message ?? err), "error");
      }
    })
  );

  $$("[data-mcp-remove]", table).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const name = btn.dataset.mcpRemove;
      const row = state.mcps.find((r) => r.name === name);
      const installed = state.versions.filter((v) => row?.per_version?.[v.id]?.state !== "missing").map((v) => v.id);
      const ok = await confirmDialog({
        title: `Remove “${name}”?`,
        messageHTML: `It will be removed from <strong>${esc(installed.join(", "))}</strong>. A timestamped backup is created before writing.`,
        confirmLabel: "Remove server",
        danger: true,
      });
      if (!ok) return;
      try {
        await api.removeMcp(name, installed);
        toast(`${name} removed`, "ok");
        await refreshMatrixData();
        await refreshVersions();
      } catch (err) {
        toast(String(err?.message ?? err), "error");
      }
    })
  );

  $$("[data-mcp-edit]", table).forEach((btn) =>
    btn.addEventListener("click", () => openMcpJsonEditor(btn.dataset.mcpEdit))
  );
}

function targetPickerHTML(prefix) {
  return `
    <div class="target-picker">
      <div class="target-picker-head">
        <span class="target-picker-title">Add to</span>
        <button class="target-all" data-target-all="${esc(prefix)}">Select all</button>
      </div>
      ${state.versions.map((v) => `
        <label class="target-option">
          <input type="checkbox" class="target-cb" data-prefix="${esc(prefix)}" value="${esc(v.id)}" checked />
          <span class="target-name" style="color:${vColor(v.id)}">${esc(v.id)}</span>
          <span class="target-meta">${v.has_config ? "" : "no config"}</span>
        </label>`).join("")}
    </div>`;
}

function wireTargetPicker(prefix) {
  $(`[data-target-all="${prefix}"]`)?.addEventListener("click", () => {
    const boxes = $$(`.target-cb[data-prefix="${prefix}"]`);
    const allChecked = boxes.every((b) => b.checked);
    boxes.forEach((b) => (b.checked = !allChecked));
  });
}

function readTargets(prefix) {
  return $$(`.target-cb[data-prefix="${prefix}"]`).filter((b) => b.checked).map((b) => b.value);
}

function parseGitHubRepoUrl(value) {
  const text = String(value ?? "").trim();
  const match = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\/.*)?$/i);
  if (!match) throw new Error("Paste https://github.com/owner/repo");
  return { owner: match[1], repo: match[2] };
}

function sanitizeMcpNameFromRepo(repo) {
  const cleaned = String(repo ?? "")
    .replace(/\.git$/i, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 64);
  return cleaned || "mcp-server";
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`GitHub request failed (${res.status})`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { Accept: "text/plain" } });
  if (!res.ok) throw new Error(`GitHub request failed (${res.status})`);
  return res.text();
}

async function detectMcpFromGitHub(repoUrl) {
  const { owner, repo } = parseGitHubRepoUrl(repoUrl);
  const full = `${owner}/${repo}`;
  const repoData = await fetchJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  const branch = repoData.default_branch || "main";
  const name = sanitizeMcpNameFromRepo(repo);

  // Known hosted/remote MCPs first.
  if (owner.toLowerCase() === "github" && repo.toLowerCase() === "github-mcp-server") {
    return { name: "github", kind: "remote", url: "https://api.githubcopilot.com/mcp", note: "Detected the official GitHub MCP server; using the hosted remote endpoint." };
  }

  // Prefer a hosted MCP endpoint when the README advertises one (e.g. Firecrawl's
  // keyless https://mcp.firecrawl.dev/v2/mcp). This avoids requiring a local API key.
  try {
    const readme = await fetchText(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/README.md`);
    const hosted = readme.match(/https:\/\/mcp\.[A-Za-z0-9.-]+\/v\d+\/mcp(?:-[A-Za-z0-9-]+)?/);
    if (hosted) {
      return {
        name: name.replace(/-server$/, ""),
        kind: "remote",
        url: hosted[0],
        note: "Detected a hosted MCP endpoint in the README; using it instead of a local API key.",
      };
    }
  } catch (_) {
    // README is optional; fall through to package.json detection.
  }

  // Common npm MCP packages: run via npx.
  try {
    const pkgText = await fetchText(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/package.json`);
    const pkg = JSON.parse(pkgText);
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const noArgPackages = [
      ["@playwright/mcp", "playwright"],
      ["@modelcontextprotocol/server-memory", "memory"],
      ["@modelcontextprotocol/server-sequential-thinking", "sequential-thinking"],
      ["@modelcontextprotocol/server-everything", "everything"],
    ];
    for (const [pkgName, serverName] of noArgPackages) {
      if (pkg.name === pkgName || deps[pkgName]) {
        return { name: serverName, kind: "local", command: ["npx", "-y", pkgName], note: `Detected ${pkgName} in package.json.` };
      }
    }
    if (pkg.bin && pkg.name) {
      return { name: sanitizeMcpNameFromRepo(pkg.name), kind: "local", command: ["npx", "-y", String(pkg.name)], note: "Detected an npm bin entry; using npx." };
    }
  } catch (_) {
    // package.json is optional; fall through to Python detection.
  }

  // Python MCP packages: look for a console-script entry point in pyproject.toml.
  try {
    const pyproject = await fetchText(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/pyproject.toml`);
    const scriptsStart = pyproject.indexOf("[project.scripts]");
    if (scriptsStart >= 0) {
      const scriptsBlock = pyproject.slice(scriptsStart).split(/\n\s*\[/)[0];
      const scriptMatch = scriptsBlock.match(/^([A-Za-z0-9._-]*mcp[A-Za-z0-9._-]*)\s*=\s*"([^"]+)"/im);
      if (scriptMatch) {
        const commandName = scriptMatch[1];
        const projectName = pyproject.match(/^name\s*=\s*"([^"]+)"/m)?.[1] ?? name;
        return {
          name: sanitizeMcpNameFromRepo(projectName).replace(/-mcp$/, ""),
          kind: "local",
          command: [commandName],
          note: `Detected Python MCP entry point ${commandName} in pyproject.toml. Install with pip install "${projectName}[ai]" first if the command is missing.`,
        };
      }
    }
    if (pyproject.includes("mcp") && pyproject.includes("scrapling")) {
      return {
        name: "scrapling",
        kind: "local",
        command: ["scrapling-mcp"],
        note: "Detected the Scrapling Python MCP server; install with pip install \"scrapling[ai]\".",
      };
    }
  } catch (_) {
    // pyproject.toml is optional; fall through to a name-only detection.
  }

  return { name, kind: "local", command: [], note: `Found ${full}, but could not confidently detect a runnable MCP command. Fill the command manually, then add.` };
}

function openAddMcpModal() {
  openModal({
    title: "Add MCP server",
    wide: true,
    bodyHTML: `
      <div class="field"><label for="mcp-github">GitHub repo</label>
        <div style="display:flex;gap:8px;align-items:stretch">
          <input id="mcp-github" type="text" placeholder="https://github.com/owner/repo" autocomplete="off" spellcheck="false" style="flex:1" />
          <button class="btn btn-ghost btn-sm" id="mcp-detect-github" type="button">${icon("search", 14)} Detect</button>
        </div>
        <span class="setting-hint" id="mcp-github-note">Paste repo to prefill.</span></div>
      <div class="field-row">
        <div class="field"><label for="mcp-name">Server name</label>
          <input id="mcp-name" type="text" placeholder="e.g. playwright" autocomplete="off" spellcheck="false" /></div>
        <div class="field"><label for="mcp-type">Kind</label>
          <select id="mcp-type"><option value="local">Local (command)</option><option value="remote">Remote (URL)</option></select></div>
      </div>
      <div class="field" id="mcp-command-field"><label for="mcp-command">Command — one argument per line</label>
        <textarea id="mcp-command" rows="3" class="mono" placeholder="C:\\Program Files\\nodejs\\node.exe&#10;C:\\Users\\you\\node_modules\\server\\dist\\index.mjs&#10;mcp"></textarea></div>
      <div class="field" id="mcp-url-field" style="display:none"><label for="mcp-url">Server URL</label>
        <input id="mcp-url" type="text" placeholder="https://mcp.example.com/sse" spellcheck="false" /></div>
      <div class="setting-row" style="border-top:0;padding-top:0">
        <div class="setting-label">Enabled</div>
        <button class="switch" id="mcp-enabled-toggle" role="switch" aria-checked="true"><span class="knob"></span></button>
      </div>
      ${targetPickerHTML("addmcp")}
      <div class="setting-hint">A timestamped backup is created before writing.</div>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Add server", kind: "primary",
        onClick: async () => {
          const name = $("#mcp-name").value.trim();
          if (!name) throw new Error("Give the server a name");
          const kind = $("#mcp-type").value;
          const enabled = $("#mcp-enabled-toggle").getAttribute("aria-checked") === "true";
          const targets = readTargets("addmcp");
          if (targets.length === 0) throw new Error("Pick at least one target installation");
          let entry;
          if (kind === "remote") {
            const url = $("#mcp-url").value.trim();
            if (!url) throw new Error("Remote MCP needs a URL");
            entry = { type: "remote", url, enabled };
          } else {
            const lines = $("#mcp-command").value.split("\n").map((l) => l.trim()).filter(Boolean);
            if (lines.length === 0) throw new Error("Local MCP needs a command (one argument per line)");
            entry = { type: "local", command: lines, enabled };
          }
          const n = await api.addMcp(name, entry, targets);
          toast(`“${name}” added to ${n} installation${n === 1 ? "" : "s"}`, "ok");
          await refreshMatrixData();
          await refreshVersions();
        },
      },
    ],
  });
  wireTargetPicker("addmcp");
  $("#mcp-enabled-toggle")?.addEventListener("click", (e) => {
    const b = e.currentTarget;
    b.setAttribute("aria-checked", String(b.getAttribute("aria-checked") !== "true"));
  });
  $("#mcp-type")?.addEventListener("change", (e) => {
    const remote = e.target.value === "remote";
    $("#mcp-command-field").style.display = remote ? "none" : "";
    $("#mcp-url-field").style.display = remote ? "" : "none";
  });
  $("#mcp-detect-github")?.addEventListener("click", async () => {
    const note = $("#mcp-github-note");
    const btn = $("#mcp-detect-github");
    try {
      btn.disabled = true;
      note.textContent = "Detecting from GitHub…";
      const detected = await detectMcpFromGitHub($("#mcp-github").value);
      if (!$("#mcp-name").value.trim()) $("#mcp-name").value = detected.name;
      $("#mcp-type").value = detected.kind;
      $("#mcp-type").dispatchEvent(new Event("change"));
      if (detected.kind === "remote") {
        $("#mcp-url").value = detected.url ?? "";
      } else if (detected.command?.length) {
        $("#mcp-command").value = detected.command.join("\n");
      }
      note.textContent = detected.note;
      toast("GitHub details detected", "ok");
    } catch (err) {
      note.textContent = String(err?.message ?? err);
      toast(String(err?.message ?? err), "error");
    } finally {
      btn.disabled = false;
    }
  });
  setTimeout(() => $("#mcp-github")?.focus(), 30);
}

function openMcpJsonEditor(name) {
  const row = state.mcps.find((r) => r.name === name);
  const installed = state.versions.filter((v) => row?.per_version?.[v.id]?.state !== "missing");
  if (installed.length === 0) { toast("Not installed anywhere to edit", "error"); return; }
  let loadFailed = false;
  openModal({
    title: `Edit “${name}”`,
    wide: true,
    bodyHTML: `
      <div class="field"><label for="mcp-edit-version">Installation</label>
        <select id="mcp-edit-version">${installed.map((v) => `<option value="${esc(v.id)}">${esc(v.id)}</option>`).join("")}</select></div>
      ${editorBarHTML("json")}
      <textarea class="json-editor" id="mcp-edit-json" spellcheck="false" style="min-height:220px">Loading…</textarea>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Save entry", kind: "primary",
        onClick: async () => {
          if (loadFailed) throw new Error("Could not load this entry — nothing was saved");
          const version = $("#mcp-edit-version").value;
          await api.saveMcpEntry(version, name, $("#mcp-edit-json").value);
          toast("Entry saved (backup created)", "ok");
          await refreshMatrixData();
          await refreshVersions();
        },
      },
    ],
  });
  const load = () => api.getMcpEntry($("#mcp-edit-version").value, name)
    .then((t) => {
      loadFailed = false;
      $("#mcp-edit-json").value = t;
    })
    .catch((err) => {
      loadFailed = true;
      $("#mcp-edit-json").value = "";
      toast(String(err?.message ?? err), "error");
    });
  load();
  $("#mcp-edit-version").addEventListener("change", load);
  wireEditorBar({ mode: "json", id: "mcp-edit-json" });
}

/* ═══════════════ skills matrix ═══════════════ */

function wireSkillsPage() {
  $("#skill-filter").addEventListener("input", renderSkillsMatrix);
  $("#btn-create-skill").addEventListener("click", openCreateSkillModal);
  $("#btn-import-skill").addEventListener("click", openImportSkillModal);
  $("#btn-install-skill-link")?.addEventListener("click", openInstallSkillLinkModal);
}

function skillCellHTML(row, versionId) {
  const cell = row.per_version?.[versionId] ?? { state: "missing", path: "" };
  if (cell.state === "local")
    return `<button class="pill pill-local" data-preview-skill="${esc(cell.path)}" title="Local copy in ${esc(versionId)} — click to preview">${icon("check", 10)} Local</button>`;
  if (cell.state === "shared")
    return `<button class="pill pill-shared" data-preview-skill="${esc(cell.path)}" title="Shared linked folder — click to preview">${icon("link", 10)} Shared</button>`;
  return `<button class="missing-btn" data-skill-install="${esc(row.name)}" data-version="${esc(versionId)}" title="Copy “${esc(row.name)}” into ${esc(versionId)}">${icon("plus", 11)} add</button>`;
}

function renderSkillsMatrix() {
  const table = $("#skills-matrix");
  const filter = ($("#skill-filter")?.value ?? "").trim().toLowerCase();
  const versions = state.versions;
  const rows = state.skills.filter((r) =>
    !filter || r.name.toLowerCase().includes(filter) || (r.description || "").toLowerCase().includes(filter));

  if (versions.length === 0) {
    table.innerHTML = `<tbody><tr><td><div class="empty-state"><strong>No installations detected</strong>Nothing to configure yet.</div></td></tr></tbody>`;
    $("#skills-summary").textContent = "–";
    return;
  }

  const head = `
    <thead><tr>
      <th class="sticky-col">Skill</th>
      ${versions.map((v) => `<th><span class="matrix-target-chip"><i class="dot" style="background:${vColor(v.id)};width:8px;height:8px;border-radius:99px"></i>${esc(v.id)}</span></th>`).join("")}
      <th style="text-align:right">Actions</th>
    </tr></thead>`;

  const body = rows.map((row) => `
    <tr data-name="${esc(row.name)}">
      <td class="sticky-col">
        <div class="matrix-name">${esc(row.name)}</div>
        ${row.description ? `<div class="matrix-desc" title="${esc(row.description)}">${esc(row.description)}</div>` : ""}
      </td>
      ${versions.map((v) => `<td>${skillCellHTML(row, v.id)}</td>`).join("")}
      <td>
        <div class="row-actions">
          <button class="mini-btn" data-skill-preview="${esc(row.name)}" title="Preview SKILL.md">${icon("eye", 13)}</button>
          <button class="mini-btn" data-skill-install-all="${esc(row.name)}" title="Copy into every installation missing it">${icon("layers", 13)}</button>
          <button class="mini-btn danger" data-skill-remove-local="${esc(row.name)}" title="Remove local copies (moved to recycle folder)">${icon("trash", 13)}</button>
        </div>
      </td>
    </tr>`).join("");

  table.innerHTML = head + `<tbody>${body || `<tr><td colspan="${versions.length + 2}"><div class="empty-state"><strong>${filter ? `No skill matches “${esc(filter)}”` : "No skills found"}</strong>${filter ? "Try a different filter." : "Create one and choose its installations."}</div></td></tr>`}</tbody>`;

  wireSkillsMatrixActions(table);
  renderSharedLinksCard();

  const locals = state.skills.reduce((acc, r) => acc + Object.values(r.per_version).filter((c) => c.state === "local").length, 0);
  const shared = state.skills.reduce((acc, r) => acc + Object.values(r.per_version).filter((c) => c.state === "shared").length, 0);
  $("#skills-summary").textContent = `${state.skills.length} skill${state.skills.length === 1 ? "" : "s"} · ${locals} local · ${shared} shared`;
}

function firstSkillSource(row) {
  for (const cell of Object.values(row.per_version)) {
    if (cell.path && cell.state !== "missing") return cell.path;
  }
  return null;
}

function wireSkillsMatrixActions(table) {
  $$("[data-preview-skill]", table).forEach((b) =>
    b.addEventListener("click", () => previewSkill(b.dataset.previewSkill))
  );

  $$("[data-skill-install]", table).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const { skillInstall, version } = btn.dataset;
      const row = state.skills.find((r) => r.name === skillInstall);
      const source = firstSkillSource(row);
      if (!source) { toast("No existing copy to install from", "error"); return; }
      try {
        await api.installSkillPath(source, [version]);
        toast(`“${skillInstall}” copied into ${version}`, "ok");
        await refreshMatrixData();
        await refreshVersions();
      } catch (err) {
        toast(String(err?.message ?? err), "error");
      }
    })
  );

  $$("[data-skill-install-all]", table).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const name = btn.dataset.skillInstallAll;
      const row = state.skills.find((r) => r.name === name);
      const source = firstSkillSource(row);
      const missing = state.versions.filter((v) => row?.per_version?.[v.id]?.state === "missing").map((v) => v.id);
      if (!source) { toast("No existing copy to install from", "error"); return; }
      if (missing.length === 0) { toast("Already in all", "info"); return; }
      try {
        await api.installSkillPath(source, missing);
        toast(`“${name}” copied into ${missing.join(", ")}`, "ok");
        await refreshMatrixData();
        await refreshVersions();
      } catch (err) {
        toast(String(err?.message ?? err), "error");
      }
    })
  );

  $$("[data-skill-preview]", table).forEach((btn) =>
    btn.addEventListener("click", () => {
      const row = state.skills.find((r) => r.name === btn.dataset.skillPreview);
      const source = firstSkillSource(row);
      if (source) previewSkill(source); else toast("No copy to preview", "error");
    })
  );

  $$("[data-skill-remove-local]", table).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const name = btn.dataset.skillRemoveLocal;
      const row = state.skills.find((r) => r.name === name);
      const local = state.versions.filter((v) => row?.per_version?.[v.id]?.state === "local").map((v) => v.id);
      if (local.length === 0) { toast("No local copies", "info"); return; }
      const ok = await confirmDialog({
        title: `Remove “${name}”?`,
        messageHTML: `Local copies in <strong>${esc(local.join(", "))}</strong> will be moved to the app's recycle folder (recoverable). Shared linked folders are not touched.`,
        confirmLabel: "Remove local copies",
        danger: true,
      });
      if (!ok) return;
      for (const vid of local) {
        try { await api.removeSkillLocal(vid, name); } catch (err) { toast(`${vid}: ${err?.message ?? err}`, "error"); }
      }
      toast("Local copies removed", "ok");
      await refreshMatrixData();
      await refreshVersions();
    })
  );
}

async function previewSkill(path) {
  try {
    const content = await api.previewSkill(path);
    openModal({
      title: basename(path),
      wide: true,
      bodyHTML: `<div class="setting-hint" style="font-family:var(--mono)">${esc(path)}</div><pre class="skill-preview">${esc(content)}</pre>`,
      actions: [{ label: "Close", kind: "ghost" }],
    });
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function renderSharedLinksCard() {
  const host = $("#shared-links-card");
  if (!host) return;
  // derive link roots: parent folder of each shared skill path, grouped per version
  const byVersion = new Map();
  for (const row of state.skills) {
    for (const [vid, cell] of Object.entries(row.per_version)) {
      if (cell.state === "shared" && cell.path) {
        const root = cell.path.replace(/[\\/][^\\/]+$/, "");
        if (!byVersion.has(vid)) byVersion.set(vid, new Map());
        const m = byVersion.get(vid);
        m.set(root, (m.get(root) ?? 0) + 1);
      }
    }
  }
  if (byVersion.size === 0) { host.innerHTML = ""; host.style.display = "none"; return; }
  host.style.display = "";
  host.innerHTML = `<div class="shared-links-title">Linked shared folders (per installation)</div>` +
    [...byVersion.entries()].map(([vid, roots]) =>
      [...roots.entries()].map(([root, count]) => `
        <div class="shared-link-row">
          <span class="target-name" style="color:${vColor(vid)}">${esc(vid)}</span>
          <span class="shared-link-path" title="${esc(root)}">${esc(root)} · <strong style="color:var(--text)">${count} skill${count === 1 ? "" : "s"}</strong></span>
          <button class="btn btn-ghost btn-sm danger-ghost" data-unlink-shared="${esc(root)}" data-version="${esc(vid)}">${icon("link", 12)} Unlink</button>
        </div>`).join("")
    ).join("");
  $$("[data-unlink-shared]", host).forEach((btn) =>
    btn.addEventListener("click", async () => {
      const { unlinkShared, version } = btn.dataset;
      const ok = await confirmDialog({
        title: "Unlink shared folder?",
        messageHTML: `<code>${esc(unlinkShared)}</code><br><br>Every skill coming from this folder will stop loading in <strong>${esc(version)}</strong> only. Other installations keep it. A timestamped backup is created before writing.`,
        confirmLabel: "Unlink folder",
        danger: true,
      });
      if (!ok) return;
      try {
        const n = await api.unlinkSharedPath(version, unlinkShared);
        toast(`Unlinked ${n} path entr${n === 1 ? "y" : "ies"} — config backed up`, "ok");
        await refreshMatrixData();
        await refreshVersions();
      } catch (err) {
        toast(String(err?.message ?? err), "error");
      }
    })
  );
}

function openCreateSkillModal() {
  openModal({
    title: "Create skill",
    wide: true,
    bodyHTML: `
      <div class="field-row">
        <div class="field"><label for="skill-name">Skill name</label>
          <input id="skill-name" type="text" placeholder="e.g. release-checklist" autocomplete="off" spellcheck="false" /></div>
        <div class="field"><label for="skill-desc">Description (one line)</label>
          <input id="skill-desc" type="text" placeholder="What it does and when to use it" autocomplete="off" spellcheck="false" /></div>
      </div>
      <div class="field"><label for="skill-body">Instructions (Markdown)</label>
        ${editorBarHTML("text")}
        <textarea id="skill-body" rows="8" class="mono" placeholder="## When to use&#10;…&#10;&#10;## Steps&#10;1. …&#10;2. …"></textarea></div>
      ${targetPickerHTML("createskill")}
      <div class="setting-hint">The skill folder (with SKILL.md) is copied into each selected installation’s own <code>config/opencode/skills/</code> directory. Nothing shared is modified.</div>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Create skill", kind: "primary",
        onClick: async () => {
          const name = $("#skill-name").value.trim();
          if (!name) throw new Error("Give the skill a name");
          const description = $("#skill-desc").value.trim();
          const body = $("#skill-body").value;
          const targets = readTargets("createskill");
          if (targets.length === 0) throw new Error("Pick at least one target installation");
          const n = await api.createSkill(name, description, body, targets);
          toast(`Skill “${name}” created in ${n} installation${n === 1 ? "" : "s"}`, "ok");
          await refreshMatrixData();
          await refreshVersions();
        },
      },
    ],
  });
  wireTargetPicker("createskill");
  wireEditorBar({ mode: "text", id: "skill-body" });
  setTimeout(() => $("#skill-name")?.focus(), 30);
}

async function openImportSkillModal() {
  const picked = await pickFolder("Pick the skill folder (must contain SKILL.md)");
  if (!picked) return;
  openModal({
    title: "Import skill folder",
    bodyHTML: `
      <div class="setting-hint" style="font-family:var(--mono)">${esc(picked)}</div>
      ${targetPickerHTML("importskill")}`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Import", kind: "primary",
        onClick: async () => {
          const targets = readTargets("importskill");
          if (targets.length === 0) throw new Error("Pick at least one target installation");
          const n = await api.installSkillPath(picked, targets);
          toast(`Imported into ${n} installation${n === 1 ? "" : "s"}`, "ok");
          await refreshMatrixData();
          await refreshVersions();
        },
      },
    ],
  });
  wireTargetPicker("importskill");
}

/* ═══════════════ install skill from a GitHub link ═══════════════
   The paste is parsed as data only — never executed. Transport uses the
   webview fetch paths the CSP already allows (api.github.com and
   raw.githubusercontent.com); Rust verifies and writes on install. */

const SKILL_LINK_LIMITS = { files: 200, perFile: 5 * 1024 * 1024, total: 25 * 1024 * 1024, pathLen: 240, depth: 8 };
let skillLinkState = null;

const skillSnippet = (value, max = 180) => {
  const s = String(value ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 3)}…` : s;
};

const skillChip = (text) => `<span class="chip">${esc(text)}</span>`;

function tokenizeSkillPaste(text) {
  const tokens = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let started = false;
  const reject = (ch) => { throw new Error(`That looks like shell syntax ("${ch}"). Paste only the npx command or the link — it is parsed, never executed.`); };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      else current += ch;
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && i + 1 < text.length) { current += text[++i]; continue; }
      if (ch === '"') inDouble = false;
      else if (ch === "$" || ch === "`") reject(ch);
      else current += ch;
      continue;
    }
    if (ch === "'") { inSingle = true; started = true; continue; }
    if (ch === '"') { inDouble = true; started = true; continue; }
    if (/\s/.test(ch)) {
      if (started || current) { tokens.push(current); current = ""; started = false; }
      continue;
    }
    if (ch === "#" && !started && !current) break; // shell comment: ignore the rest
    if (";|&<>$`".includes(ch)) reject(ch);
    current += ch;
    started = true;
  }
  if (inSingle || inDouble) throw new Error("Unterminated quote in the pasted command. Check the closing quote.");
  if (started || current) tokens.push(current);
  return tokens;
}

function parseSkillPaste(raw) {
  let text = String(raw ?? "").trim();
  if (!text) throw new Error("Paste a GitHub link or an `npx skills add …` command first.");
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1) throw new Error("Paste a single command or link on one line.");
  text = lines[0];
  text = text.replace(/^\$\s+/, "").replace(/^>\s+/, "");
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1).trim();
  }
  const tokens = tokenizeSkillPaste(text);
  const lower = tokens.map((t) => t.toLowerCase());
  const prefixes = [
    ["npx", "-y", "skills", "add"], ["npx", "--yes", "skills", "add"],
    ["npx", "skills", "add"], ["pnpm", "dlx", "skills", "add"],
    ["bunx", "skills", "add"], ["yarn", "dlx", "skills", "add"], ["skills", "add"],
  ];
  let rest = tokens;
  const prefix = prefixes.find((p) => p.every((t, i) => lower[i] === t));
  if (prefix) rest = tokens.slice(prefix.length);
  else if (["npx", "pnpm", "bunx", "yarn", "skills"].includes(lower[0])) {
    throw new Error("Expected an `npx skills add <source>` command or a GitHub link.");
  }

  const skills = [];
  const excludes = [];
  const notes = [];
  let source = null;
  let allSkills = false;
  const takeValue = (flag, inline) => {
    if (inline != null && inline !== "") return inline;
    const next = rest[++i];
    if (next == null || next.startsWith("-")) throw new Error(`"${flag}" needs a value after it.`);
    return next;
  };
  const takeValues = (flag, inline) => {
    const values = [takeValue(flag, inline)];
    while (i + 1 < rest.length && !rest[i + 1].startsWith("-")) values.push(rest[++i]);
    return values;
  };
  let i = 0;
  for (; i < rest.length; i++) {
    const tok = rest[i];
    if (tok.startsWith("-") && tok !== "-") {
      const eq = tok.indexOf("=");
      const flag = eq > 0 ? tok.slice(0, eq) : tok;
      const inline = eq > 0 ? tok.slice(eq + 1) : null;
      if (flag === "--skill" || flag === "-s") skills.push(takeValue(flag, inline));
      else if (flag === "--agent" || flag === "-a") { takeValues(flag, inline); notes.push("Agent flags were ignored — pick installations below instead."); }
      else if (flag === "--exclude") excludes.push(...takeValues(flag, inline));
      else if (flag === "--all") allSkills = true;
      else if (flag === "--list" || flag === "-l") notes.push("Preview first is how this installer always works.");
      else if (["-g", "--global", "-y", "--yes", "--copy", "-q", "--quiet", "--bypass-audit", "--gitignore", "--no-gitignore", "--full-depth"].includes(flag)) { /* accepted, no effect here */ }
      else if (flag === "--rename") throw new Error("--rename is not supported by this installer yet. Install first, then rename the folder in Explorer if you must.");
      else throw new Error(`Unsupported flag "${flag}". This installer reads the source and skill names only.`);
      continue;
    }
    if (source === null) source = tok;
    else throw new Error(`Expected one source, but found a second one ("${tok}").`);
  }
  if (!source) throw new Error("The command has no source. Add a repository after `npx skills add` (e.g. owner/repo).");

  let owner = null;
  let repo = null;
  let atValue = null;
  let refSegments = [];
  let subpath = "";
  let blobMode = false;
  const ssh = source.match(/^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i);
  if (ssh) {
    [owner, repo] = [ssh[1], ssh[2]];
    notes.push("SSH form read as a public HTTPS repository.");
  } else if (/^https?:\/\//i.test(source)) {
    let url;
    try { url = new URL(source); } catch { throw new Error("That URL could not be read. Paste https://github.com/owner/repo."); }
    if (!["github.com", "www.github.com"].includes(url.hostname.toLowerCase())) {
      throw new Error(`Only github.com repositories are supported here (got ${url.hostname}).`);
    }
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2) throw new Error("That GitHub URL needs an owner and a repository.");
    [owner] = parts;
    let repoSeg = parts[1];
    const at = repoSeg.lastIndexOf("@");
    if (at > 0) { atValue = repoSeg.slice(at + 1) || null; repoSeg = repoSeg.slice(0, at); }
    repo = repoSeg.replace(/\.git$/i, "");
    const tail = parts.slice(2);
    if (tail[0] === "tree") refSegments = tail.slice(1);
    else if (tail[0] === "blob") { blobMode = true; refSegments = tail.slice(1); }
    else if (tail.length) subpath = tail.join("/");
  } else {
    const m = source.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:@(.+))?$/);
    if (!m) throw new Error("Could not read a GitHub repository from that. Paste https://github.com/owner/repo or owner/repo.");
    owner = m[1];
    repo = m[2];
    atValue = m[3] ?? null;
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo) || owner === "." || repo === ".") {
    throw new Error("That does not look like a GitHub owner/repo pair.");
  }
  return { owner, repo, atValue, refSegments, subpath, blobMode, skills, excludes, allSkills, notes, sourceRaw: source };
}

function skillGlobMatch(pattern, value) {
  if (!pattern || !value) return false;
  const rx = new RegExp(`^${String(pattern).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
  return rx.test(value);
}

function parseSkillFrontmatter(text) {
  const out = { name: "", description: "", internal: false };
  const match = String(text ?? "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return out;
  const fm = match[1];
  const name = fm.match(/^name:\s*(.+?)\s*$/m);
  const desc = fm.match(/^description:\s*(.+?)\s*$/m);
  if (name) out.name = name[1].replace(/^["']|["']$/g, "").trim();
  if (desc) out.description = desc[1].replace(/^["']|["']$/g, "").trim();
  out.internal = /^\s*internal:\s*(true|"true"|'true'|"1"|'1'|1)\s*$/im.test(fm);
  return out;
}

async function ghApiJson(url, context) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: "application/vnd.github+json" } });
  } catch {
    throw new Error("Could not reach api.github.com. Check your connection, then try again.");
  }
  if (res.status === 404) {
    throw new Error(context === "repo"
      ? "Repository not found. It may be private, renamed, or deleted — this installer supports public repositories only."
      : "That ref was not found in the repository (check the branch or tag name).");
  }
  if (res.status === 403 || res.status === 429) {
    const body = await res.text().catch(() => "");
    if (/rate limit/i.test(body) || res.headers.get("x-ratelimit-remaining") === "0") {
      throw new Error("GitHub API rate limit reached (unauthenticated: 60 requests/hour). Wait a few minutes, then try again. File downloads themselves are not counted.");
    }
    throw new Error(`GitHub request failed (403). ${skillSnippet(body, 160)}`);
  }
  if (!res.ok) throw new Error(`GitHub request failed (${res.status}).`);
  return res.json();
}

async function resolveSkillLink(parsed) {
  const { owner, repo } = parsed;
  const repoMeta = await ghApiJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, "repo");
  const defaultBranch = repoMeta.default_branch || "main";
  const commitFor = (ref) => ghApiJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`, "ref");

  let sha = null;
  let refUsed = null;
  let subpath = parsed.subpath || "";
  let skillHint = null;
  const fromRest = (rest) => {
    if (parsed.blobMode) {
      const segs = rest ? rest.split("/") : [];
      subpath = segs.length && /^skill\.md$/i.test(segs[segs.length - 1]) ? segs.slice(0, -1).join("/") : rest;
    } else subpath = rest;
  };
  if (parsed.refSegments.length) {
    let lastErr = null;
    for (let k = parsed.refSegments.length; k >= 1; k--) {
      const ref = parsed.refSegments.slice(0, k).join("/");
      try {
        const commit = await commitFor(ref);
        sha = commit.sha;
        refUsed = ref;
        fromRest(parsed.refSegments.slice(k).join("/"));
        break;
      } catch (err) { lastErr = err; }
    }
    if (!sha) throw lastErr ?? new Error("Could not resolve that ref.");
  } else if (parsed.atValue) {
    try {
      const commit = await commitFor(parsed.atValue);
      sha = commit.sha;
      refUsed = parsed.atValue;
    } catch {
      skillHint = parsed.atValue;
      const commit = await commitFor(defaultBranch);
      sha = commit.sha;
      refUsed = defaultBranch;
    }
  } else {
    const commit = await commitFor(defaultBranch);
    sha = commit.sha;
    refUsed = defaultBranch;
  }

  const tree = await ghApiJson(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${sha}?recursive=1`, "tree");
  if (tree.truncated) {
    throw new Error("This repository is too large to list through the GitHub API. Paste a subpath link instead, e.g. https://github.com/owner/repo/tree/main/skills/my-skill.");
  }
  const entries = Array.isArray(tree.tree) ? tree.tree : [];

  const containers = ["skills", ".agents/skills", ".claude/skills"];
  const shJson = entries.find((e) => e.path === "skills.sh.json" && e.type === "blob");
  if (shJson && !subpath) {
    try {
      const raw = await fetchText(`https://raw.githubusercontent.com/${owner}/${repo}/${sha}/skills.sh.json`);
      const doc = JSON.parse(raw.slice(0, 65536));
      for (const p of Array.isArray(doc?.paths) ? doc.paths : []) {
        if (typeof p === "string" && p.startsWith("./")) {
          const c = p.slice(2).replace(/\/$/, "");
          if (c && c !== "." && !containers.includes(c)) containers.push(c);
        }
      }
    } catch { /* custom paths are best-effort */ }
  }

  const skillDirs = entries
    .filter((e) => e.type === "blob" && (e.path === "SKILL.md" || e.path.endsWith("/SKILL.md")))
    .map((e) => (e.path === "SKILL.md" ? "" : e.path.slice(0, -"/SKILL.md".length)));
  const explicit = Boolean(parsed.refSegments.length || parsed.blobMode || parsed.subpath);
  const inContainer = (dir) => {
    if (dir === "") return true;
    return containers.some((c) => {
      if (!dir.startsWith(`${c}/`)) return false;
      return dir.slice(c.length + 1).split("/").length <= 2;
    });
  };
  let dirs;
  if (subpath) dirs = skillDirs.filter((d) => d === subpath);
  else if (explicit) dirs = skillDirs.filter((d) => d === "");
  else {
    dirs = skillDirs.filter(inContainer);
    if (!dirs.length) dirs = skillDirs.filter((d) => d.split("/").filter(Boolean).length <= 3);
  }
  dirs = [...new Set(dirs)].sort();
  if (dirs.length > 100) throw new Error(`This repository has too many skills to list (${dirs.length}). Pin a subpath link or a --skill name.`);
  if (!dirs.length) {
    throw new Error(subpath
      ? `No SKILL.md found at "${subpath}/SKILL.md" in ${owner}/${repo} at ${refUsed}. Check the path.`
      : `No SKILL.md found in ${owner}/${repo}. This repository does not look like a skills repository.`);
  }

  const fetched = await Promise.all(dirs.map(async (dir) => {
    const folder = dir ? dir.split("/").pop() : repo;
    const path = dir ? `${dir}/SKILL.md` : "SKILL.md";
    let fm = { name: "", description: "", internal: false };
    let fetchFailed = false;
    try {
      fm = parseSkillFrontmatter(await fetchText(`https://raw.githubusercontent.com/${owner}/${repo}/${sha}/${path}`));
    } catch { fetchFailed = true; }
    return { dir, folder, path, frontmatterName: fm.name, description: fm.description, internal: fm.internal, fetchFailed };
  }));

  let visible = fetched.filter((c) => !c.internal);
  const hiddenInternal = fetched.length - visible.length;
  const wanted = [...parsed.skills];
  if (skillHint && !wanted.includes(skillHint)) wanted.push(skillHint);
  if (parsed.allSkills) { /* keep all visible */ }
  else if (wanted.length) {
    const matched = visible.filter((c) => wanted.some((p) => skillGlobMatch(p, c.folder) || skillGlobMatch(p, c.frontmatterName)));
    if (!matched.length) {
      const names = visible.slice(0, 8).map((c) => c.frontmatterName || c.folder).join(", ");
      throw new Error(`No skill matching "${wanted.join(", ")}" in ${owner}/${repo}. Available: ${names}${visible.length > 8 ? "…" : ""}.`);
    }
    visible = matched;
  }
  if (parsed.excludes.length) {
    visible = visible.filter((c) => !parsed.excludes.some((p) => skillGlobMatch(p, c.folder) || skillGlobMatch(p, c.frontmatterName)));
    if (!visible.length) throw new Error("Every matching skill was excluded by --exclude.");
  }
  return { owner, repo, refUsed, sha, subpath, entries, candidates: visible, hiddenInternal, skillHint };
}

function skillFolderSlug(name) {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 64)
    .replace(/[.-]+$/g, "");
  return slug;
}

function skillSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const SKILL_BINARY_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "ico", "pdf", "zip", "gz", "tgz", "tar", "exe", "dll", "so", "dylib", "woff", "woff2", "ttf", "otf", "mp3", "mp4", "mov", "bin", "dat"]);

function skillPathProblems(relPath) {
  const problems = [];
  if (relPath.length > SKILL_LINK_LIMITS.pathLen) problems.push(`path longer than ${SKILL_LINK_LIMITS.pathLen} chars`);
  const segments = relPath.split("/");
  if (segments.length > SKILL_LINK_LIMITS.depth) problems.push(`deeper than ${SKILL_LINK_LIMITS.depth} levels`);
  const reserved = new Set(["CON", "PRN", "AUX", "NUL", ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`)]);
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") problems.push("empty, '.' or '..' segment");
    else if (/^[a-z]:$/i.test(seg)) problems.push("drive-letter segment");
    else if (seg.endsWith(".") || seg.endsWith(" ")) problems.push(`"${seg}" ends with a dot or space`);
    else if (reserved.has(seg.split(".")[0].toUpperCase())) problems.push(`"${seg}" is a reserved Windows name`);
  }
  return problems;
}

// Build the exact on-disk file set for one candidate from the repo tree that
// resolve already fetched. Nothing is downloaded here except SKILL.md text.
function buildSkillPreview(resolved, candidate) {
  const prefix = candidate.dir ? `${candidate.dir}/` : "";
  const files = [];
  for (const e of resolved.entries) {
    if (e.type === "tree") continue;
    if (prefix && !e.path.startsWith(prefix)) continue;
    const relPath = prefix ? e.path.slice(prefix.length) : e.path;
    if (!relPath) continue;
    const ext = relPath.split(".").pop()?.toLowerCase() ?? "";
    files.push({
      path: e.path,
      relPath,
      size: Number(e.size) || 0,
      executable: e.mode === "100755",
      binary: SKILL_BINARY_EXTS.has(ext),
      submodule: e.type === "commit",
    });
  }
  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  const installable = files.filter((f) => !f.submodule);
  const totalBytes = installable.reduce((sum, f) => sum + f.size, 0);
  const problems = [];
  if (!installable.some((f) => f.relPath === "SKILL.md")) problems.push("no SKILL.md at the skill root");
  if (installable.length > SKILL_LINK_LIMITS.files) problems.push(`${installable.length} files (limit ${SKILL_LINK_LIMITS.files})`);
  if (totalBytes > SKILL_LINK_LIMITS.total) problems.push(`total ${skillSize(totalBytes)} exceeds the ${skillSize(SKILL_LINK_LIMITS.total)} limit`);
  for (const f of installable) {
    if (f.size > SKILL_LINK_LIMITS.perFile) problems.push(`${f.relPath} is ${skillSize(f.size)} (limit ${skillSize(SKILL_LINK_LIMITS.perFile)} per file)`);
    for (const p of skillPathProblems(f.relPath)) problems.push(`${f.relPath}: ${p}`);
    if (problems.length > 40) break;
  }
  const installName = skillFolderSlug(candidate.folder);
  if (!installName) problems.push("folder name cannot be made installable");
  return { files, totalBytes, problems, installName, renamed: installName !== candidate.folder };
}

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function annotateSkillLinkTargets(preview) {
  const row = (state.skills ?? []).find((r) => r.name === preview.installName);
  if (!row) return;
  $$("#skilllink-preview .target-option").forEach((label) => {
    const cb = $(".target-cb", label);
    const meta = $(".target-meta", label);
    if (!cb || !meta) return;
    const st = row.per_version?.[cb.value]?.state;
    if (st === "local") meta.textContent = "already installed — will be recycled";
    else if (st === "shared") meta.textContent = "shared copy exists";
  });
}

async function installSkillLink() {
  const st = skillLinkState;
  const status = $("#skilllink-status");
  const btn = $("#skilllink-install");
  if (!st?.preview || !status) return;
  const targets = readTargets("skilllink");
  const showError = (msg) => {
    status.innerHTML = `<span class="vc-error">${icon("alert", 14)}<span>${esc(msg)}</span></span>`;
  };
  if (!targets.length) { showError("Pick at least one installation to install into."); return; }
  if (btn) btn.disabled = true;
  try {
    const { resolved, preview } = st;
    const toFetch = preview.files.filter((f) => !f.submodule);
    status.textContent = `Downloading ${toFetch.length} file${toFetch.length === 1 ? "" : "s"}…`;
    const files = [];
    for (const f of toFetch) {
      let res;
      try {
        res = await fetch(`https://raw.githubusercontent.com/${resolved.owner}/${resolved.repo}/${resolved.sha}/${f.path}`);
      } catch {
        throw new Error(`Could not download ${f.relPath}. Check your connection, then try again. Nothing was written.`);
      }
      if (!res.ok) throw new Error(`Could not download ${f.relPath} (HTTP ${res.status}). Nothing was written; try again.`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength !== f.size) {
        throw new Error(`Downloaded ${f.relPath} changed size upstream (${buf.byteLength} vs ${f.size} bytes). Re-resolve and try again. Nothing was written.`);
      }
      files.push({ path: f.relPath, contentBase64: bytesToBase64(buf) });
    }
    status.textContent = `Installing “${preview.installName}” into ${targets.length} installation${targets.length === 1 ? "" : "s"}…`;
    const outcome = await api.installSkillFiles({
      skillName: preview.installName,
      files,
      targetIds: targets,
      provenance: {
        owner: resolved.owner,
        repo: resolved.repo,
        refName: resolved.refUsed,
        sha: resolved.sha,
        sourceUrl: `https://github.com/${resolved.owner}/${resolved.repo}`,
      },
    });
    const nameOf = (id) => state.versions.find((v) => v.id === id)?.name || id;
    const installedNames = outcome.installed.map(nameOf);
    if (outcome.installed.length) {
      await refreshMatrixData();
      await refreshVersions();
    }
    if (outcome.failed.length) {
      const lines = outcome.failed.map((f) => `${nameOf(f.version_id)}: ${f.error}`).join("\n");
      showError(outcome.installed.length
        ? `Installed into ${installedNames.join(", ")}. Failed:\n${lines}`
        : `Nothing was installed.\n${lines}`);
      toast(outcome.installed.length ? "Skill installed into some installations" : "Install failed", outcome.installed.length ? "info" : "error");
      if (btn) btn.disabled = false;
    } else {
      status.innerHTML = `<span class="memory-ok-note">${icon("checkCircle", 16)}<span>Installed “${esc(preview.installName)}” into ${esc(installedNames.join(", "))} at commit ${esc(resolved.sha.slice(0, 7))}.</span></span>`;
      toast(`Skill “${preview.installName}” installed`, "ok");
      closeModal();
    }
  } catch (err) {
    showError(String(err?.message ?? err));
    if (btn) btn.disabled = false;
  }
}

async function renderSkillPreview() {
  const host = $("#skilllink-preview");
  if (!host || !skillLinkState) return;
  const { resolved, selectedDir } = skillLinkState;
  const candidate = resolved.candidates.find((c) => c.dir === selectedDir) || resolved.candidates[0];
  if (!candidate) { host.innerHTML = ""; return; }
  const preview = buildSkillPreview(resolved, candidate);
  skillLinkState.preview = preview;
  skillLinkState.selectedDir = candidate.dir;
  let mdText = "";
  try {
    mdText = await fetchText(`https://raw.githubusercontent.com/${resolved.owner}/${resolved.repo}/${resolved.sha}/${candidate.path}`);
  } catch { mdText = ""; }
  if (!skillLinkState || skillLinkState.selectedDir !== candidate.dir) return; // selection changed mid-fetch
  const mdLines = mdText.split(/\r?\n/);
  const mdShown = mdLines.slice(0, 120).join("\n");
  const mdNote = mdLines.length > 120 ? `\n… ${mdLines.length - 120} more lines (the full file installs as-is)` : "";
  const fileRows = preview.files.map((f) => `<div class="skilllink-file"><span title="${esc(f.path)}">${esc(f.relPath)}</span><span class="sz">${f.submodule ? '<span class="chip chip-warn">submodule — skipped</span>' : `${esc(skillSize(f.size))}${f.binary ? ' · <span class="chip">binary</span>' : ""}${f.executable ? ' · <span class="chip chip-warn">executable</span>' : ""}`}</span></div>`).join("");
  const problemHTML = preview.problems.length
    ? `<div class="vc-error" style="margin-top:10px">${icon("alert", 14)}<span><strong>Cannot install as-is:</strong><br>${preview.problems.slice(0, 6).map((p) => `${esc(p)}`).join("<br>")}${preview.problems.length > 6 ? `<br>… and ${preview.problems.length - 6} more` : ""}</span></div>`
    : "";
  host.innerHTML = `
    <div class="skilllink-preview-head">
      <strong>Preview — ${esc(candidate.frontmatterName || candidate.folder)}</strong>
      <span class="setting-hint">${preview.files.filter((f) => !f.submodule).length} files · ${esc(skillSize(preview.totalBytes))} total · commit ${esc(resolved.sha.slice(0, 7))}${preview.renamed ? ` · installs as “${esc(preview.installName)}” (folder renamed for safety)` : ""}</span>
    </div>
    <div class="skilllink-files">${fileRows || '<p class="setting-hint">No files.</p>'}</div>
    <p class="setting-hint">Plus <code>.occ-source.json</code> (provenance, added by Control Centre). Executable and binary files are copied as data — never run.</p>
    ${mdText ? `<pre class="skill-preview">${esc(mdShown + mdNote)}</pre>` : `<p class="setting-hint">Could not read SKILL.md for preview.</p>`}
    ${problemHTML}
    <div class="skilllink-targets">${targetPickerHTML("skilllink")}</div>
    <div class="skilllink-install-row">
      <button class="btn btn-primary btn-sm" id="skilllink-install" ${preview.problems.length ? "disabled" : ""}>${icon("download", 14)} Install “${esc(preview.installName)}”</button>
      <span class="setting-hint">${preview.problems.length ? "Fix the problems above first." : "Existing copies are moved to the recycle folder first."}</span>
    </div>`;
  wireTargetPicker("skilllink");
  annotateSkillLinkTargets(preview);
  $("#skilllink-install")?.addEventListener("click", () => void installSkillLink());
}

function openInstallSkillLinkModal() {
  skillLinkState = null;
  openModal({
    title: "Install skill from GitHub link",
    wide: true,
    bodyHTML: `
      <div class="field">
        <label for="skilllink-input">Paste a GitHub link or an <code>npx skills add</code> command</label>
        <input id="skilllink-input" type="text" spellcheck="false" autocomplete="off" placeholder="npx skills add owner/repo --skill my-skill" />
        <span class="setting-hint">Parsed only — nothing is executed. Public github.com repositories only.</span>
      </div>
      <div class="skilllink-actions"><button class="btn btn-ghost btn-sm" id="skilllink-resolve">Resolve</button></div>
      <div id="skilllink-status" class="setting-hint" role="status"></div>
      <div id="skilllink-results"></div>`,
    actions: [{ label: "Close", kind: "ghost" }],
  });
  const run = async () => {
    const status = $("#skilllink-status");
    const results = $("#skilllink-results");
    const btn = $("#skilllink-resolve");
    if (!status || !results) return;
    if (btn) btn.disabled = true;
    status.textContent = "Reading the paste…";
    results.innerHTML = "";
    try {
      const parsed = parseSkillPaste($("#skilllink-input")?.value ?? "");
      status.textContent = `Resolving ${parsed.owner}/${parsed.repo}…`;
      const resolved = await resolveSkillLink(parsed);
      skillLinkState = { parsed, resolved, selectedDir: resolved.candidates[0]?.dir ?? null };
      const chips = [
        skillChip(`${resolved.owner}/${resolved.repo}`),
        skillChip(`ref ${resolved.refUsed}`),
        skillChip(`commit ${resolved.sha.slice(0, 7)}`),
        skillChip(`${resolved.candidates.length} skill${resolved.candidates.length === 1 ? "" : "s"}`),
        ...(resolved.subpath ? [skillChip(`path ${resolved.subpath}`)] : []),
        ...(parsed.notes.map((n) => skillChip(n))),
      ].join("");
      const hidden = resolved.hiddenInternal ? `<p class="setting-hint">${resolved.hiddenInternal} internal skill${resolved.hiddenInternal === 1 ? "" : "s"} hidden (marked internal upstream).</p>` : "";
      results.innerHTML = `<div class="skilllink-summary">${chips}</div>${hidden}
        <div class="skilllink-candidates" role="radiogroup" aria-label="Skills in this repository">
        ${resolved.candidates.map((c, i) => `
          <label class="skill-candidate">
            <input type="radio" name="skilllink-candidate" value="${esc(c.dir)}" ${i === 0 ? "checked" : ""} />
            <span>
              <strong>${esc(c.frontmatterName || c.folder)}</strong>
              <span class="cand-path">${esc(c.dir)}${c.folder !== (c.frontmatterName || "") ? ` · folder ${esc(c.folder)}` : ""}</span>
              ${c.description ? `<div class="cand-desc">${esc(skillSnippet(c.description, 180))}</div>` : ""}
              ${c.fetchFailed ? `<div class="cand-desc">Could not read its SKILL.md preview.</div>` : ""}
            </span>
          </label>`).join("")}
        </div>
        <div id="skilllink-preview"></div>`;
      status.textContent = "";
      $$('input[name="skilllink-candidate"]').forEach((r) => r.addEventListener("change", () => {
        if (skillLinkState) skillLinkState.selectedDir = r.value;
        void renderSkillPreview();
      }));
      void renderSkillPreview();
    } catch (err) {
      status.innerHTML = `<span class="vc-error">${icon("alert", 14)}<span>${esc(String(err?.message ?? err))}</span></span>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  };
  $("#skilllink-resolve")?.addEventListener("click", run);
  $("#skilllink-input")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
  setTimeout(() => $("#skilllink-input")?.focus(), 30);
}

/* ═══════════════ editor helpers (format / validate / wrap) ═══════════════ */

function editorBarHTML(mode) {
  const json = mode === "json";
  return `
    <div class="editor-bar" id="editor-bar">
      ${json ? `<button class="editor-btn" data-ed-act="format" title="Pretty-print with 2-space indentation">${icon("format", 13)} Format</button>
      <button class="editor-btn" data-ed-act="validate" title="Check the JSON">${icon("check", 13)} Validate</button>` : ""}
      <button class="editor-btn is-on" data-ed-act="wrap" title="Toggle soft wrap">${icon("wrap", 13)} Wrap</button>
      <span class="editor-status" id="editor-status"></span>
    </div>`;
}

function wireEditorBar({ mode = "json", id }) {
  const area = $(`#${id}`);
  const bar = $("#editor-bar");
  const status = $("#editor-status");
  if (!area || !bar) return;
  const say = (text, kind = "") => {
    if (!status) return;
    status.textContent = text;
    status.className = `editor-status ${kind}`;
  };
  // One status line: JSON validity plus the cursor position.
  const statusLine = () => {
    const upto = area.value.slice(0, area.selectionStart ?? 0);
    const lines = area.value.split("\n").length;
    const col = upto.length - upto.lastIndexOf("\n");
    const pos = `${lines} lines · col ${col}`;
    if (mode !== "json") {
      say(pos);
      return;
    }
    try {
      JSON.parse(area.value);
      say(`Valid JSON · ${pos}`, "ok");
    } catch (err) {
      say(`Invalid JSON · ${pos}`, "err");
    }
  };
  bar.querySelectorAll("[data-ed-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.edAct;
      if (act === "format") {
        try {
          const parsed = JSON.parse(area.value);
          area.value = `${JSON.stringify(parsed, null, 2)}\n`;
          statusLine();
        } catch (err) {
          say(String(err?.message ?? err).slice(0, 90), "err");
          toast("Invalid JSON — not formatted", "error");
        }
        return;
      }
      if (act === "validate") {
        statusLine();
        return;
      }
      if (act === "wrap") {
        const wrapped = !area.classList.toggle("no-wrap");
        btn.classList.toggle("is-on", wrapped);
        statusLine();
      }
    });
  });

  // Notepad essentials: Tab indents a selection, Ctrl+S saves, live counter.
  area.addEventListener("keydown", (e) => {
    if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      const start = area.selectionStart;
      const end = area.selectionEnd;
      if (start === end) return; // no selection → let Tab move focus out
      e.preventDefault();
      area.setRangeText("  ", start, end, "end");
      area.dispatchEvent(new Event("input"));
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      $(".modal-foot .btn-primary")?.click();
    }
  });
  area.addEventListener("input", debounce(statusLine, 220));
  area.addEventListener("click", statusLine);
  area.addEventListener("keyup", statusLine);
  statusLine();
}

/* ═══════════════ settings page ═══════════════ */

const THEMES = [
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "system", label: "System" },
];
const ACCENTS = [
  { id: "amber", color: "#f2b33d" },
  { id: "teal", color: "#2dd4bf" },
  { id: "blue", color: "#60a5fa" },
  { id: "violet", color: "#a78bfa" },
  { id: "green", color: "#34d399" },
  { id: "rose", color: "#fb7185" },
];
const TERMINALS = [
  { id: "auto", label: "Auto" },
  { id: "wt", label: "Windows Terminal" },
  { id: "powershell", label: "PowerShell" },
  { id: "cmd", label: "Command Prompt" },
];

function renderSegmented(container, items, current, onPick) {
  container.innerHTML = items.map((i) => `
    <button class="segment" role="radio" aria-checked="${i.id === current}" data-value="${esc(i.id)}">${esc(i.label)}</button>`).join("");
  $$(".segment", container).forEach((b) =>
    b.addEventListener("click", () => onPick(b.dataset.value))
  );
}

async function updateSetting(key, value) {
  try {
    state.settings = await api.updateSettings({ [key]: value });
    applyAppearance(state.settings.theme, state.settings.accent);
    renderSettings();
    renderBadges();
    return true;
  } catch (err) {
    toast(String(err?.message ?? err), "error");
    return false;
  }
}

function setSwitch(id, on) {
  const el = $(id);
  if (el) el.setAttribute("aria-checked", String(!!on));
}

function wireSettingsPage() {
  $("#btn-backup-all").addEventListener("click", backupNow);
  $("#btn-open-backups").addEventListener("click", () => api.openBackupsDir().catch((e) => toast(String(e), "error")));
  $("#btn-open-data").addEventListener("click", () => api.openDataDir().catch((e) => toast(String(e), "error")));
  $("#btn-export-settings").addEventListener("click", async () => {
    try {
      const path = await api.exportSettings();
      toast(`Settings exported to ${path}`, "ok");
    } catch (err) { toast(String(err?.message ?? err), "error"); }
  });
  $("#btn-clear-recents-settings").addEventListener("click", async () => {
    await api.clearRecents();
    state.recents = [];
    renderRecents();
    toast("Recent launches cleared", "ok");
  });
  $("#btn-reset-settings").addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "Reset all settings?",
      messageHTML: "Theme, terminal, shortcuts, scan roots and default installation return to factory values. Your pins, recents, configs and aliases are kept.",
      confirmLabel: "Reset settings",
      danger: true,
    });
    if (!ok) return;
    state.settings = await api.resetSettings();
    applyAppearance(state.settings.theme, state.settings.accent);
    await refreshAll();
    toast("Settings restored to defaults", "ok");
  });

  const wireSwitch = (id, key) =>
    $(id)?.addEventListener("click", () => {
      const next = $(id).getAttribute("aria-checked") !== "true";
      updateSetting(key, next);
    });
  wireSwitch("#tgl-close-tray", "close_to_tray");
  wireSwitch("#tgl-shortcut", "shortcut_enabled");
  wireSwitch("#tgl-recents", "record_recents");
  wireSwitch("#tgl-rebuild", "auto_rebuild_index");

  $("#select-default-version").addEventListener("change", async (e) => {
    await updateSetting("default_version", e.target.value);
    await refreshVersions();
  });

  window.matchMedia?.("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (state.settings?.theme === "system") applyAppearance("system", state.settings.accent);
  });

  $("#btn-check-updates").addEventListener("click", checkAndUpdate);
  $("#btn-open-update-release").addEventListener("click", () => {
    api.openUpdateRelease().catch(() => toast("Could not open the releases page", "error"));
  });
  onAppEvent("updater-progress", (event) => {
    const ui = state.updater;
    if (!ui.busy || ui.transient !== "downloading") return;
    const progress = event?.payload;
    if (!progress || !ui.snapshot) return;
    ui.snapshot = { ...ui.snapshot, phase: "downloading", progress };
    renderUpdater();
  });
}

function renderSettings() {
  const s = state.settings;
  if (!s) return;

  renderSegmented($("#seg-theme"), THEMES, s.theme, (v) => updateSetting("theme", v));
  renderSegmented($("#seg-terminal"), TERMINALS, s.terminal, (v) => updateSetting("terminal", v));

  $("#accent-dots").innerHTML = ACCENTS.map((a) => `
    <button class="accent-dot" role="radio" aria-checked="${a.id === s.accent}" data-accent="${a.id}"
            style="background:${a.color}" title="${a.id}" aria-label="${a.id}"></button>`).join("");
  $$(".accent-dot", $("#accent-dots")).forEach((b) =>
    b.addEventListener("click", () => updateSetting("accent", b.dataset.accent))
  );

  const sel = $("#select-default-version");
  sel.innerHTML =
    `<option value="auto">Auto — last used / first detected</option>` +
    state.versions.map((v) => `<option value="${esc(v.id)}">${esc(v.id)}${v.is_default ? " (current auto pick)" : ""}</option>`).join("");
  sel.value = s.default_version ?? "auto";

  setSwitch("#tgl-close-tray", s.close_to_tray);
  setSwitch("#tgl-shortcut", s.shortcut_enabled);
  setSwitch("#tgl-recents", s.record_recents);
  setSwitch("#tgl-rebuild", s.auto_rebuild_index);

  renderBackups();
}

async function renderBackups() {
  const host = $("#backups-list");
  if (!host || !state.appInfo) return;
  try {
    const backups = await api.listBackups();
    if (backups.length === 0) {
      host.innerHTML = `<div class="setting-hint" style="padding:10px 2px">No backups yet — every config write already creates one automatically.</div>`;
      return;
    }
    host.innerHTML = backups.slice(0, 12).map((b) => `
      <div class="backup-row">
        <span class="backup-version">${esc(b.version_id)}</span>
        <span class="backup-time">${esc(formatTime(b.created))}</span>
        <span class="backup-file" title="${esc(b.file)}">${esc(b.file)}</span>
        <span class="backup-actions">
          <button class="mini-link" data-diff-backup="${esc(b.id)}" data-backup-version="${esc(b.version_id)}" title="Compare this backup with the current config">diff</button>
          <button class="mini-link" data-restore-backup="${esc(b.id)}" title="Restore this backup">restore</button>
        </span>
      </div>`).join("");
  } catch (err) {
    host.innerHTML = `<div class="setting-hint" style="padding:10px 2px">Could not list backups: ${esc(String(err))}</div>`;
  }
}

async function openBackupDiff(id, versionId) {
  let backupText;
  try {
    backupText = await api.readBackup(id);
  } catch (err) {
    toast(String(err?.message ?? err), "error");
    return;
  }
  let currentText = "";
  let currentError = null;
  try {
    currentText = await api.getConfigRaw(versionId);
  } catch (err) {
    currentError = String(err?.message ?? err);
  }
  const rows = simpleLineDiff(backupText, currentText);
  const added = rows.filter((r) => r.type === "add").length;
  const removed = rows.filter((r) => r.type === "del").length;
  openModal({
    title: `Backup vs current — ${versionId}`,
    wide: true,
    bodyHTML: `
      <div class="diff-meta">
        <span class="diff-pill diff-pill-add">+${added} added</span>
        <span class="diff-pill diff-pill-del">−${removed} removed</span>
        <span class="setting-hint">Removed lines come from the backup, added lines come from the current config.</span>
      </div>
      ${currentError ? `<div class="vc-error">${icon("alert", 14)}<span>Current config unreadable: ${esc(currentError)}</span></div>` : ""}
      <div class="diff-view">${rows.map((r) => `
        <div class="diff-line ${r.type}"><span class="diff-sign">${r.type === "add" ? "+" : r.type === "del" ? "−" : " "}</span><span class="diff-text">${esc(r.text) || " "}</span></div>`).join("")}</div>`,
    actions: [{ label: "Close", kind: "ghost" }],
  });
}

function simpleLineDiff(oldText, newText) {
  const a = String(oldText).replace(/\r\n/g, "\n").split("\n");
  const b = String(newText).replace(/\r\n/g, "\n").split("\n");
  const n = a.length;
  const m = b.length;
  if (n * m > 1_200_000) {
    return [
      ...a.map((text) => ({ type: "del", text })),
      ...b.map((text) => ({ type: "add", text })),
    ];
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      rows.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ type: "del", text: a[i++] });
    } else {
      rows.push({ type: "add", text: b[j++] });
    }
  }
  while (i < n) rows.push({ type: "del", text: a[i++] });
  while (j < m) rows.push({ type: "add", text: b[j++] });
  return rows;
}

async function restoreBackup(id) {
  const ok = await confirmDialog({
    title: "Restore backup?",
    messageHTML: "The current config is backed up again first, then replaced with the chosen backup.",
    confirmLabel: "Restore",
  });
  if (!ok) return;
  try {
    await api.restoreBackup(id);
    toast("Backup restored", "ok");
    await refreshVersions();
    await refreshMatrixData();
    renderBackups();
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function renderAbout() {
  if (!state.appInfo) return;
  $("#about-version").textContent = `v${state.appInfo.version} · ${state.appInfo.platform}`;
  const store = $("#settings-store-path");
  if (store) {
    store.textContent = state.appInfo.store_path;
    store.title = state.appInfo.store_path;
  }
}

async function refreshUpdaterState() {
  try {
    const snap = await api.updaterState();
    if (!state.updater.busy && !state.updater.transient) state.updater.snapshot = snap;
  } catch {
    // Keep the local status line; a failed state read must never look like an update result.
  }
  renderUpdater();
}

function updaterTime(ms) {
  return ms ? formatTime(Math.floor(ms / 1000)) : "";
}

function updaterBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "0 MB";
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function renderUpdater() {
  const status = $("#updater-status");
  if (!status) return;
  const ui = state.updater;
  const snap = ui.snapshot;
  const phase = ui.transient ?? snap?.phase ?? "idle";
  const version = snap?.currentVersion || state.appInfo?.version || "-";
  const current = $("#updater-current");
  if (current) current.textContent = `v${version} / stable channel`;

  const button = $("#btn-check-updates");
  const label = $("#btn-check-updates-label");
  const busy = ui.busy || ["checking", "downloading", "installing"].includes(phase);
  if (button) button.disabled = busy;
  if (label) {
    if (phase === "checking") label.textContent = "Checking...";
    else if (phase === "downloading" || phase === "ready") label.textContent = "Updating...";
    else if (phase === "installing") label.textContent = "Installing...";
    else label.textContent = "Check for updates";
  }

  const update = snap?.update;
  const notes = update?.notes ? String(update.notes).trim() : "";
  const notesEl = $("#updater-notes");
  if (notesEl) {
    notesEl.hidden = !notes;
    notesEl.textContent = notes.length > 600 ? `${notes.slice(0, 600).trimEnd()}...` : notes;
  }
  const releaseBtn = $("#btn-open-update-release");
  if (releaseBtn) releaseBtn.textContent = update ? "Open release page" : "Open releases page";

  const progressEl = $("#updater-progress");
  const bar = $("#updater-progress-bar");
  const showProgress = phase === "downloading" || phase === "ready" || phase === "installing";
  if (progressEl) progressEl.hidden = !showProgress;
  const p = snap?.progress;
  const total = p?.totalBytes ?? 0;
  const downloaded = p?.downloadedBytes ?? 0;
  const pct = total > 0
    ? Math.min(100, Math.round((downloaded / total) * 100))
    : (phase === "ready" || phase === "installing" ? 100 : 0);
  if (bar) bar.style.width = `${pct}%`;

  let cls = "";
  let html = `${icon("info", 14)}<span>Checks the latest stable release when you click the button. Nothing downloads or restarts without it.</span>`;
  if (phase === "checking") {
    html = `${icon("refresh", 14)}<span>Checking the latest stable release...</span>`;
  } else if (phase === "available") {
    html = `${icon("download", 14)}<span>Update v${esc(update?.version ?? "")} found. Starting download...</span>`;
  } else if (phase === "downloading") {
    const amount = total > 0
      ? `${pct}% of ${updaterBytes(total)}`
      : updaterBytes(downloaded);
    html = `${icon("download", 14)}<span>Downloading v${esc(update?.version ?? "")} (${esc(amount)}). The signature is verified before installing.</span>`;
  } else if (phase === "ready" || phase === "installing") {
    html = `${icon("refresh", 14)}<span>Update v${esc(update?.version ?? "")} verified. Starting the installer and restarting...</span>`;
  } else if (phase === "up_to_date") {
    cls = "ok";
    const checked = updaterTime(snap?.checkedAt);
    html = `${icon("checkCircle", 14)}<span>Up to date: v${esc(snap?.currentVersion ?? version)} is the latest stable release${checked ? ` (checked ${esc(checked)})` : ""}.</span>`;
  } else if (phase === "error") {
    cls = "err";
    const message = snap?.error?.message || "The update check failed before anything was downloaded or installed.";
    const next = snap?.error?.nextStep
      ? `<span class="updater-next">Next step: ${esc(snap.error.nextStep)}</span>`
      : "";
    html = `${icon("alert", 14)}<span><strong>${esc(message)}</strong>${next}</span>`;
  }
  status.className = cls ? `updater-status ${cls}` : "updater-status";
  status.innerHTML = html;
}

async function checkAndUpdate() {
  const ui = state.updater;
  if (ui.busy) return;
  ui.busy = true;
  ui.transient = "checking";
  renderUpdater();
  try {
    let snap = await api.checkForUpdates();
    ui.transient = null;
    ui.snapshot = snap;
    renderUpdater();
    if (snap?.phase === "available") {
      ui.transient = "downloading";
      renderUpdater();
      snap = await api.downloadUpdate();
      ui.transient = null;
      ui.snapshot = snap;
      renderUpdater();
      if (snap?.phase === "ready") {
        ui.transient = "installing";
        renderUpdater();
        snap = await api.installUpdate();
        ui.transient = null;
        ui.snapshot = snap;
        renderUpdater();
      }
    }
    if (snap?.phase === "up_to_date") {
      toast(`Up to date: v${snap.currentVersion}`, "ok");
    } else if (snap?.phase === "error") {
      toast(snap.error?.message ?? "Update failed", "error");
    }
  } catch {
    const previous = ui.snapshot ?? { currentVersion: state.appInfo?.version ?? "-", channel: "stable" };
    ui.snapshot = {
      ...previous,
      phase: "error",
      checkedAt: null,
      update: null,
      progress: null,
      error: {
        code: "updater_unavailable",
        message: "The updater did not respond, so nothing was downloaded or installed.",
        nextStep: "Try again. If it keeps failing, restart the app or download the installer from the releases page.",
      },
    };
    toast("Update check failed", "error");
  } finally {
    ui.busy = false;
    ui.transient = null;
    renderUpdater();
  }
}

/* ═══════════════ command palette ═══════════════ */

const palette = { mode: "actions", items: [], sel: 0, token: 0, timer: null, escHandler: null };

function paletteActions() {
  return [
    { kind: "action", title: "Go to Dashboard", desc: "Frequent, recent and pinned folders", icon: "grid", group: "Navigate", run: () => goto("dashboard") },
    { kind: "action", title: "Go to Projects", desc: "Folder tree, roots and indexed search", icon: "folder", group: "Navigate", run: () => goto("projects") },
    { kind: "action", title: "Go to Installations", desc: "Detected OpenCode versions, binaries and configs", icon: "layers", group: "Navigate", run: () => goto("versions") },
    { kind: "action", title: "Go to Models", desc: "Models available to an installation", icon: "grid", group: "Navigate", run: () => goto("models") },
    { kind: "action", title: "Go to AGENTS.md", desc: "Global rules and project instruction files", icon: "file", group: "Navigate", run: () => goto("agents") },
    { kind: "action", title: "Go to Health", desc: "Audit configs, skill links and the folder index", icon: "activity", group: "Navigate", run: () => goto("health") },
    { kind: "action", title: "Go to MCP Servers", desc: "Toggle and sync servers across installations", icon: "server", group: "Navigate", run: () => goto("mcps") },
    { kind: "action", title: "Go to Skills", desc: "Local and shared skills per installation", icon: "star", group: "Navigate", run: () => goto("skills") },
    { kind: "action", title: "Go to Settings", desc: "Theme, terminal and backups", icon: "gear", group: "Navigate", run: () => goto("settings") },
    { kind: "action", title: "Rescan", desc: "Re-detect installs", icon: "refresh", group: "Actions", run: () => $("#btn-rescan-top")?.click() },
    { kind: "action", title: "Rebuild folder index", desc: "Re-index file and folder names", icon: "refresh", group: "Actions", run: () => rebuildWorkspaceIndex(true) },
    { kind: "action", title: "Add project folder", desc: "Add an index root and show it in the tree", icon: "plus", group: "Actions", run: () => { goto("projects"); return addIndexRoot(); } },
    { kind: "action", title: "Back up all", desc: "Copy every opencode.json", icon: "shield", group: "Actions", run: () => backupNow() },
    { kind: "action", title: "Run health checks", desc: "Refresh the diagnostics on the Health page", icon: "activity", group: "Actions", run: () => { goto("health"); return refreshHealth(); } },
    { kind: "action", title: "New global AGENTS.md", desc: "Create shared rules for an installation", icon: "file", group: "Actions", run: () => { goto("agents"); return newGlobalAgents(); } },
    { kind: "action", title: "Add project AGENTS.md", desc: "Manage instructions for another folder", icon: "folder", group: "Actions", run: () => { goto("agents"); return addAgentsProject(); } },
    { kind: "action", title: "Add MCP server", desc: "Choose exactly which installations receive it", icon: "plus", group: "Actions", run: () => openAddMcpModal() },
    { kind: "action", title: "Create skill", desc: "Scaffold SKILL.md in the installations you pick", icon: "zap", group: "Actions", run: () => openCreateSkillModal() },
    { kind: "action", title: "Import skill folder", desc: "Copy an existing skill into selected installations", icon: "package", group: "Actions", run: () => openImportSkillModal() },
    { kind: "action", title: "Install skill from GitHub link", desc: "Paste a link or an npx skills add command, preview, then install", icon: "link", group: "Actions", run: () => openInstallSkillLinkModal() },
    { kind: "action", title: "Open shared skills folder", desc: "Reveal the linked skills directory in Explorer", icon: "folder", group: "Files", run: () => api.openSharedSkillsDir().catch((err) => toast(String(err?.message ?? err), "error")) },
    { kind: "action", title: "Open backups folder", desc: "Browse timestamped config backups", icon: "file", group: "Files", run: () => api.openBackupsDir().catch((err) => toast(String(err?.message ?? err), "error")) },
    { kind: "action", title: "Open AGENTS.md backups", desc: "Browse saved instruction-file versions", icon: "file", group: "Files", run: () => api.openAgentsBackupsDir().catch((err) => toast(String(err?.message ?? err), "error")) },
    { kind: "action", title: "Open data folder", desc: "Settings, index and backup storage", icon: "file", group: "Files", run: () => api.openDataDir().catch((err) => toast(String(err?.message ?? err), "error")) },
    { kind: "action", title: "Export settings", desc: "Save a copy of store.json to Downloads", icon: "download", group: "Files", run: async () => {
      const path = await api.exportSettings();
      toast(`Settings exported to ${path}`, "ok");
    } },
    { kind: "action", title: "Toggle theme", desc: "Switch between dark and light", icon: "sun", group: "Appearance", run: () => $("#theme-quick")?.click() },
    { kind: "action", title: "Keyboard shortcuts", desc: "Show every shortcut in the app", icon: "keyboard", group: "Help", run: () => showShortcuts() },
  ];
}

function openPalette(mode = "actions") {
  const root = $("#palette-root");
  if (!root) return;
  if ($("#palette-backdrop")) closePalette();
  palette.mode = mode;
  palette.sel = 0;
  palette.token++;
  root.innerHTML = `
    <div class="palette-backdrop" id="palette-backdrop">
      <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div class="palette-search">
          ${icon("search", 18)}
          <input id="palette-input" type="text" autocomplete="off" spellcheck="false"
                 placeholder="${mode === "actions" ? "Search actions…" : "Search folders…  type > for actions"}" />
          <kbd class="kbd">Esc</kbd>
        </div>
        <div class="palette-list" id="palette-list" role="listbox"></div>
        <div class="palette-foot">
          <span><kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> navigate</span>
          <span><kbd class="kbd">Enter</kbd> run</span>
          <span class="palette-foot-hint">${mode === "actions" ? "Ctrl+P opens folder search" : "Type > for actions"}</span>
        </div>
      </div>
    </div>`;
  const input = $("#palette-input");
  input.addEventListener("input", () => {
    palette.sel = 0;
    clearTimeout(palette.timer);
    palette.timer = setTimeout(() => renderPalette(), 60);
  });
  input.addEventListener("keydown", onPaletteKey);
  $("#palette-backdrop").addEventListener("mousedown", (e) => {
    if (e.target.id === "palette-backdrop") closePalette();
  });
  palette.escHandler = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closePalette();
    }
  };
  document.addEventListener("keydown", palette.escHandler, true);
  renderPalette();
  setTimeout(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, 20);
}

function closePalette() {
  clearTimeout(palette.timer);
  if (palette.escHandler) {
    document.removeEventListener("keydown", palette.escHandler, true);
    palette.escHandler = null;
  }
  const root = $("#palette-root");
  if (root) root.innerHTML = "";
  palette.items = [];
}

async function renderPalette() {
  const input = $("#palette-input");
  if (!input) return;
  const raw = input.value;
  const actionsMode = palette.mode === "actions" || raw.trimStart().startsWith(">");
  const q = (actionsMode ? raw.replace(/^>\s*/, "") : raw).trim().toLowerCase();
  const token = ++palette.token;

  let items;
  if (actionsMode) {
    items = paletteActions()
      .filter((a) => !q || `${a.title} ${a.group} ${a.desc}`.toLowerCase().includes(q))
      .slice(0, 40);
  } else {
    try {
      const hits = await api.searchFolders(raw, 20);
      if (token !== palette.token) return;
      items = hits.map((h) => ({
        kind: "folder",
        title: h.name,
        desc: h.path,
        path: h.path,
        icon: h.kind === "project" ? "project" : "folder",
      }));
    } catch {
      items = [];
    }
  }
  if (token !== palette.token) return;
  palette.items = items;
  if (palette.sel >= items.length) palette.sel = Math.max(0, items.length - 1);
  renderPaletteList(actionsMode, q);
}

function renderPaletteList(actionsMode, q) {
  const host = $("#palette-list");
  if (!host) return;
  if (!palette.items.length) {
    host.innerHTML = actionsMode
      ? `<div class="palette-empty">No action matches “${esc(q)}”.</div>`
      : `<div class="palette-empty">No folder matches “${esc(q)}”. Try a shorter query, or type > for actions.</div>`;
    return;
  }
  host.innerHTML = palette.items.map((it, i) => `
    <button class="palette-item ${i === palette.sel ? "active" : ""}" type="button" role="option" data-palette-index="${i}">
      <span class="palette-item-icon">${icon(it.icon ?? "folder", 16)}</span>
      <span class="palette-item-copy">
        <span class="palette-item-title">${esc(it.title)}</span>
        <span class="palette-item-desc">${esc(truncateMiddle(it.desc ?? "", 96))}</span>
      </span>
      ${it.group ? `<span class="palette-item-group">${esc(it.group)}</span>` : ""}
      <span class="palette-item-enter">↵</span>
    </button>`).join("");
  $$("[data-palette-index]", host).forEach((btn) => {
    btn.addEventListener("mouseenter", () => {
      palette.sel = Number(btn.dataset.paletteIndex);
      paintPaletteSelection();
    });
    btn.addEventListener("click", () => runPaletteItem(palette.items[Number(btn.dataset.paletteIndex)]));
  });
}

function paintPaletteSelection() {
  const host = $("#palette-list");
  if (!host) return;
  $$(".palette-item", host).forEach((el, idx) => el.classList.toggle("active", idx === palette.sel));
  $(".palette-item.active", host)?.scrollIntoView({ block: "nearest" });
}

function onPaletteKey(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    closePalette();
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!palette.items.length) return;
    const delta = e.key === "ArrowDown" ? 1 : -1;
    palette.sel = (palette.sel + delta + palette.items.length) % palette.items.length;
    paintPaletteSelection();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    runPaletteItem(palette.items[palette.sel]);
  }
}

function runPaletteItem(item) {
  if (!item) return;
  const isFolder = item.kind === "folder";
  closePalette();
  if (isFolder) {
    const def = defaultVersionId();
    if (def) launchFolder(item.path, def);
    else toast("No OpenCode installation detected on PATH", "error");
    return;
  }
  Promise.resolve(item.run?.()).catch((err) => toast(String(err?.message ?? err), "error"));
}

/* ═══════════════ keyboard help ═══════════════ */

function showShortcuts() {
  const row = (keys, label) => `
    <div class="shortcut-row">
      <div class="shortcut-keys">${keys.map((k) => `<kbd class="kbd">${esc(k)}</kbd>`).join("")}</div>
      <span class="shortcut-label">${esc(label)}</span>
    </div>`;
  openModal({
    title: "Keyboard shortcuts",
    wide: true,
    bodyHTML: `
      <div class="shortcut-grid">
        ${row(["Ctrl", "K"], "Search and launch a folder from the Dashboard")}
        ${row(["Ctrl", "Shift", "P"], "Open the command palette")}
        ${row(["Ctrl", "P"], "Open the folder palette")}
        ${row(["Ctrl", "1…9"], "Open the last used folder in installation 1…9")}
        ${row(["Alt", "1…9"], "Jump to Dashboard, Projects, Installations, AGENTS, Health, MCP, Skills, Settings")}
        ${row(["↑", "↓"], "Move through the folder tree or search results")}
        ${row(["Enter"], "Open the selected folder · Ctrl+Enter launches it")}
        ${row(["/"], "Search and launch a folder from anywhere")}
        ${row(["?"], "Show this shortcut sheet")}
        ${row(["Esc"], "Close a dialog or the command palette")}
      </div>`,
    actions: [{ label: "Got it", kind: "primary" }],
  });
}

/* ═══════════════ boot ═══════════════ */
wireVersionsActions();
init();
