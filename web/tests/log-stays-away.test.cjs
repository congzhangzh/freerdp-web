// node --test web/tests/log-stays-away.test.cjs: the Log doesn't open by itself over a desktop that is coming back
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
// the page and a running session, as end-words.test.cjs makes them
const src = fs.readFileSync(path.join(__dirname, "end-words.test.cjs"), "utf-8");
const { session, exits, OFF } = new Function("require", "__dirname", src.slice(0, src.indexOf('\ntest("')) + "\nreturn { session, exits, OFF };")(require, __dirname);

// FreeRDP's lines, from the client's own log: a line that breaks, a try that fails, the desktop again
const T = "[19:15:19:865] [42:01db8240] ", LOST = [T + "[ERROR][com.freerdp.core] - [transport_read_layer]: ERRCONNECT_CONNECT_TRANSPORT_FAILED [0x0002000D]", T + "[INFO][com.freerdp.client.common] - [client_auto_reconnect_allowed]: Network disconnect!"];
const FAILED = T + "[ERROR][com.freerdp.core] - [get_next_addrinfo]: ERRCONNECT_CONNECT_FAILED [0x00020006]", SHOWN = T + "[INFO][com.freerdp.gdi] - [gdi_init_ex]: Remote framebuffer format PIXEL_FORMAT_BGRA32";
const say = (f, ...lines) => { for (const l of lines) f.context.Module.print(l); }, panel = (f) => f.context.document.getElementById("logPanel"), run = (f, code) => vm.runInContext(code, f.context);
const desktop = async () => { const f = await session(); say(f, SHOWN); assert.ok(!panel(f).open); return f; };
// what the browser tells the page when the panel opens or closes, by whomever
const toggled = (f) => run(f, "logToggled()"), byHand = (f, open) => { panel(f).open = open; toggled(f); };

test("a short break: the Log stays closed, before and after the desktop is back", async () => {
  const f = await desktop(); say(f, ...LOST); assert.ok(!panel(f).open); say(f, SHOWN); assert.ok(!panel(f).open); assert.equal(f.bar(), "");
});
test("a long break: closed through FreeRDP's own tries and the page's; open when the page gives up", async () => {
  const f = await desktop(); say(f, ...LOST); for (let i = 0; i < 24; i++) say(f, FAILED); assert.ok(!panel(f).open, "FreeRDP's own tries"); assert.equal(f.bar(), "Reconnecting…");
  await exits(f, 141); for (let n = 1; n <= 8; n++) { assert.match(f.bar(), new RegExp(`try ${n} of 8`)); assert.ok(!panel(f).open, "try " + n); await f.later(); f.context.Module.onRuntimeInitialized?.(); await new Promise((r) => setTimeout(r, 5)); say(f, FAILED); assert.ok(!panel(f).open, "the page's own try " + n); await exits(f, 141); }
  assert.equal(f.bar(), "Connection lost."); assert.equal(panel(f).open, true, "as before");
});
test("a Log that the person opened stays open through the break and after it", async () => {
  const f = await desktop(); byHand(f, true); say(f, ...LOST, FAILED); assert.equal(panel(f).open, true); say(f, SHOWN); assert.equal(panel(f).open, true);
  say(f, ...LOST); await exits(f, 141); assert.equal(panel(f).open, true, "the page's own try"); await f.later(); assert.equal(run(f, "crash.running"), true); assert.equal(panel(f).open, true, "also while the page connects again");
});
test("a Log that the person closed is not opened again by the same break", async () => {
  const f = await desktop(); byHand(f, true); say(f, ...LOST); byHand(f, false); say(f, FAILED); assert.ok(!panel(f).open); say(f, SHOWN); assert.ok(!panel(f).open);
});
test("a first connection that fails opens it at once; if the page then tries again, it closes what it opened", async () => {
  const f = await session(); say(f, FAILED); toggled(f); assert.equal(panel(f).open, true); await exits(f, 141); assert.match(f.bar(), /try 1 of 8/); assert.ok(!panel(f).open);
});
test("an old break is forgotten: a logout long after it doesn't open the Log", async () => {
  const f = await desktop(); say(f, ...LOST, SHOWN); await exits(f, 11, OFF); assert.equal(f.bar(), "The session ended: logged off."); assert.ok(!panel(f).open);
});
test("a client that crashed: closed while the page comes back", async () => { const f = await desktop(); await exits(f, 134); assert.match(f.bar(), /try 1 of 8/); assert.ok(!panel(f).open); });
// after its own reconnect FreeRDP doesn't print SHOWN again: the page sees by the client's counters that the picture moves (droppedNow)
test("the desktop is back by FreeRDP's own reconnect, seen by the picture alone: a logout or another end after it doesn't open the Log", async () => {
  for (const [code, words, ...lines] of [[11, "The session ended: logged off.", OFF], [5, "The session ended: another connection took it over."]]) {
    const f = await desktop(); say(f, ...LOST); assert.equal(f.bar(), "Reconnecting…"); run(f, "reconnected()"); assert.equal(f.bar(), "");
    await exits(f, code, ...lines); assert.equal(f.bar(), words); assert.ok(!panel(f).open, words);
  }
});
