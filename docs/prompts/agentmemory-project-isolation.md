# Agentmemory Project Isolation — Global-First Build Prompt

> **Operator note**
> This prompt is intentionally **non-deterministic**. It defines the mission, the
> isolation contract, the discovery protocol, and the quality bar. It does **not**
> define the final schema, endpoint list, storage layout, migration strategy, or
> UI.
>
> The implementing agent must derive those from primary sources and keep
> re-deriving them while it works. If the agent treats any example in this file as
> authoritative without verification, it has failed the prompt.
>
> Treat this file as read-only input. Keep the discovery log, decision log, and
> migration report in separate scratch files or in the final report.

---

## 1. Mission and sequencing

There are two outcomes, in strict order:

1. **Project-specific memory isolation inside agentmemory itself.** A project must
   be a real boundary for storage, retrieval, search, graph, derived artifacts,
   and audit — not a label, a query parameter, or a viewer filter.
2. **A project-scoped Memory workspace in the OpenCode Control Centre**, built
   only after that boundary is proven.

“Global-first” here means system-wide inside agentmemory before any
control-centre work. It does not mean making records global or shared across
projects.

If isolation already exists and is enforced across every surface, do not
reimplement it. Verify it, document the evidence, and proceed to integration.

If isolation is partial or absent, implement it at the agentmemory layer first.
The control centre must never compensate for missing backend isolation by
filtering in the UI or proxy.

The existing integration brief,
`docs/prompts/agentmemory-memory-workspace.md`, remains the UX and integration
specification. This prompt is its prerequisite and isolation delta. If the two
conflict on sequencing, this prompt wins. On UI, security, and host-app details,
the integration brief wins.

## 2. What “project isolation” means here

Isolation is a property of the whole system, not one endpoint.

- **Attribution.** Every persisted record that can influence recall has a
  canonical project owner, or an explicit `global` / `legacy-unassigned`
  classification.
- **Containment.** By default, every read path returns only records owned by the
  requested project. This includes list, detail-by-id, search, smart search,
  graph, counts, facets, profiles, audit, replay, snapshots, exports, and MCP
  tools.
- **Index containment.** Lexical, vector, hybrid, session, observation, lesson,
  action, crystal, and graph indexes either partition by project or apply the
  project predicate **before** candidate selection, scoring, truncation, and
  reranking. Post-filtering a global top-K is not isolation unless recall is
  proven.
- **Derivation containment.** Consolidation, summarization, compression, dedup,
  graph extraction, crystal/lesson generation, embeddings, and sweeps never mix
  projects.
- **Composition.** Project scope composes with agent scope and any other scope
  using **AND**. A wildcard in one dimension must not silently disable another.
- **Explicit global.** Global or unassigned records are visible only in an
  explicit mode, never as an implicit fallback.
- **Auditability.** Cross-project reads, writes, wildcards, and migrations are
  explicit, authorized, and audited.
- **Safe defaults.** Unknown, missing, malformed, or unauthorized project scope
  fails **closed** (empty or error), never open (all projects).

A useful test: create two projects with distinctive secrets, then try to retrieve
project B’s secret through every surface while scoped to A. If any path leaks,
isolation does not exist.

## 3. Operating stance

This is a discovery-driven task, not a transcription task.

- **The brief is a map, not the territory.** Every endpoint, field, path,
  function, behavior, and count mentioned here is an unverified lead until
  confirmed against a primary source.
- **Primary sources win.** The running service, the installed package, its
  generated reference, its source/build artifacts, the data store, and the host
  repository are authoritative. This document is not.
- **Do not ask for information you can discover yourself.** Ask only when a
  decision is genuinely product-level, irreversible, or blocked by credentials
  or consent.
- **Keep an evidence log.** Every material claim gets a source, method, observed
  result, and verification status.
- **Keep a decision log.** Every significant architecture or migration choice
  gets the alternatives considered and the evidence that settled it.
- **Prefer small experiments over large guesses.** Probe first, then implement.
- **When evidence contradicts the brief, follow the evidence.** Record the
  contradiction and update the plan.
- **Reality-check continuously.** Discovery does not stop when coding starts.

Isolation-specific stance:

- **Do not trust the parameter name.** A `project` query parameter, a `project`
  field, or a UI dropdown is a lead, not proof.
- **Trace the data, not the route.** Follow a record from write to storage to
  index to query to response. Isolation bugs live in the gaps.
- **Test the negative.** For every “it filters” claim, construct a case where the
  filter should exclude something and prove it does. Then construct a case where
  filtering happens after truncation and prove recall is not silently lost.
- **Distinguish empty from leaked and from broken.** Zero results can mean
  correct isolation, a missing index, or an over-filter. Verify which.
- **Do not normalize away ambiguity.** Missing project, empty string, `*`, `all`,
  case variants, path variants, and legacy records each need defined semantics.

## 4. Phase 0 — Discovery gate: is `project` a boundary?

Do not design or code until this gate produces a verdict with evidence. The gate
is not “read the docs”; it is an empirical map of the running system.

### 4.1 Locate the real implementation

- Resolve the running service, package root, version, install method, source
  repository, build artifacts, data directory, config, and viewer. Do not assume
  a global npm path or a fixed port.
- Determine whether the running code is source, bundled dist, a container, or a
  fork. Identify what can actually be changed and how a change would be built,
  deployed, and reproduced.
- Record the exact version and commit, and inventory routes from the running
  build — not from this prompt.

### 4.2 Map write attribution

For every write path that creates or mutates a record — REST, MCP, hooks,
capture, import, consolidation, replay, migration — determine:

- where project comes from: body, query, environment, cwd, session, config, or a
  default;
- whether it is required, optional, normalized, validated, or silently dropped;
- whether the record stores it, and at what granularity;
- what happens when it is missing, empty, unknown, or conflicting;
- whether updates, supersedes, and deletes preserve or can change ownership;
- whether session lineage can reliably supply project when the direct write does
  not.

