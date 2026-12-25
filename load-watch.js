// One of the page's own scripts did not arrive (a dropped connection, a server that refuses some of
// many requests at once): the browser goes on without it, and the page stood at "Loading…" for ever,
// without a word. Now a line says so, with a button that reloads the page. And one that hangs without any
// error: after 30 s a second line says that it is still loading, until the page is ready. Loaded first in index.html,
// as only the scripts after it can be watched. The client itself (sdl-freerdp.js) is engine.js's: it
// tries its other build and says what failed. A script file, not inline: the installed app forbids those.
"use strict";
(() => {
  let shown = false;
  const missing = [], started = Date.now(), WAIT_MS = 3000, GIVE_UP_MS = 45000, SLOW_MS = 30000;
  const line = (id, on) => { const p = document.getElementById(id); if (p) { p.hidden = !on; p.querySelector(".loadAgain").onclick = () => { window.freerdpBeforeLoadAgain?.(); location.reload(); }; } return !!p; };
  // coi-serviceworker.js reloads a first visit and sets this mark when it has asked for it: that load
  // is the one that counts. A reload that never comes (tt-policy.js waits as long) is said after all.
  const reloadComes = () => { try { return !!sessionStorage.getItem("coiReloadedBySelf"); } catch (e) { return false; } };
  const show = () => {
    const go = document.getElementById("go");
    line("loadSlow", false);
    if (!line("loadNote", true)) return;
    shown = true;
    if (go && !window.freerdpPageReady) { go.disabled = true; go.textContent = window.FreeRDPi18n?.t("form.failed", "Could not start") ?? "Could not start"; }
  };
  const later = () => {
    if (reloadComes() && Date.now() - started < GIVE_UP_MS) return setTimeout(later, 1000);
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show); else show();
  };
  // a file's error does not bubble: caught on its way down
  window.addEventListener("error", (e) => {
    const src = e.target?.tagName === "SCRIPT" ? e.target.src : "";
    if (!src || /\/sdl-freerdp\.js(\?|$)/.test(src)) return;
    missing.push(src);
    console.error(`[page] did not load: ${src}`);
    // at once; a page not isolated yet may be a first visit whose reload is not asked for yet
    if (missing.length === 1) { if (globalThis.crossOriginIsolated === false) setTimeout(later, WAIT_MS); else later(); }
  }, true);
  // tt-policy.js has said why the client did not start: then nothing is loading any more
  const loading = () => !shown && !window.freerdpPageReady && !window.freerdpNoStart;
  setTimeout(() => {
    if (!loading() || !line("loadSlow", true)) return;
    // the page's words are put in the visitor's language once every script has run; this line comes before that
    if (document.readyState === "loading") {
      const p = document.getElementById("loadSlow"), select = document.getElementById("lang");
      window.FreeRDPi18n?.early(p);
      select?.addEventListener("change", () => { if (document.readyState === "loading") window.FreeRDPi18n?.early(p, select.value); });
    }
    const timer = setInterval(() => { if (!loading()) { clearInterval(timer); line("loadSlow", false); } }, 500);
  }, SLOW_MS);
})();
