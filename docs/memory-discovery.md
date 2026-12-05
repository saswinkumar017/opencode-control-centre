# Memory workspace - discovery and decision log

Date: 2026-12-04
Target: agentmemory 0.9.30 (`@agentmemory/agentmemory`), live local service on `127.0.0.1:3111`
Status: Gate 1 and Gate 2 complete. No production Memory code existed when this log was written.

This log records verified behaviour only. Raw probe output and screenshots stay outside the
repository because they contain local user data. No memory content, secret, token, username,
or absolute user path is reproduced here.

## 1. Scope and non-negotiables

- Native page in the Control Centre. No iframe, no embedded viewer, no CSP change, no new
  framework or bundler.
- The agentmemory secret never enters the frontend. All HTTP goes through Rust.
- Loopback only. The backend talks to a fixed origin; the frontend cannot supply a URL.
- Lazy. Opening the app or another page must not call agentmemory.
- Treat every agentmemory string as untrusted text. Escape it; never render it as HTML or
  Markdown.
- No auto-install, auto-start, or configuration changes.
- No destructive action without a consequence-explaining confirmation. Never fake success.
- Readable type, light/dark/accent, keyboard operation, visible focus, reduced motion, and a
  text-first representation of the graph.

## 2. Service and auth evidence

| Surface | Address | Notes |
|---|---|---|
| REST / API | `http://127.0.0.1:3111/agentmemory` | All calls below use this prefix |
| Streams | `127.0.0.1:3112` | Not used by this workspace |
| Viewer | `127.0.0.1:3113` | Default viewer; not embedded |
| Engine WS | `127.0.0.1:49134` | Internal; not used |

Auth matrix, repeated against the live service:

| Request | Result |
|---|---|
| `GET /agentmemory/livez` with no secret | `200`, public liveness payload |
| `GET /agentmemory/status` with no secret | `401` |
| `GET /agentmemory/status` with a wrong secret | `401` |
| `GET /agentmemory/status` with the stored secret | `200`, report with service, health, flags, provider, index, graph |

The secret is read from `%USERPROFILE%\.agentmemory\secret` on Windows
(`~/.agentmemory/secret` elsewhere). The default viewer keeps its token in `sessionStorage`
under `agentmemory-viewer-token`; the Control Centre never reads or writes that key.

Disabled features are not auth failures:

- `503` with `{error, flag, enableHow, docsHref}` for a feature that is compiled but off
  (observed on `GET /slots`).
- `404` with `{error}` for features not present in this build (snapshots, team).

## 3. Verified REST contracts

Envelopes below are the actual top-level shapes observed. Query parameters are the ones used
by this workspace, not the full API surface.

### Reads

| Command need | Method and path | Parameters | Response |
|---|---|---|---|
| Overview snapshot | `GET /viewer/snapshot` | none | `{counts, report, flags, health, provider, consolidation, graph, indexes, version, service, ports...}` |
| Service report | `GET /status` | none | `{service, status, headline, problems, flags, health, index, graph, capture, provider, checkedAt}` |
| Memories | `GET /memories` | `q`, `limit` (1..5000), `offset`, `latest=true` | `{memories, total, limit, offset, nextCursor, search?}` |
| Memory detail | `GET /memories/:id` | none | `{memory}`; `404 {error}` when missing |
| Lessons | `GET /lessons` | `limit`, `project`, `source`, `minConfidence` | `{lessons, success}` |
| Lesson search | `POST /lessons/search` | body `{query}` | `{lessons, success}` with `lessonId`, `content`, `score`, `confidence`, `tags`, `project` |
| Sessions | `GET /sessions` | `q`, `limit`, `cursor`, `project`, `status` | `{sessions, nextCursor}` |
| Observations | `GET /observations` | `sessionId` (required), `limit`, `cursor` | `{observations, total, nextCursor}` |
| Observation search | `POST /search` | body `{query, limit}` | `{results, format, tokens_used, truncated}` |
| Audit | `GET /audit` | `limit` (max 1000), `q`, `operation`, `dateFrom`, `dateTo` | `{entries, legacyFrozen, legacyFrozenBytes, success}` |
| Graph query | `POST /graph/query` | body `{nodeType, query, limit, offset, startNodeId, maxDepth}` | `{nodes, edges, degrees, totalNodes, totalEdges, offset, limit, truncated, depth}` |
| Graph stats | `GET /graph/stats` | none | `{nodesByType, edgesByType, totalNodes, totalEdges, fromSnapshot, updatedAt}` |
| Graph node | `GET /graph/node` | `id` | node detail; `404` when missing |

