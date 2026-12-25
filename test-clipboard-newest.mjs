// The newest copy wins, whichever side made it: the page never writes the session's older copy over
// one made here later, and never offers an older copy to the session. (What the page reads, and when, is
// test-clipboard.mjs's.) The browser's clipboard is played by the test, so that it can be slow, refuse a
// write or change under a read, as real ones do now and then.
//
//   node test-clipboard-newest.mjs <site dir>        e.g. dist/site (./site.sh makes one)
//
// Needs Playwright (PLAYWRIGHT=<its package dir> when it is not installed here) with its Firefox,
// and Chrome (CHROME=<binary>; else /usr/bin/google-chrome, else Playwright's own Chromium). No server:
// the page is put in its session state by hand; the client is not started.
//  - Chrome: while the browser is still writing the session's copy, the copy before it, which a read
//    still gives, is not offered (picture and text). A write the browser refused is tried again, but
//    never over something the person copied meanwhile: text and picture go to the session, files stay.
//  - Firefox: a refused write is made at the next key; not once the person was away from the page: a note says so.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const site = resolve(process.argv[2] || "dist/site");
const port = await new Promise((r) => { const f = createServer().listen(0, "127.0.0.1", () => { const p = f.address().port; f.close(() => r(p)); }); });   // a free one
const require = createRequire(import.meta.url);
const { firefox, chromium } = require(process.env.PLAYWRIGHT || "playwright");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) fails++; };

const server = spawn("python3", [new URL("serve.py", import.meta.url).pathname, String(port), site], { stdio: "ignore" });
let served = "";
for (let i = 0; i < 50 && !served; i++) { await sleep(100); try { served = await (await fetch(`http://127.0.0.1:${port}/app.js`)).text(); } catch {} }
// another server may hold the port and serve another page (2026-12-23): only the site asked for counts
if (served !== readFileSync(resolve(site, "app.js"), "utf8")) { console.log(`FAIL  port ${port} doesn't serve ${site}`); server.kill(); process.exit(1); }

// before the page's own scripts: count every clipboard read;
// stand in for the client: the clipboard offer and the keys SDL would see, in order
const init = () => {
  window.__clip = { reads: [], events: [] };
  const c = navigator.clipboard;
  for (const fn of ["read", "readText"]) if (c?.[fn]) {
    const real = c[fn].bind(c);
    c[fn] = (...a) => { window.__clip.reads.push(fn); return real(...a); };
  }
};
const fakeSession = () => {
  document.body.classList.add("session");
  window.Module ??= {};
  Module.ccall = (fn, ret, types, args) => { if (fn === "freerdp_web_clipboard_offer") window.__clip.events.push("offer:" + args[0]); return 1; };
  Module._freerdp_web_clipboard_offer = () => 1;   // the export the page checks for before it offers
  runtimeReady = true; runtimeFailed = false; crash.running = true; crash.userEnded = false;   // a session up (app.js clipSessionUp)
  for (const t of ["keydown", "keyup"]) document.getElementById("canvas").addEventListener(t, (e) => window.__clip.events.push(`${t}:${e.code}`));
  const c = document.getElementById("canvas"); c.tabIndex = 0; c.focus();
  return document.hasFocus();
};

async function run(name, browserType, opts, ctxOpts, body) {
  let browser;
  try { browser = await browserType.launch(opts); }
  catch (e) { check(`${name}: starts`, false, e.message.split("\n")[0]); return; }
  try {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    const logs = [];
    page.on("console", (m) => logs.push(m.text()));
    page.on("pageerror", (e) => logs.push("pageerror: " + e.message));
    page.logs = logs;
    await page.addInitScript(init);
    await page.goto(`http://127.0.0.1:${port}/index.html`);
    await page.waitForFunction(() => typeof window.syncClipboard === "function" || document.readyState === "complete");
    await sleep(1500);   // the page's own start (and its permission query) settles first
    const focused = await page.evaluate(fakeSession);
    if (!focused) console.log(`NOTE  ${name}: the page has no focus (headless): ${focused}`);
    await body(page);
  } finally { await browser.close(); }
}

// Firefox: the page can't look at the clipboard; a session's copy the browser refused waits for the next key
await run("Firefox, a refused write", firefox, {}, {}, async (page) => {
  const got = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)), done = []; let refuse = 0;
    navigator.clipboard.write = async ([i]) => { if (refuse) { refuse--; throw new DOMException("refused by the test", "NotAllowedError"); } done.push(await (await i.getType("text/plain")).text()); };
    const key = () => document.getElementById("canvas").dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", bubbles: true }));
    const refused = async (text) => { refuse = 1; clipboardWrite(text); while (!clip.pending) await wait(20); };
    await refused("stayed"); key(); await wait(300);
    await refused("was away"); window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); key(); await wait(300);
    const n = document.getElementById("screensToast"), note = n.hidden ? "" : n.textContent; await wait(1700); const once = !clip.pending;
    clipboardWrite("again"); const gone = n.hidden; key(); await wait(400);
    return { done: done.join(" "), once, note, gone };
  });
  check("Firefox: a refused copy of the session is written at the next key, not after the person was away", got.done === "stayed again" && got.once, JSON.stringify(got));
  check("Firefox: then a note says the copy is not here; a new copy in the session takes it away", /^Your last copy in the session isn't on this computer\./.test(got.note) && got.gone, JSON.stringify(got));
});

