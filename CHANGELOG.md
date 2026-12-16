# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.4.0] - 2026-12-16

### Added

- **One-click stable updates**: Settings → Updates adds a single **Check for
  updates** button. Clicking it checks the latest published stable GitHub
  Release; if a newer stable version exists, that same click downloads the
  installer, verifies its Tauri minisign signature, installs it and relaunches
  the app. If already current it shows **Up to date**; failures show the cause
  and a next step and never claim up to date. Nothing checks at startup or in
  the background, and nothing downloads, installs or restarts without the
  click. Prereleases are refused, downgrades are refused, and equal versions
  report up to date without reinstalling.
- **Signed stable release pipeline and unsigned development Pre-releases**:
  `.github/workflows/release.yml` now builds a signed stable tag `vX.Y.Z` (only
  when the tag matches `package.json`, `Cargo.toml`, `Cargo.lock` and
  `tauri.conf.json` and release notes exist) into a **draft** release with the
  installer, `.sig`, `latest.json` and `SHA256SUMS.txt`; publishing stays
  manual. Every push to `main` publishes an unsigned development Pre-release
  with the installer and `SHA256SUMS.txt`. The stable updater ignores
  Pre-releases.
- Release notes in the Updates card are rendered as truncated plain text with a
  release page link, never HTML.

### Changed

- Release notes and README explain that **v1.3.0 has no built-in updater and
  requires a one-time manual install of v1.4.0**; later stable versions can use
  the in-app updater button.
- The updater path is isolated from local data: downloaded bytes stay in memory
  until the Tauri minisign signature verifies, and the NSIS update mode
  replaces only app binaries, leaving `store.json`, backups, indexes, pins and
  agentmemory data untouched.

### Security

- Update downloads require HTTPS GitHub release-download URLs and fail closed
  on missing or invalid signatures and timestamp/version mismatches. The public
  key is committed in `tauri.conf.json`; the private key and password live only
  in GitHub repository secrets. CSP, `currentUser` install mode, capabilities
  and the custom NSIS template are unchanged.

## [1.3.0] - 2026-12-11

### Added

- **Create MCP servers from a GitHub link**: the Add MCP dialog accepts a
  repository URL and detects a runnable setup, prefilling name, kind and target
  fields. Detection looks for a hosted endpoint in the README, an npm package
  with a `bin` entry in `package.json`, or a Python console script in
  `pyproject.toml`; a name-only fallback keeps manual entry available. Live
  checks include `firecrawl/firecrawl-mcp-server` (hosted
  `https://mcp.firecrawl.dev/v2/mcp`) and `d4vinci/Scrapling`
  (`scrapling-mcp` from `pyproject.toml`).
- Backend test covering GitHub-detected entries through the same
  `list_mcps_from_versions` path the matrix uses.
- **Create new folders from the folder tree**: a "New folder" action in the
  Projects tree and the folder detail panel opens a small dialog (parent path +
  name, Enter to confirm), creates the folder inside the selected root and
  refreshes the tree, selects it and re-indexes search. The backend rejects
  names with illegal characters, duplicates and anything outside a configured
  root.
- **Editor essentials in every editor**: JSON editors (raw `opencode.json`,
  per-MCP entry) get a toolbar with **Format** (2-space pretty-print), **Validate**
  and **Wrap**, live JSON validation in the status area, and soft wrap by
  default so long sentences no longer scroll off to the right. Markdown
  editors (AGENTS.md, skill body) get the same **Wrap** toggle.
- **Model catalog page**: a new **Models** page lists what an installation can
  actually run. It shells out to the installation itself (`opencode models`,
  with `--refresh` on demand) so the list is never hardcoded, shows the model
  name, provider, context window, max output, cost and status, and can be
  filtered by provider and text. **Refresh** re-reads the catalog from
  models.dev for the selected installation. The backend negotiates with the
  CLI: 1.x installations answer `--verbose` (names, limits and costs), 2.x
  installations reject that flag and are read again without it.
- **UI review**: `docs/UI-REVIEW.md` documents 34 findings (alignment,
  overflow, wording, redundancy, editors); the blockers and majors are fixed
  below.
- **UX review**: `docs/UX-REVIEW.md` documents 29 findings focused on the
  launch path; every finding is fixed (see the resolution log in that file).
- **Memory workspace overhaul**: the Memory page is now attention-first
  (problems, capture backlog and unattributed/shared totals lead the Overview,
  with one merged "Recently changed" list instead of four mini-lists), scope is
  a persistent mode bar with a mode chip and full owner readout, aggregate rows
  and search results carry owner chips (`shared`, `unattributed`, or the
  project key), near-duplicate lessons collapse into expandable stacks, search
  results keep the active tab visible with full keyboard navigation, and list
  rows use roving tabindex with focus restored after re-renders. At narrow
  widths the split becomes list → detail instead of two scrolling panes.
