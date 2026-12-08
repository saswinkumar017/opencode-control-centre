# Memory surfaces compared

Three Memory surfaces, read from source:

- **Default viewer** - the single-file viewer shipped with agentmemory
  (`dist/viewer/index.html`): a light, editorial UI with its own palette,
  glossary and a "How to read this viewer" section.
- **Old Memory page** - the Control Centre Memory page before this
  enhancement (`git show 92175d7:src/js/memory.js`, its `#page-memory` markup
  and CSS).
- **New Memory page** - the working tree after the four slices in this
  mission.

| Criterion | Default viewer | Old Memory page | New Memory page |
|---|---|---|---|
| Navigation / IA | 6 flat tabs (Memories, Lessons, Sessions, Graph, Activity, Health) plus glossary; one coherent shell | 6 tabs + a page-level scope select; Overview is a count wall with four duplicated mini-lists | 6 tabs, same jobs, but Overview is attention-first and links into the other tabs; no duplicated lists |
| Scoping | Not a first-class model; reads whatever the service returns | `all / project / legacy / global` select with a one-line note; long keys truncate and the mode is not shown elsewhere | Same four modes, plus a mode chip, full owner readout outside the select, and persisted scope |
| Classification / provenance | Owner shown per record where the viewer decides to; global/legacy not distinguished as separate datasets | Owner only in some detail panes; aggregate rows mixed owners invisibly | Owner chip on every aggregate row (`shared`, `unattributed`, or the key); detail keeps project/origin/session/observations; source-observation chips resolve when loaded and explain when not |
| Search | Viewer-local search over the loaded page | Full-page takeover: hides the active tab, grouped by kind, no keyboard result navigation | Results sit above the still-visible tab; grouped by kind; scoped header; ↓/↑/Home/End across groups; Esc returns to the field; Enter opens the record |
| Readability / density | Editorial, very large headings, glossary clutter; light-only palette | Dense but small meta text; `--faint` at 10.5 px; 98 px list rows | Same density, but stacks collapse near-duplicate lessons; attention card leads with real signals; contrast failures are documented rather than assumed |
| Keyboard / accessibility | Basic tab order in the viewer | Tabs support arrows; rows are plain buttons; focus lost after every list re-render; search results unreachable by arrow keys | Roving tabindex on rows, arrow navigation restored after re-render, `aria-live` status region, Escape/Enter semantics, reduced-motion rule already global |
| Failure handling | Viewer shows its own connection errors | Typed error copy (offline, timeout, no secret, unauthorized, disabled), last-good snapshot banner, per-view warnings | Unchanged and preserved; failure matrix documented per state |
| Empty / sparse states | Generic empty screens | Per-view empty copy that names the scope | Same, with the store-wide vs scoped distinction made explicit |
| Safety | No secret handling (runs inside the service's own process) | Secret stays in Rust; all agentmemory text escaped; loopback only; confirmations before writes | Unchanged |

## What the new page still lacks

- A true cross-project sharing/borrowing flow. The backend supports a global
  write or a copy, not a reference; the UI now states that instead of faking it.
- Visual theme verification. Contrast is measured from the tokens, but the
  light theme and the six accents have not been inspected by a sighted check.
- Live offline/unauthorized states in the Memory UI; they remain
  source-verified only.
- Editing a memory in place (the backend has no update endpoint).
- A resolved link for every provenance ID: source observations that are not
  loaded say so, but they cannot be opened from the memory alone.

## Verdict

- **Default viewer:** best as a standalone browsing/replay tool with a unified
  graph and health screen; weakest at scoping, provenance classification and
  integration with the host app.
- **Old Memory page:** honest and safe, with real per-view states, but it made
  the user decode the scope, mixed owners in aggregate lists, and turned the
  page into a wall of lessons and counts.
- **New Memory page:** clearly better for orientation (attention first), scope
  clarity, classification, lesson noise and keyboard search; still behind the
  viewer on graph exploration and session replay, both of which need backend
  actions the Control Centre does not expose.
