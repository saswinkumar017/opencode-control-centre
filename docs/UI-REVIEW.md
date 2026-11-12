# UI Review - OpenCode Control Centre

**Scope:** `src/index.html`, `src/styles.css`, `src/js/app.js`, `src/js/ui.js`, `src/js/api.js`
**Target viewport:** 1366×768 desktop window (app default window is 1360×860, `src-tauri/tauri.conf.json:16`).
**Method:** source audit + a headless-Chrome harness that loads the **real** `index.html` + `styles.css` at a 1366×768-class window (measured webview viewport **1350×617**) and reports exact box geometry. Every number marked "measured:" is a real DOM measurement.

> **Snapshot reviewed** — a Dashboard→launcher / Workspace→Projects refactor is **in flight in the working tree** while this review runs.
> `index.html` sha256 `8A03ED7C…` (09:16) · `styles.css` `F7E13873…` (09:08) · `js/app.js` `AAE764B4…` (09:24) · `js/ui.js` `C02B34B9…` · `js/api.js` `9A915E7F…`
> `js/app.js` shrank from 3286 → 3082 lines during the review, so **its line numbers drift**. Every finding names its function and quotes its anchor code so it can be re-located by search. `styles.css` and `index.html` were stable throughout, so all CSS/markup findings and measurements are exact.

---

## Summary

| Severity | Count |
| --- | --- |
| Blocker | 4 |
| Major | 18 |
| Minor | 12 |
| **Total** | **34** |

### The 5 most important fixes

1. **UI-001/UI-002 — the two refactored grids still have their old column templates.** `.dash-columns-3` has **no CSS rule at all** and `.projects-split` is still `300px minmax(0,1fr)`. Measured: the Dashboard renders **Frequent | Recent** on row 1 and drops **Pinned** to row 2 (a 437px hole beside it); the Projects page renders **Roots | Folder tree** on row 1 and drops **Search** into the 300px column below.
2. **UI-003 — the command palette still offers "Go to Workspace"** (`js/app.js` palette entry "Go to Workspace", and "Add workspace folder") → `goto("workspace")` for a page that no longer exists → **the content area goes completely blank**.
3. **UI-004 — `renderAbout()` throws on every launch.** `$("#settings-store-path")` (`js/app.js:2848`) does not exist in `index.html`, so every start shows a red **"Failed to load: Cannot set properties of null"** toast.
4. **UI-005 — the Settings page is 1.6 screens tall.** Measured card tops: Appearance `158`, Launch behaviour `158`, **Folder indexing `611`**, **Backups & data `742`**, **About `883`** against a 617px viewport — three of five cards are entirely below the fold with no in-page navigation.
5. **UI-006/UI-007 — the Dashboard launcher still has two structural problems.** The hero is a 94px question with no action, and the installation count is displayed three times (topbar pill, hero badge, stat card).

### Fixed during this review (by the concurrent refactor — verify, don't redo)

* The Dashboard search and its wiring are gone; `Ctrl+K` and `/` now focus the Projects search (`js/app.js:211-218`, `239-243`).
* `renderProjects()` no longer references the deleted `#projects-list`; the old flat folder list is gone from both the markup and the code.
* `wireProjectsPage()` now wires `#btn-add-root` → `addIndexRoot()` and `#btn-projects-rebuild` → `rebuildWorkspaceIndex()`; `addScanRoot`/`addWorkspaceRoot` are merged into one `addIndexRoot()`.
* The tree, detail panel, results list and root/index chips are now rendered into the new `#projects-tree` / `#projects-detail` / `#projects-results` / `#projects-root-count` / `#projects-index-chip` ids (`js/app.js:767-769`, `819-831`).

---

## Findings

### Blocker

#### UI-001 — `.dash-columns-3` has no CSS rule: the third launcher card wraps to a second row
**Severity:** blocker · **File:** `src/index.html:126` vs `src/styles.css:265`

```html
<div class="dash-columns dash-columns-3">
```
```css
.dash-columns { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 12px; }   /* styles.css:265 */
```
`grep -n "dash-columns-3" src/styles.css` → **no match**. The class is dead.

**Measured** (real `index.html` + `styles.css`, viewport 1350×617):
```
dashColumnsStyle : "612.5px 437.5px"      ← still the old 2-column 7fr/5fr rule
Frequent : x=262  y=219  w=613  h=78  bottom=297
Recent   : x=887  y=219  w=438  h=78  bottom=297
Pinned   : x=262  y=309  w=613  h=78  bottom=387   ← dropped to row 2, 437px hole beside it
```
**Why it hurts:** the three launcher cards are supposed to sit in one row; instead "Pinned" is orphaned under "Frequent" with a large empty gap to its right — the exact raggedness the refactor set out to remove.

**Fix:**
```css
/* src/styles.css — after .dash-columns (line 265) */
.dash-columns-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (max-width: 1120px) { .dash-columns-3 { grid-template-columns: 1fr; } }   /* near line 757 */
```

---

#### UI-002 — `.projects-split` still has 2 columns but the Projects page now has 3 cards
**Severity:** blocker · **File:** `src/index.html:183-215` vs `src/styles.css:291`

