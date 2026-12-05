# Agentmemory Memory Workspace — Discovery-Driven Build Prompt

> **Operator note**
> This prompt is intentionally **non-deterministic**. It defines the mission, the
> constraints, the quality bar, and a discovery protocol. It does **not** define
> the final information architecture, endpoint list, data shapes, file-level
> steps, or visual design.
>
> The implementing agent must derive those from primary sources and keep
> re-deriving them while it builds. If the agent treats any example in this file
> as authoritative without verification, it has failed the prompt.
>
> Treat this file as read-only input. Keep the discovery log and decision log in
> a separate scratch file or in the final report.

> **Prerequisite — project isolation**
> This workspace assumes agentmemory can enforce project scope. Before building
> the Memory UI, run `docs/prompts/agentmemory-project-isolation.md` and complete
> its discovery gate. If that gate finds `project` is only a query or UI filter,
> stop and implement isolation at the agentmemory layer first. A project dropdown
> in the control centre is not a substitute for backend containment.
>
> **Status (2026-12-05): PASSED.** The fixed build passed the Phase 3 gate
> 219/219 on a cold start and 207/207 after restart, the live service was
> upgraded with a backup and rollback, and the Memory workspace was resumed.
> Evidence and the scope decision are in V0.8 of the isolation prompt and in
> `docs/memory-discovery.md`.

---

## 1. Mission

Add a native **Memory** workspace to the OpenCode Control Centre at
`N:\Projects\exp\opencode-control-centre`.

The workspace must make the local **agentmemory** service genuinely usable from
inside the control centre and must be **visibly better than agentmemory's
default viewer**. It is not a port of the viewer, not an iframe, and not a
re-skin. It should feel like a first-class part of the control centre.

A successful result lets a developer:

- understand what their agents remember,
- find the right memory, session, lesson, action, or related artifact,
- act on it safely,
- and recover cleanly when agentmemory is missing, stopped, unauthorized, or
  degraded —

without opening the default viewer.

## 2. Operating stance: explore → verify → decide → build → re-verify

This is a discovery-driven task, not a transcription task.

- **The brief is a map, not the territory.** Every endpoint, field, count, file
  path, function name, UI pattern, and behavior mentioned here is an unverified
  lead until you confirm it against a primary source.
- **Primary sources win over this prompt.** The installed agentmemory package,
  its generated REST reference, its viewer source, the live service, the
  control-centre source, and the running app are authoritative. This document
  is not.
- **Do not ask the user for information you can discover yourself.** Ask only
  when a decision is genuinely product-level, irreversible, or blocked by
  credentials or consent.
- **Keep an evidence log.** Every material claim gets a source, a method, an
  observed result, and a verification status.
- **Keep a decision log.** Every significant architecture or UX choice gets the
  alternatives considered and the evidence that settled it.
- **Prefer small experiments over large guesses.** Probe first, then implement.
- **When evidence contradicts the brief, follow the evidence.** Record the
  contradiction and update the plan. Do not force the code to match the prompt.
- **Reality-check continuously.** Discovery does not stop when coding starts.
  Re-probe before each view, after each integration step, and whenever a
  response or behavior surprises you.

## 3. What to explore first

Do not start with code. Start with a map of the territory.

### 3.1 The host application

Discover, from the actual repository:

- how pages, navigation, routing, state, and refresh work;
- how the frontend talks to Rust and how commands are registered;
- the design tokens, themes, accents, typography, spacing, and component
  patterns that already exist;
- how modals, confirmations, toasts, clipboard actions, and keyboard shortcuts
  are implemented;
- how settings are stored, migrated, and validated;
- the CSP and the security invariants documented in the repo;
- the test, lint, format, and syntax-check commands;
- the existing patterns for lazy loading, empty states, error handling, and
  event delegation.

Read the relevant documentation and source files. Do not infer conventions from
this prompt.

### 3.2 The installed agentmemory service

Locate the installed package (do not assume a global path; discover it). Then
inspect, at minimum:

- the package version and README;
- the generated REST API reference or equivalent route inventory;
- the viewer bundle, which is often the best documentation of real request
  patterns, edge cases, and field usage;
- any shipped server/plugin source that reveals request validation, response
  envelopes, error codes, and auth behavior;
- feature flags, consolidation settings, provider/LLM requirements, and
  retention behavior;
- how the secret is generated, stored, and overridden by environment;
- the data directory and runtime config.

### 3.3 The live service

Probe the running service directly. Discover:

- which ports are actually listening and what each one serves;
- which endpoints require auth and which do not;
- the difference between "not running", "unauthorized", "degraded", and
  "empty";
- the real response envelopes, optional fields, pagination, cursors, and error
  shapes;
- which write endpoints mutate state, what they return, and what side effects
  they have;
