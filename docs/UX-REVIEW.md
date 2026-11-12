# UX Review — OpenCode Control Centre

**Scope:** launch speed + general UX quality of the restructured app (Dashboard = launcher, Projects = tree + indexed search, Workspace deleted).
**Reviewed at:** `src/` as of the working tree at 2026-11-11 11:20 (`git status`: `src/index.html`, `src/styles.css`, `src/js/app.js`, `src/js/ui.js` modified, uncommitted).
**Method:** static read of `src/index.html`, `src/styles.css`, `src/js/{app,ui,api}.js`, `src-tauri/src/{workspace,launch,indexf,detect,main}.rs`, plus a pixel-accurate replica of the real pages rendered in headless Chrome 1366×768 / 1280×720 / 1350×673 using the unmodified `src/styles.css` (screenshot + `getBoundingClientRect()` probe). No file under `src/` was modified; no cargo build was run.

> The previous review (`docs/UI-REVIEW.md`) covered the grid/`Workspace`-deletion refactor. This document does **not** repeat it: the findings below are all post-refactor, and the majority are about the **launch path**, which the earlier review explicitly left as "done, but incomplete".

---

## Summary

| Severity | Count |
| --- | --- |
| Blocker | 5 |
| Major | 13 |
| Minor | 11 |
| **Total** | **29** |

### The 5 most important fixes

1. **UX-003 — the "LAUNCH IN" chips are the last row of a card whose height is set by a `46vh` tree scroller, so they are always flush with (or below) the bottom of the window.** Measured: `LAUNCH IN` row bottom = **754 of 768** at 1366×768 (14 px of clearance), **732 of 720** at 1280×720 → **12 px below the fold**, **710 of 673** → **37 px below the fold**. This is the user's complaint, confirmed and quantified.
2. **UX-001 / UX-002 — the brand-new per-row launch button is unstyled and uses a non-existent icon.** `.ws-row-launch` has **no CSS rule at all**, and `icon("play", 12)` has **no `play` entry** in `ui.js` `ICONS`, so every folder row now renders a **default grey/white UA button showing an ⓘ info glyph on its own line**. The tree's content height jumped **439 px → 754 px** for the same 15 rows; only 7 of 14 rows fit on screen.
3. **UX-004 — the Pinned launcher column is dead: nothing in the app can create a pin.** `data-pin` is handled (`app.js:438,452`) but no template ever renders it and `.chip-star` is orphaned CSS. One third of the Dashboard launcher is unreachable, and its empty state tells the user to "Star any folder in the search above" — there is no search above.
4. **UX-006 / UX-007 — "open folder X in installation Y" has no direct affordance.** The new row button only ever launches the *default* installation; the per-installation chips live only in the below-fold detail panel; and the default silently moves (Rust `auto` = **most recently launched**, `main.rs:30-36`) and is not marked on any chip.
5. **UX-005 / UX-014 / UX-015 — the tree is mouse-and-Tab-only in practice.** Every expand replaces `#projects-tree` with `innerHTML` → **focus is destroyed and reset to `<body>`**; there are no tree ARIA roles, no arrow-key navigation (although the shortcut sheet claims ↑/↓ work), and **Enter launches while Space expands** — the opposite of every file tree, with no hint.

---

## Findings

### Blocker

#### UX-001 — The new per-row launch button is unstyled and breaks the tree layout
**Severity:** blocker · **File:** `src/js/app.js:869`, `src/js/app.js:875-882`, `src/js/app.js:910` · **CSS:** no `.ws-row-launch` rule exists in `src/styles.css` (`.ws-node` is a plain block div, `src/styles.css:640`)

**What is wrong.** `wsLaunchButton()` emits `<button class="ws-row-launch">` as a **sibling after** the row `<button>` inside `.ws-node`. With no stylesheet rule, the browser renders it as a default UA button (`display: inline-block`), so it wraps onto **its own line under every folder row**, at depth-0 indentation, as a light box with an icon. It also duplicates the row's full width in the a11y tree.

**Evidence (headless Chrome, unmodified `src/styles.css`):**
```
tree rows: 14 folders + 1 root
before: tree scrollHeight = 439px   → 14 rows visible in the 353px viewport
after : tree scrollHeight = 754px   →  7 rows visible in the 353px viewport
row pitch: 48px instead of 24px
```
Screenshot of the replica: a white rounded square with an ⓘ sits under *every* folder, making the tree look like a broken list.

**Why it hurts.** The folder tree is the primary way to reach a folder. Doubling its height, adding a bright unstyled box per row, and halving the visible rows makes the launcher slower and looks broken in a dark theme.

**Minimal fix** — take the button out of the flow and style it:
```css
/* src/styles.css */
.ws-node { position: relative; }
.ws-row-launch {
  position: absolute; top: 2px; right: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; padding: 0;
  border: 1px solid transparent; border-radius: 6px;
  background: transparent; color: var(--faint); cursor: pointer;
  opacity: 0; transition: opacity .15s, color .15s;
}
.ws-node:hover .ws-row-launch,
.ws-row-launch:focus-visible { opacity: 1; }
.ws-row-launch:hover { color: var(--accent); background: var(--bg-3); }
.ws-root-row .ws-count { margin-right: 30px; }   /* was 26px */
```
(If the button must always be visible, keep `opacity: 1` — but it must stay `position:absolute` so the row height does not change.)

---

#### UX-002 — The launch glyph is the ⓘ "info" fallback, not a launch glyph
**Severity:** blocker · **File:** `src/js/app.js:881` (`icon("play", 12)`) · **File:** `src/js/ui.js:10-53` (`ICONS` map)

**What is wrong.** `ICONS` contains `folder, folderOpen, chevron, fileCode, fileText, fileImage, project, star, starFilled, home, copy, check, checkCircle, x, xCircle, info, alert, refresh, trash, external, file, eye, link, plus, terminal, clock, layers, shield, zap, server, edit, power, desktop, package, grid, gear, activity, search, keyboard, download, format, wrap` — **there is no `play`**. `icon()` silently falls back to `ICONS.info` (`src/js/ui.js:56`).