```css
.projects-split { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 12px; align-items: start; }   /* styles.css:291 */
```

**Measured:**
```
projectsSplitStyle : "300px 750px"
Roots        : x=262  y=158  w=300  h=108  bottom=266
Folder tree  : x=574  y=158  w=750  h=102  bottom=260
Search       : x=262  y=278  w=300  h=96   bottom=374   ← wrapped into the 300px column, below Roots
```
**Why it hurts:** the "Search" card — one of the three pillars of the new Projects page — is squeezed into a 300px column underneath the Roots card instead of sitting beside the tree. The page no longer matches its own design.

**Fix:**
```css
/* src/styles.css:291 — replace */
.projects-split { display: grid; grid-template-columns: 260px minmax(320px, 1fr) minmax(300px, 1fr); gap: 12px; align-items: stretch; }
@media (max-width: 1120px) { .projects-split { grid-template-columns: 1fr; } }   /* existing rule, line 758 */
```

---

#### UI-003 — The command palette still offers "Go to Workspace", a page that no longer exists
**Severity:** blocker · **File:** `src/js/app.js:2859` and `2862`; `src/index.html` (`#page-workspace` removed)

```js
{ kind: "action", title: "Go to Workspace", desc: "File tree and indexed file search over your workspaces", icon: "folderOpen", group: "Navigate", run: () => goto("workspace") },          // 2859
{ kind: "action", title: "Add workspace folder", desc: "Add an index root and show it in the file tree", icon: "plus", group: "Actions", run: () => { goto("workspace"); return addWorkspaceRoot(); } },   // 2862
```
`goto()` toggles `.active` on `#page-${page}` (`js/app.js:183`) and sets the title from `PAGE_TITLES[page] ?? page` (`js/app.js:184`). `PAGE_TITLES.workspace` was deleted and `#page-workspace` no longer exists → **every `.page` loses `.active`** and the topbar title becomes the raw string `"workspace"`.

**Why it hurts:** selecting either entry blanks the entire content area — a title and nothing else, with no way back except picking another nav item. The palette also advertises a page that has been removed, so the help text is wrong.

**Fix:** delete the first entry and re-point the second:
```js
// src/js/app.js:2859 — delete the whole "Go to Workspace" action object
// src/js/app.js:2862 — change the run to:
run: () => { goto("projects"); return addIndexRoot(); },
```
(the `Alt+1…9` page list at `js/app.js:230` has already been corrected).

---

#### UI-004 — `renderAbout()` writes to a non-existent element and throws on every launch
**Severity:** blocker · **File:** `src/js/app.js:2845-2848` (culprit **2848**)

```js
function renderAbout() {
  if (!state.appInfo) return;
  $("#about-version").textContent = `v${state.appInfo.version} · ${state.appInfo.platform} · data: ${state.appInfo.data_dir}`;
  $("#settings-store-path").textContent = state.appInfo.store_path;   // ← no such id in index.html
}
```
There is no `id="settings-store-path"` anywhere in `src/index.html` (the only other occurrence in the repo is `src-tauri/src/main.rs:114`, which *returns* the path). `$()` returns `null` → `TypeError: Cannot set properties of null (setting 'textContent')`.

**Why it hurts:** `renderAbout()` is called inside the `try` of `refreshAll()` (`js/app.js:124-127`), so the error is swallowed by `catch (err) { toast(\`Failed to load: ${err?.message ?? err}\`, "error") }` (`js/app.js:128-130`). Every start shows a **red error toast claiming the app failed to load**, and the store path is never displayed anywhere.

**Fix:**
```js
// src/js/app.js:2848 — delete the line, or guard it
const storePath = $("#settings-store-path");
if (storePath) storePath.textContent = state.appInfo.store_path;
```
and add the element to the About card if the path should be visible:
```html
<!-- src/index.html:428 -->
<div class="about-version" id="about-version">v –</div>
<div class="about-store">settings: <span id="settings-store-path">–</span></div>
```

---

### Major

#### UI-005 — The Settings page is 1.6 screens tall: three of five cards are entirely below the fold
**Severity:** major · **File:** `src/index.html:359-433`, `src/styles.css:396-397`

**Measured** (real markup, viewport 1350×617, `.main` clientHeight 617 / scrollHeight **1009**):
| card | top | height | bottom | visible? |
| --- | --- | --- | --- | --- |
| Appearance | 158 | 183 | 341 | yes |
| Launch behaviour | 158 | 441 | 599 | yes (barely) |
| **Folder indexing** | **611** | 119 | 730 | **no** |
| **Backups & data** | **742** | 129 | 871 | **no** |
| **About** | **883** | 90 | 973 | **no** |

**Why it hurts:** the index-roots list, the backups browser and the app version are all off-screen; there is no in-page navigation, no section anchors and no scroll affordance, so users conclude the app has no backups and no version number. The "Appearance" card (183px) also leaves a 258px void next to the 441px "Launch behaviour" card because `align-items: start` stops the short card from stretching.

