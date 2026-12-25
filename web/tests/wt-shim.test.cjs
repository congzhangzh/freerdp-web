// WebTransport for the RDP connection (web/wt-shim.js): which transport a host gets (the product
// owner's rules, 2026-12-06), and the socket FreeRDP's SOCKFS sees, on fake WebTransport and
// WebSocket classes.
const test = require("node:test");
const assert = require("node:assert");
const W = require("../wt-shim.js");

if (typeof globalThis.CloseEvent !== "function") {   // Node before 23
  globalThis.CloseEvent = class extends Event {
    constructor(type, o = {}) { super(type); this.code = o.code; this.reason = o.reason; this.wasClean = o.wasClean; }
  };
}

const HASH = "3f".repeat(32);
// a host with a gateway to fall back to (host); FreeRDP's server alone has none (see "no gateway" below)
const host = (o) => ({ transport: "auto", host: "127.0.0.1:3390", wtAddress: "rdp.example:3389", wtHashes: HASH, ...o });

test("hashes: hex with or without colons, one or several, nothing else", () => {
  assert.strictEqual(W.parseHashes("").length, 0);
  const one = W.parseHashes(HASH.match(/../g).join(":"));
  assert.strictEqual(one.length, 1);
  assert.strictEqual(one[0].length, 32);
  assert.strictEqual(one[0][0], 0x3f);
  assert.strictEqual(W.parseHashes(`${HASH}, ${"ab".repeat(32)}`).length, 2);
  assert.throws(() => W.parseHashes("abc"), /not a SHA-256/);
  assert.throws(() => W.parseHashes("zz".repeat(32)), /not a SHA-256/);
});

test("address: host:port and [v6]:port, nothing else", () => {
  assert.strictEqual(W.sessionUrl("rdp.example:3389"), "https://rdp.example:3389/rdp");
  assert.strictEqual(W.sessionUrl(" [fd00::2]:3389 "), "https://[fd00::2]:3389/rdp");
  assert.throws(() => W.sessionUrl("rdp.example"), /host:port/);
  assert.throws(() => W.sessionUrl("rdp.example:0"), /host:port/);
  assert.throws(() => W.sessionUrl("https://rdp.example:3389/rdp"), /host:port/);
});

test("rule 1: automatic, set up: WebTransport with the gateway as fallback", () => {
  const p = W.plan(host(), true);
  assert.strictEqual(p.url, "https://rdp.example:3389/rdp");
  assert.strictEqual(p.fallback, true);
  assert.strictEqual(p.hashes.length, 1);
});

test("rule 1: automatic, set up, but this browser cannot: the gateway, and it says why", () => {
  const p = W.plan(host(), false);
  assert.match(p.skip, /WebTransport/);
  assert.match(W.plan(host({ wtHashes: "nonsense" }), true).skip, /not a SHA-256/);
  assert.match(W.plan(host({ wtAddress: "nonsense" }), true).skip, /host:port/);
});

test("rule 2: WebTransport only: never the gateway, a failure has its reason", () => {
  const p = W.plan(host({ transport: "webtransport" }), true);
  assert.strictEqual(p.fallback, false);
  assert.match(W.plan(host({ transport: "webtransport" }), false).fail, /WebTransport/);
  assert.match(W.plan(host({ transport: "webtransport", wtAddress: "" }), true).fail, /no WebTransport address/);
  // no hash: the browser's own trust (a certificate from a public CA)
  const ca = W.plan(host({ transport: "webtransport", wtHashes: "" }), true);
  assert.strictEqual(ca.hashes.length, 0);
  assert.strictEqual(ca.fallback, false);
});

test("rule 3: WebSocket only, and Direct TCP: WebTransport never tried", () => {
  assert.strictEqual(W.plan(host({ transport: "websocket" }), true), null);
  assert.strictEqual(W.plan(host({ direct: true }), true), null);
});

test("rule 4: no address or no hash: the gateway at once, nothing to say", () => {
  assert.strictEqual(W.plan(host({ wtAddress: "" }), true), null);
  assert.strictEqual(W.plan(host({ wtHashes: "" }), true), null);
  assert.strictEqual(W.plan({}, true), null);
  assert.strictEqual(W.plan(host({ transport: "bogus", wtAddress: "" }), true), null);
});

// ---- the socket, on fakes ----

