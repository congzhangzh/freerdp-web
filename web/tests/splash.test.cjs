// node --test web/tests/splash.test.cjs: when the start-up window with the demos opens by itself (splash.js), on
// a stand-in page: at a first visit, but not once Connect was pressed, also when the list of demos comes later.
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const web = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
// splash.js, and whatever other script of the demos index.html loads before it
const code = [...web("index.html").matchAll(/<script src="(demo[\w-]*\.js|splash\.js)"/g)].map(([, f]) => web(f)).join("\n");
assert.ok(code.includes("splash"));
const list = { videos: [{ id: "one", title: "One", caption: "", src: "demo/one.mp4", poster: "demo/one.webp" }] };

function page({ search = "", hash = "", seen = false } = {}) {
  const ids = {}, element = () => ({ hidden: false, on: {}, style: {}, setAttribute() {}, removeAttribute() {}, replaceChildren() {}, focus() {}, load() {}, pause() {},
    play: () => Promise.resolve(), addEventListener(type, f) { (this.on[type] ??= []).push(f); } });
  const $ = (id) => (ids[id] ??= element());
  $("splash").hidden = true; $("demoOpen").hidden = true;
  const store = new Map(seen ? [["freerdp-web-splash", "seen"]] : []);
  let answer; const wait = new Promise((r) => { answer = r; });
  const box = { console, URLSearchParams, setTimeout, clearTimeout, addEventListener() {}, fetch: () => wait, navigator: {},
    document: { getElementById: $, querySelectorAll: () => [], createElement: element, activeElement: null, addEventListener() {}, body: { classList: { contains: () => false } } },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    location: { hash, search, href: "http://127.0.0.1/index.html", host: "127.0.0.1", pathname: "/index.html" }, history: { replaceState() {} } };
  vm.runInNewContext(code, box);
  return { $, connect: () => $("connectForm").on.submit.forEach((f) => f({ preventDefault() {} })),
    demos: async () => { answer({ ok: true, json: async () => list }); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); } };
}

test("the first visit opens it", async () => { const p = page(); await p.demos(); assert.equal(p.$("splash").hidden, false); });
test("Connect closes it", async () => { const p = page(); await p.demos(); p.connect(); assert.equal(p.$("splash").hidden, true); });
test("Connect before the list of demos has come: it stays away from the session, the Demo button is there", async () => {
  for (const at of [{}, { hash: "#one" }]) { const p = page(at); p.connect(); await p.demos(); assert.equal(p.$("splash").hidden, true); assert.equal(p.$("demoOpen").hidden, false); }
});
test("seen before, or ?autoconnect=1: it doesn't open by itself; a demo's address opens it", async () => {
  for (const [at, hidden] of [[{ seen: true }, true], [{ search: "?autoconnect=1" }, true], [{ seen: true, hash: "#one" }, false]]) { const p = page(at); await p.demos(); assert.equal(p.$("splash").hidden, hidden); }
});