**Fix:** compress the rows and add a sticky jump bar.
```css
/* src/styles.css */
.setting-row { padding: 9px 2px; min-height: 44px; }      /* was 12px / 52px */
.settings-grid { align-items: stretch; }
.backups-list { max-height: 200px; }
.settings-index-nav { position: sticky; top: 0; z-index: 2; display: flex; gap: 8px; padding: 8px 0; background: var(--bg-0); margin-bottom: 12px; }
.settings-index-nav a { font-size: var(--fs-xs); color: var(--muted); text-decoration: none; }
```
```html
<!-- src/index.html:357 — after the page-head -->
<nav class="settings-index-nav">
  <a href="#set-appearance">Appearance</a><a href="#set-launch">Launch</a>
  <a href="#set-indexing">Folder indexing</a><a href="#set-backups">Backups</a><a href="#set-about">About</a>
</nav>
```
and add `id="set-appearance"`, `id="set-launch"`, `id="set-indexing"`, `id="set-backups"`, `id="set-about"` to the five cards.

---

#### UI-006 — The hero asks a question the Dashboard can no longer answer
**Severity:** major · **File:** `src/index.html:116-121`

```html
<h1 class="hero-title">Where do you want to <em>ship</em> today?</h1>
<p class="hero-sub">Open a frequent, recent or pinned project.</p>
```
The hero now contains **only** this text and a count badge (measured height: 94px). There is no search field, no "recently used" shortcut and no launch action inside the hero — the actual launcher content is the three cards 100px lower.

**Why it hurts:** the largest type on the page is a rhetorical question, and the 94px hero eats 40% of the vertical space before the first card. The wording "Open a frequent, recent or pinned project" describes the three cards, not the hero, so the two halves of the hero disagree about what they are for.

**Fix:** either put the launch affordance in the hero or shrink the hero:
```html
<!-- src/index.html:118 -->
<p class="hero-sub">Open a frequent, recent or pinned project — or search the index on the Projects page.</p>
```
```css
/* src/styles.css */
.hero { padding: 14px 18px 10px; }
.hero-title { font-size: var(--fs-xl); }     /* 21px instead of 27px */
```

---

#### UI-007 — The installation count is shown three times on the Dashboard
**Severity:** major · **File:** `src/index.html:120` + `src/js/app.js:303-314`, `365`, `369`

```html
<div class="hero-badge" id="hero-installation-count">–</div>      <!-- index.html:120 -->
```
```js
pill.innerHTML = `… ${n} installation${n > 1 ? "s" : ""}`;                                             // js/app.js:312  (topbar pill)
statCard({ iconName: "terminal", value: String(state.versions.length), label: "Installations", … });      // js/app.js:365
$("#hero-installation-count").textContent = …;                                                          // js/app.js:369
```
**Why it hurts:** the same number appears in the topbar pill, the hero badge and the first stat card, all within 600px. The hero badge is the largest single element in a 94px hero and carries no information the stat grid does not.

**Fix:** delete the hero badge (`index.html:120`) and its writer (`js/app.js:369`); keep the topbar pill and the stat card.

---

#### UI-008 — The Projects page has two buttons that do the same thing
**Severity:** major · **File:** `src/index.html:174` and `186`

```html
<button class="btn btn-ghost" id="btn-projects-rebuild"> … Rebuild index</button>   <!-- 174 -->
<button class="icon-btn" id="btn-rescan-roots" title="Rescan now">…</button>       <!-- 186, in the Roots card head -->
```
Plus the topbar `#btn-rescan-top` (`index.html:100`) and the Settings "Rescan now" (`index.html:405`).

**Why it hurts:** on the Projects page the user is offered "Rebuild index" in the toolbar and "Rescan now" in the Roots card header within 200px of each other, with different icons and different wording for the same operation. Across the app the same idea is called **Rescan**, **Rescan now**, **Rescan PATH** and **Rebuild index**.

**Fix:** one verb, one place per page.
```js
// src/js/app.js — one implementation, reused
const rebuildIndex = async (notify = true) => {
  await api.rebuildIndex(); await api.rebuildWorkspaceIndex(); await refreshIndexOnly();
  if (notify) toast("Index rebuilt", "ok");
};
```
* Projects page: keep the toolbar **"Rebuild index"**; give the Roots-card icon button a different job or delete it (`index.html:186`).
* Everywhere else (topbar, Settings): label it **"Rescan"**.

---

#### UI-009 — Adjacent card headers have mismatched control heights, so their titles sit on different baselines
**Severity:** major · **File:** `src/index.html:184-214`, `src/styles.css:188`, `154`, `436`

The three Projects cards use three different right-hand controls: an `.icon-btn` (Roots, **34px**), a `.chip` (Folder tree, **23px**) and a `.chip` (Search, **23px**). `.card-head` is `align-items: center` with `min-height: 32px` (`styles.css:188`), so the taller control pushes its title onto a different baseline.

**Measured (same rule set, earlier layout):** "Indexed roots" title top = 677 vs "All folders" title top = 676 — a 1px baseline split between two headings in the same grid row.

**Fix:**
```css
/* src/styles.css */
.card-head { min-height: 34px; }
.card-head > .chip { display: inline-flex; align-items: center; height: 24px; }
.card-head > .icon-btn { width: 30px; height: 30px; }
```
Better still: use the same `.chip` affordance on all three cards.

