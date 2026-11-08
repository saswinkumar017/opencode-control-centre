# Architecture

## Overview

OpenCode Control Centre is a Tauri 2 application with a Rust backend and a
vanilla ES-module frontend. There is no bundler and no frontend framework: the
webview loads `src/index.html` directly.

```
┌───────────────────────────── WebView (src/) ─────────────────────────────┐
│  index.html  ── loads ──▶  js/app.js  ── calls ──▶  js/api.js           │
│        ▲                        │                       │               │
│        └──── styles.css ◀───────┘                       │ invoke()      │
└─────────────────────────────────────────────────────────┼───────────────┘
                                                          ▼
┌──────────────────────────── Rust (src-tauri/src/) ───────────────────────┐
│  main.rs        commands, tray, window, global shortcut                  │
│  detect.rs      PATH shim scan → config home → config analysis           │
│  configf.rs     config read/write, MCP matrix, skills, backups           │
│  agents.rs      global and project AGENTS.md management                  │
│  indexf.rs      folder index, fuzzy search, pins                         │
│  workspace.rs   scoped file tree and file/folder name index              │
│  health.rs      pure diagnostics analysis                                │
│  launch.rs      launch OpenCode / terminal / shortcuts                   │
│  store.rs       store.json: settings, pins, recents, aliases, args       │
└──────────────────────────────────────────────────────────────────────────┘
```

The Rust side owns all filesystem, process and OS integration. The frontend
only renders state and calls commands through `js/api.js`.

## Detection

Detection is intentionally dynamic.

1. `detect::scan_candidates` walks `PATH` and looks for files named
   `opencode`, `opencode.cmd`, `opencode.bat`, `opencode.ps1` or `opencode.exe`
   (and prefixed variants such as `opencode-omo`).
2. Each candidate's shim is read and parsed for assignments
   (`$env:XDG_CONFIG_HOME = "..."`, `set "OPENCODE_CONFIG_DIR=..."`, …).
3. The config home is resolved, preferring `OPENCODE_CONFIG_DIR`, then
   `XDG_CONFIG_HOME/opencode`, then the platform default.
4. `analyze_config` parses `opencode.json` and reports the MCP layout (`mcp` for
   v1, `mcp.servers` for v2), MCP counts, skill counts and parse errors.

No installation name or path is hard-coded. A shim variant is discovered simply
because it exists on `PATH`.

## Store

`%APPDATA%/opencode-control-centre/store.json` is the only user database:

```json
{
  "pins": [{ "path": "C:\\Projects\\app", "label": null, "added": 0 }],
  "recents": [{ "path": "...", "version": "opencode", "at": 0 }],
  "settings": { "theme": "dark", "accent": "amber", "...": "..." },
  "aliases": { "opencode-omo": "OMO" },
  "launch_args": { "opencode-v2": "--model gpt-5" },
  "agents_projects": ["C:\\Projects\\app"]
}
```

All fields have serde defaults, so older or partial stores keep working after an
upgrade. `StoreData::default()` is the schema baseline.

## Safety invariants

- **Backup before write.** Every mutation path calls `backup_file` first. At
  most 30 backups per installation are kept.
- **Atomic-ish writes.** A config is written to a temporary file and then
  renamed over the original.
- **Validated backup ids.** `read_backup` and `restore_backup` reject `..`,
  nested paths and unknown installations.
- **Sanitised names.** Skill names and ids pass through `sanitize_token`, which
  lowercases and replaces unsafe characters with dashes, collapsing repeats.
- **No network.** The application makes no HTTP requests and the CSP only allows
  bundled resources.
- **Bounded scans.** The folder indexer skips junk directories, stops at depth 4
  and caps entries at 60,000 to stay fast on large drives. The workspace index
  goes deeper (8) but caps at 120,000 entries and stores no file contents.
