// The demo window with the kit's groups, in headless Chrome, every request answered here (the list of demos is made up
// from the kit's five groups, web/tests/fixtures/demo-groups.json, with Mac named but not recorded):
//   node test-demos.mjs [the page's folder, default web] [out dir]
// The address of a demo without a recording says so, over the list to choose from, never another demo silently; an
// address no list names opens the first; every word, Copy link too, follows the language while the window is open.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";


const web = resolve(process.argv[2] || new URL("web/", import.meta.url).pathname), out = resolve(process.argv[3] || new URL("out/", import.meta.url).pathname);
mkdirSync(out, { recursive: true });
const base = new URL(".chrome/", import.meta.url).pathname; mkdirSync(base, { recursive: true });   // short path: Chrome's socket must fit 107 characters
const profile = mkdtempSync(join(base, "demo-")), port = 9400 + Math.floor(Math.random() * 500);
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--window-size=1280,900", "about:blank"], { stdio: "ignore", env: { ...process.env, TMPDIR: base } });
const gone = new Promise((r) => chrome.once("exit", r)), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 150 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {} }
if (!target) { console.error("Chrome did not start"); chrome.kill(); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0, demo = null, fails = 0; const pending = new Map(), ORIGIN = "http://localhost:1";
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4" };
const HEAD = (file) => [{ name: "Content-Type", value: TYPES[extname(file)] || "application/octet-stream" },
  { name: "Cross-Origin-Opener-Policy", value: "same-origin" }, { name: "Cross-Origin-Embedder-Policy", value: "require-corp" }];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) { pending.get(m.id)?.(m.result ?? m.error); pending.delete(m.id); return; }
  if (m.method !== "Fetch.requestPaused") return;
  const requestId = m.params.requestId, path = decodeURIComponent(new URL(m.params.request.url).pathname).replace(/\/$/, "/index.html"), file = join(web, path);
  const body = path === "/demo/demo.json" ? Buffer.from(JSON.stringify(demo)) : !path.includes("..") && existsSync(file) ? readFileSync(file) : null;
  send("Fetch.fulfillRequest", { requestId, responseCode: body ? 200 : 404, body: (body || Buffer.alloc(0)).toString("base64"), responseHeaders: HEAD(path) });
});
const ev = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true }); if (r.exceptionDetails) console.log("page: " + r.exceptionDetails.text); return r.result?.value; };
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) fails++; };
const seen = async () => JSON.parse(await ev(`JSON.stringify((() => { const $ = (i) => document.getElementById(i), on = (e) => !!e && e.getBoundingClientRect().height > 0;
  const tabs = (i) => on($(i)) ? [...$(i).querySelectorAll("[role=tab]")].map((a) => a.textContent + (a.getAttribute("aria-selected") === "true" ? "*" : "") + (a.getAttribute("aria-disabled") ? "-" : "")) : [];
  return { open: on($("splash")), hash: location.hash, groups: tabs("splashGroups"), sides: tabs("splashSides"), tabs: tabs("splashTabs"), says: $("splashCaption").textContent,
    video: on($("splashVideo")), src: $("splashVideo").getAttribute("src") || "", copy: on($("splashCopy")) ? $("splashCopy").textContent : "" }; })())`));