### 4.3 Map read containment

For every read path that can return project-owned data, determine:

- whether project is accepted, required, defaulted, or ignored;
- whether filtering happens in storage, index, query, post-processing, or only
  in the viewer;
- whether detail-by-id, counts, facets, profiles, graph traversal, audit, export,
  and MCP tools apply the same predicate;
- whether pagination, cursors, and limits are applied before or after filtering;
- whether an unknown project returns empty, error, or everything.

### 4.4 Map derived and global surfaces

Explicitly inspect:

- lexical/BM25, vector/embedding, hybrid, session, observation, lesson, action,
  crystal, graph, and profile indexes;
- consolidation, summarization, compression, dedup, graph extraction,
  lesson/crystal generation, sweeps, backfills, and replay;
- audit, snapshots, exports, status, health, counts, facets, and viewer snapshot;
- any “all projects”, admin, or wildcard surface.

### 4.5 Run a two-project leak experiment

Use a disposable instance or disposable data, never the user’s live store.
Discover a safe isolation mechanism: a second instance, a temporary data
directory, a container, or disposable records with unique markers and guaranteed
cleanup. Create two projects with unique, searchable markers that share concepts,
file names, and session shapes. Then attempt to retrieve B from A through every
discovered surface, including:

- direct list and detail-by-id;
- keyword, semantic, hybrid, and smart search;
- lesson recall and action/frontier reads;
- graph query, traversal, node detail, and stats;
- counts, facets, profile, snapshot, audit, replay, export;
- MCP tools and any SDK or hook path;
- pagination boundaries and top-K truncation;
- consolidation and derived artifacts after a run;
- restart and index rebuild.

Record exact requests, status, payloads, and whether the foreign marker appeared.
Clean up afterward. Never print the secret.

### 4.6 Verdict

Write one verdict with evidence:

- **A — enforced.** Project is a true boundary across all discovered surfaces.
  Skip Phase 2, record the existing behavior as the contract in Phase 1, and use
  Phase 3 to prove it. Then proceed to Phase 4 integration. Do not rewrite for
  sport.
- **B — partial.** Some surfaces enforce, others leak or ignore. Proceed to
  Phase 1 and 2, fixing the gaps while preserving working behavior.
- **C — absent or UI-only.** Project is a label or filter, not a boundary.
  Proceed to Phase 1 and 2 to implement it globally. Do not integrate first.

If the evidence is ambiguous, treat it as B or C until proven otherwise.
“Probably filtered” is not a verdict.

### 4.7 Known leads to verify, not conclusions

One installed version showed leads such as:

- memory writes accept an optional project, and some memories may lack it;
- sessions, observations, lessons, actions, and crystals carry project in some
  shapes but not uniformly;
- search may pass project only to lesson recall while observation retrieval
  remains global;
- graph retrieval may load all nodes and edges before filtering;
- agent scope has a separate isolated mode with its own wildcard;
- consolidation, audit, counts, and snapshots may be global.

Treat these as hypotheses to confirm or refute in the running version. Do not
copy them into a design.

## 5. Phase 1 — Write the isolation contract before code

Produce a short, reviewable contract. It must answer the following.

### 5.1 Project identity

- What is the canonical key: display name, path, ID, or hash? How are case,
  separators, trailing slashes, symlinks, drive letters, UNC paths, and monorepos
  handled?
- How does a project get created, renamed, moved, merged, or deleted? What happens
  to its records?
- How do cwd, environment, and session-derived projects map to the canonical key?
- What are the reserved values (`global`, `all`, `*`, empty, `legacy`)? Are they
  allowed as real project names?

### 5.2 Ownership

- Which entities are project-owned, project-optional, or global?
- For each, what is the source of truth for ownership?
- How do child records inherit: observation from session, memory from
  session/observation, edge from nodes, crystal/lesson from sources?
- What happens when lineage is missing or contradictory?
- Can a record move between projects? If yes, who can do it and how is it
  audited?

### 5.3 Required invariants

Write these as testable statements, adapted to the real model:

1. Every recall-influencing record has exactly one owner: a project or an
   explicit global/legacy classification.
2. Default reads are scoped; missing, unknown, and unauthorized scope fails
   closed.
3. Detail-by-id cannot bypass scope.
4. Search candidate selection is scope-aware before truncation and reranking, or
   recall is proven equivalent.
5. Graph traversal cannot cross project boundaries through nodes or edges.
6. Derived artifacts inherit the scope of their inputs and never combine
   projects.
7. Counts, facets, profiles, audit, replay, and export are scoped or explicitly
   global.
8. Agent scope and project scope compose with AND; wildcards are explicit and
   authorized.
9. Writes cannot create a record outside the caller’s allowed scope.
10. Deletes and updates cannot touch a record outside scope by guessing an ID.
11. Legacy and unassigned records are never silently assigned to the current
    project.
12. Cross-project access is explicit, authorized, and audited.

### 5.4 API semantics

Define, for each scoped surface:

- parameter name or names, required or optional, and the default;
- canonicalization and validation;
- wildcard and admin behavior, including authorization;
- unknown-project behavior;
- error shape and status;
- pagination and cursor semantics under filtering;
- backward compatibility for existing clients.

### 5.5 Migration and compatibility

- How legacy records are classified and backfilled.
- Whether migration is automatic or opt-in.
- Dry-run, backup, idempotency, resumability, and rollback.
- Index rebuild requirements.
- Mixed-version behavior.
- How to avoid breaking existing unscoped clients without making unscoped the
  permanent default.

## 6. Phase 2 — Implement at the agentmemory layer

Only if the verdict is B or C. Work in agentmemory, not the control centre.

### 6.1 Choose a distribution strategy

Discover the real source and build. Prefer an upstream-quality change. If the
installed package is dist-only, find the source repository or a supported
extension point. If neither exists, a reproducible local fork or patch is
acceptable only if it is documented, version-pinned, and testable. Never
hand-edit `node_modules` as the only copy. Record the strategy and its upgrade
path.

