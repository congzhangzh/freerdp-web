// node --test web/tests/silent-server.test.cjs: a server that never answers over QUIC is named after a short wait, but not
// while the browser's own question about the local network may be open; and when that question is announced
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const W = require("../wt-shim.js");
const HASH = "3f".repeat(32);
const host = (o) => ({ transport: "auto", host: "127.0.0.1:3390", wtAddress: "rdp.example:3389", wtHashes: HASH, ...o });
// wt-shim.test.cjs's stand-ins for the browser's sockets
const src = fs.readFileSync(path.join(__dirname, "wt-shim.test.cjs"), "utf8");
const { fakeWt, open, tick, until } = new Function("W", src.slice(src.indexOf("class FakeWs"), src.indexOf('\ntest("WebTransport opens')) + "\nreturn { fakeWt, open, tick, until };")(W);

test("WebTransport only, a silent server (off, or a firewall drops UDP): ends in time and says which address", async () => {
  fakeWt("silent");
  const said = [];
  const { s, seen } = open({ ...W.plan(host({ transport: "webtransport" }), true), silentMs: 30 }, { failed: (...a) => said.push(a) });
  await until(() => seen.length > 1);
  assert.deepStrictEqual(seen, ["error", "close 4001"]);
  assert.strictEqual(said[0][1], new URL(W.plan(host({ transport: "webtransport" }), true).url).host);
  assert.strictEqual(s.readyState, s.CLOSED);
  // a refusal comes at once: not silence, the old words
  fakeWt("refused"); said.length = 0;
  open(W.plan(host({ transport: "webtransport" }), true), { failed: (...a) => said.push(a) });
  await until(() => said.length > 0);
  assert.strictEqual(said[0][1], "");
  // the browser gives up by itself before our limit (Chrome after about 4 s), with the same words as for a refusal: silence
  const now = Date.now; let later = 0; Date.now = () => now() + later;
  try {
    for (const [after, silent] of [[4000, true], [1500, false]]) {
      fakeWt("refused"); said.length = 0; later = 0;
      open(W.plan(host({ transport: "webtransport" }), true), { failed: (...a) => said.push(a) });
      later = after; await until(() => said.length > 0);
      assert.strictEqual(said[0][1] !== "", silent, `given up after ${after} ms`);
    }
  } finally { Date.now = now; }
  // while Chrome's own question may still be open, nobody blames a firewall
  fakeWt("silent"); said.length = 0;
  open({ ...W.plan(host({ transport: "webtransport" }), true), waitMs: 30 }, { failed: (...a) => said.push(a) });
  await until(() => said.length > 0);
  assert.match(said[0][0], /question still open/); assert.strictEqual(said[0][1], "");
  // allowed: from then on the server is waited for, not the visitor, and its silence is said
  const quic = W.plan(host({ transport: "webtransport" }), true);
  said.length = 0;
  open({ ...quic, waitMs: 60000, silentMs: 30, answered: Promise.resolve("granted") }, { failed: (...a) => said.push(a) });
  await until(() => said.length > 0);
  assert.match(said[0][0], /no answer within 0.03 s/); assert.strictEqual(said[0][1], new URL(quic.url).host);
  // blocked: no word of a firewall, the browser says its own
  said.length = 0;
  open({ ...quic, waitMs: 60, silentMs: 5, answered: Promise.resolve("denied") }, { failed: (...a) => said.push(a) });
  await until(() => said.length > 0);
  assert.strictEqual(said[0][1], "");
});

test("while the browser asks, FreeRDP waits longer than the question: its own 15 s would end the connection first", () => {
  const n = Number(/^\/timeout:(\d+)$/.exec(W.askOption({ waitMs: W.PROMPT_WAIT_MS }, ["/v:10.0.0.5:3388"]))[1]);
  assert.ok(n > W.PROMPT_WAIT_MS && n <= 600000, String(n));   // 600000: the most FreeRDP takes
  assert.strictEqual(W.askOption({ waitMs: null, state: "granted" }, []), "");
  assert.strictEqual(W.askOption(null, []), "");
  assert.strictEqual(W.askOption({ waitMs: 60000 }, ["/timeout:20000"]), "", "the host's own option wins");
});

