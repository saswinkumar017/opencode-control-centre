import { api, onAppEvent, pickFolder } from "./api.js";
import {
  $, $$, esc, icon, toast, openModal, confirmDialog,
  timeAgo, formatTime, basename, truncateMiddle, copyText,
} from "./ui.js";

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
  appInfo: null,
  results: [],
  searchSel: -1,
  loading: false,
  workspace: {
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
  wireWorkspacePage();
  wireMcpsPage();
  wireSkillsPage();
  wireSettingsPage();
  wireHealthPage();
  wireAgentsPage();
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
    state.workspace.stats = workspace;
    state.workspace.roots = workspace.roots;

    applyAppearance(settings.theme, settings.accent);
    renderStatusPill();
    renderBadges();
    renderStats();
    renderPinned();
    renderRecents();
    renderHeroResults(stateToQuery());
    renderVersionCards();
    renderMcpMatrix();
    renderSkillsMatrix();
    renderHealth();
    renderAgents();
    renderSettings();
    renderProjects();
    ensureWorkspaceTree()
      .then(() => {
        renderWorkspacePage();
        renderHeroResults(stateToQuery());
      })
      .catch((err) => toast(String(err?.message ?? err), "error"));
    if (!state.appInfo) {
      state.appInfo = await api.appInfo().catch(() => null);
      renderAbout();
    }
  } catch (err) {
    toast(`Failed to load: ${err?.message ?? err}`, "error");
  } finally {
    state.loading = false;
  }
}

async function refreshIndexOnly() {
  state.indexStats = await api.indexStats();
  state.workspace.stats = await api.workspaceStats();
  state.workspace.roots = state.workspace.stats.roots;
  renderIndexMeta();
  renderProjects();
  renderWorkspacePage();
  renderHeroResults(stateToQuery());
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

const stateToQuery = () => $("#hero-search")?.value ?? "";

/* ═══════════════ navigation ═══════════════ */

const PAGE_TITLES = {
  dashboard: "Dashboard",
  projects: "Projects",
  workspace: "Workspace",
  versions: "Installations",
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
  $("#topbar-title").textContent = PAGE_TITLES[page] ?? page;
  if (page === "health") refreshHealth();
  if (page === "workspace") ensureWorkspacePage();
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
      const input = $("#hero-search");
      input.focus();
      input.select();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && /^[1-9]$/.test(e.key) && state.page === "dashboard") {
      const v = state.versions[Number(e.key) - 1];
      const sel = selectedResult();
      if (v && sel && sel.kind !== "file") {
        e.preventDefault();
        launchFolder(sel.path, v.id);
      }
      return;
    }
    if (e.altKey && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      const pages = ["dashboard", "projects", "workspace", "versions", "agents", "health", "mcps", "skills", "settings"];
      goto(pages[Number(e.key) - 1]);
      return;
    }
    if (!inField && e.key === "?") {
      e.preventDefault();
      showShortcuts();
      return;
    }
    if (!inField && e.key === "/") {
      e.preventDefault();
      goto("dashboard");
      $("#hero-search").focus();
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
      await ensureWorkspaceTree();
      renderHeroResults(stateToQuery());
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

  const workspaceBadge = $("#badge-workspace");
  if (workspaceBadge) {
    const total = state.workspace?.stats?.total ?? 0;
    workspaceBadge.textContent = total > 0 ? wsCompact(total) : "–";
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

function statCard({ iconName, value, label, sub }) {
  return `
    <div class="stat-card">
      <div class="stat-icon">${icon(iconName, 20)}</div>
      <div>
        <div class="stat-value">${esc(value)}</div>
        <div class="stat-label">${esc(label)}</div>
        <div class="stat-sub">${esc(sub)}</div>
      </div>
    </div>`;
}

function renderStats() {
  const enabledMcp = state.versions.reduce((acc, v) => acc + v.mcp_enabled, 0);
  const totalMcp = state.versions.reduce((acc, v) => acc + v.mcp_total, 0);
  const localSkills = state.versions.reduce((acc, v) => acc + v.skills_local, 0);
  const sharedSkills = state.versions.reduce((acc, v) => acc + v.skills_shared, 0);
  const installing = state.versions.map((v) => v.name).join(" · ") || "none";
  $("#stat-grid").innerHTML =
    statCard({ iconName: "terminal", value: String(state.versions.length), label: "Installations", sub: installing }) +
    statCard({ iconName: "server", value: String(state.mcps.length), label: "MCP servers", sub: `${enabledMcp} enabled` }) +
    statCard({ iconName: "zap", value: String(state.skills.length), label: "Skills", sub: `${localSkills} local · ${sharedSkills} shared` }) +
    statCard({ iconName: "star", value: String(state.pins.length), label: "Pinned projects", sub: "quick launch" });
  $("#hero-installation-count").textContent =
    state.versions.length === 0 ? "no installations" : `${state.versions.length} installation${state.versions.length > 1 ? "s" : ""}`;
}

function versionChipsHTML(path, compact = false) {
  return state.versions.map((v, i) => `
    <button class="vchip" data-launch="${esc(v.id)}" data-path="${esc(path)}" style="--vc:${vColor(v.id)}"
            title="Open in ${esc(v.id)}${i < 9 ? `  (Ctrl+${i + 1})` : ""}">
      <i></i>${esc(v.id)}
    </button>`).join("");
}

function renderPinned() {
  const grid = $("#pinned-grid");
  if (state.pins.length === 0) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><strong>No pinned folders yet</strong>Star any folder in the search above — it will live here, one click from a session.</div>`;
    return;
  }
  grid.innerHTML = state.pins.map((p) => `
    <div class="pin-card" data-path="${esc(p.path)}">
      <div class="pin-card-top">
        <div class="pin-name" title="${esc(p.path)}">${esc(p.label || basename(p.path))}</div>
        <button class="mini-btn danger" data-unpin="${esc(p.path)}" title="Unpin">${icon("star", 13)}</button>
      </div>
      <div class="pin-path" title="${esc(p.path)}">${esc(truncateMiddle(p.path, 64))}</div>
      <div class="pin-actions">
        <div class="pin-vchips">${versionChipsHTML(p.path)}</div>
        <button class="mini-btn" data-explorer="${esc(p.path)}" title="Open in Explorer">${icon("folder", 13)}</button>
      </div>
    </div>`).join("");
}

function renderRecents() {
  const list = $("#recent-list");
  const items = state.recents.slice(0, 9);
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
      <button class="recent-again" data-launch="${esc(r.version)}" data-path="${esc(r.path)}">Again</button>
    </div>`).join("");
}

/* ═══════════════ quick search ═══════════════ */

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function wireDashboard() {
  const input = $("#hero-search");
  const clearBtn = $("#hero-clear");

  input.addEventListener("input", debounce(() => {
    clearBtn.classList.toggle("visible", input.value.length > 0);
    renderHeroResults(input.value);
  }, 70));

  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveSearchSelection(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const sel = selectedResult() ?? state.results[0];
      if (!sel) return;
      if (sel.kind === "file") {
        api.openPath(sel.path).catch((err) => toast(String(err?.message ?? err), "error"));
        return;
      }
      const def = defaultVersionId();
      if (def) launchFolder(sel.path, def);
      else toast("No OpenCode installation detected on PATH", "error");
    } else if (e.key === "Escape") {
      input.value = "";
      clearBtn.classList.remove("visible");
      renderHeroResults("");
    }
  });

  clearBtn.addEventListener("click", () => {
    input.value = "";
    clearBtn.classList.remove("visible");
    renderHeroResults("");
    input.focus();
  });

  $("#goto-projects").addEventListener("click", () => goto("projects"));
  $("#clear-recents-btn").addEventListener("click", async () => {
    await api.clearRecents();
    state.recents = [];
    renderRecents();
    toast("Recent launches cleared", "ok");
  });
  $("#qa-backup").addEventListener("click", backupNow);
  $("#qa-rescan").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.classList.add("spinning");
    try {
      await api.rebuildIndex();
      await api.rebuildWorkspaceIndex();
      await refreshVersions();
      await refreshIndexOnly();
      resetWorkspaceTree();
      await ensureWorkspaceTree();
      renderHeroResults(stateToQuery());
      toast("Folder and workspace indexes rebuilt", "ok");
    } finally {
      b.classList.remove("spinning");
    }
  });
  $("#qa-shared-skills").addEventListener("click", () =>
    api.openSharedSkillsDir().catch((err) => toast(String(err?.message ?? err), "error"))
  );

  $("#dash-add-root")?.addEventListener("click", addWorkspaceRoot);
  $("#dash-new-folder")?.addEventListener("click", () => openNewFolderModal());
  $("#dash-rebuild")?.addEventListener("click", () => rebuildWorkspaceIndex(true));
  $("#dash-tree")?.addEventListener("click", onWorkspaceTreeClick);

  $("#dash-versions")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dash-launch]");
    if (!btn || btn.disabled) return;
    const folder = dashboardFolderPath();
    if (!folder) {
      toast("Pick a folder first", "info");
      return;
    }
    launchFolder(folder, btn.dataset.dashLaunch);
  });

  $("#dash-reveal")?.addEventListener("click", () => {
    const folder = dashboardFolderPath();
    if (!folder) {
      toast("Pick a folder first", "info");
      return;
    }
    api.openPath(folder).catch((err) => toast(String(err?.message ?? err), "error"));
  });

  $("#dash-copy")?.addEventListener("click", () => {
    const sel = state.workspace.selected;
    if (!sel) {
      toast("Nothing selected", "info");
      return;
    }
    copyText(sel.path).then((ok) => toast(ok ? "Path copied" : "Copy failed", ok ? "ok" : "error"));
  });

  $("#search-results")?.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    const row = e.target.closest(".result-row");
    if (!row) return;
    const hit = state.results[Number(row.dataset.index)];
    if (!hit) return;
    state.searchSel = Number(row.dataset.index);
    activateDashboardHit(hit);
  });

  $("#search-results")?.addEventListener("dblclick", (e) => {
    const row = e.target.closest(".result-row");
    if (!row) return;
    const hit = state.results[Number(row.dataset.index)];
    if (!hit) return;
    if (hit.kind === "file") {
      api.openPath(hit.path).catch((err) => toast(String(err?.message ?? err), "error"));
      return;
    }
    const def = defaultVersionId();
    if (def) launchFolder(hit.path, def);
  });

  // delegated clicks for results + pinned + recents
  document.addEventListener("click", onDelegatedAction);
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
    api.removePin(t.dataset.unpin).then((pins) => { state.pins = pins; renderPinned(); renderBadges(); renderHeroResults(stateToQuery()); toast("Unpinned", "ok"); });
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
    renderHeroResults(stateToQuery());
    if (state.page === "projects") renderProjects();
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function selectedResult() {
  return state.searchSel >= 0 ? state.results[state.searchSel] : (state.results.length === 1 ? state.results[0] : null);
}

