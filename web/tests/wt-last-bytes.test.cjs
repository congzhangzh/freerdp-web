// The server's last bytes (why it ended) reach FreeRDP although the connection has ended behind them: wt-shim.js, READ_MS.
const test = require("node:test"), assert = require("node:assert"), W = require("../wt-shim.js");
globalThis.CloseEvent ??= class extends Event { constructor(t, o) { super(t); Object.assign(this, o); } };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const HASH = Array(32).fill("ab").join(":");

// a session the test ends: the stream's reads and writes, and closed
function played() {
  const made = [];
  globalThis.WebTransport = class {
    constructor() { made.push(this); this.ready = Promise.resolve(); this.written = 0; this.byPage = 0; this.reads = []; this.closed = new Promise((ok, no) => { this.endWith = ok; this.lose = no; }); }
    async createBidirectionalStream() {
      return { writable: { getWriter: () => ({ write: () => { this.written++; return this.writeFails ? Promise.reject(new Error("The stream is closed.")) : Promise.resolve(); } }) },
        readable: { getReader: () => ({ read: () => new Promise((ok, no) => { this.push = (n) => ok({ value: new Uint8Array(n), done: false }); this.finish = () => ok({ value: undefined, done: true }); this.breakStream = no; }) }) } };
    }
    close() { this.byPage++; }
  };
  return made;
}
// FreeRDP's side, by SOCKFS's rules: a queue, and a write to a closed socket is ENOTCONN (53)
function client(hooks = {}) {
  const Cls = W.socketClass(class {}, { url: "https://192.0.2.1:3388/rdp", hashes: W.parseHashes(HASH), fallback: false }, hooks);
  const s = new Cls("ws://192.0.2.1:3388", ["binary"]), c = { s, queue: [], closed: [] };
  s.onmessage = (e) => c.queue.push(e.data.byteLength); s.onclose = (e) => c.closed.push(e.code);
  c.write = () => { if (s.readyState === s.CLOSING || s.readyState === s.CLOSED) return 53; s.send(new Uint8Array(4)); return 0; };
  return c;
}

test("the end is told only when FreeRDP has taken everything, however long that takes", { timeout: 9000 }, async () => {
  const made = played(); let c; c = client({ unread: (s) => { assert.equal(s, c.s); return c.queue.length; } }); await tick(10); const wt = made[0];
  wt.push(5); await tick(); wt.push(37); await tick(); wt.endWith({ closeCode: 0, reason: "" }); await tick(1200);
  assert.deepEqual(c.closed, []); assert.equal(c.write(), 0); c.queue.shift(); await tick(300); assert.deepEqual(c.closed, []);
  c.queue.shift(); assert.equal(c.write(), 0); await tick(40); assert.deepEqual(c.closed, []); await tick(200); assert.deepEqual(c.closed, [1000]); assert.equal(c.write(), 53);
});

test("a queue that was empty long before: at once; a client that stands: 5 s at the most", { timeout: 9000 }, async () => {
  let made = played(), c = client({ unread: () => 0 }); await tick(10);
  made[0].push(5); await tick(140); made[0].endWith({ closeCode: 0, reason: "" }); await tick(15); assert.deepEqual(c.closed, [1000]);
  made = played(); c = client({ unread: () => 1 }); await tick(10);
  made[0].push(5); await tick(); made[0].endWith({ closeCode: 0, reason: "" }); await tick(4500); assert.deepEqual(c.closed, []); await tick(700); assert.deepEqual(c.closed, [1000]);
});

test("the page finds FreeRDP's own queue for a socket", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../app.js"), "utf8"), f = src.match(/const unreadOf = [^\n]+\n/)[0];
  const s = {}, sock = { peers: { "a:1": { socket: s } }, recv_queue: [1, 2, 3] };
  const of = (Module) => new Function("Module", f + "return unreadOf;")(Module);
  assert.equal(of({ FS: { streams: [null, { node: {} }, { node: { sock: { peers: {}, recv_queue: [9] } } }, { node: { sock } }] } })(s), 3);
  assert.equal(of({ FS: { streams: [] } })(s), undefined); assert.equal(of({})(s), undefined); assert.equal(of(undefined)(s), undefined);
});

test("the reason, then the end at once: a write doesn't fail while the reason is unread, and nothing goes out any more", { timeout: 5000 }, async () => {
  const made = played(), c = client(); await tick(10); const wt = made[0];
  wt.push(37); await tick(); wt.breakStream(new Error("Connection lost.")); wt.lose(new Error("Connection lost.")); await tick(30);
  const sent = wt.written; assert.equal(c.write(), 0); assert.deepEqual(c.queue, [37]); assert.equal(wt.written, sent); assert.deepEqual(c.closed, []);
  await tick(220); assert.deepEqual(c.closed, [], "no queue to be seen: 500 ms"); await tick(400); assert.deepEqual(c.closed, [1006]); assert.equal(c.write(), 53);
});

test("a write that fails first doesn't cut off what still comes", { timeout: 5000 }, async () => {
  const made = played(), c = client(); await tick(10); const wt = made[0];
  wt.push(5); await tick(); wt.writeFails = true; c.write(); await tick(10); assert.equal(wt.byPage, 0); wt.push(37); await tick(10);
  assert.deepEqual(c.queue, [5, 37]); await tick(600); assert.deepEqual(c.closed, [1006]); assert.equal(wt.byPage, 1);
});

test("the server ends its side of the stream first and waits: FreeRDP reads to the end, and its own close goes out at once", { timeout: 9000 }, async () => {
  const made = played(); let c; c = client({ unread: () => c.queue.length }); await tick(10); const wt = made[0];
  wt.push(37); await tick(); wt.finish(); await tick(900); assert.deepEqual(c.closed, []); assert.equal(c.write(), 0); assert.deepEqual(c.queue, [37]); assert.equal(wt.byPage, 0);
  c.queue.length = 0; c.s.close(); assert.equal(wt.byPage, 1); assert.deepEqual(c.closed, [1000]); await tick(400); assert.deepEqual(c.closed, [1000]);
});

test("nothing came lately: the end is told at once, as before", { timeout: 5000 }, async () => {
  const made = played(), c = client(); await tick(10); const wt = made[0];
  wt.push(5); await tick(560); wt.endWith({ closeCode: 0, reason: "" }); await tick(20); assert.deepEqual(c.closed, [1000]);
});

test("the client's own close ends it at once, one close only", { timeout: 5000 }, async () => {
  const made = played(), c = client(); await tick(10); const wt = made[0];
  wt.push(5); await tick(); wt.endWith({ closeCode: 0, reason: "" }); await tick(10); assert.deepEqual(c.closed, []);
  c.s.close(); assert.deepEqual(c.closed, [1000]); await tick(600); assert.deepEqual(c.closed, [1000]); assert.equal(wt.byPage, 1);
});

test("another user's desktop is told once, also right after bytes", { timeout: 5000 }, async () => {
  const told = [], made = played(), c = client({ otherUser: (w) => told.push(w) }); await tick(10); const wt = made[0];
  wt.push(5); await tick(); wt.endWith({ closeCode: W.OTHER_USER, reason: "x" }); wt.breakStream(new Error("The session is closed.")); await tick(700);
  assert.deepEqual(told, ["x"]); assert.deepEqual(c.closed, [1000]);
});
