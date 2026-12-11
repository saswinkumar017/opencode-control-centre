# Memory Workspace UI/UX Enhancement — Discovery-Driven Build Prompt

> **Operator note**
> This prompt is intentionally **non-deterministic**. It defines the mission,
> the constraints, the quality bar, and a discovery protocol. It does **not**
> define the final information architecture, component list, interaction model,
> or visual design.
>
> The implementing agent must derive those from primary sources and keep
> re-deriving them while it builds. If it treats any example in this file as
> authoritative without verification, it has failed the prompt.
>
> Treat this file as read-only input. Keep the discovery log and decision log in
> separate scratch files or in the final report.

---

## 1. Mission

Enhance the **Memory** page of the OpenCode Control Centre at
`N:\Projects\exp\opencode-control-centre` from a working data viewer into a
first-class memory workspace.

The page already reads and writes agentmemory through the Rust proxy. The
enhancement is about **UI/UX quality**: making a developer able to orient
quickly, find the right memory, understand where it came from, judge whether it
is trustworthy, correct it safely, and reuse it deliberately across projects.

A successful result:

- answers "what is in memory, and what needs my attention?" in one screen;
- makes project scope an obvious, persistent mode rather than a dropdown;
- shows provenance without requiring a second tab;
- distinguishes project, shared/global, legacy, and unlinked memory honestly;
- makes search, filtering, and keyboard navigation feel like one system;
- handles empty, sparse, offline, unauthorized, disabled, and degraded states;
- stays readable in light, dark, and accent themes, narrow and wide windows;
- does not regress any existing behavior, shortcut, or test.

It must be **visibly better** than both the current Memory page and the default
agentmemory viewer. It is not a port of the viewer.

Related documents, already in the repository:

- `docs/prompts/agentmemory-memory-workspace.md` — the original integration
  brief and non-negotiables.
- `docs/prompts/agentmemory-project-isolation.md` — backend isolation contract.
- `docs/memory-discovery.md` — verified discovery and decisions so far.
- `docs/UI-REVIEW.md`, `docs/UX-REVIEW.md` — existing host-app reviews.

If this prompt conflicts with the integration brief on security or host-app
invariants, that brief wins. On the Memory page's UX, this prompt wins.

## 2. Operating stance: audit → hypothesize → slice → verify

- **The brief is a map, not the territory.** Every observation below is a lead,
  not a conclusion.
- **Primary sources win.** The running app, the live service, the installed
  agentmemory package, its viewer, and the repository's own docs and tokens are
  authoritative. This document is not.
- **Do not ask for information you can discover yourself.** Ask only when a
  decision is genuinely product-level, irreversible, or blocked by consent.
- **Keep an evidence log.** Every material claim gets a source, method, observed
  result, and verification status.
- **Keep a decision log.** Every significant IA or interaction choice gets the
  alternatives considered and the evidence that settled it.
- **Prefer small experiments over large guesses.** Probe before redesigning.
- **When evidence contradicts the brief, follow the evidence.** Record the
  contradiction and update the plan.
- **Reality-check continuously.** Discovery does not stop when coding starts.
- **Distinguish "looks better" from "works better".** Every redesign claim
  needs a job, a comparison, and a test.

## 3. What to explore first

### 3.1 The current Memory page

Read the actual implementation and use the running app. Map:

- page structure, tabs, scope controls, search, banners, and action buttons;
- every view: overview, memories, lessons, sessions, links, activity;
- every state: loading, empty, error, offline, unauthorized, disabled,
  malformed, stale, partial;
- list/detail behavior, pagination, page sizes, selection persistence, and what
  happens when data refreshes under a selection;
- the search flow: when it runs, what it searches, where results appear, how
  they are grouped, and how they return to a tab;
- keyboard behavior: global shortcuts, tab handling, list navigation, focus
  after re-render, Escape, Enter, and the `/` focus path;
- dialog behavior: add memory, observation modal, confirmations, toasts;
- the scope model: All records, project, Unattributed, Global, custom key,
  persistence, normalization, counts, and stale-row protection;
- where project ownership is shown per record, and where it is not.

Capture screenshots and an accessibility tree at several widths and themes.
List what works, what is noisy, what is missing, and what is actively
misleading.

### 3.2 The real data

Probe the live service and a disposable instance if possible. Record:

- counts per domain and how sparse they are;
- how many distinct project owners exist, and how many are meaningful;
- legacy and global record counts;
- field shapes and optional fields for each domain;
- long content, many tags, many files, deep paths, truncated HTML responses;
- which views have data worth a first-class destination and which are empty.

Do not design for an imaginary rich dataset. Design for the real one and make
the empty and sparse states excellent.

### 3.3 The default viewer

