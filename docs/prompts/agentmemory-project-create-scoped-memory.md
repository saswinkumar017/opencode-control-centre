# New Project → Agentmemory Link → Project-Only Memory — Discovery-Driven Build Prompt

> **Operator note**
> This prompt is intentionally **non-deterministic**. It defines the mission,
> the contracts, the discovery protocol, and the quality bar. It does **not**
> define the final UI, command names, storage fields, or file-level steps.
>
> The implementing agent must derive those from primary sources and keep
> re-deriving them while it builds. If it treats any example in this file as
> authoritative without verification, it has failed the prompt.
>
> Treat this file as read-only input. Keep the discovery log and decision log in
> separate scratch files or in the final report.

---

## 1. Mission

In the OpenCode Control Centre at `N:\Projects\exp\opencode-control-centre`,
make this end-to-end flow real and safe:

1. The user creates a **new project folder**.
2. The new project is put under **agentmemory control** at project level.
3. Opening that project lists **only that project's memories**.

The third step is the acceptance test for the first two. A project that is
"linked" but still shows another project's memories, or a global dump, has
failed.

Related briefs already in the repository:

- `docs/prompts/agentmemory-project-isolation.md` — backend isolation
  contract. Its evidence is a prerequisite; do not redo it.
- `docs/prompts/agentmemory-memory-workspace.md` — Memory workspace UX.
- `docs/prompts/agentmemory-project-link-agents-md.md` — project linking and
  the managed AGENTS.md block.
- `docs/prompts/agentmemory-memory-uiux-enhancement.md` — Memory page UI/UX.
- `docs/memory-discovery.md` — verified discovery so far.

Reuse those features. Do not build a second project registry, a second scope
control, or a second AGENTS.md writer.

## 2. What the flow must mean

Do not assume the meaning of "make it agentmemory control". Discover what
project-level control actually requires in this host, then define it in the
contract. At minimum it must answer:

- **Where the folder is created.** Which workspace root, which path, which
  naming rules, which collision behavior.
- **What makes it a project.** How the Control Centre represents a project,
  how the Agents page represents it, and how the workspace tree represents it.
  Are they the same list? If not, which one is canonical?
- **What "agentmemory control" configures.** A registry entry, a project-level
  MCP entry, the AGENTS.md guidance block, the capture plugin, or several of
  these. Only include what is actually needed and discovered.
- **What the project key is.** The canonical agentmemory owner key for this
  project, how it is derived, and how it is displayed.
- **What "list that project only" means.** Which views, endpoints, and tools
  are scoped, and what happens to explicitly global records that the backend
  includes in project reads.
- **What the user sees when it is not linked, empty, offline, or unauthorized.**

## 3. Operating stance

- **Primary sources win.** The running app, the live agentmemory service, the
  installed package, the OpenCode config, and the repository are authoritative.
  This prompt is not.
- **Do not ask for what you can discover.** Ask only for product decisions,
  irreversible changes, or missing consent.
- **Evidence before claims.** Every material statement gets a source, method,
  observed result, and verification status.
- **Prefer small experiments.** Create one disposable project, link it, list
  it, then generalize.
- **Follow contradictions.** When reality disagrees with this brief, record it
  and update the plan.
- **Never normalize away ambiguity.** Missing project, empty project, `*`,
  `__global__`, `__legacy__`, UUID owners, and demo paths each need defined
  behavior.
- **Re-verify continuously.** Discovery continues after coding starts.

## 4. Phase 0 — Discovery gate

Do not write production code until the gate produces a written map.

### 4.1 The host repository

Read the actual code:

- how folders are created today, including validation and workspace-root
  containment;
- how a folder becomes a project entry in the Projects page, workspace tree,
  and Agents page;
- how `agents_projects` and the store schema work, and how migrations handle
  old `store.json` files;
- how the Memory page scope is chosen, normalized, persisted, and passed to
  Rust;
- how Rust commands are registered and how errors are typed;
- how confirmations, modals, toasts, and keyboard shortcuts work;
- the test, check, lint, and format commands;
- the CSP and security invariants.

Known entry points are leads, not conclusions: `src-tauri/src/workspace.rs`,
`src-tauri/src/agents.rs`, `src-tauri/src/store.rs`,
`src-tauri/src/memory.rs`, `src/js/app.js`, `src/js/memory.js`,
`src/index.html`, `src/styles.css`, `src-tauri/src/main.rs`.

### 4.2 Project creation reality

Discover:

- whether creation is only inside configured workspace roots;
- how names are validated and how duplicates are rejected;
- what happens on permission errors, read-only roots, long paths, and existing
  folders;
- whether creation is followed by any indexing or project registration;
- what confirmation is appropriate. Creating a folder is not destructive, but
  overwriting or registering the wrong path is.