`GET /observations`, `GET /profile`, `GET /signals`, and `GET /routines/status` reject calls
without their required selector. The workspace always supplies `sessionId` for observations.

### Writes, exercised with disposable records

| Action | Method and path | Body | Verified response |
|---|---|---|---|
| Add memory | `POST /remember` | `{content, type?, concepts?, files?, project?}` | `{memory, success}`; `type` defaults to `fact`; valid types: `pattern`, `preference`, `architecture`, `bug`, `workflow`, `fact` |
| Forget memories | `DELETE /governance/memories` | `{memoryIds, reason?}` | `{deleted, failed, notFound, success, total}` |
| Forget lesson | `POST /lessons/delete` | `{lessonId}` | `{lesson: {..., deleted: true}, success}` |
| Strengthen lesson | `POST /lessons/strengthen` | `{lessonId}` | exists, not exposed in v1 |

The disposable probe created a memory and a lesson, read them back, confirmed a wrong-secret
delete was rejected, deleted both with the valid secret, and confirmed they were gone. The
probe records were marked `occ-discovery` / `occ-probe-*` and were removed; they do not appear
in the final store.

There is no edit-in-place endpoint. Correction is expressed by adding a new memory; the store
may mark the older record superseded. The UI must therefore say "add a corrected memory",
not promise an edit.

### Pagination and ordering

- `/memories` supports `limit` and `offset` and returns `total` plus `nextCursor`.
- `/memories?count=true` returns counts only, but `/viewer/snapshot` already carries them.
- `/sessions` uses an opaque `cursor`; `nextCursor` is null on the last page.
- `/lessons` and `/audit` take a limit but no offset. They are small enough to page in the
  client after a bounded fetch. Audit is capped at 1000 server-side.
- Memory search with `q` uses a paged offset cursor; memory list without `q` sorts newest
  first.

### Error semantics

| Condition | Observed | UI treatment |
|---|---|---|
| Service stopped or hung | Connection refused or timeout | Offline state, retry, rest of app unaffected |
| Missing secret file | Local read failure | "No local secret" state, path hint only |
| Wrong secret | `401` | Unauthorized state; never repeat or display the secret |
| Feature disabled | `503 {error, flag, enableHow, docsHref}` | Inline feature-off explanation, not a generic failure |
| Missing record | `404 {error}` | Keep selection, explain that it is gone, refresh list |
| Malformed body / wrong method | `400 {error}` | Inline validation message |

## 4. Field inventory used by the UI

Memory: `id, title, content, type, concepts[], files[], sessionIds[], sourceObservationIds[],
supersedes[], isLatest, strength, version, project?, origin {channel, capturedAt, detail?},
createdAt, updatedAt`.

Lesson: `id, content, context, tags[], confidence, reinforcements, source, sourceIds[],
project?, createdAt, updatedAt, decayRate, lastDecayedAt?, score?`.

Session: `id, project, cwd, status, startedAt, endedAt, updatedAt, observationCount,
summary? {sessionId, project, createdAt, title, narrative, keyDecisions[], filesModified[],
concepts[], observationCount}`.

Observation: `id, sessionId, timestamp, type, title, subtitle, narrative, facts[], concepts[],
files[], importance, confidence, origin {capturedAt, channel, detail}`.

Audit entry: `id, operation, functionId, targetIds[], details (object), timestamp`.

