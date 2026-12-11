# Agentmemory Project Link + AGENTS.md Guidelines — Discovery-Driven Build Prompt

> **Operator note**
> This prompt is intentionally **non-deterministic**. It defines the mission,
> the contracts, the discovery protocol, and the quality bar. It does **not**
> define the final UI, storage schema, command names, AGENTS.md wording, or
> file-level steps.
>
> The implementing agent must derive those from primary sources and keep
> re-deriving them while it builds. If it treats any example in this file as
> authoritative without verification, it has failed the prompt.
>
> Treat this file as read-only input. Keep the discovery log, decision log, and
> verification report in separate scratch files or in the final report.

---

## 1. Mission

Add a first-class **project-level agentmemory link** to the OpenCode Control
Centre at `N:\Projects\exp\opencode-control-centre`.

When the user links a project to agentmemory:

1. The project gets one canonical agentmemory owner key.
2. The project's `AGENTS.md` gets an accurate, managed block of rules and
   guidelines for using agentmemory.
3. Every memory operation made by agents working in that project is scoped to
   that project and isolated from other projects.
4. The Control Centre shows the link state, lets the user inspect it, update it,
   remove it, and open the project's memory workspace.

The link is explicit. Adding a project to the Agents page or a workspace list
must not silently imply that agentmemory is configured for it.

Related briefs, already in the repository:

- `docs/prompts/agentmemory-project-isolation.md` — backend isolation contract
  and evidence. Treat its results as a prerequisite, not something to redo.
- `docs/prompts/agentmemory-memory-workspace.md` — Memory workspace UX.
- `docs/memory-discovery.md` — verified discovery and decisions so far.

If this prompt conflicts with those on isolation enforcement, the isolation
brief wins. On AGENTS.md safety and project linking, this prompt wins.

## 2. What the feature must mean

Do not assume the meaning of "project-level agentmemory". Discover how this host
and this OpenCode installation actually express it, then define it in the
contract. The feature must resolve all of these:

- **Project identity.** A workspace project has a path. agentmemory has a
  normalized owner key. The link maps one to the other. Renames, case changes,
  separators, symlinks, and multiple checkouts must not silently split or merge
  memory.
- **Configuration surface.** Is "agentmemory at project level" an MCP entry in a
  project `opencode.json`, a copied plugin, an environment value, or only a
  Control Centre registry? Discover what OpenCode actually reads. Do not invent
  a config shape.
- **Guidelines surface.** The project `AGENTS.md` is the required surface. Other
  surfaces (commands, skills, plugin) are optional and only if discovered as
  genuinely useful.
- **Isolation.** All reads and writes from the project default to its owner key.
  A project's agent must not be able to list, search, read by ID, update, or
  delete another project's records through a normal tool call.
- **Management.** The user controls link, unlink, block update, block removal,
  and memory operations from the Control Centre. Nothing is written silently.

## 3. Operating stance

- **Primary sources win.** The running agentmemory service, the installed
  agentmemory package, the installed OpenCode configuration and docs, the
  Control Centre source, and real `AGENTS.md` files are authoritative. This
  prompt is not.
- **Do not ask for what you can discover.** Ask only for product decisions,
  irreversible changes, or missing consent.
- **Evidence before claims.** Every material statement gets a source, method,
  observed result, and verification status.
- **Prefer small experiments.** Read one real file, call one real tool, link one
  disposable project, then generalize.
- **Follow contradictions.** When reality disagrees with this brief, record it
  and update the plan.
- **Never normalize away ambiguity.** Missing project, empty project, `*`,
  `__global__`, `__legacy__`, UUID owners, and demo paths each need defined
  behavior.
- **Re-verify continuously.** Discovery continues after coding starts.

## 4. Phase 0 — Discovery gate

Do not write production code until the gate produces a written map.

### 4.1 The host repository

Read the actual code. At minimum:

- the Agents page and its project list, including how projects are added,
  validated, stored, and removed;
- the Memory page scope model and its persistence;
- the Rust command boundary and the memory proxy;
- the settings/store schema and its migration behavior;
- existing confirmations, modals, toasts, clipboard actions, and keyboard
  shortcuts;
- the test, check, lint, and format commands;
- the CSP and documented security invariants.

Known entry points are leads, not conclusions: `src-tauri/src/agents.rs`,
`src-tauri/src/store.rs`, `src-tauri/src/memory.rs`, `src/js/memory.js`,
`src/js/app.js`, `src/index.html`, `src/styles.css`,
`src-tauri/src/main.rs`.

### 4.2 OpenCode reality

Discover from the installed OpenCode setup and documentation:

- where global and project config live and how they merge;
- how `AGENTS.md` is discovered and layered, and which file wins;
- how project-level MCP servers are declared;
- what tools the agentmemory MCP entry actually exposes in this setup;
- whether the capture plugin is installed, and what it captures;
- what happens when the agentmemory service is down.

Do not print secrets, tokens, or full config files. Report only relevant keys.