test("the sentence before the browser's question: a public https page, a private address or this device, and only while it may still ask", () => {
  const page = { protocol: "https:", hostname: "example.github.io" }, open = { state: "prompt" }, CH = "Mozilla/5.0 Chrome/156 Safari/537.36";
  assert.strictEqual(W.mayAsk("10.0.0.5", page, open, CH), "local");
  for (const h of ["127.0.0.1", "localhost", "[::1]"]) assert.strictEqual(W.mayAsk(h, page, open, CH), "loopback", h);
  assert.strictEqual(W.mayAsk("10.0.0.5", page, { state: "granted" }, CH), "");
  assert.strictEqual(W.mayAsk("10.0.0.5", page, { state: "denied" }, CH), "");
  assert.strictEqual(W.mayAsk("10.0.0.5", { ...page, protocol: "http:" }, open, CH), "");
  assert.strictEqual(W.mayAsk("127.0.0.1", { ...page, hostname: "10.0.0.5" }, null, CH), "");
  for (const h of ["198.51.100.7", "gw.example.org", ""]) assert.strictEqual(W.mayAsk(h, page, open, CH), "", h);
  // the permission's name unknown: only Chrome and Edge would ask
  assert.strictEqual(W.mayAsk("10.0.0.5", page, null, CH + " Edg/156"), "local");
  assert.strictEqual(W.mayAsk("10.0.0.5", page, null, "Mozilla/5.0 Gecko/20100101 Firefox/150.0"), "");
  assert.strictEqual(W.mayAsk("127.0.0.1", page, null, "Mozilla/5.0 AppleWebKit/605.1.15 Version/20.0 Safari/605.1.15"), "");
});

test("localAccess tells the visitor's answer once it is given", async () => {
  const status = Object.assign(new EventTarget(), { state: "prompt" });
  const p = await W.localAccess(host({ wtAddress: "10.0.0.5:3388" }), "example.github.io", true, { query: async () => status });
  assert.strictEqual(p.state, "prompt");
  let answer = null; p.answered.then((a) => { answer = a; });
  await tick(); assert.strictEqual(answer, null);
  status.state = "granted"; status.dispatchEvent(new Event("change"));
  await until(() => answer !== null); assert.strictEqual(answer, "granted");
  // a "no": the page names Chrome's block, although the question was still open when it started
  const no = Object.assign(new EventTarget(), { state: "prompt" });
  const q = await W.localAccess(host({ wtAddress: "10.0.0.5:3388" }), "example.github.io", true, { query: async () => no });
  no.state = "denied"; no.dispatchEvent(new Event("change"));
  assert.strictEqual(q.state, "denied"); assert.strictEqual(await q.answered, "denied");
});

test("a gateway's address (the SSH tunnel's end) is asked for the same way", async () => {
  const perms = { query: async ({ name }) => { if (name !== "loopback-network") throw new TypeError("no such permission"); return { state: "prompt" }; } };
  assert.strictEqual((await W.accessTo("127.0.0.1", "example.github.io", perms)).state, "prompt");
  assert.strictEqual(await W.accessTo("gw.example.org", "example.github.io", perms), null);
});
test("a slow line: a server that was there is not called silent, however late it fails", async () => {
  const now = Date.now; let later = 0; Date.now = () => now() + later;
  const late = (e) => { later += 5000; throw e; };
  try {
    for (const [name, ready, silent] of [
      ["its certificate refused", async () => { await tick(); late(new Error("The server's certificate is not valid")); }, false],
      ["opened, then no stream", async () => { await tick(); }, false],
      ["the browser gives no reason", async () => { await tick(); late(Object.assign(new Error("Opening handshake failed."), { source: "session" })); }, true]]) {
      const said = [];
      globalThis.WebTransport = class { ready = ready(); closed = new Promise(() => {}); close() {} createBidirectionalStream = async () => late(new Error("the stream failed")); };
      open(W.plan(host({ transport: "webtransport" }), true), { failed: (...a) => said.push(a) });
      await until(() => said.length > 0);
      assert.strictEqual(said[0][1] !== "", silent, name);
    }
  } finally { Date.now = now; }
});
