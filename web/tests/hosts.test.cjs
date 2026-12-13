const {test} = require("node:test");
const assert = require("node:assert/strict");
const H = require("../hosts.js");
const memory = (init = {}) => { const m = new Map(Object.entries(init)); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m}; };

test("a first visit gets one host with the defaults", () => {
  const s = H.load(memory());
  assert.equal(s.hosts.length, 1); assert.equal(s.hosts[0].name, "My server");
  assert.equal(s.selected, s.hosts[0].id); assert.equal(s.hosts[0].session.codec, "auto");
});
test("old settings become the first host; the old default extra becomes AV1 4:4:4", () => {
  const old = {host: "127.0.0.1:13390", user: "alice", extra: "/gfx:AV1:i444", fullscreen: true};
  const h = H.load(memory({"freerdp-web-settings": JSON.stringify(old)})).hosts[0];
  assert.equal(h.host, "127.0.0.1:13390"); assert.equal(h.user, "alice"); assert.equal(h.fullscreen, true);
  assert.equal(h.extra, ""); assert.equal(h.session.codec, "av1-444");
});
test("hosts never store a password or credential options", () => {
  const st = memory(), s = H.load(st);
  s.hosts[0].password = "secret-in-memory";
  H.save(st, s);
  assert.ok(!st.m.get(H.KEY).includes("secret-in-memory"));
  assert.throws(() => H.clean({name: "x", extra: "/p:leak"}));
});
test("broken entries are skipped, a missing selection falls back to the first host", () => {
  const st = memory({[H.KEY]: JSON.stringify({selected: "gone", hosts: [null, {name: "A", host: "a:1"}, {name: "B", extra: "/p:x"}]})});
  const s = H.load(st);
  assert.deepEqual(s.hosts.map(h => h.name), ["A"]); assert.equal(s.selected, s.hosts[0].id);
});
test("unique names", () => {
  const s = {hosts: [{name: "Lab"}, {name: "Lab 2"}]};
  assert.equal(H.uniqueName(s, "Lab"), "Lab 3"); assert.equal(H.uniqueName(s, "Office"), "Office");
});
test("export without passwords, import gives fresh ids and no passwords", async () => {
  const s = H.load(memory()); s.hosts[0].name = "Office"; s.hosts[0].vault = true; s.hosts[0].vaultSaved = true;
  const text = await H.exportText(s);
  assert.ok(!text.includes(s.hosts[0].id)); assert.ok(!text.includes("vaultSaved"));
  const back = await H.importText(text);
  assert.equal(back[0].host.name, "Office"); assert.notEqual(back[0].host.id, s.hosts[0].id);
  assert.equal(back[0].password, ""); assert.equal(back[0].host.vaultSaved, false);
});
test("passwords only when given; encrypted with a passphrase, refused without it or with a wrong one", async () => {
  const s = H.load(memory()); const id = s.hosts[0].id;
  const plain = await H.exportText(s, {passwords: new Map([[id, "pw-1"]])});
  assert.ok(plain.includes("pw-1"));
  const sealed = await H.exportText(s, {passwords: new Map([[id, "pw-1"]]), passphrase: "correct horse"});
  assert.ok(!sealed.includes("pw-1")); assert.ok(!sealed.includes("127.0.0.1"));
  await assert.rejects(H.importText(sealed), H.NeedPassphrase);
  await assert.rejects(H.importText(sealed, "wrong"), /Wrong passphrase/);
  const back = await H.importText(sealed, "correct horse");
  assert.equal(back[0].password, "pw-1"); assert.equal(back[0].host.host, "");   // a new host has no gateway (version 3)
});
test("files that are not ours are refused", async () => {
  await assert.rejects(H.importText("not json"), /not JSON/);
  await assert.rejects(H.importText(JSON.stringify({format: "other", version: 1})), /not a FreeRDP Web hosts file/);
  await assert.rejects(H.importText(JSON.stringify({format: H.FORMAT, version: 1, hosts: [{name: "x", extra: "/p:y"}]})));
});
test("a host still on the old default gateway moves to 3390, once; others keep theirs", () => {
  const st = memory({[H.KEY]: JSON.stringify({hosts: [{name: "A", host: "127.0.0.1:6080"}, {name: "B", host: "127.0.0.1:13390"}]})});
  const s = H.load(st);
  assert.deepEqual(s.hosts.map(h => h.host), ["127.0.0.1:3390", "127.0.0.1:13390"]);
  H.save(st, s);
  s.hosts[0].host = "127.0.0.1:6080"; H.save(st, s);   // chosen again after the move: kept
  assert.equal(H.load(st).hosts[0].host, "127.0.0.1:6080");
  const old = H.load(memory({"freerdp-web-settings": JSON.stringify({host: "127.0.0.1:6080"})}));
  assert.equal(old.hosts[0].host, "127.0.0.1:3390");
});