const until = async (f, ms = 8000) => { let g = {}; for (const t = Date.now(); Date.now() - t < ms; await sleep(100)) { try { g = await seen(); if (f(g)) break; } catch { /* the page changes */ } } return g; };
const open = async (hash) => { await send("Page.navigate", { url: "about:blank" }); await sleep(200); await send("Page.navigate", { url: `${ORIGIN}/index.html${hash}` }); return until((g) => g.open); };
const click = (sel, n = 0) => ev(`(document.querySelectorAll(${JSON.stringify(sel)})[${n}].click(), true)`);
const language = async (l) => { await ev(`(() => { const s = document.getElementById("lang"); s.value = "${l}"; s.dispatchEvent(new Event("change")); })()`); await sleep(400); return seen(); };
const shot = async (name) => writeFileSync(join(out, name), Buffer.from((await send("Page.captureScreenshot")).data, "base64"));
await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Fetch.enable", { patterns: [{ urlPattern: ORIGIN + "/*" }] });
await send("Page.addScriptToEvaluateOnNewDocument", { source: "if (location.protocol === 'http:' && !localStorage.getItem('freerdp-web-lang')) localStorage.setItem('freerdp-web-lang', 'en');" });

const { groups } = JSON.parse(readFileSync(new URL("web/tests/fixtures/demo-groups.json", import.meta.url), "utf8")), GONE = "mac-host", FIRST = "web-soul", BESIDE = "windows-host";   // GONE's own group starts with BESIDE
const ids = groups.flatMap((g) => ["web", "app"].flatMap((s) => g[s] || [])).map((d) => d.id).filter((x) => x && x !== GONE);
const videos = ids.map((x) => ({ id: x, title: "Demo " + x, caption: "It shows " + x + ".", src: `demo/${x}.mp4`, poster: `demo/${x}.webp` }));
const SAYS = { en: "This demo has no recording right now. Choose another one from the list.", zh: "这个演示目前没有录像。请从列表中选择另一个。",
  ja: "このデモの録画は現在ありません。一覧から別のデモを選んでください。", fr: "Cette démo n’a pas d’enregistrement pour le moment. Choisissez-en une autre dans la liste." };
const COPY = { en: "Copy link", zh: /[\u4e00-\u9fff]/, ja: /[\u3040-\u30ff]/, fr: /lien/i };
const same = (l, text) => typeof COPY[l] === "string" ? text === COPY[l] : COPY[l].test(text) && text !== COPY.en;

demo = { videos, groups };
let g = await open("#" + GONE); await shot("demos-missing.png");
check("a demo without a recording: its address says so, and no other demo plays", g.open && g.says === SAYS.en && !g.video && !g.src && !g.copy && g.hash === "#" + GONE, JSON.stringify(g));
check("the list to choose from is there, its own group open, nothing chosen, Mac grey", g.groups.length === 6 && g.groups[1].endsWith("*") && g.tabs.includes("Mac-") && g.tabs.some((x) => x === "Windows") && !g.tabs.some((x) => x.includes("*")), g.tabs.join(", "));
for (const l of ["zh", "ja", "fr", "en"]) { g = await language(l); check(`the sentence follows the language: ${l}`, g.says === SAYS[l] && !g.video && g.hash === "#" + GONE, g.says); }
await click("#splashTabs [role=tab]"); g = await until((x) => x.video);
check("a demo chosen from the list plays, with its own address and words", g.video && g.src === `demo/${BESIDE}.mp4` && g.says === `It shows ${BESIDE}.` && g.hash === "#" + BESIDE && g.copy === COPY.en, JSON.stringify(g));
await ev(`(location.hash = "${GONE}", true)`); g = await until((x) => !x.video);
check("the same address followed while the page is open", g.says === SAYS.en && !g.src && g.hash === "#" + GONE, JSON.stringify(g));
await click("#splashSkip"); g = await until((x) => !x.open); const closed = !g.open && g.hash === ""; await click("#demoOpen"); g = await until((x) => x.open);
check("Skip closes it and drops the address; Demo then opens the first", closed && g.video && g.hash === "#" + FIRST, JSON.stringify(g));
for (const l of ["zh", "ja", "fr", "en"]) { g = await language(l); check(`Copy link follows the language while the window is open: ${l}`, same(l, g.copy) && g.video, g.copy); }
for (const h of ["#no-such-demo", "#intro"]) { g = await open(h); check(`${h} opens the first`, g.video && g.hash === "#" + FIRST && g.says === `It shows ${FIRST}.`, JSON.stringify(g)); }
// Next leads from the first through every demo of the web page's side, Mac's left out, and back
const row = groups.flatMap((x) => x.web).map((d) => d.id).filter((x) => ids.includes(x)), way = [];
for (const want of [...row.slice(1), FIRST]) { await click("#splashNext"); g = await until((x) => x.hash === "#" + want, 2000); way.push(g.hash.slice(1)); }
check("Next leads through every demo once and back to the first", way.join() === [...row.slice(1), FIRST].join(), way.join(", "));
demo = { videos: videos.slice(0, 2), groups: [{ id: "x", title: "X", web: [{ id: GONE, title: "Mac" }] }] };
g = await open("#" + GONE); check("a site whose groups have no recording at all: the flat list, and the same sentence", !g.groups.length && g.tabs.length === 2 && !g.tabs.some((x) => x.includes("*")) && g.says === SAYS.en && !g.video, JSON.stringify(g));

// a first visit with a server's ready link: the form is free, the films wait behind Demos; without one the window opens by itself
demo = { videos, groups };
const firstVisit = async (hash) => { await send("Page.navigate", { url: "about:blank" }); await sleep(200); await send("Page.navigate", { url: `${ORIGIN}/index.html` }); await sleep(300);
  await ev("localStorage.removeItem('freerdp-web-splash'), sessionStorage.clear()"); await send("Page.navigate", { url: "about:blank" }); await sleep(200);
  await send("Page.navigate", { url: `${ORIGIN}/index.html${hash}` }); return until((x) => x.open, 4000); };
g = await firstVisit(""); check("a first visit opens the demo window", g.open, JSON.stringify(g));
g = await firstVisit("#wt=192.0.2.10:3388&hashes=" + "ab".repeat(32) + "&user=sam"); const form = await ev("document.getElementById('server').value + ' ' + document.getElementById('user').value + ' ' + !document.getElementById('demoOpen').hidden");
check("a first visit with a server's link leaves the form free, filled in, Demos in the header", !g.open && form === "192.0.2.10:3388 sam true", form);
await send("Page.reload"); g = await until((x) => x.open, 3000); check("and still after a reload", !g.open);

console.log(fails ? `FAILED: ${fails}` : "PASSED"); chrome.kill(); await gone; rmSync(profile, { recursive: true, force: true }); process.exit(fails ? 1 : 0);
