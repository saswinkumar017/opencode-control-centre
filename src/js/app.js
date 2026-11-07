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
  appInfo: null,
  results: [],
  searchSel: -1,
  loading: false,
};

const DEFAULT_THEME = "dark";

/* ═══════════════ boot ═══════════════ */

async function init() {
  wireNav();
  wireTopbar();
  wireDashboard();
  wireProjectsPage();
  wireMcpsPage();
  wireSkillsPage();
  wireSettingsPage();
  wireGlobalKeys();

  await refreshAll();
  onAppEvent("index-rebuilt", async () => {
    await refreshIndexOnly();
    toast("Folder index rebuilt", "ok");
  });
}

async function refreshAll() {
  state.loading = true;
  try {
    const [versions, settings, pins, recents, stats, mcps, skills] = await Promise.all([
      api.detect(), api.getSettings(), api.listPins(), api.listRecents(),
      api.indexStats(), api.listMcps(), api.listSkills(),
    ]);
    state.versions = versions;
    state.settings = settings;
    state.pins = pins;
    state.recents = recents;
    state.indexStats = stats;
    state.mcps = mcps;
    state.skills = skills;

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
    renderSettings();
    renderProjects();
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
  renderIndexMeta();
  renderProjects();
  renderHeroResults(stateToQuery());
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
}

const stateToQuery = () => $("#hero-search")?.value ?? "";

/* ═══════════════ navigation ═══════════════ */

const PAGE_TITLES = {
  dashboard: "Dashboard",
  projects: "Projects",
  versions: "Installations",
  mcps: "MCP Servers",
  skills: "Skills",
  settings: "Settings",
};

function goto(page) {
  state.page = page;
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  $$(".page").forEach((p) => p.classList.toggle("active", p.id === `page-${page}`));
  $("#topbar-title").textContent = PAGE_TITLES[page] ?? page;
}

function wireNav() {
  $$(".nav-item[data-page]").forEach((btn) =>
    btn.addEventListener("click", () => goto(btn.dataset.page))
  );
}

function wireGlobalKeys() {
  document.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    const inField = tag === "input" || tag === "textarea" || tag === "select" || e.target.isContentEditable;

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
      if (v && sel) {
        e.preventDefault();
        launchFolder(sel.path, v.id);
      }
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
  $("#btn-rescan-top").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.classList.add("spinning");
    try {
      await api.rebuildIndex();
      await refreshVersions();
      toast("Installations and folder index rescanned", "ok");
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
    toast(`Backed up ${n} config file${n === 1 ? "" : "s"} — originals kept in the backups folder`, "ok");
    renderBackups();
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
    pill.innerHTML = `<span class="dot dot-ok"></span>${n} installation${n > 1 ? "s" : ""} ready`;
  }
}

function renderBadges() {
  $("#badge-versions").textContent = state.versions.length;
  $("#badge-mcps").textContent = state.mcps.length;
  $("#badge-skills").textContent = state.skills.length;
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
    statCard({ iconName: "server", value: String(state.mcps.length), label: "MCP servers", sub: `${enabledMcp} enabled across configs` }) +
    statCard({ iconName: "zap", value: String(state.skills.length), label: "Skills", sub: `${localSkills} local · ${sharedSkills} shared` }) +
    statCard({ iconName: "star", value: String(state.pins.length), label: "Pinned projects", sub: "one keystroke launch" });
  $("#hero-installation-count").textContent =
    state.versions.length === 0 ? "no PATH installs found" : `${state.versions.length} PATH installation${state.versions.length > 1 ? "s" : ""} detected`;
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
    await api.rebuildIndex();
    await refreshVersions();
    toast("Folder index rebuilt", "ok");
  });
  $("#qa-shared-skills").addEventListener("click", () =>
    api.openSharedSkillsDir().catch((err) => toast(String(err?.message ?? err), "error"))
  );

  // delegated clicks for results + pinned + recents
  document.addEventListener("click", onDelegatedAction);
}