Treat it as a UX teardown, not a template:

- capture every major screen;
- inspect its accessibility tree and keyboard model;
- list what it does better than the Control Centre page;
- list what the Control Centre already does better;
- identify what users would genuinely miss if it disappeared.

### 3.4 The host design system

Read the real tokens, themes, accents, type scale, spacing, radii, component
patterns, and existing page conventions. Reuse them. Do not import the default
viewer's dark-only palette, tiny uppercase labels, glossary clutter, or terminal
command blocks.

### 3.5 The user's jobs

Infer and validate jobs such as:

- "Is memory working, and what changed?"
- "What does my agent remember about this project?"
- "Where did this memory come from, and can I trust it?"
- "This memory is wrong or stale; how do I correct it safely?"
- "This lesson is useful to another project; how do I reuse it?"
- "Which project does this belong to, and why is it unattributed?"
- "Search across everything without losing my place."
- "Something is broken; what is the next step?"

Validate these against real usage and real data. Reject jobs the product cannot
support honestly.

## 4. Discovery gates

Do not pass a gate on assumptions. At each gate, write down what changed,
update the plan, and only then continue.

### Gate 0 — Current-state map

- A written inventory of the Memory page's structure, states, and interactions.
- Screenshots and accessibility notes at narrow/wide and light/dark/accent.
- A ranked list of UX problems, each with evidence: what job it blocks, what
  the user sees now, and why that is worse than the alternative.
- A list of what must not change.

### Gate 1 — Data and service contract

- Verified read/write table for every endpoint the page uses.
- Field-shape inventory with real and empty records per domain.
- Project owner inventory: meaningful, UUID, demo, legacy, global.
- Error taxonomy: offline, unauthorized, disabled, not found, bad request,
  server error, timeout.
- What the page can do today that it should keep, and what it cannot do without
  a backend change.

### Gate 2 — IA and interaction hypothesis

- A first information architecture grounded in jobs, not the current six tabs.
  Tabs may survive, merge, or disappear. Justify each destination.
- At least one revision after seeing real data and testing the first hypothesis.
  If no revision was needed, explain why.
- A scope model: what scope is, where it is shown, how it persists, and how it
  interacts with search, tabs, and selection.
- A classification model for project, shared/global, legacy, and unlinked
  records.
- A search model: global vs view-local, explicit vs live, grouping, keyboard
  navigation, and return-to-context.
- A sharing/reuse model that is honest about what the backend supports. Do not
  design a UI for a capability that does not exist; mark the backend gap.

### Gate 3 — Architecture and state

- How views load lazily, cache, refresh, and abort stale requests.
- How selection survives refresh, pagination, search, scope change, and
  tab change.
- What persists across reload: scope, tab, page size, filters, selection.
- How errors are typed and rendered without losing current data.
- ARIA roles, live regions, focus restoration, and reduced-motion behavior.
- A threat model for untrusted content, URL validation, and destructive
  actions.

### Gate 4 — Vertical slice

- One thin end-to-end path: open Memory → orient → switch scope → search →
  open one result → inspect provenance → perform one safe action → return.
- Validated with live data, one empty state, one error state, and one
  unauthorized state.
- Only then expand horizontally.

### Gate 5 — Full surface and red-team review

- Every shipped view tested in live, empty, sparse, error, unauthorized,
  disabled, and degraded conditions.
- Keyboard-only path, screen-reader semantics, light/dark/accent, narrow/wide.
- No horizontal overflow, no nested scroll traps, no focus loss.
- Regression checks for existing pages, shortcuts, themes, and tests.
- Discovery and decision logs complete enough for a reviewer to reproduce the
  conclusions.

## 5. Non-negotiable constraints

1. **Native UI only.** No iframe, embedded viewer, or remote page.
2. **No new frontend framework or bundler.** Follow the existing vanilla ES
   module patterns unless the repository already sanctions something else.
3. **The secret never reaches the frontend.** No secret in storage, DOM, logs,
   toasts, errors, or webview traffic.
4. **All agentmemory HTTP stays in the trusted Rust backend.** Keep the CSP
   intact. No direct browser-to-agentmemory connection.
5. **Loopback only.** No arbitrary URLs, no generic proxy.
6. **No destructive action without explicit confirmation** that explains the
   consequence. No fake success.
7. **Treat all agentmemory content as untrusted text.** Escape it. Never inject
   memory, lesson, observation, audit, or graph content as HTML or Markdown.
8. **Do not regress the host app.** Memory stays lazy; startup and other pages
   must work when agentmemory is down. Existing shortcuts, themes, and tests
   keep working.
9. **Do not invent data or capabilities.** If the API cannot provide it, do not
   render it. If a feature needs a backend change, say so explicitly.
