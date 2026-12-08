# Memory state matrix

Audit date: 2026-12-08. Sources: `src/js/memory.js`, `src-tauri/src/memory.rs`,
`src/styles.css`, `docs/memory-discovery.md`. Evidence labels: **live-verified** =
observed against the running service; **source-verified only** = read from code,
copy, or tests, not exercised in this audit. No memory content, secret, or user
path appears below.

## 1. Failure-state matrix

| State | Trigger | What the user sees today | What data stays visible | Next step offered | Evidence |
|---|---|---|---|---|---|
| offline | Rust maps a failed loopback connect to `offline` (service not running, or connection-level failure). | **agentmemory is not running** — "No process is accepting connections on 127.0.0.1:3111. Memory is unavailable, but the rest of the Control Centre keeps working." Hint: start `agentmemory`, then retry; the app never installs or starts it. | Nothing on first load. Other Control Centre pages are unaffected. With an earlier snapshot, the stale-banner path applies instead. | Start the service externally, then Try again. | source-verified only |
| timeout | Request accepted but no response inside the Rust client budget (3 s connect, 15 s total), or a hung service. | **agentmemory did not answer** — "The local service accepted the connection but did not respond in time. It may be busy, starting, or stuck." Hint: wait and retry; restart if it stays stuck. | Nothing on first load; otherwise last-good data under the stale/partial path. | Retry; restart agentmemory. | source-verified only |
| no_secret | Secret file missing, empty, unreadable, or home directory unresolved (`read_secret`). | **No local secret found** — the Rust message; hint that the secret lives under the agentmemory home and is created by starting agentmemory once. | Nothing. The secret is never shown, logged, or returned to the frontend. | Start agentmemory once so it recreates the secret, then retry. | source-verified only |
| unauthorized | HTTP 401 or 403 from the service. | **The stored secret was rejected** — "agentmemory is running, but it did not accept the secret" from the secret file. Hint: make the file match the service, then retry; the secret is never displayed. The message contains literal code markup around the path. | Nothing on first load; otherwise last-good data under the stale/partial path. | Fix the secret file, then retry. | source-verified only |
| disabled | HTTP 503 with `{error, flag, enableHow, docsHref}`. | **This feature is turned off** — the service message. Hint: agentmemory reports the flag and how to enable it; nothing changes automatically. `detail.enableHow` is carried but not rendered by `errorCopy`. | Retained view data if that view already loaded; otherwise nothing. | Enable the feature in agentmemory, then retry. | source-verified only |
| invalid | HTTP 400, or local validation (empty search or content, malformed id, oversized cursor, empty project key). | Whole-view load: **Memory could not be read** plus the service message. Search: per-source "This source could not be searched.", with **Search is unavailable** only when all three fail. Writes: an error toast. | Current list/detail and the other search groups stay. | Correct the input and retry. | source-verified only |
| not_found | HTTP 404 (missing record or route), or a governance delete reporting `notFound`. | Open-by-id: error toast with the service text or "The requested memory item no longer exists." Delete: "That memory was already gone. Refreshing the list." A whole-view 404: the generic fatal card. | The list stays for a failed open; after a delete the selection clears and the list reloads. | Refresh the list and pick another record. | source-verified only |
| http / transport | Any other non-2xx (`http`), non-JSON success (`bad_response`), oversized body (`too_large`), or uncategorized request failure (`transport`). | **Memory could not be read** plus "agentmemory returned HTTP N." or "The local agentmemory request could not be completed." `bad_response` has its own **Unexpected response** copy with a port hint; `too_large` keeps the generic title and its size message. | Retained list/detail through the inline warning; nothing on first load. | Retry; check the service. | source-verified only |
| stale snapshot with last-good data | A snapshot refresh fails after at least one success (snapshot set, `snapshotError` set). | Header dot turns warn with "Refresh failed"; a banner says **Showing the last successful snapshot from \<time\>**, repeats the error message, and offers Retry. The banner sits in the page head, so it persists across tabs; the overview keeps rendering old counts, attention rows, and flags. | The last snapshot and every loaded list. Nothing is cleared. | Retry; other views remain usable meanwhile. | source-verified only |
| partial view failure | A view was loaded, then its refresh fails; or overview extras fail; or some search sources fail. | Inline "Could not refresh: \<message\>." with Retry above the retained content. Search shows per-group error lines while other groups render; all three failing gives **Search is unavailable** plus Retry search. | Previously loaded rows, detail, and selection. Recent changes falls back to a quiet message. | Retry that view or search; keep reading what is there. | source-verified only |
| malformed / duplicate managed block | AGENTS.md has duplicate, reversed, or incomplete managed markers. | Project-link state **malformed**, with "AGENTS.md has duplicate or incomplete agentmemory markers. Fix the markers manually before linking." (or the reversed-order variant). | AGENTS.md is not written; the existing link state is unchanged. This is the AGENTS.md link surface, not the Memory page. | Fix the markers by hand, then link again. | source-verified only |