**Why it hurts.** ⓘ means "what is this?", not "open it". The single control that turns the tree into a launcher is labelled with a help glyph, so the affordance reads as informational and users will not click it.

**Minimal fix** — add the icon (keep the call site unchanged):
```js
/* src/js/ui.js — inside ICONS */
play: '<path d="M8 5.2v13.6L19 12Z"/>',
terminalPlay: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/><path d="M9 12h5"/>',
```

---

#### UX-003 — "LAUNCH IN" is always the last row of the card and sits on the bottom edge of the window
**Severity:** blocker · **File:** `src/js/app.js:1013-1032` (`renderProjectDetail`) · **File:** `src/styles.css:684-695` (`.ws-detail`, `.ws-detail-launch`) · **File:** `src/styles.css:636` (`.workspace-tree { flex: 1; max-height: min(46vh, 520px) }`)

**What is wrong.** The detail panel renders `head → actions → LAUNCH IN`, and it lives **below** the tree inside the tree card. The tree is a `flex:1` scroller capped at `min(46vh, 520px)`, so the vertical position of the launch row is dictated by the tree's height, not by its own content. It is, by construction, the last thing in the card — and the card is the full height of the viewport.

**Measured** (real `styles.css`, mocked tree of 15 rows):

| Viewport | Tree viewport | `LAUNCH IN` row | Scroll needed |
| --- | --- | --- | --- |
| 1366 × 768 | 353 px (y 245→598) | y **716 → 754** | visible with **14 px** to spare — flush against the window bottom |
| 1280 × 720 | 331 px | y 694 → **732** | **12 px below the fold**, 36 px of scroll |
| 1350 × 673 | 310 px | y 672 → **710** | **37 px below the fold**, 61 px of scroll |

The whole `.main` also scrolls (`scrollHeight 803` vs `clientHeight 768`), so the launch row is permanently pinned to the last visible pixels of the window.

**Why it hurts.** This is the complaint, quantified: on a 1280×720 laptop the one control the app exists for is **off-screen**, and on a 1366×768 one it is a 14-px sliver at the very bottom. Any user who has scrolled down has to scroll back up; any user with a slightly shorter window cannot launch at all without scrolling.

**Minimal fix** — move the launch row to the **top of the detail panel** and lift the detail panel above the tree inside the card, so it is always near the card header instead of at the bottom of the viewport:
```js
/* src/js/app.js — renderProjectDetail() */
const launchPath = isDir ? sel.path : wsDirname(sel.path);
const launch = state.versions.length
  ? `<div class="ws-detail-launch"><span class="ws-detail-launch-label">Launch in</span>
       <div class="vchips">${versionChipsHTML(launchPath)}</div></div>` : "";
host.innerHTML = `
  ${launch}
  <div class="ws-detail-head">…</div>
  <div class="ws-detail-actions">…</div>`;
```
```css
/* src/styles.css */
.workspace-tree-card { display: flex; flex-direction: column; }
.workspace-detail { order: -1; border-top: 0; border-bottom: 1px solid var(--border);
                    margin: 0 0 8px; padding: 0 6px 11px; }
.workspace-tree { flex: 1 1 auto; min-height: 0; }
```
(Alternative if the detail must stay at the bottom: `.workspace-detail { position: sticky; bottom: 0; background: var(--bg-2); z-index: 2; }`.)

---

#### UX-004 — Nothing in the app can create a pin: the Pinned launcher column is dead
**Severity:** blocker · **File:** `src/js/app.js:375` (empty state) · `src/js/app.js:438`, `src/js/app.js:450-452` (`data-pin` handler) · `src/js/app.js:468-484` (`togglePin`) · **CSS:** `src/styles.css:228-232` (`.chip-star` orphaned)

**What is wrong.** The delegated handler still reacts to `[data-pin]` and `togglePin()` still calls `api.addPin`, but **no template renders `data-pin` or `.chip-star` any more**:
```
grep -n "data-pin" src/js/app.js      → 438 (selector), 452 (handler)   — no producer
grep -rn "chip-star" src/              → styles.css only                — no producer
```
The star button was deleted together with the Dashboard search box, but the Pinned column, the `#pinned-grid`, `state.pins`, the `api.addPin/removePin` commands and the stat card "Pinned projects — quick launch" all survived.

**Why it hurts.** One third of the Dashboard launcher can only ever show its empty state (or a stale list left in `store.json`). The user is told "Star any folder in the search above" — there is no search above, and there is no star anywhere. The fastest launch path the app promises cannot be built by the user.

**Minimal fix** — put the star back on folder rows and on search hits:
```js
/* src/js/app.js — helper next to versionChipsHTML() */
function pinButton(path) {
  const on = state.pins.some((p) => p.path.toLowerCase() === path.toLowerCase());
  return `<button class="chip-star${on ? " pinned" : ""}" data-pin="${esc(path)}"
            aria-pressed="${on}" aria-label="${on ? "Unpin" : "Pin"} folder"
            title="${on ? "Unpin" : "Pin to Dashboard"}">${icon(on ? "starFilled" : "star", 13)}</button>`;
}
```
```js
/* src/js/app.js — wsEntryHTML(): add ${pinButton(entry.path)} next to ${wsLaunchButton(entry.path)} */
```
```css
/* src/styles.css */
.chip-star { position: absolute; top: 2px; right: 30px; }
```
and update the empty state (UX-020).

---

#### UX-005 — Re-rendering the tree with `innerHTML` destroys keyboard focus
**Severity:** blocker · **File:** `src/js/app.js:850-853` (`renderProjectTreeHost`) · `src/js/app.js:942-953` (`toggleWorkspaceDir`) · `src/js/app.js:924-940` (`loadWorkspaceDir`)

**What is wrong.** Every expand/collapse calls `renderProjectTree()` → `renderProjectTreeHost()` → `host.innerHTML = projectTreeHTML()`. The focused `<button class="ws-row">` is destroyed and focus falls back to `<body>`.