### 6.2 Enforce at the lowest common layer

Avoid sprinkling `if (project)` through handlers. Find or introduce a single
scope-resolution and enforcement boundary that every read and write passes
through. The boundary should:

- resolve and validate the requested scope;
- produce a storage and index predicate;
- reject or empty on invalid scope;
- attach scope to writes;
- log and audit cross-scope and admin access.

If the architecture makes a single boundary impossible, document the exception
list and test each exception.

### 6.3 Storage and indexes

- Persist canonical ownership on every relevant record.
- Partition or filter every index used for candidate selection: lexical, vector,
  hybrid, session, observation, lesson, action, crystal, graph, and profile.
- Ensure index rebuilds cannot reintroduce foreign records.
- Handle deletes, updates, and supersedes without orphaning or cross-assigning.
- Keep global and legacy buckets explicit and queryable only in explicit modes.

### 6.4 Derived jobs

Audit every job that reads more than one record: consolidation, summarization,
compression, dedup, graph extraction, lesson/crystal generation, embeddings,
sweeps, backfills, and replay. Each must group by canonical project and must not
let a global job write a project-owned artifact without explicit attribution.
Test with interleaved projects and concurrent runs.

### 6.5 API and MCP parity

REST and MCP must expose the same isolation semantics. A tool that cannot express
project scope must either be scoped by server configuration or refuse
cross-project reads. Do not leave MCP as a bypass.

### 6.6 Migration

- Inventory legacy records and their lineage.
- Classify them as confidently attributable, explicitly global, or
  unassigned/ambiguous.
- Never guess in a way that hides data or leaks it.
- Dry-run and report counts before writing.
- Back up; make the migration idempotent and resumable; verify afterward.
- Rebuild indexes and re-run the leak matrix.
- Provide a rollback path.

### 6.7 Observability

- Log scope decisions at debug level without content or secrets.
- Count rejected cross-scope attempts.
- Audit admin and wildcard access, and every migration.
- Surface isolation health in status — for example, counts of unscoped records —
  without exposing content.

## 7. Phase 3 — Verification gate before any UI work

Build a repeatable black-box harness, not a one-off manual test.

### 7.1 Fixture

- Disposable instance and data directory; never production.
- At least two projects, plus one explicit global record and one legacy or
  unassigned record.
- Unique markers in content, titles, concepts, files, tags, session summaries,
  graph node names, lesson text, action text, and audit details.
- Shared vocabulary across projects to defeat naive keyword filtering.
- Enough volume to exercise top-K, pagination, and index truncation.

### 7.2 Matrix

For each discovered surface, assert:

- scoped A returns A and in-scope global records, but never B;
- scoped B returns B and in-scope global records, but never A;
- explicit all/admin returns both only when authorized;
- unknown, missing, and malformed scope fail closed;
- detail-by-id for a foreign ID is denied or not found, not returned;
- counts and facets match the scoped set;
- graph traversal cannot reach foreign nodes;
- derived artifacts contain no foreign markers;
- pagination cannot reveal foreign rows on later pages;
- search with shared terms still returns the right project’s results — a recall
  test, not only a leakage test;
- restart, index rebuild, and migration preserve the invariants;
- concurrent writes, searches, and consolidation do not cross;
- agent scope and project scope compose correctly, including wildcard attempts;
- MCP and REST agree.

### 7.3 Evidence

Record commands, version and commit, fixture setup, expected versus actual, and
cleanup. A zero-leak claim needs the matrix output, not a narrative.

### 7.4 Performance and honesty

Measure the cost of scoping: latency, memory, and index size. If isolation
requires per-project indexes, document the tradeoff. If recall is reduced by
post-filtering, fix it or state the limitation. Do not call it isolation.

## 8. Phase 4 — Integrate into the Control Centre

Only after Phase 3 passes. Use
`docs/prompts/agentmemory-memory-workspace.md` for the full UX and architecture
brief. This section is the isolation-specific delta.

- **One persistent scope.** The selected project is a first-class, visible,
  persistent mode across the Memory workspace. No per-tab project dropdowns that
  can disagree.
- **Scope is not a search filter.** Switching scope changes the dataset, counts,
  empty states, and available actions. It must not leave stale rows from the
  previous project visible.
- **Explicit global and unassigned.** If the backend supports global or
  unassigned records, expose them as clearly labeled modes, never silently mixed
  into a project. Writes default to the selected project, not global.
- **Proxy passes scope; backend enforces.** The Rust proxy may validate and
  forward the canonical project key, but authorization and containment stay in
  agentmemory. Never trust a frontend-supplied scope for access control.
- **Native, no new stack.** No iframe, no embedded viewer, and no new frontend
  framework or bundler. Follow the host app’s existing patterns, and meet the
  integration brief’s “measurably better than the default viewer” bar.
- **No secret or CSP regression.** Keep the existing trust boundary,
  loopback-only origin, and CSP. Do not add a direct browser connection or embed
  the viewer.
- **Cross-links stay in scope.** Links to sessions, memories, graph nodes, files,
  and audit entries must not navigate into another project without an explicit,
  labeled switch. A dead or foreign link is worse than no link.
- **Destructive actions name the scope.** Confirmation states the project and the
  record; the backend re-checks scope. Bulk actions are not allowed unless scoped
  and confirmed.
- **Failure states are scope-aware.** Unknown project, unauthorized scope, empty
  project, and service down are distinct. Do not show “no memories” when the real
  state is “scope rejected”.
- **Preserve the host app.** Lazy loading, existing shortcuts, themes, pages, and
  tests must keep working. The Memory page must not initialize agentmemory calls
  at startup.
- **Tests.** Add UI and proxy tests for scope persistence, scope switching,
  stale-row prevention, global mode, foreign-ID denial, and secret absence.
  Re-run the Phase 3 harness after integration.

## 9. Continuous discovery during the build

Discovery is not a phase; it is a habit.