function defaultVersionId() {
  return state.versions.find((v) => v.is_default)?.id ?? state.versions[0]?.id ?? null;
}

function dashboardFolderPath() {
  const sel = state.workspace.selected;
  if (!sel) return null;
  return sel.kind === "dir" ? sel.path : wsDirname(sel.path);
}

function activateDashboardHit(hit) {
  state.workspace.selected = {
    path: hit.path,
    name: hit.name,
    kind: hit.kind === "dir" ? "dir" : "file",
    size: hit.size ?? 0,
    modified: hit.modified ?? 0,
    is_agents: Boolean(hit.is_agents),
  };
  renderWorkspacePage();
  $$(".result-row", $("#search-results")).forEach((row, i) =>
    row.classList.toggle("active", i === state.searchSel)
  );
}

function moveSearchSelection(delta) {
  if (state.results.length === 0) return;
  state.searchSel = (state.searchSel + delta + state.results.length) % state.results.length;
  const hit = state.results[state.searchSel];
  if (hit) activateDashboardHit(hit);
  $$(".result-row", $("#search-results")).forEach((row, i) =>
    row.classList.toggle("active", i === state.searchSel)
  );
  const active = $(".result-row.active", $("#search-results"));
  active?.scrollIntoView({ block: "nearest" });
}

function renderDashboardExplorer() {
  const count = $("#dash-version-count");
  if (count) count.textContent = String(state.versions.length);
  renderWorkspaceTrees();
  renderDashboardLaunchPanel();
}

