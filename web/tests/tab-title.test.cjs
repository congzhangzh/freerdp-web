// node --test web/tests/tab-title.test.cjs: the tab names the server while the session lives, and FreeRDP Web once it is over
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const OWN = "FreeRDP Web", NAMED = "FreeRDP: 192.0.2.10:3388";

// the page's app.js in the small browser that bridge.test.cjs makes, here with a title
function page() {
  const src = fs.readFileSync(path.join(__dirname, "bridge.test.cjs"), "utf-8"), fixture = src.slice(0, src.indexOf('\ntest("')), seen = "document:{getElementById:";
  assert.ok(fixture.includes(seen), "bridge.test.cjs makes the document here");
  return new Function("require", "__dirname", fixture.replace(seen, `document:{title:${JSON.stringify(OWN)},getElementById:`) + "\nreturn fixture();")(require, __dirname);
}
// a session that ran, its server's name on the tab as the client puts it there; then its end
async function ended({ line, unexpected = true, tries = 0, user = false }) {
  const f = page(), pending = f.context.connect(); f.context.Module.onRuntimeInitialized(); await pending;
  assert.equal(f.context.document.title, OWN, "the page itself leaves the title alone while it connects");
  f.context.createFreeRDP = () => {};
  vm.runInContext(`again.has = () => true; newClient = () => {}; retry.count = ${tries}; crash.userEnded = ${user};`, f.context);
  f.context.document.title = NAMED;
  if (line) f.context.Module.print(line);
  f.context.sessionEnded(unexpected);
  return { title: f.context.document.title, says: f.elements.get("endText")?.textContent || "" };
}
test("the session is over: FreeRDP Web again, whoever ended it", async () => {
  let r = await ended({ unexpected: false });
  assert.match(r.says, /^The session ended/); assert.equal(r.title, OWN);
  r = await ended({ unexpected: false, user: true });
  assert.equal(r.title, OWN);
});
test("a refused login: FreeRDP Web again", async () => {
  const r = await ended({ line: "[ERROR][com.freerdp.core] - [x]: ERRCONNECT_LOGON_FAILURE [0x00020014]" });
  assert.match(r.says, /refused the password/); assert.equal(r.title, OWN);
});
test("the page reconnects by itself: the server's name stays, until it gives up", async () => {
  for (const tries of [0, 7]) {
    const r = await ended({ tries });
    assert.match(r.says, /^Connection lost\. Reconnecting in /); assert.equal(r.title, NAMED);
  }
  const r = await ended({ tries: 8 });
  assert.equal(r.says, "Connection lost."); assert.equal(r.title, OWN);
});
test("a reconnection that cannot start is an end too", async () => {
  const f = page(); f.context.Module.onRuntimeInitialized();
  f.context.document.title = NAMED; f.context.FreeRDPHostsUI.use = () => { throw new Error("no such host"); };
  await f.context.connect("bridge-secret", true);
  assert.match(f.elements.get("endText").textContent, /^Not reconnected: /); assert.equal(f.context.document.title, OWN);
});
// "Connection lost. Reconnecting in 2 s" stands; Close and Disconnect load the page again, so its own title comes with it
async function waiting() {
  const f = page(), pending = f.context.connect(); f.context.Module.onRuntimeInitialized(); await pending;
  f.context.createFreeRDP = () => new Promise(() => {}); f.context.location.reload = () => { f.reloaded = true; };
  vm.runInContext("again.has = () => true; again.take = async () => 'bridge-secret';", f.context);
  f.context.document.title = NAMED; f.context.crashEnd(true, "connection lost"); f.context.sessionEnded(true);   // as onExit does
  assert.equal(f.context.document.title, NAMED); return f;
}
test("the person stops the retries: the page is loaded again", async () => {
  for (const way of ["endClose", "tbQuit"]) { const f = await waiting(); f.elements.get(way).onclick(); assert.ok(f.reloaded, way); }
});
test("another host is chosen while the page waits: the page is loaded again", async () => {
  const f = await waiting(); vm.runInContext("again.has = () => false", f.context);
  await f.context.reconnect(true); assert.ok(f.reloaded);
});