- what the current data actually looks like: populated domains, empty domains,
  truncated graphs, missing profiles, and stale sessions.

Never print the secret. Read it only inside the probe process or Rust client.
Redact it from every output.

### 3.4 The default viewer

Open the default viewer and treat it as a UX teardown, not a template:

- capture screenshots of every major surface;
- inspect the accessibility tree and keyboard behavior;
- list what works, what is confusing, what is noisy, and what is missing;
- identify which problems are caused by the data model and which are caused by
  presentation;
- note what users would genuinely miss if it disappeared.

### 3.5 The user's workflow

Infer the jobs a developer wants to do from a control centre: find a project,
understand what was learned, inspect a session, resolve a blocked action, check
health, and get back to work. Validate those jobs against the real data and the
host app's existing flows.

## 4. Discovery gates

Do not pass a gate on assumptions. At each gate, stop, write down what changed,
update the plan, and only then continue.

### Gate 0 — Repo and constraint map

- Repo structure, conventions, state flow, command boundary, CSP, settings,
  tests.
- A written list of non-negotiable constraints (see §5).
- No production code yet.

### Gate 1 — Agentmemory contract map

- A verified read contract table: purpose, method, path, auth, query/body,
  response envelope, pagination, empty state, error states.
- A verified write contract table: purpose, method, path, body, response, side
  effects, confirmation requirements, idempotency/retry behavior.
- An auth matrix: no secret, missing secret, wrong secret, valid secret, env vs
  file.
- A field-shape inventory from at least one real record per domain, plus one
  empty response per domain where possible.
- A list of domains that exist but are not worth a dedicated view.

### Gate 2 — UX teardown and IA hypothesis

- A side-by-side critique of the default viewer and the control centre.
- A first IA hypothesis grounded in user intent, not in the viewer's tab list.
- A rationale for every proposed view: what job it does, what data it needs, why
  it deserves navigation.
- At least one revision of the IA after seeing the real data. If no revision was
  needed, write down why the first hypothesis survived.

### Gate 3 — Architecture decision record

- How the frontend reaches agentmemory and why.
- How the secret is resolved and kept out of the webview.
- The error taxonomy and how the UI branches on it.
- Lazy-loading and refresh strategy.
- Polling vs events, with evidence for the choice.
- Threat model for loopback-only access, URL validation, untrusted content, and
  destructive actions.

### Gate 4 — Vertical slice

- One thin end-to-end path: probe → bootstrap → overview → one list → one detail
  → one safe action.
- Validated with live data, one empty state, one error state, and one
  unauthorized state.
- Only after this slice works should you expand horizontally.

### Gate 5 — Full surface and red-team review

- Every shipped view tested against live, empty, error, unauthorized, and
  degraded conditions.
- Keyboard-only path, screen-reader semantics, light/dark/accent, narrow and
  wide windows.
- Security checks and a side-by-side UX comparison.
- Discovery log and decision log are complete enough for a reviewer to
  reproduce the conclusions.

## 5. Non-negotiable constraints

These are constraints, not an implementation blueprint. How you satisfy them is
for you to discover and justify.

1. **Native UI only.** No iframe, embedded webview, or remote page. Do not load
   the default viewer inside the app.
2. **No new frontend framework or bundler.** Follow the existing vanilla ES
   module patterns unless the repository already provides a different sanctioned
   pattern.
3. **The secret never reaches the frontend.** No secret in settings storage,
   `localStorage`, `sessionStorage`, DOM, logs, toasts, error messages, or the
   webview network panel.
4. **All agentmemory HTTP goes through the trusted backend.** Keep the existing
   CSP intact; do not add a direct browser-to-agentmemory connection.
5. **Loopback only.** Validate scheme, host, port, and path. No arbitrary URLs,
   no generic SSRF proxy.
6. **No auto-install, auto-start, or auto-modification** of agentmemory.
   Onboarding may provide copyable commands; it must not execute them.
7. **No destructive action without explicit confirmation.** Explain the
   consequence, not just "Are you sure?".
8. **No fake success.** Await the real response, surface typed errors, and keep
   the user's data/selection intact on failure.
9. **Treat all agentmemory content as untrusted text.** Escape it. Never inject
   memory, lesson, observation, or audit content into HTML unescaped.
10. **Do not regress the host app.** Memory must load lazily; startup must not
    fail or slow down when agentmemory is down. Existing pages, shortcuts,
    themes, and tests must keep working.

## 6. Product direction to test, not to assume

The following are hypotheses. Validate, revise, or reject them with evidence.

### 6.1 Information architecture

The default viewer's tab list is a **data inventory**, not an information
architecture. Derive the navigation from user intent.

A plausible starting hypothesis is intent-based grouping such as:

- **Overview** — what changed, what needs attention, what is recent.
- **Knowledge** — memories, lessons, crystals, graph, profile.
- **Work** — sessions, actions, replay.
- **System** — activity/audit, health.

Do not ship a group or view just because it exists in the API. A view must earn
its place by supporting a real job, having meaningful data or a useful empty
state, and being better than folding it into another view.

### 6.2 Scope

A single persistent project scope is likely better than per-tab dropdowns. But
discover what a "project" value actually is in agentmemory, which endpoints
support filtering, which domains are inherently global, and how project values
map to real workspace folders. Do not fabricate links.

This section depends on the isolation prerequisite above. Do not design the
scope UI until the isolation contract exists and the two-project leak matrix
passes. The UI may present scope; it must not create the illusion of scope.

### 6.3 Overview

An attention-first overview is likely better than a KPI wall plus a live feed.
Discover what "attention" means with real data: health problems, decaying
lessons, blocked actions, stale sessions, missing graph data, disabled
consolidation, empty domains. If the data cannot support an attention queue,
design the honest alternative instead of inventing signals.

### 6.4 Detail and action

Master–detail is likely better than modal-only browsing for high-volume
entities. Test it with small and large data. Inline actions should be visible,
confirmed where needed, and disabled with a visible reason when the prerequisite
is missing.

### 6.5 Cross-linking

The control centre can plausibly open project folders, files, sessions, and
launch flows that the default viewer cannot. Discover what the host app can
actually open safely, how project values resolve, and what to do when they do
not. Never make a dead link look active.

### 6.6 Live behavior

A quiet "N new" signal is likely better than a noisy live feed. Discover the
real cost of polling, the service's streaming options, and what happens when the
connection drops. Choose the simplest approach that is honest about freshness.

### 6.7 Visual language

The workspace should use the control centre's existing tokens, themes, accents,
type scale, and component patterns. Do not copy the default viewer's dark-only
palette, 9px uppercase labels, glossary clutter, or terminal-command blocks.
Body text must remain readable; status must not rely on color alone.

### 6.8 Search and empty states

A grouped global search is likely more useful than per-tab search. Discover
which endpoints search which domains, what they actually return, and how to
present mixed results honestly. Every view needs a meaningful empty state, not
a blank panel.

## 7. Continuous discovery during the build

Discovery is not a phase; it is a habit.

- **Before each view:** re-probe the exact endpoint, inspect one real record,
  inspect one empty response, and inspect one error response.
- **After each view:** compare it with the default viewer, capture a screenshot,
  and write one sentence explaining why the new version is better.
- **Before each write action:** discover side effects, validation, error codes,
  and retry behavior. Test with disposable data where safe. Clean up after
  yourself.
- **Whenever an assumption fails:** stop. Reproduce the failure with a direct
  probe. Inspect the viewer or server source for the real pattern. Update the
  evidence log. Re-plan before coding around it.
- **Whenever the package or service changes:** re-read the relevant docs and
  re-probe. Do not trust cached shapes.
- **Every few implementation steps:** run a reality check — does the app still
  start without agentmemory? Do existing pages still work? Is the secret still
  absent from the frontend? Are empty/error states still handled?
- **Keep a "known unknowns" list** and burn it down. If a new unknown appears,
  add it and resolve it before it becomes an implicit assumption.

## 8. Experiment recipes

Use these as patterns, not as a fixed script.

### 8.1 Auth matrix

Reproduce: no secret, missing secret file, wrong secret, valid secret, env
override vs file. Record the exact status codes and error bodies. Never print the
secret or paste it into a command whose output is captured.

### 8.2 Contract probe

For each endpoint you plan to use:

1. Find its method/path in the generated reference or viewer source.
2. Send the smallest valid request.
3. Record status, envelope, required/optional fields, pagination, and errors.
4. Repeat with an invalid/empty parameter to learn the validation behavior.
5. Verify the same call from the Rust client, not only from a shell.

### 8.3 Shape probe

Fetch one real record and one empty collection per domain. List which fields are
stable, which are optional, and which are polymorphic. Do not design a view
around a field you have only seen once unless you handle its absence.

### 8.4 Write probe

Create disposable data where the API allows it (memory, action, lesson, etc.).
Read it back. Observe side effects, audit entries, and returned envelopes. Then
delete or clean it up. Document confirmation and retry requirements.

### 8.5 Failure probe

Prefer a closed port or a deliberately bad config over stopping a real service.
Exercise unreachable, timeout, unauthorized, validation, not-found, server error,
and oversized response. Verify the UI's typed states and that no secret leaks
into the message.

### 8.6 UX probe

Capture the default viewer's screens and accessibility tree. Inspect the control
centre's tokens and components. Build a side-by-side comparison for at least the
overview, a list/detail surface, and the onboarding/error state.

### 8.7 Scale probe