### 4.3 Agentmemory linking reality

Read `agentmemory-project-link-agents-md.md` and whatever was implemented for
it. Discover:

- where the project link is stored;
- how the owner key is normalized;
- whether the AGENTS.md block is written on link, on demand, or not yet;
- how the Agents page and Memory page consume the registry;
- what states already exist.

If that feature is not implemented yet, this prompt depends on it. Either
implement the minimum shared registry here and leave a clear extension point, or
stop and report the dependency. Do not create a parallel registry.

### 4.4 Memory read reality

Probe the live service and a disposable instance if possible:

- the exact endpoints and parameters for listing memories by project;
- what a project read includes. The backend may include `__global__` records.
- what an unknown project returns;
- what happens with a missing, empty, wildcard, legacy, or malformed scope;
- whether counts and facets agree with the list;
- the real record shape and which fields carry project ownership.

### 4.5 Live data

Record which project owner keys exist, which are meaningful, which are UUIDs or
demo paths, and which records are legacy. Do not print memory content, the
secret, or user paths in the final report.

### 4.6 Gate output

- A verified map: folder → project → agentmemory owner key → memory read.
- The existing registry and scope code to reuse.
- A list of contradictions and open questions.
- A recommendation for what "agentmemory control" means in this host.

## 5. Phase 1 — Contracts

### 5.1 Project creation contract

Define:

- the allowed roots and the validation rules;
- the exact folder name rules, including reserved names, separators, trailing
  dots/spaces, case behavior on Windows, and maximum path length;
- collision behavior: refuse, or open the existing project? No silent merge.
- what is created besides the folder: registry entry, AGENTS.md, config, or
  nothing;
- rollback if a later step fails: should the folder be removed? Never remove
  user data silently. Prefer leaving the folder and reporting the partial state.
- confirmation text and preview of the absolute path.

### 5.2 Link contract

Define:

- the project key derivation and display;
- whether linking is automatic after creation or an explicit second action.
  If automatic, it must still be visible and reversible.
- the stored fields and their source of truth;
- link states: unlinked, linked-empty, linked-with-memory, legacy-only,
  missing-block, stale-block, offline, unauthorized;
- how a rename or move is handled;
- what unlinking does and does not do. It must not delete memory.
- how the AGENTS.md block and project-level config are applied, reusing the
  existing managed-block writer with preview, confirmation, and backup.

### 5.3 Scoped listing contract

Define:

- the exact scope value sent for this project;
- that normal reads never send `*`;
- that legacy records never appear in a project list;
- how explicitly global records are labeled when the backend includes them;
- how the UI distinguishes "project memory" from "shared memory";
- how counts, pagination, search, detail-by-id, and empty states stay in scope;
- what happens when the project key is unknown or the service is offline;
- how stale rows are cleared on project switch.

### 5.4 UI contract

Define the surfaces:

- the Memory page as the primary home for project-level control: a project
  rail or manager with create, link, unlink, block status, and open actions;
- the create-project flow, launched from the Memory page: root picker, name
  field, path preview, validation, and result;
- the project header and detail inside Memory: memory badge, link state,
  scoped list, and empty state;
- the scope selector: the project appears with a truthful count and can be
  pinned;
- the Agents page: a read-only status badge and a deep link into Memory, with
  no second control surface;
- actions: create project, link, unlink, update block, open memory, add memory,
  forget;
- keyboard, focus, screen-reader labels, themes, and narrow/wide behavior;
- every error state.

## 6. Phase 2 — Implementation

### 6.1 Reuse before adding

Extend the existing workspace/project creation, project registry, and Memory
scope code. One registry, one normalizer, one AGENTS.md writer.

### 6.2 Rust boundary

Follow existing command conventions. Commands must:

- validate the root and target path against the workspace rules;
- reject traversal, relative paths, and paths outside allowed roots;
- create only when absent;
- link and unlink through the shared registry;
- read block status and apply or remove the managed block;
- return typed errors, never the agentmemory secret.

### 6.3 Scoped reads

Use the existing Rust memory proxy. The project scope is resolved on the Rust
side from the registry, not trusted from arbitrary frontend input. The frontend
may choose a linked project; it may not invent a key or a wildcard outside the
explicit admin mode.

### 6.4 UI

The Memory page is the primary surface for project-level control. Add a project
rail or manager inside the existing Memory layout and reuse its scope control,
components, tokens, dialogs, and toast patterns. Do not build a parallel page.

The Agents page may show link status and deep-link into Memory, but it must not
own a competing set of project controls. After a successful link, stay in Memory
on the scoped view.

### 6.5 Failure handling