**Why it hurts.** A keyboard user presses **Space** to expand a folder and is thrown back to the top of the document; they must Tab through 9 sidebar buttons and 4 topbar buttons to get back. Combined with UX-006 (no keyboard route to a per-installation launch) and UX-014 (no arrow-key navigation), the tree — and therefore the launch path — is effectively mouse-only.

**Minimal fix** — remember and restore the focused row:
```js
/* src/js/app.js — renderProjectTree() */
function renderProjectTree() {
  const key = document.activeElement?.closest?.("[data-ws-dir],[data-ws-file]")
    ?.dataset.wsDir ?? document.activeElement?.closest?.("[data-ws-file]")?.dataset.wsFile;
  …
  renderProjectTreeHost();
  if (key) {
    const again = [...document.querySelectorAll("#projects-tree [data-ws-dir],[data-ws-file]")]
      .find((el) => (el.dataset.wsDir ?? el.dataset.wsFile) === key);
    again?.focus();
  }
  …
}
```

---

### Major

#### UX-006 — "Open folder X in installation Y" has no direct affordance anywhere
**Severity:** major · **File:** `src/js/app.js:875-882` (`wsLaunchButton` → default only) · `src/js/app.js:1030-1032` (the chips are the only per-installation control)

**What is wrong.** The only *visible* launch control on a tree row launches the **default** installation. Choosing a specific installation requires: click the row → the detail panel appears **at the bottom of the card** → scroll → click a chip. The search results have **no launch control at all** — clicking a result only updates the detail panel.

**Why it hurts.** "I want to open folder X in installation Y" is the app's core job, and it costs 3 actions + a scroll that may not be on screen (UX-003). The new row button appears to solve this but silently picks the default for you.

**Minimal fix** — turn the row button into a split control and give search hits their own chips:
```js
/* src/js/app.js — wsLaunchButton() */
function wsLaunchButton(path) {
  const def = defaultVersionId();
  if (!def) return "";
  return `<span class="ws-row-launch">
    <button class="ws-row-launch-main" data-ws-launch="${esc(def)}" data-ws-path="${esc(path)}"
            title="Open in ${esc(def)} (default)">${icon("play", 12)}</button>
    <button class="ws-row-launch-more" data-ws-launch-menu="${esc(path)}"
            title="Open in another installation">▾</button>
  </span>`;
}
```
```js
/* src/js/app.js — on the ▾ click, open a chooser */
openModal({ title: "Open in…", bodyHTML: `<div class="vchips">${versionChipsHTML(path)}</div>` });
```
```css
.ws-row-launch { display: inline-flex; gap: 0; }
.ws-row-launch-main, .ws-row-launch-more { /* shared 24px square styling */ }
```

---

#### UX-007 — The default installation is invisible on the chips and silently changes
**Severity:** major · **File:** `src/js/app.js:364-370` (`versionChipsHTML`) · `src/js/app.js:486-488` (`defaultVersionId`) · **Rust:** `src-tauri/src/main.rs:30-40`, `src-tauri/src/detect.rs:384-390`

**What is wrong.** Chips show `v.id` with a colour dot; nothing marks which one is the default. In Rust, `default_version == "auto"` resolves to **the most recently launched installation** (`main.rs:30-36`: `s.recents.iter().max_by_key(|r| r.at)`), so the "default" moves after every launch and is not the same thing as "first detected".

**Why it hurts.** Users cannot build a reliable mental model of "which chip opens what": they hover every chip, or memorise chip positions that change meaning. The row launch button (UX-006) inherits the same instability.

**Minimal fix** — mark and order the default:
```js
/* src/js/app.js — versionChipsHTML() */
const def = defaultVersionId();
return state.versions.map((v, i) => `
  <button class="vchip${v.id === def ? " is-default" : ""}" data-launch="${esc(v.id)}" data-path="${esc(path)}"
          style="--vc:${vColor(v.id)}" title="Open in ${esc(v.id)}${v.id === def ? " — default" : ""}">
    <i></i>${esc(v.id)}${v.id === def ? " ★" : ""}
  </button>`).join("");
```
```css
.vchip.is-default { border-color: var(--accent); color: var(--text); background: var(--accent-soft); }
```

---

#### UX-008 — The `Ctrl+N` hint on every launch chip is false
**Severity:** major · **File:** `src/js/app.js:366-367` (`title="Open in opencode  (Ctrl+1)"`) vs `src/js/app.js:218-226` (the handler)

**What is wrong.** The handler launches **`state.recents[0]`** — the last-used folder — into installation N, and only while `state.page === "dashboard"`. The chip tooltip implies "Ctrl+1 opens *this* folder in opencode". On the Projects page `Ctrl+1` does nothing at all, yet the same tooltip is shown on the chips there.

**Why it hurts.** A tooltip is a promise. Users who trust it press Ctrl+1 and open the wrong folder — or nothing.

**Minimal fix** — either make it true or drop it:
```js
/* option A: honest tooltip */
title="Open in ${esc(v.id)}"
/* option B: real per-chip shortcut */
title="Open in ${esc(v.id)}  (Alt+${i + 1})"
```
and bind `Alt+1…9` to "launch the *selected/hovered* folder in installation N" instead of the current blanket handler (note `Alt+1…9` is already taken for page navigation, `app.js:227-232` — use `Ctrl+Alt+1…9`).

---

#### UX-009 — Clicking a search result does not open the match in the tree, although the empty state says it does
**Severity:** major · **File:** `src/js/app.js:561` ("Matches open in the tree.") vs `src/js/app.js:1077-1093` (`onProjectResultsClick`)

**What is wrong.** Clicking a hit sets `state.tree.selected` and calls `renderProjectDetail()` only. The tree is **not** expanded to the match, **not** scrolled to it, and the matching tree row is not even highlighted (that needs `renderProjectTreeAndDetail()`, which is not called).

**Why it hurts.** The user searches for "opencode-omo", clicks the hit, and the tree does not move — the connection between the result and the folder is lost. The copy makes it look broken rather than unfinished.