### 4.3 The installed agentmemory package

Locate the installed package and read the shipped guidance, not just the README:

- the memory-discipline skill;
- the agents reference;
- the MCP tools reference;
- the hooks reference;
- the architecture reference;
- the OpenCode plugin README;
- the generated REST reference.

Extract the rules that a project `AGENTS.md` should actually contain: when to
recall, when to save, what to save, what never to save, how to name concepts and
files, how to handle failures, and which tool names are real.

### 4.4 The live service

Probe read-only where possible:

- status and facets;
- one real record shape per relevant domain;
- which owner keys exist and which are meaningful;
- whether the current repository project has records;
- how global and legacy records behave.

Never print memory content, the secret, or user paths in the final report.

### 4.5 Real `AGENTS.md` files

Read the global file and at least two project files. Record:

- their section structure and typical length;
- whether they already mention agentmemory;
- duplicated or conflicting instructions;
- how much room a managed block can take without overwhelming the file.

Do not modify them during discovery.

### 4.6 Gate output

Write a short discovery report with:

- a verified map of project concepts in the Control Centre and in agentmemory;
- the actual OpenCode config and AGENTS.md layering;
- the real MCP tool surface;
- the AGENTS.md block constraints;
- open questions and contradictions;
- a recommendation for what "linked" means.

## 5. Phase 1 — Define the contracts

### 5.1 Project link model

Define:

- the stored fields and their source of truth;
- the link states, at least: unlinked, linked-empty, linked-with-memory,
  legacy-only, stale-block, missing-block, service-offline, unauthorized;
- how a state is computed from evidence rather than guessed;
- transitions and who triggers each one;
- what happens when the project folder is renamed, moved, or deleted;
- what happens when the agentmemory owner key is renamed or merged;
- whether one project can have multiple owner keys, and if so why;
- how the link relates to the existing Agents page project list.

### 5.2 AGENTS.md managed block contract

Define:

- marker syntax, block version, and a content hash or equivalent for staleness;
- exactly which file is written (project-level only, unless discovered
  otherwise);
- idempotency: applying twice yields the same bytes;
- user-edit detection inside the block and the conflict policy;
- preservation of everything outside the block, byte-for-byte where possible;
- size limits, line endings, encoding, and trailing-newline behavior;
- update, remove, and restore behavior;
- backup location and retention;
- preview and confirmation requirements;
- what the block must contain, at minimum:
  - the project owner key and how it is used;
  - recall triggers and save triggers;
  - scope rules: always project-scoped, never `*`, never another project,
    global read only when explicit, legacy never in normal work;
  - the real MCP tool names available;
  - memory hygiene: specific concepts, real file paths, decision plus reason;
  - what must never be stored: secrets, tokens, credentials, private user data,
    transient noise;
  - failure behavior: memory unavailable must not block the task, and must be
    reported honestly;
  - a note on capture if the OpenCode plugin is installed.
- The block must not contain endpoints, ports, absolute service URLs, or the
  secret. Prefer tool names and behavioral rules.

### 5.3 Isolation contract

Reuse the existing backend contract. In addition, define for this feature:

- every normal memory call from a linked project carries that project key;
- the project key is normalized the same way as the backend, not by a second
  implementation;
- the UI cannot widen scope for convenience;
- ID-addressed operations use the record owner;
- a global record is labeled as shared when it appears in a project read;
- two linked projects cannot retrieve each other's records through the UI,
  proxy, or MCP;
- an unlinked project cannot accidentally inherit another project's key.

### 5.4 UI contract

Define the surfaces:

- the project entry in the Memory page: badge, link state, and memory panel;
- the Agents page: a read-only status badge and a deep link into Memory, with
  no second control surface;
- the link dialog: project path, derived key, override, preview of the block,
  and what will change;
- the block status: current, update available, modified, missing;
- actions: link, update block, remove block, unlink, open memory scoped, all
  from the Memory page;
- keyboard, focus, screen-reader labels, light/dark/accent, narrow/wide;
- empty, offline, unauthorized, and malformed-block states.

## 6. Phase 2 — Implementation

### 6.1 Shared project registry

Implement one registry used by the Memory page, project detail, and the Agents
page's status badge. Do not create two lists that can disagree. Extend the
existing store schema with defaults and backward-compatible deserialization; do
not break existing `store.json` files.

### 6.2 Rust commands

Follow existing command conventions. Commands should cover at least:

- read link state and block status for a project;
- preview the block;
- apply or update the block;
- remove only the managed block;
- link and unlink;
- open the project memory workspace.

Validate paths against the existing workspace rules, reject traversal, and
accept only absolute project paths. Never return the agentmemory secret.

### 6.3 Block renderer

Keep one renderer as the source of truth for the block text. Put it where the
existing architecture says it belongs. A template hardcoded in both Rust and JS
is a defect waiting to happen. The rendered text must be derived from the
discovered agentmemory guidance and must be versioned.

### 6.4 UI