function onDelegatedAction(e) {
  const t = e.target.closest("[data-launch],[data-unpin],[data-explorer],[data-pin],[data-copy],[data-shortcut],[data-remove-root],[data-restore-backup]");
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
      toast("Pinned — now one click away", "ok");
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

function moveSearchSelection(delta) {
  if (state.results.length === 0) return;
  state.searchSel = (state.searchSel + delta + state.results.length) % state.results.length;
  $$(".result-row", $("#search-results")).forEach((row, i) =>
    row.classList.toggle("active", i === state.searchSel)
  );
  const active = $(".result-row.active", $("#search-results"));
  active?.scrollIntoView({ block: "nearest" });
}

async function renderHeroResults(query) {
  const container = $("#search-results");
  try {
    state.results = await api.searchFolders(query, 30);
  } catch (err) {
    container.innerHTML = `<div class="empty-state">Search failed: ${esc(String(err))}</div>`;
    return;
  }
  state.searchSel = -1;

  if (state.results.length === 0) {
    container.innerHTML = query
      ? `<div class="empty-state"><strong>No matches for “${esc(query)}”</strong>Pin folders exist regardless of the index — or add the right root under Projects › Indexed roots.</div>`
      : `<div class="empty-state"><strong>Folder index is warming up</strong>Add or rescan index roots in Projects to fill this list.</div>`;
    return;
  }

  const pinned = new Set(state.pins.map((p) => p.path.toLowerCase()));
  container.innerHTML = state.results.map((r, i) => `
    <div class="result-row" role="option" data-launch-default="${esc(r.path)}" data-index="${i}">
      <div class="result-icon">${icon(r.kind === "project" ? "project" : "folder", 17)}</div>
      <div style="min-width:0">
        <div class="result-name">${esc(r.name)}${r.kind === "project" ? ' <span class="folder-kind project" style="display:inline">project</span>' : ""}</div>
        <div class="result-path" title="${esc(r.path)}">${esc(truncateMiddle(r.path, 84))}</div>
      </div>
      <div class="result-meta">
        <div class="vchips">${versionChipsHTML(r.path)}</div>
        <button class="chip-star ${r.pinned || pinned.has(r.path.toLowerCase()) ? "pinned" : ""}" data-pin="${esc(r.path)}" title="Pin / unpin">${icon("star", 14)}</button>
      </div>
    </div>`).join("");

  // click row (but not on inner buttons) → launch default
  $$(".result-row", container).forEach((row) =>
    row.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      const def = defaultVersionId();
      if (def) launchFolder(row.dataset.launchDefault, def);
      else toast("No OpenCode installation detected on PATH", "error");
    })
  );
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
    await refreshIndexOnly();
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
    await refreshIndexOnly();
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
        <strong>No OpenCode installations found on PATH</strong>
        Install opencode (or add its shim folder to PATH), then rescan. Anything matching
        <code>opencode*</code> on PATH is picked up automatically.
        <div style="margin-top:14px"><button class="btn btn-primary" id="empty-rescan">${icon("refresh", 15)} Rescan PATH</button></div>
      </div>`;
    $("#empty-rescan")?.addEventListener("click", () => { refreshVersions(); });
    return;
  }

  grid.innerHTML = state.versions.map((v) => {
    const pct = v.mcp_total > 0 ? Math.round((v.mcp_enabled / v.mcp_total) * 100) : 0;
    const skillPct = Math.min(100, (v.skills_local + v.skills_shared) * 2);
    const status = v.config_error
      ? `<span class="dot dot-err"></span> config unreadable`
      : v.has_config
        ? `<span class="dot dot-ok"></span> v${esc(v.version)} · config healthy`
        : `<span class="dot dot-warn"></span> v${esc(v.version)} · no config yet`;
    return `
    <article class="version-card ${v.is_default ? "is-default" : ""}" style="--vc:${vColor(v.id)}">
      <div class="vc-head">
        <div class="vc-avatar">${icon("terminal", 22)}</div>
        <div style="min-width:0">
          <div class="vc-name">
            <span title="${esc(v.id)}">${esc(v.name)}</span>
            <button class="vc-name-edit" data-rename="${esc(v.id)}" title="Rename display name">${icon("edit", 12)}</button>
          </div>
          <div class="vc-status">${status}</div>
        </div>
        <button class="vc-default-btn" data-set-default="${esc(v.id)}" title="${v.is_default ? "Release default" : "Set as default"}">${icon("star", 12)}${v.is_default ? "Default" : "Set default"}</button>
      </div>

      <div class="vc-meta">
        <div class="vc-meta-row"><span class="vc-meta-label">Binary</span><span class="vc-meta-value" title="${esc(v.binary)}">${esc(v.binary)}</span>
          <button class="mini-link" data-copy="${esc(v.binary)}" title="Copy path">copy</button></div>
        <div class="vc-meta-row"><span class="vc-meta-label">Config</span><span class="vc-meta-value" title="${esc(v.config_file)}">${esc(v.config_file)}</span>
          <button class="mini-link" data-open-config-file="${esc(v.id)}" title="Open config file">open</button></div>
        <div class="vc-meta-row"><span class="vc-meta-label">Shim home</span><span class="vc-meta-value">${v.wrapper ? "isolated (shim sets env)" : "system default"}</span><span></span></div>
      </div>

      <div class="vc-bars">
        <div class="vc-bar-row">
          <span class="vc-meta-label">MCP active</span>
          <div class="vc-bar"><div class="vc-bar-fill" style="width:${pct}%"></div></div>
          <span class="vc-bar-value">${v.mcp_enabled}/${v.mcp_total} on</span>
        </div>
        <div class="vc-bar-row">
          <span class="vc-meta-label">Skills</span>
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
        <span class="setting-hint">Leave empty to reset to “${esc(versionId)}”. Local only — never touches any config.</span>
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
      <div class="setting-hint">Saved with an automatic backup of the current file. Invalid JSON is rejected.</div>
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

/* ═══════════════ MCP matrix ═══════════════ */

function wireMcpsPage() {
  $("#mcp-filter").addEventListener("input", renderMcpMatrix);
  $("#btn-add-mcp").addEventListener("click", openAddMcpModal);
}