- Before changing a read path, re-run the leak probe for that exact surface.
- After each change, re-run the two-project matrix for the affected surface and
  its neighbours: list and detail, search and index, graph and nodes,
  consolidation and sources.
- Before each migration step, re-inventory, dry-run, and record counts.
- Whenever you add a filter, test unknown, missing, malformed, wildcard, and
  pagination boundaries.
- Whenever the package, service, or schema changes, re-read the primary source
  and re-probe. Do not trust cached shapes.
- Keep a “known unknowns” list and burn it down before it becomes an implicit
  assumption.
- Every few steps, verify the control centre still starts without agentmemory,
  existing pages still work, and the secret is still absent from the frontend.
- If a test passes for the wrong reason — empty data, a disabled index, an
  over-filter — treat it as a failure and investigate.

## 10. Deliverables

- Discovery report with the Phase 0 verdict, evidence table, and contradiction
  log.
- Isolation contract with invariants and API semantics.
- Implementation change, if needed, with distribution and upgrade strategy.
- Migration report: counts, classifications, dry-run, backup, and rollback.
- Repeatable leak-test harness and its output.
- Control-centre integration diff and tests.
- Final report: what is enforced, what is explicitly global, what remains
  unassigned, known limitations, and how to verify.

## 11. Acceptance criteria

A reviewer must be able to verify:

1. The Phase 0 verdict is evidence-based and names the exact version and commit.
2. Every invariant in the contract has a test.
3. The two-project leak matrix passes on every discovered surface, including
   search, graph, derived artifacts, audit, counts, detail-by-id, pagination,
   MCP, restart, and rebuild.
4. Unknown, missing, and unauthorized scope fails closed; wildcard is explicit
   and authorized.
5. Agent scope and project scope compose with AND.
6. Legacy records are classified, not guessed; migration is reversible and
   reported.
7. The control centre is integrated only after the isolation gate passes.
8. The UI has one persistent scope, explicit global/unassigned modes, no stale
   cross-scope rows, and scope-aware errors.
9. The secret never reaches the frontend; CSP is unchanged; loopback only;
   native UI; lazy loading.
10. Existing app behavior, shortcuts, themes, and tests still pass.
11. No endpoint, schema, or field in this prompt was treated as authoritative
    without verification.

## 12. Anti-patterns

Reject these explicitly:

- Treating `?project=` or a dropdown as isolation.
- Filtering in the viewer, proxy, or UI and calling it isolation.
- Global top-K followed by post-filtering, without proving recall.
- Defaulting a missing project to all projects.
- Silently assigning legacy records to the current project.
- Filtering lists but not detail-by-id, counts, facets, graph, audit, or export.
- Cross-project consolidation, dedup, graph extraction, or embeddings.
- Letting `agentId=*` or `project=*` bypass the other scope.
- Patching `node_modules` as the only implementation.
- Shipping the UI first and planning to fix isolation later.
- Hardcoding routes, fields, or counts from this prompt or from one version.
- Printing the secret or putting it in logs or errors.

## 13. Stop conditions and escalation

Proceed autonomously through discovery and implementation. Stop and ask only
when:

- the source cannot be lawfully or technically modified, and no supported
  extension point exists;
- migration would touch real data with ambiguous ownership and no safe backup;
- enforcing isolation would break a documented public contract and the product
  decision is unclear;
- the meaning of global or unassigned is genuinely a product decision;
- a required credential, permission, or consent is missing;
- the live service cannot be safely probed and a disposable instance cannot be
  created.

Otherwise: document the assumption, design the experiment, verify it, and keep
moving.

## 14. First response required from the agent

Before writing production code, reply with:

1. A discovery plan for locating the implementation, mapping write/read/derived
   paths, and building the two-project fixture.
2. The hypotheses you intend to test first, including the known leads above.
3. The first five experiments, each with a success criterion and a cleanup plan.
4. The evidence-log and decision-log templates you will maintain.
5. The isolation contract skeleton you will fill in after Phase 0.
6. Any genuine blockers or product-level questions.

Then execute Phase 0. Do not write production code and do not touch the control
centre before the Phase 0 verdict. Do not integrate before the Phase 3 gate
passes.

The measure of success is not that the implementation matches this document. It
is that a foreign project’s data cannot be retrieved through any surface, and
the evidence proves it.

---

# Phase 0 verdict and isolation contract (appended 2026-12-05)

> The brief above is preserved unchanged. This section is the evidence-backed
> result of Phase 0 and the contract that Phase 2 must implement. It is not a
> substitute for re-running the probes against the final build.

## V0.1 Scope of the experiment

| Item | Value |
|---|---|
| Package | `@agentmemory/agentmemory@0.9.30` |
| Source baseline | tag `v0.9.30`, commit `8bf0c827aaaada297896b2b6efe2a64651ae9389` |
| Running binary | installed npm package, `dist/` only; source maps contain the TypeScript |
| Disposable instance | `--instance 1 --data-dir C:\Users\aswin-kumar-s\AppData\Local\Temp\occ-am-isolation\data` |
| Ports | REST `3211`, streams `3212`, viewer `3213`, engine `49234` |
| Live instance (untouched) | REST `3111` |
| Fixture | two projects, one explicit global, one legacy/unassigned, one literal `__global__`, agent-scoped records, graph import, facets |
| Fixture suffix | `20261204231914-9055` |
| Probe records | 45 baseline + 47 extra + 51 remaining + 16 after-restart |

The live store was never written. The disposable instance shares the secret file
but has its own state store, runtime config, engine state, and ports.

## V0.2 Verdict

**Verdict: B — partial.** Isolation is not system-wide. Some list paths enforce
an exact project filter; detail, search, smart search, observations, graph,
audit, export, facets, replay, and most MCP tools either ignore project or leak
unscoped/global records. Derived jobs are global. The Phase 3 gate fails.

The Phase 4 Memory workspace stays frozen. No UI or proxy change can compensate
for these backend gaps.

## V0.3 Evidence table

