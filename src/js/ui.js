// Shared UI helpers: DOM shorthand, escaping, icons, toasts, modals, dialogs.

export const $ = (sel, root) => (root ?? document).querySelector(sel);
export const $$ = (sel, root) => [...(root ?? document).querySelectorAll(sel)];

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ── icons (feather-style, stroke) ─────────────────────────────── */
const ICONS = {
  folder: '<path d="M3 8.2A2.2 2.2 0 0 1 5.2 6h4.1l2 2.3h7.5A2.2 2.2 0 0 1 21 10.5v6.3a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 16.8Z"/>',
  folderOpen: '<path d="M3.4 10h17.2l-1.9 7.6a2 2 0 0 1-1.9 1.4H6a2 2 0 0 1-2-1.6L3 10Z"/><path d="M3.4 10V7a2 2 0 0 1 2-2h3.7l2 2h6.9a2 2 0 0 1 2 2v1"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  fileCode: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="m10.5 12.5-2 2 2 2M13.5 12.5l2 2-2 2"/>',
  fileText: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9.5 12.5h5M9.5 16h5"/>',
  fileImage: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-8 8"/>',
  project: '<path d="M3 8.2A2.2 2.2 0 0 1 5.2 6h4.1l2 2.3h7.5A2.2 2.2 0 0 1 21 10.5v6.3a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 16.8Z"/><path d="M8.5 14.5h7"/>',
  star: '<path d="M12 2.7 14.8 9.3l7.2.6-5.5 4.8 1.7 7-6.2-3.7-6.2 3.7 1.7-7L4 9.9l7.2-.6L12 2.7Z"/>',
  starFilled: '<path fill="currentColor" stroke="none" d="M12 2.8 14.9 9.2l7 .7-5.3 4.6 1.6 6.8-6.2-3.5-6.2 3.5 1.6-6.8L4.1 9.9l7-.7L12 2.8Z"/>',
  home: '<path d="M3.2 10.6 12 3l8.8 7.6"/><path d="M5.2 9.6V20a1 1 0 0 0 1 1h11.6a1 1 0 0 0 1-1V9.6"/><path d="M9.5 21v-5.8h5V21"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  check: '<path d="M4.5 12.5 10 18 19.5 6.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12.2 11.3 15 15.6 9.4"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="8" r="0.6" fill="currentColor"/>',
  alert: '<path d="M10.3 3.6 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.5"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.3M21 3v6h-6"/>',
  trash: '<path d="M4 7h16M9.5 7V5.3A1.3 1.3 0 0 1 10.8 4h2.4a1.3 1.3 0 0 1 1.3 1.3V7M6.8 7l.9 12.2a2 2 0 0 0 2 1.8h4.6a2 2 0 0 0 2-1.8L17.2 7"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M9 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9.5 13h5M9.5 17h5"/>',
  eye: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  link: '<path d="M10.5 13.5a4.2 4.2 0 0 0 6 .4l3-3a4.24 4.24 0 0 0-6-6l-1.6 1.6"/><path d="M13.5 10.5a4.2 4.2 0 0 0-6-.4l-3 3a4.24 4.24 0 0 0 6 6l1.6-1.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 1.9"/>',
  layers: '<path d="M12 3 21 8l-9 5-9-5 9-5Z"/><path d="M3.5 12.3 12 17l8.5-4.7"/><path d="M3.5 16.4 12 21l8.5-4.6"/>',
  shield: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z"/><path d="M12 12 4.3 7.6M12 12l7.7-4.4M12 12v8.6"/>',
  zap: '<path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/>',
  server: '<rect x="3" y="4" width="18" height="6.4" rx="1.8"/><rect x="3" y="13.6" width="18" height="6.4" rx="1.8"/><circle cx="7" cy="7.2" r="0.5" fill="currentColor"/><circle cx="7" cy="16.8" r="0.5" fill="currentColor"/>',
  edit: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L9 17l-4 1 1-4Z"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/>',
  desktop: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M9 21h6M12 17v4"/>',
  package: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="M3.3 8.2 12 13l8.7-4.8M12 13v9"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>',
  gear: '<circle cx="12" cy="12" r="3.1"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.1.36.34.68.66.9.27.2.6.31.94.31H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z"/>',
  activity: '<path d="M3 12h4l2.5-7 5 14L17 12h4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M19 10h.01M6 13.5h.01M9.5 13.5h.01M13 13.5h.01M16.5 13.5h.01M19 13.5h.01M8 16.5h8"/>',
  download: '<path d="M12 3v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 18.5h15"/>',
  format: '<path d="M4 6h16M4 10.5h10M4 15h16M4 19.5h10"/>',
  wrap: '<path d="M4 6h16M4 11.5h12a3 3 0 0 1 0 6h-2.5"/><path d="m16 15-2 2.5 2 2.5"/><path d="M4 21h6"/>',
  play: '<path d="M8 5.2v13.6L19 12Z"/>',
  terminalPlay: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/><path d="M9 12h5"/>',
};

