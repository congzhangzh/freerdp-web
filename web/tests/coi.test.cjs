// The first visit on a host that sends no COOP/COEP headers (GitHub Pages): coi-serviceworker.js registers its
// worker and reloads the page through it. A small browser stands in: a page is isolated when it was loaded
// while the worker was active.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");
const code = readFileSync(process.env.COI || join(__dirname, "../coi-serviceworker.js"), "utf8");

function browser({ installs = 3, never = false } = {}) {
  const store = new Map(), session = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const target = (o = {}) => { const on = {}; return Object.assign(o, { addEventListener: (t, f) => (on[t] ||= new Set()).add(f), removeEventListener: (t, f) => on[t]?.delete(f), emit: (t) => [...on[t] ?? []].forEach((f) => f()) }); };
  const b = { loads: [], registration: null, ticks: [], session, page: null };
  const step = async () => { for (const f of b.ticks.splice(0)) f(); for (let i = 0; i < 5; i++) await null; };
  function load() {
    const active = b.registration?.active ?? null, isolated = !!active && !never;
    b.loads.push(isolated); b.page = { isolated };
    const window = { sessionStorage: session, crossOriginIsolated: isolated, isSecureContext: true, location: { reload: () => b.ticks.push(load) },
      document: { currentScript: { src: "https://x/coi-serviceworker.js" } } };
    const serviceWorker = { controller: active && { postMessage() {} }, register: async () => {
      if (!b.registration) {
        const worker = target({ state: "installing" }), r = b.registration = target({ installing: worker, waiting: null, active: null });
        let left = installs;
        const install = () => { if (left-- > 0) { b.ticks.push(install); return; } r.installing = null; r.active = worker; worker.state = "activated"; worker.emit("statechange"); };
        b.ticks.push(() => r.emit("updatefound"), install);
      }
      return b.registration;
    } };
    vm.runInNewContext(code, { window, navigator: { serviceWorker }, console: { log() {}, error() {} } });
  }
  b.visit = async () => { load(); for (let i = 0; i < 60; i++) await step(); return b.page.isolated; };
  return b;
}

for (const installs of [0, 1, 3, 20]) test(`a first visit ends isolated after one reload; the worker takes ${installs} steps to install`, async () => {
  const b = browser({ installs });
  assert.equal(await b.visit(), true);
  assert.equal(b.loads.length, 2, String(b.loads));
  assert.equal(b.session.getItem("coiTries"), null);
});
test("a page that came back before the worker was active waits for it", async () => {
  const b = browser({ installs: 6 });
  b.session.setItem("coiReloadedBySelf", "updatefound");   // the reload was asked for, and came too early
  assert.equal(await b.visit(), true);
});
test("where isolation never comes, it stops: no endless reloads", async () => {
  const b = browser({ never: true });
  assert.equal(await b.visit(), false);
  assert.ok(b.loads.length <= 5, String(b.loads.length));
});
test("a second visit needs no reload", async () => {
  const b = browser(); await b.visit(); b.loads.length = 0;
  assert.equal(await b.visit(), true); assert.equal(b.loads.length, 1);
});