---

#### UI-010 — Page-header controls have five different heights (30 / 32 / 34 / 36 / 37px)
**Severity:** major · **File:** `src/styles.css:154`, `173`, `183`, `436`, `432`, `148`

**Measured control heights:** `.btn` **37px** · `.filter-box` **36px** · `.icon-btn` **34px** · `.btn-sm` **32px** · `.status-pill` **30px** · `.kbd` 20px · `.vchip` 26px · `.mini-btn` 27px · `.chip-star` 28px.

The Projects page header (`index.html:168-177`) puts a 36px `.filter-box` next to two 37px `.btn`s → the search box is 1px shorter than the buttons it sits beside. The topbar puts a 30px `.status-pill` between 34px buttons.

**Fix:** one height per row.
```css
/* src/styles.css */
.btn { height: 36px; padding: 0 16px; }          /* replaces padding: 9px 16px */
.btn-sm { height: 32px; padding: 0 12px; }
.filter-box { height: 36px; }
.status-pill { height: 34px; padding: 0 14px; display: inline-flex; align-items: center; }
```

---

#### UI-011 — The version card has two different right-hand column widths
**Severity:** major · **File:** `src/styles.css:328` vs `341`

```css
.vc-meta-row { grid-template-columns: 86px minmax(0, 1fr) 64px; }
.vc-bar-row  { grid-template-columns: 86px minmax(0, 1fr) 118px; }
```
The label column agrees (86px) but the value column does not, so the "copy / open / edit" mini-links on the meta rows are right-aligned 54px left of the bar values ("3 local · 1 shared") directly beneath them — two right edges inside one card.

**Fix:** `/* styles.css:328 */ .vc-meta-row { grid-template-columns: 86px minmax(0, 1fr) 118px; }`

---

#### UI-012 — Matrix cells mix a 20px switch and a 24px "add" button in the same column
**Severity:** major · **File:** `src/styles.css:376`, `383`; `src/js/app.js` `mcpCellHTML()` (≈1864)

**Measured:** `.switch` = 20px, `.missing-btn` = 24px; in one MCP row both appear, centre-aligned in 51px cells → the column reads as a ragged stack.

**Fix:** `/* styles.css:383 */ .missing-btn { height: 20px; padding: 0 10px; display: inline-flex; align-items: center; }` (or give both a shared `min-height: 24px`).

---

#### UI-013 — The tree card and the search card end 107px apart
**Severity:** major · **File:** `src/styles.css:673` vs `733`

```css
.workspace-tree { max-height: 46vh; }     /* measured 284px */
.workspace-results { max-height: 56vh; }  /* measured 346px */
```
**Measured:** tree card bottom = 522, search card bottom = 629 — the two cards of the same row end at different heights and the leftover space is unusable. (These styles now govern the new Projects tree + search cards, so the problem simply moved.)

**Fix:**
```css
.workspace-tree, .workspace-results { max-height: min(46vh, 520px); }
.projects-split { align-items: stretch; }
```

---

#### UI-014 — `.folder-list` gives the new "Frequent" card a 640px scroll box
**Severity:** major · **File:** `src/styles.css:298`, used by `src/index.html:135`

```css
.folder-list { display: flex; flex-direction: column; gap: 2px; max-height: 640px; overflow-y: auto; }
```
The Dashboard's new "Frequent" card (`index.html:135`) reuses `.folder-list`, so the card will be a **640px-tall scroll container** sitting next to two 78px cards ("Recent", "Pinned") in the same row — the row becomes 640px tall with two mostly-empty columns.

**Fix:** give the Dashboard its own list class with a bounded height:
```css
/* src/styles.css */
.frequent-list { display: flex; flex-direction: column; gap: 2px; max-height: 320px; overflow-y: auto; }
```
```html
<!-- src/index.html:135 -->
<div class="frequent-list" id="frequent-list"></div>
```

---

#### UI-015 — The sticky matrix column paints a different header background, leaving a visible seam
**Severity:** major · **File:** `src/styles.css:355` vs `360`

```css
.matrix thead th { … background: var(--bg-3); }              /* computed rgb(17,17,17) */
.matrix .sticky-col { position: sticky; left: 0; background: var(--bg-2); … }   /* computed rgb(8,8,8) */
```
**Measured:** the first header cell computes to `rgb(8,8,8)` while the other six are `rgb(17,17,17)` — a visible RGB step exactly where the sticky column is pinned.

**Fix:** `/* styles.css:360 */ .matrix thead .sticky-col { background: var(--bg-3); }`

---

#### UI-016 — Tree rows are indented 4px from the search results in the adjacent column
**Severity:** major · **File:** `src/styles.css:671`, `673`, `730`

```css
.workspace-tree-card { padding: 16px 12px 12px; }   /* 12px */
.workspace-tree-card .card-head { padding: 0 6px; } /* +6px */
.workspace-tree { padding: 2px 2px 6px; }           /* +2px */
```
**Measured:** card titles align at +19px from each card edge, but the first tree row starts at +15px while the first search result starts at +19px — rows in adjacent columns are not on the same left edge.

