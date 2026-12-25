// node --test web/tests/reconnecting-bar.test.cjs: the bar says "Reconnecting…" while FreeRDP itself connects again
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
// the page and a running session, as end-words.test.cjs makes them
const src = fs.readFileSync(path.join(__dirname, "end-words.test.cjs"), "utf-8");
const { session } = new Function("require", "__dirname", src.slice(0, src.indexOf('\ntest("')) + "\nreturn { session };")(require, __dirname);

// FreeRDP's line, word for word from the client's own log (client/common/client.c). The function's name in it has changed
// once, from client_auto_reconnect_ex to client_auto_reconnect_allowed, and the bar stayed away: the page goes by the words
const line = (name) => `[19:15:19:865] [42:01db8240] [INFO][com.freerdp.client.common] - [${name}]: Network disconnect!`;
for (const name of ["client_auto_reconnect_allowed", "client_auto_reconnect_ex", "another_name_one_day"]) {
  test(`the line is lost, said by ${name}: Reconnecting…, until the desktop is back`, async () => {
    const f = await session(); assert.equal(f.bar(), "");
    f.context.Module.print(line(name)); assert.equal(f.bar(), "Reconnecting…"); assert.equal(f.button(), "", "nothing to click: it runs by itself");
    f.context.Module.print("[19:15:20:100] [42:01db8240] [INFO][com.freerdp.gdi] - [gdi_init_ex]: Remote framebuffer format PIXEL_FORMAT_BGRA32"); assert.equal(f.bar(), "");
  });
}
test("the same words from elsewhere, or another end, are no lost line", async () => {
  const f = await session();
  for (const l of ["[INFO][com.freerdp.channels.cliprdr.client] - [cliprdr_x]: Network disconnect!", "Network disconnect!", "[DEBUG][com.freerdp.client.common] - [client_auto_reconnect_allowed]: Other error: ERRINFO_LOGOFF_BY_USER"]) { f.context.Module.print(l); assert.equal(f.bar(), "", l); }
});
