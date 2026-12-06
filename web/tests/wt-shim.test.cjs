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
const host = (o) => ({ transport: "auto", wtAddress: "rdp.example:3389", wtHashes: HASH, ...o });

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

// a WebTransport whose fate the test chooses: "ok", "refused" or "silent"
function fakeWt(fate) {
  const made = [];
  globalThis.WebTransport = class {
    constructor(url, options) {
      made.push(this);
      Object.assign(this, { url, options, closedWith: null, written: [] });
      let endSession;
      this.closed = new Promise((ok) => { endSession = ok; });
      this.ready = fate === "ok" ? Promise.resolve()
        : fate === "refused" ? Promise.reject(Object.assign(new Error("Opening handshake failed."), { source: "session" }))
        : new Promise(() => {});
      const self = this;
      this.toClient = [];
      this.createBidirectionalStream = async () => ({
        writable: { getWriter: () => ({ write: async (b) => { self.written.push(b); } }) },
        readable: { getReader: () => ({ read: () => new Promise((ok) => { self.push = (v) => ok(v); }) }) },
      });
      this.close = (o) => { this.closedWith = o; endSession(); };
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
  await tick(5);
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
  assert.match(said[0], /no session within 3 s/);
  assert.ok(Date.now() - began >= W.TIMEOUT_MS);
  await tick();
  assert.deepStrictEqual(seen, ["open"]);
});

test("WebTransport only, refused: no gateway, the reason, and the socket closes", async () => {
  fakeWt("refused");
  FakeWs.made = [];
  const said = [];
  const { s, seen } = open(W.plan(host({ transport: "webtransport" }), true), { failed: (why) => said.push(why) });
  await tick(5);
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
  assert.match(W.reason(chromium), /no answer, the server refused this page, or the server's certificate hash doesn't match/);
  assert.match(W.reason(new Error("WebTransport connection rejected")), /refused this page, or its certificate hash doesn't match/);
  assert.match(W.reason(new Error("CERTIFICATE_VERIFY_FAILED")), /certificate was refused/);
  assert.strictEqual(W.reason(new Error("no session within 3 s")), "no session within 3 s");
});