**Minimal fix** — reveal the match:
```js
/* src/js/app.js */
async function revealInTree(path) {
  const ws = state.tree;
  const parts = path.split(/[\\/]/);
  let cur = parts[0];                       // "C:" / drive
  for (const seg of parts.slice(1)) {
    cur = `${cur}\\${seg}`;
    if (!ws.loaded.has(cur)) await loadWorkspaceDir(cur, { render: false });
    ws.expanded.add(cur);
  }
}
async function onProjectResultsClick(e) {
  …
  await revealInTree(hit.path);
  renderProjectTreeAndDetail();
  const row = [...document.querySelectorAll("#projects-tree [data-ws-dir],[data-ws-file]")]
    .find((el) => (el.dataset.wsDir ?? el.dataset.wsFile) === hit.path);
  row?.scrollIntoView({ block: "center" });
}
```

---

#### UX-010 — Launching from a file selection launches the parent folder, silently
**Severity:** major · **File:** `src/js/app.js:1030-1031`

**What is wrong.** `versionChipsHTML(isDir ? sel.path : wsDirname(sel.path))` — for a *file* selection the chips launch the **containing folder**. The row is still labelled "Launch in", and the detail head says "file".

**Why it hurts.** "Open file → Launch in" reads as "start opencode on this file". It starts a session in the parent instead, with no indication. Search hits are frequently files (`kind: "file"`), so this path is easy to hit.

**Minimal fix** — say what will be launched:
```js
const launchPath = isDir ? sel.path : wsDirname(sel.path);
`<div class="ws-detail-launch">
   <span class="ws-detail-launch-label">${isDir ? "Launch in" : "Launch parent folder in"}</span>
   <div class="vchips">${versionChipsHTML(launchPath)}</div>
 </div>`
```

---

#### UX-011 — The most prominent control in the detail panel is "Edit AGENTS.md here", not LAUNCH
**Severity:** major · **File:** `src/js/app.js:1022-1032`

**What is wrong.** The AGENTS.md button gets `btn-primary` (accent gradient + glow). The launch chips are ghost-styled and last. The detail panel therefore *reads* as "an AGENTS.md editor" with a launch afterthought.

**Why it hurts.** The visual hierarchy contradicts the product. It is also the reason the launch row feels like an appendix, and it pushes the primary action to the bottom of the panel.

**Minimal fix** — invert the hierarchy:
```js
`<button class="btn btn-ghost btn-sm" data-ws-agents="…">${icon("edit", 13)} Edit AGENTS.md here</button>`
```
```css
.ws-detail-launch .vchip { height: 32px; font-size: 11.5px; }
.ws-detail-launch .vchip.is-default { background: var(--accent-grad); color: var(--accent-ink); border-color: transparent; }
```

---

#### UX-012 — Two independent search indexes; "Rebuild index" refreshes only one of them
**Severity:** major · **File:** `src/js/app.js:1095-1107` (`rebuildWorkspaceIndex`) · `src/js/app.js:2839` (palette "Rebuild folder index") · `src/js/app.js:2936` (`api.searchFolders`) · `src/js/api.js:34-41` · **Rust:** `src-tauri/src/indexf.rs:305` vs `src-tauri/src/workspace.rs:364`

**What is wrong.** Two different indexes exist:
* `indexf.rs` — "folder index", kinds `project|folder`, used by the **Ctrl+P palette**;
* `workspace.rs` — "workspace index", kinds `dir|file`, used by the **Projects tree and the Projects Search card**.

`rebuildWorkspaceIndex()` (the button labelled **"Rebuild index"** on the Projects page, `index.html:180-182`) rebuilds **only** the workspace index. Only the topbar "Rescan" rebuilds both (`app.js:256-274`).

**Why it hurts.** The same query returns different results in the two search UIs, and a folder created since the last topbar rescan is invisible to Ctrl+P. The user cannot tell which search is authoritative — and the label "Rebuild index" promises both.

**Minimal fix** — one button, both indexes:
```js
/* src/js/app.js — rebuildWorkspaceIndex() */
await api.rebuildIndex();          // folder index (palette)
await api.rebuildWorkspaceIndex();  // workspace index (tree + search card)
```
and rename the UI so the two searches are distinguishable: card title "Search folders & files", palette hint "Search indexed folders".

---

#### UX-013 — "Frequent" and "Recent" show the same data, and "Clear" on one silently empties the other
**Severity:** major · **File:** `src/js/app.js:505-543` (`frequentFolders()` derives from `state.recents`) · `src/js/app.js:392-409` · `src/js/app.js:425-431`

**What is wrong.** `frequentFolders()` re-sorts the *same* recents array by launch count and takes 6; `renderRecents()` shows the first 7 recents. Two of the three Dashboard launcher columns are the same list, one sorted by time and one by count. The Recent card's **"Clear"** button calls `api.clearRecents()` and re-renders *both* columns.

**Why it hurts.** Duplicated content makes the Dashboard look richer than it is, and one unguarded click removes the history that drives both columns *and* the "Ctrl+1 opens the last used folder" shortcut.

**Minimal fix** — keep one source of truth and confirm the destructive action:
```js
$("#clear-recents-btn")?.addEventListener("click", async () => {
  const ok = await confirmDialog({
    title: "Clear launch history?",
    messageHTML: "Frequent and Recent will be emptied.",
    confirmLabel: "Clear history", danger: true,
  });
  if (!ok) return;
  await api.clearRecents(); state.recents = [];
  renderRecents(); renderFrequent();
});
```
(If both cards are kept, make Frequent a genuine "top 3 by count" strip rather than a second list.)

---

#### UX-014 — No tree semantics, no arrow-key navigation, and the shortcut sheet advertises arrows that do nothing
**Severity:** major · **File:** `src/js/app.js:35`, `src/js/app.js:556`, `src/js/app.js:575` (`state.searchSel` is written and **never read**) · `src/js/app.js:3037` ("↑ ↓ Move through search results or palette items") · `src/index.html:200`