function versionLabel(v) {
  const raw = String(v?.version ?? "").trim();
  if (!raw) return "detected";
  const first = raw.split(/\r?\n/)[0].trim();
  if (first.length <= 24 && /^v?\d\.\d/.test(first)) return first;
  return "detected";
}

function renderDashboardLaunchPanel() {
  const sel = state.workspace.selected;
  const folder = dashboardFolderPath();
  const selHost = $("#dash-selected");
  if (selHost) {
    selHost.innerHTML = sel
      ? `<div class="dash-selected-icon">${icon(sel.kind === "dir" ? "folderOpen" : "file", 16)}</div>
         <div class="dash-selected-copy">
           <div class="dash-selected-name">${esc(sel.kind === "dir" ? sel.name : `${sel.name}`)}</div>
           <div class="dash-selected-path" title="${esc(sel.path)}">${esc(truncateMiddle(sel.path, 58))}</div>
         </div>`
      : `<div class="dash-selected-empty">Select a folder in the tree or a search result, then launch any installation here.</div>`;
  }

  const host = $("#dash-versions");
  if (!host) return;
  if (state.versions.length === 0) {
    host.innerHTML = `<div class="dash-panel-empty">No OpenCode installation detected on PATH.</div>`;
    return;
  }

  host.innerHTML = state.versions.map((v, i) => `
    <button class="dash-version" data-dash-launch="${esc(v.id)}" style="--vc:${vColor(v.id)}"
            ${folder ? "" : "disabled"} title="${folder ? `Launch ${esc(v.id)}` : "Pick folder first"}">
      <i></i>
      <span class="dash-version-copy">
        <span class="dash-version-name">${esc(v.id)}</span>
        <span class="dash-version-meta">${v.is_default ? "default" : esc(versionLabel(v))}</span>
      </span>
      ${i < 9 ? `<kbd class="kbd dash-version-key">Ctrl ${i + 1}</kbd>` : ""}
    </button>`).join("");
}

let heroSearchSeq = 0;

async function renderHeroResults(query) {
  const container = $("#search-results");
  const tree = $("#dash-tree");
  const title = $("#dash-explorer-title");
  const sub = $("#dash-explorer-sub");
  const q = String(query ?? "").trim();

  if (!q) {
    heroSearchSeq++;
    state.results = [];
    state.searchSel = -1;
    if (container) {
      container.innerHTML = "";
      container.classList.add("is-hidden");
    }
    tree?.classList.remove("is-hidden");
    if (title) title.textContent = "Workspace explorer";
    if (sub) sub.textContent = "Folders load on demand · search above";
    renderDashboardExplorer();
    return;
  }

  tree?.classList.add("is-hidden");
  container?.classList.remove("is-hidden");
  if (title) title.textContent = `Search “${q}”`;
  if (sub) sub.textContent = "Searching indexed file and folder names…";

  const seq = ++heroSearchSeq;
  try {
    const hits = await api.searchWorkspace(q, 80);
    if (seq !== heroSearchSeq) return;
    state.results = hits;
  } catch (err) {
    if (seq !== heroSearchSeq) return;
    state.results = [];
  }
  state.searchSel = -1;

  if (sub) {
    sub.textContent = `${state.results.length} match${state.results.length === 1 ? "" : "es"} across indexed workspaces`;
  }

  if (state.results.length === 0) {
    container.innerHTML = `<div class="empty-state dash-search-empty"><strong>No matches for “${esc(q)}”</strong>Only names inside the added workspace roots are indexed. Add a folder or rebuild the index above.</div>`;
    return;
  }

  container.innerHTML = state.results.map((r, i) => {
    const isDir = r.kind === "dir";
    return `
      <div class="result-row" role="option" data-index="${i}">
        <div class="result-icon">${icon(isDir ? "folder" : r.is_agents ? "fileText" : wsFileIcon(r), 17)}</div>
        <div style="min-width:0">
          <div class="result-name">${esc(r.name)} <span class="folder-kind ${isDir ? "project" : "file"}">${isDir ? "folder" : "file"}</span></div>
          <div class="result-path" title="${esc(r.path)}">${esc(basename(r.root || ""))} · ${esc(truncateMiddle(r.rel, 78))}</div>
        </div>
        <div class="result-meta">
          ${isDir ? `<div class="vchips">${versionChipsHTML(r.path, true)}</div>` : ""}
          <button class="mini-btn" data-explorer="${esc(r.path)}" title="Reveal in Explorer">${icon("folder", 13)}</button>
        </div>
      </div>`;
  }).join("");
}