10. **No new chart, graph, or UI library** unless discovery proves a real need
    and the repository's constraints allow it.

## 6. Product direction to test, not to assume

The following are hypotheses derived from the current implementation. Validate,
revise, or reject each with evidence.

### 6.1 Scope is a mode, not a filter

The current scope control is a flat select whose longest values are project
paths. Test a searchable, grouped scope control with counts and status, and a
visible scope banner when the mode is All records or Unattributed. Test whether
scope should survive across reload, and whether it should be pinned per project
entry.

Do not hide the distinction between "All records (admin)", "Global", and
"Unattributed". They are different datasets, not synonyms.

Project-level controls (create project, link/unlink agentmemory, managed
AGENTS.md block status) belong on this page. If they currently live only on the
Agents page, test bringing them here and leaving Agents with a read-only status
badge and deep link.

### 6.2 Classification in the aggregate view

In the All-records view, records from different owners are currently mixed in
one list. Test grouping by owner, an owner chip on every row, collapsible
groups, and a filter that can isolate one owner. Keep the legacy bucket
separate. Never silently merge an unattributed record into a project.

### 6.3 Overview earns its place or disappears

The current overview is a count wall plus mini-lists plus problems plus flags.
Test an attention-first overview: what is broken, what is stale, what is
unattributed, what changed recently, and one clear next step. If the data
cannot support an attention queue, design the honest alternative instead of
inventing signals.

### 6.4 List/detail continuity

Test master-detail with stable selection, a pinned detail that survives
pagination, breadcrumb context, and a way back. Test whether the split should
collapse to list → detail on narrow windows instead of stacking both with
independent scroll heights. Test whether opening a record from search should
land in its tab with the detail pinned.

### 6.5 Provenance is part of the record

Test showing, in the detail pane: project owner, origin channel, capture time,
source session, source observations, supersedes/related chain, and file paths.
Cross-links should navigate within Memory, not dead-end. A link that cannot be
resolved should say so.

### 6.6 Search as one system

Test a scoped search indicator, grouped results, result counts, keyboard
selection, recent searches, clear-and-return, and no full-page takeover that
loses the tab context. Test explicit search versus debounced live search against
the real service cost.

### 6.7 Sharing and reuse

The user wants memory from one project to be useful to another. Test what the
backend can actually do:

- shared/global records visible to every project;
- copy-on-borrow with provenance;
- a reference-only bookmark that the UI resolves from the source scope.

Do not fake cross-project reads. If only copy is possible, the UI must say that
the copy is a snapshot. If sharing requires a write to `__global__`, treat it as
an admin action with a clear consequence.

### 6.8 Density and readability

Test a denser, table-like treatment for audit and lists versus card-per-record.
Keep body text readable. Remove decorative micro-labels where they reduce
legibility. Status must never rely on color alone.

### 6.9 Responsive and accessible

Test 320–480 px, 768 px, 1120 px, and wide. Avoid two independently scrolling
panes on small screens. Verify tab semantics, roving tabindex, aria-live for
result and list updates, focus after re-render, 44 px targets where appropriate,
contrast, reduced motion, and a text-first graph representation.

### 6.10 State persistence

Test what should persist: scope, active tab, page size, filters, search query,
selected record, and scroll position. Persist too much and the page becomes
haunted; persist too little and every reload loses context. Decide with
evidence and document it.

## 7. Continuous discovery during the build

- **Before each view:** re-probe the exact endpoint, inspect one real record,
  one empty response, and one error response.
- **After each view:** compare with the previous version and the default
  viewer, capture a screenshot, and write one sentence explaining why it is
  better.
- **Before each action:** discover side effects, validation, error codes, and
  retry behavior. Test with disposable data where safe. Clean up.
- **Whenever an assumption fails:** stop, reproduce with a direct probe,
  inspect the viewer or server source, update the evidence log, and re-plan.
- **Every few steps:** run a reality check. Does the app still start without
  agentmemory? Do other pages still work? Is the secret still absent? Are
  empty and error states still handled?
- **Keep a known-unknowns list** and burn it down before it becomes an implicit
  assumption.

## 8. Experiment recipes

### 8.1 UI teardown

Screenshot every view and state. Extract the accessibility tree. Tab through
every interactive element and record focus order, visible focus, and dead ends.

### 8.2 Job walkthrough

For each validated job, write the current shortest path, count the steps and
context switches, and compare with the proposed path. Keep the comparison.

### 8.3 Shape probe

Fetch one real and one empty record per domain. List stable, optional, and
polymorphic fields. Do not design around a field seen only once unless its
absence is handled.

### 8.4 Scale probe

