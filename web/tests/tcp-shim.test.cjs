// Direct Sockets for the installed app (tcp-shim.js): TCP as before, and UDP for a socket the client's
// SOCKFS hook marks as a datagram one (item 1 B.1, 2026-12-12), with fake TCPSocket / UDPSocket.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");

function stream() {
  const queue = [], waiting = [];
  return {
    push(v) { const w = waiting.shift(); if (w) w({ value: v, done: false }); else queue.push(v); },
    end() { for (const w of waiting.splice(0)) w({ done: true }); queue.push(null); },
    reader: { read: () => (queue.length ? Promise.resolve(queue[0] === null ? { done: true } : { value: queue.shift(), done: false })
      : new Promise((r) => waiting.push(r))) },
  };
}
function load({ udp = true } = {}) {
  const made = [];
  class Fake {
    constructor(kind, a, b, c) {
      this.kind = kind; this.args = [a, b, c]; this.written = []; this.rx = stream(); made.push(this);
      this.opened = Promise.resolve({ readable: { getReader: () => this.rx.reader },
        writable: { getWriter: () => ({ write: async (x) => { this.written.push(x); } }) } });
    }
    async close() { this.closed = true; this.rx.end(); }
  }
  const ctx = { console: { error() {} }, Promise, Uint8Array, ArrayBuffer, SyntaxError, Error, Number, Object, String,
    TCPSocket: class extends Fake { constructor(h, p, o) { super("tcp", h, p, o); } } };
  if (udp) ctx.UDPSocket = class extends Fake { constructor(o) { super("udp", o); } };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(__dirname, "../tcp-shim.js"), "utf8"), ctx);
  ctx.useDirectTcp();
  return { ctx, made };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
function watch(s) {
  const seen = [];
  s.onopen = () => seen.push("open");
  s.onmessage = (e) => seen.push(`message ${new Uint8Array(e.data).join(",")}`);
  s.onclose = () => seen.push("close");
  s.onerror = () => seen.push("error");
  return seen;
}

test("no datagram mark: TCP through Direct Sockets, as before", async () => {
  const { ctx, made } = load();
  const s = new ctx.WebSocket("ws://box.lan:3388", ["binary"]);
  const seen = watch(s);
  await tick();
  assert.equal(made[0].kind, "tcp");
  assert.deepEqual(made[0].args.slice(0, 2), ["box.lan", 3388]);
  assert.deepEqual(seen, ["open"]);
  assert.equal(s.freerdpTransport, "TCP");
});

test("a datagram socket (the client's SOCKFS mark): UDP, one message one datagram, both ways", async () => {
  const { ctx, made } = load();
  ctx.freerdpSockfsPeer = { type: "dgram", addr: "box.lan", port: 3388 };
  const s = new ctx.WebSocket("ws://box.lan:3388", ["binary"]);
  ctx.freerdpSockfsPeer = null;
  const seen = watch(s);
  await tick();
  assert.equal(made[0].kind, "udp");
  assert.deepEqual({ ...made[0].args[0] }, { remoteAddress: "box.lan", remotePort: 3388 });
  s.send(new Uint8Array([1, 2, 3]).buffer);
  s.send(new Uint8Array([9, 9, 4, 5]).subarray(2));   // a view: only its own bytes
  await tick();
  assert.deepEqual(made[0].written.map((m) => [...m.data]), [[1, 2, 3], [4, 5]]);
  made[0].rx.push({ data: new Uint8Array([7, 8]), remoteAddress: "box.lan", remotePort: 3388 });
  await tick();
  assert.deepEqual(seen, ["open", "message 7,8"]);
  assert.equal(ctx.freerdpNet.tx, 5); assert.equal(ctx.freerdpNet.rx, 2);
  s.close();
  await tick(); await tick();
  assert.equal(seen.at(-1), "close");
});

test("SOCKFS's port marker (a bound socket) never goes on the wire", async () => {
  const { ctx, made } = load();
  ctx.freerdpSockfsPeer = { type: "dgram" };
  const s = new ctx.WebSocket("ws://fd00::5:3388");   // SOCKFS's own form for IPv6: no brackets
  ctx.freerdpSockfsPeer = null;
  await tick();
  assert.deepEqual({ ...made[0].args[0] }, { remoteAddress: "fd00::5", remotePort: 3388 });
  s.send(new Uint8Array([255, 255, 255, 255, 112, 111, 114, 116, 0x0d, 0x3c]));
  s.send(new Uint8Array([255, 255, 255, 255, 112, 111, 114, 116, 0x0d]));   // 9 bytes: a real datagram
  await tick();
  assert.equal(made[0].written.length, 1);
  assert.equal(made[0].written[0].data.length, 9);
});

test("a datagram socket where this app has no UDPSocket: refused at once (FreeRDP goes on over TCP)", () => {
  const { ctx, made } = load({ udp: false });
  assert.equal(ctx.directUdpAvailable, false);
  ctx.freerdpSockfsPeer = { type: "dgram" };
  assert.throws(() => new ctx.WebSocket("ws://box.lan:3388"), /no UDPSocket/);
  assert.equal(made.length, 0);
});

test("addresses: a name, IPv4, IPv6 with or without brackets, a path after the port", async () => {
  const { ctx, made } = load();
  for (const url of ["ws://box.lan:3388", "ws://192.0.2.7:3389/", "ws://fd00::5:3388", "ws://[fd00::5]:3388", "wss://box.lan:443/x/y"]) new ctx.WebSocket(url);
  await tick();
  assert.deepEqual(made.map((m) => m.args.slice(0, 2)), [["box.lan", 3388], ["192.0.2.7", 3389], ["fd00::5", 3388], ["fd00::5", 3388], ["box.lan", 443]]);
  assert.throws(() => new ctx.WebSocket("ws://box.lan"), /bad socket url/);
});