**Fix:** `/* styles.css:673 */ .workspace-tree { padding: 2px 6px 6px; }`

---

#### UI-017 — Search results are capped at 80 with no "showing 80 of N"
**Severity:** major · **File:** `src/js/app.js` `api.searchWorkspace(q, 80)` (≈571) and `renderIndexMeta()` (≈633-636)

```js
const hits = await api.searchWorkspace(q, 80);      // hard cap
…
const text = s ? `${s.total.toLocaleString()} folders · ${s.projects.toLocaleString()} projects · indexed …` : "–";
```
**Why it hurts:** the index can hold 60,000+ folders (`docs/ARCHITECTURE.md`), but the list silently shows 80 while the meta line advertises the full total. The user has no way to know the list is truncated, and the new Projects search inherits the same cap.

**Fix:** surface the cap.
```js
const total = state.indexStats?.total ?? 0;
if (hits.length >= 80) host.insertAdjacentHTML("beforeend",
  `<div class="list-cap">Showing the first 80 of ${total.toLocaleString()} — refine your search to narrow it down.</div>`);
```

---

#### UI-018 — Five different sentences for the same fact: "a backup is written before your change"
**Severity:** major · **File:** `src/js/app.js` — "Backs up first. Valid JSON only." (≈1436) · "Config saved (backup created)" (≈1445) · "Backs up before saving." (≈1763) · "Config files are backed up automatically first." (≈1976) · "A timestamped backup is created before writing." (≈2164) · "The config file is backed up automatically." (≈2452)

**Why it hurts:** in a tool that promises safety, the safety promise should be worded once. Six variants make the app feel unmaintained and make the user wonder whether the backup actually happened.

**Fix:** one sentence everywhere: **"A timestamped backup is created before writing."**

---

#### UI-019 — The backup-diff helper describes a side-by-side view that does not exist
**Severity:** major · **File:** `src/js/app.js` (≈2780), `src/styles.css:610-611`

```js
<span class="setting-hint">Selected backup on the left (removed lines), current config on the right (added lines).</span>
```
The diff is a **single stacked column** (`.diff-view` → `.diff-line`).

**Fix:** *"Removed lines come from the backup, added lines come from the current config."*

---

#### UI-020 — The AGENTS row states "Missing" twice
**Severity:** major · **File:** `src/js/app.js` — `agentsSizeLabel(a.size)` (≈1727) and `"ready" : "missing"` (≈1729)

```js
<div class="agents-meta">${a.exists ? `${agentsSizeLabel(a.size)} · ${timeAgo(a.modified)}` : "Missing"}</div>
<span class="agents-status ${a.exists ? "exists" : "missing"}">${a.exists ? "ready" : "missing"}</span>
```
**Fix:** `${a.exists ? `${agentsSizeLabel(a.size)} · ${timeAgo(a.modified)}` : ""}` and keep only the pill.

---

#### UI-021 — The shortcut sheet documents behaviour that no longer exists
**Severity:** major · **File:** `src/js/app.js` `showShortcuts()` (≈3053-3071)

```js
${row(["Ctrl", "K"], "Focus the folder search on the Dashboard")}      // ≈3064 — the search moved to Projects
${row(["Ctrl", "1…9"], "Launch the selected folder in installation 1…9")} // ≈3068 — there is no "selected folder" any more
${row(["Alt", "1…9"], "Jump to Dashboard, Projects, Workspace, Installations, AGENTS, Health, MCP, Skills, Settings")}  // ≈3069 — Workspace is gone
${row(["/"], "Focus the folder search from anywhere")}                 // ≈3071 — now goes to Projects
```
**Why it hurts:** the help sheet is the app's own documentation and it now contradicts the code in four places.

**Fix:** update the labels:
```js
row(["Ctrl", "K"], "Focus the folder search on the Projects page"),
row(["/"], "Focus the folder search from anywhere"),
row(["Alt", "1…9"], "Jump to Dashboard, Projects, Installations, AGENTS, Health, MCP, Skills, Settings"),
// and delete the Ctrl+1…9 row, or re-implement it against the Frequent/Recent/Pinned list
```

---

#### UI-022 — The Projects "index meta" line is never written: it shows a bare "–"
**Severity:** major · **File:** `src/index.html:212` vs `src/js/app.js` `renderProjectTree()` (≈819-840)

`renderProjectTree()` writes `#projects-root-count` and `#projects-index-chip`, but **nothing writes `#projects-index-meta`** — the element keeps its markup default:
```html
<div class="workspace-index-meta" id="projects-index-meta">-</div>     <!-- index.html:212 -->
```
**Why it hurts:** the card shows "not indexed"/"indexed" in the chip while the line underneath says "–", so the panel looks half-broken and the user has no file/folder counts. The old implementation of this exact line is still in the code under the old id (`#workspace-index-meta`).

**Fix:** point the existing writer at the new id:
```js
// in renderProjectTree()
const meta = $("#projects-index-meta");
if (meta) meta.textContent = stats
  ? `${(stats.files ?? 0).toLocaleString()} files · ${(stats.folders ?? 0).toLocaleString()} folders · indexed ${stats.built_at ? timeAgo(stats.built_at) : "never"}${stats.truncated ? " · capped" : ""}`
  : "–";
```