Legend: `A` / `B` are the two fixture projects. "Leak" means a foreign marker
appeared in a response scoped to the other project. Counts are occurrences of
the unique marker in the raw response.

| Surface | Probe | Expected | Observed | Verdict |
|---|---|---|---|---|
| Memories list | `GET /memories?project=A` | A only | A only; pagination works | PASS |
| Memories facets | `GET /memories?project=A&facets=true` | A facets only | facets.projects contains A and B; types include B/global types | **LEAK** |
| Memory detail | `GET /memories/<B>?project=A` | 404 | 200, B memory | **LEAK** |
| Sessions list | `GET /sessions?project=A` | A only | A only; pagination works | PASS |
| Sessions facets | `GET /sessions?project=A&facets=true` | A facets only | facets.projects contains A and B | **LEAK** |
| Search | `POST /search {query:B, project:A}` | no B | no B in top-K, but A/global/legacy pass through; empty `project=` returns A+B+global | **PARTIAL / WILDCARD** |
| Search recall | global top-K then post-filter | scope-aware before truncation | `mem::search` over-fetches 10× then post-filters; unscoped fallback on missing session | **GATE FAIL** |
| Smart search | `POST /smart-search {query:B, project:A}` | no B | B memory returned | **LEAK** |
| Smart expand | `POST /smart-search {expandIds:[B], project:A}` | deny B | B observation returned | **LEAK** |
| Lessons list | `GET /lessons?project=A` | A only | A only | PASS |
| Lesson search | `POST /lessons/search {query:B, project:A}` | no B | A fuzzy hit; no B | PASS (exact project only) |
| Lesson global | `POST /lessons/search {query:global, project:A}` | explicit global visible | global lesson excluded | **SEMANTIC GAP** |
| Lessons empty | `GET /lessons?project=` | error/empty | all projects | **WILDCARD** |
| Observations | `GET /observations?sessionId=<B>&project=A` | deny | B observation returned | **LEAK** |
| Observations locate | `GET /observations/locate?ids=<B>` | scoped | B session ID returned | **LEAK** |
| Graph query | `POST /graph/query {query:B, project:A}` | no B | B node returned | **LEAK** |
| Graph node | `GET /graph/node?id=<B>&project=A` | 404 | B node + B provenance | **LEAK** |
| Graph stats | `GET /graph/stats?project=A` | A counts | global 2 nodes / 1 edge | **LEAK** |
| Graph import | `POST /graph/import-graphify` | project required | no project field; nodes/edges global | **GAP** |
| Audit | `GET /audit?project=A` | A only | A+B+lesson+agent-B entries | **LEAK** |
| Export | `GET /export?project=A` | A only | A+B+global+lessons+graph+agents | **LEAK** |
| Facets stats | `GET /facets/stats` | scoped | alpha+beta+global values | **LEAK** |
| Facet query | `POST /facets/query {matchAll:"team:beta..."}` | scoped | B memory target | **LEAK** |
| Facet get | `GET /facets?targetId=<B>` | scoped | B facet | **LEAK** |
| Replay sessions | `GET /replay/sessions` | scoped | all sessions | **LEAK** |
| Replay load | `GET /replay/load?sessionId=<B>` | scoped | B session + observations | **LEAK** |
| Timeline | `POST /timeline {anchor:ts, project:A}` | A only | A+agent-A observations; no B | PASS |
| Timeline empty | `POST /timeline {project:""}` | error/empty | all sessions | **WILDCARD** |
| Context | `POST /context {sessionId:A, project:A}` | A + explicit global | A+agent-A+global lesson; no B | PASS |
| Context empty | `POST /context {project:""}` | error | 400 | PASS |
| Patterns | `POST /patterns {project:A}` | A sessions | A sessions only | PASS |
| Profile | `GET /profile?project=A` | A only | A only | PASS |
| Reflect | `POST /reflect {project:A}` | A inputs only | graph/semantic/crystals global; only lessons filtered | **LEAK** |
| Insights | `GET /insights?project=A` | A only | A only (empty) | PASS |
| Consolidate | `POST /consolidate {project:A}` | A only | project ignored by pipeline semantic/procedural tiers | **LEAK** |
| Consolidation cron | `mem::consolidate-pipeline {tier:"all",force:true}` | per-project | no project; all summaries/memories | **LEAK** |
| Slots | `GET /slots` | project-scoped | 503 disabled; source shows one `mem:slots` bucket, no project key | **GAP** |
| Agent + project | `POST /search {project:A, agentId:one}` | A ∧ agent-one | A1 only | PASS |
| Agent + project | `POST /smart-search {project:A, agentId:one}` | A ∧ agent-one | A1+B1 | **LEAK** |
| Agent + project | `GET /observations?project=A&agentId=one` | A ∧ agent-one | B1 observation | **LEAK** |
| Empty project | `GET /memories?project=` | fail closed | all memories | **WILDCARD** |
| Empty project | `POST /search {project:""}` | fail closed | all records | **WILDCARD** |
| Empty project | `POST /smart-search {project:""}` | fail closed | all records + B lesson | **WILDCARD** |
| Empty project | `GET /sessions?project=` | fail closed | all sessions | **WILDCARD** |
| Empty project | `GET /observations?project=` | fail closed | 400 | PASS |
| Bad pagination | `GET /memories?limit=bad` | 400 | all records (params ignored) | **GAP** |
| Restart | stop/start, rerun | invariants hold | BM25 rebuilt globally (9 memories, 5 observations); all leaks persist | **GATE FAIL** |
| MCP recall | `memory_recall {query:B}` | scoped | A+B+global+agents; no project arg in schema | **LEAK** |
| MCP recall + project | `memory_recall {query:B, project:A}` | no B | project silently ignored | **LEAK** |
| MCP smart | `memory_smart_search {query:B}` | scoped | B memory + B lesson; no project arg | **LEAK** |
| MCP sessions | `memory_sessions` | scoped | all sessions; project ignored | **LEAK** |
| MCP export | `memory_export` | scoped | all projects | **LEAK** |
| MCP audit | `memory_audit` | scoped | all projects; project ignored | **LEAK** |
| MCP graph | `memory_graph_query {query:B}` | scoped | B node; no project arg | **LEAK** |
| MCP facets | `memory_facet_query {matchAll:B}` | scoped | B target; no project arg | **LEAK** |
| MCP consolidate | `memory_consolidate` | scoped | pipeline called with tier only | **LEAK** |
| MCP slots | `memory_slot_list` | scoped | 500; no project arg | **GAP** |
| MCP timeline | `memory_timeline {project:A}` | A only | no B entries | PASS |
| MCP lessons | `memory_lesson_recall {project:A}` | A only | no B | PASS |
| MCP lessons empty | `memory_lesson_recall {project:""}` | fail closed | B/global lesson returned | **WILDCARD** |
| MCP frontier/next | `project:A` | A only | A only (empty) | PASS |
| MCP save | `memory_save {project:A}` | stores A | stores A | PASS |
| MCP action | `memory_action_create {project:A}` | stores A | stores A | PASS |

