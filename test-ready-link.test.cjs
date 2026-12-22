// A server's ready link and the hosts saved here (web/hosts-ui.js openReadyLink, on a fake DOM as in
// web/tests/hosts-ui-use.test.cjs): the link renews the host whose addresses it names, all of them;
// any other link makes a host of its own. PAGE_DIR=<dir> tests another copy of the page's files.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const WEB = path.resolve(process.env.PAGE_DIR || path.join(__dirname, "web"));
const H = require(path.join(WEB, "hosts.js"));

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
    FreeRDPHosts: H, FreeRDPVault: {}, FreeRDPWebTransport: require(path.join(WEB, "wt-shim.js")),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(WEB, "hosts-ui.js"), "utf8"), ctx);
  return { ui: window.FreeRDPHostsUI, pass: ctx.document.getElementById("pass"), status: () => ctx.document.getElementById("hostStatus").textContent, saved: () => H.load({ getItem: (k) => store.get(k) ?? null }) };
}

const PIN = "cc".repeat(32), OTHER = "dd".repeat(32), HASH = "bb".repeat(32);
const colons = (hex) => hex.match(/../g).join(":");
const savedHost = (more = {}) => ({ ...H.blank("Mine"), host: "gw.example:3390", wtAddress: "192.0.2.10:3388", wtHashes: colons("aa".repeat(32)),
  user: "me", vault: true, vaultSaved: true, ...more });
const follow = (host, link) => {
  const page = loadPage({ selected: host.id, hosts: [host] }), before = page.saved().hosts[0];
  const opened = page.ui.openReadyLink({ wt: "", gateway: "", hashes: [], pin: "", user: "", ...link });
  const hosts = page.saved().hosts;
  return { ...page, before, opened, hosts, mine: hosts.find((h) => h.id === host.id), said: page.status() };
};
const ownEntry = (r, address) => {
  assert.equal(r.hosts.length, 2);
  assert.deepEqual(r.mine, r.before);   // the saved entry as it was, every field
  assert.notEqual(r.opened.id, r.mine.id);
  assert.equal(r.ui.selected, r.opened.id);
  assert.equal(r.opened.vaultSaved, false); assert.equal(r.opened.vault, false);
  assert.equal(r.opened.name, address);
  assert.equal(r.ui.needsVault(), false);
};

test("openReadyLink(): the saved gateway with another server is an entry of its own", () => {
  const r = follow(savedHost(), { wt: "198.51.100.66:3388", gateway: "gw.example:3390", hashes: [HASH], pin: PIN });
  ownEntry(r, "198.51.100.66:3388");
  assert.equal(r.opened.user, "");   // the user from the link only
  assert.equal(r.opened.certPin, colons(PIN)); assert.equal(r.opened.transport, "auto");
});
test("openReadyLink(): the saved server with another gateway is an entry of its own", () => {
  ownEntry(follow(savedHost(), { wt: "192.0.2.10:3388", gateway: "198.51.100.66:3390", hashes: [HASH], user: "me" }), "192.0.2.10:3388");
  // also where no gateway was saved
  ownEntry(follow(savedHost({ host: "" }), { wt: "192.0.2.10:3388", gateway: "198.51.100.66:3390", hashes: [HASH] }), "192.0.2.10:3388");
});
test("openReadyLink(): another port, or another server without a gateway, is an entry of its own", () => {
  ownEntry(follow(savedHost(), { wt: "192.0.2.10:3389", hashes: [HASH] }), "192.0.2.10:3389");
  ownEntry(follow(savedHost(), { gateway: "198.51.100.66:3390" }), "198.51.100.66:3390");
});
test("openReadyLink(): the same addresses renew the hashes, and nothing else", () => {
  for (const link of [{ wt: "192.0.2.10:3388" }, { wt: "192.0.2.10:3388", gateway: "gw.example:3390" }, { wt: "192.0.2.10:3388", gateway: "GW.example:3390" }]) {
    const r = follow(savedHost(), { ...link, hashes: [HASH], user: "someone" });
    assert.equal(r.hosts.length, 1);
    assert.deepEqual(r.mine, { ...r.before, wtHashes: colons(HASH) });
  }
  // a gateway's own link names no server: the entry stays as it is
  const g = follow(savedHost(), { gateway: "gw.example:3390" });
  assert.equal(g.hosts.length, 1); assert.deepEqual(g.mine, g.before);
});
test("openReadyLink(): a saved entry's certificate is never set or replaced by a link, and the page says so", () => {
  const same = { wt: "192.0.2.10:3388", hashes: [HASH] };
  const none = follow(savedHost(), { ...same, pin: PIN });
  assert.equal(none.mine.certPin, ""); assert.ok(none.said.includes(colons(PIN)), none.said); assert.match(none.said, /Advanced/);
  const differs = follow(savedHost({ certPin: colons(OTHER) }), { ...same, pin: PIN });
  assert.equal(differs.mine.certPin, colons(OTHER)); assert.match(differs.said, /differs/);
  const equal = follow(savedHost({ certPin: colons(PIN) }), { ...same, pin: PIN });
  assert.equal(equal.mine.certPin, colons(PIN)); assert.doesNotMatch(equal.said, /differs|Advanced/);
});
test("openReadyLink(): the form is the new entry's", () => {
  const host = savedHost(), { ui, pass } = loadPage({ selected: host.id, hosts: [host] });
  ui.onSelect(() => { pass.value = ""; });   // the page's own (app.js showHost)
  pass.value = "typed";
  ui.openReadyLink({ wt: "198.51.100.66:3388", gateway: "gw.example:3390", hashes: [HASH], pin: "", user: "" });
  assert.equal(pass.value, "");
});
