// HostsUI.use() hands the connection its host: what the page's Connect really sees (hosts-ui.js
// loaded as the page loads it, on a fake DOM). A field missing here never reaches the connection:
// the transport fields once did not, and every WebTransport host went to the gateway unasked.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const H = require("../hosts.js");

// an element that takes anything: properties, children, listeners
function fakeElement() {
  const el = { value: "", textContent: "", disabled: false, hidden: false, style: {}, dataset: {} };
  return new Proxy(el, { get: (o, k) => (k in o ? o[k] : () => fakeElement()), set: (o, k, v) => { o[k] = v; return true; } });
}

function loadPage(state) {
  const store = new Map();
  H.save({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, state);
  const els = new Map();
  const window = {
    isSecureContext: false, addEventListener() {}, directSocketsAvailable: false,
  };
  const ctx = {
    window, navigator: {}, location: { hostname: "127.0.0.1", protocol: "http:", href: "http://127.0.0.1/" }, console, setTimeout, clearTimeout, URL, Blob,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    document: {
      getElementById: (id) => { if (!els.has(id)) els.set(id, fakeElement()); return els.get(id); },
      createElement: () => fakeElement(), body: fakeElement(),
    },
    FreeRDPHosts: H, FreeRDPVault: {}, FreeRDPWebTransport: require("../wt-shim.js"),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "hosts-ui.js"), "utf8"), ctx);
  return { ui: window.FreeRDPHostsUI, pass: ctx.document.getElementById("pass"), saved: () => H.load({ getItem: (k) => store.get(k) ?? null }) };
}

test("use() gives the connection the host's transport, WebTransport address and hashes", () => {
  const hash = "ab".repeat(32);
  const host = { ...H.blank("wt"), host: "127.0.0.1:3390", user: "me",
    transport: "webtransport", wtAddress: "rdp.example:3389", wtHashes: hash };
  const { ui, pass } = loadPage({ selected: host.id, hosts: [host] });
  pass.value = "secret";
  let seen = null;
  ui.use(null, (h) => { seen = { ...h }; });
  assert.equal(seen.host, "127.0.0.1:3390");   // the gateway, for a fallback
  assert.equal(seen.server, "rdp.example:3389");   // FreeRDP's /v:: the server it goes to by WebTransport
  assert.equal(seen.password, "secret");
  assert.equal(seen.transport, "quic");   // "webtransport" until 20261213, read as quic
  assert.equal(seen.wtAddress, "rdp.example:3389");
  assert.equal(seen.wtHashes, hash);
  // and so the plan is WebTransport, as the host says
  const W = require("../wt-shim.js");
  assert.equal(W.plan(seen, true).url, "https://rdp.example:3389/rdp");
  // the kept password for Reconnect takes the same way
  ui.use("again", (h) => { seen = { ...h }; });
  assert.equal(seen.wtAddress, "rdp.example:3389");
  assert.equal(seen.password, "again");
});

test("learnWebTransport() keeps what the server told, so the next use() goes over WebTransport", () => {
  const A = "ab".repeat(32), B = "01".repeat(32);
  const host = { ...H.blank("wt"), host: "rdp.example:8443", user: "me" };
  const { ui, pass, saved } = loadPage({ selected: host.id, hosts: [host] });
  assert.strictEqual(ui.learnWebTransport(host.id, "rdp.example:8443", `port=3389 host=- sha256=${A},${B}`, "rdp.example"), "new");
  const kept = saved().hosts.find((h) => h.id === host.id);
  assert.strictEqual(kept.wtAddress, "rdp.example:3389");
  assert.strictEqual(kept.wtHashes, `${A},${B}`);
  // said once: the same list again changes nothing (the next session connects as the server, by WebTransport)
  assert.strictEqual(ui.learnWebTransport(host.id, "rdp.example:3389", `port=3389 host=- sha256=${A},${B}`, "rdp.example"), "same");
  // another host's address (the form was changed meanwhile): nothing kept
  assert.strictEqual(ui.learnWebTransport(host.id, "other:8443", `port=3389 host=- sha256=${B}`, "other"), null);
  pass.value = "secret";
  let seen = null;
  ui.use(null, (h) => { seen = { ...h }; });
  const W = require("../wt-shim.js");
  assert.strictEqual(W.plan(seen, true).url, "https://rdp.example:3389/rdp");
});

// his fault 3 (2026-12-12): the Server field (3388, WebTransport) is what Connect needs; a gateway only for xrdp
test("use(): a host with no server and no gateway says to enter the server; a gateway-only host with no gateway says so", () => {
  const { ui } = loadPage({ selected: "a", hosts: [{ ...H.blank("none"), id: "a" }] });
  assert.throws(() => ui.use(null, () => {}), (e) => /server first.*3388/.test(e.message) && e.focus === "server");
  const ws = { ...H.blank("ws"), id: "b", wtAddress: "192.0.2.5:3388", transport: "websocket" };
  const p2 = loadPage({ selected: "b", hosts: [ws] });
  assert.throws(() => p2.ui.use(null, () => {}), /TCP only/);
  // FreeRDP's server alone, from its ready link: no gateway at all, /v: is the server
  const wt = { ...H.blank("wt"), id: "c", wtAddress: "192.0.2.5:3388", wtHashes: "ab".repeat(32) };
  const p3 = loadPage({ selected: "c", hosts: [wt] });
  p3.pass.value = "pw"; let seen = null;
  p3.ui.use(null, (h) => { seen = { ...h }; });
  assert.equal(seen.server, "192.0.2.5:3388"); assert.equal(seen.host, "");
  // an xrdp host: as before, its gateway is both
  const x = { ...H.blank("x"), id: "d", host: "127.0.0.1:3390" };
  const p4 = loadPage({ selected: "d", hosts: [x] });
  p4.pass.value = "pw"; p4.ui.use(null, (h) => { seen = { ...h }; });
  assert.equal(seen.server, "127.0.0.1:3390"); assert.equal(seen.host, "127.0.0.1:3390");
});
test("openReadyLink(): the server's ready link fills the Server (its WebTransport address), no gateway", () => {
  const { ui, saved } = loadPage({ selected: "a", hosts: [{ ...H.blank("old"), id: "a", host: "127.0.0.1:3390" }] });
  const a = "3f".repeat(32), pin = "07".repeat(32);
  const h = ui.openReadyLink(H.readyLink(`#wt=192.0.2.9:3388&hashes=${a}&pin=${pin}&user=ann`));
  const kept = saved().hosts.find((x) => x.id === h.id);
  assert.equal(kept.wtAddress, "192.0.2.9:3388"); assert.equal(kept.host, ""); assert.equal(kept.transport, "quic");
  assert.equal(H.serverAddress(kept), "192.0.2.9:3388");
  assert.ok(!/3389|3390/.test(JSON.stringify({ ...kept, id: "" })));
});