test("the server's ready link: WebTransport address, hashes and pin from the fragment; anything malformed refused", () => {
  const H = require("../hosts.js");
  const a = "3f".repeat(32), b = "a0".repeat(32), pin = "07".repeat(32);
  const colons = (x) => x.match(/../g).join(":");
  assert.equal(H.readyLink(""), null); assert.equal(H.readyLink("#section-2"), null);
  assert.deepEqual(H.readyLink(`#wt=rdp.example:3388&hashes=${a},${colons(b).toUpperCase()}&pin=sha256:${colons(pin)}&user=ann`),
    { wt: "rdp.example:3388", gateway: "", hashes: [a, b], pin, user: "ann" });
  assert.deepEqual(H.readyLink(`#gateway=127.0.0.1:3390`), { wt: "", gateway: "127.0.0.1:3390", hashes: [], pin: "", user: "" });
  assert.equal(H.readyLink(`#wt=[fd00::2]:3388&hashes=${a}`).wt, "[fd00::2]:3388");
  for (const bad of [`#wt=rdp.example&hashes=${a}`, `#wt=rdp.example:99999&hashes=${a}`, "#wt=rdp.example:3388",
    `#wt=rdp.example:3388&hashes=12ab`, `#wt=rdp.example:3388&hashes=${a}&pin=xyz`, `#gateway=a/b:1`, `#wt=a:1&hashes=${a}&user=x%0Ay`])
    assert.throws(() => H.readyLink(bad), Error, bad);
});