- **Project links to agentmemory**: a project managed on the AGENTS.md page can
  be explicitly linked to agentmemory with a managed, versioned block in its
  `AGENTS.md` (previewed diff, backup before writing, removable without
  touching user text). Unlinking never deletes memory.

### Changed

- **Launching is now one click**: every folder row in the Projects tree has a
  ▶ button (default installation) and a ▾ button that opens an "Open in…"
  chooser with a chip per installation, plus a ☆ to pin the folder to the
  Dashboard. The detail panel (name, launch chips, actions) moved **above** the
  tree, the default installation is marked on its chip, and Enter opens a folder
  while Ctrl+Enter launches it.
- **The tree is keyboard-usable**: `role="tree"` / `role="treeitem"` with
  `aria-level`, `aria-expanded` and `aria-selected`, ↑/↓ navigation, and focus
  is restored after every re-render.

- **The app opens maximized**: on startup the main window is maximized to fill
  the monitor as a normal decorated window — not a small floating window and
  not borderless fullscreen.
- **Model catalog pagination**: large catalogs are paged (25 / 50 / 100 rows or
  All), with Previous / Next controls, a `page / pages` indicator and a
  `1–50 of 386` range label. Changing a filter, installation or page size
  resets to page 1.
- **No more false "free" model labels**: the 2.x CLI does not report pricing, so
  every model with an unknown price was labelled "free" — including paid
  OpenRouter models. Costs are now a tri-state: reported free (`free`), reported
  price, or **unknown (`–`)**. OpenRouter's explicit `:free` suffix is still
  recognised as free, and cost parsing accepts numeric strings.
- **Dashboard rebuilt as a launchpad**: the rhetorical hero, the four big stat
  cards and the three duplicated folder columns are gone. One search field now
  launches straight from the Dashboard (type a folder name, ↑/↓ to pick, Enter
  to open); `Ctrl+K` / `/` focus it. Below it sit a compact **Frequent** chip
  strip (top 5 by launch count), and two clean lists — **Recent** and
  **Pinned** — with compact pinned rows and a one-line status strip.
- **Projects owns the hierarchy**: the tree that lived on the Workspace page
  now lives on Projects next to the indexed search, with roots added from the
  tree header and removed per root. The duplicate "Roots" card is gone.
- **The Workspace page is removed**: its tree, its indexed file/folder search and
  its AGENTS.md actions moved to Projects; the command palette, the keyboard
  sheet and the `Alt+1…9` page list were updated.
- **Settings fits one screen**: the folder-indexing card moved to Projects, the
  About card became a one-line strip, rows are 44px and a jump bar links the
  four cards.
- **One control height per row**: buttons are 36px (32px small), the search box
  36px, the status pill 34px, card-header chips 24px and icon buttons 30px, so
  titles sit on the same baseline.
- **Copy and alignment pass**: page subtitles are one line, helper text and
  placeholders are shorter, status labels drop redundant words
  (`v1.19.5 · healthy`, `isolated`, `None`), and the MCP footer no longer talks
  about a "union". Installations metadata values, progress bars and action links
  share fixed columns so paths, counts and buttons line up across cards; the
  Add MCP inputs and Detect button match heights. Health and AGENTS messages
  are one line each; Settings labels no longer wrap (`Terminal / Shell`) and
  rows use a fixed 44px height with the control right-aligned; matrix cells,
  Health findings and AGENTS statuses are vertically centred.
- **One wording for the backup promise**: "A timestamped backup is created
  before writing." everywhere, and the backup diff helper no longer describes a
  side-by-side view that does not exist.
- **Turning an MCP off now removes it completely** from that installation's
  config instead of writing a disabled stub. Disabled entries left by older
  builds are removed at startup; enabling a missing server restores the
  definition from another installation that still has it.
- **Installations page refresh**: larger initials avatars, icon-labelled
  metadata rows with aligned columns, a filled star for the default
  installation, and bottom-aligned card actions. Cards keep their natural
  height instead of being stretched to match their neighbour.
- The MCP matrix now re-renders after a toggle so restored/removed cells update
  immediately.
- **Installations honesty pass**: the card status now says exactly what is
  known (`config readable`, `no config file`, `config unreadable`) instead of
  "healthy"; the decorative skills bar (2% per skill, capped) is replaced by a
  count, while the MCP bar shows the real enabled/total ratio; paths wrap and
  offer copy; metadata meets an 11px floor; and jargon rows read "Config set"
  and "Launch args".

