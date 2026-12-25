// A file of the page that does not arrive (load-watch.js), in headless Chrome, every request answered here:
//   node test-missing.mjs <site dir with the client> [out dir]
// Each of some scripts refused in turn: within 10 s the page says that a part is missing, Connect no longer says
// Loading…, and its button, the file there again, brings a ready page. With all files, and without the JSPI
// build (the loader takes the other one), it says nothing. The same from a server's ready link: the form and the
// warning are there again. A file that hangs: "Still loading" after 30 s, gone once the page is ready. Both lines
// are in the visitor's language and change with it, the second one while the page still loads.
//   PART=2/3 node test-missing.mjs …: only the second third of the cases, so that three can run side by side
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const site = process.argv[2] && resolve(process.argv[2]), out = resolve(process.argv[3] || new URL("out/", import.meta.url).pathname);
if (!site || !existsSync(join(site, "sdl-freerdp.wasm"))) { console.error("usage: node test-missing.mjs <site dir with the client> [out dir]"); process.exit(2); }
mkdirSync(out, { recursive: true });
const base = new URL(".chrome/", import.meta.url).pathname; mkdirSync(base, { recursive: true });   // short path: Chrome's socket must fit 107 characters
const profile = mkdtempSync(join(base, "miss-")), port = 9400 + Math.floor(Math.random() * 500);
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--window-size=1280,900", "about:blank"], { stdio: "ignore", env: { ...process.env, TMPDIR: base } });
const gone = new Promise((r) => chrome.once("exit", r)), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 150 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {} }
if (!target) { console.error("Chrome did not start"); chrome.kill(); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0, refused = null, held = null, let_go = null, fails = 0; const pending = new Map(), ORIGIN = "http://localhost:1";
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4" };
const HEAD = (file) => [{ name: "Content-Type", value: TYPES[extname(file)] || "application/octet-stream" },
  { name: "Cross-Origin-Opener-Policy", value: "same-origin" }, { name: "Cross-Origin-Embedder-Policy", value: "require-corp" }];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) { pending.get(m.id)?.(m.result ?? m.error); pending.delete(m.id); return; }
  if (m.method !== "Fetch.requestPaused") return;
  const requestId = m.params.requestId, path = decodeURIComponent(new URL(m.params.request.url).pathname).replace(/\/$/, "/index.html"), file = join(site, path);
  if (path === held) { held = null; let_go = () => send("Fetch.fulfillRequest", { requestId, responseCode: 200, body: readFileSync(file).toString("base64"), responseHeaders: HEAD(file) }); return; }
  if (path === refused) return send("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" });
  if (path.includes("..") || !existsSync(file)) return send("Fetch.fulfillRequest", { requestId, responseCode: 404, body: "" });
  send("Fetch.fulfillRequest", { requestId, responseCode: 200, body: readFileSync(file).toString("base64"), responseHeaders: HEAD(file) });
});
const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.value;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) fails++; };
const look = async () => JSON.parse(await ev(`JSON.stringify((() => { const n = document.getElementById("loadNote"), b = n?.getBoundingClientRect(); return { note: !!n && !n.hidden && b.width > 0 && b.height > 0, words: n?.innerText ?? "",
  slow: (() => { const s = document.getElementById("loadSlow"); return s && !s.hidden ? s.innerText : ""; })(), host: document.getElementById("hostStatus")?.textContent ?? "", server: document.getElementById("server")?.value ?? "", user: document.getElementById("user")?.value ?? "", url: location.href,
  go: document.getElementById("go")?.textContent ?? "", status: document.getElementById("status")?.textContent ?? "", engine: window.freerdpEngine ?? "" }; })())`) || "{}");
