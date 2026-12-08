# Memory workspace - enhancement report

Mission: turn the Memory page from a working data viewer into a first-class
memory workspace without regressing the host app. This report records what was
verified, what was decided, and what remains unproven.

## 1. What contradicted the brief

- **Viewport range.** The brief asks for 320-480 px. The desktop shell has a
  1060 px minimum window width, so those widths cannot be reached in the app;
  they are audited statically against the CSS only. The 760 px media query
  never fires in the desktop shell.
- **Sharing/reuse.** The brief asks to test sharing and borrowing. The backend
  has no reference or bookmark API and no move/update endpoint; the honest
  options are a global write or a copy. The UI does not pretend otherwise.
- **Default viewer.** It is not a dark terminal UI; it is a light editorial
  viewer with a glossary. Its palette and tab list were not copied.
- **Real data.** The store is sparse and skewed: a handful of memories, a
  lesson list dominated by one UUID owner, and demo sessions. The design was
  made for that reality, not an imaginary rich dataset.
- **MCP bridge.** The standalone bridge drops `project` on several read and
  delete calls even though the live schema requires it. The Control Centre's
  Rust proxy remains the reliable path (recorded in `docs/memory-discovery.md`).
- **Facets.** Project facets omit the legacy and global buckets; their totals
  are read from the scoped list endpoints instead.
- **Store-wide vs scoped counts.** The Overview's snapshot is store-wide while
  the tabs are scoped; the page now says so explicitly instead of showing two
  contradictory numbers.

## 2. Final information architecture

| Destination | Job | Why it exists |
|---|---|---|
| Overview | "Is memory working, and what needs attention?" | Leads with real attention signals (problems, capture backlog, vector backfill, unattributed/shared totals), then counts, then one merged "Recently changed" list. The four duplicated mini-lists were removed. |
| Memories | Find, read, correct a stored memory | Full record detail (content, concepts, files, sessions, supersedes, related, observations, origin) and confirmed forget. |
| Lessons | Read and manage distilled rules | Near-duplicate lessons collapse into expandable stacks; every member stays reachable and selectable. |
| Sessions | Trace where records came from | Session summary, observations, decisions, files; the provenance backbone. |
| Graph (Links) | Read the graph without a canvas | Text-first node list, relations, raw properties. |
| Activity | Audit what changed | Read-only audit trail with filters and details. |

A persistent **scope bar** sits above all six: picker, mode chip (`ADMIN READ`,
`PROJECT`, `LEGACY`, `SHARED`), full owner readout, and the mode explanation.

## 3. Scope and classification model

- Modes: `all` (admin read, `*`), `project` (owner key), `legacy`
  (`__legacy__`), `global` (`__global__`).
- Project keys are normalized exactly like the backend (trim, `\` to `/`,
  collapse separators preserving UNC, lowercase drive letter, strip trailing
  separator, lowercase).
- Aggregate rows carry an owner chip: the project key, `shared` for global, or
  `unattributed` for legacy. Legacy is never merged into a project.
- The scope note states that project reads include explicitly global records
  and never unattributed ones.
- ID-addressed mutations use the record's own owner, never the view scope.
- The sidebar badge is store-wide always; it can no longer disagree with the
  scope selector.

## 4. State persistence

| State | Persists across reload? | Notes |
|---|---|---|
| Scope (mode + key) | yes | `localStorage["occ.memory.scope"]` |
| Active tab | no | resets to Overview on start |
| Page size, filters, sort | no | per session |
| Search query/results | no | cleared on tab change |
| Selected record / detail open | no | per session |
| Lesson stack expansion | no | per session |
| Return-to chip | no | one level, per session |

Persisting more was rejected for now: a haunted page that reopens on a stale
record is worse than losing context, and the scope is the one piece the user
expects to stick.

## 5. Verification evidence

Repository checks (all green):

- `npm run check` - frontend ES modules parse.
- `cargo test` - 83 tests: 82 passed, 1 pre-existing ignored.
- `cargo clippy --all-targets -- -D warnings` - clean.
- `cargo fmt --check` - clean.

Live UI checks in the running desktop app (clawdcursor, accessibility tree):

- Scope bar: `ADMIN READ` and `PROJECT` chips, full owner visible, owner chips
  (`unattributed`, project key) on aggregate rows, store-wide note.
- Overview order: Needs attention above the counts and the merged recent list;
  the unattributed row ("3 records have no trustworthy project") switched to
  the Unattributed scope via its View button.
- Lessons: 44 lessons collapsed to 36 stacks; a filtered set showed 3 lessons
  as 2 stacks; expanding revealed every member; "Every lesson" restored the
  flat list and "of N lessons" pagination.
- Search: results no longer hide the tab panel; scope label and hint shown;
  Down/Down/Up moved focus across result groups; Escape returned focus to the
  field and hid results; Enter opened the record in its tab.
- Narrow width (1060 px): list-only first, row click shows the detail with a
  Back button and hides the list, Back restores the list; Down arrow moved
  focus to the next row and focus survived the re-render.

Measured contrast (WCAG, from the real tokens):

- `--faint`: 3.66:1 on dark background 0, 2.56:1 on white - fails for body text.
- `--ok` on white: 3.39:1 - fails for small text.
- Accent as text on light: 1.86-2.72:1; accent-strong 3.19-5.7:1 depending on
  the accent.

See `docs/memory-state-matrix.md` for the full failure/theme matrix.

## 6. Sharing and reuse

See `docs/memory-sharing-model.md` for the full model. Summary:

- Supported: explicit global records visible to every project; writing a new
  record to `__global__`; copying a record by re-saving its content under
  another project; owner-scoped delete.
- Not supported: in-place move or update, cross-project reference or bookmark,
  live borrowing.
- The UI must label global records as shared, label copies as snapshots, and
  never claim that a copy stays in sync or that a project can read another's
  records directly.

## 7. Three-way comparison

See `docs/memory-comparison.md`. Short version: the new page is better than the
old one at orientation, scope clarity, classification, lesson noise and
keyboard search; the default viewer remains better at graph exploration and
session replay, which need backend actions the Control Centre does not expose.

## 8. Backend gaps

| Gap | Consequence |
|---|---|
| No memory update endpoint | Correcting a memory means forgetting and re-adding. |
| No move/share endpoint | Sharing is a new global record, not a move. |
| No reference/bookmark API | Cross-project reuse is a copy, not a live link. |
| Export exists upstream but is not exposed | No portable backup from this UI. |
| Viewer session actions (summarize/end/replay) are not proxied | Sessions are read-only here. |
| `__global__` write acceptance unverified for the proxy | The UI does not offer a global write yet. |

## 9. Known limitations

- Offline and unauthorized Memory states were not exercised against the real
  running service; they remain source-verified only.
- Light theme and the six accents were checked mathematically, not visually.
  I cannot inspect screenshots, so no rendered-color claim is made.
- The return-to chip for cross-links is code-verified only: the current store
  has no populated cross-links to follow.
- No LLM provider is configured, so summaries, consolidation and graph
  extraction remain source-level.
- Live data drifts while sessions run (the lesson count rose from 29 to 44
  during this mission), so counts in this report are snapshots.
- The third subagent did not complete before a server restart; the comparison
  document was written by the main agent from source instead.