**What is wrong.** The tree is a flat list of `<button>`s with **no** `role="tree"` / `role="treeitem"`, no `aria-expanded` on the chevron, no `aria-selected`, no `aria-level`. ↑/↓ do nothing in the tree **or** in the Projects search results — only the palette handles arrows (`app.js:2986-3003`). `state.searchSel` is assigned `-1` twice and never consulted.

**Why it hurts.** Screen-reader users hear "button Work, button opencode-omo…" with no hierarchy or expansion state. Keyboard users are told arrows work and they do not — the shortcut sheet (`app.js:3037`) is wrong.

**Minimal fix** — implement the advertised behaviour and the semantics:
```js
/* src/js/app.js — wireProjectTree() */
$("#projects-results")?.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = $$(".ws-result");
  if (!items.length) return;
  e.preventDefault();
  state.searchSel = (state.searchSel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[state.searchSel].focus();
});
```
```js
/* src/js/app.js — wsEntryHTML()/wsRootHTML() */
<button class="ws-row" role="treeitem" aria-level="${depth + 1}"
        aria-expanded="${entry.kind === "dir" ? String(open) : undefined}"
        aria-selected="${selected ? "true" : "false"}" …>
```
```html
<div class="workspace-tree" id="projects-tree" role="tree" aria-label="Folder tree">
```

---

#### UX-015 — Enter launches, Space expands: the two primary tree verbs are on different keys, undocumented
**Severity:** major · **File:** `src/js/app.js:754-761`

