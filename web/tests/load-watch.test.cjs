// A page script that does not arrive is said (load-watch.js): not while a first visit's own reload is on its
// way, and not for the client itself, whose loader has another build to try.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");
const code = readFileSync(join(__dirname, "../load-watch.js"), "utf8");

function page({ mark = null, ready = false, isolated = true } = {}) {
  let now = 0, onError; const timers = [], store = { coiReloadedBySelf: mark }, again = {}, para = () => ({ hidden: true, querySelector: () => again }), el = { loadNote: para(), loadSlow: para(), go: { textContent: "Loading…" } };
  const window = { addEventListener: (t, f, capture) => { assert.equal(t, "error"); assert.equal(capture, true); onError = f; }, freerdpPageReady: ready, freerdpBeforeLoadAgain: () => { p.kept++; } };
  const doc = { readyState: "complete", getElementById: (id) => el[id] };
  vm.runInNewContext(code, { window, console: { error() {} }, location: { reload() { p.reloads++; } }, Date: { now: () => now },
    sessionStorage: { getItem: (k) => store[k] ?? null }, setTimeout: (f, ms) => timers.push([now + ms, f]), crossOriginIsolated: isolated,
    setInterval: (f, ms) => { const t = { on: true }, again = () => { if (t.on) { f(); timers.push([now + ms, again]); } }; timers.push([now + ms, again]); return t; }, clearInterval: (t) => { t.on = false; },
    document: doc });
  const p = { el, doc, window, again, store, reloads: 0, kept: 0, fail: (src, tagName = "SCRIPT") => onError({ target: { tagName, src } }),
    wait: (ms) => { const end = now + ms; for (;;) { timers.sort((a, b) => a[0] - b[0]); if (!timers.length || timers[0][0] > end) break; const [at, f] = timers.shift(); now = at; f(); } now = end; } };
  return p;
}

test("a script that does not arrive: the line, its button, and no more Loading…", () => {
  const p = page(); p.fail("https://x/app.js?v=1");   // at once
  assert.equal(p.el.loadNote.hidden, false); assert.equal(p.el.go.textContent, "Could not start");
  p.again.onclick(); assert.equal(p.reloads, 1); assert.equal(p.kept, 1);
  p.wait(60000); assert.equal(p.el.loadSlow.hidden, true); assert.equal(p.el.loadNote.hidden, false);
});
test("the page is ready all the same: the line, and Connect stays", () => {
  const p = page({ ready: true }); p.fail("https://x/about.js"); p.wait(3000);
  assert.equal(p.el.loadNote.hidden, false); assert.equal(p.el.go.textContent, "Loading…");   // not touched
});
test("nothing is said while the first visit's reload is on its way, for 45 s at most", () => {
  const p = page({ mark: "updatefound", isolated: false }); p.fail("https://x/app.js"); p.wait(44000);
  assert.equal(p.el.loadNote.hidden, true); p.wait(2000); assert.equal(p.el.loadNote.hidden, false);
});
test("the client's own file, a picture, a page error: not this line's", () => {
  const p = page(); p.fail("https://x/jspi/sdl-freerdp.js?v=1"); p.fail("https://x/a.webp", "IMG"); p.fail(undefined, undefined); p.wait(29000);
  assert.equal(p.el.loadNote.hidden, true);
});
test("a first visit, its reload not asked for yet: 3 s are waited", () => {
  const p = page({ isolated: false }); p.fail("https://x/app.js"); p.wait(2900); assert.equal(p.el.loadNote.hidden, true);
  p.wait(200); assert.equal(p.el.loadNote.hidden, false);
});
test("no error, still loading after 30 s: the other line, until the page is ready", () => {
  const p = page(); p.wait(29900); assert.equal(p.el.loadSlow.hidden, true); p.wait(200); assert.equal(p.el.loadSlow.hidden, false); assert.equal(p.el.go.textContent, "Loading…");
  p.window.freerdpPageReady = true; p.wait(600); assert.equal(p.el.loadSlow.hidden, true); assert.equal(p.el.loadNote.hidden, true);
});
test("the 30 s line speaks the visitor's language before the page does, and changes with the list", () => {
  const p = page(), said = [], heard = []; p.doc.readyState = "loading"; p.el.lang = { value: "auto", addEventListener: (t, f) => heard.push(f) };
  p.window.FreeRDPi18n = { early: (el, c) => said.push([el === p.el.loadSlow, c]) };
  p.wait(30100); assert.deepEqual(said, [[true, undefined]]); p.el.lang.value = "fr"; heard[0](); assert.deepEqual(said[1], [true, "fr"]);
  p.doc.readyState = "complete"; heard[0](); assert.equal(said.length, 2);   // from here on it is i18n.js's own
});
test("a file that fails after the 30 s: the first line takes the other one's place", () => {
  const p = page(); p.wait(31000); p.fail("https://x/engine.js"); assert.equal(p.el.loadNote.hidden, false); assert.equal(p.el.loadSlow.hidden, true);
});
test("not still loading: ready, or the page has said why it did not start", () => {
  const a = page({ ready: true }); a.wait(60000); assert.equal(a.el.loadSlow.hidden, true);
  const b = page(); b.window.freerdpNoStart = true; b.wait(60000); assert.equal(b.el.loadSlow.hidden, true);
});
