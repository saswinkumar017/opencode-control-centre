# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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
