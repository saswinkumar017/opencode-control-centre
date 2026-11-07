// Applies the cached theme before first paint (avoids a flash of the wrong theme).
// The authoritative copy lives in the app's store; this is only a mirror.
(function () {
  try {
    var t = localStorage.getItem("occ-theme") || "dark";
    var a = localStorage.getItem("occ-accent") || "amber";
    if (t === "system") {
      t = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    document.documentElement.dataset.theme = t;
    document.documentElement.dataset.accent = a;
  } catch (_) { /* defaults stay */ }
})();
