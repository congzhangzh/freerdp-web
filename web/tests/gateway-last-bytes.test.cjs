// The browser's own WebSocket (the gateway): FreeRDP reads what the server said last before it sees the end: wt-shim.js, readFirst.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), W = require("../wt-shim.js");
globalThis.CloseEvent ??= class extends Event { constructor(t, o) { super(t); Object.assign(this, o); } };
globalThis.MessageEvent ??= class extends Event { constructor(t, o) { super(t); Object.assign(this, o); } };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// a browser's WebSocket: readyState is the prototype's own, the state goes to closing before the event, handlers beside listeners
class Browser extends EventTarget {
  #state = 0; #on = {};
  constructor(url) { super(); this.url = url; this.sent = []; this.closes = 0; Object.assign(this, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  }
  get readyState() { return this.#state; }
  // a handler takes its place among the listeners when it is set for the first time, as in the HTML standard
  #set(k, f) { if (!(k in this.#on)) this.addEventListener(k, (e) => this.#on[k]?.(e)); this.#on[k] = f; }
  set onmessage(f) { this.#set("message", f); } set onclose(f) { this.#set("close", f); } set onopen(f) { this.#set("open", f); } set onerror(f) { this.#set("error", f); }
  send(d) { this.sent.push(d.byteLength); }
  close() { this.closes++; if (this.#state < 2) this.#state = 2; }
  // the test plays the network
  opens() { this.#state = 1; this.dispatchEvent(new Event("open")); }
  gets(n) { this.dispatchEvent(new MessageEvent("message", { data: new ArrayBuffer(n) })); }
  closing() { this.#state = 2; }
  ends(code = 1000) { this.#state = 3; this.dispatchEvent(new CloseEvent("close", { code, reason: "Target closed", wasClean: true })); }
}
// FreeRDP's side by SOCKFS's rules
function client(unread) {
  const c = { queue: [], closed: [] }, Cls = W.readFirst(Browser, unread ?? (() => c.queue.length)), s = c.s = new Cls("ws://192.0.2.1:3390/");
  s.onmessage = (e) => c.queue.push(e.data.byteLength); s.onclose = (e) => c.closed.push(e.code);
  c.write = () => { if (s.readyState === s.CLOSING || s.readyState === s.CLOSED) return 53; s.send(new Uint8Array(4)); return 0; };
  return c;
}

test("the reason, then the end at once: no write fails before FreeRDP has read it, however long that takes", { timeout: 9000 }, async () => {
  const c = client(); c.s.opens(); assert.equal(c.write(), 0); assert.deepEqual(c.s.sent, [4]);
  c.s.gets(5); c.s.gets(37); c.s.closing(); assert.equal(c.write(), 0, "closing"); c.s.ends(); assert.equal(c.write(), 0, "closed");
  await tick(900); assert.deepEqual(c.closed, []); assert.deepEqual(c.queue, [5, 37]); assert.equal(c.write(), 0); assert.deepEqual(c.s.sent, [4], "nothing goes out any more");
  c.queue.length = 0; await tick(60); assert.deepEqual(c.closed, []); await tick(200); assert.deepEqual(c.closed, [1000]); assert.equal(c.s.readyState, 3); assert.equal(c.write(), 53);
});
test("one close only, with the browser's own code, for every listener", { timeout: 5000 }, async () => {
  const c = client(), heard = []; c.s.addEventListener("close", (e) => heard.push([e.code, e.reason, e.wasClean]), { capture: true });
  c.s.opens(); c.s.gets(5); c.s.ends(1006); c.queue.length = 0; await tick(300); assert.deepEqual(c.closed, [1006]); assert.deepEqual(heard, [[1006, "Target closed", true]]);
});
test("nothing unread, nothing lately: the end is told at once", { timeout: 5000 }, async () => {
  const c = client(); c.s.opens(); c.s.gets(5); c.queue.length = 0; await tick(140); c.s.ends(); assert.deepEqual(c.closed, [1000]); assert.equal(c.s.readyState, 3);
});
test("closing without a close event yet: the state is told once everything is read", { timeout: 5000 }, async () => {
  const c = client(); c.s.opens(); c.s.gets(5); c.s.closing(); assert.equal(c.s.readyState, 1); c.queue.length = 0; await tick(300); assert.equal(c.s.readyState, 2);
  c.s.ends(); assert.deepEqual(c.closed, [1000]);
});
test("a gateway that never answered: as before, at once", () => {
  const c = client(() => undefined); assert.equal(c.s.readyState, 0); c.s.ends(1006); assert.deepEqual(c.closed, [1006]); assert.equal(c.s.readyState, 3);
});
test("FreeRDP or the page closes it: at once, unread bytes or not", { timeout: 5000 }, async () => {
  const c = client(); c.s.opens(); c.s.gets(5); c.s.close(); assert.equal(c.s.readyState, 2); assert.equal(c.s.closes, 1); c.s.ends(); assert.deepEqual(c.closed, [1000]);
  const d = client(); d.s.opens(); d.s.gets(5); d.s.ends(); assert.deepEqual(d.closed, []); d.s.close(); d.queue.length = 0; assert.equal(d.s.readyState, 3); await tick(300); assert.deepEqual(d.closed, []);
});
test("a client that stands: 5 s at the most", { timeout: 9000 }, async () => {
  const c = client(); c.s.opens(); c.s.gets(5); c.s.ends(); await tick(4500); assert.deepEqual(c.closed, []); await tick(800); assert.deepEqual(c.closed, [1000]);
});
test("the browser's WebSocket inside another class; a class without a state of its own stays as it is", () => {
  class Wrapped extends Browser {} assert.notEqual(W.readFirst(Wrapped, () => 0), Wrapped);
  class Plain { constructor() { this.readyState = 0; } } assert.equal(W.readFirst(Plain, () => 0), Plain);
});
test("the page's gateway socket is this one", () => {
  const src = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8"); assert.match(src, /: FreeRDPWebTransport\.readFirst\(NativeWebSocket, unreadOf\);/);
});
