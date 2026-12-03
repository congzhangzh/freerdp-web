// W3, a saved host's memory of its server, the page side, without a client or a server:
// web/ answered by the test at http://localhost:1 (as test-usb.mjs), headless Chrome, the hosts
// seeded in localStorage as a session would have left them.
//
//   node test-memory.mjs [out dir]
//
// Checks, after a reload: Automatic's note with a short mark per codec (x4 languages); the marks beside Video's rows (could, had it off, couldn't; none for
// RemoteFX), the note with the host's name and the date, every row still choosable; Server screens
// with a tick per screen of the last list and the saved pick ticked; a tick kept with the host and
// there after a reload; no password in storage; the marks in Chinese, Japanese and French; a picked
// screen the server no longer had, said so; a host whose address changed shows none. CHROME=<binary>
// picks another Chrome.
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, rmSync, mkdirSync, mkdtempSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, extname, normalize } from "node:path";

const out = process.argv[2] || "out";
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const webRoot = new URL("web/", import.meta.url).pathname;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
// Chrome's requests answered by the test itself (DevTools Fetch), as test-server.mjs does: a real
// local server is not reachable from Chrome everywhere these tests run. localhost is a secure
// context; the isolation headers spare coi-serviceworker its reload.
const origin = "http://localhost:1/";
function serve(m) {
  const path = decodeURIComponent(new URL(m.params.request.url).pathname).replace(/\/$/, "/index.html");
  const file = join(webRoot, normalize(path));
  if (process.env.DEBUG) console.log("GET", path);
  if (path.includes("..") || !file.startsWith(webRoot) || !existsSync(file) || statSync(file).isDirectory())
    return send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 404, body: "" });
  send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, body: readFileSync(file).toString("base64"),
    responseHeaders: [{ name: "Content-Type", value: TYPES[extname(file)] || "application/octet-stream" },
      { name: "Cross-Origin-Opener-Policy", value: "same-origin" }, { name: "Cross-Origin-Embedder-Policy", value: "require-corp" }] });
}

const base = new URL(".chrome/", import.meta.url).pathname;
mkdirSync(base, { recursive: true });
const profile = mkdtempSync(join(base, "memory-"));
// a port of its own (0: Chrome picks one and writes it to DevToolsActivePort), and Chrome always
// stopped with the test: a Chrome left on a fixed port answered the next run and hung it
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "--no-first-run", "--window-size=1280,1000", "about:blank"],
  { stdio: "ignore", env: { ...process.env, TMPDIR: base } });
chrome.on("exit", () => {
  rmSync(profile, { recursive: true, force: true });
  for (const n of readdirSync(base)) if (n.startsWith("com.google.Chrome.")) rmSync(join(base, n), { recursive: true, force: true });
});
process.on("exit", () => { try { chrome.kill(); } catch {} });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));
let port; for (let i = 0; i < 150 && !port; i++) { await sleep(200); try { port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch {} }
let target; for (let i = 0; i < 150 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map(); const errors = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (process.env.DEBUG) console.log("<-", e.data.slice(0, 160));
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  if (m.method === "Fetch.requestPaused") serve(m);
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
// every DevTools call gives up after 20 s, so a stuck page fails the test instead of hanging it
const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
  setTimeout(() => { if (pending.delete(i)) j(new Error(method + " got no answer in 20 s")); }, 20000); });
