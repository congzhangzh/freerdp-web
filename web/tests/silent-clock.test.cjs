// node --test web/tests/silent-clock.test.cjs: the page's own wait has run out = the server was silent, whatever the clock says:
// a timer may ring 1 ms early by Date.now() (Node: 129 of 3000 timers of 30 ms measured 29 ms)
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const W = require("../wt-shim.js");
const src = fs.readFileSync(path.join(__dirname, "wt-shim.test.cjs"), "utf8");
const { fakeWt, open, until } = new Function("W", src.slice(src.indexOf("class FakeWs"), src.indexOf('\ntest("WebTransport opens')) + "\nreturn { fakeWt, open, until };")(W);
const quic = W.plan({ transport: "webtransport", host: "127.0.0.1:3390", wtAddress: "rdp.example:3389", wtHashes: "3f".repeat(32) }, true);
// the clock stands still, so every wait measures 0 ms
async function said(o, server = "silent") {
  const now = Date.now, at = now(), words = []; Date.now = () => at;
  try { fakeWt(server); open({ ...quic, ...o }, { failed: (...a) => words.push(a) }); await until(() => words.length > 0); } finally { Date.now = now; }
  return words[0][1];   // the address a firewall may stand before, "" = no word of that
}

test("the wait ran out: the silent server is named, also when the clock counted less", async () => {
  assert.strictEqual(await said({ silentMs: 30 }), new URL(quic.url).host);
  assert.strictEqual(await said({ silentMs: 30, waitMs: 60000, answered: Promise.resolve("granted") }), new URL(quic.url).host, "after an Allow");
});

test("not named: a refusal at once, and a wait for the browser's own question", async () => {
  assert.strictEqual(await said({}, "refused"), "");
  assert.strictEqual(await said({ waitMs: 30 }), "", "the question is still open");
  assert.strictEqual(await said({ waitMs: 60, silentMs: 5, answered: Promise.resolve("denied") }), "", "blocked");
});
