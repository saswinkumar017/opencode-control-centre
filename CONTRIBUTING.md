# Contributing to OpenCode Control Centre

Thanks for taking the time to contribute. This project is a small, deliberately
dependency-light Tauri app, so the contribution workflow is simple.

## Code of conduct

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Bugs and feature requests:** open an issue using one of the templates.
- **Security issues:** do **not** open a public issue. Follow [SECURITY.md](SECURITY.md).
- **Large changes:** open an issue first so we can agree on the approach before
  you spend time implementing it.

## Prerequisites

| Tool | Version |
| --- | --- |
| Node.js | 18 or newer |
| Rust | stable toolchain (`rustup default stable`) |
| Windows | WebView2 runtime (preinstalled on Windows 10/11) and MSVC Build Tools |
| Git | any recent version |

If `npx tauri` reports `cargo: not found`, add `%USERPROFILE%\.cargo\bin` to
`PATH`.

## Getting started

```bash
npm install
npm run dev          # tauri dev
npm run test         # cargo test
npm run check        # JS syntax check
```

The frontend is plain HTML/CSS/ES modules in `src/`. There is no bundler: the
Tauri webview loads `src/index.html` directly. The Rust backend lives in
`src-tauri/src/`.

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/index.html` | Application shell and all page markup |
| `src/styles.css` | Design system, themes and component styles |
| `src/js/app.js` | UI state, rendering and wiring for every page |
| `src/js/api.js` | Thin wrapper around Tauri `invoke` commands |
| `src/js/ui.js` | Shared helpers: escaping, icons, toasts, modals |
| `src-tauri/src/detect.rs` | PATH shim detection and config-home resolution |
| `src-tauri/src/configf.rs` | Config reads/writes, MCP matrix, backups |
| `src-tauri/src/agents.rs` | Global and project AGENTS.md management |
| `src-tauri/src/indexf.rs` | Folder index and fuzzy search |
| `src-tauri/src/health.rs` | Action-oriented diagnostics engine |
| `src-tauri/src/launch.rs` | Terminal / OpenCode launch helpers |
| `src-tauri/src/store.rs` | Local store, settings, pins and recents |

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Coding guidelines

### Rust

- Run `cargo fmt` and `cargo clippy --all-targets`.
- Keep pure logic in small functions and add unit tests next to it (`#[cfg(test)]`).
- Commands exposed to the frontend use `snake_case` names and **camelCase
  parameter names on the JS side** (Tauri converts them automatically).
- Never write to an `opencode.json` without calling the existing
  backup-before-write helpers.
- All platform-specific code must stay behind `#[cfg(windows)]` or an
  equivalent guard.

### Frontend

- Keep it dependency-free: no frameworks, no build step.
- Escape every untrusted value with `esc()` before inserting HTML.
- Prefer event delegation (`data-*` attributes) for lists that are re-rendered.
- New UI must work in both themes and respect `prefers-reduced-motion`.
- Keyboard accessibility: interactive elements need visible focus and an
  accessible label.

## Tests

```bash
npm run test                       # Rust unit tests
npm run check                      # parse all frontend ES modules
cargo clippy --all-targets -- -D warnings
```

Add a test for every bug fix that can be expressed as pure logic (parsing,
sanitising, scoring, diffing, validation). UI behaviour is manually verified.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/):
  `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `ci:`.
- Keep commits focused on one concern.
- In a pull request, describe the problem, the solution, and how you tested it.
- Include a screenshot or short recording for visible UI changes.
- Do not commit generated output (`dist/`, `node_modules/`, `src-tauri/target/`).

## Release process (maintainers)

1. Update the version in `package.json`, `package-lock.json`,
   `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Move the `Unreleased` entries in `CHANGELOG.md` under the new version.
3. Run the full check suite.
4. Tag the commit: `git tag vX.Y.Z`.
5. Build the installer with `npm run build` and attach it to the release.
