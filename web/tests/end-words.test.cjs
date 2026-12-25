// node --test web/tests/end-words.test.cjs: how a session's end is named, and what stays in the page after it
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

// the page's app.js in the small browser that bridge.test.cjs makes, with storage, a client whose memory holds what a real
// one's does, and the page's own store for Reconnect (again)
const SECRET = "bridge-secret";
function page({ stored = {}, search = "" } = {}) {
  const src = fs.readFileSync(path.join(__dirname, "bridge.test.cjs"), "utf-8"), fixture = src.slice(0, src.indexOf('\ntest("'));
  const map = new Map(Object.entries(stored)), sessionStorage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
  const at = "directSocketsAvailable:direct,", stub = "setTimeout:()=>1,clearTimeout(){},"; assert.ok(fixture.includes(at) && fixture.includes(stub), "bridge.test.cjs makes the browser here");
  // a timer of 0 ms runs at once, the others when the test says so (f.later)
  const waiting = new Map(); let id = 0; const timers = { setTimeout: (fn, ms) => { waiting.set(++id, fn); const n = id; if (!ms) setImmediate(() => { if (waiting.delete(n)) fn(); }); return n; }, clearTimeout: (n) => { waiting.delete(n); } };
  const f = new Function("require", "__dirname", "sessionStorage", "timers", fixture.replace(at, at + "sessionStorage,").replace(stub, "...timers,") + `\nreturn fixture({ search: ${JSON.stringify(search)} });`)(require, __dirname, sessionStorage, timers);
  f.later = async () => { const all = [...waiting.values()]; waiting.clear(); for (const fn of all) fn(); await new Promise((r) => setTimeout(r, 20)); await settle(); };
  f.stored = map; const el = f.context.document.getElementById;
  f.bar = () => (el("endBar").hidden ? "" : el("endText").textContent); f.button = () => (el("endReconnect").hidden ? "" : el("endReconnect").textContent);
  f.context.FreeRDPHostsUI.lock = () => {}; f.declined = 0; f.context.FreeRDPHostsUI.declineSave = () => { f.declined++; };
  f.context.crypto = globalThis.crypto; f.context.location.reload = () => { f.reloaded = true; };
  f.context.createFreeRDP = (config) => { config.callMain = () => {}; setImmediate(() => config.onRuntimeInitialized()); return Promise.resolve(config); };
  return f;
}
const run = (f, code) => vm.runInContext(code, f.context), kept = (f) => run(f, "again.has(HostsUI.selected)"), settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
const wide = (t) => Buffer.from(t, "utf16le"), holds = (m) => { const b = Buffer.from(m.HEAPU8.buffer); return [Buffer.from(SECRET), wide(SECRET)].filter((x) => b.includes(x)).length; };
async function session() {
  const f = page(), m = f.client = f.context.Module; m.callMain = () => {}; m.HEAPU8 = new Uint8Array(new SharedArrayBuffer(65536));
  Buffer.from(m.HEAPU8.buffer).fill(0x62); Buffer.from(m.HEAPU8.buffer).set(Buffer.from(SECRET), 300); Buffer.from(m.HEAPU8.buffer).set(wide(SECRET), 4001); Buffer.from(m.HEAPU8.buffer).set(Buffer.from(SECRET), 65536 - SECRET.length);
  const pending = f.context.connect(); m.onRuntimeInitialized(); await pending; assert.equal(run(f, "crash.running"), true, "a session runs"); f.context.document.getElementById("endBar").hidden = true;
  for (let i = 0; i < 200 && !kept(f); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(kept(f), true, "the page keeps what Reconnect needs"); assert.equal(await run(f, "again.take(HostsUI.selected)"), SECRET); assert.equal(holds(m), 2);
  f.context.document.getElementById("saveBar").hidden = false; f.context.document.getElementById("pass").value = SECRET; return f;   // typed again while the session ran, say
}
const said = (name, n) => `[15:50:30:379] [42:01db7670] [INFO][com.freerdp.core] - [rdp_print_errinfo]: ${name} (0x${n.toString(16).padStart(8, "0").toUpperCase()}):The disconnection was initiated by the user`;
const exits = async (f, code, ...lines) => { for (const l of lines) f.context.Module.print(l); f.context.Module.onExit(code); await new Promise((r) => setTimeout(r, 10)); await settle(); };
const OFF = said("ERRINFO_LOGOFF_BY_USER", 12), AWAY = said("ERRINFO_RPC_INITIATED_DISCONNECT_BY_USER", 11);
// every place that held it, read after the end
async function asksAgain(f, words, why) {
  await settle(); for (let i = 0; i < 200 && holds(f.client); i++) await new Promise((r) => setTimeout(r, 5));   // it is decrypted first
  assert.equal(f.bar(), words, why); assert.equal(f.button(), "Log in again", why);
  assert.equal(kept(f), false, why); assert.equal(await run(f, "again.take(HostsUI.selected)"), null, why); assert.equal(run(f, "sessionPassword"), ""); assert.equal(f.context.document.getElementById("pass").value, "", "the field");
  assert.equal(holds(f.client), 0, "the ended client's memory"); assert.equal(f.client.HEAPU8[200], 0x62, "and nothing else of it"); assert.equal(f.declined, 1, "the offer to save it"); assert.equal(f.context.document.getElementById("saveBar").hidden, true);
  assert.equal(run(f, "retry.count"), 0); assert.deepEqual([...f.stored], [["freerdp-web-ask", "1"]]); assert.ok(!JSON.stringify(run(f, "[crash.lines, connLog]")).includes(SECRET), "the log");
  await f.later(); assert.ok(!f.reloaded && !run(f, "crash.running"), "nothing by itself"); f.elements.get("endReconnect").onclick(); await settle(); assert.ok(f.reloaded, why); assert.equal(run(f, "crash.running"), false, "no session by itself");
}
const staysIn = async (f, words, button = "Reconnect") => { assert.match(f.bar(), words); assert.equal(f.button(), button); assert.equal(kept(f), true); assert.equal(await run(f, "again.take(HostsUI.selected)"), SECRET); assert.equal(f.declined, 0); assert.equal(f.stored.size, 0); };

test("the server's own reason names the end where the client's exit code fits two", async () => {
  await asksAgain(await (async () => { const f = await session(); await exits(f, 11, OFF, "[ERROR][com.freerdp.core] - [rdp_set_error_info]: ERRINFO_LOGOFF_BY_USER [0x0001000C]"); return f; })(), "The session ended: logged off.");
  const f = await session(); await exits(f, 11, AWAY); await asksAgain(f, "The session ended: disconnected.");
  const g = await session(); await exits(g, 11, AWAY, OFF); await asksAgain(g, "The session ended: logged off.", "the last reason counts");
  const h = await session(); await exits(h, 11, OFF, AWAY); await asksAgain(h, "The session ended: disconnected.", "the last reason counts");
});
test("an end for good: what Reconnect would need is gone, also when the log says nothing", async () => {
  for (const [code, words] of [[2, "logged off"], [10, "the server wants the password again"], [11, "disconnected"]]) { const f = await session(); await exits(f, code); await asksAgain(f, `The session ended: ${words}.`, "code " + code); }
});
test("the client names it and never exits: the page ends it with the same words", async () => {
  const f = await session(); f.context.Module.print(OFF); run(f, "clearTimeout(crash.endWatch); clientStuck()"); await asksAgain(f, "The session ended: logged off.");
  const g = await session(); g.context.Module.print(AWAY); run(g, "clearTimeout(crash.endWatch); clientStuck()"); await asksAgain(g, "The session ended: disconnected.");
});
test("every other end keeps Reconnect, without typing: another connection, an idle end, a lost line, a restart, a client that crashed", async () => {
  for (const [code, words] of [[1, "disconnected by the server"], [3, "idle for too long"], [4, "the logon took too long"], [5, "another connection took it over"], [6, "the server ran out of memory"], [7, "the server refused the connection"], [9, "no permission to log on"]]) {
    const f = await session(); await exits(f, code); await staysIn(f, new RegExp(`^The session ended: ${words}\\.$`)); }
  const DROP = "[INFO][com.freerdp.client.common] - [client_auto_reconnect_allowed]: Network disconnect!";
  for (const [what, code, ...lines] of [["a lost line", 0, DROP], ["a restart", 141, DROP, "[ERROR][com.freerdp.core] - [freerdp_set_last_error_ex]: ERRCONNECT_CONNECT_FAILED [0x00020006]"], ["a crash", 134]]) {
    const f = await session(); await exits(f, code, ...lines); await staysIn(f, /^Connection lost\. Reconnecting in \d+ s \(try 1 of 8\)/); await f.later(); assert.equal(run(f, "crash.running"), true, what + ": the page comes back by itself"); assert.ok(!f.reloaded, what); }
  const g = await session(); run(g, "clientStuck()"); await staysIn(g, /^The session ended\.$/);
});
test("a reason that doesn't belong to the exit code names nothing", async () => {
  const f = await session(); await exits(f, 5, OFF); await staysIn(f, /another connection took it over/);
});
test("no try by itself follows, also in the middle of coming back", async () => {
  const f = await session(); run(f, "retry.count = 3; retry.timer = setTimeout(() => reconnect(true), 30)"); await exits(f, 11, OFF); await asksAgain(f, "The session ended: logged off.");
});
test("the page after it: the cursor in the empty field once, and a link's autoconnect waits for the person", async () => {
  const focused = async (f) => { let n = 0; f.context.document.getElementById("pass").focus = () => { n++; }; await new Promise((r) => setTimeout(r, 5)); await settle(); return n; };
  const f = page({ stored: { "freerdp-web-ask": "1" }, search: "?autoconnect=1&u=somebody" }); assert.equal(await focused(f), 1); assert.equal(f.stored.size, 0); assert.equal(run(f, "autoconnect"), false);
  assert.equal(f.context.document.getElementById("user").value, "somebody"); assert.equal(f.context.document.getElementById("pass").value, "");
  const g = page({ search: "?autoconnect=1" }); assert.equal(await focused(g), 0, "not on an ordinary visit"); assert.equal(run(g, "autoconnect"), true);
});

test("the offer to save the password ends too, also while the passkey is asked for", async () => {
  const src = fs.readFileSync(path.join(__dirname, "hosts-ui-use.test.cjs"), "utf-8"), H = require("../hosts.js"), saved = []; let answer;
  class Vault { unlocked = false; async exists() { return true; } async methods() { return []; } async unlock() { await new Promise((r) => { answer = r; }); this.unlocked = true; } async save(e) { saved.push(e); } lock() { this.unlocked = false; } entries() { return []; } list() { return []; } }
  const loadPage = new Function("require", "__dirname", "Vault", src.slice(0, src.indexOf('\ntest("')).replace("isSecureContext: false,", "isSecureContext: true, PublicKeyCredential: class {}, crypto: globalThis.crypto,").replace("navigator: {}", "navigator: { credentials: {} }")
    .replace('hostname: "127.0.0.1"', 'hostname: "localhost"').replace("FreeRDPVault: {}", "FreeRDPVault: { Vault }") + "\nreturn loadPage;")(require, __dirname, Vault);
  const host = { ...H.blank("mine"), host: "127.0.0.1:3390", user: "me" }, { ui, pass } = loadPage({ selected: host.id, hosts: [host] }); await settle();
  const typed = () => { pass.value = SECRET; ui.use(null, () => {}); };
  typed(); assert.ok(ui.saveOffer(), "offered while the session runs"); ui.declineSave(false); assert.equal(ui.saveOffer(), null); await assert.rejects(ui.acceptSave(), /Nothing to save any more/);
  typed(); const saving = ui.acceptSave(); await settle(); assert.ok(answer, "the passkey is asked for"); ui.declineSave(false); answer(); await assert.rejects(saving, /Nothing to save any more/); assert.equal(saved.length, 0);
});

test("the ended client's memory: letters outside ASCII in both spellings, across the edge of two pieces, one letter; the rest stays", async () => {
  const f = page(), STEP = run(f, "WIPE_STEP"), size = STEP * 2 + 100, wipe = (m, t) => { f.context.__m = m; f.context.__t = t; return run(f, "wipe(__m, __t)"); };
  for (const text of ["pässwörd-聪-😀", "é", "\u5b57", "1", SECRET]) for (const spelled of [Buffer.from(text), wide(text)]) for (const at of [0, 77, STEP - 1, STEP * 2 - spelled.length + 1, size - spelled.length]) {
    const b = Buffer.alloc(size, 0x62), m = { HEAPU8: new Uint8Array(new SharedArrayBuffer(size)) }; spelled.copy(b, at); m.HEAPU8.set(b); await wipe(m, text);
    const now = Buffer.from(m.HEAPU8); assert.ok(now.subarray(at, at + spelled.length).every((x) => x === 0), `${text} at ${at}`); b.fill(0, at, at + spelled.length); assert.ok(now.equals(b), "nothing else"); }
  const wasmMemory = new WebAssembly.Memory({ initial: 1, maximum: 4, shared: true }), HEAPU8 = new Uint8Array(wasmMemory.buffer); wasmMemory.grow(1); assert.equal(HEAPU8.length, 65536);
  const all = () => Buffer.from(wasmMemory.buffer); all().set(Buffer.from(SECRET), 100000); await wipe({ HEAPU8, wasmMemory }, SECRET); assert.equal(all().includes(SECRET), false, "behind the end of an old view");
  await wipe({}, "x"); await wipe(undefined, "x"); await wipe({ HEAPU8: new Uint8Array(4) }, "");
});
test("long work gives the page its turns", async () => {
  const f = page(); let clock = 0, turns = 0; f.context.performance = { now: () => (clock += 5) }; const later = f.context.setTimeout; f.context.setTimeout = (fn, ms) => { turns++; return later(fn, ms); };
  f.context.__m = { HEAPU8: new Uint8Array(1 << 22) }; await run(f, "wipe(__m, 'x')"); assert.ok(turns >= 8, String(turns));
});
test("a client that the page has ended may crash afterwards: nothing of it reaches the page or its next start", async () => {
  const f = await session(), m = f.client; m.print(OFF); run(f, "clearTimeout(crash.endWatch); clientStuck()"); await settle(); const before = [...f.storage], bar = f.bar();
  assert.match(f.storage.get("freerdp-web-lastlog"), /"state":"clean"/); m.onAbort("memory access out of bounds"); m.onExit(1); m.printErr("worker sent an error! https://example.org/jspi/sdl-freerdp.js:1: Uncaught RuntimeError: unreachable"); await settle(); await f.later();
  assert.equal(f.bar(), bar); assert.equal(f.button(), "Log in again"); assert.deepEqual([...f.storage], before); assert.equal(run(f, "runtimeFailed"), false); assert.ok(!f.reloaded);
});