### Fixed

- In-app GitHub detection was blocked by the Tauri CSP (`connect-src 'self'`);
  `api.github.com` and `raw.githubusercontent.com` are now allowed.
- Version probing of `.cmd`/`.bat` shims with spaces in their path failed
  (`cmd /c` re-quoting), which showed a command error instead of the version on
  the Installations page. Version strings already prefixed with `v` are no
  longer shown as `vv…`.
- The Memory sidebar badge could disagree with the active scope (it showed the
  scoped count while the page showed store-wide totals); it now always shows
  the store-wide count, and scoped totals are labelled as store-wide where
  they appear.

## [1.2.0] - 2026-11-08

### Added

- **Dashboard workspace explorer**: the flat project-result list is replaced by
  a real file-explorer layout with a lazy folder tree on the left and a launch
  panel on the right. Selecting a folder enables one-click launch buttons for
  every detected installation, with `Ctrl+1…9` shortcuts and reveal/copy
  actions.
- **Workspace page** with a normal hierarchical file tree over the folders added
  to the index. Directories load lazily, folders sort before files, and the
  backend rejects any path that canonicalises outside a configured workspace
  root.
- **Indexed workspace search** across file and folder names inside those roots.
  The persisted index (`workspace-index.json`) stores names and metadata only,
  skips junk/hidden directories, and caps entries so large drives stay fast.
- **In-tree AGENTS.md editing**: selecting a folder (or an `AGENTS.md` file)
  opens the existing editor, with the same backup-before-save behaviour.
- Workspace navigation entry, badge, command-palette actions and `Alt+3`
  shortcut; the other page shortcuts shift accordingly.
- Unit tests for tree containment, folder listing order, index scanning, search
  ranking, AGENTS.md path resolution and stats (37 tests total).

### Changed

- Adding or removing an index root now rebuilds both the folder index and the
  workspace file index.

## [1.1.0] - 2026-11-08

### Added

- **AGENTS.md management** for both levels OpenCode supports: a global
  instruction file per installation (`<config home>/AGENTS.md`) and a project
  file for any chosen folder (`<project>/AGENTS.md`). Create, edit, apply a
  starter template, reveal, and delete recoverably; every save copies the
  previous version to `agents-backups\` first.
- **Health page** with an action-oriented diagnostics engine. It audits every
  installation for missing or invalid configs, shared config homes, missing
  shared skill folders, local skill folders without `SKILL.md`, missing index
  roots, stale folder indexes, MCP drift, backup inventory, missing global
  AGENTS.md files and oversized instruction files (> 64 KB). Each finding
  carries a direct fix/navigation action, and the whole report can be copied to
  the clipboard.
- **Command palette** (`Ctrl+Shift+P`) covering navigation, scanning, backups,
  AGENTS.md creation, MCP/skill creation, folder shortcuts, settings export and
  theme switching. `Ctrl+P` opens a folder-search palette; typing `>` switches
  to actions.
- **Keyboard shortcut sheet** (`?`), plus `Alt+1..8` navigation and `/` to focus
  the folder search.
- **Per-installation launch arguments**: save extra CLI flags per installation
  and have them appended automatically on every launch from the app.
- **Backup diff**: compare any timestamped backup with the current
  `opencode.json` before restoring it.
- **Health badge** in the sidebar and a compact health score on the Health page.
- **Unit tests** for detection parsing, config layouts, name sanitising, index
  search/scanning, backup id validation, health analysis, AGENTS.md path
  validation/backups and store defaults (31 tests).
- **Open-source project files**: MIT license, contributing guide, code of
  conduct, security policy, architecture notes, issue/PR templates, Dependabot
  and a GitHub Actions CI workflow.

### Changed

- The dark theme now uses pure midnight black (`#000000`) surfaces with neutral
  white-alpha borders, including the native Tauri window background, instead of
  the previous blue-tinted slate palette.
- `sanitize_token` now preserves word boundaries for all non-alphanumeric
  characters instead of dropping them, producing readable, collision-resistant
  folder names.
- The status bar refresh action now also re-runs health checks.
- README rewritten with setup, architecture, data-location and contribution
  guidance.

### Fixed

- Backup preview/restore rejects path traversal and nested paths.
- Launch arguments are validated (max 2000 characters) and stored separately
  from OpenCode's own configuration.

## [1.0.0] - 2026-10-01

### Added

- Initial release: dynamic PATH detection of `opencode*` shims, isolated config
  home resolution, fuzzy folder index with pins and recents, per-installation
  MCP and skill matrices, automatic backup-before-write, tray integration,
  global shortcut, themes, accent colours and desktop shortcut generation.