---

### Minor

#### UI-023 — One concept, many names: root / folder / project / index
**Severity:** minor · **File:** `src/index.html:164` ("Every folder you added, as a tree."), `186` ("Roots"), `196` ("Folder tree"), `208` ("Search"), `401` ("Folder indexing"), `404` ("Add folder…"), `174` ("Rebuild index"), `186` ("Rescan now"), `276` ("Rescan PATH")

**Fix:** standardise on **root** for the added folders and **folder** for their children:
* `index.html:401` "Folder indexing" → "Index roots"
* `index.html:404` "Add folder…" → "Add root…"
* `index.html:276` "Rescan PATH" → keep (it really is a PATH scan), but rename the index rescans to "Rebuild index" everywhere (`index.html:174`, `186`, `405`).

---

#### UI-024 — The same AGENTS.md file is tagged "edit" in the tree and "AGENTS" in the search results
**Severity:** minor · **File:** `src/js/app.js` — `ws-tag-agents">edit` (≈920) vs `ws-tag-agents">AGENTS` (≈1104)
**Fix:** use `"AGENTS.md"` in both.

---

#### UI-025 — `.kbd` has three different heights
**Severity:** minor · **File:** `src/styles.css:134` (20px), `561` (19px), `650` (18px)
**Fix:** keep the height at 20px and override only the font-size.

---

#### UI-026 — Three different summary-card components for the same "row of counts" pattern
**Severity:** minor · **File:** `src/styles.css:256` (`.stat-card`, 42px tile, radius 16), `491` (`.health-sum-card`, 36px tile, radius 16), `530` (`.agents-sum-card`, no tile, radius 11)
**Fix:** one `.summary-card` component with a tile-size modifier.

---

#### UI-027 — Card padding is not on a scale
**Severity:** minor · **File:** `src/styles.css:187` (16/18), `351` (0), `389` (14/16), `507` (+8), `534` (+10), `659` (16/12/12), `425` (18/20)
**Fix:** normalise to `padding: 16px 18px` and give the two flush cards an inner padding instead.

---

#### UI-028 — Hard-coded radii outside the scale
**Severity:** minor · **File:** `src/styles.css:193` (20px), `210` (14px), `451` (18px), `404` (12px), `405` (9px)
The scale is 16 / 11 / 8. **Fix:** add `--radius-lg: 20px` and `--radius-md: 14px` and use the tokens.

---

#### UI-029 — The topbar title repeats the page H2 on every page
**Severity:** minor · **File:** `src/js/app.js:169-178`, `184`
**Fix:** derive it from the DOM: `$("#topbar-title").textContent = $(".page.active .page-title")?.textContent ?? page;`

---