// a WebSocket that opens on the next turn and records what it was given
class FakeWs {
  constructor(url, protocols) {
    FakeWs.made.push(this);
    Object.assign(this, { url, protocols, sent: [], closed: false });
    setTimeout(() => this.onopen?.({ type: "open" }), 0);
  }
  send(d) { this.sent.push(d); }
  close() { this.closed = true; this.onclose?.({ code: 1000, reason: "", wasClean: true }); }
}
FakeWs.made = [];

// a WebTransport whose fate the test chooses: "ok", "refused", "rejected" (Firefox) or "silent"
function fakeWt(fate) {
  const made = [];
  globalThis.WebTransport = class {
    constructor(url, options) {
      made.push(this);
      Object.assign(this, { url, options, closedWith: null, written: [] });
      let endSession;
      this.closed = new Promise((ok) => { endSession = ok; });
      // Firefox, refused by a session manager with no session for the user (proof v4, 2026-12-06): ready AND closed
      // reject, both with "WebTransport connection rejected"
      if (fate === "rejected") {
        const no = () => Promise.reject(new Error("WebTransport connection rejected"));
        this.closed = no();
      }
      this.ready = fate === "ok" ? Promise.resolve()
        : fate === "rejected" ? Promise.reject(new Error("WebTransport connection rejected"))
        : fate === "refused" ? Promise.reject(Object.assign(new Error("Opening handshake failed."), { source: "session" }))
        : new Promise(() => {});
      const self = this;
      this.toClient = [];
      this.createBidirectionalStream = async () => ({
        writable: { getWriter: () => ({ write: async (b) => { self.written.push(b); } }) },
        readable: { getReader: () => ({ read: () => new Promise((ok, no) => { self.push = (v) => ok(v); self.breakStream = no; }) }) },
      });
      this.close = (o) => { this.closedWith = o; endSession(); };
      this.endWith = (info) => endSession(info);   // the server's CLOSE_WEBTRANSPORT_SESSION
    }
  };
  return made;
}