// his fault 3 (2026-12-12): FreeRDP's server is one address, port 3388 (TCP, UDP and QUIC), reached by
// WebTransport; the WebSocket gateway (127.0.0.1:3390) is only the xrdp way, never a default
test("a new host has no gateway: no 3390, no 3389", () => {
  const h = H.blank();
  assert.equal(h.host, ""); assert.equal(h.wtAddress, ""); assert.equal(h.transport, "auto");
  assert.ok(!/3389|3390/.test(JSON.stringify(h)));
  assert.equal(H.load(memory()).hosts[0].host, "");
});
test("the address a host connects to (FreeRDP's /v:): the server by WebTransport, else the gateway, else Direct TCP's", () => {
  const b = H.blank();
  assert.equal(H.serverAddress({ ...b, wtAddress: "192.0.2.5:3388", host: "127.0.0.1:3390" }), "192.0.2.5:3388");
  assert.equal(H.serverAddress({ ...b, wtAddress: "192.0.2.5:3388", host: "127.0.0.1:3390", transport: "websocket" }), "127.0.0.1:3390");
  assert.equal(H.serverAddress({ ...b, host: "127.0.0.1:3390" }), "127.0.0.1:3390");   // an xrdp host, as before
  assert.equal(H.serverAddress({ ...b, direct: true, directHost: "rdp:3388", wtAddress: "x:3388" }), "rdp:3388");
});
const CERTS = "freerdp-web-certs", PEM = (n) => `-----BEGIN CERTIFICATE-----\nMII${n}\n-----END CERTIFICATE-----\n`;
const v2 = (hosts, certs) => memory({ "freerdp-web-hosts": JSON.stringify({ version: 2, selected: hosts[0].id, hosts }), [CERTS]: JSON.stringify(certs) });
const wtHost = (over) => ({ ...H.blank(), host: "127.0.0.1:3390", transport: "webtransport", wtAddress: "192.0.2.5:3388", wtHashes: "3f".repeat(32), ...over });
test("version 3: an old WebTransport host's certificate moves from 127.0.0.1_3390 to its server's name, no false 'changed'", () => {
  const h = wtHost({ id: "wt1", memory: { server: "127.0.0.1:3390", abilities: "AV1", abilitiesAt: 1 } });
  const st = v2([h], { "127.0.0.1_3390.pem": PEM("A") });
  const s = H.load(st);
  const certs = JSON.parse(st.getItem(CERTS));
  assert.deepEqual(Object.keys(certs), ["192.0.2.5_3388.pem"]);   // moved, the old name gone
  assert.equal(certs["192.0.2.5_3388.pem"], PEM("A"));   // the same certificate: FreeRDP finds what it trusted
  assert.equal(s.hosts[0].host, "");   // the old default gateway it never used is dropped
  assert.equal(s.hosts[0].memory.server, "192.0.2.5:3388");   // the memory follows the server
  assert.equal(JSON.parse(st.getItem("freerdp-web-hosts")).version, 3);   // saved: once only
  st.setItem(CERTS, JSON.stringify({ "127.0.0.1_3390.pem": PEM("B") }));
  H.load(st);
  assert.deepEqual(Object.keys(JSON.parse(st.getItem(CERTS))), ["127.0.0.1_3390.pem"]);   // not again
});
test("version 3: a certificate name shared by two hosts stays (it may be either's); pinned and xrdp hosts keep theirs", () => {
  // two WebTransport hosts behind the same old /v: 127.0.0.1:3390: nobody can tell whose certificate it is
  const st = v2([wtHost({ id: "a" }), wtHost({ id: "b", wtAddress: "192.0.2.6:3388" })], { "127.0.0.1_3390.pem": PEM("A") });
  const s = H.load(st);
  assert.deepEqual(Object.keys(JSON.parse(st.getItem(CERTS))), ["127.0.0.1_3390.pem"]);   // each server's name starts empty: first use
  assert.deepEqual(s.hosts.map((h) => H.serverAddress(h)), ["192.0.2.5:3388", "192.0.2.6:3388"]);
  // an xrdp host shares the gateway's name with a WebTransport host: nothing moves, the xrdp host keeps its gateway
  const st2 = v2([wtHost({ id: "w", transport: "auto" }), { ...H.blank(), id: "x", host: "127.0.0.1:3390" }], { "127.0.0.1_3390.pem": PEM("A") });
  const s2 = H.load(st2);
  assert.deepEqual(Object.keys(JSON.parse(st2.getItem(CERTS))), ["127.0.0.1_3390.pem"]);
  assert.equal(s2.hosts[0].host, "127.0.0.1:3390");   // Automatic may fall back to it: kept
  assert.equal(s2.hosts[1].host, "127.0.0.1:3390"); assert.equal(H.serverAddress(s2.hosts[1]), "127.0.0.1:3390");
  // a pinned host never had a kept certificate: nothing is moved for it
  const st3 = v2([wtHost({ id: "p", certPin: "07".repeat(32) })], { "127.0.0.1_3390.pem": PEM("A") });
  H.load(st3);
  assert.deepEqual(Object.keys(JSON.parse(st3.getItem(CERTS))), ["127.0.0.1_3390.pem"]);
  // the server's name already holds one: never overwritten
  const st4 = v2([wtHost({ id: "q" })], { "127.0.0.1_3390.pem": PEM("A"), "192.0.2.5_3388.pem": PEM("B") });
  H.load(st4);
  assert.equal(JSON.parse(st4.getItem(CERTS))["192.0.2.5_3388.pem"], PEM("B"));
});
test("Copy link of a WebTransport host is a ready link that sets it up again; never a user", () => {
  const a = "3f".repeat(32), b = "a0".repeat(32), pin = "07".repeat(32), colons = (x) => x.match(/../g).join(":");
  const h = wtHost({ user: "ann", wtHashes: `${colons(a)}, ${b}`, certPin: colons(pin) });
  const link = H.readyLinkOf(h);
  assert.ok(!/ann/.test(link));
  assert.deepEqual(H.readyLink(link), { wt: "192.0.2.5:3388", gateway: "127.0.0.1:3390", hashes: [a, b], pin, user: "" });
  assert.equal(H.readyLinkOf({ ...H.blank(), host: "127.0.0.1:3390" }), "");   // an xrdp host: the ?v= link, as before
});
test("Direct TCP ticked or unticked keeps the typed Server (rough edge a)", () => {
  const h = {...H.blank(), wtAddress: "", directHost: "old-rdp:3389"};
  // typed on a new host, then Direct ticked: the field keeps it, Direct TCP goes there
  let w = H.switchWay(h, "box:3388", true);
  assert.equal(w.value, "box:3388"); assert.deepEqual(w.patch, {direct: true, directHost: "box:3388"});
  // unticked again: still the typed text, now WebTransport's address
  w = H.switchWay({...h, ...w.patch}, "box:3388", false);
  assert.equal(w.value, "box:3388"); assert.deepEqual(w.patch, {direct: false, wtAddress: "box:3388"});
  // an empty field shows the address this way already has, and stores nothing
  w = H.switchWay(h, "  ", true);
  assert.equal(w.value, "old-rdp:3389"); assert.deepEqual(w.patch, {direct: true});
  assert.equal(H.switchWay(undefined, "", false).value, "");
});

test("the transport mode is kept as one of four words; a host saved before 20261213 moves over (webtransport → quic, websocket → tcp)", () => {
  const n = (transport) => H.clean({ ...H.blank(), transport }).transport;
  assert.strictEqual(n("webtransport"), "quic"); assert.strictEqual(n("websocket"), "tcp");
  for (const m of ["auto", "quic", "tcp+udp", "tcp"]) assert.strictEqual(n(m), m);
  assert.strictEqual(n("udp"), "auto");
  const M = require("../server-memory.js");
  for (const m of ["tcp", "tcp+udp"]) assert.strictEqual(M.goesByWebTransport({ transport: m, wtAddress: "192.0.2.5:3388" }), false);
  assert.strictEqual(M.goesByWebTransport({ transport: "quic", wtAddress: "192.0.2.5:3388" }), true);
});