async function launchFolder(path, versionId) {
  try {
    await api.launchOpencode(versionId, path);
    toast(`Opening ${basename(path)} in ${versionId}`, "ok");
    state.recents = await api.listRecents();
    renderRecents();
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
  $("#projects-filter").addEventListener("input", debounce(renderProjects, 70));
  $("#btn-add-root").addEventListener("click", addScanRoot);
  $("#btn-rescan-roots").addEventListener("click", async () => {
    const b = $("#btn-rescan-roots");
    b.classList.add("spinning");
    try {
      await api.rebuildIndex();
      await refreshIndexOnly();
      toast("Folder index rebuilt", "ok");
    } finally { b.classList.remove("spinning"); }
  });
}

function renderIndexMeta() {
  const s = state.indexStats;
  const text = s
    ? `${s.total.toLocaleString()} folders · ${s.projects.toLocaleString()} projects · indexed ${s.built_at ? timeAgo(s.built_at) : "never"}`
    : "–";
  const a = $("#index-meta");
  const b = $("#settings-index-meta");
  if (a) a.textContent = text;
  if (b) b.textContent = text;
  const chip = $("#folders-count");
  if (chip) chip.textContent = String(s?.total ?? 0);
}

function renderRootsList(containerId) {
  const host = $(containerId);
  if (!host) return;
  const roots = state.indexStats?.roots ?? [];
  if (roots.length === 0) {
    host.innerHTML = `<div class="empty-state"><strong>No roots configured</strong>Add folders that contain your projects — the indexer skips node_modules, .git and build output automatically.</div>`;
    return;
  }
  host.innerHTML = roots.map((r) => `
    <div class="root-row" title="${esc(r.path)}">
      ${icon("folder", 15)}
      <span class="root-path">${esc(r.path)}</span>
      ${r.exists ? "" : '<span class="root-missing">missing</span>'}
      <button class="mini-btn danger" data-remove-root="${esc(r.path)}" title="Remove from index">${icon("x", 12)}</button>
    </div>`).join("");
}

async function addScanRoot() {
  const picked = await pickFolder("Add a folder to the search index");
  if (!picked) return;
  const current = effectiveRoots();
  if (current.some((p) => p.toLowerCase() === picked.toLowerCase())) {
    toast("That root is already indexed", "info");
    return;
  }
  try {
    await api.updateSettings({ scan_roots: [...current, picked] });
    state.settings = await api.getSettings();
    toast("Indexing new root…", "info");
    await api.rebuildIndex();
    await api.rebuildWorkspaceIndex();
    await refreshIndexOnly();
    resetWorkspaceTree();
    renderSettings();
    toast("Root added and indexed", "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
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
  renderRootsList("#roots-list");
  renderRootsList("#settings-roots");

  const host = $("#projects-list");
  const query = ($("#projects-filter")?.value ?? "").trim().toLowerCase();
  const pinnedSet = new Set(state.pins.map((p) => p.path.toLowerCase()));

  api.searchFolders(query, 80).then((hits) => {
    if (!hits.length) {
      host.innerHTML = `<div class="empty-state"><strong>Nothing matches</strong>Try a different filter, or add more index roots.</div>`;
      return;
    }
    host.innerHTML = hits.map((h) => `
      <div class="folder-row" data-path="${esc(h.path)}">
        <div class="result-icon" style="width:30px;height:30px;border-radius:8px">${icon(h.kind === "project" ? "project" : "folder", 15)}</div>
        <div style="min-width:0">
          <div class="result-name" style="font-size:12px">${esc(h.name)}</div>
          <div class="result-path" title="${esc(h.path)}">${esc(truncateMiddle(h.path, 70))}</div>
        </div>
        <div class="result-meta">
          <button class="chip-star ${pinnedSet.has(h.path.toLowerCase()) || h.pinned ? "pinned" : ""}" data-pin="${esc(h.path)}" title="Pin / unpin">${icon("star", 13)}</button>
          ${versionChipsHTML(h.path)}
          <button class="mini-btn" data-explorer="${esc(h.path)}" title="Open in Explorer">${icon("folder", 13)}</button>
          <button class="mini-btn" data-copy="${esc(h.path)}" title="Copy path">${icon("copy", 12)}</button>
          <button class="mini-btn" data-shortcut="${esc(h.path)}" title="Create desktop shortcut">${icon("desktop", 13)}</button>
        </div>
      </div>`).join("");
  }).catch((err) => {
    host.innerHTML = `<div class="empty-state">Search failed: ${esc(String(err))}</div>`;
  });
}

/* ═══════════════ workspace page ═══════════════ */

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
  return wsPathKey(state.workspace.selected?.path) === wsPathKey(path);
}

function resetWorkspaceTree() {
  const ws = state.workspace;
  ws.loaded.clear();
  ws.expanded.clear();
  ws.loading.clear();
  ws.entries.clear();
  ws.selected = null;
  ws.results = [];
  ws.started = false;
}

function wireWorkspacePage() {
  $("#btn-workspace-rebuild")?.addEventListener("click", () => rebuildWorkspaceIndex(true));
  $("#btn-workspace-add")?.addEventListener("click", addWorkspaceRoot);
  $("#btn-workspace-new")?.addEventListener("click", () => openNewFolderModal());

  const input = $("#workspace-search");
  input?.addEventListener("input", debounce(runWorkspaceSearch, 140));

  $("#workspace-tree")?.addEventListener("click", onWorkspaceTreeClick);
  $("#workspace-results")?.addEventListener("click", onWorkspaceResultsClick);
  $("#workspace-detail")?.addEventListener("click", onWorkspaceDetailClick);
}

async function ensureWorkspaceTree() {
  const ws = state.workspace;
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

async function ensureWorkspacePage() {
  await ensureWorkspaceTree();
  renderWorkspacePage();
  renderWorkspaceResults();
}

async function loadWorkspaceStats() {
  try {
    const stats = await api.workspaceStats();
    state.workspace.stats = stats;
    state.workspace.roots = stats.roots ?? [];
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

async function loadWorkspaceRootLevels() {
  const ws = state.workspace;
  const roots = (ws.roots ?? []).filter((r) => r.exists);
  await Promise.all(roots.map(async (root) => {
    ws.expanded.add(root.path);
    await loadWorkspaceDir(root.path, { render: false });
  }));
}

function renderWorkspacePage() {
  const ws = state.workspace;
  const stats = ws.stats;

  const count = $("#workspace-root-count");
  if (count) count.textContent = String(ws.roots.length);
  const badge = $("#badge-workspace");
  if (badge) badge.textContent = stats?.total ? wsCompact(stats.total) : "–";

  const chip = $("#workspace-index-chip");
  if (chip) {
    chip.textContent = stats?.built_at ? "indexed" : "not indexed";
    chip.classList.toggle("chip-ok", Boolean(stats?.built_at && !stats?.truncated));
    chip.classList.toggle("chip-warn", Boolean(stats?.truncated));
  }

  const meta = $("#workspace-index-meta");
  if (meta) {
    meta.textContent = stats
      ? `${(stats.files ?? 0).toLocaleString()} files · ${(stats.folders ?? 0).toLocaleString()} folders · indexed ${stats.built_at ? timeAgo(stats.built_at) : "never"}${stats.truncated ? " · capped" : ""}`
      : "–";
  }

  renderWorkspaceTrees();
  renderWorkspaceDetail();
  renderDashboardExplorer();
}

function workspaceTreeHTML() {
  const ws = state.workspace;
  if (ws.roots.length === 0) {
    return `
      <div class="empty-state ws-empty">
        <strong>No workspaces yet</strong>
        Add a folder to the index and it appears here as a normal file tree. Search covers every file and folder inside it.
      </div>`;
  }
  return ws.roots.map((root) => wsRootHTML(root)).join("");
}

function renderWorkspaceTrees() {
  const html = workspaceTreeHTML();
  for (const id of ["#workspace-tree", "#dash-tree"]) {
    const host = $(id);
    if (host) host.innerHTML = html;
  }
}

function wsRootHTML(root) {
  const ws = state.workspace;
  const open = ws.expanded.has(root.path);
  const selected = wsIsSelected(root.path) ? " is-selected" : "";
  const entries = ws.loaded.get(root.path);
  return `
    <div class="ws-node ws-root-node">
      <button class="ws-row ws-root-row${selected}" data-ws-dir="${esc(root.path)}" data-depth="0" title="${esc(root.path)}">
        <span class="ws-chevron${open ? " open" : ""}">${icon("chevron", 12)}</span>
        <span class="ws-icon">${icon(open ? "folderOpen" : "folder", 15)}</span>
        <span class="ws-name">${esc(root.name)}</span>
        ${root.exists ? "" : `<span class="ws-tag ws-tag-missing">missing</span>`}
        <span class="ws-count">${entries ? entries.length : ""}</span>
      </button>
      <div class="ws-children">${open ? wsChildrenHTML(root.path, entries, 1) : ""}</div>
    </div>`;
}

function wsChildrenHTML(dir, entries, depth) {
  const ws = state.workspace;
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
  const ws = state.workspace;
  const pad = `--depth:${depth}`;
  if (entry.kind === "dir") {
    const open = ws.expanded.has(entry.path);
    const selected = wsIsSelected(entry.path) ? " is-selected" : "";
    const children = ws.loaded.get(entry.path);
    return `
      <div class="ws-node">
        <button class="ws-row${selected}" data-ws-dir="${esc(entry.path)}" data-depth="${depth}" style="${pad}" title="${esc(entry.path)}">
          <span class="ws-chevron${open ? " open" : ""}">${icon("chevron", 12)}</span>
          <span class="ws-icon">${icon(open ? "folderOpen" : "folder", 14)}</span>
          <span class="ws-name">${esc(entry.name)}</span>
        </button>
        <div class="ws-children">${open ? wsChildrenHTML(entry.path, children, depth + 1) : ""}</div>
      </div>`;
  }
  const selected = wsIsSelected(entry.path) ? " is-selected" : "";
  return `
    <button class="ws-row ws-file-row${selected}${entry.is_agents ? " ws-agents-file" : ""}" data-ws-file="${esc(entry.path)}" data-depth="${depth}" style="${pad}" title="${esc(entry.path)}">
      <span class="ws-chevron ws-chevron-empty"></span>
      <span class="ws-icon">${icon(entry.is_agents ? "fileText" : wsFileIcon(entry), 14)}</span>
      <span class="ws-name">${esc(entry.name)}</span>
      ${entry.is_agents ? `<span class="ws-tag ws-tag-agents">edit</span>` : ""}
    </button>`;
}

async function loadWorkspaceDir(path, { render = true } = {}) {
  const ws = state.workspace;
  if (ws.loaded.has(path) || ws.loading.has(path)) return;
  ws.loading.add(path);
  if (render) renderWorkspacePage();
  try {
    const entries = await api.listWorkspaceDir(path);
    ws.loaded.set(path, entries);
    for (const entry of entries) ws.entries.set(wsPathKey(entry.path), entry);
  } catch (err) {
    ws.loaded.set(path, []);
    toast(String(err?.message ?? err), "error");
  } finally {
    ws.loading.delete(path);
    if (render) renderWorkspacePage();
  }
}

async function toggleWorkspaceDir(path) {
  const ws = state.workspace;
  ws.selected = ws.entries.get(wsPathKey(path)) ?? { path, name: basename(path), kind: "dir" };
  if (ws.expanded.has(path)) {
    ws.expanded.delete(path);
    renderWorkspacePage();
    return;
  }
  ws.expanded.add(path);
  renderWorkspacePage();
  await loadWorkspaceDir(path);
}

function selectWorkspaceEntry(path, kind, extra = {}) {
  const ws = state.workspace;
  const entry = ws.entries.get(wsPathKey(path));
  ws.selected = entry ?? {
    path,
    name: basename(path),
    kind,
    size: extra.size ?? 0,
    modified: extra.modified ?? 0,
    is_agents: Boolean(extra.is_agents),
  };
  renderWorkspaceTreeAndDetail();
}

function renderWorkspaceTreeAndDetail() {
  // Re-render only the selection highlight and the detail card.
  const host = $("#workspace-tree");
  if (host) {
    $$(".ws-row.is-selected", host).forEach((el) => el.classList.remove("is-selected"));
    const target = [...host.querySelectorAll("[data-ws-dir],[data-ws-file]")]
      .find((el) => wsPathKey(el.dataset.wsDir ?? el.dataset.wsFile) === wsPathKey(state.workspace.selected?.path));
    target?.classList.add("is-selected");
  }
  renderWorkspaceDetail();
}

function onWorkspaceTreeClick(e) {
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

function renderWorkspaceDetail() {
  const host = $("#workspace-detail");
  if (!host) return;
  const sel = state.workspace.selected;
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

  host.innerHTML = `
    <div class="ws-detail-head">
      <span class="ws-detail-icon">${icon(isDir ? "folderOpen" : isAgents ? "fileText" : wsFileIcon(sel), 18)}</span>
      <div class="ws-detail-copy">
        <div class="ws-detail-name">${esc(sel.name)}</div>
        <div class="ws-detail-path" title="${esc(sel.path)}">${esc(truncateMiddle(sel.path, 96))}</div>
        <div class="ws-detail-meta">${isDir ? "folder" : metaBits.join(" · ") || "file"}</div>
      </div>
    </div>
    <div class="ws-detail-actions">
      ${isDir || isAgents
        ? `<button class="btn btn-primary btn-sm" data-ws-agents="${esc(isDir ? sel.path : wsDirname(sel.path))}">${icon("edit", 13)} ${isAgents ? "Edit AGENTS.md" : "Edit AGENTS.md here"}</button>`
        : `<button class="btn btn-primary btn-sm" data-ws-open="${esc(sel.path)}">${icon("external", 13)} Open file</button>`}
      ${isDir ? `<button class="btn btn-ghost btn-sm" data-ws-new="${esc(sel.path)}">${icon("plus", 13)} New folder</button>` : ""}
      <button class="btn btn-ghost btn-sm" data-ws-open="${esc(isDir ? sel.path : wsDirname(sel.path))}">${icon("folder", 13)} Reveal</button>
      <button class="btn btn-ghost btn-sm" data-ws-copy="${esc(sel.path)}">${icon("copy", 12)} Copy path</button>
    </div>
    ${state.versions.length
      ? `<div class="ws-detail-launch"><span class="ws-detail-launch-label">Launch in</span><div class="vchips">${versionChipsHTML(isDir ? sel.path : wsDirname(sel.path))}</div></div>`
      : ""}`;
}

function onWorkspaceDetailClick(e) {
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
  const ws = state.workspace;
  ws.loaded.delete(folder);
  if (ws.expanded.has(folder)) await loadWorkspaceDir(folder);
  ws.selected = ws.entries.get(wsPathKey(folder)) ?? ws.selected;
  renderWorkspacePage();
}

function renderWorkspaceResults() {
  const host = $("#workspace-results");
  if (!host) return;
  const query = ($("#workspace-search")?.value ?? "").trim();
  const ws = state.workspace;

  if (!query) {
    const stats = ws.stats;
    host.innerHTML = `
      <div class="empty-state ws-search-empty">
        <strong>Search across ${ws.roots.length} workspace${ws.roots.length === 1 ? "" : "s"}</strong>
        Indexed names of files and folders${stats?.built_at ? ` · ${(stats.total ?? 0).toLocaleString()} entries` : ""}. Try “agents”, “package.json” or a folder name.
      </div>`;
    return;
  }

  if (!ws.results.length) {
    host.innerHTML = `<div class="empty-state ws-search-empty"><strong>No matches</strong>Nothing indexed matches “${esc(query)}”.</div>`;
    return;
  }

  host.innerHTML = ws.results.map((hit, i) => {
    const rootName = basename(hit.root || "");
    return `
      <button class="ws-result${wsIsSelected(hit.path) ? " is-selected" : ""}" data-ws-hit="${i}">
        <span class="ws-result-icon">${icon(hit.kind === "dir" ? "folder" : hit.is_agents ? "fileText" : wsFileIcon(hit), 15)}</span>
        <span class="ws-result-copy">
          <span class="ws-result-name">${esc(hit.name)}${hit.is_agents ? `<span class="ws-tag ws-tag-agents">AGENTS</span>` : ""}</span>
          <span class="ws-result-path" title="${esc(hit.path)}">${esc(rootName)}${hit.rel ? ` · ${esc(truncateMiddle(hit.rel, 68))}` : ""}</span>
        </span>
        <span class="ws-result-kind">${hit.kind === "dir" ? "folder" : "file"}</span>
      </button>`;
  }).join("");
}

function onWorkspaceResultsClick(e) {
  const btn = e.target.closest("[data-ws-hit]");
  if (!btn) return;
  const hit = state.workspace.results[Number(btn.dataset.wsHit)];
  if (!hit) return;
  state.workspace.selected = {
    path: hit.path,
    name: hit.name,
    kind: hit.kind,
    size: 0,
    modified: 0,
    is_agents: hit.is_agents,
  };
  renderWorkspaceDetail();
  $$(".ws-result.is-selected").forEach((el) => el.classList.remove("is-selected"));
  btn.classList.add("is-selected");
}

let wsSearchSeq = 0;

async function runWorkspaceSearch() {
  const query = ($("#workspace-search")?.value ?? "").trim();
  if (!query) {
    wsSearchSeq++;
    state.workspace.results = [];
    renderWorkspaceResults();
    return;
  }
  const seq = ++wsSearchSeq;
  try {
    const hits = await api.searchWorkspace(query, 80);
    if (seq !== wsSearchSeq) return;
    state.workspace.results = hits;
  } catch (err) {
    if (seq !== wsSearchSeq) return;
    state.workspace.results = [];
    toast(String(err?.message ?? err), "error");
  }
  renderWorkspaceResults();
}

async function rebuildWorkspaceIndex(notify) {
  const ws = state.workspace;
  if (ws.building) return;
  ws.building = true;
  const btn = $("#btn-workspace-rebuild");
  btn?.classList.add("spinning");
  if (notify) toast("Rebuilding index…", "info");
  try {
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
    renderWorkspacePage();
    renderWorkspaceResults();
    renderBadges();
    if (notify) toast(`Index ready: ${(stats.total ?? 0).toLocaleString()}`, "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  } finally {
    ws.building = false;
    btn?.classList.remove("spinning");
  }
}

async function addWorkspaceRoot() {
  const picked = await pickFolder("Add a workspace folder to the tree and index");
  if (!picked) return;
  const current = effectiveRoots();
  if (current.some((p) => p.toLowerCase() === picked.toLowerCase())) {
    toast("Already a workspace", "info");
    return;
  }
  try {
    await api.updateSettings({ scan_roots: [...current, picked] });
    state.settings = await api.getSettings();
    toast("Indexing new workspace…", "info");
    await api.rebuildIndex();
    const stats = await api.rebuildWorkspaceIndex();
    await refreshIndexOnly();
    resetWorkspaceTree();
    state.workspace.stats = stats;
    state.workspace.roots = stats.roots ?? [];
    state.workspace.started = true;
    state.workspace.selected = { path: picked, name: basename(picked), kind: "dir", size: 0, modified: 0, is_agents: false };
    await loadWorkspaceRootLevels();
    renderWorkspacePage();
    renderProjects();
    renderSettings();
    renderBadges();
    toast(`Workspace added: ${basename(picked)}`, "ok");
  } catch (err) {
    toast(String(err?.message ?? err), "error");
  }
}

function newFolderParentPath(override) {
  if (override) return override;
  const sel = state.workspace.selected;
  if (sel) return sel.kind === "dir" ? sel.path : wsDirname(sel.path);
  return (state.workspace.roots ?? []).find((r) => r.exists)?.path ?? null;
}

function openNewFolderModal(overrideParent) {
  const parent = newFolderParentPath(overrideParent);
  if (!parent) {
    toast("Add a workspace first", "info");
    return;
  }
  openModal({
    title: "New folder",
    bodyHTML: `
      <div class="setting-hint" style="font-family:var(--mono)">${esc(parent)}</div>
      <div class="field"><label for="new-folder-name">Folder name</label>
        <input id="new-folder-name" type="text" placeholder="e.g. my-project" autocomplete="off" spellcheck="false" />
      </div>
      <div class="setting-hint">Created inside the selected workspace folder.</div>`,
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
          const ws = state.workspace;
          ws.loaded.delete(parent);
          ws.expanded.add(parent);
          await loadWorkspaceDir(parent, { render: false });
          ws.selected = { path: created, name: basename(created), kind: "dir", size: 0, modified: 0, is_agents: false };
          ws.entries.set(wsPathKey(created), { path: created, name: basename(created), kind: "dir", size: 0, modified: 0, is_agents: false });
          renderWorkspacePage();
          try {
            const stats = await api.rebuildWorkspaceIndex();
            state.workspace.stats = stats;
            state.workspace.roots = stats.roots ?? [];
            renderWorkspacePage();
            renderWorkspaceResults();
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
    const skillPct = Math.min(100, (v.skills_local + v.skills_shared) * 2);
    const ver = /^v/i.test(v.version) ? v.version : `v${v.version}`;
    const status = v.config_error
      ? `<span class="dot dot-err"></span> unreadable`
      : v.has_config
        ? `<span class="dot dot-ok"></span> ${esc(ver)} · healthy`
        : `<span class="dot dot-warn"></span> ${esc(ver)} · no config`;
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
          <div class="vc-status">${status}</div>
        </div>
        <button class="vc-default-btn ${v.is_default ? "is-default" : ""}" data-set-default="${esc(v.id)}" title="${v.is_default ? "Release default" : "Set as default"}" aria-pressed="${v.is_default}">${icon(v.is_default ? "starFilled" : "star", 12)}<span>${v.is_default ? "Default" : "Set default"}</span></button>
      </div>

      <div class="vc-meta">
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("terminal", 12)} Binary</span>
          <span class="vc-meta-value" title="${esc(v.binary)}">${esc(v.binary)}</span>
          <button class="mini-link" data-copy="${esc(v.binary)}" title="Copy path">${icon("copy", 12)}<span>copy</span></button>
        </div>
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("fileCode", 12)} Config</span>
          <span class="vc-meta-value" title="${esc(v.config_file)}">${esc(v.config_file)}</span>
          <button class="mini-link" data-open-config-file="${esc(v.id)}" title="Open config file">${icon("external", 12)}<span>open</span></button>
        </div>
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("home", 12)} Shim</span>
          <span class="vc-meta-value">${v.wrapper ? "isolated" : "system"}</span>
          <span class="vc-meta-spacer" aria-hidden="true"></span>
        </div>
        <div class="vc-meta-row">
          <span class="vc-meta-label">${icon("zap", 12)} Args</span>
          <span class="vc-meta-value" title="${esc(state.launchArgs[v.id] ?? "")}">${state.launchArgs[v.id] ? esc(state.launchArgs[v.id]) : "None"}</span>
          <button class="mini-link" data-edit-args="${esc(v.id)}" title="Default arguments">${icon("edit", 12)}<span>edit</span></button>
        </div>
      </div>

      <div class="vc-bars">
        <div class="vc-bar-row">
          <span class="vc-bar-label">${icon("server", 12)} MCP</span>
          <div class="vc-bar"><div class="vc-bar-fill" style="width:${pct}%"></div></div>
          <span class="vc-bar-value">${v.mcp_enabled}/${v.mcp_total} on</span>
        </div>
        <div class="vc-bar-row">
          <span class="vc-bar-label">${icon("package", 12)} Skills</span>
          <div class="vc-bar"><div class="vc-bar-fill" style="width:${skillPct}%"></div></div>
          <span class="vc-bar-value">${v.skills_local} local · ${v.skills_shared} shared</span>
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
      <div class="setting-hint">Backs up first. Valid JSON only.</div>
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
    state.agents = await api.listAgents();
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
  const global = all.filter((a) => a.scope === "global");
  const projects = all.filter((a) => a.scope === "project");
  const ready = all.filter((a) => a.exists).length;
  const missing = all.length - ready;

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
    <div class="agents-sum-card ${missing > 0 ? "warn" : ""}">
      <span class="agents-sum-value">${missing}</span>
      <span class="agents-sum-label">Missing</span>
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

  host.innerHTML = items.map((a) => `
    <div class="agents-row ${a.exists ? "" : "is-missing"}">
      <div class="agents-icon">${icon(a.scope === "global" ? "shield" : "folder", 17)}</div>
      <div class="agents-copy">
        <div class="agents-title">
          <span class="agents-name">${esc(a.label)}</span>
          <span class="agents-scope ${esc(a.scope)}">${a.scope === "global" ? "Global" : "Project"}</span>
          ${a.managed ? `<span class="agents-scope managed">managed</span>` : ""}
        </div>
        <div class="agents-path" title="${esc(a.path)}">${esc(truncateMiddle(a.path, 110))}</div>
        <div class="agents-meta">${a.exists ? `${agentsSizeLabel(a.size)} · ${timeAgo(a.modified)}` : "Missing"}</div>
      </div>
      <span class="agents-status ${a.exists ? "exists" : "missing"}">${a.exists ? "ready" : "missing"}</span>
      <div class="agents-actions">
        <button class="btn btn-ghost btn-sm" data-agents-edit="${esc(a.path)}" data-agents-scope="${esc(a.scope)}" data-agents-exists="${a.exists}">${a.exists ? "Edit" : "Create"}</button>
        <button class="mini-btn" data-agents-reveal="${esc(a.exists ? a.path : a.owner)}" title="${a.exists ? "Open file" : "Open folder"}">${icon("external", 13)}</button>
        ${a.exists ? `<button class="mini-btn danger" data-agents-delete="${esc(a.path)}" title="Delete">${icon("trash", 13)}</button>` : ""}
        ${a.scope === "project" && a.managed ? `<button class="mini-btn" data-agents-forget="${esc(a.owner)}" title="Unmanage">${icon("x", 13)}</button>` : ""}
      </div>
    </div>`).join("");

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
        <textarea id="agents-editor" class="json-editor agents-editor" spellcheck="false" placeholder="Write instructions for OpenCode...">${esc(text)}</textarea>
        <div class="agents-editor-foot">
          <button class="btn btn-ghost btn-sm" id="agents-insert-template">Insert template</button>
          <span class="setting-hint">Backs up before saving.</span>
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
        messageHTML: `It will be removed from <strong>${esc(installed.join(", "))}</strong>. Config files are backed up automatically first.`,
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
  openModal({
    title: `Edit “${name}”`,
    wide: true,
    bodyHTML: `
      <div class="field"><label for="mcp-edit-version">Installation</label>
        <select id="mcp-edit-version">${installed.map((v) => `<option value="${esc(v.id)}">${esc(v.id)}</option>`).join("")}</select></div>
      <textarea class="json-editor" id="mcp-edit-json" spellcheck="false" style="min-height:220px">Loading…</textarea>`,
    actions: [
      { label: "Cancel", kind: "ghost" },
      {
        label: "Save entry", kind: "primary",
        onClick: async () => {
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
    .then((t) => { $("#mcp-edit-json").value = t; })
    .catch((err) => { $("#mcp-edit-json").value = `// ${String(err)}`; });
  load();
  $("#mcp-edit-version").addEventListener("change", load);
}

/* ═══════════════ skills matrix ═══════════════ */

function wireSkillsPage() {
  $("#skill-filter").addEventListener("input", renderSkillsMatrix);
  $("#btn-create-skill").addEventListener("click", openCreateSkillModal);
  $("#btn-import-skill").addEventListener("click", openImportSkillModal);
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
        messageHTML: `<code>${esc(unlinkShared)}</code><br><br>Every skill coming from this folder will stop loading in <strong>${esc(version)}</strong> only. Other installations keep it. The config file is backed up automatically.`,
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
  $("#settings-add-root").addEventListener("click", addScanRoot);
  $("#settings-rescan").addEventListener("click", async () => {
    toast("Indexing folders…", "info");
    await api.rebuildIndex();
    await refreshIndexOnly();
    toast("Folder index rebuilt", "ok");
  });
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

  renderRootsList("#settings-roots");
  renderIndexMeta();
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
        <span class="setting-hint">Selected backup on the left (removed lines), current config on the right (added lines).</span>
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
  $("#about-version").textContent = `v${state.appInfo.version} · ${state.appInfo.platform} · data: ${state.appInfo.data_dir}`;
  $("#settings-store-path").textContent = state.appInfo.store_path;
}

/* ═══════════════ command palette ═══════════════ */

const palette = { mode: "actions", items: [], sel: 0, token: 0, timer: null, escHandler: null };

function paletteActions() {
  return [
    { kind: "action", title: "Go to Dashboard", desc: "Folder search, pinned projects and recents", icon: "grid", group: "Navigate", run: () => goto("dashboard") },
    { kind: "action", title: "Go to Projects", desc: "Browse the folder index, pins and index roots", icon: "folder", group: "Navigate", run: () => goto("projects") },
    { kind: "action", title: "Go to Workspace", desc: "File tree and indexed file search over your workspaces", icon: "folderOpen", group: "Navigate", run: () => goto("workspace") },
    { kind: "action", title: "Go to Installations", desc: "Detected OpenCode versions, binaries and configs", icon: "layers", group: "Navigate", run: () => goto("versions") },
    { kind: "action", title: "Go to AGENTS.md", desc: "Global rules and project instruction files", icon: "file", group: "Navigate", run: () => goto("agents") },
    { kind: "action", title: "Go to Health", desc: "Audit configs, skill links and the folder index", icon: "activity", group: "Navigate", run: () => goto("health") },
    { kind: "action", title: "Go to MCP Servers", desc: "Toggle and sync servers across installations", icon: "server", group: "Navigate", run: () => goto("mcps") },
    { kind: "action", title: "Go to Skills", desc: "Local and shared skills per installation", icon: "star", group: "Navigate", run: () => goto("skills") },
    { kind: "action", title: "Go to Settings", desc: "Theme, terminal, indexing and backups", icon: "gear", group: "Navigate", run: () => goto("settings") },
    { kind: "action", title: "Rescan", desc: "Re-detect installs", icon: "refresh", group: "Actions", run: () => $("#btn-rescan-top")?.click() },
    { kind: "action", title: "Rebuild workspace file index", desc: "Re-index file and folder names for Workspace search", icon: "refresh", group: "Actions", run: () => rebuildWorkspaceIndex(true) },
    { kind: "action", title: "Add workspace folder", desc: "Add an index root and show it in the file tree", icon: "plus", group: "Actions", run: () => { goto("workspace"); return addWorkspaceRoot(); } },
    { kind: "action", title: "Back up all", desc: "Copy every opencode.json", icon: "shield", group: "Actions", run: () => backupNow() },
    { kind: "action", title: "Run health checks", desc: "Refresh the diagnostics on the Health page", icon: "activity", group: "Actions", run: () => { goto("health"); return refreshHealth(); } },
    { kind: "action", title: "New global AGENTS.md", desc: "Create shared rules for an installation", icon: "file", group: "Actions", run: () => { goto("agents"); return newGlobalAgents(); } },
    { kind: "action", title: "Add project AGENTS.md", desc: "Manage instructions for another folder", icon: "folder", group: "Actions", run: () => { goto("agents"); return addAgentsProject(); } },
    { kind: "action", title: "Add MCP server", desc: "Choose exactly which installations receive it", icon: "plus", group: "Actions", run: () => openAddMcpModal() },
    { kind: "action", title: "Create skill", desc: "Scaffold SKILL.md in the installations you pick", icon: "zap", group: "Actions", run: () => openCreateSkillModal() },
    { kind: "action", title: "Import skill folder", desc: "Copy an existing skill into selected installations", icon: "package", group: "Actions", run: () => openImportSkillModal() },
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
        ${row(["Ctrl", "K"], "Focus the folder search on the Dashboard")}
        ${row(["Ctrl", "Shift", "P"], "Open the command palette")}
        ${row(["Ctrl", "P"], "Open the folder palette")}
        ${row(["Enter"], "Launch the selected folder in the default installation")}
        ${row(["Ctrl", "1…9"], "Launch the selected folder in installation 1…9")}
        ${row(["Alt", "1…9"], "Jump to Dashboard, Projects, Workspace, Installations, AGENTS, Health, MCP, Skills, Settings")}
        ${row(["↑", "↓"], "Move through search results or palette items")}
        ${row(["/"], "Focus the folder search from anywhere")}
        ${row(["?"], "Show this shortcut sheet")}
        ${row(["Esc"], "Close a dialog or the command palette")}
      </div>`,
    actions: [{ label: "Got it", kind: "primary" }],
  });
}

/* ═══════════════ boot ═══════════════ */
wireVersionsActions();
init();
