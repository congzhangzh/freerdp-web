// node --test web/tests/late-allow.test.cjs: Chrome's question (may this page reach apps on this device?) answered with Allow
// after the gateway had given up on the silent line: the page connects once more by itself
"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
// bridge.test.cjs's page without a browser (its fixture, everything before its first test), which can also make an element
const bridge = fs.readFileSync(path.join(__dirname, "bridge.test.cjs"), "utf8"), doc = "document:{getElementById:element,";
assert.ok(bridge.includes(doc));
const fixture = new Function("require", "__dirname", bridge.slice(0, bridge.indexOf("\ntest(")).replace(doc, doc + 'createElement:tag=>element("made-"+tag),') + "\nreturn fixture;")(require, __dirname);

const NOTHING = "Nothing answers at 127.0.0.1:3390. Is the SSH tunnel running?", ASKS = " If your browser asks about apps on this device, choose Allow.";
const settle = () => new Promise((ok) => setImmediate(() => setImmediate(ok)));
// a page whose first connection has begun while the question was in the state `first`; tries = the clients started so far
async function page(first, run, { host = "127.0.0.1:3390", kept = true } = {}) {
  const had = Object.getOwnPropertyDescriptor(globalThis.navigator, "permissions"), status = { state: first, addEventListener() {} };
  Object.defineProperty(globalThis.navigator, "permissions", { configurable: true, value: { query: async () => status } });
  try {
    const f = fixture({ direct: false, wt: true }); f.selected.host = host; f.context.FreeRDPHostsUI.current().host = host;
    f.context.FreeRDPHostsUI.lock = () => {};   // the fixture's vault is for one connection; with it no second try could ever be seen
    const pending = f.context.connect(); await Promise.resolve(); f.context.Module.onRuntimeInitialized(); await pending; assert.equal(f.calls.length, 1);
    f.context.createFreeRDP = () => {};   // a client that can start again, with the password kept for it
    f.kept = kept; vm.runInContext("newClient = () => {};", f.context); f.context.isKept = () => f.kept;
    vm.runInContext(`again.keep = () => {}; again.has = () => isKept(); again.take = async () => "kept-in-memory";`, f.context);
    const on = {
      f, status, tries: () => f.calls.length, said: () => f.elements.get("endText").textContent, button: () => !f.elements.get("endReconnect").hidden, bar: () => !f.elements.get("endBar").hidden,
      // the gateway closed the line and FreeRDP gave up; opened = the line had stood
      fails: async (opened = false) => { vm.runInContext(`conn.noAnswer = ${!opened}; conn.opened = ${opened}; crash.running = false;`, f.context); f.context.sessionEnded(true); await settle(); },
    };
    await run(on);
    if (f.kept && f.elements.get("endReconnect").hidden === false) { const n = f.calls.length; f.elements.get("endReconnect").onclick(); await settle(); assert.equal(f.calls.length, n + 1, "a click still connects"); }
  } finally { if (had) Object.defineProperty(globalThis.navigator, "permissions", had); else delete globalThis.navigator.permissions; }
}

test("Allow after the gateway gave up: once more by itself, with the password kept in memory, and never a third time", () => page("prompt", async (p) => {
  p.status.state = "granted"; await p.fails();
  assert.equal(p.tries(), 2); assert.ok(p.f.calls[1].includes("/p:kept-in-memory")); assert.equal(p.bar(), false, "the bar is gone while it connects");
  await p.fails(); assert.equal(p.tries(), 2); assert.equal(p.said(), NOTHING); assert.equal(p.button(), true);
}));
test("a gateway that isn't there: today's words as soon as the second try has failed too, Reconnect stays a click", () => page("prompt", async (p) => {
  p.status.state = "granted"; await p.fails(); await p.fails(); assert.equal(p.said(), NOTHING);
  p.f.elements.get("endReconnect").onclick(); await settle(); assert.equal(p.tries(), 3); await p.fails(); assert.equal(p.tries(), 3); assert.equal(p.said(), NOTHING);
}));
test("Block, or the question still open or closed with its X: no try by itself", async () => {
  await page("prompt", async (p) => { p.status.state = "denied"; await p.fails(); assert.equal(p.tries(), 1); assert.match(p.said(), /blocks this page from reaching apps on this device/); });
  await page("prompt", async (p) => { await p.fails(); assert.equal(p.tries(), 1); assert.equal(p.said(), NOTHING + ASKS); });
});
test("no question was open when the page connected: no try by itself", () => page("granted", async (p) => {
  await p.fails(); assert.equal(p.tries(), 1); assert.equal(p.said(), NOTHING);
}));
test("a line that had stood is not this case, and never one more login", () => page("prompt", async (p) => {
  p.status.state = "granted"; await p.fails(true); assert.equal(p.tries(), 1); assert.doesNotMatch(p.said(), /Nothing answers/);
}));
test("Disconnect, or no password kept: no try by itself", async () => {
  await page("prompt", async (p) => { p.status.state = "granted"; vm.runInContext("crash.userEnded = true", p.f.context); await p.fails(); assert.equal(p.tries(), 1); });
  await page("prompt", async (p) => { p.status.state = "granted"; p.f.kept = false; await p.fails(); assert.equal(p.tries(), 1); assert.equal(p.said(), NOTHING); });
});
test("another host chosen in the moment between: its password goes nowhere", () => page("prompt", async (p) => {
  p.status.state = "granted"; vm.runInContext("conn.noAnswer = true; conn.opened = false; crash.running = false;", p.f.context); p.f.context.sessionEnded(true);
  p.f.kept = false; await settle(); assert.equal(p.tries(), 1); assert.equal(p.said(), NOTHING);
}));
test("the browser asks again at the second try: still exactly one by itself; a new Connect has its own", () => page("prompt", async (p) => {
  p.status.state = "granted"; const first = p.fails(); p.status.state = "prompt"; await first; assert.equal(p.tries(), 2, "one by itself, and the question is open again");
  p.status.state = "granted"; await p.fails(); assert.equal(p.tries(), 2, "not a second one"); assert.equal(p.said(), NOTHING);
  p.status.state = "prompt"; p.f.elements.get("endReconnect").onclick(); await settle(); assert.equal(p.tries(), 3, "the click");
  p.status.state = "granted"; await p.fails(); assert.equal(p.tries(), 4, "and its own one");
}));