- **Scoped filesystem access.** `workspace::list_dir` and
  `workspace::agents_path` canonicalise the requested path and reject anything
  outside the effective index roots, so the tree cannot browse the rest of the
  disk.
- **Input limits.** Launch arguments are trimmed and limited to 2,000
  characters; config previews refuse files above 4 MB; AGENTS.md writes refuse
  content above 2 MB.

## Workspace module

`workspace.rs` powers the Workspace page and deliberately has two different read
paths:

- **Tree browsing** is live and lazy. `list_dir(path)` canonicalises the
  directory, proves it sits under an effective root, then reads one level and
  returns folders before files. Nothing is cached in the backend; the frontend
  keeps expanded directories in memory.
- **Search** is served from a persisted name index (`workspace-index.json`).
  `scan(roots)` walks each root to depth 8, skipping hidden entries and the same
  junk directories as `indexf`, collecting names, kinds, sizes and mtimes only.
  It is capped at 120,000 entries and reports `truncated` when the cap is hit.
- `agents_path(folder)` resolves `<folder>/AGENTS.md` through the same
  containment check, then the frontend reuses `agents::read`/`agents::save`.
- Both `list_dir` and `agents_path` compare canonical paths with roots using
  separator-normalised, case-insensitive matching, which is correct for Windows
  paths regardless of how the user typed the root.

## AGENTS.md module

`agents.rs` exposes one list operation and per-file read/write/delete:

- Global targets come from each detected installation's resolved config home
  (`<config home>/AGENTS.md`), so the same rules follow the installation
  wherever its shim points.
- Project targets come from `agents_projects` plus pinned and recent folders.
  Adding a project only records the folder; the file itself is created on save.
- Every accepted path must be absolute, must not contain `..`, and must be named
  `AGENTS.md`. Anything else is rejected before touching the filesystem.
- Writes go through a temporary file and rename. An existing file is copied to
  `%APPDATA%\opencode-control-centre\agents-backups\` first.
- Deletes copy the file to `recycle\agents\` before removing it, so nothing is
  lost.

## Health engine

`health.rs` is a pure function over detected versions, index roots and the index
timestamp. It never mutates files. It returns `Diagnostic` values sorted by
severity:

```rust
pub struct Diagnostic {
    pub id: String,
    pub severity: String,        // error | warn | info
    pub title: String,
    pub detail: String,
    pub version_id: Option<String>,
    pub action: Option<String>,  // frontend page or built-in action
    pub action_label: Option<String>,
}
```

Actions are deliberately strings (`installations`, `open-config`, `skills`,
`projects`, `rescan-index`, `mcps`, `settings`, `agents`) so the frontend can
map them to navigation or IPC calls without a second schema.

## Frontend structure

- `state` in `app.js` is the single source of truth for rendered data.
- `refreshAll()` loads every backend slice in parallel with `Promise.all`.
- Pages are sections with `id="page-<name>"`; `goto(page)` toggles `.active`.
- Re-rendered lists use event delegation through `data-*` attributes.
- Shared visual primitives live in `ui.js` (`icon`, `toast`, `openModal`,
  `confirmDialog`, `copyText`).
- `styles.css` uses CSS custom properties for both themes and six accents.
  Components never hard-code colours outside the variable definitions.
- The command palette and shortcut sheet are rendered into dedicated roots
  (`#palette-root`, `#modal-root`) so they overlay any page.

## Adding a command

1. Write the function in the appropriate Rust module.
2. Annotate it with `#[tauri::command]`.
3. Register it in `tauri::generate_handler!` in `main.rs`.
4. Add a wrapper in `js/api.js` using **camelCase** argument keys.
5. Add UI wiring and, where the logic is pure, a unit test.

## Adding a health check

1. Add the computation to `health::analyze` or a small helper.
2. Use a stable `id`, the right severity and an actionable `action`.
3. Add a unit test using the `version(...)` fixture in `health.rs`.
4. If the action is new, handle it in `runHealthAction` in `app.js`.