Footnotes on honesty: `offline` and `unauthorized` were **not** exercised against the real
running service in this audit. Discovery recorded a REST-level 401 with a wrong secret, but
not through the Memory UI. The 503 `disabled` shape was observed live on a non-Memory route;
Memory's rendering of it is source-verified. Stale and partial states were reasoned from the
code paths, not reproduced live.

## 2. Theme/width matrix checklist

Reachable widths: the desktop window minimum is 1060 px, the default is 1360 px, and
`.content` caps at 1280 px. **320-480 px is unreachable because the desktop window minimum
is 1060 px**; the 760 px media query never fires in the desktop shell either. 1060 px is the
real narrow case, and the 1120 px breakpoint is active there. The 236 px sidebar leaves
roughly 820 px of content at 1060 px.

### Per-cell checks

| ID | Check | Look for |
|---|---|---|
| C1 | Contrast | Body text 4.5:1; large text and UI 3:1. Include `--faint` labels, `--ok`/`--warn` chips, accent text, `--accent-strong`, the 2 px focus ring, banner, and fatal card. |
| C2 | Horizontal overflow | No page-level sideways scroll. Long ids, owner keys, error text, and JSON wrap or scroll inside their own box. |
| C3 | Nested scroll | Only one vertical scroll should feel active: `.main`, `.memory-list` (max-height), and `.memory-pre`/tabbar horizontal scroll are separate. At 1060 the split collapses into list→detail and the list releases its own scroller. |
| C4 | Focus visibility | Tab through scope, tabs, search, rows, detail actions, and retry buttons. Ring visible on every theme; focus survives row re-render and selection changes. |
| C5 | Color-only status | Status dot, chips (ok/warn/err/legacy/global/owner), confidence meter, scope mode. Every state needs a word, not just a hue. |
| C6 | Text wrapping | Long titles, owner keys, error messages, timestamps, pagination labels. No clipped Retry button and no ellipsis hiding the only copy of an error. |

### Matrix

`A` = C1-C6. Accent rows apply in both light and dark; accent tokens are mode-independent
but the background is not. Accent changes color only, so its cells list C1/C4/C5; C2, C3,
and C6 are still run in both modes through the Light and Dark rows.

| Theme | 1060 px | 1366 px | Wider |
|---|---|---|---|
| Light | `A` · `--faint` 2.56:1 on white; single column | `A` · same contrast; two panes | `A` · same contrast; capped at 1280 |
| Dark | `A` · `--faint` 3.66:1 on bg-0; single column | `A` · same contrast; two panes | `A` · same contrast; capped |
| Amber | `C1 C4 C5` · ring/text on light | `C1 C4 C5` | `C1 C4 C5` |
| Teal | `C1 C4 C5` | `C1 C4 C5` | `C1 C4 C5` |
| Blue | `C1 C4 C5` | `C1 C4 C5` | `C1 C4 C5` |
| Violet | `C1 C4 C5` | `C1 C4 C5` | `C1 C4 C5` |
| Green | `C1 C4 C5` | `C1 C4 C5` | `C1 C4 C5` |
| Rose | `C1 C4 C5` | `C1 C4 C5` | `C1 C4 C5` |

### Measured contrast facts (already measured; do not re-derive)

- `--faint`: 3.66:1 on dark bg-0, 2.56:1 on white.
- `--ok`: 3.39:1 on white.
- Accent as text on light: 1.86-2.72:1; `--accent-strong`: 3.19-5.7:1.

Read against WCAG: `--faint` fails 4.5:1 for body text in both themes; `--ok` on white fails
4.5:1 but clears 3:1 for large text and UI; accent-as-text on light fails 4.5:1 and mostly
fails 3:1; `--accent-strong` is the only accent variant that can clear 3:1. A 2 px accent
focus ring needs 3:1 against its background, so light-mode focus is the first thing to
verify, not the last.

### Width-specific risks

- **1060:** the ≤1120 rules apply: single-column split with list→detail, the list scrolls with the page, 3-column counts, stacked hero. The 760 px rules never fire, so check toolbar and tabbar wrapping by hand. Watch `.memory-tabbar` (horizontal scroll), long owner keys, and `pre` blocks.
- **1366:** two-pane split with list max-height `calc(100vh - 310px)`. Check focus order across panes, independent scroll heights, and that a retry banner does not push content under the fold.
- **Wider:** content stops at 1280 px, so extra width is margin. Check detail line length and that JSON/`pre` blocks scroll inside themselves instead of widening the page.