function mcpCellHTML(row, versionId) {
  const cell = row.per_version?.[versionId] ?? { state: "missing" };
  if (cell.state === "missing") {
    return `<button class="missing-btn" data-mcp-install="${esc(row.name)}" data-version="${esc(versionId)}" title="Install '${esc(row.name)}' into ${esc(versionId)} from another installation">${icon("plus", 11)} add</button>`;
  }
  const checked = cell.state === "enabled";
  return `<button class="switch" role="switch" aria-checked="${checked}" data-mcp-toggle="${esc(row.name)}" data-version="${esc(versionId)}" title="${checked ? "Enabled" : "Disabled"} — click to toggle"><span class="knob"></span></button>`;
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
          <button class="mini-btn" data-mcp-install-all="${esc(row.name)}" title="Install into every installation missing it">${icon("layers", 13)}</button>
          <button class="mini-btn" data-mcp-edit="${esc(row.name)}" title="Edit raw JSON entry">${icon("edit", 13)}</button>
          <button class="mini-btn danger" data-mcp-remove="${esc(row.name)}" title="Remove from all installations">${icon("trash", 13)}</button>
        </div>
      </td>
    </tr>`).join("");

  table.innerHTML = head + `<tbody>${body || `<tr><td colspan="${versions.length + 3}"><div class="empty-state"><strong>${filter ? `No server matches “${esc(filter)}”` : "No MCP servers configured anywhere"}</strong>${filter ? "Try a different filter." : "Click “Add MCP server” to wire one up everywhere (or just where you want it)."}</div></td></tr>`}</tbody>`;

  wireMcpMatrixActions(table);

  const installedSomewhere = state.mcps.filter((r) => Object.values(r.per_version).some((c) => c.state !== "missing")).length;
  const enabledCells = state.mcps.reduce((acc, r) => acc + Object.values(r.per_version).filter((c) => c.state === "enabled").length, 0);
  $("#mcp-summary").textContent = `${state.mcps.length} server${state.mcps.length === 1 ? "" : "s"} · installed in ${installedSomewhere} of the union · ${enabledCells} enabled cell${enabledCells === 1 ? "" : "s"}`;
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
        toast(`${mcpToggle} ${next ? "enabled" : "disabled"} in ${version}`, "ok");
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
      if (missing.length === 0) { toast("Already installed everywhere", "info"); return; }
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

function targetPickerHTML(prefix, opts = {}) {
  const all = opts.allLabel ?? "All installations";
  return `
    <div class="target-picker">
      <div class="target-picker-head">
        <span class="target-picker-title">Add to</span>
        <button class="target-all" data-target-all="${esc(prefix)}">Select ${esc(all.toLowerCase())}</button>
      </div>
      ${state.versions.map((v) => `
        <label class="target-option">
          <input type="checkbox" class="target-cb" data-prefix="${esc(prefix)}" value="${esc(v.id)}" checked />
          <span class="target-name" style="color:${vColor(v.id)}">${esc(v.id)}</span>
          <span class="target-meta">${v.has_config ? "config ok" : "no config yet"}</span>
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

function openAddMcpModal() {
  openModal({
    title: "Add MCP server",
    wide: true,
    bodyHTML: `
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
        <div class="setting-label">Enabled immediately</div>
        <button class="switch" id="mcp-enabled-toggle" role="switch" aria-checked="true"><span class="knob"></span></button>
      </div>
      ${targetPickerHTML("addmcp")}
      <div class="setting-hint">A timestamped backup of every target config is created before writing. Disabled servers remain configured — toggle them per cell in the matrix.</div>`,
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
  setTimeout(() => $("#mcp-name")?.focus(), 30);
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

  table.innerHTML = head + `<tbody>${body || `<tr><td colspan="${versions.length + 2}"><div class="empty-state"><strong>${filter ? `No skill matches “${esc(filter)}”` : "No skills found yet"}</strong>${filter ? "Try a different filter." : "Create one and choose exactly which installation gets it."}</div></td></tr>`}</tbody>`;

  wireSkillsMatrixActions(table);
  renderSharedLinksCard();

  const locals = state.skills.reduce((acc, r) => acc + Object.values(r.per_version).filter((c) => c.state === "local").length, 0);
  const shared = state.skills.reduce((acc, r) => acc + Object.values(r.per_version).filter((c) => c.state === "shared").length, 0);
  $("#skills-summary").textContent = `${state.skills.length} skill${state.skills.length === 1 ? "" : "s"} · ${locals} local copy${locals === 1 ? "" : "ies"} · ${shared} shared link${shared === 1 ? "" : "s"}`;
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
      if (missing.length === 0) { toast("Already installed everywhere", "info"); return; }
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
      if (local.length === 0) { toast("No local copies — shared copies stay in place", "info"); return; }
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
        <button class="mini-link" data-restore-backup="${esc(b.id)}" title="Restore this backup">restore</button>
      </div>`).join("");
  } catch (err) {
    host.innerHTML = `<div class="setting-hint" style="padding:10px 2px">Could not list backups: ${esc(String(err))}</div>`;
  }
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

/* ═══════════════ boot ═══════════════ */
wireVersionsActions();
init();
