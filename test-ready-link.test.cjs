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

// tab: this tab's sessionStorage and localStorage, kept over a reload; isolated: false on a first visit, before the reload
function loadPage(state, { tab = new Map(), store = new Map(), isolated } = {}) {
  if (state) H.save({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, state);
  const els = new Map();
  const window = {
    isSecureContext: false, addEventListener() {}, directSocketsAvailable: false,
  };
  const ctx = {
    window, navigator: {}, location: { hostname: "127.0.0.1", protocol: "http:", href: "http://127.0.0.1/" }, console, setTimeout, clearTimeout, URL, Blob,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, crossOriginIsolated: isolated,
    sessionStorage: { getItem: (k) => tab.get(k) ?? null, setItem: (k, v) => tab.set(k, String(v)), removeItem: (k) => tab.delete(k) },
    document: {
      getElementById: (id) => { if (!els.has(id)) els.set(id, fakeElement()); return els.get(id); },
      createElement: () => fakeElement(), body: fakeElement(),
    },
    FreeRDPHosts: H, FreeRDPVault: {}, FreeRDPWebTransport: require(path.join(WEB, "wt-shim.js")),
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(WEB, "hosts-ui.js"), "utf8"), ctx);
  return { storage: ctx.localStorage, ui: window.FreeRDPHostsUI, pass: ctx.document.getElementById("pass"), status: () => ctx.document.getElementById("hostStatus").textContent, saved: () => H.load({ getItem: (k) => store.get(k) ?? null }) };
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

// the page's reading of its own address (web/app.js loadSettings), with the real hosts and hosts-ui
const app = fs.readFileSync(path.join(WEB, "app.js"), "utf8");
const source = (name) => { const i = app.indexOf(`\nfunction ${name}(`); return i < 0 ? "" : app.slice(i, app.indexOf("\n}\n", i) + 3); };
const loadSettingsSource = source("linkOptions") + source("loadSettings");
function openPage(state, search, hash = "") {
  const page = loadPage(state), els = {}, log = [];
  const $ = (id) => (els[id] ??= { value: "", checked: false, open: false });
  const url = { search, hash, pathname: "/" };
  const showHost = (h) => { $("user").value = h.user; $("extra").value = h.extra; $("fs").checked = h.fullscreen; };
  const read = new Function("location", "history", "$", "HostsUI", "FreeRDPHosts", "FreeRDPVault", "localStorage", "showHost", "log", "updateSessionText", "updateRoute", "uiPrefs",
    loadSettingsSource + "\nreturn loadSettings();");
  read(url, { replaceState: (a, b, to) => { const u = new URL(to, "http://page.example/"); url.search = u.search; url.hash = u.hash; } }, $, page.ui, H, require(path.join(WEB, "vault.js")),
    page.storage, showHost, (l) => log.push(l), () => {}, () => {}, {});
  return { ...page, extra: $("extra").value, url, log, host: page.ui.current() };
}
const link = `#wt=198.51.100.66:3388&hashes=${HASH}`;

test("?extra=: a host saved here keeps its own options, however the link names it", () => {
  for (const option of ["/cert:ignore", "/sec:rdp", "/tls:seclevel:0", "/gfx"]) {
    const mine = savedHost({ extra: "/bpp:32" }), other = { ...H.blank("Other"), wtAddress: "192.0.2.20:3388" };
    for (const [search, hash, id] of [["?", "", mine.id], ["?v=gw.example:3390&", "", mine.id], ["?v=192.0.2.20:3388&", "", other.id],
      ["?", `#wt=192.0.2.10:3388&hashes=${HASH}`, mine.id]]) {
      const r = openPage({ selected: mine.id, hosts: [mine, other] }, search + "extra=" + encodeURIComponent(option), hash);
      assert.equal(r.host.id, id);
      assert.equal(r.extra, id === mine.id ? "/bpp:32" : "", search);   // the form, which Connect stores
      assert.equal(r.host.extra, id === mine.id ? "/bpp:32" : "");
      assert.ok(!r.url.search.includes("extra"), r.url.search);
      assert.ok(r.log.some((l) => /not used/.test(l)));
    }
  }
  // also a host without an address yet, once it keeps a password
  const kept = { ...H.blank("Kept"), vault: true, vaultSaved: true };
  assert.equal(openPage({ selected: kept.id, hosts: [kept] }, "?extra=/gfx").extra, "");
});
test("?extra=: the host a link has just made keeps the link's options, also over the first visit's reload", () => {
  for (const [search, hash] of [["?v=192.0.2.30:3390&fs=0&extra=/gfx", ""], ["?fs=0&extra=/gfx", link]]) {
    const mine = savedHost(), r = openPage({ selected: mine.id, hosts: [mine] }, search, hash);
    assert.notEqual(r.host.id, mine.id);
    assert.equal(r.extra, "/gfx"); assert.equal(r.saved().hosts.find((h) => h.id === r.host.id).extra, "/gfx");
    assert.equal(r.url.search, "?fs=0");
    const again = openPage(r.saved(), r.url.search, r.url.hash);
    assert.equal(again.host.id, r.host.id); assert.equal(again.extra, "/gfx");
  }
});
test("?extra=: a host not set up yet takes the options in the form, as before", () => {
  const blank = H.blank(), r = openPage({ selected: blank.id, hosts: [blank] }, "?extra=-clipboard");
  assert.equal(r.extra, "-clipboard"); assert.equal(r.host.extra, "");
  assert.equal(r.url.search, "?extra=-clipboard");
  // options that name a login or an address are refused everywhere, as before
  assert.equal(openPage({ selected: blank.id, hosts: [blank] }, "?extra=" + encodeURIComponent("/v:192.0.2.66")).extra, "");
});
test("?extra=: a link sets the picture, the sound and the size; the rest is left out, by name, and the Log says so", () => {
  const O = require(path.join(WEB, "options.js"));
  // what the kit's tests, this repo's tests and the README put into links
  for (const o of ["/gfx", "/gfx:AV2:off", "/gfx:AV2:off,AV1:i420", "/gfx:HEVC:i420,AVC420", "/gfx:AV1:i444", "/bpp:16", "/size:1280x720", "/size:80%", "/scale-desktop:150", "/smart-sizing",
    "-dynamic-resolution", "/sound", "/sound:latency:100", "/audio-mode:2", "/network:lan", "-clipboard", "/log-filters:com.freerdp.channels.urbdrc.client:DEBUG", "/log-filters:com.freerdp.channels.disp.client:DEBUG"])
    assert.deepEqual(O.fromLink(o), { extra: o, left: [] }, o);
  const no = ["/sec:rdp", "/sec:nla:off", "/SEC:RDP", "+sec-rdp", "-sec-nla", "--sec:rdp", "/cert:ignore", "/cert:tofu", "/cert:fingerprint:sha256:00", "/cert:name:x", "+cert-ignore", "/CERT:ignore", "/tls:seclevel:0", "/tls:enforce:1.0",
    "/tls:enforce:1.2", "/tls-seclevel:0", "-enforce-tlsv1_2", "/auth-pkg-list:!kerberos", "-authentication", "-encryption", "/encryption-methods:40", "-nego", "/gateway:g:x", "/gw:g:x", "+gw:g:x", "/g:x", "/gt:http", "/proxy:x", "/load-balance-info:x",
    "/server-name:x", "/kerberos:kdc-url:x", "/vmconnect", "/port:1", "/v:x", "--v:x", "/u:x", "/p:x", "--p:x", "/shell:x", "/app:program:x", "/drive:x,/", "+drives", "/usb:auto", "/microphone", "/vc:x", "/dvc:x", "/dump:record,file:x",
    "+clipboard", "/log-level:TRACE", "/log-filters:com.freerdp.core.nla:TRACE", "/log-filters:com.freerdp.channels.cliprdr.client:DEBUG", "/log-filters:com.freerdp.channels.x:DEBUG,com.freerdp.core.nla:TRACE", "/transport:tcp", "\"/gfx\"", "/gfx:'x'", "/gfx=x", "/gfxx", "gfx", "/size:1x1;/sec:rdp", "/unknown"];
  for (const o of no) { const r = O.fromLink(o); assert.equal(r.extra, "", o); assert.equal(r.left.length, 1, o); }
  const blank = H.blank(), all = ["/gfx:AV1:i420", ...no, "-clipboard"].join(" ");
  for (const search of ["?extra=", "?v=192.0.2.30:3390&extra="]) {
    const r = openPage({ selected: blank.id, hosts: [blank] }, search + encodeURIComponent(all));
    assert.equal(r.extra, "/gfx:AV1:i420 -clipboard"); assert.ok(["", r.extra].includes(r.host.extra));
    assert.ok(!/sec|cert|gw/.test(decodeURIComponent(r.url.search)), r.url.search);
    const line = r.log.find((l) => l.includes("not used from the link")); assert.match(line, / \/sec .* \/cert .* \/gw /);
  }
  // names only: a value may be a secret
  const secret = openPage({ selected: blank.id, hosts: [blank] }, "?extra=" + encodeURIComponent("/p:hush --password:hush /gw:p:hush hush hush:hush"));
  assert.equal(secret.extra, ""); assert.equal(secret.url.search, ""); assert.ok(!secret.log.join().includes(":hush"));
  // what a person types themselves stays theirs
  assert.doesNotThrow(() => require(path.join(WEB, "vault.js")).validateOptions("/sec:rdp /cert:ignore /tls:seclevel:0"));
});

// a first visit reloads once its service worker is active: before or after the page read the link
const READY = { wt: "192.0.2.10:3388", gateway: "", hashes: [HASH], pin: "", user: "me" };
for (const [kind, open, words] of [
  ["a ready link", (ui) => ui.openReadyLink(READY), /^“192\.0\.2\.10:3388”: a new host from the server's link\. Check the address before you connect\.$/],
  ["a host's link", (ui) => ui.openLink("192.0.2.10:3390"), /^“192\.0\.2\.10:3390”: a new host from the link\. Check the address before you connect\.$/],
]) {
  test(`${kind} read before the first visit's reload: the host and the warning are there after it, once`, () => {
    const kept = { tab: new Map(), store: new Map() };
    const first = loadPage(null, { ...kept, isolated: false });
    open(first.ui); assert.match(first.status(), words); const id = first.ui.selected;
    // a page that came back too early reloads again: the words stay for the next one
    assert.match(loadPage(null, { ...kept, isolated: false }).status(), words);
    const stays = loadPage(null, { ...kept, isolated: true });
    assert.equal(stays.ui.selected, id); assert.match(stays.status(), words);
    assert.equal(loadPage(null, { ...kept, isolated: true }).status(), "");   // the visitor's own reload says nothing again
  });
  test(`${kind} read after the reload: the warning is there, and nothing is kept`, () => {
    const kept = { tab: new Map(), store: new Map() };
    const page = loadPage(null, { ...kept, isolated: true });
    open(page.ui); assert.match(page.status(), words); assert.equal(kept.tab.size, 0);
  });
}
test("the words kept for the reload belong to their host: not said for another one", () => {
  const kept = { tab: new Map(), store: new Map() };
  loadPage(null, { ...kept, isolated: false }).ui.openReadyLink(READY);
  const other = savedHost(); H.save({ getItem: (k) => kept.store.get(k) ?? null, setItem: (k, v) => kept.store.set(k, v) }, { selected: other.id, hosts: [other] });
  assert.equal(loadPage(null, { ...kept, isolated: true }).status(), "");
});
test("a browser without storage for the tab: the words are said where the link was read", () => {
  const page = loadPage(null, { tab: { get() { throw new Error("no"); }, set() { throw new Error("no"); }, delete() { throw new Error("no"); } }, isolated: false });
  page.ui.openReadyLink(READY); assert.match(page.status(), /Check the address before you connect/);
});