await run("Chrome", chromium, { executablePath: process.env.CHROME || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined) }, { permissions: ["clipboard-read", "clipboard-write"] }, async (page) => {
  // the browser's clipboard played by the test: what the page writes comes back as another PNG file (a tEXt
  // chunk more), as Chrome does with an opaque picture; headless Chrome may give the same file back
  const echo = await page.evaluate(async () => {
    const out = {}, offers = [], c = navigator.clipboard, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const crc = (b) => { let x = ~0; for (const v of b) { x ^= v; for (let k = 0; k < 8; k++) x = x & 1 ? (x >>> 1) ^ 0xedb88320 : x >>> 1; } return ~x >>> 0; };
    const otherFile = async (png, note) => { const b = new Uint8Array(await png.arrayBuffer()), t = new TextEncoder().encode("tEXtNote\0" + note), k = new Uint8Array(t.length + 8), v = new DataView(k.buffer);
      v.setUint32(0, t.length - 4); k.set(t, 4); v.setUint32(t.length + 4, crc(t)); return new Blob([b.slice(0, -12), k, b.slice(-12)], { type: "image/png" }); };
    const picture = (changed) => { const o = new OffscreenCanvas(64, 48), g = o.getContext("2d"), d = g.createImageData(64, 48);
      for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : (i * 31) & 255; if (changed) d.data[0] ^= 1; g.putImageData(d, 0, 0); return o.convertToBlob({ type: "image/png" }); };
    let held = { text: "", png: null }, writes = 0, slow = 0, refuse = 0, tries = 0;
    c.read = async () => [{ types: [...(held.text ? ["text/plain"] : []), ...(held.png ? ["image/png"] : [])], getType: async (t) => { if (changes) { changes--; throw new DOMException("Clipboard data has changed", "InvalidStateError"); } return t === "image/png" ? held.png : new Blob([held.text], { type: t }); } }]; c.readText = async () => held.text; let changes = 0;
    c.write = async ([item]) => { tries++; const no = refuse > 0 && refuse--; if (slow) await wait(slow); if (no) { throw new DOMException("refused by the test", "NotAllowedError"); } const has = (t) => item.types.includes(t); held = { text: has("text/plain") ? await (await item.getType("text/plain")).text() : "", png: has("image/png") ? await otherFile(await item.getType("image/png"), "1") : null }; writes++; };
    Module._malloc = () => 0; Module._free = () => {}; Module.HEAPU8 = new Uint8Array(1 << 20);
    Module.ccall = (fn, ret, types, a) => { if (fn === "freerdp_web_clipboard_offer") offers.push((a[0] ?? "") + "/" + a[2]); return 1; };
    const step = async (name, f) => { offers.length = 0; await f(); await wait(3500); out[name] = offers.join(" "); };
    const a = await picture(false), b = await picture(true), fromSession = async (text) => { const n = writes; if (text) clipboardWrite(text); clipboardWriteImage(new Uint8Array(await a.arrayBuffer()), true); while (writes === n) await wait(50); };
    await step("textOnly", () => { held = { text: "only text", png: null }; });
    // the browser takes 2 s to write: longer than the 1.5 s between two reads, so one always falls into it
    const textFromSession = async (text) => { const n = writes; clipboardWrite(text); while (writes === n) await wait(50); };
    slow = 2000;
    await step("slowText", () => textFromSession("session's text")); out.slowTextHeld = held.text;
    await step("slowPicture", () => fromSession());
    await step("slowAgain", () => textFromSession("session's next text"));
    slow = 0;
    await step("mineAfter", () => { held = { text: "mine again", png: null }; });
    const refusedText = async (text) => { clipboardWrite(text); while (!clip.pending) await wait(20); };
    tries = 0; refuse = 1; await step("refused", () => textFromSession("refused once")); out.refusedHeld = held.text; out.tries = tries;
    refuse = 1; await step("newerText", async () => { await refusedText("older"); held = { text: "newer", png: null }; }); out.newerTextHeld = held.text;
    refuse = 1; const d = await picture(false); await step("newerPicture", async () => { await refusedText("older"); held = { text: "", png: d }; }); out.newerPictureHeld = held.png === d;
    const lateFirst = async (no) => { const t = tries; slow = 2500; refuse = no; clipboardWrite("first"); while (tries === t) await wait(20); slow = 0; clipboardWrite("second"); await wait(2600); };
    await step("lateRefused", () => lateFirst(1)); out.lateRefusedHeld = held.text;
    await step("lateWritten", () => lateFirst(0)); out.lateWrittenHeld = held.text;
    refuse = 1; const files = { text: "", png: null }; await step("newerFiles", async () => { await refusedText("older"); held = files; }); out.newerFilesHeld = held === files;
    await step("twoLooks", () => { held = { text: "", png: b }; window.dispatchEvent(new Event("focus")); syncClipboard(); });   // both before the picture is converted
    // a copy made here while the browser writes the session's one (0.75 s), and gone again when that lands: seen in between
    for (const [name, at] of [["shortText", 300], ["shortText2", 50]]) await step(name, async () => { const t = tries; slow = 750; clipboardWrite("the session's " + name); while (tries === t) await wait(5); await wait(at); held = { text: "mine " + name, png: null }; await wait(900); slow = 0; });
    // the clipboard changes under the read (a clipboard manager sets the same old copy again): nothing new was copied here
    held = { text: "", png: a }; await wait(3500);
    refuse = 1; await step("changedUnder", async () => { clipboardWrite("the newest"); while (!clip.pending) await wait(20); changes = 1; }); out.changedUnderHeld = held.text;
    await step("changedNew", () => { held = { text: "", png: b }; changes = 4; });   // more often than one look tries: the next look has it
    // a picture that can't be converted: nobody waits for ever, and the next copy goes as usual
    const both = () => Promise.race([Promise.all([syncClipboard(), syncClipboard()]).then(() => "ended"), wait(3000).then(() => "still waiting")]);
    await step("broken", async () => { held = { text: "", png: new Blob(["no picture"], { type: "image/png" }) }; out.brokenLooks = await both(); }); out.brokenLeft = clip.offer === null;
    await step("afterBroken", () => { held = { text: "", png: a }; window.dispatchEvent(new Event("focus")); syncClipboard(); });
    await step("afterThat", () => { held = { text: "a text after it", png: null }; });
    return out;
  });
  const dib = 40 + 64 * 48 * 4;
  check("Chrome: while the session's text is being written, the copy before it is not offered", echo.slowText === "" && echo.slowTextHeld === "session's text", echo.slowText);
  check("Chrome: while the session's picture is being written, the copy before it is not offered", echo.slowPicture === "", echo.slowPicture);
  check("Chrome: the session's picture is not offered when its next text is being written", echo.slowAgain === "", echo.slowAgain);
  check("Chrome: a copy made here after that is offered, once", echo.mineAfter === "mine again/0", echo.mineAfter);
  check("Chrome: a refused write is tried again and not offered", echo.refused === "" && echo.refusedHeld === "refused once" && echo.tries === 2, `${echo.refused} tries ${echo.tries}`);
  check("Chrome: text copied here while the session's copy was refused goes to the session and stays here", echo.newerText === "newer/0" && echo.newerTextHeld === "newer", `${echo.newerText} here ${echo.newerTextHeld}`);
  check("Chrome: a picture copied here while the session's copy was refused goes to the session and stays here", echo.newerPicture === "/" + dib && echo.newerPictureHeld, `${echo.newerPicture} here ${echo.newerPictureHeld}`);
  check("Chrome: a copy of the session refused late is not written over the next one", echo.lateRefused === "" && echo.lateRefusedHeld === "second", `${echo.lateRefused} here ${echo.lateRefusedHeld}`);
  check("Chrome: a copy of the session written late, over the next one, gives way to it", echo.lateWritten === "" && echo.lateWrittenHeld === "second", `${echo.lateWritten} here ${echo.lateWrittenHeld}`);
  check("Chrome: files copied here while the session's copy was refused are not written over", echo.newerFiles === "" && echo.newerFilesHeld, `${echo.newerFiles} here ${echo.newerFilesHeld}`);
  check("a picture copied here goes to the session once, also when the page looks twice at the same moment", echo.twoLooks === "/12328", JSON.stringify(echo.twoLooks));
  check("Chrome: a copy made here while the session's is being written goes to the session, once", echo.shortText === "mine shortText/0" && echo.shortText2 === "mine shortText2/0", JSON.stringify([echo.shortText, echo.shortText2]));
  check("Chrome: the clipboard changed while it was read, with the older copy on it: the session's refused copy is still written, nothing is offered", echo.changedUnder === "" && echo.changedUnderHeld === "the newest", JSON.stringify([echo.changedUnder, echo.changedUnderHeld]));
  check("Chrome: a picture copied here that changed under the read is offered, once", echo.changedNew === "/" + dib, echo.changedNew);
  check("a picture that can't be converted holds nothing up: both looks end, the next picture and text go once each",
    echo.brokenLooks === "ended" && echo.brokenLeft && echo.afterBroken === "/12328" && echo.afterThat === "a text after it/0", JSON.stringify([echo.brokenLooks, echo.brokenLeft, echo.broken, echo.afterBroken, echo.afterThat]));
});

server.kill();
console.log(fails ? "FAILED" : "PASSED");
process.exit(fails ? 1 : 0);