const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true })).result.value;
const into = (id) => ev(`document.getElementById(${JSON.stringify(id)}).scrollIntoView({ block: "center" }), true`);
const shot = async (name) => writeFileSync(join(out, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
let failed = 0;
const check = (what, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failed++; };

async function open(url, before = "") {
  if (before) await send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  await send("Page.navigate", { url });
  for (let i = 0; i < 100; i++) { await sleep(100); if (await ev("document.readyState === 'complete' && !!document.getElementById('codecList')")) break; }
  await sleep(300);
}
await send("Fetch.enable", { patterns: [{ urlPattern: origin + "*" }] });
await send("Runtime.enable"); await send("Page.enable");

// W3: a saved host remembers what its server said last time (web/server-memory.js), as RDP Kit
// Client does: marks beside Video's rows, a tick per screen under Server screens, the date; a hint,
// never a block. The kit's shadow server's own lists (20261203.2), HEVC turned off there
const CAN = "AV2 4:2:0 8-bit: libavm (software); AV2 4:4:4 8-bit: libavm (software); AV1 4:2:0 8-bit: libaom (software); " +
  "AV1 4:4:4 8-bit: libaom (software); HEVC 4:2:0 8-bit: Kvazaar (software, off); HEVC 4:4:4 10-bit: Kvazaar (software, off)";
const SCREENS = "1: 1280x800 at 0,0 (primary, shared); 2: 1024x768 at 0,0";
const DAY = Date.UTC(2026, 11, 3, 12);
const memory = { server: "127.0.0.1:3390", abilities: CAN, abilitiesAt: DAY, screens: SCREENS, screensAt: DAY };
const hosts = (selected) => JSON.stringify({ version: 2, selected, hosts: [
  { id: "lab", name: "Lab", host: "127.0.0.1:3390", user: "", session: {}, extra: "", memory, serverScreens: [2] },
  // the same memory under another address: of another server, so none shown
  { id: "moved", name: "Moved", host: "192.0.2.10:3390", user: "", session: {}, extra: "", memory }] });
const seed = async (selected) => { await ev(`localStorage.setItem("freerdp-web-hosts", ${JSON.stringify(hosts(selected))}), true`); };
const marks = () => ev(`JSON.stringify(Object.fromEntries([...document.querySelectorAll("#codecList li[data-id]")]
  .map((li) => [li.dataset.id, li.querySelector("small.memory")?.textContent ?? ""])))`);
const ticks = () => ev(`JSON.stringify([...document.querySelectorAll("#serverScreensTicks label")].map((l) => [l.textContent.trim(), l.querySelector("input").checked]))`);
const reopen = async () => { await open(origin + "index.html"); await ev("document.getElementById('sessionPanel').open = true, true"); await sleep(200); };

await open(origin + "index.html");
await seed("lab");
await reopen();
// Automatic (the default) has no rows: each codec's mark in the note
const auto = await ev("document.getElementById('codecMemory').hidden ? '(hidden)' : document.getElementById('codecMemory').textContent");
check("Automatic: the note gives each codec's mark, with the host and the date",
  /^Last time \(.*2026.*\), Lab said for each codec: AV2: could; AV1: could; HEVC: off; H\.264: couldn't\.$/.test(auto), auto);
for (const [lang, want] of [["zh", "AV2：可以；AV1：可以；HEVC：关掉了；H.264：不行。"], ["ja", "AV2：対応、AV1：対応、HEVC：オフ、H.264：非対応。"],
  ["fr", "AV2\u00a0: savait\u00a0; AV1\u00a0: savait\u00a0; HEVC\u00a0: désactivé\u00a0; H.264\u00a0: ne savait pas."]]) {
  await ev(`FreeRDPi18n.set(${JSON.stringify(lang)}), true`); await sleep(150);
  const got = await ev("document.getElementById('codecMemory').textContent");
  check(`${lang}: Automatic's note, the short marks`, got.endsWith(want), got);
  await into("codecMemory"); await shot(`memory-auto-${lang}.png`);
}
await ev("FreeRDPi18n.set('en'), true"); await sleep(150);
await into("codecMemory"); await shot("memory-auto.png");
// a choice with rows (Least data): the marks beside them
await ev(`(() => { const r = document.querySelector('input[name=codec][value=bandwidth]'); r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
await sleep(200);
const m = JSON.parse(await marks());
check("after a reload, the marks beside Video's rows: HEVC had it off, AV1 and AV2 could, H.264 couldn't, RemoteFX none",
  m.hevc === "this server had it off, last time" && m.av1 === "this server could, last time" && m.av2 === "this server could, last time" &&
  m.h264 === "this server couldn't, last time" && m.rfx === "" && m.progressive === "", JSON.stringify(m));
const note = await ev("document.getElementById('codecMemory').hidden ? '(hidden)' : document.getElementById('codecMemory').textContent");
check("the note under Video's list names the host and the date", /^Beside each codec: what Lab said it can encode, last time \(.*2026.*\)\. A hint: /.test(note), note);
check("every row stays choosable (a hint, never a block)", await ev(`[...document.querySelectorAll('#codecList li[data-id] input[data-act=on]')].every((b) => !b.disabled || b.closest('li').dataset.id === 'hevc')`));
check("Server screens is shown, with its note", await ev("!document.getElementById('serverScreensSet').hidden") &&
  /^What Lab said last time \(.*2026.*\)\. None ticked: all of them\./.test(await ev("document.getElementById('serverScreensNote').textContent")));
let tk = await ticks();
check("a tick per screen of the last list, the saved pick ticked", tk === JSON.stringify([["1: 1280 × 800 · primary", false], ["2: 1024 × 768", true]]), tk);
await into("codecList"); await shot("memory-video.png");
await into("serverScreensSet"); await shot("memory-screens.png");

// a tick is kept with the host, and is there after a reload
await ev(`(() => { const b = document.querySelector('#serverScreensTicks input[data-n="1"]'); b.checked = true; b.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
const stored = await ev(`JSON.stringify(JSON.parse(localStorage.getItem("freerdp-web-hosts")).hosts.find((h) => h.id === "lab").serverScreens)`);
check("ticking screen 1 keeps the pick with the host", stored === "[1,2]", stored);
await reopen();
tk = await ticks();
check("after a reload, both ticked", tk === JSON.stringify([["1: 1280 × 800 · primary", true], ["2: 1024 × 768", true]]), tk);
check("after a reload, the memory is still there", JSON.parse(await marks()).av1 === "this server could, last time");
check("nothing of a password in storage", !(await ev("localStorage.getItem('freerdp-web-hosts')")).includes("password"));

// the words follow the page's language (RDP Kit Client's own)
for (const [lang, hevc] of [["zh", "上次这台服务器关掉了它"], ["ja", "前回このサーバーではオフ"], ["fr", "ce serveur l’avait désactivé, la dernière fois"]]) {
  await ev(`FreeRDPi18n.set(${JSON.stringify(lang)}), true`); await sleep(150);
  const ml = JSON.parse(await marks());
  check(`${lang}: the HEVC mark in ${lang}`, ml.hevc === hevc, ml.hevc);
  await into("codecList"); await shot(`memory-${lang}.png`);
}
await ev("FreeRDPi18n.set('en'), true"); await sleep(150);

// a pick of a screen the server no longer had: kept, said so, never a block
await ev(`(() => { const s = JSON.parse(localStorage.getItem("freerdp-web-hosts")); s.hosts[0].serverScreens = [2, 3]; localStorage.setItem("freerdp-web-hosts", JSON.stringify(s)); return true; })()`);
await reopen();
tk = await ticks();
check("a picked screen not in the last list: its own tick, said so", tk === JSON.stringify([["1: 1280 × 800 · primary", false], ["2: 1024 × 768", true], ["3: not in its list last time", true]]), tk);

// the host's address changed: the memory was of another server, so none shown
await seed("moved");
await reopen();
check("another address: no marks, no Server screens", Object.values(JSON.parse(await marks())).every((v) => v === "") &&
  await ev("document.getElementById('codecMemory').hidden && document.getElementById('serverScreensSet').hidden"));

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
ws.close(); chrome.kill();
console.log(failed ? `FAILED: ${failed} check(s); screenshots in ${out}` : `PASSED: screenshots in ${out}`);
process.exit(failed ? 1 : 0);