Test 0, 1, many, and truncated data. Long content, many tags, many files, deep
paths, large graph, and a full audit page. Decide what to cap and how to say so.

### 8.5 Failure probe

Prefer a closed port or bad config over stopping a real service. Exercise
unreachable, timeout, unauthorized, validation, not-found, server error, and
oversized response. Confirm no secret leaks and no current data is lost.

### 8.6 Comparison probe

For overview, a list/detail surface, and search, write a side-by-side table:
default viewer vs old Memory page vs new Memory page, on navigation, scoping,
provenance, readability, keyboard, failure handling, and empty states.

## 9. Evidence and reporting

Maintain a discovery log:

| ID | Claim or question | Source | Method | Observed result | Verified? | Impact |
|----|-------------------|--------|--------|-----------------|-----------|--------|

Maintain a decision log:

| Decision | Alternatives considered | Evidence | Reversible? |
|----------|-------------------------|----------|-------------|

The final report must include:

- what contradicted this brief;
- the final IA and why each view exists;
- the scope and classification model;
- the state-persistence table;
- screenshots in light/dark/accent and narrow/wide;
- the accessibility evidence;
- the failure-state matrix;
- the side-by-side UX comparison;
- the backend gaps that block sharing or borrowing;
- known limitations and next unknowns.

No "improved" claim without evidence.

## 10. Acceptance criteria

A reviewer must be able to verify:

1. **Job-led IA.** Every destination has a written job and real data or a
   useful empty state. No dead tabs.
2. **Scope clarity.** Project, All records, Global, Unattributed, and custom key
   are visibly distinct, persistent, and never silently mixed. Stale rows do
   not survive a scope switch.
3. **Classification.** Aggregate rows show their owner; legacy is separate;
   shared/global records are labeled as shared.
4. **Provenance.** A record's detail shows where it came from and links resolve
   or explain why they cannot.
5. **Search coherence.** Search is scoped, grouped, keyboard-operable, and
   returns to context without losing the tab or selection.
6. **Honest actions.** Sharing, borrowing, adding, and forgetting do exactly
   what the backend supports, with confirmation and real success/failure.
7. **Resilience.** Offline, unauthorized, disabled, empty, sparse, malformed,
   and partial states are distinct and actionable. Other pages still work.
8. **Accessibility.** Keyboard-only path, visible focus, semantic roles,
   live-region updates, reduced motion, contrast, and text-first graph.
9. **Responsive.** No horizontal overflow, no nested scroll trap, no lost
   context at narrow widths.
10. **Themes.** Light, dark, and accent variants are all readable.
11. **Checks pass.** Syntax check, tests, lint, format, and Rust checks pass.
    No uncaught console errors in the manual matrix.
12. **Measurably better.** The comparison identifies concrete improvements,
    not just "looks nicer".
13. **No fabrication.** No invented fields, counts, capabilities, links, or
    endpoints.

## 11. Anti-patterns

Reject explicitly:

- Redesigning before auditing the current page and real data.
- Copying the default viewer's tab list or CSS.
- Keeping a tab only because it already exists.
- A scope dropdown that does not say what the current mode means.
- Treating "All records" as "Global".
- Merging legacy records into a project.
- Showing a project chip only in detail, not in the list.
- A search that replaces the page and loses context.
- Two independently scrolling panes on a narrow screen.
- 9 px body text, low contrast, or color-only status.
- Mouse-only interactions or focus lost after re-render.
- Optimistic writes or success toasts without a confirmed response.
- Building a share/borrow UI the backend cannot back.
- Adding a framework, bundler, chart library, or graph library without a
  discovered need.
- Regressing existing pages, shortcuts, themes, or tests.

## 12. Stop conditions and escalation

Proceed autonomously through discovery and implementation. Stop and ask only
when:

- a product decision has an irreversible UX or data impact;
- a required credential, permission, or consent is missing;
- a destructive action would touch real user data without explicit approval;
- a desired sharing feature requires a backend change the user must approve;
- the live service is unavailable and cannot be safely started for probing.

Otherwise: document the assumption, design the experiment, verify it, and keep
moving.

## 13. First response required from the agent

Before writing production code, reply with:

1. The current-state map plan: views, states, interactions, keyboard, and
   accessibility.
2. The data and service probes you will run, with cleanup.
3. The first IA hypothesis and the jobs it serves.
4. The first five experiments, each with a success criterion and a cleanup
   plan.
5. The evidence-log and decision-log templates.
6. Any genuine blockers or product-level questions.

Then execute Gate 0 and Gate 1. Do not redesign before they are complete.
After that, build one vertical slice, re-verify it, and expand.

The measure of success is not that the implementation matches this document.
It is that the Memory page better serves real developer jobs, and the evidence
proves it.