Test 0, 1, many, and truncated data. Check pagination, long content, many tags,
large graphs, long file paths, and narrow windows. Decide what to cap and how to
say so honestly.

### 8.8 Security probe

Search the frontend for secret access, inspect `store.json`, inspect webview
network traffic, and try to trigger errors with the secret in the input. Verify
redaction. Confirm the CSP is unchanged. Confirm the URL validator rejects
non-loopback hosts.

## 9. Evidence and reporting

Maintain a discovery log with at least:

| ID | Claim or question | Source | Method | Observed result | Verified? | Impact |
|----|-------------------|--------|--------|-----------------|-----------|--------|

Maintain a decision log with at least:

| Decision | Alternatives considered | Evidence | Reversible? |
|----------|-------------------------|----------|-------------|

The final report must include:

- what you discovered that contradicted this brief;
- the final information architecture and why each view exists;
- the verified contract table for every endpoint used;
- the auth/error-state matrix;
- security evidence (secret handling, CSP, URL validation, escaping);
- screenshots of the shipped workspace in light/dark and narrow/wide layouts;
- a side-by-side UX comparison with the default viewer;
- known limitations and the next unknowns worth exploring.

No "done" claim without evidence.

## 10. Acceptance criteria

A reviewer must be able to verify all of these:

1. **Native, not embedded.** No iframe, no embedded viewer, no CSP weakening.
2. **Secret safe.** The secret never appears in the frontend, settings storage,
   DOM, logs, errors, or webview network traffic. Loopback-only validation works.
3. **Lazy and resilient.** The app starts and all existing pages work when
   agentmemory is stopped, unauthorized, or empty. Memory shows an actionable
   state, not a crash.
4. **Honest coverage.** Every shipped view is backed by verified data and has
   live, empty, and error states. No dead tabs, no invented fields, no fake
   counts.
5. **Better IA.** Navigation is organized by user intent, not a 12-tab data
   inventory. Each view has a written reason to exist.
6. **Scope and cross-links.** Project scope persists and is truthful about
   global domains. Project/file/session links navigate or copy honestly.
7. **Safe actions.** Destructive and expensive actions confirm, explain
   consequences, disable with reasons, and never fake success.
8. **Readable and accessible.** Readable type, light/dark/accent support,
   keyboard operation, visible focus, semantic roles, reduced motion, and a
   non-visual fallback for the graph.
9. **Checks pass.** The repository's syntax check, tests, lint, format check, and
   Rust check pass. No uncaught console errors in the manual matrix.
10. **Evidence of discovery.** The discovery log shows verified contracts and
    experiments; the IA was revised at least once after seeing real data, or the
    report explains why the first hypothesis survived.
11. **Measurably better.** The side-by-side comparison identifies concrete
    improvements in navigation, scoping, cross-linking, readability, keyboard
    use, and failure handling — not just "looks nicer".

## 11. Anti-patterns

Reject these explicitly:

- Treating this brief as a specification.
- Copying the default viewer's 12 tabs or CSS.
- Embedding the viewer in an iframe or webview.
- Putting the secret in the frontend, settings file, or error text.
- Building a generic "fetch any URL" backend proxy.
- Hardcoding counts, field shapes, or endpoint behavior without verification.
- Assuming a 401 means the service is down.
- Building every view before validating one vertical slice.
- Inventing project links, relations, or actions that the API cannot support.
- Optimistic writes or success toasts without a confirmed response.
- Skipping empty, error, unauthorized, or degraded states.
- 9px body text, low contrast, color-only status, or mouse-only flows.
- Adding a framework, bundler, chart library, or graph library without a strong
  discovered need.
- Auto-installing or auto-starting agentmemory.

## 12. Stop conditions and escalation

Proceed autonomously through discovery and implementation. Stop and ask only
when:

- a product decision has an irreversible UX or data impact;
- a required credential, permission, or user consent is missing;
- a destructive action would touch real user data without explicit approval;
- a security ambiguity cannot be resolved from the repository's documented
  invariants;
- the live service is unavailable and cannot be safely started for probing.

Otherwise: document the assumption, design the experiment, verify it, and keep
moving.

## 13. First response required from the agent

Before writing production code, reply with:

1. A concise discovery plan for the repository, the installed package, the live
   service, the default viewer, and the host app's UX patterns.
2. The hypotheses from this brief that you intend to test first.
3. The first five experiments, each with a success criterion and a cleanup plan.
4. The evidence-log and decision-log templates you will maintain.
5. Any genuine blockers or product-level questions.

Then execute Gate 0 and Gate 1. Do not write production code before Gate 1 is
complete. After that, build in thin vertical slices and keep re-verifying.

The measure of success is not that the implementation matches this document.
It is that the implementation matches reality, and that the evidence proves it.