function open(p, hooks = {}) {
  const Cls = W.socketClass(FakeWs, p, hooks);
  const s = new Cls("ws://127.0.0.1:3390", ["binary"]);
  const seen = [];
  s.onopen = () => seen.push("open");
  s.onerror = () => seen.push("error");
  s.onclose = (e) => seen.push(`close ${e.code}`);
  s.onmessage = (e) => seen.push(`message ${new Uint8Array(e.data).length}`);
  return { s, seen };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// until it has happened (2 s at most): a fixed 5 ms was too short on a busy machine
const until = async (done) => { for (let i = 0; i < 400 && !done(); i++) await tick(5); };

test("WebTransport opens: FreeRDP's bytes go on the stream, the session ends when the page closes", async () => {
  const made = fakeWt("ok");
  FakeWs.made = [];
  const said = [];
  const { s, seen } = open(W.plan(host(), true), { transport: (w) => said.push(w) });
  await tick();
  assert.deepStrictEqual(seen, ["open"]);
  assert.strictEqual(s.readyState, s.OPEN);
  assert.match(said[0], /^WebTransport \(rdp\.example:3389, UDP\)$/);
  assert.strictEqual(made[0].options.serverCertificateHashes[0].algorithm, "sha-256");
  s.send(new Uint8Array([1, 2, 3]));
  await tick();
  assert.strictEqual(made[0].written[0].length, 3);
  made[0].push({ value: new Uint8Array([9, 9]), done: false });
  await tick();
  assert.ok(seen.includes("message 2"));
  s.close();
  assert.deepStrictEqual(made[0].closedWith, { closeCode: 0, reason: "" });   // the server ends RDP at once
  assert.strictEqual(seen.at(-1), "close 1000");
  assert.strictEqual(FakeWs.made.length, 0);   // the gateway never opened
});

test("automatic, refused: the gateway at once, with the same URL, and the reason said", async () => {
  fakeWt("refused");
  FakeWs.made = [];
  const said = [];
  const { s, seen } = open(W.plan(host(), true), { fallback: (why) => said.push(why) });
  await until(() => seen.length > 0);
  assert.strictEqual(FakeWs.made.length, 1);
  assert.strictEqual(FakeWs.made[0].url, "ws://127.0.0.1:3390");
  assert.deepStrictEqual(FakeWs.made[0].protocols, ["binary"]);
  assert.match(said[0], /doesn't say which/);
  assert.deepStrictEqual(seen, ["open"]);
  s.send(new Uint8Array([7]));
  assert.strictEqual(FakeWs.made[0].sent.length, 1);
});

test("automatic, no answer: the gateway after 3 s", { timeout: 10000 }, async () => {
  fakeWt("silent");
  FakeWs.made = [];
  const said = [];
  const began = Date.now();
  const { seen } = open(W.plan(host(), true), { fallback: (why) => said.push(why) });
  await tick(2500);
  assert.strictEqual(FakeWs.made.length, 0);
  await tick(800);
  assert.strictEqual(FakeWs.made.length, 1);
  assert.match(said[0], /no answer within 3 s \(the server has no session for you yet\?\)/);
  assert.ok(Date.now() - began >= W.TIMEOUT_MS);
  await tick();
  assert.deepStrictEqual(seen, ["open"]);
});

test("WebTransport only, refused: no gateway, the reason, and the socket closes", async () => {
  fakeWt("refused");
  FakeWs.made = [];
  const said = [];
  const { s, seen } = open(W.plan(host({ transport: "webtransport" }), true), { failed: (why) => said.push(why) });
  await until(() => seen.length > 1);
  assert.strictEqual(FakeWs.made.length, 0);
  assert.match(said[0], /doesn't say which/);
  assert.deepStrictEqual(seen, ["error", "close 4001"]);
  assert.strictEqual(s.readyState, s.CLOSED);
});

test("WebTransport only, impossible here: fails at once with the plan's reason", async () => {
  FakeWs.made = [];
  const said = [];
  const { seen } = open({ fail: "this browser has no WebTransport" }, { failed: (why) => said.push(why) });
  await tick();
  assert.deepStrictEqual(said, ["this browser has no WebTransport"]);
  assert.deepStrictEqual(seen, ["error", "close 4001"]);
  assert.strictEqual(FakeWs.made.length, 0);
});

test("the page's wrappers work on it: a subclass overrides send and the onmessage setter", async () => {
  const made = fakeWt("ok");
  const Base = W.socketClass(FakeWs, W.plan(host(), true), {});
  let tx = 0, rx = 0;
  // the shape of app.js's counting wrapper
  const Counted = class extends Base {
    send(d) { tx += d.byteLength; super.send(d); }
    set onmessage(fn) { super.onmessage = (e) => { rx += e.data.byteLength; fn(e); }; }
    get onmessage() { return super.onmessage; }
  };
  const s = new Counted("ws://127.0.0.1:3390", ["binary"]);
  let got = 0;
  s.onmessage = () => { got++; };
  await tick();
  s.send(new Uint8Array(5));
  made[0].push({ value: new Uint8Array(4), done: false });
  await tick();
  assert.strictEqual(tx, 5);
  assert.strictEqual(rx, 4);
  assert.strictEqual(got, 1);
});

test("the reasons the browsers give are not narrowed down: every possible cause is named", () => {
  const chromium = Object.assign(new Error("Opening handshake failed."), { source: "session" });
  assert.match(W.reason(chromium), /no answer \(the server has no session for you yet\?\), the server refused this page, or the server's certificate hash doesn't match/);
  assert.match(W.reason(new Error("WebTransport connection rejected")), /refused this page, or its certificate hash doesn't match/);
  assert.match(W.reason(new Error("CERTIFICATE_VERIFY_FAILED")), /certificate was refused/);
  assert.strictEqual(W.reason(new Error("no answer within 3 s")), "no answer within 3 s");
});

// the server's own word after login (FreeRDP's SERVER_WEBTRANSPORT): the next connect needs nothing typed
const A = "ab".repeat(32), B = "01".repeat(32), C = "c3".repeat(32);
test("parseTold reads the server's line and refuses anything else", () => {
  assert.deepStrictEqual(W.parseTold(`port=3389 host=- sha256=${A},${B}`), { port: 3389, host: "", hashes: `${A},${B}` });
  assert.deepStrictEqual(W.parseTold(`port=443 host=rdp.example.org sha256=${A}`), { port: 443, host: "rdp.example.org", hashes: A });
  assert.strictEqual(W.parseTold(`port=443 host=[::1] sha256=${A}`).host, "[::1]");
  for (const bad of ["", null, `port=0 host=- sha256=${A}`, `port=70000 host=- sha256=${A}`, "port=3389 host=- sha256=",
    `port=3389 host=- sha256=${A.slice(2)}`, `port=3389 host=a/b sha256=${A}`, `port=3389 host=- sha256=${A} x`,
    `port=3389 host=- sha256=${Array(41).fill(A).join(",")}`])
    assert.strictEqual(W.parseTold(bad), null, String(bad));
  assert.ok(W.parseTold(`port=3389 host=- sha256=${Array(40).fill(A).join(",")}`));
});

test("learn: a host's first session keeps the gateway's name + the server's port and the hashes", () => {
  const h = { host: "rdp.example:8443", transport: "auto", wtAddress: "", wtHashes: "" };
  const l = W.learn(h, `port=3389 host=- sha256=${A},${B}`, "rdp.example");
  assert.deepStrictEqual(l, { patch: { wtAddress: "rdp.example:3389", wtHashes: `${A},${B}` }, change: "new" });
  // and so the next connect plans WebTransport, nothing typed
  const p = W.plan({ ...h, ...l.patch }, true);
  assert.strictEqual(p.url, "https://rdp.example:3389/rdp");
  assert.strictEqual(p.hashes.length, 2);
  assert.ok(p.fallback);
});

test("learn: the same list is 'same'; a new list is 'changed'; the server's own name wins", () => {
  const h = { transport: "auto", wtAddress: "rdp.example:3389", wtHashes: `${B},${A}` };
  assert.strictEqual(W.learn(h, `port=3389 host=- sha256=${A},${B}`, "rdp.example").change, "same");
  assert.strictEqual(W.learn(h, `port=3389 host=- sha256=${B},${C}`, "rdp.example").change, "changed");
  const named = W.learn(h, `port=4433 host=wt.example sha256=${A},${B}`, "rdp.example");
  assert.deepStrictEqual(named, { patch: { wtAddress: "wt.example:4433", wtHashes: `${A},${B}` }, change: "address" });
});

test("learn: an address typed by hand stays when the server names none", () => {
  const h = { transport: "webtransport", wtAddress: "fwd.example:5000", wtHashes: "" };
  assert.deepStrictEqual(W.learn(h, `port=3389 host=- sha256=${A}`, "rdp.example").patch, { wtAddress: "fwd.example:5000", wtHashes: A });
});

test("learn: nothing for WebSocket only, a bad line, or no name at all", () => {
  const line = `port=3389 host=- sha256=${A}`;
  assert.strictEqual(W.learn({ transport: "websocket" }, line, "rdp.example"), null);
  assert.strictEqual(W.learn({ transport: "auto" }, "port=3389", "rdp.example"), null);
  assert.strictEqual(W.learn({ transport: "auto", wtAddress: "", wtHashes: "" }, line, ""), null);
  // a host whose saved hashes are broken takes the server's list as new
  assert.strictEqual(W.learn({ transport: "auto", wtHashes: "zz" }, line, "rdp.example").change, "new");
});

test("Firefox's refusal: the gateway, the line names no session too, and no promise is left unhandled", async () => {
  const unhandled = [];
  const seenUnhandled = (e) => unhandled.push(String(e?.message || e));
  process.on("unhandledRejection", seenUnhandled);
  try {
    fakeWt("rejected");
    FakeWs.made = [];
    const said = [];
    open(W.plan(host(), true), { fallback: (why) => said.push(why) });
    await tick(50);
    await new Promise((ok) => setImmediate(ok));
    assert.strictEqual(FakeWs.made.length, 1);
    assert.match(said[0], /the server has no session for you yet, refused this page, or its certificate hash doesn't match/);
    assert.deepStrictEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", seenUnhandled);
  }
});

// the product owner, 2026-12-06: a gateway reached over a tunnel (ssh -L, the documented way) is a loopback name;
// UDP doesn't cross the tunnel, so a learned "127.0.0.1:<port>" made every Automatic connect wait for nothing first
test("learn: through a loopback gateway with no server-named address, no WebTransport address is kept", () => {
  for (const gw of ["127.0.0.1", "localhost", "[::1]", "127.0.0.2"]) {
    const h = { host: `${gw}:3390`, transport: "auto", wtAddress: "", wtHashes: "" };
    const l = W.learn(h, `port=3388 host=- sha256=${A},${B}`, gw);
    assert.deepStrictEqual(l, { patch: { wtAddress: "", wtHashes: `${A},${B}` }, change: "tunnel" }, gw);
    assert.strictEqual(W.plan({ ...h, ...l.patch }, true), null, gw);   // the gateway, never a wait
    // said once: the next session, same list, says nothing
    assert.strictEqual(W.learn({ ...h, ...l.patch }, `port=3388 host=- sha256=${B},${A}`, gw).change, "same", gw);
  }
  // an address learned so before (freerdp-web 20261206.1) is taken back
  const old = { transport: "auto", wtAddress: "127.0.0.1:3388", wtHashes: `${A},${B}` };
  const back = W.learn(old, `port=3388 host=- sha256=${A},${B}`, "127.0.0.1");
  assert.deepStrictEqual(back, { patch: { wtAddress: "", wtHashes: `${A},${B}` }, change: "tunnel" });
  // an address typed by hand stays; a name the server gives (a mesh or LAN address) is kept and used
  const typed = { transport: "auto", wtAddress: "192.0.2.5:3388", wtHashes: "" };
  assert.strictEqual(W.learn(typed, `port=3388 host=- sha256=${A}`, "127.0.0.1").patch.wtAddress, "192.0.2.5:3388");
  const named = W.learn({ transport: "auto", wtAddress: "", wtHashes: "" }, `port=3388 host=192.0.2.5 sha256=${A}`, "127.0.0.1");
  assert.deepStrictEqual(named, { patch: { wtAddress: "192.0.2.5:3388", wtHashes: A }, change: "new" });
  // a gateway that is not loopback is unchanged
  assert.strictEqual(W.learn({ transport: "auto" }, `port=3388 host=- sha256=${A}`, "127.example").patch.wtAddress, "127.example:3388");
});

test("address spaces as Chrome ranks them for Local Network Access", () => {
  for (const h of ["127.0.0.1", "localhost", "[::1]", "a.localhost"]) assert.strictEqual(W.addressSpace(h), "loopback", h);
  for (const h of ["10.1.2.3", "192.168.1.20", "172.16.0.1", "172.31.9.9", "169.254.1.1", "100.64.0.1", "100.127.255.254", "[fd00::2]", "fe80::1", "nas.local"])
    assert.strictEqual(W.addressSpace(h), "local", h);
  for (const h of ["172.32.0.1", "8.8.8.8", "example.github.io", "100.63.0.1", "100.128.0.1", "[2001:db8::1]"]) assert.strictEqual(W.addressSpace(h), "public", h);
});
test("localAccess: asked only from a more public page; its state read; a long wait while Chrome asks", async () => {
  const perms = (states) => ({ query: async ({ name }) => { if (!(name in states)) throw new TypeError("no such permission"); return { state: states[name] }; } });
  const local = host({ wtAddress: "10.0.0.5:3388" });
  const p = await W.localAccess(local, "example.github.io", true, perms({ "local-network": "prompt" }));
  assert.deepStrictEqual(p, { space: "local", address: "10.0.0.5", state: "prompt", waitMs: W.PROMPT_WAIT_MS });
  assert.strictEqual((await W.localAccess(local, "example.github.io", true, perms({ "local-network-access": "denied" }))).state, "denied");   // the older name
  assert.strictEqual((await W.localAccess(local, "example.github.io", true, perms({ "local-network": "granted" }))).waitMs, null);
  assert.strictEqual(await W.localAccess(local, "10.0.0.9", true, perms({ "local-network": "prompt" })), null);   // a local page: same space
  assert.strictEqual(await W.localAccess(local, "example.github.io", true, perms({})), null);   // a browser without it
  assert.strictEqual(await W.localAccess(host(), "example.github.io", true, perms({ "local-network": "prompt" })), null);   // a public server
  assert.strictEqual(await W.localAccess(host({ transport: "websocket" }), "example.github.io", true, perms({ "local-network": "prompt" })), null);
  const loop = await W.localAccess(host({ wtAddress: "127.0.0.1:3388" }), "example.github.io", true, perms({ "loopback-network": "prompt" }));
  assert.strictEqual(loop.space, "loopback");
  // Chrome holds local and loopback for equal: a page on the local network is not asked for this machine
  assert.strictEqual(await W.localAccess(host({ wtAddress: "127.0.0.1:3388" }), "10.0.0.9", true, perms({ "loopback-network": "prompt" })), null);
});

// his fault 3 (2026-12-12): FreeRDP's server alone (its ready link: no gateway) is WebTransport only in
// Automatic too; a fallback, where there is a gateway, goes to the gateway's own address, never to /v:
test("no gateway: Automatic is WebTransport only (no fallback, no wait for one); without a hash the browser's own trust", () => {
  const p = W.plan(host({ host: "", wtAddress: "192.0.2.5:3388" }), true);
  assert.strictEqual(p.url, "https://192.0.2.5:3388/rdp"); assert.strictEqual(p.fallback, false);
  const bare = W.plan(host({ host: "", wtAddress: "192.0.2.5:3388", wtHashes: "" }), true);
  assert.strictEqual(bare.url, "https://192.0.2.5:3388/rdp"); assert.strictEqual(bare.hashes.length, 0);
  assert.ok(W.plan(host({ host: "", wtAddress: "192.0.2.5:3388" }), false).fail, "no WebTransport here: says so, no gateway to try");
  assert.strictEqual(W.plan(host({ host: "", wtAddress: "" }), true), null);
});
test("a fallback opens the gateway's own address (gatewayUrl), not the URL FreeRDP built from /v:", async () => {
  class FakeWT { constructor() { this.ready = Promise.reject(new Error("Opening handshake failed")); this.closed = this.ready; } close() {} }
  const made = [];
  class FakeWs { constructor(url) { made.push(url); } }
  globalThis.WebTransport = FakeWT;
  try {
    const p = { ...W.plan(host(), true), gatewayUrl: "ws://127.0.0.1:3390/" };
    const Cls = W.socketClass(FakeWs, p, {});
    new Cls("ws://rdp.example:3389/", ["binary"]);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(made, ["ws://127.0.0.1:3390/"]);
  } finally { delete globalThis.WebTransport; }
});

test("the server ends the session with its other-user code: the page is told, after the stream's own error (item 4)", async () => {
  const made = fakeWt("ok");
  const told = [];
  const { seen } = open(W.plan(host(), true), { otherUser: (why) => told.push(why) });
  await tick();
  // Chromium 133 (probe 2026-12-12): the stream's read fails first, closed resolves with the code after it
  made[0].breakStream(Object.assign(new Error("The session is closed."), { source: "session", streamErrorCode: null }));
  await tick(20);
  made[0].endWith({ closeCode: W.OTHER_USER, reason: "this machine's QUIC is serving another user's desktop" });
  await tick(20);
  assert.deepStrictEqual(told, ["this machine's QUIC is serving another user's desktop"]);
  assert.deepStrictEqual(seen, ["open", "close 1000"]);
  assert.strictEqual(W.OTHER_USER, 0x52445054);
});

test("a lost connection (no code: what a bare CONNECTION_CLOSE gives) says nothing about another user", { timeout: 5000 }, async () => {
  const made = fakeWt("ok");
  const told = [];
  const { seen } = open(W.plan(host(), true), { otherUser: (why) => told.push(why) });
  await tick();
  made[0].breakStream(Object.assign(new Error("Connection lost."), { source: "session", streamErrorCode: null }));
  await tick(400);   // closed never settles here: the read error ends it after the short wait
  assert.deepStrictEqual(told, []);
  assert.deepStrictEqual(seen, ["open", "close 1006"]);
});

test("another close code is named, not taken for another user", async () => {
  const made = fakeWt("ok");
  const told = [];
  const { s, seen } = open(W.plan(host(), true), { otherUser: (why) => told.push(why) });
  let why = "";
  s.addEventListener("close", (e) => { why = e.reason; });
  await tick();
  made[0].endWith({ closeCode: 7, reason: "bye" });
  await tick(20);
  assert.deepStrictEqual(told, []);
  assert.deepStrictEqual(seen, ["open", "close 1000"]);
  assert.match(why, /code 7: bye/);
});

test("the installed app: a Direct host with FreeRDP's hashes tries WebTransport first, Direct TCP after (item 1)", () => {
  const d = (o) => ({ transport: "auto", direct: true, directHost: "box.lan:3388", wtAddress: "", wtHashes: HASH, host: "", ...o });
  const p = W.planDirect(d(), true);
  assert.strictEqual(p.url, "https://box.lan:3388/rdp");   // its own address: FreeRDP's port takes TCP, UDP and QUIC
  assert.strictEqual(p.fallback, true); assert.strictEqual(p.tcp, true); assert.strictEqual(p.hashes.length, 1);
  assert.strictEqual(W.planDirect(d({ wtAddress: "box.lan:4433" }), true).url, "https://box.lan:4433/rdp");   // the server named another port
  assert.strictEqual(W.planDirect(d({ wtHashes: "" }), true), null);              // no hashes: Direct TCP at once
  assert.strictEqual(W.planDirect(d({ transport: "websocket" }), true), null);    // the transport choice: TCP only
  assert.match(W.planDirect(d(), false).skip, /WebTransport/);                    // no WebTransport here: TCP, said
  assert.strictEqual(W.planDirect(d({ transport: "webtransport" }), true).fallback, false);
  assert.strictEqual(W.planDirect(d({ direct: false }), true), null);
  assert.strictEqual(W.plan(d(), true), null);   // plan() itself still leaves Direct hosts alone
});

test("learn: a Direct host keeps the server's hashes and its own name with the told port, no tunnel rule", () => {
  const line = `port=3388 host=- sha256=${A}`;
  const l = W.learn({ transport: "auto", direct: true, directHost: "box.lan:3388", wtAddress: "", wtHashes: "" }, line, "");
  assert.deepStrictEqual(l, { patch: { wtAddress: "box.lan:3388", wtHashes: A }, change: "new" });
  // a server on this computer: loopback is a real UDP path here (no SSH tunnel), so the address is kept
  const lo = W.learn({ transport: "auto", direct: true, directHost: "127.0.0.1:3388", wtAddress: "", wtHashes: "" }, line, "");
  assert.strictEqual(lo.patch.wtAddress, "127.0.0.1:3388");
});

test("installed app, WebTransport fails: Direct TCP gets FreeRDP's own URL, and the reason is said", async () => {
  fakeWt("refused");
  FakeWs.made = [];
  const said = [];
  const p = W.planDirect({ transport: "auto", direct: true, directHost: "box.lan:3388", wtAddress: "", wtHashes: HASH, host: "" }, true);
  const Cls = W.socketClass(FakeWs, { ...p, gatewayUrl: null }, { fallback: (why) => said.push(why) });
  const s = new Cls("ws://box.lan:3388", ["binary"]);
  await until(() => FakeWs.made.length > 0 && said.length > 0);
  assert.strictEqual(FakeWs.made.length, 1);
  assert.strictEqual(FakeWs.made[0].url, "ws://box.lan:3388");
  assert.match(said[0], /doesn't say which/);
  s.close();
});

test("RDP-UDP: FreeRDP's lines say whether its tunnel came up, failed or was declined (the page says TCP only)", () => {
  const L = (s) => W.rdpUdpLine(s);
  assert.deepStrictEqual(L("[14:02:11:123] [7:9] [INFO][com.freerdp.core.multitransport] - [rdpudp_x]: RDP-UDP connected, protocol version 0x0101, MTU 1232"), { state: "up" });
  assert.deepStrictEqual(L("[INFO][com.freerdp.core.multitransport] - UDP multitransport tunnel ready (RDP-UDP version 0x0101)"), { state: "up" });
  assert.deepStrictEqual(L("[INFO][com.freerdp.core.multitransport] - setting up a reliable UDP tunnel for request 1"), { state: "trying" });
  assert.deepStrictEqual(L("[WARN][com.freerdp.core.multitransport] - RDP-UDP connection failed: no SYN+ACK after 5 tries"), { state: "failed", why: "no SYN+ACK after 5 tries" });
  assert.deepStrictEqual(L("[WARN][com.freerdp.core.multitransport] - UDP multitransport tunnel failed: Tunnel Create Response reported a failure"), { state: "failed", why: "Tunnel Create Response reported a failure" });
  assert.deepStrictEqual(L("[INFO][com.freerdp.core.multitransport] - UDP tunnel failed, continuing session on TCP"), { state: "failed", why: "" });
  assert.deepStrictEqual(L("[udp-shim] fd00::5:3388: NotAllowedError: Permission denied"), { state: "failed", why: "NotAllowedError: Permission denied" });
  assert.deepStrictEqual(L("[INFO][com.freerdp.core.multitransport] - declining UDP, the main connection goes through a gateway"), { state: "declined", why: "the main connection goes through a gateway" });
  assert.strictEqual(L("[udp-shim] box:3388: UDP via Direct Sockets"), null);   // opened: not an outcome yet
  assert.strictEqual(L("[INFO][com.freerdp.core] - anything else"), null);
});

test("the name FreeRDP gives the connection: WebTransport (QUIC), or the fallback's own (TCP; none for the gateway)", async () => {
  fakeWt("ok");
  let { s } = open(W.plan(host(), true));
  await tick();
  assert.strictEqual(s.freerdpTransport, "WebTransport (QUIC)");
  fakeWt("refused");
  FakeWs.made = [];
  ({ s } = open(W.plan(host(), true)));
  await until(() => s.freerdpTransport !== undefined);
  assert.strictEqual(s.freerdpTransport, "");   // the gateway's WebSocket: FreeRDP's own "WebSocket"
  class Tcp extends FakeWs { constructor(u, p) { super(u, p); this.freerdpTransport = "TCP"; } }
  fakeWt("refused");
  const p = W.planDirect({ transport: "auto", direct: true, directHost: "box.lan:3388", wtAddress: "", wtHashes: HASH, host: "" }, true);
  const Cls = W.socketClass(Tcp, { ...p, gatewayUrl: null }, {});
  const d = new Cls("ws://box.lan:3388", ["binary"]);
  await until(() => d.freerdpTransport !== undefined);
  assert.strictEqual(d.freerdpTransport, "TCP");
});

test("RDP-UDP: the real client's lines (wasm-g1's relay proof out-20261212-141143-udp2) read as up", () => {
  assert.deepStrictEqual(W.rdpUdpLine("[INFO][com.freerdp.core.multitransport] - [process_syn_ack]: RDP-UDP connected, protocol version 0x0101, MTU 1232"), { state: "up" });
  assert.deepStrictEqual(W.rdpUdpLine("[INFO][com.freerdp.core.multitransport] - [emt_process_pdus]: UDP multitransport tunnel ready (RDP-UDP version 0x0101)"), { state: "up" });
  // the stats name comes from FreeRDP's metric (core.transport), not from this classifier
  assert.strictEqual(W.rdpUdpLine("[INFO][com.freerdp.core.transport] - [transport_set_tunnel_name]: the connection runs over WebSocket + RDP-UDP (UDP 127.0.0.1:23388)"), null);
});

test("the transport mode: four words, the old two read as quic and tcp; the Transport row puts the mode last (2026-12-13)", () => {
  assert.deepStrictEqual(W.MODES, ["auto", "quic", "tcp+udp", "tcp"]);
  assert.strictEqual(W.modeOf("webtransport"), "quic"); assert.strictEqual(W.modeOf("websocket"), "tcp");
  assert.strictEqual(W.modeOf("tcp+udp"), "tcp+udp"); assert.strictEqual(W.modeOf("nonsense"), "auto"); assert.strictEqual(W.modeOf(undefined), "auto");
  // no QUIC tried: no plan, whatever the host has set up
  assert.strictEqual(W.plan(host({ transport: "tcp" }), true), null);
  assert.strictEqual(W.plan(host({ transport: "tcp+udp" }), true), null);
  assert.strictEqual(W.planDirect({ direct: true, directHost: "box.lan:3388", wtHashes: HASH, transport: "tcp+udp" }, true), null);
  // quic: no fallback
  assert.strictEqual(W.plan(host({ transport: "quic" }), true).fallback, false);
  assert.match(W.plan(host({ transport: "quic" }), false).fail, /WebTransport/);
  // the row
  assert.strictEqual(W.modeShown("WebSocket gateway", "tcp"), "WebSocket gateway (forced)");
  assert.strictEqual(W.modeShown("WebTransport (127.0.0.1:3388, UDP)", "auto"), "WebTransport (127.0.0.1:3388, UDP) (auto)");
  assert.strictEqual(W.modeShown("WebSocket gateway", "auto", "WebTransport: no answer in 3 s"), "WebSocket gateway (auto: WebTransport: no answer in 3 s)");
  assert.strictEqual(W.modeShown("–", "quic"), "–");   // nothing connected yet: no brackets
  // what this browser can do
  assert.deepStrictEqual(W.modesHere({ wt: true, udp: false }), { auto: "", tcp: "", quic: "", "tcp+udp": "only in the installed app (Direct Sockets)" });
  assert.match(W.modesHere({ wt: false, udp: true }).quic, /no WebTransport/);
  assert.strictEqual(W.noQuic("tcp+udp"), true); assert.strictEqual(W.noQuic("websocket"), true); assert.strictEqual(W.noQuic("auto"), false);
});

test("FreeRDP's refusal of a named mode (release .8, quic-g3's line): its words, as they are", () => {
  const line = "[07:01:02:003] [1:2] [ERROR][com.freerdp.core.transport] - [transport_refuse]: transport: asked tcp+udp, refused: TCP + RDP-UDP: the server at 192.0.2.5:3388 offers no RDP-UDP (it announces no UDP transport)";
  assert.deepStrictEqual(W.transportRefusal(line), { mode: "tcp+udp", words: "TCP + RDP-UDP: the server at 192.0.2.5:3388 offers no RDP-UDP (it announces no UDP transport)" });
  assert.strictEqual(W.transportRefusal("[INFO][com.freerdp.core.transport] - [x]: transport: asked tcp+udp, got TCP + RDP-UDP (forced)"), null);
  assert.strictEqual(W.transportRefusal("[ERROR][com.freerdp.core.nego] - [x]: transport: asked tcp, refused: no"), null);   // another tag
});
