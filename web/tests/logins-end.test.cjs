// node --test web/tests/logins-end.test.cjs: a server that ends each connection right after the login is not asked for ever
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
// the page and a running session, as end-words.test.cjs makes them
const src = fs.readFileSync(path.join(__dirname, "end-words.test.cjs"), "utf-8");
const { session, exits, kept } = new Function("require", "__dirname", src.slice(0, src.indexOf('\ntest("')) + "\nreturn { session, exits, kept };")(require, __dirname);

// the client's own lines, in its order: it has written the size of the picture before it sees that the server has gone
const T = "[14:09:38:422] [108:00000071] ", SIZE = T + "[INFO][com.freerdp.gdi] - [gdi_init_ex]: Remote framebuffer format PIXEL_FORMAT_BGRA32";
const LOST = T + "[INFO][com.freerdp.client.common] - [client_auto_reconnect_allowed]: Network disconnect!", RESET = T + "[ERROR][com.freerdp.core] - [transport_read_layer]: ERRCONNECT_CONNECT_TRANSPORT_FAILED [0x0002000D]";
const enough = (n, closed) => T + `[WARN][com.freerdp.client.common] - [client_logins_another]: Not connecting again: ${n} logins in a row ended within 10 s, ${closed} of them by the server`;
const ENDED = T + "[ERROR][com.freerdp.core] - [client_logins_another]: ERRCONNECT_ENDED_BY_SERVER [0x00020022]", CLOSED = [LOST, enough(1, 1), ENDED];
const NOTHING = "The server ended the connection before showing anything. Check the user name and password, and connect again.";
const say = (f, ...lines) => { for (const l of lines) f.context.Module.print(l); }, run = (f, code) => vm.runInContext(code, f.context);
// the page's clock, moved by the test; the client's counters: what it has painted so far
const counts = (f) => { f.context.Module._freerdp_web_codec_stats = () => 1; };
const page = async () => { const f = await session(); f.ms = 0; const Real = Date; f.context.Date = class extends Real { static now() { return Real.now() + f.ms; } }; f.painted = 0; counts(f); f.context.window.freerdpCodecStats = { read: () => [0], paintedNothing: () => f.painted === 0 }; return f; };
const runs = async (f) => { for (let i = 0; i < 400 && !(run(f, "crash.running") && kept(f)); i++) await new Promise((r) => setTimeout(r, 5)); };   // it decrypts the password first, and keeps it again
const next = async (f) => { await f.later(); f.context.Module.onRuntimeInitialized?.(); await runs(f); counts(f); assert.equal(run(f, "crash.running"), true, "the page connects again"); };
const tries = (f) => /Reconnecting in \d+ s \(try (\d) of 8\)/.exec(f.bar())?.[1];
const lives = (f) => { say(f, SIZE); f.painted = 1; f.ms += 11000; };

test("a first connection that the server closes right after the login: one login, and what to check", async () => {
  const f = await page(); say(f, SIZE); await exits(f, 164, ...CLOSED); assert.equal(f.bar(), NOTHING); assert.equal(f.button(), ""); assert.equal(run(f, "retry.count"), 0); assert.equal(kept(f), false);
  await f.later(); assert.equal(run(f, "crash.running"), false, "nothing by itself");
});
test("the same with FreeRDP's log turned down: the exit code says it", async () => { const f = await page(); await exits(f, 164); assert.equal(f.bar(), NOTHING); });
test("a desktop that was there: the client's own logins, none by the page, then Reconnect: one login for each click", async () => {
  const f = await page(); lives(f); say(f, LOST); await exits(f, 164, enough(3, 3), ENDED); assert.equal(f.bar(), "Connection lost."); assert.equal(f.button(), "Reconnect"); await f.later(); assert.equal(run(f, "crash.running"), false, "nothing by itself");
  for (let click = 0; click < 2; click++) { f.painted = 0; f.elements.get("endReconnect").onclick(); await runs(f); counts(f); say(f, SIZE); await exits(f, 164, ...CLOSED); assert.equal(f.bar(), "Connection lost."); assert.equal(f.button(), "Reconnect"); await f.later(); assert.equal(run(f, "crash.running"), false); }
});
test("a desktop that was there, and the page's own try meets such a server: the end, with Reconnect", async () => {
  const f = await page(); lives(f); say(f, LOST); await exits(f, 141, RESET); assert.equal(tries(f), "1"); f.painted = 0; await next(f); say(f, SIZE); await exits(f, 164, ...CLOSED); assert.equal(f.bar(), "Connection lost."); assert.equal(f.button(), "Reconnect");
});
test("a picture that was there for a moment only: no tries by the page, and no words about nothing shown", async () => {
  const f = await page(); say(f, SIZE); f.painted = 1; f.ms += 3000; await exits(f, 164, ...CLOSED); assert.equal(f.bar(), "Connection lost."); assert.equal(f.button(), "Reconnect"); await f.later(); assert.equal(run(f, "crash.running"), false);
});
test("a client that doesn't count: the size of a picture starts nothing over, the page's tries have an end", async () => {
  const f = await page(); let n = 0; for (; n < 30; n++) { say(f, SIZE); await exits(f, 141, LOST, RESET); if (!tries(f)) break; assert.equal(tries(f), String(n + 1)); await next(f); }
  assert.equal(n, 8); assert.equal(f.bar(), "Connection lost."); assert.equal(f.button(), "Reconnect");
});
test("a session that lived starts the count over: by its own client's line, and after FreeRDP's own reconnect", async () => {
  const f = await page(); say(f, SIZE); await exits(f, 141, LOST, RESET); assert.equal(tries(f), "1"); await next(f); say(f, SIZE); await exits(f, 141, LOST, RESET); assert.equal(tries(f), "2", "it didn't live"); await next(f); lives(f); await exits(f, 141, LOST, RESET); assert.equal(tries(f), "1", "it lived");
  await next(f); say(f, SIZE, LOST); f.ms += 300000; await exits(f, 141, RESET); assert.equal(tries(f), "2", "five minutes without a picture are no life"); await next(f); say(f, SIZE, LOST); run(f, "reconnected()"); f.ms += 11000; await exits(f, 134); assert.equal(tries(f), "1", "back by FreeRDP itself, then it lived");
});
