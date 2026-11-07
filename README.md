# OpenCode Control Centre

A fast, lightweight desktop control panel for **every OpenCode installation on your machine**.
Built with **Tauri 2 + Rust** — native webview, no bundled Chromium, no Electron overhead.

## The problem it solves

Opening OpenCode in a deeply nested project folder means: File Manager → drive → `Projects` →
`exp` → `client` → `feature-branch` → finally the folder, then start opencode, repeat for every
project. If you run **multiple isolated OpenCode installations** (e.g. plain `opencode` v1,
`opencode-omo`, `opencode-v2`), each with its own MCP servers and skills, it gets worse:

- **Folder searching** — this app indexes every folder under your chosen roots (projects are
  auto-detected via `.git`, `package.json`, `Cargo.toml`, …) with fuzzy search, pinned folders,
  keyboard-first launch (`Ctrl+K`, arrows, `Enter`, `Ctrl+1..9`).
- **Scattered MCP config** — each installation stores MCP servers in its own `opencode.json`
  (v1 stores them under `mcp`, v2 under `mcp.servers`). The MCP matrix shows every server across
  every installation and lets you toggle, install-copy, edit or remove **per installation**,
  with an automatic timestamped backup before every single write.
- **Scattered skills** — Local skills (copied per installation) vs Shared skills (linked folders
  from each config). Add new skills per installation, create new ones from a template, import a
  folder, or preview any SKILL.md — all in one matrix.
- **Custom targeting** — every add/create flow asks exactly *which installations* get it:
  all, or just v2 / omo / plain+omo — your decision, per action.

**Nothing is hardcoded.** Installations are discovered by scanning `PATH` for `opencode*`
shims (cmd / bat / ps1 / exe), parsing the shim to learn its isolated config home (XDG /
`OPENCODE_*` vars), and reading its config. Your friend installs this and it just works —
their own shims are detected automatically. Installations can be renamed, re-pointed and the
list is re-scannable in one click.

## Features

| Area | What you get |
| --- | --- |
| **Dashboard** | Quick launch hero search (fuzzy, keyboard-driven), pinned projects, recent sessions, live stats |
| **Projects** | Indexed folder browser, pin/unpin, per-version launch chips, copy path, desktop shortcut generator, index root management |
| **Installations** | Auto-detected cards: version, binary, config health, MCP/skills usage bars, copy binary path, backup, edit raw JSON, set default |
| **MCP Servers** | Matrix across installations — toggle enable, install-copy from another installation, edit raw JSON per installation, add new (local command or remote URL) with per-installation targeting, remove |
| **Skills** | Matrix of local vs shared skills, per-installation install/copy, import folder, create from template, preview SKILL.md, unlink shared folders per-installation, remove with recoverable recycle folder |
| **Backups** | Every config write auto-creates a timestamped backup (keeps last 30 per installation), restore with one click |
| **Settings** | Dark / Light / System theme, 6 accent colours, terminal choice (Auto / Windows Terminal / PowerShell / cmd), default installation, close-to-tray, global shortcut (`Ctrl+Shift+Space`), auto-reindex |
| **Tray & shortcut** | Lives in the system tray, toggles with `Ctrl+Shift+Space`, left-click tray toggles the window |

## Performance & resource footprint

- Native WebView2 (no Chromium bundled) — typically **< 60 MB RAM** at idle
- Rust backend, folder index cached on disk (`index.json`) — instant search, background reindex
- No background daemons, no telemetry, no network calls — 100% local
- Release binary built with LTO, `panic=abort`, stripped symbols

## Build

```bash
npm install
npx tauri build          # full bundle (MSI/NSIS — requires network access to the Tauri bundle tooling)
npx tauri build --no-bundle   # just the optimized exe
```

Requires: Node.js 18+, Rust (stable), MSVC Build Tools on Windows.
If `npx tauri` reports `cargo ... not found`, add `%USERPROFILE%\.cargo\bin` to your PATH.

## Data locations

| What | Where |
| --- | --- |
| App data | `%APPDATA%\opencode-control-centre\` (store.json, backups/, recycle/, index.json) |
| Installations | wherever your `opencode*` shims live on `PATH` (auto-detected) |
| Config backups | `%APPDATA%\opencode-control-centre\backups\<installation>\opencode-<timestamp>.json` |

## License

MIT