Graph node: `id, type, name, properties (object), sourceObservationIds[], createdAt,
updatedAt?, aliases?, stale?`.
Graph edge: `id, type, sourceNodeId, targetNodeId, weight, sourceObservationIds[], createdAt,
context?, isLatest?, stale?`.

Snapshot counts: `memories, latestMemories, lessons, sessions, activeSessions, observations,
actions, crystals, semantic, procedural, graphNodes, graphEdges, updatedAt`.
Status report also carries `problems[] {code, message}` and feature flags with
`{key, label, enabled, description, enableHow, docsHref, needsLlm, affects[]}`.

## 5. Live baseline at discovery time

These counts are evidence of sparsity, not fixtures. The store is live and changed during
discovery (lessons moved from 16 to 18 as sessions completed).

| Domain | Count | Shape |
|---|---|---|
| Memories | 5 | All latest; content-bearing; concepts and files populated |
| Lessons | 16 then 18 | Confidence around 0.5; tags such as handoff; one project id |
| Sessions | 3 | Completed; all `/tmp/agentmemory-demo`; 1, 2, and 3 observations |
| Observations | 6 | Compressed, with narrative/facts/files |
| Graph nodes | 5 | Type `file`; degrees all 0 |
| Graph edges | 0 | No relations in the snapshot |
| Audit | many | Mostly lesson recall and search entries, plus writes |
| Actions | 0 | Empty |
| Crystals | 0 | Empty |
| Semantic / procedural | 0 / 0 | Consolidation off |
| Insights, facets, sentinels, checkpoints, routines | 0 | Empty or feature off |
| Snapshots, team | not present | `404` |
| Slots | feature off | `503` |
| Mesh peers | 0 | No peers |
| Index | 11 BM25 docs | 5 memories, 6 observations, 0 lessons indexed |
| Provider | no LLM, embeddings none | Summaries, consolidation, graph extraction, auto-compress off |

Reported problems (informational): `no-llm-provider` and `graph-snapshot-stale` (38 days at
discovery). The service itself reported `status: info` and `health.status` normal.

The graph snapshot contains five real file names from the demo data, but zero edges. A visual
graph would be five disconnected dots. A text-first Links view is the honest representation.

## 6. Default viewer teardown (Gate 2)

Captured in an isolated headless Chrome profile against `127.0.0.1:3113`, with the viewer token
injected into `sessionStorage` inside that browser only. Token and screenshots were not
printed into logs or committed.

Structure observed:

- Twelve sections in five groups: Overview; Memory (Memories, Lessons, Crystals, Graph);
  Work (Sessions, Actions, Replay); Insight (Activity, Profile); System (Health, Audit).
- Persistent left rail with live count badges: Memories 5, Lessons 17 at capture, Crystals 0,
  Graph 5, Sessions 3, Actions 0.
- A streaming connection keeps every screen live. The viewer explicitly says pages update the
  moment data changes and nothing is polled.
- Global search via `/`, `g` + letter navigation, a glossary, theme toggle, and a
  "6 features off" control.
- Dashboard is a count-led overview ("what your agents remember"), with feature-off notices.
- Memories and Lessons screens are dense list/detail surfaces. Health exposes provider and
  feature state. Audit is a separate screen.
- During capture the viewer logged a `502` for an observations request while a direct REST
  call returned `200`; transient viewer/API errors are possible and need a visible retry path.

Strengths worth matching: immediate counts, fast search entry, clear feature-off messaging,
dark/light support, keyboard shortcuts, and a persistent sense of what exists.

Gaps this workspace must not copy:

1. Navigation mirrors the data inventory. Crystals 0 and Actions 0 still get first-class
   destinations; Replay duplicates session detail; Profile needs a project selector that the
   rail does not explain.
2. The viewer is a separate web app with its own token in `sessionStorage`. It cannot provide
   the native shell, the Control Centre design system, or a single trust boundary.
3. The memory reading experience is optimized for browsing a viewer, not for correcting the
   store. Destructive operations and their consequences are not the organising idea.
