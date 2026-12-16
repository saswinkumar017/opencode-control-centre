# OpenCode Control Centre

A fast, lightweight desktop control panel for **every OpenCode installation on
your machine**. Built with **Tauri 2 + Rust** and a dependency-free vanilla
frontend: a native webview, no bundled Chromium, no Electron overhead.

> Search any project folder, launch any OpenCode version into it, and manage
> MCP servers, skills and config backups across isolated installations from one
> keyboard-first window.

## Why this exists

Opening OpenCode in a deeply nested project usually means: File Manager → drive
→ `Projects` → `exp` → `client` → `feature-branch` → the folder → start
OpenCode. Repeat for every project. If you also run multiple isolated OpenCode
installations (for example `opencode`, `opencode-omo` and `opencode-v2`), each
one has its own MCP servers, skills and config file, which makes the routine
worse.

OpenCode Control Centre solves that:

- **Folder search** — indexes the roots you choose, detects projects via `.git`,
  `package.json`, `Cargo.toml` and similar markers, and provides fuzzy search,
  pins, recents and keyboard-first launching.
- **Per-installation targeting** — adding an MCP server or skill asks exactly
  which detected installations should receive it, never all-or-nothing.
- **Add MCP from a GitHub link** — paste a repository URL and the app detects a
  runnable setup from the README, `package.json` or `pyproject.toml`, then
  prefills name, kind (local command or remote URL) and target installations.
  Manual creation still works exactly as before.
- **One place for every config** — a matrix of MCP servers and skills across all
  installations, with backup-before-every-write. Turning an MCP off deletes its
  entry from that installation's config instead of leaving a disabled stub.
- **Health** — an action-oriented audit of config files, skill links,
  index roots, MCP drift, AGENTS.md size and backups.
- **AGENTS.md management** — create and edit global instruction files per
  installation and project-level files for any folder, with templates and
  automatic backups. Files also open directly from the Projects tree.
- **Folder tree and indexed file search** — a normal hierarchical tree limited
  to the folders added to the index, plus fast name search across every indexed
  file and folder.
- **Zero hardcoded installs** — installations are discovered by scanning `PATH`
  for `opencode*` shims and reading the shim to learn its isolated config home.

## Features

| Area | What you get |
| --- | --- |
| **Dashboard** | Launcher: frequent folders, recent sessions and pinned projects, each opening straight into an installation, plus live stats |
| **Projects** | Lazy hierarchical tree over every added index root — every folder row launches directly (▶ default, ▾ pick an installation) or pins to the Dashboard — plus indexed fuzzy search across file and folder names, in-tree AGENTS.md editing, new folder, reveal/copy actions, root management |
| **Installations** | Auto-detected cards with version and exact config status, binary/config paths with copy, launch arguments, MCP coverage and skill counts; default selection, rename, raw JSON editor with Format/Validate/Wrap |
| **Models** | The model catalog of a chosen installation, read from `opencode models` itself — provider, context window, max output, cost and status, filterable by provider and text, with a **Refresh** button that re-reads the catalog from models.dev |
| **AGENTS.md** | Global instruction files per installation and project-level files for any folder; create, edit, template, delete (recoverable) and browse automatic backups |
| **Health** | Config validity, shared config homes, missing shared skill folders, local skills without `SKILL.md`, missing roots, stale index, MCP drift, AGENTS.md size and backup usage — each finding has a direct action, and the report can be copied |
| **MCP Servers** | Matrix across installations: toggle per cell (off removes the entry from that config), copy a definition into other installations, edit raw JSON, add local/remote servers manually or from a GitHub repo link, remove |
| **Skills** | Local vs shared skill matrix, install/copy per installation, import a folder, create from a template, preview `SKILL.md`, unlink shared folders, recoverable removal |
| **Backups** | Timestamped backup before every write (last 30 per installation), restore in one click, and a diff view against the current config |
| **Updates** | One **Check for updates** button in Settings → Updates checks the latest stable GitHub Release; if a newer stable version exists, that click downloads, verifies the updater signature, installs and relaunches. No background checks or automatic restarts, stable channel only |
| **Settings** | Dark / Light / System theme, six accent colours, terminal selection, default installation, close-to-tray, global shortcut, auto-reindex, launch-argument defaults, settings export, stable update check |
| **Command palette** | `Ctrl+Shift+P` for every action, `Ctrl+P` for folders, `?` for the full shortcut sheet |
| **Tray & shortcut** | Lives in the system tray, toggles with `Ctrl+Shift+Space`, left-click toggles the window |

## Screenshots

Screenshots are intentionally not checked in yet. Run the app and take a look —
the UI adapts to both themes and six accents.

## Install (Windows)