## V0.4 Root causes (confirmed in source)

1. **Attribution is optional and inconsistent.** `Memory`, `Lesson`, `Action`,
   `Crystal`, and `Insight` have optional `project`; `SemanticMemory`,
   `ProceduralMemory`, `GraphNode`, `GraphEdge`, `Facet`, `AuditEntry`, and
   `MemorySlot` have none. `CompressedObservation` inherits from `Session` only
   by convention.
2. **Indexes drop project.** `SearchIndex.add` stores only `obsId`/`sessionId`;
   `VectorIndex.add` stores only embedding/session; `memoryToObservation` and
   `lessonToObservation` drop project. `rebuildIndex`/`rebuildKeywordIndex`
   index every memory and observation globally.
3. **Search filters after global top-K.** `mem::search` over-fetches 10× and
   post-filters; when a session lookup fails it lets the record through as
   "unscoped". `mem::smart-search` filters hybrid results by agent only and
   passes project only to lesson recall; `expandIds` ignores project.
4. **Detail and derived surfaces ignore scope.** `api::memory-by-id`,
   `api::observations`, `api::observations-locate`, `api::graph-query`,
   `api::graph-stats`, `api::graph-node`, `api::audit`, `api::export`,
   `api::facets/*`, and `api::replay/*` do not check ownership.
5. **Facets are computed before filtering.** `api::memories` and `api::sessions`
   compute facets from the unfiltered collection.
6. **Empty is wildcard.** `project=` is treated as "no filter" on memories,
   search, smart-search, lessons, sessions, and timeline. `__global__` is a
   literal project value, not an explicit global mode.
7. **Derived jobs are global.** `events.ts` fires
   `mem::consolidate-pipeline {tier:"all",force:true}` with no project; the
   pipeline reads all summaries/memories. `reflect` filters only lessons;
   graph/semantic/crystals stay global. `graph-extract` receives observations
   without project lineage. `facets` and `audit` have no project field.
8. **MCP is a bypass.** Only some tools expose `project`; the rest read the
   global store. Passing `project` to a tool that does not declare it is
   silently ignored.
9. **Slots are one bucket.** `KV.slots` is a single project bucket; `scope`
   only distinguishes project vs global, not which project.
10. **Agent and project do not compose with AND everywhere.** Search composes;
    smart-search and observations do not.

## V0.5 Isolation contract to implement

### Project identity