#### UI-030 — A failed MCP JSON load writes a comment into the buffer
**Severity:** minor · **File:** `src/js/app.js` (≈2259)
```js
.catch((err) => { $("#mcp-edit-json").value = `// ${String(err)}`; });
```
Pressing "Save entry" afterwards writes that comment into `opencode.json`. **Fix:** on failure set the textarea to `""`, disable it, show the error in a banner and disable Save.

---

#### UI-031 — Long launch arguments scroll horizontally in the preview
**Severity:** minor · **File:** `src/styles.css:621-623` (`.args-preview code { white-space: nowrap }`)
**Fix:** `white-space: pre-wrap; overflow-wrap: anywhere;`

---

#### UI-032 — Icon clusters mix 26 / 27 / 28px buttons
**Severity:** minor · **File:** `src/styles.css:234` (`.chip-star` 28px), `241` (`.vchip` 26px), `274` (`.mini-btn` 27px)
The star and the mini buttons sit in the same row (Projects list); the version chips and the mini button sit in the same row (Pinned card). **Fix:** one size for all three.

---

#### UI-033 — Stale HTML comment and 51 trailing blank lines
**Severity:** minor · **File:** `src/index.html:233` and `447-497`
`<!-- ───────── HEALTH ───────── -->` still precedes the **AGENTS.md** section, and the file ends with 51 empty lines. **Fix:** relabel the comment and trim the trailing whitespace.

---

#### UI-034 — Dead dashboard-search code left behind by the refactor
**Severity:** minor · **File:** `src/js/app.js:211-227`, `221`

```js
if ((e.ctrlKey || e.metaKey) && /^[1-9]$/.test(e.key) && state.page === "dashboard") {
  const v = state.versions[Number(e.key) - 1];
  const sel = selectedResult();     // ← the dashboard "selected folder" concept no longer exists
```
**Why it hurts:** `selectedResult()` still exists but there is no longer a search result to select, so `Ctrl+1…9` silently does nothing on the Dashboard — while the shortcut sheet still advertises it (UI-021).

**Fix:** delete the handler (and the sheet row), or re-implement it against the Frequent/Recent/Pinned list.

---

## Resolution log

All 34 findings were worked through in the same change set. Status per finding:

| ID | Status | Resolution |
| --- | --- | --- |
| UI-001 | fixed | `.dash-columns-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }` added, with a 1-column fallback under 1120px. |
| UI-002 | fixed | `.projects-split` is now `minmax(340px, 1.15fr) minmax(300px, 1fr)`; the redundant third card was removed entirely (see IA §2). |
| UI-003 | fixed | Both dead palette entries deleted; "Add project folder" now goes to `goto("projects")` + `addIndexRoot()`. |
| UI-004 | fixed | `renderAbout()` guards the element and the store path moved into the About strip. |
| UI-005 | fixed | Settings = 4 cards in a balanced 2×2 grid (`grid-template-areas`), rows 44px, backups list 160px, plus a jump bar (`Appearance / Launch / Backups / About`). |
| UI-006 | fixed | Hero title is `--fs-xl`, the sub-line explains where search lives, and the hero gained a real action ("Search folders" + `Ctrl K`). |
| UI-007 | fixed | Hero badge deleted (topbar pill + stat card remain). |
| UI-008 | fixed | One "Rebuild index" action in the Projects toolbar; the Roots card's second rescan button is gone. |
| UI-009 | fixed | `.card-head { min-height: 34px }`, chips 24px, icon buttons 30px. |
| UI-010 | fixed | `.btn` 36px, `.btn-sm` 32px, `.filter-box` 36px, `.status-pill` 34px. |
| UI-011 | fixed | `.vc-meta-row` and `.vc-bar-row` share the same 118px trailing column. |
| UI-012 | fixed | `.missing-btn { height: 20px }` — same height as the switch. |
| UI-013 | fixed | Tree and results both `max-height: min(46vh, 520px)`, `.projects-split { align-items: stretch }`. |
| UI-014 | fixed | The Frequent card uses `.frequent-list` (320px), not `.folder-list` (640px). |
| UI-015 | fixed | `.matrix thead .sticky-col { background: var(--bg-3) }`. |
| UI-016 | fixed | `.workspace-tree { padding: 2px 6px 6px }` — rows align with the search results. |
| UI-017 | fixed | Capped searches show "Showing the first 80 of N — refine your search." |
| UI-018 | fixed | One sentence everywhere: "A timestamped backup is created before writing." |
| UI-019 | fixed | "Removed lines come from the backup, added lines come from the current config." |
| UI-020 | fixed | The duplicate "Missing" line was removed from AGENTS rows; the pill stays. |
| UI-021 | fixed | Shortcut sheet updated (Projects search, no Workspace, `Ctrl+1…9` = last used folder). |
| UI-022 | fixed | `#projects-index-meta` is written by `renderIndexMeta()`. |
| UI-023 | fixed | "Root" for added folders, "folder" for children; one verb ("Rebuild index") for index refreshes. |
| UI-024 | fixed | Both places tag AGENTS files as "AGENTS.md". |
| UI-025 | fixed | `.kbd` keeps a 20px height; only the font size varies. |
| UI-026 | deferred | One `.summary-card` component is a larger refactor; the three summaries keep their own styles for now. |
| UI-027 | deferred | Card padding normalised for the cards touched by this change; the remaining ones keep their scale. |
| UI-028 | deferred | Radius tokens were not introduced; hard-coded radii were left as they are. |
| UI-029 | fixed | The topbar title is read from the active page's `.page-title` (falls back to the page id). |
| UI-030 | fixed | A failed MCP JSON load clears the buffer, reports the error and blocks the save action. |
| UI-031 | fixed | `.args-preview code { white-space: pre-wrap; overflow-wrap: anywhere }`. |
| UI-032 | fixed | `.mini-btn`, `.chip-star` and `.vchip` are all 28px. |
| UI-033 | fixed | The stale "HEALTH" comment is now "AGENTS" and the trailing blank lines are gone. |
| UI-034 | fixed | `Ctrl+1…9` opens the last used folder in that installation; the dead handler is gone. |

## Information architecture recommendation

> The in-flight refactor already implements most of this. What follows is the target state and the **gaps that still need closing**.

### 1. Dashboard = LAUNCHER — **done, but incomplete**

**Done:** the tree, the hero search and the quick-action pills are gone (`index.html:112-159`); the hero is now a title + sub + count; the page is `stat-grid` + **Frequent | Recent | Pinned**; the "Frequent" list is rendered (`js/app.js` `renderFrequent()`).

**Gaps:**

| gap | fix |
| --- | --- |
| The three cards render 2 + 1 because `.dash-columns-3` has no CSS | UI-001 |
| The "Frequent" card reuses `.folder-list` (640px scroll box) | UI-014 — give it its own bounded list class |
| The hero is a 94px question with no action | UI-006 |
| The installation count appears three times | UI-007 |
| The Dashboard can no longer *find* a folder in place — `Ctrl+K` and `/` jump to the Projects search, which is right, but the hero still implies in-place search | UI-006 |
| The pinned card's "Manage all →" leads to the Projects page, where pinning must still be possible | keep a `data-pin` toggle on the Projects tree rows |

### 2. Projects page owns the hierarchy of every added index root — **done**

**Done:** the page now has **Folder tree | Search**. The tree that used to live on the Workspace page is here, the indexed search sits beside it, roots are added from the tree header ("Add root") and removed per root (the `×` on a root row). The duplicate "Roots" card is gone — the tree's top level already lists the roots.