Folder exists, invalid name, outside root, permission denied, service offline,
unauthorized, project unlinked, empty project, legacy-only, and malformed block
are distinct states with distinct next steps. No fake success.

## 7. Phase 3 — Verification

### 7.1 Creation

- Create a disposable project under an allowed root: the folder appears once.
- Create it again: it is refused with a clear message, not overwritten.
- Try traversal, a relative path, and a path outside the root: all rejected.
- Simulate a later failure: the folder is not silently deleted and the partial
  state is reported.

### 7.2 Link

- Link the disposable project: registry entry exists, key is normalized, and
  the status is visible.
- Apply the AGENTS.md block: preview, confirm, idempotent re-apply, remove only
  the block, user text preserved.
- Unlink: the registry entry is gone or marked unlinked, and memory is intact.
- Offline and unauthorized: link state is reported honestly.

### 7.3 Scoped listing

Create two disposable projects with distinctive records, then:

- project A lists only A plus labeled shared/global records;
- project B's records never appear in A, including in search, counts, detail
  by ID, pagination, and the Memory page selector;
- legacy records do not appear in a project scope;
- switching projects clears stale rows;
- an unknown project returns an empty/typed state, not everything;
- after restart, the scope still resolves correctly.

Reuse the existing isolation harness if present and runnable.

### 7.4 UI

Walk every state in the contract: keyboard-only, light/dark/accent,
narrow/wide, service stopped. Confirm focus, labels, and no stale rows.

### 7.5 Repository checks

Run the repository's syntax check, tests, lint, format check, and Rust checks.
All existing tests must still pass.

### 7.6 Evidence

Report commands, versions, fixture setup, expected versus actual, and cleanup.
A "works" claim needs output.

## 8. Acceptance criteria

A reviewer must be able to verify:

1. Creating a project folder is validated, non-overwriting, and confined to
   allowed roots.
2. The new project can be explicitly placed under agentmemory control from the
   Memory page, with a visible and reversible link.
3. The project's owner key is canonical and shared by every surface.
4. Opening the project lists only its memories, plus clearly labeled shared
   records if the backend includes them. No other project's records.
5. Search, counts, pagination, detail-by-id, and the Memory page selector agree
   with the project scope.
6. Legacy, global, unknown, offline, unauthorized, and empty states are
   distinct and honest.
7. The AGENTS.md block, if written, is managed, previewed, idempotent,
   removable, and contains no secret or endpoint.
8. Unlinking or removing the block never deletes memory.
9. Existing pages, shortcuts, themes, CSP, secret handling, and tests still
   pass.
10. No endpoint, schema, key, or config shape was hardcoded from this prompt
    without verification.
11. Project-level controls (create, link, unlink, block status) exist in the
    Memory page. The Agents page does not own a second set of controls.

## 9. Anti-patterns

Reject explicitly:

- Creating the folder and silently linking it without showing what happened.
- Overwriting or merging into an existing folder.
- Allowing creation outside configured workspace roots.
- A second project registry or a second scope normalizer.
- Trusting a frontend-supplied project key for access control.
- Listing All records and calling it "that project only".
- Hiding global records that the backend includes instead of labeling them.
- Mixing legacy records into a project list.
- Deleting memory when unlinking.
- Writing AGENTS.md without preview, confirmation, or backup.
- Putting the secret or a full service URL in AGENTS.md or the UI.
- Hardcoding the project key or a port.
- Shipping without offline, unauthorized, and empty states.
- Burying project-level controls only in the Agents page, or splitting them
  across two pages that can disagree.

## 10. Stop conditions and escalation

Proceed autonomously through discovery and implementation. Stop and ask only
when:

- the project-link feature does not exist and a minimum registry is a product
  decision;
- creating a project would touch a real user folder without a clear root;
- a link or block change would modify a real project file without backup;
- isolation would be weakened to make the flow convenient;
- a required credential or consent is missing.

Otherwise: document the assumption, design the experiment, verify it, move on.

## 11. First response required from the agent

Before production code, reply with:

1. The discovery plan for project creation, the registry, the linking feature,
   the Memory scope, and the live service.
2. The hypotheses you will test first about what "agentmemory control" means.
3. The first five experiments, each with a success criterion and a cleanup
   plan.
4. The evidence-log and decision-log templates.
5. The project-creation, link-state, and scoped-listing contracts you intend
   to validate.
6. Any genuine blockers or product-level questions.

Then execute Phase 0. Do not write production code before the discovery gate.
After that, build one vertical slice: create one disposable project, link it,
list only its memories, verify, remove. Then generalize.

The measure of success is not that the implementation matches this document. It
is that a new project can be created, put under agentmemory control, and show
only its own memories, with evidence.