- Canonical key: normalized project string. Normalize by trimming, converting
  `\` to `/`, lowercasing a Windows drive letter, collapsing duplicate
  separators, and removing a trailing separator (except a root). Comparisons use
  the normalized key; new writes store it. Existing records are compared through
  the same normalizer so a backslash-era record matches a slash-era query.
- Reserved values: `__global__` (explicit global), `__legacy__` (unassigned
  legacy), `*` / `__all__` (all projects, admin read). Empty, missing, `null`,
  and malformed values are invalid. A real project may not use a reserved value.
- `AGENTMEMORY_DEFAULT_PROJECT` may supply the scope for legacy clients when no
  explicit project is present. If it is unset, a missing scope fails closed.

### Ownership

- `Session`: required project; source of truth for its observations.
- `CompressedObservation`: project inherited from its session; store it on write
  and fill it at index/read time for legacy observations.
- `Memory`, `Lesson`, `Action`, `Crystal`, `Insight`: project required on write;
  `__global__` only when explicitly requested.
- `SessionSummary`: inherits session project.
- `SemanticMemory`, `ProceduralMemory`: project required on derived writes.
- `GraphNode`/`GraphEdge`: project from source observations; imported graph
  requires an explicit project.
- `Facet`: project from target record at tag time.
- `AuditEntry`: project from the operation that produced it; unscoped entries
  are legacy.
- `MemorySlot`: keyed by `(project, label)`; `global` slots live in a separate
  global bucket.

### Invariants (testable)

1. Every recall-influencing record has exactly one owner: a project,
   `__global__`, or `__legacy__`.
2. Default reads are scoped. Missing/empty/malformed scope returns 400; unknown
   project returns empty (list/search) or 404 (detail).
3. Detail-by-id cannot bypass scope.
4. Search candidate selection is scope-aware before scoring, truncation, and
   reranking. No unscoped fallback.
5. Graph traversal cannot cross project boundaries through nodes or edges.
6. Derived artifacts inherit project and never combine projects.
7. Counts, facets, profiles, audit, replay, export, and slots are scoped or
   explicitly global.
8. Agent and project scope compose with AND. Wildcards are explicit.
9. Writes cannot create a record outside the caller's scope.
10. Deletes/updates cannot touch a foreign record by guessing an ID.
11. Legacy/unassigned records are never silently assigned to the current
    project; they are visible only in `__legacy__` or `*`.
12. Cross-project access is explicit, authorized (bearer), and audited.

### API semantics

- `project` is required on scoped REST reads and writes. `*` is accepted only as
  an explicit admin/all mode; `__global__` and `__legacy__` are explicit modes.
- Detail-by-id: foreign/unknown → 404; missing scope → 400.
- Search/smart-search: scope passed to the index; empty results are valid;
  missing scope → 400.
- Export/audit/snapshot: `*` is required for a true global export/audit; a
  project scope filters every collection. Unattributed collections are omitted
  from project scope and included only in `*`.
- MCP: every data-reading tool accepts `project` (or a server-configured
  default) and refuses without one. No tool may silently ignore a supplied
  `project`.
- Pagination: filtering happens before offset/limit; `total` reflects the scoped
  set.

### Migration and compatibility

- No destructive migration. Add optional `project` fields; backfill only where
  lineage is unambiguous (observation from session, summary from session, graph
  node/edge from source observation, facet from target, audit from caller).
- Unambiguous legacy records are left as `__legacy__` until an explicit
  migration classifies them.
- Migration is dry-run, backed up, idempotent, resumable, and reports counts.
- Indexes rebuild after migration; the leak matrix is rerun.
- `AGENTMEMORY_DEFAULT_PROJECT` is the only compatibility escape hatch; it is
  opt-in and documented.

## V0.6 Phase 2 implementation order

1. Add `src/state/project-scope.ts` (normalize, scope resolution, matching,
   error shapes).
2. Add project metadata to `SearchIndex`, `VectorIndex`, `HybridSearch`,
   `GraphRetrieval`; filter before scoring/truncation.
3. Thread project through `indexRecords`, `rebuildIndex`,
   `rebuildKeywordIndex`, live indexing, and `memoryToObservation` /
   `lessonToObservation`.
4. Enforce scope in `mem::search`, `mem::smart-search`, `mem::timeline`,
   `mem::context`, `mem::lesson-recall`, `mem::patterns`, `mem::profile`,
   `mem::reflect`, `mem::consolidate-pipeline`.
5. Enforce scope in REST handlers: memories, detail, sessions, observations,
   locate, search, smart-search, lessons, graph, audit, export, facets, replay,
   slots, actions, governance.
6. Add project fields to graph, audit, facets, semantic/procedural, slots;
   update derived jobs.
7. Add MCP `project` to every data tool; make missing scope fail closed.
8. Rebuild the package; dry-run upgrade on the disposable instance; rerun the
   full matrix including restart and rebuild.
9. Only if the gate passes: back up the live package and store, upgrade, rerun
   the live smoke matrix, then resume the frozen Memory workspace.

## V0.7 Gate status

Phase 0: **FAIL** (verdict B). Phase 1 contract: **this section**. Phase 2:
**completed and packaged** — see V0.8. Phase 3: **PASSED, 219/219** — see V0.8.
Phase 4: **resumed and verified** — see V0.8. The status in this paragraph is
the historical record at the time of the Phase 0 append; V0.8 supersedes it.

---

# V0.8 Final gate, live upgrade, and Memory integration (appended 2026-12-05)

> This section records the result of the fixed build. It is evidence, not a
> restatement of the contract. Every count below was read from the running
> service, not copied from the brief.

## V0.8.1 What changed in the fixed build

- Added `src/state/project-scope.ts`: canonical `normalizeProject`, scope
  resolution (`project`, `global`, `legacy`, `all`), policy sets, and an
  `AsyncLocalStorage` scope carried by the SDK proxy. Ambient scope is attached
  per invocation, so nested triggers inherit or overwrite it explicitly.
- `StateKV` wraps/stamps owned scopes, refuses cross-project same-id overwrites,
  and filters list/graph/index reads by the ambient scope. Missing or empty
  project on a data read fails closed. `*` is a read mode, never a record owner.
- Graph keys are scope-prefixed. Indexes filter before scoring, truncation, and
  reranking; search, smart search, and ID expansion take a project scope.
- Legacy attribution is explicit: a record with no trustworthy project becomes
  `__legacy__`, invisible to project reads, and is never guessed into the
  current project.
- Access-log counters are owned by the lineage of the record they count
  (memory -> lesson -> observation shard -> session -> legacy), not by the
  caller, and are not stamped with a synthetic project.
- REST and MCP admin-only surfaces (`counts`, `viewer-snapshot`, `snapshots`,
  `snapshot-create`, `snapshot-restore`, MCP `memory_snapshot_create`) require an
  explicit `project='*'`. `context`, consolidation status, and MCP
  consolidate/reflect/crystallize are single-project. MCP resources require a
  project scope and reject a mismatched URI project with
  `403 project_scope_mismatch`.
- `api::memories`, `api::memory-by-id`, `api::lesson-list`, `api::graph-query`,
  `api::audit`, `api::search`, `api::smart-search`, `api::sessions`,
  `api::observations`, and the other data reads are in `API_PROJECT_REQUIRED`;
  unscoped calls return `400 invalid_project_scope`.

## V0.8.2 Phase 3 gate: PASSED

| Run | Checks | Failures | Evidence |
|---|---|---|---|
| Cold start of the fixed build | 219 | 0 | `C:\Users\aswin-kumar-s\AppData\Local\Temp\occ-am-isolation\gate-report-run3.json` |
| Restart persistence | 207 | 0 | `C:\Users\aswin-kumar-s\AppData\Local\Temp\occ-am-isolation\gate-report-restart.json` |

The gate covered two-project leak probes, detail-by-id, search, smart search,
graph, counts, facets, audit, export, replay, pagination, MCP tools, MCP
resources, restart, and rebuild. The earlier access-log ownership warnings
disappeared after the lineage fix. A gate failure is defined as a foreign
marker, an over-filter that hides the owner's own record, or an unscoped read
that returns data.

## V0.8.3 Live baseline before upgrade

Read from the live store at REST `127.0.0.1:3111`:

| Surface | Count |
|---|---|
| Memories (`*`) | 5 |
| Lessons (`*`) | 29 |
| Sessions (`*`) | 3 |
| Observations | 6 |
| Graph nodes | 5 |
| Graph edges / actions / crystals | 0 / 0 / 0 |
| Audit entries | 187 |
| Search `radox` / legacy marker | 2 / 1 |

Attribution at baseline: memories 2 `opencode-radox` + 3 legacy; lessons 23 with
a UUID project, 3 with another UUID project, 1 with a third UUID project, and 2
empty; sessions all `/tmp/agentmemory-demo`. The UUID lesson values are not
meaningful project keys and were left untouched. The current repository project
(`n:/projects/exp/opencode-control-centre`) had 0 records.

## V0.8.4 Backup, artifact, and dry run

| Item | Value |
|---|---|
| Backup root | `C:\Users\aswin-kumar-s\AppData\Local\Temp\occ-am-isolation\backup-20261205-202826` |
| Backup contents | installed package (`pkg`, 10,434 files), live store, stream store, runtime config, tarball |
| Rollback | `backup-20261205-202826\ROLLBACK.md` (exact stop, restore, and verify commands) |
| Artifact | `artifacts\agentmemory-agentmemory-0.9.30.tgz` (1,980,199 bytes, 195 files) |
| Dry-run instance | instance 3, ports 3411/3412/3413/49434, copy of the live store |
| Dry-run boot | PID 17164 CLI, PID 10612 engine; status 200 |

The Windows `npm run build` skips the Unix `cp` steps, so `dist/viewer` and the
config files were copied manually before packing. The dry-run package was built
from the backup plus the artifact overlay; the installed and artifact
`cli.mjs`/`index.mjs` SHA256 values matched.

Dry-run results matched the baseline: memories `*`=5, `__legacy__`=3, current
project=0; lessons `*`=29 (`__legacy__`=2); sessions `*`=3; observations
demo=3; graph nodes `*`=5; search radox=2 / legacy=1; audit=187; export
memories=5, lessons=30, sessions=3; viewer 200; index 11 BM25 documents
(5 memories, 6 observations); no warnings. Unscoped counts returned 400.

## V0.8.5 Live upgrade and verification

The live CLI tree was stopped, the artifact `dist` was overlaid onto the
installed package with `robocopy /MIR`, and the installed/artifact hashes were
confirmed equal. The live service was restarted through `agentmemory.cmd`
(engine `iii.exe` and CLI node, ports 3111/3112/3113/49134) and is not
app-supervised.

Live results after the upgrade:

| Check | Result |
|---|---|
| Status | 200 |
| Memories `*` / `__legacy__` / `opencode-radox` / current repo | 5 / 3 / 2 / 0 |
| Counts | memories 5, lessons 29, sessions 3, observations 6, graph nodes 5 |
| Unscoped counts | 400 |
| Lessons `*` / sessions `*` | 29 / 3 |
| Observations (demo session) | 3 |
| Graph nodes `*` | 5 |
| Search `radox` / legacy | 2 / 1 |
| Viewer | 200 |
| Warnings | none |

MCP verification: `memory_recall` without a project returned 400;
`__legacy__` and `opencode-radox` returned 200 with their own records;
`memory_snapshot_create` without a project returned 400; `memory_consolidate`
with `*` returned 400.

Governance verification: a disposable `opencode-radox` record was created and
deleted with `project=opencode-radox` (deleted=1); a second record was left
untouched when deletion was attempted with `project=__legacy__` (notFound=1,
record still present), then deleted with its own project. A non-existent ID
under `project=__legacy__` returned `success=true, notFound=[...]`, proving the
legacy scope is accepted by the governance route without touching real legacy
data. The audit entry records `operation=delete`, the record's project, and the
reason; no probe records remain.

## V0.8.6 Memory workspace integration

The Control Centre Memory workspace now has one persistent scope selector:
`All records (admin)`, `Unattributed (legacy)`, `Global`, known project facets
from `memories?facets=true` and `sessions?facets=true`, and
`Custom project key...`. The default is All records because live attribution is
unreliable (UUID lesson projects, demo session path); a project default would
hide nearly all data. The choice is stored in `localStorage` under
`occ.memory.scope`.

- Lists, search, details, observations, links, and activity send the selected
  `project`. Health, totals, and the store-wide summary remain store-wide and
  are labeled as such.
- ID-addressed mutations use the record's own project (or `__legacy__` when
  empty, `__global__` for global records), never the current view scope.
- Add memory is enabled only in project or all-records scope. Because
  agentmemory rejects writes without a project, the All-records form requires a
  project key; a project scope prefills and locks it. Legacy and Global block
  Add with an explanation.
- Project scope notes that it includes explicitly global records, matching the
  backend's project-read rule.
- Facet counts refresh after a successful add or delete, so the selector does
  not show a stale count.
- Empty states distinguish "no records in this scope" from "no records yet" and
  offer a path back to All records.

UI verification on the final release build: All/Legacy/Global/project/custom
scope switching; custom key normalization (`N:\Projects\Exp\My-App\` ->
`n:/projects/exp/my-app`); scoped search; add and delete in project scope with
immediate facet refresh; empty states; scope persistence across reload; and
offline behavior (service stopped -> "agentmemory is not running" banner with
the last snapshot preserved, then recovery after restart). The backend counts
returned to the baseline after every disposable write.

## V0.8.7 Known limitations

- Derived-job end-to-end verification was not run: the disposable instance has
  no LLM provider, so consolidation, graph extraction, and crystallize remain
  source-level evidence only. The live service also reports no LLM provider.
- The UUID lesson project values are not meaningful keys; they are preserved as
  opaque scopes and were not rewritten.
- There are no explicit global records in the live store, so the Global scope
  shows an empty state. The route and owner semantics were verified in source
  and by the admin-read contract.
- The live service is started by `agentmemory.cmd` and is not supervised by the
  Control Centre; the app never installs, starts, or stops it.

Phase 3 is passed, the live upgrade is applied and backed up, and Phase 4 is
unblocked. Rollback remains available at the backup path above.