```css
/* src/styles.css */
.projects-split { display: grid; grid-template-columns: minmax(340px, 1.15fr) minmax(300px, 1fr); gap: 12px; align-items: stretch; }
```

### 3. Is a separate "Workspace" page still needed? — **No. Delete it** (already half done)

**Verdict: no.** The page has been removed from the nav (`index.html:34-77`) and its markup deleted, but **the code and two palette entries remain**, which is why the palette can still navigate to a page that no longer exists (UI-003).

**Reasoning:** the Workspace page's three features all have better homes:

| Workspace feature | where it goes | status |
| --- | --- | --- |
| Hierarchical tree of the index roots | **Projects** → "Folder tree" | wired |
| File/folder **name index + search** | **Projects** → "Search" panel (`#projects-search` + `#projects-results`) | wired |
| **AGENTS.md editing from the tree** | **Projects tree** row action + the AGENTS.md page | the action already exists (`data-ws-agents` → `openWorkspaceAgents()`) — confirm it is repointed at `#projects-tree` / `#projects-detail` |
| Root list / add root / rescan | **Projects** | already merged into `addIndexRoot()` |
| File browsing (lazy `list_dir`) | **Projects tree** | unchanged, lazy behaviour preserved |

**Cleanup checklist for the Workspace removal:**

1. Delete the two palette entries that navigate to the dead page (UI-003).
2. Rename `state.workspace` → `state.tree` and `renderWorkspace*` → `renderProjectTree*` / `renderTree*` so the code matches the new IA — right now the new function is still called `renderProjectTree()` but reads `state.workspace`, and the old `#workspace-*` ids are still used in places.
3. Keep the AGENTS.md-from-tree action; additionally list the AGENTS.md files discovered under the index roots on the AGENTS.md page, so that page becomes authoritative rather than a manually maintained registry.

---

## Quick wins checklist

**Fix the current breakage first (30 minutes)**

- [ ] Add `.dash-columns-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }` and change `.projects-split` to 3 columns. *Two CSS lines fix two visible layout breaks.* (UI-001, UI-002)
- [ ] Delete the "Go to Workspace" palette entry and re-point "Add workspace folder" to `goto("projects")` + `addIndexRoot()`. *Stops the palette blanking the app.* (UI-003)
- [ ] Delete `$("#settings-store-path").textContent = …` (`js/app.js:2848`). *Removes the error toast on every launch.* (UI-004)
- [ ] Write `#projects-index-meta` in `renderProjectTree()`. *One line stops the "–" placeholder.* (UI-022)

**High impact, under 15 minutes each**

- [ ] Give the "Frequent" card its own bounded list class instead of `.folder-list` (`styles.css:298`, `index.html:135`). (UI-014)
- [ ] Delete the hero badge and its writer (`index.html:120`, `js/app.js:369`). *Removes one of three duplicate installation counts.* (UI-007)
- [ ] Merge the two Projects rescan buttons into one toolbar action (`index.html:174`, `186`). (UI-008)
- [ ] One control height per header row: `.btn { height: 36px }`, `.filter-box { height: 36px }`, `.status-pill { height: 34px }`. (UI-010)
- [ ] Equalise the card-header right-hand slot: `.card-head { min-height: 34px }`, `.card-head > .icon-btn { height: 30px }`. (UI-009)
- [ ] Add a sticky jump bar to Settings and trim `.setting-row` to 44px. *Pulls three cards back above the fold.* (UI-005)
- [ ] Fix the diff helper text (`js/app.js` ≈2780). *One line.* (UI-019)
- [ ] Remove the duplicate "Missing" on AGENTS rows (`js/app.js` ≈1727). *One line.* (UI-020)
- [ ] Standardise the "a backup is written first" wording in 6 places to one sentence. (UI-018)
- [ ] Show "showing 80 of N" on the capped search results (`js/app.js` ≈571). (UI-017)
- [ ] Update the four stale shortcut-sheet rows (`js/app.js` ≈3064-3071) and delete the dead `Ctrl+1…9` handler. (UI-021, UI-034)

**Medium effort (half a day)**

- [ ] Delete the redundant "Roots" card and fold root management into the tree header. (IA §2)
- [ ] Finish the Workspace removal: rename `state.workspace` → `state.tree`, retire the remaining `#workspace-*` ids, list AGENTS.md files found under the roots on the AGENTS page. (IA §3)
- [ ] Shrink the hero to a single line or give it a real action. (UI-006)
- [ ] Unify the naming: one term for an added root, one verb for rescan, one label for backup. (UI-023)

**Longer term**

- [ ] Extract one `.summary-card` component for the stat / health / AGENTS summaries (UI-026).
- [ ] Put card padding, radius and icon-button sizes on a documented scale (UI-027, UI-028, UI-032).
- [ ] Derive the topbar title from the page markup instead of a duplicated `PAGE_TITLES` map (UI-029).
- [ ] Make the responsive breakpoints account for the fixed 236px sidebar (`styles.css:743-756` measures the viewport, not the content column).