const until = async (f, ms) => { let g = {}; for (const t = Date.now(); Date.now() - t < ms; await sleep(200)) { g = await look(); if (f(g)) return [true, g]; } return [false, g]; };
await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Fetch.enable", { patterns: [{ urlPattern: ORIGIN + "/*" }] });
// every script index.html names, but the watcher itself
const [PART, OF] = (process.env.PART || "1/1").split("/").map(Number); let nth = 0; const mine = () => nth++ % OF === PART - 1;
const SCRIPTS = [...readFileSync(join(site, "index.html"), "utf8").matchAll(/<script src="([^"?]+)/g)].map((m) => m[1]).filter((f) => f !== "load-watch.js");
const ready = (g) => g.status === "ready", open = () => send("Page.navigate", { url: `${ORIGIN}/index.html` });

await open(); let [ok, g] = await until(ready, 60000); await sleep(4000);
check("all files there: ready, and no such line", ok && !(await look()).note, JSON.stringify(g));
refused = "/jspi/sdl-freerdp.js"; await open(); [ok, g] = await until((x) => ready(x) && /Asyncify/.test(x.engine), 60000); await sleep(4000);
check("without the JSPI build: the other one, and no such line", ok && !(await look()).note, JSON.stringify(g));
for (const file of SCRIPTS) {
  if (!mine()) continue;
  if (!existsSync(join(site, file))) { check(`${file} is in the site`, false); continue; }
  refused = "/" + file; await open(); [ok, g] = await until((x) => x.note, 10000);
  if (file === "app.js") { const p = await send("Page.captureScreenshot", { format: "png" }); if (p.data) writeFileSync(join(out, "missing.png"), Buffer.from(p.data, "base64")); }
  const said = ok && /didn.t load/.test(g.words) && !/^Loading/.test(g.go);
  refused = null; await ev(`document.querySelector("#loadNote .loadAgain")?.click()`); await sleep(500); const [again, h] = await until((x) => ready(x) && !x.note, 60000);
  check(`${file} refused: the page says so; its button brings a ready page`, said && again, JSON.stringify({ said: g, again: h }));
}
// from a server's ready link: the address, the user and the warning again, whether the link was read (engine.js) or not (app.js)
const HOST = "192.0.2.20:3388", link = `${ORIGIN}/index.html#wt=${HOST}&hashes=${"3f".repeat(32)}&user=tester`, form = (g) => g.server === HOST && g.user === "tester" && /Check the address before you connect/.test(g.host);
for (const file of ["hosts.js", "app.js", "engine.js"]) {
  if (!mine()) continue;
  await ev("localStorage.clear(), sessionStorage.clear()"); await send("Page.navigate", { url: "about:blank" }); refused = "/" + file; await send("Page.navigate", { url: link }); [ok, g] = await until((x) => x.note, 10000);
  refused = null; await ev(`document.querySelector("#loadNote .loadAgain")?.click()`); await sleep(500); const [again, h] = await until((x) => ready(x) && !x.note, 60000);
  check(`from a ready link, ${file} refused: the same form and its warning after the button`, ok && again && form(h) && !/wt=/.test(h.url), JSON.stringify({ first: g, again: h }));
}
// the language, and a file that hangs
const LANGS = { zh: [/没有加载成功/, /仍在加载/, /重新加载页面/], ja: [/読み込めませんでした/, /まだ読み込み中/, /再読み込み/], fr: [/ne s.est pas chargée/, /Chargement en cours/, /Recharger la page/], en: [/didn.t load/, /Still loading/, /Reload the page/] };
const speaks = async (which, i) => { const bad = []; for (const [l, w] of Object.entries(LANGS)) { await ev(`(() => { const s = document.getElementById("lang"); s.value = "${l}"; s.dispatchEvent(new Event("change")); })()`); await sleep(200); const t = (await look())[which]; if (!w[i].test(t) || !w[2].test(t)) bad.push(l + ": " + t); } return bad; };
if (mine()) {
refused = "/engine.js"; await open(); await until((x) => x.note, 10000); let bad = await speaks("words", 0); check("the first line changes with the language", !bad.length, bad.join(" | "));
refused = null; held = "/engine.js"; await ev('localStorage.setItem("freerdp-web-lang", "zh")'); const t0 = Date.now(); await open(); [ok, g] = await until((x) => x.slow, 40000); const after = Date.now() - t0;
check("a file that hangs: Still loading after 30 s, no word of a failure", ok && !g.note && after > 29000 && /^Loading/.test(g.go), `${after} ms ${JSON.stringify(g)}`);
check("…in the visitor's own language, though the page's other words wait for the file", LANGS.zh[1].test(g.slow) && LANGS.zh[2].test(g.slow), g.slow);
{ const p = await send("Page.captureScreenshot", { format: "png" }); if (p.data) writeFileSync(join(out, "slow.png"), Buffer.from(p.data, "base64")); }
bad = await speaks("slow", 1); check("the second line changes with the language", !bad.length, bad.join(" | "));
await let_go?.(); [ok, g] = await until((x) => ready(x) && !x.slow, 60000); check("the file comes after all: ready, and the line is gone", ok && !g.note, JSON.stringify(g));
}
console.log(fails ? `FAILED: ${fails}` : "all passed"); chrome.kill(); await Promise.race([gone, sleep(4000)]); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); process.exit(fails ? 1 : 0);