export function icon(name, size = 16, cls = "") {
  const body = ICONS[name] ?? ICONS.info;
  return `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/* ── toasts ────────────────────────────────────────────────────── */
export function toast(message, type = "info") {
  const host = $("#toasts");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  const ic = type === "error" ? "xCircle" : type === "ok" ? "checkCircle" : "info";
  el.innerHTML = `${icon(ic, 16)}<span>${esc(message)}</span>`;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateX(18px)";
    setTimeout(() => el.remove(), 240);
  }, type === "error" ? 6000 : 3800);
}

/* ── modal ─────────────────────────────────────────────────────── */
const modalRoot = () => $("#modal-root");

export function closeModal() {
  modalRoot().innerHTML = "";
  window.removeEventListener("keydown", escListener, true);
}
const escListener = (e) => {
  if (e.key === "Escape") {
    e.stopPropagation();
    closeModal();
  }
};

/**
 * openModal({ title, bodyHTML, actions, wide })
 * actions: [{ label, kind: 'primary'|'ghost'|'danger', onClick: (close) => void|Promise, closeOnClick?: bool }]
 */
export function openModal({ title, bodyHTML, actions = [], wide = false }) {
  const root = modalRoot();
  root.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="modal-head">
          <div class="modal-title">${esc(title)}</div>
          <button class="modal-close" data-close aria-label="Close">${icon("x", 15)}</button>
        </div>
        <div class="modal-body">${bodyHTML}</div>
        <div class="modal-foot"></div>
      </div>
    </div>`;
  const foot = $(".modal-foot", root);
  for (const a of actions) {
    const btn = document.createElement("button");
    btn.className = `btn ${a.kind === "primary" ? "btn-primary" : a.kind === "danger" ? "btn-danger" : "btn-ghost"}`;
    btn.textContent = a.label;
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await a.onClick?.(closeModal);
        if (a.closeOnClick !== false) closeModal();
      } catch (err) {
        toast(String(err?.message ?? err), "error");
        btn.disabled = false;
      }
    });
    foot.appendChild(btn);
  }
  if (!actions.length) foot.remove();
  $("#modal-backdrop").addEventListener("mousedown", (e) => {
    if (e.target.id === "modal-backdrop") closeModal();
  });
  $$("[data-close]", root).forEach((b) => b.addEventListener("click", closeModal));
  window.addEventListener("keydown", escListener, true);
  return closeModal;
}

export function confirmDialog({ title, messageHTML, confirmLabel = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    openModal({
      title,
      bodyHTML: `<p style="color:var(--muted);font-size:var(--fs-md);line-height:1.6">${messageHTML}</p>`,
      actions: [
        { label: "Cancel", kind: "ghost", onClick: () => resolve(false) },
        { label: confirmLabel, kind: danger ? "danger" : "primary", onClick: () => resolve(true) },
      ],
    });
    // resolve(false) if backdrop clicked / Esc — watch for modal teardown
    const check = setInterval(() => {
      if (!document.querySelector("#modal-backdrop")) {
        clearInterval(check);
        resolve(false);
      }
    }, 120);
  });
}

/* ── misc formatters ───────────────────────────────────────────── */
export function timeAgo(unixSecs) {
  if (!unixSecs) return "never";
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - unixSecs));
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 30 * 86400) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(unixSecs * 1000).toLocaleDateString();
}

export function formatTime(unixSecs) {
  if (!unixSecs) return "–";
  return new Date(unixSecs * 1000).toLocaleString(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function basename(p) {
  const parts = String(p).replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export function truncateMiddle(s, max = 72) {
  s = String(s);
  if (s.length <= max) return s;
  const keep = Math.floor((max - 3) / 2);
  return s.slice(0, keep) + "…" + s.slice(-keep);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