1. Download the latest `OpenCode Control Centre_<version>_x64-setup.exe` from
   the [Releases page](https://github.com/saswinkumar017/opencode-control-centre/releases).
2. Run it. The installer is **not code-signed**, so SmartScreen may warn —
   click **More info → Run anyway**. Verify the download against the attached
   `SHA256SUMS.txt` (`Get-FileHash .\OpenCode*setup.exe -Algorithm SHA256`).
3. Launch it from the Start menu. Per-user install, no admin rights needed.
   Requirements: Windows 10 (1809+) or 11 x64, plus the WebView2 runtime
   (the installer fetches it if missing; current Windows installs include it).

Works with zero OpenCode installations — the first run guides you. **Upgrading
from v1.3.0 or earlier needs a one-time manual install:** those versions do not
contain the built-in updater, so download and run the latest installer manually
once. Starting with v1.4.0, open **Settings → Updates** and click **Check for
updates**: if a newer stable release exists, that single click downloads it,
verifies the updater signature, installs it and relaunches the app. Checks never
run automatically in the background, and nothing downloads, installs or
restarts unless you click the button. Equal versions show **Up to date**;
prereleases and downgrades are refused. Development Pre-releases are unsigned
and ignored by the stable updater. Updates replace only the app binaries; your
data in `%APPDATA%\opencode-control-centre` is preserved. Uninstall from
Settings → Apps; that folder is kept unless you delete it yourself.

## Quick start

### Prerequisites

- Windows 10 or 11 (primary target; macOS has partial launch support, Linux is
  untested)
- [Node.js](https://nodejs.org/) 18+
- [Rust](https://rustup.rs/) stable toolchain
- MSVC Build Tools and the WebView2 runtime (both usually present on Windows
  development machines)

### Run from source

```bash
npm install
npm run dev
```

If `npx tauri` reports `cargo: not found`, add `%USERPROFILE%\.cargo\bin` to
your `PATH` and reopen the terminal.

### Build

```bash
npm run build        # NSIS installer
npm run build:exe    # optimized executable only (no bundle tooling/network)
```

The portable packaging script is also available:

```powershell
./package.ps1
```

Release builds sign updater artifacts with the `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` repository secrets (never commit or print
the private key or password). For a local unsigned installer use
`npx tauri build --no-sign`. A pushed `vX.Y.Z` tag that matches the version in
all manifests builds a **draft** stable GitHub Release with the signed installer,
`.sig`, `latest.json` and `SHA256SUMS.txt`; publishing that draft stays manual.
Every push to `main` publishes an unsigned development Pre-release with the
installer and `SHA256SUMS.txt`; the stable updater ignores Pre-releases.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` or `/` | Focus folder search |
| `Ctrl+P` | Folder palette |
| `Ctrl+Shift+P` | Command palette |
| `Enter` | Launch the selected folder in the default installation |
| `Ctrl+1…9` | Launch the selected folder in installation 1…9 |
| `Alt+1…9` | Jump to Dashboard, Projects, Installations, Models, AGENTS, Health, MCP, Skills, Settings |
| `↑` / `↓` | Move through results or palette items |
| `?` | Keyboard shortcut sheet |
| `Esc` | Close a dialog or the palette |

## How detection works

1. The backend scans the directories on `PATH` for `opencode*` shims
   (`.cmd`, `.bat`, `.ps1`, `.exe` or an extensionless shim).
2. It reads the shim as text and extracts assignments such as
   `$env:XDG_CONFIG_HOME`, `$env:OPENCODE_CONFIG_DIR`, `set "ROOT=..."` and
   PowerShell variables, expanding references between them.
3. The resolved config home is inspected: `opencode.json` is parsed, the MCP
   layout is detected (`mcp` for v1, `mcp.servers` for v2), and local/shared
   skills are counted.
4. Nothing is hardcoded to a specific machine. Rename an installation, add
   another shim, or move a config home — the next rescan picks it up.

## Data and privacy

Everything is local. Network requests happen only when you explicitly trigger
them (for example **Check for updates** or adding an MCP server from a GitHub
link); there is no telemetry and there are no accounts.

| What | Where |
| --- | --- |
| App data | `%APPDATA%\opencode-control-centre\` |
| Settings, pins, recents, launch args | `store.json` |
| Folder index cache | `index.json` |
| Workspace file index cache | `workspace-index.json` |
| Config backups | `backups\<installation>\opencode-<timestamp>.json` |
| AGENTS.md backups | `agents-backups\` |
| Recoverable removals | `recycle\` |
| Generated shortcuts | `launchers\` |

Every config mutation creates a backup first. Backups are pruned to 30 per
installation.

The updater keeps downloaded bytes in memory until the Tauri minisign signature
verifies. Only then does the bundled Tauri updater stage a temporary installer
in the system temp folder and launch the per-user NSIS installer (which updates
the app under `%LOCALAPPDATA%\OpenCode Control Centre`). It never reads or
writes `store.json`, backups, indexes, pins or agentmemory data; NSIS update
mode leaves the data folder untouched.

## Project structure

```text
src/
  index.html          application shell and page markup
  styles.css          design system, themes and components
  theme-init.js       pre-paint theme restore
  assets/logo.svg     app mark (also the favicon)
  js/app.js           application state, rendering and wiring
  js/api.js           typed wrapper around Tauri invoke
  js/ui.js            escaping, icons, toasts, modals, dialogs
src-tauri/src/
  main.rs             commands, tray, window, global shortcut
  detect.rs           PATH shim detection and config analysis
  configf.rs          config mutations, MCP/skills, backups
  agents.rs           global and project AGENTS.md management
  indexf.rs           folder index and fuzzy search
  workspace.rs        folder tree and file/folder name index
  models.rs           model catalog read from the installation CLI
  health.rs           diagnostics engine
  launch.rs           OpenCode and terminal launching
  updater.rs          stable update check, verified download and install
  store.rs            local store and settings
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data flow, safety
invariants and extension guide.

## Development

```bash
npm run check        # syntax-check the frontend ES modules
npm run test         # Rust unit tests
npm run format       # cargo fmt
npm run lint         # cargo clippy -D warnings
```

The frontend has no bundler: edit the files in `src/` and the Tauri webview
reloads them. Rust changes require a restart of `npm run dev`.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md) first. For security issues, follow
[SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

[MIT](LICENSE) © 2026 Aswin Kumar S