Project-level control lives in the Memory page. Integrate there rather than
inventing a parallel page, and reuse existing components, tokens, dialogs, and
toast patterns. The Agents page may surface a read-only badge and a deep link,
but it must not own a competing control set. Show a preview diff before any
write. Make "linked" and "not linked" visually distinct without relying on
color alone.

### 6.5 Memory page

The Memory page is the control surface, not only the aggregate workspace. The
project entry, link state, block status, and actions belong here next to the
scope selector and the scoped view. Do not duplicate the whole Memory UI inside
the Agents page; the Agents page points here.

### 6.6 Failure handling

Offline, unauthorized, malformed block, unwritable file, and stale template are
normal states with distinct messages and next steps. No fake success.

## 7. Phase 3 — Verification

### 7.1 AGENTS.md safety

Test with disposable files:

- apply twice → identical bytes;
- update from version N to N+1;
- remove → only the block disappears;
- user content before and after the block is preserved;
- malformed or duplicated markers are refused with an explanation;
- CRLF and LF inputs keep their line endings;
- a file without a trailing newline round-trips sensibly;
- a very large existing file is handled within the limit;
- the secret is never present in the block or any preview.

### 7.2 Isolation

With two disposable linked projects:

- each project sees its own memory;
- neither can list, search, read by ID, update, or delete the other's;
- a global record appears labeled as shared;
- legacy records do not appear in a project scope;
- wildcard and scope-widening attempts are rejected or require explicit admin
  UI;
- the project key survives a rename decision defined in the contract.

Reuse the existing isolation gate harness if it is still present and runnable.

### 7.3 UI

Walk through every state in the contract, keyboard-only, with light/dark/accent,
narrow/wide, and with the service stopped. Confirm focus, labels, and no stale
rows after switching projects.

### 7.4 Repository checks

Run the repository's syntax check, tests, lint, format check, and Rust checks.
All existing tests must still pass.

### 7.5 Evidence

Report commands, versions, fixture setup, expected versus actual, and cleanup.
A “works” claim needs output.

## 8. Acceptance criteria

A reviewer must be able to verify:

1. Linking a project is explicit, reversible, and visible in the Memory page.
2. The project `AGENTS.md` receives a managed block that is accurate,
   idempotent, versioned, previewed, and removable without touching user text.
3. The block names only real tools and real behavior discovered from the
   installed system, and contains no secret, endpoint, or port.
4. Project memory is isolated: two linked projects cannot read or mutate each
   other's records through normal paths.
5. One registry is used everywhere; Agents and Memory cannot disagree.
6. The Memory page shows the linked project truthfully and keeps global,
   project, and legacy records distinct.
7. Offline, unauthorized, missing-block, stale-block, and malformed-block states
   are handled distinctly.
8. Removing a link or block never deletes memory; memory deletion is separate,
   confirmed, and explained.
9. Existing app pages, shortcuts, themes, tests, CSP, and secret handling still
   pass.
10. The implementation did not hardcode any endpoint, schema, tool name, or
    config shape from this prompt without verifying it.

## 9. Anti-patterns

Reject explicitly:

- Treating “added to the Agents page” as “agentmemory configured”.
- Writing AGENTS.md silently or replacing the whole file.
- Putting the secret, a bearer token, or a full service URL in AGENTS.md.
- Inventing MCP tool names or endpoint paths.
- Filtering in the UI and calling it isolation.
- Defaulting an unlinked project to a global or another project's scope.
- Merging legacy records into a project because they look related.
- Two project lists with different normalization.
- Hardcoding a project key instead of normalizing the path.
- Deleting memory as part of unlink.
- Shipping without offline and unauthorized states.
- Adding a framework, bundler, or a direct browser-to-agentmemory connection.

## 10. Stop conditions and escalation

Proceed autonomously through discovery and implementation. Stop and ask only
when:

- project-level agentmemory cannot be configured without changing OpenCode in a
  way the user must approve;
- a real project file would be modified without a safe backup;
- the meaning of “linked” or “shared” is genuinely a product decision;
- isolation would be weakened to make the feature convenient;
- a required credential or consent is missing.

Otherwise: document the assumption, design the experiment, verify it, move on.

## 11. First response required from the agent

Before production code, reply with:

1. The discovery plan for the repository, OpenCode config, installed
   agentmemory package, live service, and real AGENTS.md files.
2. The hypotheses you will test first about project-level configuration and
   AGENTS.md layering.
3. The first five experiments, each with a success criterion and a cleanup plan.
4. The evidence-log and decision-log templates.
5. The link-state and block-status model you intend to validate.
6. Any genuine blockers or product-level questions.

Then execute Phase 0. Do not write production code before the discovery gate.
After that, build in thin vertical slices: one project, link, preview, block,
scoped memory, remove, verify, then generalize.

The measure of success is not that the implementation matches this document. It
is that a linked project's agents get correct guidance, their memory stays
inside that project, and the evidence proves it.