4. Empty domains look broken rather than explained. Disabled features need a reason and a
   next step, not a count badge.
5. A graph canvas is a poor primary representation when there are five isolated nodes and
   zero edges.

## 7. Revised intent-based information architecture

Six views, each backed by verified data:

| View | User intent | Data | Why it earns its place |
|---|---|---|---|
| Overview | "Is memory working, and what is in it?" | snapshot counts, report problems, flags, provider, recent memories/lessons/sessions, graph summary | Replaces dashboard + health + profile inventory with one honest status surface |
| Memories | "What does it remember, and can I correct it?" | memory list/detail, add, forget | Core read/write surface; 5 real records |
| Lessons | "What rules did it learn?" | lesson list/detail, forget | 18 real records; distinct lifecycle and confidence model |
| Sessions | "Where did this come from?" | session list, observations, summaries | 3 real sessions, 6 observations; provenance for memories |
| Links | "What is this memory attached to?" | graph nodes/degrees/edges as text | 5 real file nodes; text-first, no canvas |
| Activity | "What changed?" | audit entries | Real audit trail; trust after writes |

Health, flags, ports, index state, and provider state live inside Overview, not as a separate
destination. Actions, Crystals, Replay, Profile, Insights, and Routines are not v1 views:
they are empty, disabled, require a selector, or duplicate a view above. They are documented
as deliberately absent, not hidden by accident.

The page is search-first: one field searches memories, lessons, and observations, and groups
the results by provenance. Search is explicit (Enter), not per-keystroke, to avoid hammering a
local service.

## 8. Decisions

| # | Decision | Reason |
|---|---|---|
| D1 | Rust proxy, fixed `http://127.0.0.1:3111/agentmemory` | Secret stays in Rust; CSP stays unchanged; no SSRF surface |
| D2 | Typed result envelope, not thrown raw errors | Offline, unauthorized, disabled, and empty are normal states; partial views must survive |
| D3 | Lazy load on first Memory visit; manual refresh; refresh when older than two minutes | App startup and existing pages stay fast when agentmemory is down |
| D4 | No streaming subscription | Avoid a persistent socket and surprise work; counts refresh on demand |
| D5 | Six intent views, health inside Overview | Every destination has verified data and a distinct job |
| D6 | Text-first Links, no canvas | Five nodes, zero edges; accessible by default; no fake visual value |
| D7 | Add and forget only; no edit | API has no edit; re-remembering can supersede. The UI says so |
| D8 | Item-level delete with backend `confirm` flag plus UI dialog | Two independent guards; no bulk destructive control |
| D9 | Memories paginated 25/50/100; lessons/sessions client-paged from bounded reads | Matches existing app conventions without over-fetching |
| D10 | No external links rendered from flag metadata | `enableHow` is shown as text; no navigation away from the app |
| D11 | Escape and `white-space: pre-wrap` for all content | Untrusted text remains text; no Markdown or HTML interpretation |
| D12 | One persistent scope selector, default All records; explicit Unattributed and Global; project facets plus custom key | Live attribution is unreliable (UUID lesson projects, demo session path), so a project default would hide nearly all data. The backend fails closed, so the UI must choose a scope deliberately and show which one is active |

## 9. Security evidence plan

- Rust is the only reader of `~/.agentmemory/secret`; no command returns it or logs it.
- Every request uses a constant origin, a constant path per command, bearer auth, no
  redirects, no proxy, a short timeout, and a bounded response size.
- IDs are validated with `[A-Za-z0-9_-]` before being put in a path.
- Query values and JSON bodies are encoded by the HTTP client; the frontend cannot inject a
  host, scheme, port, or arbitrary path.
- Frontend rendering uses `esc()` around every agentmemory string. No `innerHTML` receives raw
  content. `enableHow` and `docsHref` are text, not links.
- Delete commands require `confirm: true`; the UI confirmation names the record, says it is
  permanent, and notes that the action is audited.