**What is wrong.** The new keydown handler intercepts **Enter** on a `[data-ws-dir]` row, calls `preventDefault()` (which suppresses the button's own activation) and **launches** the folder in the default installation. Expansion is therefore only reachable with **Space** or the mouse, and Enter on an already-expanded folder launches a terminal instead of collapsing it.

**Why it hurts.** Opposite of every file tree (Enter = open/toggle), no hint anywhere, and the side effect is a terminal window spawning on a key users press to "open a folder".

**Minimal fix** — keep Enter = toggle, move launch to a modifier:
```js
/* src/js/app.js — tree keydown */
if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
  e.preventDefault();
  const version = defaultVersionId();
  if (version) launchFolder(row.dataset.wsDir, version);
  return;                       // plain Enter falls through → toggles the row
}
```
and label it in the card head: `<span class="ws-hint">Enter opens · Ctrl+Enter launches</span>`.

---

#### UX-016 — Tab is captured inside the editor, so a keyboard user cannot leave it
**Severity:** major · **File:** `src/js/app.js:2552-2561` (`wireEditorBar` keydown)

**What is wrong.** In every editor (JSON config, MCP JSON, AGENTS.md, skill body) **Tab always inserts two spaces**. There is no `Shift+Tab` escape and no `Escape` release, so focus can never leave the textarea with the keyboard.

**Why it hurts.** The editor becomes a keyboard trap: the Save button, Cancel and the modal close are unreachable without the mouse. (The shortcut sheet says "Esc — Close a dialog", which is false while the cursor is in the editor.)

**Minimal fix** — indent only when something is selected, otherwise let Tab move focus:
```js
/* src/js/app.js — wireEditorBar() */
if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
  const { selectionStart: s, selectionEnd: e2 } = area;
  if (s === e2) return;                 // no selection → let Tab move focus
  e.preventDefault();
  area.setRangeText("  ", s, e2, "end");
  area.dispatchEvent(new Event("input"));
  return;
}
```

---

#### UX-017 — The search and filter fields have no accessible name
**Severity:** major · **File:** `src/index.html:178`, `src/index.html:260`, `src/index.html:305`, `src/index.html:331`

**What is wrong.** All four inputs (`#projects-search`, `#agents-filter`, `#mcp-filter`, `#skill-filter`) use a `placeholder` as their only label. There is no `<label>`, no `aria-label`, and no `type="search"`.

**Why it hurts.** A screen reader announces "edit, blank"; placeholders disappear as soon as the user types and are not exposed as names. "Search folders and files…" and "Filter files…" are indistinguishable.

**Minimal fix:**
```html
<input id="projects-search" type="search" aria-label="Search folders and files"
       placeholder="Search folders and files…" autocomplete="off" spellcheck="false" />
<input id="agents-filter"  type="search" aria-label="Filter AGENTS.md files" … />
<input id="mcp-filter"     type="search" aria-label="Filter MCP servers" … />
<input id="skill-filter"   type="search" aria-label="Filter skills" … />
```

---

#### UX-018 — The Settings switches have no accessible name
**Severity:** major · **File:** `src/index.html:390`, `src/index.html:394`, `src/index.html:398`, `src/index.html:402`

**What is wrong.** `<button class="switch" id="tgl-close-tray" role="switch" aria-checked="true">` — the visible label ("Close to tray", "Global shortcut", "Recent launches", "Auto-reindex") is a **sibling** `<div class="setting-label">`, not associated with the control.

**Why it hurts.** A screen reader announces "switch, checked" with no name — four identical switches, in a row.

**Minimal fix:**
```html
<button class="switch" id="tgl-close-tray" role="switch" aria-checked="true"
        aria-label="Close to tray"><span class="knob"></span></button>
```
(the same for `#tgl-shortcut`, `#tgl-recents`, `#tgl-rebuild`).

---

### Minor

#### UX-019 — "Clear" on the Dashboard destroys the launch history with no confirmation
**Severity:** minor · **File:** `src/js/app.js:425-431` · `src/js/app.js:2615-2620`

**What is wrong.** One click wipes 40 entries of launch history, and with them the Frequent column, the Recent column and the Ctrl+1 shortcut. Every other destructive action in the app (`removeRoot`, reset settings, delete AGENTS.md) goes through `confirmDialog`.

**Fix.** See UX-013 — wrap it in `confirmDialog({ danger: true })`.

---

#### UX-020 — The Pinned empty state points at a search that no longer exists
**Severity:** minor · **File:** `src/js/app.js:375`

**What is wrong.** "Star any folder in the search above — it will live here, one click from a session." The Dashboard has no search box, and (UX-004) no star control exists anywhere.

**Fix.**
```js
`<div class="empty-state" style="grid-column:1/-1"><strong>No pinned folders yet</strong>
 Pin any folder from the Projects tree (☆ on the row) to keep it here, one click from a session.</div>`
```

---

#### UX-021 — The tree empty state says "Add a folder on the left"
**Severity:** minor · **File:** `src/js/app.js:844`

**What is wrong.** The tree *is* the left panel now (the Workspace layout was deleted); the copy still describes the old two-column arrangement.

**Fix.** `No folders yet — use “Add root” to choose a folder to browse and launch.`

---

#### UX-022 — Two index-metadata writers fight over the same line
**Severity:** minor · **File:** `src/js/app.js:636-643` (`renderIndexMeta`) vs `src/js/app.js:813-834` (`renderProjectTree`)

**What is wrong.** Both write to `#projects-index-meta`, with different vocabularies: `"N folders · M projects · indexed …"` versus `"N files · M folders · indexed …"`. Whichever runs last wins, so the wording depends on the call path. The "projects" count from `indexStats` is never displayed anywhere, and the `#projects-index-chip` ("indexed"/"not indexed") duplicates the same state in words *and* colour.

**Fix.** Let `renderProjectTree()` own the line, delete the DOM write in `renderIndexMeta()`, and drop the chip (or keep the chip and shorten the meta line to the counts only).

---

#### UX-023 — Rebuild vs Rescan: three names for overlapping operations
**Severity:** minor · **File:** `src/index.html:180-182` ("Rebuild index"), `src/index.html:98-100` ("Rescan" icon), `src/index.html:225` ("Rescan PATH") · `src/js/app.js:256-274`

**What is wrong.** The topbar "Rescan" rebuilds **both** indexes *and* re-detects installations *and* re-runs health checks — with a single word for an 8-second operation and no progress beyond a spinning icon. The Projects "Rebuild index" rebuilds only one index (UX-012). "Rescan PATH" re-detects installations only.

**Fix.** Name them for what they do:
```html
<button class="icon-btn" id="btn-rescan-top" title="Re-index folders and re-detect installations">…</button>
<button class="btn btn-ghost" id="btn-projects-rebuild">… Rebuild folder index</button>
```

---

#### UX-024 — The launch chips show the raw installation id, not the name the user set
**Severity:** minor · **File:** `src/js/app.js:364-370` vs `src/js/app.js:1236-1239` (the Installation card shows `v.name`)

**What is wrong.** Rename "opencode-omo" to "Work CLI" on the Installations page (`api.setAlias`) and the launch chips still read `opencode-omo`.

**Fix.**
```js
`<button class="vchip" … title="Open in ${esc(v.name)} (${esc(v.id)})"><i></i>${esc(v.name)}</button>`
```

---

#### UX-025 — Bare, unlabelled count chips
**Severity:** minor · **File:** `src/index.html:193` (`#projects-root-count`), `src/index.html:210` (`#projects-index-chip`), `src/index.html:139` (`#frequent-count`) · `src/js/app.js:802-803`

**What is wrong.** The "Folder tree" card head shows a chip containing just a number ("0" / "3") with no label — roots? folders? The "Frequent" chip counts the ≤6 items shown, not a total.

**Fix.**
```html
<span class="chip" id="projects-root-count" title="Index roots">3 roots</span>
```
```js
chip.textContent = `${ws.roots.length} root${ws.roots.length === 1 ? "" : "s"}`;
```

---

#### UX-026 — The same action is labelled "Open" in one card and "Again" in the next
**Severity:** minor · **File:** `src/js/app.js:407` ("Again") vs `src/js/app.js:541` ("Open")

**What is wrong.** The Frequent and Recent cards are the same list with the same trailing button; only the verb changes between them.

**Fix.** Use one verb in both (`Open`), and give the *meaningful* difference as a title: `title="Open again in ${version}"`.

---

#### UX-027 — "Reveal" on a file row opens the parent folder without saying so
**Severity:** minor · **File:** `src/js/app.js:1027`

**What is wrong.** For a file selection the "Reveal" button opens `wsDirname(sel.path)` — the containing folder — but the label still says "Reveal".

**Fix.** `${isDir ? "Reveal" : "Reveal folder"}` — or use the file's own icon: "Show in folder".

---

#### UX-028 — Dead code and orphaned styles left behind by the refactor
**Severity:** minor · **File:** `src/js/app.js:645-660` (`renderRootsList` — never called), `src/js/app.js:614-623` + `src/js/app.js:438` (`createShortcut` / `data-shortcut` — nothing renders `data-shortcut`), `src/styles.css:228-232` (`.chip-star`), `src/styles.css:287-292` (`.folder-list`, `.folder-row`, `.folder-kind`)

**What is wrong.** The Rust command `create_shortcut` exists (`api.js:75`, `main.rs:757`) and the JS wrapper + delegated handler exist, but **no UI renders `data-shortcut`** → the desktop-shortcut feature is unreachable. `renderRootsList()` is dead. `.folder-row`/`.folder-kind`/`.folder-list` style the old flat folder list that no longer exists.

**Fix.** Either surface the shortcut in the detail panel (`<button class="btn btn-ghost btn-sm" data-shortcut="${path}">Create shortcut</button>`) or delete the handler, the wrapper and the orphaned CSS.

---

#### UX-029 — The Dashboard's 3-column split squeezes the Pinned column into a narrow stack that runs past the fold
**Severity:** minor · **File:** `src/styles.css:254` (`.dash-columns-3 { grid-template-columns: repeat(3, 1fr) }`) · `src/styles.css:255` (`.pinned-grid`)

**What is wrong.** At 1366 px each of the three launcher columns is **313 px** wide. The Pinned column stacks pin cards vertically (`repeat(auto-fill, minmax(230px, 1fr)` → one card per row at 313 px), so with 4 pins the 3rd card's third launch chip sits at y = 777 (below the fold) and the 4th card starts at y = 828 — the page scrolls 254 px. Meanwhile the three chips of a pin card (84 + 109 + 103 px + gaps = 304 px) do not fit in 292 px of usable width, so the third chip **always wraps onto a second line** (measured: chips at y 443 and y 475).

**Why it hurts.** The launch chips — the thing you click — are fragmented across two lines per card, and half of the pinned folders need scrolling to reach.

**Fix.** Let the Pinned card breathe and keep the chips on one line:
```css
.dash-columns-3 { grid-template-columns: repeat(2, minmax(0, 1fr)) minmax(0, 1.4fr); }
.pinned-grid { grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.pin-vchips { flex-wrap: nowrap; }
.vchip { padding: 0 8px; gap: 5px; font-size: 10px; }
```
(or drop the third chip on the card and keep one "Open in ▾" control plus the default chip).

---

## Resolution log

| ID | Status | Resolution |
| --- | --- | --- |
| UX-001 | fixed | `.ws-row-launch` is now `position:absolute` (24×22, transparent, hover-revealed) so it never changes the row height; `.ws-node` is `position:relative`. |
| UX-002 | fixed | `play` added to `ICONS` (`ui.js`), so the launch button shows a real play glyph. |
| UX-003 | fixed | The detail panel (name + **Launch in** chips + actions) now sits **above** the tree inside the card (`order:-1`), and the launch chips are the first row of that panel. The tree scroller was shortened so the panel is always on screen. |
| UX-004 | fixed | Every folder row has a ☆ pin button (`data-pin`), the Pinned empty state points at the tree, and pinning re-renders the tree. |
| UX-005 | fixed | `renderProjectTree()` remembers the focused row path and restores focus after the re-render. |
| UX-006 | fixed | Each row has a split control: ▶ launches in the default, ▾ opens an "Open in…" chooser with a chip per installation. |
| UX-007 | fixed | The default chip is marked (accent gradient + `is-default`) and the tooltip says "— default". |
| UX-008 | fixed | The false "Ctrl+N" promise is gone from the chip tooltips; the shortcut sheet now documents Ctrl+1…9 as "open the last used folder". |
| UX-009 | fixed | Clicking a search hit calls `revealInTree()` (expands the tree down to the match) and scrolls the row into view. |
| UX-010 | fixed | For a file the label reads "Launch parent folder in". |
| UX-011 | fixed | "Edit AGENTS.md here" is a ghost button; the launch chips are the primary, accent-filled controls. |
| UX-012 | fixed | "Rebuild index" now rebuilds **both** indexes (folder index for the palette + file/folder index for the tree). |
| UX-013 | fixed | Frequent is now the top 4 by launch count with the count shown; Recent is the last 7 with timestamps; clearing the history asks first. |
| UX-014 | fixed | The tree has `role="tree"`, rows have `role="treeitem"` + `aria-level`/`aria-expanded`/`aria-selected`; ↑/↓ move through the tree and the search results. |
| UX-015 | fixed | Enter toggles the folder, Ctrl+Enter launches it (documented in the shortcut sheet). |
| UX-016 | fixed | Tab only indents when text is selected; otherwise focus can leave the editor. |
| UX-017 | fixed | The four filter fields are `type="search"` with `aria-label`. |
| UX-018 | fixed | The four Settings switches have `aria-label`. |
| UX-019 | fixed | "Clear" on the Dashboard asks for confirmation before wiping the history. |
| UX-020 | fixed | The Pinned empty state points at the tree. |
| UX-021 | fixed | The tree empty state says "use Add root". |
| UX-022 | fixed | `renderProjectTree()` owns the meta line; `renderIndexMeta()` no longer fights it. |
| UX-023 | fixed | The topbar button says "Re-index folders and re-detect installations"; the Projects button says "Rebuild index". |
| UX-024 | fixed | The chips show the installation name (`v.name`) with the id in the tooltip. |
| UX-025 | fixed | The chips are labelled ("3 roots", "8 tracked"). |
| UX-026 | fixed | Both lists use "Open". |
| UX-027 | fixed | For a file the button reads "Reveal folder". |
| UX-028 | fixed | `renderRootsList()` and the orphaned `.folder-row`/`.folder-list`/`.chip-star` CSS are gone; the desktop-shortcut action is back in the detail panel. |
| UX-029 | fixed | The Pinned column gets 1.4fr, the pin grid 260px min and the chips no longer wrap. |

## Launch path audit

Measured on the current build. "Clicks" counts pointer activations; "scroll" counts viewport scrolls of `.main`.

### A. Open the folder I used last, in the same installation

| | Steps | Cost |
| --- | --- | --- |
| **Today** | Dashboard → *Recent* row → "Again" (launches in the recorded version) | **1 click**, 0 scroll ✅ |
| **After fixes** | unchanged | 1 click, 0 scroll |

This is the one path that is already fast — it is the model the other paths should follow.

### B. Open the folder I used last, in a *different* installation

| | Steps | Cost |
| --- | --- | --- |
| **Today** | Dashboard → *Pinned* card → scroll to its chips (the 3rd chip is at y 777, **below the fold**) → click the chip; *or* Recent → "Again" → wrong installation → no way to change it | **1 click + 1 scroll** (and only if the folder is pinned) |
| **After** | Dashboard → Recent row → "Open in ▾" → pick installation | 2 clicks, 0 scroll |

The `Ctrl+1…9` shortcut is a trap: it always launches the last folder, never the one you are looking at, and only on the Dashboard (UX-008).

### C. Open a folder by name (I know it, I don't know where it is)

| | Steps | Cost |
| --- | --- | --- |
| **Today** | Ctrl+P (palette) → type → Enter → launches in the **default** installation. To choose an installation you must leave the palette, search on the Projects page, click the hit, scroll to the bottom of the left card, click a chip | **2 steps + scroll + 1 click** for the default; **1 + 1 + scroll + 1** for a specific installation |
| **After** | Ctrl+P → type → Enter (default) or `Ctrl+Enter` / a chip row in the palette result | 2 steps, 0 scroll |

### D. Browse the tree and open a folder (I know the location)

| | Steps | Cost |
| --- | --- | --- |
| **Today** | Projects → expand root (click) → expand folders (click each) → **click the row to select** → the detail panel appears *at the bottom of the card* → **scroll 12–61 px** → click the chip. With the new row button: click the ▶-ish box → launches the **default** only | **3–5 clicks + 1 scroll**; per-installation = +1 scroll +1 click |
| **After** | Projects → expand → hover the row → click the play button (default) or its ▾ (choose installation). The detail panel sits directly under the card header, so the chips are always on screen | **2–4 clicks, 0 scroll** |

### E. Open a folder I just created

| | Steps | Cost |
| --- | --- | --- |
| **Today** | Projects → select the parent → "New folder" → type a name → Enter → the modal closes and the new folder is selected in the tree, but the **detail panel is still at the bottom of the card** → scroll → click a chip. (The modal's "Create folder" also triggers a full index rebuild, `app.js:1173`.) | **4 clicks + 1 scroll + wait** |
| **After** | same, but the modal can offer "Create & launch" and the detail panel is at the top of the card | 4 clicks, 0 scroll |

### F. Open a folder in installation Y, found through the indexed search

| | Steps | Cost |
| --- | --- | --- |
| **Today** | Projects → type in the search → click the hit → the **tree does not move** (UX-009) and the detail panel appears at the bottom of the *left* card, ~500 px to the left and ~450 px below the hit → scroll the left column → click a chip | **3 clicks + 1 scroll + a long eye-travel** |
| **After** | Projects → type → click the hit → the tree reveals and highlights it → the detail panel with its chips is at the top of the left card; the hit row itself can carry its own chips | 2 clicks, 0 scroll |

### Shortest possible path after the fixes

| Task | Target | Current | After |
| --- | --- | --- | --- |
| Last folder, same installation | 1 click | 1 click ✅ | 1 click |
| Last folder, other installation | 2 clicks | 1 click + 1 scroll (pinned only) | 2 clicks |
| Folder by name | 2 steps | 2 steps (default only) | 2 steps |
| Folder in the tree | 2–3 clicks | 3–5 clicks + 1 scroll | 2–3 clicks |
| Folder in installation Y | 3 clicks | 4–6 clicks + 1–2 scrolls | 3 clicks |

---

## Quick wins checklist

**Ship first (blockers, ~1 day)**

- [ ] **UX-001** add the `.ws-row-launch` rule and take the button out of flow (`position:absolute`, `.ws-node{position:relative}`) — tree height back to 24 px/row
- [ ] **UX-002** add a `play` icon to `ICONS` in `src/js/ui.js` (keep `icon("play", 12)` at the call site)
- [ ] **UX-003** move the `LAUNCH IN` row to the top of the detail panel and give `.workspace-detail { order: -1 }` — launch chips always on screen
- [ ] **UX-004** render a star button (`data-pin`) on folder rows and search hits so pins can be created again
- [ ] **UX-005** restore focus to the focused tree row after `renderProjectTree()`

**Then (major, ~1–2 days)**

- [ ] **UX-006** give the row launch button a "▾" that opens an "Open in…" chooser; add launch chips to search hits
- [ ] **UX-007** mark and sort the default installation (`vchip.is-default`, ★)
- [ ] **UX-008** make the `Ctrl+N` tooltip honest (or implement a real per-chip shortcut)
- [ ] **UX-009** reveal the match in the tree when a search result is clicked; then keep the "Matches open in the tree" copy
- [ ] **UX-010** label the file case "Launch parent folder in"
- [ ] **UX-011** make the launch chips the primary-styled control and "Edit AGENTS.md" secondary
- [ ] **UX-012** rebuild both indexes from "Rebuild index"; distinguish the two searches in the copy
- [ ] **UX-013** confirm before clearing the launch history; make "Frequent" a distinct top-N strip (or drop it)
- [ ] **UX-014** implement ↑/↓ in the Projects results and add `role="tree"` / `aria-expanded` / `aria-level`
- [ ] **UX-015** make Enter toggle and `Ctrl+Enter` launch; show a one-line hint in the tree card head
- [ ] **UX-016** stop trapping Tab in the editor (indent only with a selection; `Esc` releases focus)
- [ ] **UX-017** add `aria-label` (+ `type="search"`) to the four search/filter inputs
- [ ] **UX-018** add `aria-label` to the four Settings switches

**Polish (minor, ~half a day)**

- [ ] **UX-019 / UX-020** confirm before clearing; fix the Pinned empty-state copy
- [ ] **UX-021** fix "Add a folder on the left"
- [ ] **UX-022** one owner for `#projects-index-meta`; drop the duplicate index chip
- [ ] **UX-023** rename "Rescan" / "Rebuild index" / "Rescan PATH" for what they actually do
- [ ] **UX-024** show the installation display name on the chips
- [ ] **UX-025** label the bare count chips ("3 roots")
- [ ] **UX-026** use one verb ("Open") in Frequent and Recent
- [ ] **UX-027** "Reveal folder" for file selections
- [ ] **UX-028** delete `renderRootsList()` and the orphaned `.folder-row`/`.folder-list`/`.chip-star` CSS, or wire up `data-shortcut`
- [ ] **UX-029** rebalance `.dash-columns-3` so the Pinned column is wide enough for three chips on one line

**Nice to have**

- [ ] Put the launch chips *inside* each tree row on hover (a 3-chip strip) instead of a separate ▾ menu
- [ ] Remember the last used installation per folder and pre-select it in the chooser
- [ ] Show a one-line "press Enter to launch, Space to expand" hint under the tree
- [ ] Add the missing markdown-editor actions — `editorBarHTML("text")` currently renders **only** Wrap, so the AGENTS.md and skill-body editors have no Format/Validate, unlike the JSON editors (`app.js:2488-2497`)
