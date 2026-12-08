# Memory sharing and reuse model

Date: 2026-12-08. Scope: the Memory workspace in the Control Centre and the
agentmemory REST API behind the Rust proxy. Every statement below comes from the
repository sources listed at the end. All memory content is untrusted text. No
record content, secret, or user filesystem path is reproduced here; owners are
written as `<project>` and records as `<memory-id>`.

## 1. What agentmemory supports today

**Global records are readable from every project.** `__global__` is a reserved
scope. A project read returns that project's own records plus explicitly global
records; the Global scope reads only global records. The UI already labels this
mode "Shared" and marks global rows with a `shared` chip in the All-records view.

**Writes target one project at creation time.** `POST /remember` accepts
content, type, concepts, files, and an optional project. A record becomes global
by being written with `__global__` as its project. The Rust proxy bounds the
project string but does not reject reserved scopes, so it will forward
`__global__`. Whether the service accepts `__global__` on a write is not proven
by these sources; it must be probed before the UI offers it.

**Copy by re-save is the only reuse path.** There is no edit-in-place and no move
endpoint. The honest way to reuse a record in another project is to write its
content again under that project. The result is a new record with a new id,
owned by the target project, with no link to the source. It is a snapshot.

**There is no cross-project reference or bookmark API.** No endpoint or field in
the verified REST surface or the proxy lets one project hold a pointer to
another project's record. The UI also cannot resolve the source through a
project read: the isolation probe showed the same id returning 404 from another
project scope in both directions.

**Lessons cannot be reused through this app.** The proxy exposes lesson reads,
search, and delete, but no lesson save. A lesson copy has no backend command
here.

## 2. What the Control Centre UI can honestly offer

- **Read shared records, labeled shared.** Keep the Global scope, the "Shared"
  mode readout, and the `shared` owner chip. Say that these records appear
  inside project reads by design.
- **Copy-on-borrow, explicitly a snapshot.** From a record detail, open the Add
  dialog prefilled with the source content, type, concepts, and files, and let
  the user choose the target project. After success, read the new record back
  and show its new id. The confirmation must say: new record, new id, no link,
  source unchanged, and later edits to either copy do not affect the other.
- **An admin write to global, with a consequence dialog.** Only after the write
  is verified: "Every project read will see this record. It is not moved or
  shared from an existing record. Any project can read it; deleting it affects
  everyone." The current UI blocks Add in Global scope but does not validate
  reserved keys in the All-records form, so a typed `__global__` would be
  forwarded without that framing. Close the gap deliberately: either reject
  reserved scope values in the ordinary form or route them to the explicit
  admin flow.
- **Forget a record under its own owner.** Global records are passed as owner
  `__global__`, never the current view scope, after a confirmation that names
  the record and says the deletion is permanent and audited.

## 3. What the UI must not offer

- A cross-project read dressed up as "borrow", "preview", or "open from source".
- A **Share** button that silently moves a record. A global write copies; the
  source stays in its project. Deleting the source afterwards is a destructive
  move and needs its own confirmation.
- A reference or bookmark chip that cannot resolve, or that pretends a snapshot
  still tracks its source.
- "Edit", "change project", or "unshare from this project" actions.
- Any claim of deduplication, live sync, or preserved provenance for a copy.

## 4. Capability matrix

| Capability | Backend today | UI can do | UI must not claim | Backend change needed |
|---|---|---|---|---|
| Read global records inside a project | Supported: global records join project reads | Label them shared; offer Global scope | That they belong to the current project | None |
| List only global records | Supported: `project=__global__` read | Global scope, "Shared" label, counts | That "All records" means Global | None |
| Write a new record to global | Proxy forwards the project; service acceptance on write unverified | Only after a probe, as a confirmed admin action | That an existing record was "shared" | Verify; add explicit global write support if rejected |
| Copy a record to another project | Supported: `POST /remember` with the target project | Prefilled Add dialog labeled snapshot | Link, sync, provenance, or move | Optional provenance field to make the copy traceable |
| Move a record between projects | No endpoint | Nothing | "Move" or "share" when the source remains | Move/update endpoint, or an atomic copy-and-delete contract |
| Update a record in place | No endpoint | Add a corrected record; the store may supersede the old one | "Edit" | Update endpoint or supersede-aware write |
| Cross-project reference or bookmark | No API or field | Copy the id or content to the clipboard | A resolvable reference | Reference field plus an explicit resolution endpoint |
| Read another project's record by id | Refused: 404 across project scopes | Only inside that project's scope | A "peek" from another scope | None; an admin-only read would be a new capability |
| Forget a global record | Owner-scoped delete route; `__global__` is the owner passed for global records | Confirmed Forget from Global or All scope | That it removes the record from one project only | None |
| Reuse a lesson | No lesson-save command in the proxy | Read, search, copy its text | A lesson copy or share | Lesson save, plus optional provenance |

## 5. Smallest backend change for real reuse

Add one optional field to `POST /remember`: `sourceMemoryId`, with the source
project recorded server-side, persisted on the new record, and returned in
memory reads. A copy stays a snapshot, but the UI can show "copied from
`<project>`", group copies by origin, and warn when the source has since
changed. No cross-project read is created, so the isolation boundary is
untouched.

If the product later needs a live reference rather than a snapshot, that is a
larger change: a stored reference record plus an explicit, audited resolution
endpoint. Do not build the UI for it now.

## 6. Sources

- `docs/prompts/agentmemory-memory-uiux-enhancement.md` sections 5 and 6.7:
  honest sharing, no faked cross-project reads, admin consequence for global
  writes.
- `docs/memory-discovery.md`: verified REST writes and "no edit-in-place",
  the isolation probe, and sections 11.1-11.2 on scope and mutation ownership.
- `src-tauri/src/memory.rs`: `memory_remember`, `memory_forget`, `clean_project`;
  no update or move command.
- `src/js/memory.js`: scope modes and labels, owner chips, `canAddMemory`, the
  Add dialog, and owner-scoped forget.
