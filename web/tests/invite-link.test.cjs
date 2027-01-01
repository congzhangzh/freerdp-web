// node --test web/tests/invite-link.test.cjs: the link of `hub invite web` leaves the address line, and the demo window
// stays shut in that tab, also after the page's own reload at a first visit (hub.js, splash.js).
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const web = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const splash = [...web("index.html").matchAll(/<script src="(demo[\w-]*\.js|splash\.js)"/g)].map(([, f]) => web(f)).join("\n");
const list = { videos: [{ id: "one", title: "One", caption: "", src: "demo/one.mp4", poster: "demo/one.webp" }] };
const storage = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });

async function load(hash, tab) {
  const ids = {}, element = () => ({ hidden: false, on: {}, style: {}, setAttribute() {}, removeAttribute() {}, replaceChildren() {}, focus() {}, load() {}, pause() {},
    play: () => Promise.resolve(), addEventListener() {} });
  const $ = (id) => (ids[id] ??= element());
  $("splash").hidden = true;
  const location = { hash, search: "", href: "http://127.0.0.1/index.html", host: "127.0.0.1", pathname: "/index.html" };
  const box = { console, URLSearchParams, URL, TextEncoder, TextDecoder, setTimeout, clearTimeout, addEventListener() {}, navigator: {}, location,
    fetch: async () => ({ ok: true, json: async () => list }), localStorage: storage(new Map()), sessionStorage: storage(tab),
    history: { replaceState(a, b, to) { location.hash = to.includes("#") ? to.slice(to.indexOf("#")) : ""; } },
    document: { getElementById: $, querySelectorAll: () => [], createElement: element, activeElement: null, addEventListener() {}, body: { classList: { contains: () => false } } } };
  box.window = box;
  vm.runInNewContext(web("hub.js") + "\n" + splash, box);
  const after = location.hash;
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  return { shut: $("splash").hidden, after };
}

test("a hub's link: off the address line, no demo window, also after the reload", async () => {
  const tab = new Map();
  assert.deepEqual(await load("#hub=192.0.2.1:3395&hash=aa,bb&code=cc", tab), { shut: true, after: "" });
  assert.equal((await load("", tab)).shut, true);
});
test("without a link the first visit still opens it", async () => assert.equal((await load("", new Map())).shut, false));