- Failure keeps the current selection and cached rows; success messages appear only after the
  API confirms `success: true` and a non-zero `deleted` count.
- The CSP string in `tauri.conf.json` is unchanged.

## 10. Verification checklist for the first build

- `npm run check`, `cargo test`, `cargo clippy --all-targets -- -D warnings`,
  `cargo fmt --check`.
- Open Memory with the service running: counts match the snapshot; all six views render.
- Stop agentmemory: Memory shows offline guidance; Dashboard and other pages still load;
  Retry recovers after restart.
- Remove/rename the secret in a disposable test environment: unauthorized/no-secret guidance;
  no secret text in the DOM, console, or toasts.
- Add a disposable memory: it appears at the top, detail opens, audit records the write.
- Forget it: cancel leaves it; confirm removes it and the success count is real.
- Search a term that matches memories, lessons, and observations: grouped results, each opens
  the right target.
- Keyboard: `/` focuses search, tab arrows move views, list arrows move selection, Escape
  clears, focus is visible.
- Light/dark/accent and narrow/wide layouts; no horizontal overflow; reduced motion respected.
- Grep the frontend bundle for the secret value and `Authorization`; neither may appear.

## 11. Project scope and legacy decision (Phase 4)

The isolation gate passed inside agentmemory before this decision was applied.
The Control Centre does not filter records to compensate for the backend; it
only chooses which scope to request.

### 11.1 Scope model

- `All records (admin)` sends `project=*`. It is the default because the live
  store is mostly legacy or demo-attributed data. It is labeled as an admin read,
  and the backend still enforces project boundaries for non-admin routes.
- `Unattributed (legacy)` sends `project=__legacy__`. Records with no trustworthy
  project live here; they are never visible to project reads and are never
  guessed into the current project.
- `Global` sends `project=__global__`. Explicitly shared records are visible to
  project reads as well, which the project-scope note states.
- Project facets come from `memories?project=*&facets=true` and
  `sessions?project=*&facets=true`. Legacy and empty values are omitted by the
  backend; the selector adds its own explicit entries.
- `Custom project key...` accepts a key or folder path and normalizes it the
  same way as the backend: trim, `\` to `/`, collapse duplicate separators
  (preserve UNC), lowercase the drive letter, strip a trailing separator, and
  lowercase the rest.

The choice persists in `localStorage` under `occ.memory.scope`. Health, totals,
and the store-wide summary stay store-wide in every scope and are labeled that
way; tab counts switch to the loaded scoped counts.

### 11.2 Mutation ownership

ID-addressed mutations never use the current view scope. They use the record's
own owner: its normalized project, `__legacy__` when the project is empty, or
`__global__` when the record is explicitly global. This prevents a delete in a
project view from crossing into another project or into legacy data.

Add memory is available in project and all-records scope only. The backend
rejects `remember` without a project, so the All-records form requires a project
key; a project scope prefills and locks it. Legacy and Global disable the top
Add button and explain why. Facet counts refresh after a successful add or
delete, so the selector does not show a stale count.

### 11.3 Evidence

- Live counts after the isolation upgrade: memories 5 (`__legacy__` 3,
  `opencode-radox` 2), lessons 29, sessions 3, observations 6, graph nodes 5.
  The current repository project had 0 records.
- A disposable project record was created and deleted with its own project;
  the audit entry recorded `operation=delete`, the project, and the reason.
- A cross-scope delete attempted with `project=__legacy__` returned `notFound`
  and left the project record intact; the correct project then deleted it.
- A non-existent ID under `project=__legacy__` was accepted by the governance
  route (`success=true`, `notFound`), so legacy-scoped deletion is supported
  without touching real legacy data.
- UI smoke tests covered All/Legacy/Global/project/custom switching, custom key
  normalization, scoped search, add/delete with immediate facet refresh, empty
  states, persistence across reload, and offline/restart recovery.
- Unscoped admin endpoints (`counts`, viewer snapshot, snapshot create/restore)
  require `project=*` and return 400 without it.
